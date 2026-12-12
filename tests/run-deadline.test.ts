/**
 * EVERY CRON AND WEBHOOK RUN FINISHES INSIDE THE 40-SECOND CAP.
 *
 * Both apps' functions are stopped at 40 seconds. Each run shares one 35-second
 * `Deadline` (`src/server/deadline.ts`) between its waits: the Luma feed, Baserow and
 * the deploy hook. These run the real routes and the real sync code on PGlite, with
 * slow and hung services faked on `fetch` and a fake clock, and check that each run
 * answers before the cap, writes what it did, and leaves what did not fit for a later
 * run or build rather than losing it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';

let db: TestDatabase;
vi.mock('../db/pool', async (original) => ({
  ...(await original<typeof import('../db/pool')>()),
  pooledDb: () => db,
}));

import { GET as eventsSync } from '../src/pages/api/cron/events-sync';
import { GET as nightly } from '../src/pages/api/cron/rebuild';
import { GET as reconcileCron } from '../src/pages/api/cron/baserow-reconcile';
import { RUN_BUDGET_MS, startDeadline } from '../src/server/deadline';
import { LumaIcsSource } from '../src/server/events/luma';
import { ManualEventSource } from '../src/server/events/registry';
import type { EventSource, FetchOptions, FetchResult } from '../src/server/events/source';
import {
  SOURCE_NEEDS_MS,
  SYNC_WRITES_RESERVE_MS,
  syncAll,
  syncSource,
} from '../src/server/events/sync';
import { ConfigSchema } from '../src/server/integrations/baserow/config';
import { runSync, WEBHOOK_BUDGET_MS } from '../src/server/integrations/baserow/runtime';
import { enqueue } from '../src/server/integrations/baserow/sync';
import { REBUILD_STATE_KEY, requestRebuild } from '../src/server/rebuild';

const CRON = 'cron-secret-for-tests';
const HOOK = 'https://hook.invalid/deploy';
const FEED = 'https://calendar.invalid/feed.ics';
const BASEROW = 'https://baserow.invalid';
const T = { cities: 101, events: 102, projects: 103, credits: 104 };
const CONFIG = ConfigSchema.parse({
  tables: {
    cities: { tableId: T.cities, fields: { slug: 1, name: 2 } },
    events: { tableId: T.events, fields: { key: 10, title: 12, city: 16, date: 19 } },
    projects: { tableId: T.projects, fields: { key: 30, title: 32, event: 42 } },
    credits: { tableId: T.credits, fields: { project: 50, displayName: 51 } },
  },
});

/** A complete feed that lists one event in Bhopal. */
const calendar = (uid: string) => () =>
  new Response(
    [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      `UID:${uid}@events.lu.ma`,
      'SUMMARY:Bhopal | Claude Evening',
      'DTSTART:20261220T123000Z',
      'LOCATION:Bhopal, Madhya Pradesh, India',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'),
    { headers: { 'content-type': 'text/calendar' } },
  );
const created = () => new Response(null, { status: 201 });

/**
 * A fake service on `fetch`: answers after `ms`, or never, and lets go when the request is
 * aborted, as `fetch` does. `asked()` resolves once it has been called.
 */
function service(ms: number | null, answer: () => Response) {
  const calls: RequestInit[] = [];
  let reached = () => {};
  const asked = new Promise<void>((resolve) => (reached = resolve));
  const respond = (init: RequestInit = {}) =>
    new Promise<Response>((resolve, reject) => {
      calls.push(init);
      init.signal?.addEventListener('abort', () =>
        reject(init.signal?.reason ?? new DOMException('aborted', 'AbortError')),
      );
      if (ms !== null) setTimeout(() => resolve(answer()), ms);
      reached();
    });
  return {
    respond,
    calls,
    asked: () => asked,
    aborted: () => calls.at(-1)?.signal?.aborted ?? false,
  };
}
type Service = ReturnType<typeof service>;

/** Route `fetch` to the fakes by address. */
function serve(services: { feed?: Service; hook?: Service; baserow?: Service }) {
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const to = url.startsWith(FEED)
      ? services.feed
      : url === HOOK
        ? services.hook
        : url.startsWith(BASEROW)
          ? services.baserow
          : undefined;
    if (!to) throw new Error(`unexpected fetch: ${url}`);
    return to.respond(init);
  });
}

