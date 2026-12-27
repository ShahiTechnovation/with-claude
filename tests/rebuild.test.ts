/**
 * THE REBUILD LIMITER (`src/server/rebuild.ts`) AND WHO CALLS IT.
 *
 * Every public page is built ahead of time, so a change reaches the site
 * through a build, and each build reads the whole record from the database.
 * In November 2026 a rebuild per publish helped run three free limits out.
 * These pin the rules that stop that happening again, on a real PostgreSQL
 * (PGlite), with the hook and the clock injected:
 *
 *   urgent    always calls the hook                    (a staff takedown)
 *   nightly   always calls the hook
 *   normal    skipped inside 5 s of any call, inside 10 min of an urgent
 *             call, after 20 normal calls in the IST day, and after 5 that
 *             one member's own changes started
 *
 * and that no failure of the hook or of the state row can undo a write.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';
import { ensureProfileShell, provisionMember, type Member } from '../src/server/auth/member';
import type { User } from '@privy-io/node/resources';
import { RUN_BUDGET_MS, startDeadline, type Deadline } from '../src/server/deadline';
import { SYNC_WRITES_RESERVE_MS } from '../src/server/events/sync';
import { FETCH_TIMEOUT_MS } from '../src/server/events/luma';
import { CRON_BUDGET_MS } from '../src/server/integrations/baserow/runtime';
import { attemptClaim } from '../src/server/members/claims';
import { updateProfile } from '../src/server/members/profile';
import { publishProfile } from '../src/server/members/publish';
import { moderateProject, takedownAnswer } from '../src/server/moderation';
import { transitionProject } from '../src/server/projects/lifecycle';
import {
  DAILY_CAP,
  HOOK_TIMEOUT_MS,
  MEMBER_DAILY_CAP,
  MIN_HOOK_MS,
  NORMAL_CALL_NEEDS_MS,
  RECENT_CALL_MS,
  REBUILD_STATE_KEY,
  requestRebuild,
  skipReason,
  URGENT_HOLD_MS,
  websiteUpdate,
  type RebuildOptions,
  type RebuildState,
} from '../src/server/rebuild';
import { deployMessage, transitionContent } from '../admin/src/server/publishing';

let db: TestDatabase;
let cityId: string;
let n = 0;

const HOOK = 'https://hook.invalid/deploy';
const env = { VERCEL_DEPLOY_HOOK_URL: HOOK };
/** 12:00 IST on 1 December 2026. */
const T0 = Date.parse('2026-12-01T06:30:00.000Z');
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const ok = () => vi.fn(async () => new Response(null, { status: 201 }));
const refuses = () => vi.fn(async () => new Response(null, { status: 404 }));
const unreachable = () =>
  vi.fn(async () => {
    throw new Error('getaddrinfo ENOTFOUND');
  });

/** One request at `at` ms after T0. */
const ask = (
  at: number,
  options: RebuildOptions = {},
  fetch: ReturnType<typeof ok> = ok(),
  database: unknown = db,
) =>
  requestRebuild(options, {
    db: database as never,
    fetch: fetch as unknown as typeof globalThis.fetch,
    now: () => new Date(T0 + at),
    env,
  });

const state = async () =>
  (
    await db
      .select()
      .from(schema.integrationState)
      .where(eq(schema.integrationState.key, REBUILD_STATE_KEY))
  )[0]?.value as RebuildState | undefined;

beforeAll(async () => {
  db = await createTestDatabase();
  const [city] = await db
    .insert(schema.cities)
    .values({
      slug: 'zz-rebuild-city',
      name: 'Rebuild City',
      region: 'Test',
      lat: 23,
      lon: 77,
      blurb: 'Fixture.',
      status: 'published',
    })
    .returning({ id: schema.cities.id });
  cityId = city.id;
}, 60_000);

afterAll(async () => {
  await db?.$close();
});

beforeEach(async () => {
  await db.delete(schema.integrationState);
});

