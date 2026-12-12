/**
 * WHO ASKS FOR A REBUILD OUTSIDE THE MEMBER SITE: the admin's ambassador and
 * host edits, and the Baserow sync.
 *
 * The public pages are built ahead of time, so each of these has to ask for a
 * rebuild or its change waits for the nightly one, and none of them may ask
 * when nothing a visitor can see has changed: every build reads the whole
 * record from the database. `tests/rebuild.test.ts` pins the limiter and the
 * member's own paths, `tests/event-ingestion.test.ts` the events sync.
 *
 * The limiter is replaced by a spy here: these call `triggerDeploy()` and
 * `requestRebuild()` directly, not through an argument.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';
import { ensureProfileShell, provisionMember } from '../src/server/auth/member';

const asked = vi.hoisted(() => ({
  deploy: vi.fn(async (_options?: { urgent?: boolean }) => ({ triggered: true }) as const),
  rebuild: vi.fn(async (..._args: unknown[]) => ({ triggered: true }) as const),
  queue: vi.fn(),
}));

vi.mock('../admin/src/server/publishing', async (original) => ({
  ...(await original<typeof import('../admin/src/server/publishing')>()),
  triggerDeploy: asked.deploy,
}));
vi.mock('../src/server/rebuild', async (original) => ({
  ...(await original<typeof import('../src/server/rebuild')>()),
  requestRebuild: asked.rebuild,
}));
vi.mock('../src/server/integrations/baserow/config', () => ({
  baserowSettings: () => ({ enabled: true, config: {}, readToken: 'read', apiUrl: 'http://x' }),
}));
vi.mock('../src/server/integrations/baserow/client', () => ({
  createBaserowClient: () => ({}),
}));
vi.mock('../src/server/integrations/baserow/sync', () => ({
  startRun: async () => 'run-1',
  endRun: async () => {},
  pruneJobs: async () => {},
  reconcile: async () => ({}),
  runQueue: asked.queue,
}));
vi.mock('../db/pool', async (original) => ({
  ...(await original<typeof import('../db/pool')>()),
  pooledDb: () => db,
}));

import {
  correctEventHost,
  createAmbassador,
  linkMember,
  setAmbassadorStatus,
  updateAmbassador,
} from '../admin/src/server/ambassadors';
import { savedMessage, savedQuery } from '../admin/src/server/publishing';
import { runSync } from '../src/server/integrations/baserow/runtime';

let db: TestDatabase;
let cityId: string;
const actor = { id: '00000000-0000-0000-0000-0000000000ab', email: 'editor@withclaude.in' };

beforeAll(async () => {
  db = await createTestDatabase();
  await db
    .insert(schema.users)
    .values({ id: actor.id, email: actor.email, role: 'admin', active: true });
  const [city] = await db
    .insert(schema.cities)
    .values({
      slug: 'zz-trigger-city',
      name: 'Trigger City',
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

beforeEach(() => {
  asked.deploy.mockClear();
  asked.rebuild.mockClear();
  asked.queue.mockReset();
});

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
}

let n = 0;
async function ambassador(): Promise<string> {
  n += 1;
  const created = await createAmbassador(
    form({ name: `ZZ Trigger ${n}`, cityId, verifiedVia: 'Confirmed for the test' }),
    actor,
    db,
  );
  if (!created.ok) throw new Error(created.error);
  asked.deploy.mockClear();
  return created.id;
}

describe('the admin: an ambassador', () => {
  const edit = (id: string, name: string) =>
    updateAmbassador(id, form({ name, cityId, verifiedVia: 'Confirmed for the test' }), actor, db);

  it('an edit asks only when the ambassador is published and a field really changed', async () => {
    const id = await ambassador();
    // A draft is on no page.
    expect(await edit(id, 'ZZ Renamed Draft')).toEqual({ ok: true });
    expect(asked.deploy).not.toHaveBeenCalled();

    await setAmbassadorStatus(id, 'published', actor, db);
    asked.deploy.mockClear();
    // Saved with nothing changed: the form sends every field each time.
    expect(await edit(id, 'ZZ Renamed Draft')).toEqual({ ok: true });
    expect(asked.deploy).not.toHaveBeenCalled();

    // The answer carries what the limiter did, for the editor to be told.
    expect(await edit(id, 'ZZ Renamed Again')).toEqual({ ok: true, deploy: { triggered: true } });
    expect(asked.deploy).toHaveBeenCalledExactlyOnceWith();
  });

  it('publishing is an ordinary rebuild, disabling a published one is urgent, and a move between unpublished states is none', async () => {
    const id = await ambassador();
    expect(await setAmbassadorStatus(id, 'archived', actor, db)).toEqual({ ok: true });
    expect(await setAmbassadorStatus(id, 'draft', actor, db)).toEqual({ ok: true });
    expect(asked.deploy).not.toHaveBeenCalled();

    expect(await setAmbassadorStatus(id, 'published', actor, db)).toMatchObject({
      deploy: { triggered: true },
    });
    expect(asked.deploy).toHaveBeenLastCalledWith();

    // A takedown: never held back.
    expect(await setAmbassadorStatus(id, 'archived', actor, db)).toMatchObject({
      deploy: { triggered: true },
    });
    expect(asked.deploy).toHaveBeenLastCalledWith({ urgent: true });
    expect(asked.deploy).toHaveBeenCalledTimes(2);
  });

  it('linking and unlinking a member account each ask once; an unknown username asks for none', async () => {
    const id = await ambassador();
    const { member } = await provisionMember(`did:privy:trigger-${Date.now()}`, db);
    await ensureProfileShell(member, db);
    await db
      .update(schema.memberProfiles)
      .set({ username: 'zz-trigger-member' })
      .where(eq(schema.memberProfiles.memberId, member.id));

    expect(await linkMember(id, 'nobody-by-this-name', actor, db)).toMatchObject({ ok: false });
    expect(asked.deploy).not.toHaveBeenCalled();

    expect(await linkMember(id, 'zz-trigger-member', actor, db)).toMatchObject({
      ok: true,
      deploy: { triggered: true },
    });
    expect(await linkMember(id, null, actor, db)).toMatchObject({
      ok: true,
      deploy: { triggered: true },
    });
    expect(asked.deploy.mock.calls).toEqual([[], []]);
  });
});

describe('the admin: who hosted an event', () => {
  it('setting, crediting and clearing a host each ask once; a refused correction asks for none', async () => {
    const id = await ambassador();
    const [event] = await db
      .insert(schema.events)
      .values({
        slug: 'zz-trigger-event',
        title: 'ZZ Trigger Event',
        format: 'workshop',
        cityId,
        date: '2026-12-09',
        startTime: '09:00:00',
        venueName: 'A Venue',
        summary: 'Fixture.',
        status: 'published',
      } as never)
      .returning({ id: schema.events.id });

    expect(
      await correctEventHost(
        '00000000-0000-0000-0000-000000000000',
        { ambassadorId: id, role: 'primary_host' },
        actor,
        db,
      ),
    ).toMatchObject({ ok: false });
    // A credit that is not the primary host cannot be cleared without its ambassador.
    expect(
      await correctEventHost(event!.id, { ambassadorId: null, role: 'co_host' }, actor, db),
    ).toMatchObject({ ok: false });
    expect(asked.deploy).not.toHaveBeenCalled();

    for (const [ambassadorId, role] of [
      [id, 'primary_host'],
      [id, 'co_host'],
      [null, 'primary_host'],
    ] as const) {
      expect(await correctEventHost(event!.id, { ambassadorId, role }, actor, db)).toEqual({
        ok: true,
        deploy: { triggered: true },
      });
    }
    // Ordinary rebuilds, all three.
    expect(asked.deploy.mock.calls).toEqual([[], [], []]);
  });
});

describe('the admin: what the editor is told', () => {
  it('a save that asked says what the limiter did; one that did not just says saved', () => {
    expect(savedQuery({})).toBe('?saved=1');
    expect(savedMessage({ triggered: true })).toBe(
      'Saved. A rebuild is running. The site updates when it finishes.',
    );
    const held = { triggered: false, reason: 'skipped', detail: 'daily-cap' } as const;
    expect(savedMessage(held)).toBe(
      'Saved. No new rebuild was started, so the site updates on the next rebuild, at the latest the nightly one.',
    );
    expect(savedQuery({ deploy: held })).toBe(`?rebuild=${encodeURIComponent(savedMessage(held))}`);
  });
});

describe('the Baserow sync', () => {
  const counts = (some: Record<string, number>) => ({
    claimed: 0,
    applied: 0,
    unchanged: 0,
    held: 0,
    quarantined: 0,
    skipped: 0,
    tombstoned: 0,
    failed: 0,
    enqueued: 0,
    ...some,
  });
  const run = (some: Record<string, number>) => {
    asked.queue.mockResolvedValueOnce(counts(some));
    return runSync('webhook', { reconcileFirst: false, budgetMs: 1_000 });
  };

  it.each([['applied'], ['held'], ['tombstoned']])(
    'a run that %s a row asks for one ordinary rebuild, naming no member',
    async (kind) => {
      expect(await run({ claimed: 1, [kind]: 1 })).toMatchObject({ ran: true });
      // With the run's deadline, so a rebuild the hook's 20 seconds no longer fit is skipped.
      expect(asked.rebuild).toHaveBeenCalledExactlyOnceWith(
        {},
        { db, deadline: expect.objectContaining({ at: expect.any(Number) }) },
      );
    },
  );

  it('a run that changed no public record asks for none', async () => {
    // The usual webhook: the row's content is what it was.
    await run({ claimed: 3, unchanged: 3 });
    // Rows it could not apply, or left alone, changed nothing a visitor sees.
    await run({ claimed: 3, quarantined: 1, skipped: 1, failed: 1 });
    await run({ enqueued: 4 });
    expect(asked.rebuild).not.toHaveBeenCalled();
  });

  it('a run that fails asks for none', async () => {
    asked.queue.mockRejectedValueOnce(new Error('pool timeout'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await runSync('reconcile', { reconcileFirst: true, budgetMs: 1_000 })).toMatchObject({
        ran: false,
        reason: 'run failed',
      });
    } finally {
      errors.mockRestore();
    }
    expect(asked.rebuild).not.toHaveBeenCalled();
  });
});