const cron = (route: (context: never) => unknown, path: string) =>
  route({
    request: new Request(`https://www.withclaude.in${path}`, {
      headers: { authorization: `Bearer ${CRON}` },
    }),
  } as never) as Promise<Response>;

/** When a promise settled, on the fake clock. */
const timed = <T>(promise: Promise<T>) => {
  const started = Date.now();
  let took: number | undefined;
  const done = promise.finally(() => (took = Date.now() - started));
  return { done, took: () => took };
};

const rebuildState = async () =>
  (
    await db
      .select()
      .from(schema.integrationState)
      .where(eq(schema.integrationState.key, REBUILD_STATE_KEY))
  )[0]?.value;

const ingested = async (externalId: string) =>
  (await db.select().from(schema.events).where(eq(schema.events.externalId, externalId)))[0];

let logs: ReturnType<typeof vi.spyOn>;
let errors: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  db = await createTestDatabase();
  await db.insert(schema.cities).values({
    slug: 'bhopal',
    name: 'Bhopal',
    region: 'Madhya Pradesh',
    lat: 23.2599,
    lon: 77.4126,
    blurb: 'Where it started.',
    status: 'published',
  });
}, 60_000);

afterAll(async () => {
  await db?.$close();
});

beforeEach(async () => {
  await db.delete(schema.eventSourceRecords);
  await db.delete(schema.events);
  await db.delete(schema.eventSources);
  await db.delete(schema.integrationJobs);
  await db.delete(schema.integrationMappings);
  await db.delete(schema.integrationState);
  await db.delete(schema.integrationRuns);
  vi.stubEnv('CRON_SECRET', CRON);
  vi.stubEnv('VERCEL_DEPLOY_HOOK_URL', HOOK);
  vi.stubEnv('LUMA_ICS_URL', FEED);
  vi.stubEnv('LUMA_API_KEY', '');
  // The fake clock moves `setTimeout` and `Date`. `AbortSignal.timeout` is built on
  // `setTimeout` here, because the fake timers do not move it.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const limit = new AbortController();
    setTimeout(
      () =>
        limit.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')),
      ms,
    );
    return limit.signal;
  });
  logs = vi.spyOn(console, 'log').mockImplementation(() => {});
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the nightly event sync', () => {
  // Before: up to 20 s for the feed, then up to 20 s for the hook, past the cap.
  it('with a feed that answers after 19 seconds, saves the event, skips the rebuild the hook no longer fits, and answers at 19 seconds', async () => {
    const feed = service(19_000, calendar('evt-late'));
    const hook = service(0, created);
    serve({ feed, hook });

    const run = timed(cron(eventsSync, '/api/cron/events-sync/'));
    await feed.asked();
    await vi.advanceTimersByTimeAsync(19_000);
    const response = await run.done;

    expect(run.took()).toBe(19_000);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      elapsedMs: 19_000,
      sources: [{ ok: true, seen: 1, promoted: 1 }],
    });
    expect(await ingested('evt-late')).toMatchObject({ status: 'published' });
    // 16 seconds left: not the claim and the hook's 20. Nothing was claimed.
    expect(logs).toHaveBeenCalledWith('[rebuild] normal: skipped (deadline)');
    expect(hook.calls).toHaveLength(0);
    expect(await rebuildState()).toBeUndefined();

    // The nightly cron calls the hook, and that build reads the event the sync saved.
    const night = cron(nightly, '/api/cron/rebuild/');
    await hook.asked();
    await vi.advanceTimersByTimeAsync(0);
    expect((await night).status).toBe(202);
    expect(hook.calls).toHaveLength(1);
    expect(await rebuildState()).toMatchObject({ at: expect.any(String) });
  });

  it('with a feed that never answers, gives up at its 20 seconds and changes nothing', async () => {
    const feed = service(null, calendar('evt-never'));
    serve({ feed, hook: service(0, created) });

    const run = timed(cron(eventsSync, '/api/cron/events-sync/'));
    await feed.asked();
    await vi.advanceTimersByTimeAsync(19_999);
    expect(feed.aborted()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const response = await run.done;

    expect(run.took()).toBe(20_000);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ sources: [{ ok: false, reason: 'TIMEOUT' }] });
    expect(await ingested('evt-never')).toBeUndefined();
  });

  it('with a feed at 13 seconds and a hook that never answers, still answers inside the 35', async () => {
    const feed = service(13_000, calendar('evt-slow-hook'));
    const hook = service(null, created);
    serve({ feed, hook });

    const run = timed(cron(eventsSync, '/api/cron/events-sync/'));
    await feed.asked();
    await vi.advanceTimersByTimeAsync(13_000);
    await hook.asked();
    // 22 seconds left: the claim and the hook's 20. The hook is given its 20.
    await vi.advanceTimersByTimeAsync(19_999);
    expect(hook.aborted()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const response = await run.done;

    expect(run.took()).toBe(33_000);
    expect(run.took()).toBeLessThanOrEqual(RUN_BUDGET_MS);
    expect(response.status).toBe(200);
    expect(await ingested('evt-slow-hook')).toMatchObject({ status: 'published' });
    expect(errors).toHaveBeenCalledWith(
      '[rebuild] normal: unreachable (The operation was aborted due to timeout)',
    );
    // Given back, so the next request tries again.
    expect(await rebuildState()).toMatchObject({ at: null, count: 1 });
  });

  it('cuts the feed so the writes after it still fit, and says so', async () => {
    const feed = service(null, calendar('evt-cut'));
    serve({ feed });
    const deadline = startDeadline(12_000);
    const source = new LumaIcsSource({ key: 'test:cut', feedUrl: FEED });

    const run = syncSource(source, db, requestRebuild, deadline);
    await feed.asked();
    await vi.advanceTimersByTimeAsync(12_000 - SYNC_WRITES_RESERVE_MS - 1);
    expect(feed.aborted()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await run).toMatchObject({ ok: false, reason: 'DEADLINE' });
    const [row] = await db
      .select()
      .from(schema.eventSources)
      .where(eq(schema.eventSources.key, 'test:cut'));
    expect(row).toMatchObject({ lastSyncStatus: 'failed', lastSyncMessage: 'DEADLINE' });
  });

  it('does not start a second source without the time it needs, and leaves it for the next run', async () => {
    let given: FetchOptions | undefined;
    let reached = () => {};
    const asked = new Promise<void>((resolve) => (reached = resolve));
    const slow: EventSource = {
      key: 'test:slow-first',
      provider: 'test',
      label: 'Slow',
      syncMode: 'manual',
      fetch: (options) =>
        new Promise<FetchResult>((resolve) => {
          given = options;
          setTimeout(() => resolve({ ok: true, events: [], complete: false }), 26_000);
          reached();
        }),
    };
    const second = new ManualEventSource([], { key: 'test:second' });

    const run = syncAll([slow, second], db, startDeadline());
    await asked;
    expect(given).toEqual({ timeoutMs: RUN_BUDGET_MS - SYNC_WRITES_RESERVE_MS });
    await vi.advanceTimersByTimeAsync(26_000);
    const [first, next] = await run;

    expect(first).toMatchObject({ source: 'test:slow-first', ok: true });
    // 9 seconds left, under the 10 a source needs.
    expect(RUN_BUDGET_MS - 26_000).toBeLessThan(SOURCE_NEEDS_MS);
    expect(next).toMatchObject({ source: 'test:second', ok: false, reason: 'DEADLINE' });
    expect(
      await db.select().from(schema.eventSources).where(eq(schema.eventSources.key, 'test:second')),
    ).toEqual([]);
  });
});