describe('requestRebuild', () => {
  it('does nothing, and touches neither the state nor the network, with no hook configured', async () => {
    const fetch = ok();
    const outcome = await requestRebuild(
      { urgent: true },
      { db: db as never, fetch: fetch as never, env: {} },
    );
    expect(outcome).toEqual({ triggered: false, reason: 'not-configured' });
    expect(fetch).not.toHaveBeenCalled();
    expect(await state()).toBeUndefined();
  });

  it('calls the hook with a POST and records the call', async () => {
    const fetch = ok();
    expect(await ask(0, {}, fetch)).toEqual({ triggered: true });
    // With a time limit: a member's publish and a moderator's hide wait on this call.
    expect(fetch).toHaveBeenCalledExactlyOnceWith(HOOK, {
      method: 'POST',
      signal: expect.any(AbortSignal),
    });
    expect(HOOK_TIMEOUT_MS).toBe(20_000);
    expect(await state()).toEqual({
      at: new Date(T0).toISOString(),
      urgentAt: null,
      day: '2026-12-01',
      count: 1,
      members: {},
    });
  });

  describe('the 20 seconds the hook is given', () => {
    // A fake clock for the hook and for its time limit. Vitest's fake timers do not move
    // `AbortSignal.timeout`, so here it is built on `setTimeout`, which they do.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        const limit = new AbortController();
        const late = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        setTimeout(() => limit.abort(late), ms);
        return limit.signal;
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    /**
     * A hook that answers 201 after `ms`, or never. Like `fetch`, it stops waiting when its
     * signal aborts. `asked` resolves once the claim is made and the hook is being called.
     */
    const slow = (ms?: number) => {
      let signal!: AbortSignal;
      let reached = () => {};
      const asked = new Promise<void>((resolve) => (reached = resolve));
      const hook = vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            signal = init.signal!;
            signal.addEventListener('abort', () => reject(signal.reason));
            const answer = () => resolve(new Response(null, { status: 201 }));
            if (ms !== undefined) setTimeout(answer, ms);
            reached();
          }),
      );
      return { hook, asked, aborted: () => signal.aborted };
    };

    // On 1 Dec 2026 the hook answered after 9.14 seconds. With the 5 seconds it had then, the
    // call was reported as unreachable and gave its 30 seconds back, though the build had started.
    it('waits for a hook that answers after 9.5 seconds, and keeps the call it claimed', async () => {
      expect(await ask(0)).toEqual({ triggered: true });
      const { hook, asked } = slow(9_500);
      const outcome = ask(MINUTE, {}, hook as never);
      await asked;
      await vi.advanceTimersByTimeAsync(9_500);
      expect(await outcome).toEqual({ triggered: true });
      // Counted: it is the day's second call, and the 5 seconds run from it.
      expect(await state()).toMatchObject({ at: new Date(T0 + MINUTE).toISOString(), count: 2 });
      expect(await ask(MINUTE + SECOND)).toMatchObject({ reason: 'skipped', detail: 'recent' });
    });

    it('gives up after 20 seconds on a hook that never answers, and gives its windows back', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { hook, asked, aborted } = slow();
      const outcome = ask(0, {}, hook as never);
      await asked;
      await vi.advanceTimersByTimeAsync(19_999);
      expect(aborted()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await outcome).toEqual({
        triggered: false,
        reason: 'unreachable',
        detail: 'The operation was aborted due to timeout',
      });
      // The line the runbook says to look for after a slow day.
      expect(errors).toHaveBeenCalledExactlyOnceWith(
        '[rebuild] normal: unreachable (The operation was aborted due to timeout)',
      );
      // The 5 seconds are given back. The call still counts toward the day's 20.
      expect(await state()).toMatchObject({ at: null, count: 1 });
      expect(await ask(SECOND)).toEqual({ triggered: true });
    });

    describe("inside a cron or webhook run's 35 seconds", () => {
      /** A run's deadline with `left` ms to go, on a clock that stands still. */
      const run = (left: number): Deadline => startDeadline(left, () => 0);
      const askIn = (deadline: Deadline, options: RebuildOptions = {}, fetch: unknown = ok()) =>
        requestRebuild(options, {
          db: db as never,
          fetch: fetch as never,
          now: () => new Date(T0),
          env,
          deadline,
        });

      it("skips a normal request without the claim and the hook's 20 seconds left, claims nothing, and the next build carries it", async () => {
        const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
        const fetch = ok();
        const outcome = await askIn(run(NORMAL_CALL_NEEDS_MS - 1), {}, fetch);
        expect(outcome).toEqual({ triggered: false, reason: 'skipped', detail: 'deadline' });
        expect(fetch).not.toHaveBeenCalled();
        expect(logs).toHaveBeenCalledWith('[rebuild] normal: skipped (deadline)');
        expect(websiteUpdate(outcome)).toBe('later');
        // No state was written, so nothing is held back by it: not the next request, and not
        // the nightly build, which reads the database the run already wrote.
        expect(await state()).toBeUndefined();
        expect(await ask(MINUTE)).toEqual({ triggered: true });
        expect(await askIn(run(0), { nightly: true }, fetch)).toEqual({ triggered: true });
        expect(fetch).toHaveBeenCalledOnce();
      });

      it('lets a normal request with that much left through, and it waits for the hook', async () => {
        const { hook, asked } = slow(9_500);
        const outcome = askIn(run(NORMAL_CALL_NEEDS_MS), {}, hook);
        await asked;
        await vi.advanceTimersByTimeAsync(9_500);
        expect(await outcome).toEqual({ triggered: true });
        expect(await state()).toMatchObject({ at: new Date(T0).toISOString(), count: 1 });
      });

      it('always makes the nightly call, and waits for the answer only as long as the run has left', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        for (const [left, waits] of [
          [5_000, 5_000],
          // Out of time: still sent, with the least wait that sends it.
          [0, MIN_HOOK_MS],
        ]) {
          const { hook, asked, aborted } = slow();
          const outcome = askIn(run(left), { nightly: true }, hook);
          await asked;
          expect(hook).toHaveBeenCalledOnce();
          await vi.advanceTimersByTimeAsync(waits - 1);
          expect(aborted(), `${left} ms left`).toBe(false);
          await vi.advanceTimersByTimeAsync(1);
          expect(await outcome).toMatchObject({ triggered: false, reason: 'unreachable' });
        }
        expect(errors).toHaveBeenCalledTimes(2);
      });

      it("never cuts a takedown: it gets the hook's full 20 seconds with the run out of time", async () => {
        const { hook, asked, aborted } = slow(HOOK_TIMEOUT_MS - 1);
        const outcome = askIn(run(0), { urgent: true }, hook);
        await asked;
        await vi.advanceTimersByTimeAsync(HOOK_TIMEOUT_MS - 1);
        expect(aborted()).toBe(false);
        expect(await outcome).toEqual({ triggered: true });
        expect(await state()).toMatchObject({ urgentAt: new Date(T0).toISOString() });
      });
    });
  });

  // What this sum covers, and what it does not, is in the header of `src/server/rebuild.ts`.
  it("both apps' maxDuration covers the Baserow queue's budget, the hook's time limit and 5 seconds more", () => {
    for (const config of ['astro.config.mjs', 'admin/astro.config.mjs']) {
      const code = readFileSync(config, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
      const seconds = [...code.matchAll(/\bmaxDuration:\s*(\d+)/g)].map((match) =>
        Number(match[1]),
      );
      expect(seconds, config).toHaveLength(1);
      expect(seconds[0], config).toBeGreaterThanOrEqual(
        (CRON_BUDGET_MS + HOOK_TIMEOUT_MS) / 1000 + 5,
      );
    }
  });

  // The arithmetic behind `src/server/deadline.ts`.
  it("a cron or webhook run's 35 seconds leave 5 of the cap, and hold its longest waits", () => {
    for (const config of ['astro.config.mjs', 'admin/astro.config.mjs']) {
      const code = readFileSync(config, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
      const [seconds] = [...code.matchAll(/\bmaxDuration:\s*(\d+)/g)].map((match) =>
        Number(match[1]),
      );
      expect(RUN_BUDGET_MS / 1000 + 5, config).toBeLessThanOrEqual(seconds);
    }
    // The feed's own 20 seconds and the sync's writes after it.
    expect(FETCH_TIMEOUT_MS + SYNC_WRITES_RESERVE_MS).toBeLessThanOrEqual(RUN_BUDGET_MS);
    // The reconcile cron's queue slice, then a normal rebuild that still gets the hook's 20 seconds.
    expect(CRON_BUDGET_MS + NORMAL_CALL_NEEDS_MS).toBeLessThanOrEqual(RUN_BUDGET_MS);
  });

  // Node quotes the whole address when it cannot parse it, and the address is the secret.
  it('never puts the hook address in what it returns or logs', async () => {
    const secret = 'https://api.vercel.invalid/v1/integrations/deploy/prj_SECRET/hookSECRET';
    const quoted = vi.fn(async () => {
      throw new TypeError(`Failed to parse URL from ${secret}`);
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const outcome = await requestRebuild(
        { urgent: true },
        {
          db: db as never,
          fetch: quoted as never,
          now: () => new Date(T0),
          env: { VERCEL_DEPLOY_HOOK_URL: secret },
        },
      );
      expect(outcome).toEqual({
        triggered: false,
        reason: 'unreachable',
        detail: 'Failed to parse URL from <the deploy hook>',
      });
      const said = JSON.stringify([outcome, errors.mock.calls, logs.mock.calls]);
      expect(said).not.toContain('SECRET');
      expect(said).not.toContain('api.vercel.invalid');
      expect(errors).toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      logs.mockRestore();
    }
  });

  it('skips a normal request inside 5 seconds of any call, and lets the next one through', async () => {
    for (const first of [{}, { urgent: true }, { nightly: true }] as RebuildOptions[]) {
      await db.delete(schema.integrationState);
      expect(await ask(0, first)).toEqual({ triggered: true });

      const fetch = ok();
      expect(await ask(RECENT_CALL_MS - SECOND, {}, fetch)).toEqual({
        triggered: false,
        reason: 'skipped',
        detail: 'recent',
      });
      expect(fetch).not.toHaveBeenCalled();
    }
    // The last first call was the nightly one, which holds nothing beyond the 5 seconds.
    expect(await ask(RECENT_CALL_MS)).toEqual({ triggered: true });
  });

  // From the logs of the 53 production builds of 14 to 27 Dec 2026: the earliest read began 7.7
  // seconds after Vercel created the build, and the call that asked for it comes before that.
  it('starts another build for a change saved once the last one may be reading the database', async () => {
    const earliestRead = 7_700;
    for (const first of [{}, { nightly: true }] as RebuildOptions[]) {
      await db.delete(schema.integrationState);
      expect(await ask(0, first)).toEqual({ triggered: true });
      expect(await ask(earliestRead)).toEqual({ triggered: true });
    }
    expect(RECENT_CALL_MS).toBeLessThan(earliestRead);
  });

  it('skips a normal request inside 10 minutes of an urgent call, so a takedown is not started over', async () => {
    expect(await ask(0, { urgent: true })).toEqual({ triggered: true });

    const fetch = ok();
    expect(await ask(URGENT_HOLD_MS - SECOND, {}, fetch)).toEqual({
      triggered: false,
      reason: 'skipped',
      detail: 'urgent-in-flight',
    });
    expect(fetch).not.toHaveBeenCalled();

    expect(await ask(URGENT_HOLD_MS)).toEqual({ triggered: true });
  });

  it('always calls the hook for an urgent request: after a call a second ago, inside a hold, past the cap', async () => {
    expect(await ask(0)).toEqual({ triggered: true });
    expect(await ask(SECOND, { urgent: true })).toEqual({ triggered: true });
    expect(await ask(2 * SECOND, { urgent: true })).toEqual({ triggered: true });

    await db
      .update(schema.integrationState)
      .set({ value: { at: null, urgentAt: null, day: '2026-12-01', count: DAILY_CAP } })
      .where(eq(schema.integrationState.key, REBUILD_STATE_KEY));
    expect(await ask(MINUTE)).toMatchObject({ reason: 'skipped', detail: 'daily-cap' });
    const fetch = ok();
    expect(await ask(MINUTE, { urgent: true }, fetch)).toEqual({ triggered: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    // And it did not use up one of the day's twenty.
    expect((await state())?.count).toBe(DAILY_CAP);
  });

  it('skips a normal request after 20 in the IST day; urgent and nightly calls do not count; the next day starts again', async () => {
    const fetch = ok();
    for (let i = 0; i < DAILY_CAP; i += 1) {
      expect(await ask(i * MINUTE, {}, fetch), `call ${i + 1}`).toEqual({ triggered: true });
    }
    expect(fetch).toHaveBeenCalledTimes(DAILY_CAP);
    expect((await state())?.count).toBe(DAILY_CAP);

    expect(await ask(30 * MINUTE, {}, fetch)).toEqual({
      triggered: false,
      reason: 'skipped',
      detail: 'daily-cap',
    });
    expect(fetch).toHaveBeenCalledTimes(DAILY_CAP);

    expect(await ask(31 * MINUTE, { nightly: true }, fetch)).toEqual({ triggered: true });
    expect(await ask(32 * MINUTE, { urgent: true }, fetch)).toEqual({ triggered: true });
    expect((await state())?.count).toBe(DAILY_CAP);

    // 23:59 IST is still the same day; 00:00 IST is not. T0 is 12:00 IST.
    expect(await ask(12 * 60 * MINUTE - MINUTE, {}, fetch)).toMatchObject({ detail: 'daily-cap' });
    expect(await ask(12 * 60 * MINUTE, {}, fetch)).toEqual({ triggered: true });
    expect(await state()).toMatchObject({ day: '2026-12-02', count: 1 });
  });

  const alice = '11111111-1111-4111-8111-111111111111';
  const bob = '22222222-2222-4222-8222-222222222222';

  it("gives each member 5 of the day's normal calls; the sixth waits for the nightly build, and holds nobody else back", async () => {
    const fetch = ok();
    for (let i = 0; i < MEMBER_DAILY_CAP; i += 1) {
      expect(await ask(i * MINUTE, { member: alice }, fetch)).toEqual({ triggered: true });
    }
    expect(await ask(6 * MINUTE, { member: alice }, fetch)).toEqual({
      triggered: false,
      reason: 'skipped',
      detail: 'member-cap',
    });
    expect(fetch).toHaveBeenCalledTimes(MEMBER_DAILY_CAP);
    expect(await state()).toMatchObject({ count: 5, members: { [alice]: 5 } });

    // Another member, a staff action or a sync (no member), the nightly build and a takedown.
    expect(await ask(7 * MINUTE, { member: bob }, fetch)).toEqual({ triggered: true });
    expect(await ask(8 * MINUTE, {}, fetch)).toEqual({ triggered: true });
    expect(await ask(9 * MINUTE, { nightly: true }, fetch)).toEqual({ triggered: true });
    expect(await ask(10 * MINUTE, { urgent: true, member: alice }, fetch)).toEqual({
      triggered: true,
    });
    expect(await state()).toMatchObject({ count: 7, members: { [alice]: 5, [bob]: 1 } });

    // Still held the same day, long after the takedown's ten minutes.
    expect(await ask(60 * MINUTE, { member: alice }, fetch)).toMatchObject({
      detail: 'member-cap',
    });
    // The next IST day starts everybody again.
    expect(await ask(12 * 60 * MINUTE, { member: alice }, fetch)).toEqual({ triggered: true });
    expect(await state()).toMatchObject({ day: '2026-12-02', count: 1, members: { [alice]: 1 } });
  });

  it("a request that is skipped uses up none of the member's share, and a refused one does", async () => {
    expect(await ask(0, { member: alice })).toEqual({ triggered: true });
    // Inside the 5 seconds: skipped, and still one used.
    expect(await ask(SECOND, { member: alice })).toMatchObject({ detail: 'recent' });
    expect((await state())?.members).toEqual({ [alice]: 1 });
    // The hook refuses: a call was made, so it counts, like the day's 20.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await ask(MINUTE, { member: alice }, refuses())).toMatchObject({ reason: 'refused' });
    } finally {
      errors.mockRestore();
    }
    expect(await state()).toMatchObject({ at: null, count: 2, members: { [alice]: 2 } });
  });

  it('lets one of two requests arriving together through, not both', async () => {
    const fetch = ok();
    const outcomes = await Promise.all([ask(0, {}, fetch), ask(0, {}, fetch)]);
    expect(outcomes.filter((o) => o.triggered)).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await state())?.count).toBe(1);
  });

  it('a call the hook refuses gives back its 5 seconds and its hold, and still counts toward the 20', async () => {
    expect(await ask(0, {}, refuses())).toEqual({
      triggered: false,
      reason: 'refused',
      detail: 'HTTP 404',
    });
    expect(await state()).toMatchObject({ at: null, count: 1 });
    // The next request tries again instead of waiting on a build that never started.
    expect(await ask(SECOND)).toEqual({ triggered: true });
    expect((await state())?.count).toBe(2);

    await db.delete(schema.integrationState);
    expect(await ask(0, { urgent: true }, unreachable())).toMatchObject({
      triggered: false,
      reason: 'unreachable',
    });
    // A lone takedown whose call failed holds nothing: the next request, of any kind, is the
    // one that carries it.
    expect(await state()).toMatchObject({ at: null, urgentAt: null });
    expect(await ask(SECOND)).toEqual({ triggered: true });
  });

  it('a second takedown whose call fails gives back its own hold, and leaves the first one in place', async () => {
    const first = new Date(T0).toISOString();
    expect(await ask(0, { urgent: true })).toEqual({ triggered: true });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await ask(2 * MINUTE, { urgent: true }, unreachable())).toMatchObject({
        reason: 'unreachable',
      });
    } finally {
      errors.mockRestore();
    }
    // The first takedown's build is still running: its ten minutes stand.
    expect(await state()).toMatchObject({ at: null, urgentAt: first });
    const held = ok();
    expect(await ask(3 * MINUTE, {}, held)).toMatchObject({ detail: 'urgent-in-flight' });
    expect(held).not.toHaveBeenCalled();
    expect(await ask(10 * MINUTE, {}, held)).toEqual({ triggered: true });

    // A third that succeeds takes the hold over, and a normal call keeps it.
    const third = new Date(T0 + 20 * MINUTE).toISOString();
    expect(await ask(20 * MINUTE, { urgent: true })).toEqual({ triggered: true });
    expect(await state()).toMatchObject({ urgentAt: third, urgentBefore: first });
    expect(await ask(31 * MINUTE)).toEqual({ triggered: true });
    expect(await state()).toMatchObject({ urgentAt: third, urgentBefore: first });
  });

  it('never throws, and sends a takedown and the nightly build even when the state row cannot be written', async () => {
    const broken = {
      insert: () => {
        throw new Error('connection refused');
      },
    };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // Without the state there is no cap, so an ordinary request waits.
      const held = ok();
      expect(await ask(0, {}, held, broken)).toEqual({
        triggered: false,
        reason: 'skipped',
        detail: 'state-unavailable',
      });
      expect(held).not.toHaveBeenCalled();

      for (const options of [{ urgent: true }, { nightly: true }]) {
        const sent = ok();
        expect(await ask(0, options, sent, broken)).toEqual({ triggered: true });
        expect(sent).toHaveBeenCalledTimes(1);
      }
      expect(await ask(0, { urgent: true }, unreachable(), broken)).toMatchObject({
        triggered: false,
        reason: 'unreachable',
      });
    } finally {
      errors.mockRestore();
    }
  });

  it('skipReason names the rule the claim applies, at each boundary', () => {
    const at = (ms: number) => new Date(T0 + ms);
    const base: RebuildState = { at: null, urgentAt: null, day: '2026-12-01', count: 0 };
    expect(skipReason(undefined, at(0))).toBeNull();
    expect(skipReason(base, at(0))).toBeNull();
    const called = { ...base, at: at(0).toISOString() };
    expect(skipReason(called, at(RECENT_CALL_MS - 1))).toBe('recent');
    expect(skipReason(called, at(RECENT_CALL_MS))).toBeNull();
    const taken = { ...base, urgentAt: at(0).toISOString() };
    expect(skipReason(taken, at(URGENT_HOLD_MS - 1))).toBe('urgent-in-flight');
    expect(skipReason(taken, at(URGENT_HOLD_MS))).toBeNull();
    expect(skipReason({ ...base, count: DAILY_CAP }, at(0))).toBe('daily-cap');
    expect(skipReason({ ...base, count: DAILY_CAP, day: '2026-11-30' }, at(0))).toBeNull();
    // A member's share: only that member, only that day, and only a request that names one.
    const used = { ...base, count: 5, members: { [alice]: MEMBER_DAILY_CAP, [bob]: 4 } };
    expect(skipReason(used, at(0), alice)).toBe('member-cap');
    expect(skipReason(used, at(0), bob)).toBeNull();
    expect(skipReason(used, at(0))).toBeNull();
    expect(skipReason({ ...used, day: '2026-11-30' }, at(0), alice)).toBeNull();
  });

  it('tells a member "soon" for a build that will carry the change, and "capped" only for a cap', () => {
    const skipped = (detail: string) => ({ triggered: false, reason: 'skipped', detail }) as never;
    expect(websiteUpdate({ triggered: true })).toBe('soon');
    // A build asked for under 5 seconds ago has not read the database yet.
    expect(websiteUpdate(skipped('recent'))).toBe('soon');
    expect(websiteUpdate(skipped('daily-cap'))).toBe('capped');
    expect(websiteUpdate(skipped('member-cap'))).toBe('capped');
    // No promise of a time: nothing was started, and not because of a cap.
    expect(websiteUpdate(skipped('urgent-in-flight'))).toBe('later');
    expect(websiteUpdate(skipped('state-unavailable'))).toBe('later');
    for (const reason of ['not-configured', 'refused', 'unreachable'] as const) {
      expect(websiteUpdate({ triggered: false, reason })).toBe('later');
    }
  });
});

