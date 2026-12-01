/**
 * A moderator's report action moves the report and writes one audit entry with
 * a fixed past-tense note per action ("Report dismissed by moderator"), not the
 * old note built from the verb plus "d" ("dismissd"). Also: who may act, what a
 * second action on the same report logs, and what a bad id or a failed write
 * answers.
 *
 * And the content route beside it: a takedown there asks for an urgent
 * rebuild, because the public pages are built ahead of time.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';

const state = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../db/pool', () => ({ pooledDb: () => state.db }));
// The route imports the admin's `@/server/session`; vitest's `@` is the public src.
vi.mock('@/server/session', () => ({ assertSameOrigin: () => true }));
vi.mock('@/server/moderation', () => import('../admin/src/server/moderation'));
// The deploy trigger, recorded. It answers "refused" unless a test says otherwise, so a takedown
// is also shown to survive that.
const REFUSED = { triggered: false, reason: 'refused', detail: 'HTTP 500' } as const;
const deploys = vi.hoisted(() => ({
  calls: [] as unknown[],
  outcome: undefined as unknown,
}));
vi.mock('../admin/src/server/publishing', async (original) => ({
  ...(await original<typeof import('../admin/src/server/publishing')>()),
  triggerDeploy: async (options?: unknown) => {
    deploys.calls.push(options);
    return deploys.outcome ?? { triggered: false, reason: 'refused', detail: 'HTTP 500' };
  },
}));

import { POST } from '../admin/src/pages/api/moderation/reports/[id]/[action]';
import { POST as contentPOST } from '../admin/src/pages/api/moderation/content/[type]/[id]/[action]';
import { backTo, websiteNotTold } from '../admin/src/server/moderation';

const EMAIL = 'mod-report-action@example.com';
type Handler = (ctx: unknown) => Promise<Response>;

function call(
  handler: unknown,
  params: Record<string, string>,
  role = 'admin',
  headers: Record<string, string> = {},
) {
  return (handler as Handler)({
    request: new Request('https://admin.test/x', { method: 'POST', headers }),
    params,
    locals: { user: { id: adminId, email: EMAIL, role } },
  });
}

let db: TestDatabase;
let adminId: string;
let memberId: string;

beforeAll(async () => {
  db = await createTestDatabase();
  state.db = db;
  [{ id: adminId }] = await db
    .insert(schema.users)
    .values({ email: EMAIL, role: 'admin' })
    .returning({ id: schema.users.id });
  [{ id: memberId }] = await db
    .insert(schema.members)
    .values({ privyUserId: 'did:privy:report-action' })
    .returning({ id: schema.members.id });
});

afterAll(async () => {
  await db?.$close();
});

async function act(action: string, role = 'admin') {
  const [report] = await db
    .insert(schema.reports)
    .values({
      reporterMemberId: memberId,
      entityType: 'project',
      entityId: crypto.randomUUID(),
      reason: 'spam',
    })
    .returning({ id: schema.reports.id });
  const response = await call(POST, { id: report.id, action }, role);
  const [row] = await db.select().from(schema.reports).where(eq(schema.reports.id, report.id));
  const audit = await db
    .select()
    .from(schema.auditLog)
    .where(eq(schema.auditLog.entityId, report.id));
  return { response, row, audit };
}

describe('POST /api/moderation/reports/[id]/[action]', () => {
  it.each([
    ['dismiss', 'dismissed', true, 'Report dismissed by moderator'],
    ['triage', 'triaged', false, 'Report triaged by moderator'],
    ['investigate', 'investigating', false, 'Report investigated by moderator'],
    ['resolve', 'resolved', true, 'Report resolved by moderator'],
  ])('%s moves the report to %s and logs it by that name', async (action, status, closes, note) => {
    const { response, row, audit } = await act(action);
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe(`/reports/${row.id}`);
    expect(row.status).toBe(status);
    expect(row.resolvedAt !== null).toBe(closes);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: `report.${status}`,
      fromStatus: 'open',
      toStatus: status,
      actorId: adminId,
      actorEmail: EMAIL,
      note,
    });
  });

  it.each([
    ['an editor', 'dismiss', 'editor', 401],
    ['an unknown action', 'delete', 'admin', 400],
    // On every object's prototype, so an `in` check would let it through.
    ['toString as an action', 'toString', 'admin', 400],
  ])('refuses %s without writing', async (_label, action, role, status) => {
    const { response, row, audit } = await act(action, role);
    expect(response.status).toBe(status);
    expect(row.status).toBe('open');
    expect(audit).toHaveLength(0);
  });

  it('answers 400 for an id that is not a UUID, before it reaches the uuid column', async () => {
    const response = await call(POST, { id: 'abc', action: 'dismiss' });
    expect(response.status).toBe(400);
  });

  it('answers 404 for a report that does not exist', async () => {
    const response = await call(POST, { id: crypto.randomUUID(), action: 'dismiss' });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('No report with that id.');
  });

  it('logs a failed write with the action and id, and says nothing was saved', async () => {
    const id = crypto.randomUUID();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.db = { transaction: () => Promise.reject(new Error('pool timeout')) };
    try {
      const response = await call(POST, { id, action: 'resolve' });
      expect(response.status).toBe(500);
      expect(await response.text()).toBe(
        'Could not resolve this report. The change was not saved.',
      );
      expect(log).toHaveBeenCalledWith(`report resolve on ${id} failed`, expect.any(Error));
    } finally {
      state.db = db;
      log.mockRestore();
    }
  });
});

describe('a second action on the same report', () => {
  const open = async () =>
    (
      await db
        .insert(schema.reports)
        .values({
          reporterMemberId: memberId,
          entityType: 'project',
          entityId: crypto.randomUUID(),
          reason: 'spam',
        })
        .returning({ id: schema.reports.id })
    )[0]!.id;
  const auditFor = (id: string) =>
    db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id));

  it('the same action again writes no second audit row (the double-click)', async () => {
    const id = await open();
    expect((await call(POST, { id, action: 'dismiss' })).status).toBe(303);
    expect((await call(POST, { id, action: 'dismiss' })).status).toBe(303);
    expect(await auditFor(id)).toHaveLength(1);
  });

  it('a later action logs the status it moved from, not "open"', async () => {
    const id = await open();
    await call(POST, { id, action: 'triage' });
    await call(POST, { id, action: 'resolve' });
    const moves = (await auditFor(id)).map((a) => `${a.fromStatus}>${a.toStatus}`);
    expect(moves).toHaveLength(2);
    expect(new Set(moves)).toEqual(new Set(['open>triaged', 'triaged>resolved']));
  });
});

describe('POST /api/moderation/content/[type]/[id]/[action]', () => {
  it('refuses an editor', async () => {
    // Without the role check the random id would reach the database and answer 404.
    deploys.calls.length = 0;
    const response = await call(
      contentPOST,
      { type: 'project', id: crypto.randomUUID(), action: 'delete' },
      'editor',
    );
    expect(response.status).toBe(401);
    expect(deploys.calls).toEqual([]);
  });

  /**
   * The public pages are files, so a takedown shows after a rebuild. Restrict,
   * archive and delete ask for an urgent one, which the limiter never holds
   * back; restore asks for an ordinary one. The hook refusing changes nothing
   * that was written.
   */
  it('a takedown asks for an urgent rebuild, a restore for an ordinary one, and neither depends on the hook', async () => {
    const [city] = await db
      .insert(schema.cities)
      .values({
        slug: 'zz-mod-city',
        name: 'Mod City',
        region: 'Test',
        lat: 23,
        lon: 77,
        blurb: 'Fixture.',
        status: 'published',
      })
      .returning({ id: schema.cities.id });
    const [project] = await db
      .insert(schema.projects)
      .values({
        slug: 'zz-mod-project',
        title: 'Mod Project',
        category: 'product',
        cityId: city!.id,
        publicationStatus: 'published',
        status: 'published',
      })
      .returning({ id: schema.projects.id });
    const stateOf = async () =>
      (
        await db
          .select({ state: schema.projects.moderationState })
          .from(schema.projects)
          .where(eq(schema.projects.id, project!.id))
      )[0]!.state;

    for (const [action, state, urgent] of [
      ['restrict', 'restricted', true],
      ['restore', 'clean', false],
      ['archive', 'archived', true],
      ['delete', 'removed', true],
    ] as const) {
      deploys.calls.length = 0;
      const response = await call(contentPOST, { type: 'project', id: project!.id, action });
      expect(response.status, action).toBe(303);
      expect(await stateOf(), action).toBe(state);
      expect(deploys.calls, action).toEqual([{ urgent }]);
    }
  });

  /**
   * A takedown that did not reach the website. The record is hidden in the database and its
   * page stays up: the page the moderator comes back to has to say so. The route carries one
   * word in the address, and the write stands whatever the hook did.
   */
  it('comes back saying so when a takedown could start no rebuild, and only then', async () => {
    const [city] = await db
      .insert(schema.cities)
      .values({
        slug: 'zz-mod-told-city',
        name: 'Mod Told City',
        region: 'Test',
        lat: 23,
        lon: 77,
        blurb: 'Fixture.',
        status: 'published',
      })
      .returning({ id: schema.cities.id });
    const [project] = await db
      .insert(schema.projects)
      .values({
        slug: 'zz-mod-told',
        title: 'Mod Told',
        category: 'product',
        cityId: city!.id,
        publicationStatus: 'published',
        status: 'published',
      })
      .returning({ id: schema.projects.id });
    const report = 'https://admin.test/reports/0b0e0d0c-1111-4222-8333-444455556666';
    const act = async (action: string, outcome: unknown, referer?: string) => {
      deploys.outcome = outcome;
      const response = await call(
        contentPOST,
        { type: 'project', id: project!.id, action },
        'admin',
        referer ? { referer } : {},
      );
      deploys.outcome = undefined;
      expect(response.status, action).toBe(303);
      return response.headers.get('Location');
    };
    const stateOf = async () =>
      (
        await db
          .select({ state: schema.projects.moderationState })
          .from(schema.projects)
          .where(eq(schema.projects.id, project!.id))
      )[0]!.state;

    // The hook refused: hidden all the same, and the report page is told.
    expect(await act('restrict', REFUSED, report)).toBe(`${report}?website=not-told`);
    expect(await stateOf()).toBe('restricted');
    // The address the browser now sends back carries the word. A restore takes it off.
    expect(await act('restore', REFUSED, `${report}?website=not-told`)).toBe(report);
    // A takedown that started its rebuild goes back to the page exactly as it was named.
    expect(await act('restrict', { triggered: true }, `${report}?tab=audit#history`)).toBe(
      `${report}?tab=audit#history`,
    );
    expect(await act('restore', { triggered: true }, report)).toBe(report);
    // Unreachable, or no hook configured: the same as refused. Nothing but the one word.
    for (const outcome of [
      {
        triggered: false,
        reason: 'unreachable',
        detail: 'Failed to parse URL from <the deploy hook>',
      },
      { triggered: false, reason: 'not-configured' },
    ]) {
      const location = await act('delete', outcome, `${report}?tab=audit`);
      expect(location).toBe(`${report}?tab=audit&website=not-told`);
      expect(await stateOf()).toBe('removed');
      await act('restore', { triggered: true }, report);
    }
    // No Referer: the dashboard, which prints the sentence too.
    expect(await act('archive', REFUSED)).toBe('/moderation?website=not-told');
    expect(await act('restore', REFUSED)).toBe('/moderation');
  });

  it('the address it comes back to is left alone unless the word has to go on or come off', () => {
    const page = 'https://admin.test/reports/x?status=open&page=2#top';
    expect(backTo(page, false)).toBe(page);
    expect(backTo(page, true)).toBe(
      'https://admin.test/reports/x?status=open&page=2&website=not-told#top',
    );
    expect(backTo(`${page.replace('#top', '')}&website=not-told`, false)).toBe(
      'https://admin.test/reports/x?status=open&page=2',
    );
    expect(backTo('/moderation', true)).toBe('/moderation?website=not-told');
    // Said twice is said once.
    expect(backTo('/moderation?website=not-told', true)).toBe('/moderation?website=not-told');
    // Something that is not an address is passed through.
    expect(backTo('http://', true)).toBe('http://');
    expect(websiteNotTold(new URL('https://admin.test/moderation?website=not-told'))).toBe(true);
    expect(websiteNotTold(new URL('https://admin.test/moderation?website=1'))).toBe(false);
    expect(websiteNotTold(new URL('https://admin.test/moderation'))).toBe(false);
  });

  it('the report page and the dashboard print the sentence, and the report page only while held', () => {
    const read = (file: string) => readFileSync(file, 'utf8');
    const report = read('admin/src/pages/reports/[id].astro');
    expect(report).toContain('const notTold = held && websiteNotTold(Astro.url);');
    const dashboard = read('admin/src/pages/moderation/index.astro');
    expect(dashboard).toContain('const notTold = websiteNotTold(Astro.url);');
    for (const page of [report, dashboard]) {
      expect(page).toContain(
        "import { HIDDEN_NOT_TOLD } from '../../../../src/lib/website-update';",
      );
      expect(page.replace(/\s+/g, ' ')).toContain(
        'notTold && ( <p class="notice notice-error" role="alert"> {HIDDEN_NOT_TOLD} </p> )',
      );
    }
  });

  it('asks for no rebuild when nothing was written', async () => {
    deploys.calls.length = 0;
    const missing = await call(contentPOST, {
      type: 'project',
      id: crypto.randomUUID(),
      action: 'delete',
    });
    expect(missing.status).toBe(404);
    const unsupported = await call(contentPOST, {
      type: 'media',
      id: crypto.randomUUID(),
      action: 'archive',
    });
    expect(unsupported.status).toBe(400);
    expect(deploys.calls).toEqual([]);
  });
});
