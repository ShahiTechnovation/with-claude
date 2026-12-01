/**
 * WHAT THE PROJECT AND BUILDER PAGES ARE BUILT FROM, AND WHO SEES THE REST.
 *
 * Those pages were rendered per request, each one reading the database. They
 * are files now, built from the `directory` section of the prebuild's
 * snapshot (`loadDirectory()` in `db/snapshot.ts`). This runs that loader on a
 * real PostgreSQL (PGlite) and checks, against the readers the pages used to
 * call directly:
 *
 *   · a page exists for every public project and builder, and for no other;
 *   · each page holds what the on-demand page showed;
 *   · the snapshot survives the trip through JSON the build reads it from.
 *
 * And the moderator's routes, which are the only way left to see a record
 * that is not public: nobody else gets one, and nothing is read for them.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';

let db: TestDatabase;
const pool = vi.hoisted(() => ({ opened: 0 }));
const moderator = vi.hoisted(() => ({ is: false }));

vi.mock('../db/pool', async (original) => ({
  ...(await original<typeof import('../db/pool')>()),
  pooledDb: () => {
    pool.opened += 1;
    return db;
  },
}));
vi.mock('../src/server/moderation', () => ({
  isRequestModerator: async () => moderator.is,
}));

import { loadDirectory } from '../db/snapshot';
import { __resetStaticSelectors } from '../src/data';
import { __setDirectory, __setRecords, type PublicDirectory } from '../src/data/dataset';
import { loadRecordSet } from '../src/data/source-db';
import {
  builderPage,
  eventProjects,
  moderatorBuilder,
  moderatorProject,
  projectArchive,
  projectGroups,
  projectPage,
  publicPaths,
} from '../src/server/public/pages';
import {
  allPublicProjectCards,
  getProjectDetail,
  listPublicProjects,
  publicProjectCountForEvent,
  publicProjectsForBuilder,
  publicProjectsForEvent,
  relatedPublicProjects,
} from '../src/server/public/projects';
import { getPublicBuilderBySlug } from '../src/server/directory';

let directory: PublicDirectory;
let eventId: string;
let quietEventId: string;

const request = new Request('https://www.withclaude.in/me/moderate/projects/x/');

beforeAll(async () => {
  db = await createTestDatabase();
  const [city] = await db
    .insert(schema.cities)
    .values({
      slug: 'pp-city',
      name: 'Prebuilt City',
      region: 'Test',
      lat: 23,
      lon: 77,
      blurb: 'Fixture.',
      status: 'published',
    })
    .returning({ id: schema.cities.id });

  const event = (slug: string, date: string) =>
    db
      .insert(schema.events)
      .values({
        slug,
        title: slug,
        format: 'hackathon',
        cityId: city!.id,
        date,
        startTime: '10:00',
        venueName: 'Hall',
        summary: 'A day.',
        status: 'published',
      })
      .returning({ id: schema.events.id })
      .then((rows) => rows[0]!.id);
  eventId = await event('pp-build-day', '2026-09-20');
  quietEventId = await event('pp-quiet-day', '2026-09-21');

  const project = async (slug: string, o: Partial<typeof schema.projects.$inferInsert> = {}) => {
    const [row] = await db
      .insert(schema.projects)
      .values({
        slug,
        title: slug,
        summary: 'A complete tagline.',
        category: 'product',
        cityId: city!.id,
        builtAtEventId: eventId,
        publicationStatus: 'published',
        status: 'published',
        moderationState: 'clean',
        publishedAt: new Date('2026-10-01T00:00:00Z'),
        updatedAt: new Date('2026-10-02T00:00:00Z'),
        ...o,
      })
      .returning({ id: schema.projects.id });
    return row!.id;
  };
  // Fifteen on one event: more than the twelve its page shows, more than the three neighbours.
  const ids: string[] = [];
  for (let i = 1; i <= 15; i += 1)
    ids.push(await project(`pp-project-${String(i).padStart(2, '0')}`));
  await project('pp-independent', { builtAtEventId: null });
  await project('pp-hidden', { moderationState: 'restricted' });
  await project('pp-draft', { publicationStatus: 'draft', status: 'draft' });
  await project('pp-deleted', { deletedAt: new Date() });

  const builder = (slug: string, o: Partial<typeof schema.builders.$inferInsert> = {}) =>
    db
      .insert(schema.builders)
      .values({ slug, name: slug, cityId: city!.id, role: 'Builder', status: 'published', ...o })
      .returning({ id: schema.builders.id })
      .then((rows) => rows[0]!.id);
  const credited = await builder('pp-builder');
  await builder('pp-builder-hidden', { moderationState: 'restricted' });
  await builder('pp-builder-pending', { status: 'pending' });
  await db.insert(schema.projectBuilders).values([
    { projectId: ids[0]!, builderId: credited, position: 0 },
    { projectId: ids[1]!, builderId: credited, position: 0 },
  ]);

  directory = await loadDirectory(db, await loadRecordSet(db));
}, 120_000);

afterAll(async () => {
  __setRecords(undefined);
  __setDirectory(undefined);
  __resetStaticSelectors();
  await db?.$close();
});

describe('the directory the prebuild writes', () => {
  it('has a page for every public project and for no other', async () => {
    const cards = await allPublicProjectCards(db);
    expect(Object.keys(directory.projects).sort()).toEqual(cards.map((c) => c.slug).sort());
    expect(cards).toHaveLength(16);
    for (const slug of ['pp-hidden', 'pp-draft', 'pp-deleted']) {
      expect(directory.projects[slug], slug).toBeUndefined();
      expect(directory.cards.map((c) => c.slug)).not.toContain(slug);
    }
    expect(directory.cards).toEqual(cards);
  });

  it('holds on each project page what the on-demand page showed', async () => {
    for (const slug of ['pp-project-01', 'pp-project-09', 'pp-independent']) {
      const page = directory.projects[slug]!;
      const project = (await getProjectDetail(db, slug))!;
      expect(page.project).toEqual(project);
      expect(page.project.isPublic).toBe(true);
      expect(page.related).toEqual(await relatedPublicProjects(db, project, 3));
      expect(page.eventTotal).toBe(
        project.event ? await publicProjectCountForEvent(db, project.event.id) : 0,
      );
    }
    expect(directory.projects['pp-project-01']!.related).toHaveLength(3);
    expect(directory.projects['pp-project-01']!.eventTotal).toBe(15);
    expect(directory.projects['pp-independent']!.eventTotal).toBe(0);
  });

  it('holds for each event the twelve projects its page shows and the true count', async () => {
    expect(Object.keys(directory.events)).toEqual([eventId]);
    expect(directory.events[eventId]).toEqual({
      items: await publicProjectsForEvent(db, eventId, 12),
      total: await publicProjectCountForEvent(db, eventId),
    });
    expect(directory.events[eventId]!.items).toHaveLength(12);
    expect(directory.events[eventId]!.total).toBe(15);
    // An event nothing was built at has no entry: its page reads "none" without one.
    expect(directory.events[quietEventId]).toBeUndefined();
  });

  it('has a page for every public builder, with their projects, and for no other', async () => {
    expect(Object.keys(directory.builders)).toEqual(['pp-builder']);
    const row = (await getPublicBuilderBySlug('pp-builder', db))!;
    expect(directory.builders['pp-builder']).toEqual({
      builder: row,
      projects: await publicProjectsForBuilder(db, row),
    });
    expect(directory.builders['pp-builder']!.projects.map((p) => p.slug).sort()).toEqual([
      'pp-project-01',
      'pp-project-02',
    ]);
  });

  it('keeps the totals and facets of the unfiltered directory, without a second copy of the cards', async () => {
    const live = await listPublicProjects(db);
    expect(directory.archive).toEqual({ ...live, items: [] });
    expect(directory.archive.totalPublic).toBe(16);
    expect(directory.archive.atEvents).toBe(15);
  });
});

describe('the pages read it back from the snapshot file', () => {
  beforeAll(async () => {
    // As the build reads it: through JSON, where a Date is a string.
    const stored = JSON.parse(JSON.stringify(directory)) as PublicDirectory;
    __setRecords(await loadRecordSet(db));
    __setDirectory(stored);
    __resetStaticSelectors();
  });

  it('a project page, with its dates as the strings JSON holds', () => {
    const page = projectPage('pp-project-01')!;
    expect(page.project.slug).toBe('pp-project-01');
    expect(page.project.publishedAt).toBe('2026-10-01T00:00:00.000Z');
    expect(page.project.updatedAt).toBe('2026-10-02T00:00:00.000Z');
    expect(page.related).toHaveLength(3);
    expect(projectPage('pp-hidden')).toBeNull();
    expect(projectPage('no-such-project')).toBeNull();
  });

  it("an event's projects, and none for an event with no entry", () => {
    expect(eventProjects(eventId).total).toBe(15);
    expect(eventProjects(quietEventId)).toEqual({ items: [], total: 0 });
    // An id from the TypeScript record is not a UUID; it simply has no entry.
    expect(eventProjects('evt-not-a-uuid')).toEqual({ items: [], total: 0 });
  });

  it('a builder page, the directory and its groups', () => {
    expect(builderPage('pp-builder')!.builder.name).toBe('pp-builder');
    expect(builderPage('pp-builder-hidden')).toBeNull();
    expect(projectArchive().totalPublic).toBe(16);
    const groups = projectGroups();
    expect(groups.map((g) => g.event?.slug ?? null)).toEqual(['pp-build-day', null]);
    expect(groups.flatMap((g) => g.items)).toHaveLength(16);
  });

  it('opens no database connection to do any of it', () => {
    pool.opened = 0;
    projectPage('pp-project-01');
    eventProjects(eventId);
    builderPage('pp-builder');
    projectArchive();
    projectGroups();
    publicPaths();
    expect(pool.opened).toBe(0);
  });

  it('names the pages to build from the same entries', () => {
    const paths = publicPaths();
    expect(paths.projects.map((p) => p.slug).sort()).toEqual(
      Object.keys(directory.projects).sort(),
    );
    expect(paths.builders).toEqual([expect.objectContaining({ slug: 'pp-builder', listed: true })]);
  });
});

describe("the moderator's view", () => {
  beforeEach(() => {
    pool.opened = 0;
    moderator.is = false;
  });

  it('gives everyone else nothing, and reads nothing to decide that', async () => {
    for (const slug of ['pp-project-01', 'pp-hidden', 'no-such-project']) {
      expect(await moderatorProject(request, slug), slug).toBeNull();
    }
    for (const slug of ['pp-builder', 'pp-builder-hidden', 'no-such-builder']) {
      expect(await moderatorBuilder(request, slug), slug).toBeNull();
    }
    expect(pool.opened).toBe(0);
  });

  it('shows a moderator a hidden project, as it is now, with no neighbours', async () => {
    moderator.is = true;
    const page = (await moderatorProject(request, 'pp-hidden'))!;
    expect(page.project).toMatchObject({
      slug: 'pp-hidden',
      isPublic: false,
      moderationState: 'restricted',
    });
    expect(page.related).toEqual([]);
    expect(page.eventTotal).toBe(0);
  });

  it('shows a moderator a public project with what its page shows', async () => {
    moderator.is = true;
    const page = (await moderatorProject(request, 'pp-project-01'))!;
    expect(page.project.isPublic).toBe(true);
    expect(page.related).toHaveLength(3);
    expect(page.eventTotal).toBe(15);
  });

  it('shows a moderator a hidden builder, and a builder with their projects', async () => {
    moderator.is = true;
    const hidden = (await moderatorBuilder(request, 'pp-builder-hidden'))!;
    expect(hidden.builder).toMatchObject({
      slug: 'pp-builder-hidden',
      moderationState: 'restricted',
    });
    const shown = (await moderatorBuilder(request, 'pp-builder'))!;
    expect(shown.projects).toHaveLength(2);
  });

  it('answers a moderator the same nothing for a slug that names no record', async () => {
    moderator.is = true;
    expect(await moderatorProject(request, 'no-such-project')).toBeNull();
    expect(await moderatorProject(request, '../etc/passwd')).toBeNull();
    expect(await moderatorBuilder(request, 'no-such-builder')).toBeNull();
    expect(await moderatorBuilder(request, 'Not A Slug')).toBeNull();
  });
});