// ── who asks, and how ────────────────────────────────────────────────────

async function member(): Promise<Member> {
  n += 1;
  const { member } = await provisionMember(`did:privy:rebuild-${n}-${Date.now()}`, db);
  await ensureProfileShell(member, db);
  return member;
}

async function project(
  owner: Member | null,
  overrides: Partial<typeof schema.projects.$inferInsert> = {},
): Promise<string> {
  n += 1;
  const [row] = await db
    .insert(schema.projects)
    .values({
      ownerMemberId: owner?.id ?? null,
      slug: `zz-rebuild-${n}`,
      title: `Rebuild ${n}`,
      summary: 'A complete tagline.',
      description: 'What it does.',
      claudeUsage: 'Claude wrote the parser.',
      category: 'product',
      cityId,
      contentAuthority: owner ? 'member' : 'curated',
      ...overrides,
    })
    .returning({ id: schema.projects.id });
  return row.id;
}

const publication = async (id: string) =>
  (
    await db
      .select({
        publicationStatus: schema.projects.publicationStatus,
        moderationState: schema.projects.moderationState,
      })
      .from(schema.projects)
      .where(eq(schema.projects.id, id))
  )[0];

/** A stand-in for `requestRebuild` that records how it was asked. */
const spy = () => vi.fn(async (_options?: RebuildOptions) => ({ triggered: true }) as const);