describe('the Baserow sync', () => {
  beforeEach(() => {
    vi.stubEnv('BASEROW_SYNC_ENABLED', 'true');
    vi.stubEnv('BASEROW_API_URL', BASEROW);
    vi.stubEnv('BASEROW_READ_TOKEN', 'read-token-for-tests');
    vi.stubEnv('BASEROW_WEBHOOK_SECRET', 'webhook-secret-for-tests-0123456789abcdef');
    vi.stubEnv('BASEROW_CONFIG', JSON.stringify(CONFIG));
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  // Before: one request could make 5 attempts of 8 seconds after the slice's last check.
  it('a webhook run against a Baserow that never answers stops at its 8-second slice, and keeps both jobs', async () => {
    const baserow = service(null, created);
    serve({ baserow, hook: service(0, created) });
    await enqueue(db, CONFIG, [
      { kind: 'row.sync', tableId: T.cities, rowId: 1 },
      { kind: 'row.sync', tableId: T.events, rowId: 2 },
    ]);

    const run = timed(
      runSync('webhook', {
        reconcileFirst: false,
        budgetMs: WEBHOOK_BUDGET_MS,
        deadline: startDeadline(),
      }),
    );
    await baserow.asked();
    await vi.advanceTimersByTimeAsync(WEBHOOK_BUDGET_MS);
    const outcome = await run.done;

    expect(run.took()).toBe(WEBHOOK_BUDGET_MS);
    expect(outcome).toMatchObject({ ran: true, counts: { claimed: 2, failed: 1 } });
    expect(baserow.calls).toHaveLength(1);
    // Both still queued: the one cut short for a later retry, the other handed back unattempted.
    const jobs = await db
      .select()
      .from(schema.integrationJobs)
      .orderBy(schema.integrationJobs.attempts);
    expect(jobs.map((job) => [job.status, job.attempts])).toEqual([
      ['pending', 0],
      ['pending', 1],
    ]);
    expect(jobs[0].lastError).toBeNull();
    expect(jobs[1].lastError).toContain('timed out after 8000ms');
    const [record] = await db.select().from(schema.integrationRuns);
    expect(record).toMatchObject({
      trigger: 'webhook',
      status: 'partial',
      finishedAt: expect.any(Date),
    });
  });

  it('the reconcile cron against a Baserow that never answers ends its scan where the run must stop, and infers no deletion', async () => {
    const baserow = service(null, created);
    serve({ baserow, hook: service(0, created) });
    // A synced event row that the unfinished scan does not list.
    await db.insert(schema.integrationMappings).values({
      provider: 'baserow',
      tableId: T.events,
      rowId: 2,
      entityType: 'event',
      status: 'active',
    });

    const run = timed(cron(reconcileCron, '/api/cron/baserow-reconcile/'));
    await baserow.asked();
    await vi.advanceTimersByTimeAsync(RUN_BUDGET_MS);
    const response = await run.done;

    // 35 seconds less the 3 the run keeps to record itself.
    expect(run.took()).toBe(32_000);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ ran: true, reconcile: { complete: false } });
    expect(body.reconcile.tables.every((table: { complete: boolean }) => !table.complete)).toBe(
      true,
    );
    // The cities scan: attempts at 0, 8.1 and 16.4 seconds, the fourth cut at 32. The other
    // tables were not asked.
    expect(baserow.calls).toHaveLength(4);
    expect(await db.select().from(schema.integrationJobs)).toEqual([]);
    const [record] = await db.select().from(schema.integrationRuns);
    expect(record).toMatchObject({ trigger: 'reconcile', finishedAt: expect.any(Date) });
  });
});