describe('a member asks for an ordinary rebuild, and only when the public record changed', () => {
  it('publishing, and archiving a published project, ask; restoring to a draft and archiving a draft do not', async () => {
    const owner = await member();
    const id = await project(owner);
    const rebuild = spy();
    const move = (action: 'publish' | 'archive' | 'restore') =>
      transitionProject(db, owner.id, id, action, { rebuild: rebuild as never });

    expect(await move('publish')).toMatchObject({ ok: true, to: 'published' });
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(await move('archive')).toMatchObject({ ok: true, to: 'archived' });
    expect(rebuild).toHaveBeenCalledTimes(2);
    // archived → draft, then draft → archived: nothing public moved.
    expect(await move('restore')).toMatchObject({ ok: true, to: 'draft' });
    expect(await move('archive')).toMatchObject({ ok: true, to: 'archived' });
    expect(rebuild).toHaveBeenCalledTimes(2);

    // Named, so it counts against this member's share; never urgent.
    for (const [options] of rebuild.mock.calls) expect(options).toEqual({ member: owner.id });
  });

  it('hands back what the limiter did, so the route can tell the member when it will show', async () => {
    const owner = await member();
    const id = await project(owner);
    const capped = vi.fn(
      async () => ({ triggered: false, reason: 'skipped', detail: 'member-cap' }) as const,
    );
    const published = await transitionProject(db, owner.id, id, 'publish', {
      rebuild: capped as never,
    });
    expect(published).toMatchObject({ ok: true, rebuild: { detail: 'member-cap' } });
    await transitionProject(db, owner.id, id, 'archive', { rebuild: capped as never });
    // Nothing public moved, nothing was asked, so there is nothing to tell.
    const restored = await transitionProject(db, owner.id, id, 'restore', {
      rebuild: capped as never,
    });
    expect(restored).toMatchObject({ ok: true, to: 'draft' });
    expect(restored).not.toHaveProperty('rebuild');
  });

  it('archiving a project a moderator already hid asks for none: the public saw nothing change', async () => {
    const owner = await member();
    const id = await project(owner, {
      publicationStatus: 'published',
      status: 'published',
      moderationState: 'restricted',
    });
    const rebuild = spy();
    expect(
      await transitionProject(db, owner.id, id, 'archive', { rebuild: rebuild as never }),
    ).toMatchObject({ ok: true });
    expect(rebuild).not.toHaveBeenCalled();
  });

  it('a refused transition asks for none', async () => {
    const owner = await member();
    const stranger = await member();
    const id = await project(owner);
    const rebuild = spy();
    expect(
      await transitionProject(db, stranger.id, id, 'publish', { rebuild: rebuild as never }),
    ).toMatchObject({ ok: false });
    expect(rebuild).not.toHaveBeenCalled();
  });

  it('listing or unlisting a published profile asks; any other profile edit, and an unpublished profile, do not', async () => {
    const owner = await member();
    const rebuild = spy();
    const patch = (body: Parameters<typeof updateProfile>[1]) =>
      updateProfile(owner, body, db, rebuild as never);
    await db
      .update(schema.memberProfiles)
      .set({
        username: `zz-rebuild-${n}`,
        displayName: 'ZZ Rebuild',
        primaryRole: 'Developer',
        cityId,
      })
      .where(eq(schema.memberProfiles.memberId, owner.id));

    // Not published yet: there is no public profile for the switch to change.
    expect(await patch({ visibility: 'unlisted' })).toMatchObject({ ok: true });
    expect(await patch({ visibility: 'public' })).toMatchObject({ ok: true });
    expect(rebuild).not.toHaveBeenCalled();

    const published = spy();
    expect(await publishProfile(owner, db, published)).toMatchObject({
      ok: true,
      rebuild: { triggered: true },
    });
    expect(published).toHaveBeenCalledExactlyOnceWith({ member: owner.id });

    // The editor sends `visibility` on every save; the same value is not a change.
    expect(await patch({ bio: 'A new line.', visibility: 'public' })).toMatchObject({ ok: true });
    expect(rebuild).not.toHaveBeenCalled();
    expect(await patch({ visibility: 'unlisted' })).toMatchObject({
      ok: true,
      rebuild: { triggered: true },
    });
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild.mock.calls[0]![0]).toEqual({ member: owner.id });
  });
});

describe('"Update public profile" pressed with nothing to update', () => {
  const builderOf = async (owner: Member) =>
    (
      await db
        .select({ id: schema.builders.id, updatedAt: schema.builders.updatedAt })
        .from(schema.builders)
        .where(eq(schema.builders.ownerMemberId, owner.id))
    )[0]!;

  async function publisher() {
    const owner = await member();
    await db
      .update(schema.memberProfiles)
      .set({
        username: `zz-repeat-${(n += 1)}`,
        displayName: 'ZZ Repeat',
        primaryRole: 'Developer',
        bio: 'First version.',
        cityId,
      })
      .where(eq(schema.memberProfiles.memberId, owner.id));
    return owner;
  }

  it('asks for no rebuild and leaves the row alone; a real update asks again', async () => {
    const owner = await publisher();
    const deploy = spy();

    // The first publication creates the page.
    const first = await publishProfile(owner, db, deploy);
    expect(first).toMatchObject({ ok: true, created: true, rebuild: { triggered: true } });
    expect(first).not.toHaveProperty('unchanged');
    expect(deploy).toHaveBeenCalledTimes(1);
    const built = await builderOf(owner);

    // Pressed again, twice, with nothing edited: the public profile already says all of it.
    for (let press = 0; press < 2; press += 1) {
      const again = await publishProfile(owner, db, deploy);
      expect(again).toMatchObject({ ok: true, created: false, unchanged: true });
      expect(again).not.toHaveProperty('rebuild');
    }
    expect(deploy).toHaveBeenCalledTimes(1);
    // Not a millisecond later: the account area compares this stamp with the website's copy,
    // and a new one with no rebuild behind it would read "Updating" until some other rebuild.
    expect((await builderOf(owner)).updatedAt).toEqual(built.updatedAt);

    // An edit, saved as a draft, then published: a real update.
    await updateProfile(owner, { bio: 'Second version.' }, db, spy() as never);
    const update = await publishProfile(owner, db, deploy);
    expect(update).toMatchObject({ ok: true, created: false, rebuild: { triggered: true } });
    expect(update).not.toHaveProperty('unchanged');
    expect(deploy).toHaveBeenCalledTimes(2);
    expect(deploy.mock.calls[1]![0]).toEqual({ member: owner.id });
    expect((await builderOf(owner)).updatedAt!.getTime()).toBeGreaterThan(
      built.updatedAt!.getTime(),
    );
  });

  it('a cleared field is a change, and so is a project that gains its credit', async () => {
    const owner = await publisher();
    const deploy = spy();
    await publishProfile(owner, db, deploy);

    // The bio taken out: stored as nothing, and not the same as before.
    await updateProfile(owner, { bio: '' }, db, spy() as never);
    expect(await publishProfile(owner, db, deploy)).not.toHaveProperty('unchanged');
    expect(deploy).toHaveBeenCalledTimes(2);

    // A project published without its credit row (the publish route adds it; this does not).
    // The profile itself is unchanged, and the project's page still gains a name.
    const id = await project(owner);
    await transitionProject(db, owner.id, id, 'publish', { rebuild: spy() as never });
    const credited = await publishProfile(owner, db, deploy);
    expect(credited).not.toHaveProperty('unchanged');
    expect(deploy).toHaveBeenCalledTimes(3);
    const { id: builderId } = await builderOf(owner);
    expect(
      await db
        .select()
        .from(schema.projectBuilders)
        .where(eq(schema.projectBuilders.builderId, builderId)),
    ).toHaveLength(1);

    // And once that is in, the next press is a repeat again.
    expect(await publishProfile(owner, db, deploy)).toMatchObject({ unchanged: true });
    expect(deploy).toHaveBeenCalledTimes(3);
  });
});

describe('claiming a profile', () => {
  const identity = (username?: string) =>
    ({
      linked_accounts: username
        ? [{ type: 'github_oauth', username, subject: `gh|${username}` }]
        : [],
    }) as unknown as User;

  /** A public profile from the archive that nobody owns yet, with a GitHub link to match. */
  async function unclaimed(slug: string) {
    const [builder] = await db
      .insert(schema.builders)
      .values({ slug, name: slug, cityId, role: 'Builder', status: 'published' })
      .returning({ id: schema.builders.id });
    await db.insert(schema.socialLinks).values({
      ownerType: 'builder',
      ownerId: builder!.id,
      position: 0,
      label: 'GitHub',
      url: `https://github.com/${slug}`,
    });
  }

  it('an approved claim asks for an ordinary rebuild; one waiting for a moderator asks for none', async () => {
    const slug = `zz-rebuild-claim-${(n += 1)}`;
    await unclaimed(slug);

    // No verified identity matches: a pending row, and nothing public changed.
    const waiting = spy();
    expect(
      await attemptClaim(await member(), slug, identity(), db, waiting as never),
    ).toMatchObject({ ok: true, status: 'pending' });
    expect(waiting).not.toHaveBeenCalled();

    // A verified GitHub identity matches the profile's own link: the page gets an owner.
    const approved = spy();
    const claimant = await member();
    expect(await attemptClaim(claimant, slug, identity(slug), db, approved as never)).toMatchObject(
      { ok: true, status: 'approved' },
    );
    expect(approved).toHaveBeenCalledTimes(1);
    expect(approved.mock.calls[0]![0]).toEqual({ member: claimant.id });

    // Already owned: refused, and no rebuild.
    const refused = spy();
    expect(
      await attemptClaim(await member(), slug, identity(slug), db, refused as never),
    ).toMatchObject({ ok: false });
    expect(refused).not.toHaveBeenCalled();
  });

  it('a member who claimed a profile and never pressed Publish still changes it by unlisting', async () => {
    const slug = `zz-rebuild-claim-${(n += 1)}`;
    await unclaimed(slug);
    const owner = await member();
    expect(await attemptClaim(owner, slug, identity(slug), db, spy() as never)).toMatchObject({
      status: 'approved',
    });

    // The public reader takes `visibility` through the builder they now own.
    const rebuild = spy();
    expect(
      await updateProfile(owner, { visibility: 'unlisted' }, db, rebuild as never),
    ).toMatchObject({
      ok: true,
    });
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild.mock.calls[0]![0]).toEqual({ member: owner.id });

    // Once a moderator has hidden that profile, the switch shows nowhere.
    await db
      .update(schema.builders)
      .set({ moderationState: 'restricted' })
      .where(eq(schema.builders.ownerMemberId, owner.id));
    expect(
      await updateProfile(owner, { visibility: 'public' }, db, rebuild as never),
    ).toMatchObject({
      ok: true,
    });
    expect(rebuild).toHaveBeenCalledTimes(1);
  });
});

describe('a staff takedown asks for an urgent rebuild', () => {
  it('hide and remove are urgent; restore is an ordinary one', async () => {
    const moderator = await member();
    const id = await project(null, { publicationStatus: 'published', status: 'published' });
    const rebuild = spy();
    const act = (action: 'hide' | 'remove' | 'restore') =>
      moderateProject(id, action, moderator.id, db, rebuild as never);

    expect(await act('hide')).toMatchObject({ ok: true, to: 'restricted' });
    expect(rebuild.mock.calls.at(-1)![0]).toEqual({ urgent: true });
    expect(await act('restore')).toMatchObject({ ok: true, to: 'clean' });
    expect(rebuild.mock.calls.at(-1)![0]).toEqual({ urgent: false });
    expect(await act('remove')).toMatchObject({ ok: true, to: 'removed' });
    expect(rebuild.mock.calls.at(-1)![0]).toEqual({ urgent: true });
    expect(rebuild).toHaveBeenCalledTimes(3);
    // A refused action (already removed) asks for nothing.
    expect(await act('hide')).toMatchObject({ ok: false });
    expect(rebuild).toHaveBeenCalledTimes(3);
  });

  it('a project its owner archived or returned to a draft can still be hidden, and that rebuild is urgent', async () => {
    // The moderator's banner says "Use Hide to take it down sooner" of such a project while its
    // old page is still served (`notPublicStays`). So a hide must not be refused there, nor
    // skipped as a change the public cannot see: the page is up until a rebuild lands.
    const moderator = await member();
    const owner = await member();
    const id = await project(owner);
    const move = (action: 'publish' | 'archive' | 'restore') =>
      transitionProject(db, owner.id, id, action, { rebuild: spy() as never });
    const rebuild = spy();
    const hide = () => moderateProject(id, 'hide', moderator.id, db, rebuild as never);

    expect(await move('publish')).toMatchObject({ ok: true, to: 'published' });
    expect(await move('archive')).toMatchObject({ ok: true, to: 'archived' });
    expect(await hide()).toMatchObject({ ok: true, from: 'clean', to: 'restricted' });
    expect(rebuild.mock.calls.map(([options]) => options)).toEqual([{ urgent: true }]);
    expect(await publication(id)).toEqual({
      publicationStatus: 'archived',
      moderationState: 'restricted',
    });

    await moderateProject(id, 'restore', moderator.id, db, spy() as never);
    expect(await move('restore')).toMatchObject({ ok: true, to: 'draft' });
    expect(await hide()).toMatchObject({ ok: true, from: 'clean', to: 'restricted' });
    expect(rebuild.mock.calls.map(([options]) => options)).toEqual([
      { urgent: true },
      { urgent: true },
    ]);
  });

  it('in the admin, a published record leaving `published` is urgent; publishing it is not', async () => {
    const [builder] = await db
      .insert(schema.builders)
      .values({
        slug: `zz-rebuild-b-${(n += 1)}`,
        name: 'ZZ',
        cityId,
        role: 'Builder',
        status: 'approved',
      })
      .returning({ id: schema.builders.id });
    const deploy = vi.fn(async (_options?: { urgent?: boolean }) => ({ triggered: true }) as const);
    const actor = { id: null as never, email: 'editor@example.test', role: 'admin' };
    const move = (action: 'publish' | 'archive' | 'restore', note?: string) =>
      transitionContent(db, {
        entityType: 'builder',
        entityId: builder.id,
        action,
        actor,
        note,
        deploy,
      });

    expect(await move('publish')).toMatchObject({ ok: true, to: 'published' });
    expect(deploy.mock.calls.at(-1)![0]).toEqual({ urgent: false });
    expect(await move('archive', 'Asked to be removed.')).toMatchObject({
      ok: true,
      to: 'archived',
    });
    expect(deploy.mock.calls.at(-1)![0]).toEqual({ urgent: true });
    expect(await move('restore', 'Put back in the queue.')).toMatchObject({
      ok: true,
      to: 'approved',
    });
    expect(deploy.mock.calls.at(-1)![0]).toEqual({ urgent: false });
  });

  it('tells the editor a held-back rebuild rides the next one', () => {
    expect(deployMessage({ triggered: false, reason: 'skipped', detail: 'daily-cap' })).toBe(
      'Saved. No new rebuild was started, so the site updates on the next rebuild, at the latest the nightly one.',
    );
  });
});

describe('a hook failure leaves the write in place', () => {
  it('a member publish stays published when the hook cannot be reached', async () => {
    const owner = await member();
    const id = await project(owner);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const result = await transitionProject(db, owner.id, id, 'publish', {
        rebuild: () => ask(0, {}, unreachable()),
      });
      expect(result).toMatchObject({ ok: true, to: 'published' });
    } finally {
      errors.mockRestore();
    }
    expect(await publication(id)).toMatchObject({ publicationStatus: 'published' });
  });

  it('a takedown stays down when the hook refuses, and when asking throws outright', async () => {
    const moderator = await member();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const id = await project(null, { publicationStatus: 'published', status: 'published' });
      expect(
        await moderateProject(id, 'hide', moderator.id, db, (options) =>
          ask(0, options, refuses()),
        ),
      ).toMatchObject({ ok: true, to: 'restricted' });
      expect(await publication(id)).toMatchObject({ moderationState: 'restricted' });

      // And when the call itself throws: the hook cannot be reached at all.
      const second = await project(null, { publicationStatus: 'published', status: 'published' });
      expect(
        await moderateProject(second, 'hide', moderator.id, db, (options) =>
          ask(MINUTE, options, unreachable()),
        ),
      ).toMatchObject({ ok: true, to: 'restricted' });
      expect(await publication(second)).toMatchObject({ moderationState: 'restricted' });
    } finally {
      errors.mockRestore();
    }
  });

  /**
   * A hide that changes nothing on the website is the failure a moderator most needs to see:
   * the record is hidden in the database, its page stays up, and nothing is on its way to
   * take it down. The writer hands back what the limiter did, and the route answers a yes or a
   * no. Never the reason: the reason is where a hook's address could be.
   */
  it('a takedown says whether the website was told, and is saved either way', async () => {
    const moderator = await member();
    const hide = async (rebuild: Parameters<typeof moderateProject>[4]) => {
      const id = await project(null, { publicationStatus: 'published', status: 'published' });
      const result = await moderateProject(id, 'hide', moderator.id, db, rebuild);
      expect(await publication(id)).toMatchObject({ moderationState: 'restricted' });
      if (!result.ok) throw new Error(result.error);
      return { id, result };
    };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // The hook answered: told.
      const told = await hide((options) => ask(0, options));
      expect(told.result.rebuild).toEqual({ triggered: true });
      expect(takedownAnswer('hide', told.result)).toEqual({ websiteTold: true });

      // Refused, unreachable, or no hook at all: saved, and not told.
      for (const fetch of [refuses(), unreachable()]) {
        const failed = await hide((options) => ask(5 * MINUTE, options, fetch));
        expect(failed.result).toMatchObject({ ok: true, to: 'restricted' });
        expect(takedownAnswer('hide', failed.result)).toEqual({ websiteTold: false });
        expect(takedownAnswer('remove', failed.result)).toEqual({ websiteTold: false });
      }
      const unset = await hide((options) => requestRebuild(options, { db, env: {} }));
      expect(unset.result.rebuild).toEqual({ triggered: false, reason: 'not-configured' });
      expect(takedownAnswer('hide', unset.result)).toEqual({ websiteTold: false });

      // The limiter never throws. If something standing in for it did, the hide still stands,
      // the answer is "not told", and the log has the kind of error and none of its text.
      errors.mockClear();
      const thrown = await hide(async () => {
        throw new TypeError(`Failed to parse URL from ${HOOK}`);
      });
      expect(thrown.result).toEqual({ ok: true, from: 'clean', to: 'restricted' });
      expect(takedownAnswer('hide', thrown.result)).toEqual({ websiteTold: false });
      expect(JSON.stringify(errors.mock.calls)).toContain('TypeError');
      expect(JSON.stringify(errors.mock.calls)).not.toContain('hook.invalid');

      // A restore answers nothing about it: held back, it rides the next rebuild.
      const restored = await moderateProject(told.id, 'restore', moderator.id, db, (options) =>
        ask(20 * MINUTE, options, refuses()),
      );
      expect(restored).toMatchObject({ ok: true, to: 'clean' });
      expect(takedownAnswer('restore', restored as never)).toEqual({});
    } finally {
      errors.mockRestore();
    }
  });

  it('the moderation routes answer it, and the controls say it only on a plain "no"', () => {
    for (const kind of ['projects', 'builders']) {
      const route = readFileSync(`src/pages/api/moderation/${kind}/[id].ts`, 'utf8');
      expect(route.replace(/\s+/g, ' '), kind).toContain(
        '{ success: true, moderationState: result.to, ...takedownAnswer(body.action, result) }',
      );
      // The limiter's outcome itself never goes into a response.
      expect(route, kind).not.toMatch(/result\.rebuild|detail|reason/);
    }
    const controls = readFileSync('src/components/react/ModeratorControls.tsx', 'utf8');
    const told = controls.indexOf('if (body.websiteTold === false) {');
    expect(told).toBeGreaterThan(-1);
    // Before the reload, and without one: a reload would show the hidden record and lose the line.
    expect(told).toBeLessThan(controls.indexOf('window.location.reload();'));
    expect(controls.slice(told, controls.indexOf('window.location.reload();'))).toContain(
      'setNotTold(true);',
    );
    expect(controls).toContain('{HIDDEN_NOT_TOLD}');
    expect(controls).toMatch(/notTold && \(\s*<div className="notice notice--error" role="alert">/);
  });
});

describe('who may ask for an urgent rebuild', () => {
  const sources = (dir: string): string[] =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(ts|tsx|astro)$/.test(file))
      .map((file) => join(dir, file).replace(/\\/g, '/'));
  const all = [...sources('src'), ...sources('admin/src')];
  const read = (file: string) => readFileSync(file, 'utf8');

  it('only the staff takedown paths pass `urgent`, and no member route does', () => {
    // An argument or an option literal that sets it. The limiter itself only reads
    // `options.urgent`, and declares it `urgent?:`.
    const passes = all.filter((file) =>
      /\burgent:\s/.test(read(file).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')),
    );
    expect(passes.sort()).toEqual(
      [
        // Member-site moderation: hide and remove, by a moderator or an owner.
        'src/server/moderation.ts',
        // The admin: a published record leaving `published`, disabling an
        // ambassador, removing an event's photo, and restrict / archive / delete in moderation.
        'admin/src/server/publishing.ts',
        'admin/src/server/ambassadors.ts',
        'admin/src/server/photos.ts',
        'admin/src/pages/api/moderation/content/[type]/[id]/[action].ts',
      ].sort(),
    );

    // The member routes: every API route but the two a moderator's controls call.
    const memberRoutes = sources('src/pages/api').filter((file) => !file.includes('/moderation/'));
    expect(memberRoutes.length).toBeGreaterThan(15);
    for (const file of memberRoutes) expect(read(file), file).not.toMatch(/\burgent\b/);
    // And the moderation routes take the role from the database row, never from the request.
    for (const file of sources('src/pages/api/moderation')) {
      expect(read(file), file).toContain("member.role !== 'moderator' && member.role !== 'owner'");
    }
  });

  // The save a member makes most often. The other member paths are run above with a spy; this
  // one is a route, so it is pinned by its source: it names the member, and never `urgent`.
  it('the project save route names the member whose save it is', () => {
    const route = read('src/pages/api/projects/[id].ts');
    expect(route).toContain('await requestRebuild({ member: member.id }, { db });');
    expect(route.match(/requestRebuild\(/g)).toHaveLength(1);
  });

  it('one module reads the deploy hook, and everything else goes through it', () => {
    const readers = all.filter((file) => read(file).includes('VERCEL_DEPLOY_HOOK_URL'));
    // The nightly cron names it in the message it logs when it is missing.
    expect(readers.sort()).toEqual(['src/pages/api/cron/rebuild.ts', 'src/server/rebuild.ts']);
    expect(read('src/pages/api/cron/rebuild.ts')).not.toMatch(
      /process\.env\.VERCEL_DEPLOY_HOOK_URL/,
    );
    expect(read('src/pages/api/cron/rebuild.ts')).toContain(
      'requestRebuild({ nightly: true }, { deadline })',
    );
    // Nothing else calls a hook of its own.
    for (const file of all) {
      if (file === 'src/server/rebuild.ts') continue;
      expect(read(file), file).not.toMatch(/fetch\(\s*hook\b/);
    }
  });
});
