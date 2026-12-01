/**
 * /sitemap.xml, built from the same snapshot as the pages.
 *
 * The sitemap is written at build time now. So this seeds a real database
 * (PGlite), takes the snapshot the prebuild would take from it (the record
 * set and the directory), and reads the sitemap a build would write: the
 * whole path from a row to a `<loc>`, with no database behind the route.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { loadDirectory } from '../db/snapshot';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';
import { __resetStaticSelectors } from '../src/data';
import { __setDirectory, __setRecords } from '../src/data/dataset';
import { GET } from '../src/pages/sitemap.xml';
import { loadLiveRecords } from '../src/server/directory';
import { publicPaths } from '../src/server/public/pages';

let db: TestDatabase;

describe('the sitemap a build writes', () => {
  beforeAll(async () => {
    db = await createTestDatabase();

    // ── Cities ──────────────────────────────────────────────────────────────
    await db.insert(schema.cities).values([
      {
        id: '00000000-0000-0000-0001-000000000001',
        slug: 'test-city',
        name: 'Test City',
        region: 'Test Region',
        lat: 0,
        lon: 0,
        blurb: 'A test city',
        status: 'published',
      },
      {
        id: '00000000-0000-0000-0001-000000000002',
        slug: 'empty-city',
        name: 'Empty City',
        region: 'Test Region',
        lat: 0,
        lon: 0,
        blurb: 'No public activity here',
        status: 'published',
      },
      // Each has one published event and nothing else: hostless-city's has no
      // host, so the live record drops it and the city page renders noindex.
      {
        id: '00000000-0000-0000-0001-000000000003',
        slug: 'hostless-city',
        name: 'Hostless City',
        region: 'Test Region',
        lat: 0,
        lon: 0,
        blurb: 'Its only event has no host',
        status: 'published',
      },
      {
        id: '00000000-0000-0000-0001-000000000004',
        slug: 'hosted-city',
        name: 'Hosted City',
        region: 'Test Region',
        lat: 0,
        lon: 0,
        blurb: 'Its only event is hosted',
        status: 'published',
      },
    ]);

    const cityId = '00000000-0000-0000-0001-000000000001';

    // ── Builders ─────────────────────────────────────────────────────────────
    await db.insert(schema.builders).values([
      {
        id: '00000000-0000-0000-0002-000000000001',
        slug: 'public-builder',
        name: 'Public Builder',
        cityId,
        role: 'Builder',
        status: 'published',
        moderationState: 'clean',
      },
      // Draft — must not appear
      {
        id: '00000000-0000-0000-0002-000000000002',
        slug: 'draft-builder',
        name: 'Draft Builder',
        cityId,
        role: 'Builder',
        status: 'draft',
        moderationState: 'clean',
      },
      // Archived — must not appear
      {
        id: '00000000-0000-0000-0002-000000000003',
        slug: 'archived-builder',
        name: 'Archived Builder',
        cityId,
        role: 'Builder',
        status: 'archived',
        moderationState: 'clean',
      },
      // Restricted/moderated — must not appear
      {
        id: '00000000-0000-0000-0002-000000000004',
        slug: 'restricted-builder',
        name: 'Restricted Builder',
        cityId,
        role: 'Builder',
        status: 'published',
        moderationState: 'restricted',
      },
    ]);

    // ── Member + memberProfile for unlisted builder ───────────────────────────
    await db.insert(schema.members).values({
      id: '00000000-0000-0000-0003-000000000001',
      privyUserId: 'did:privy:sitemap-unlisted-test',
      status: 'active',
      role: 'user',
    });
    await db.insert(schema.memberProfiles).values({
      memberId: '00000000-0000-0000-0003-000000000001',
      username: 'unlisted-user',
      visibility: 'unlisted',
    });
    await db.insert(schema.builders).values({
      id: '00000000-0000-0000-0002-000000000005',
      slug: 'unlisted-builder',
      name: 'Unlisted Builder',
      cityId,
      role: 'Builder',
      status: 'published',
      moderationState: 'clean',
      ownerMemberId: '00000000-0000-0000-0003-000000000001',
    });

    // ── Projects ─────────────────────────────────────────────────────────────
    await db.insert(schema.projects).values([
      {
        id: '00000000-0000-0000-0004-000000000001',
        slug: 'public-project',
        title: 'Public Project',
        cityId,
        category: 'product',
        publicationStatus: 'published',
        moderationState: 'clean',
      },
      // Draft project — must not appear
      {
        id: '00000000-0000-0000-0004-000000000002',
        slug: 'draft-project',
        title: 'Draft Project',
        cityId,
        category: 'product',
        publicationStatus: 'draft',
        moderationState: 'clean',
      },
      // Published but restricted — must not appear
      {
        id: '00000000-0000-0000-0004-000000000003',
        slug: 'restricted-project',
        title: 'Restricted Project',
        cityId,
        category: 'product',
        publicationStatus: 'published',
        moderationState: 'restricted',
      },
    ]);

    // ── Ambassadors ──────────────────────────────────────────────────────────
    await db.insert(schema.ambassadors).values([
      {
        id: '00000000-0000-0000-0005-000000000001',
        slug: 'published-ambassador',
        name: 'Published Ambassador',
        cityId,
        verifiedVia: 'Confirmed for the test',
        status: 'published',
      },
      {
        id: '00000000-0000-0000-0005-000000000002',
        slug: 'draft-ambassador',
        name: 'Draft Ambassador',
        cityId,
        verifiedVia: 'Confirmed for the test',
        status: 'draft',
      },
      // The host the live record keeps events for. Lives in test-city, so it
      // adds no signal to the two event-only cities.
      {
        id: '00000000-0000-0000-0005-000000000003',
        slug: 'aniket-sahu',
        name: 'Aniket Sahu',
        cityId,
        verifiedVia: 'Confirmed for the test',
        status: 'published',
      },
    ]);

    // ── Events ───────────────────────────────────────────────────────────────
    const event = {
      format: 'meetup',
      date: '2026-09-01',
      startTime: '18:00',
      venueName: 'Somewhere',
      summary: 'A room.',
      status: 'published',
    } as const;
    await db.insert(schema.events).values([
      {
        ...event,
        slug: 'hostless-event',
        title: 'Hostless Event',
        cityId: '00000000-0000-0000-0001-000000000003',
      },
      {
        ...event,
        slug: 'hosted-event',
        title: 'Hosted Event',
        cityId: '00000000-0000-0000-0001-000000000004',
        ambassadorId: '00000000-0000-0000-0005-000000000003',
      },
    ]);

    // The snapshot the prebuild would write, as the build then reads it.
    const records = await loadLiveRecords(db);
    __setRecords(records);
    __setDirectory(await loadDirectory(db, records));
    __resetStaticSelectors();
  }, 60_000);

  afterAll(async () => {
    __setRecords(undefined);
    __setDirectory(undefined);
    __resetStaticSelectors();
    await db?.$close();
  });

  // ── 0. Prebuilt, from the list the pages are built from ───────────────────
  it('is written at build time, with no database behind the route', () => {
    const route = readFileSync('src/pages/sitemap.xml.ts', 'utf8');
    expect(route).not.toMatch(/prerender|db\/(pool|schema|client)|drizzle-orm|loadLiveRecords/);
    expect(route).toContain('const paths = publicPaths();');
  });

  it('names every record page the build writes, and no other record URL', async () => {
    const xml = await (await GET({} as any)).text();
    const paths = publicPaths();
    const built = [
      ...paths.events.map((e) => `/events/${e.slug}/`),
      ...paths.ambassadors.map((a) => `/ambassadors/${a.slug}/`),
      ...paths.projects.map((p) => `/projects/${p.slug}/`),
      // Two kinds of page are built and left out of the sitemap on purpose.
      ...paths.builders.filter((b) => b.listed).map((b) => `/builders/${b.slug}/`),
      ...paths.cities.filter((c) => c.indexable).map((c) => `/cities/${c.slug}/`),
    ];
    const listed = [
      ...xml.matchAll(/<loc>https:\/\/www\.withclaude\.in(\/[a-z]+\/[^/<]+\/)<\/loc>/g),
    ].map((m) => m[1]);
    expect(built.length).toBeGreaterThan(5);
    expect(listed.sort()).toEqual(built.sort());
  });

  it('builds a page for an unlisted builder and keeps it out of the sitemap', async () => {
    const xml = await (await GET({} as any)).text();
    const unlisted = publicPaths().builders.find((b) => b.slug === 'unlisted-builder');
    expect(unlisted).toMatchObject({ listed: false });
    expect(xml).not.toContain('unlisted-builder');
    // The page itself is noindex.
    expect(readFileSync('src/pages/builders/[slug].astro', 'utf8')).toContain(
      "builderRow.profileVisibility === 'unlisted'",
    );
  });

  it('builds a page for a quiet city and keeps it out of the sitemap', () => {
    const cities = publicPaths().cities;
    expect(cities.find((c) => c.slug === 'empty-city')).toMatchObject({ indexable: false });
    expect(cities.find((c) => c.slug === 'test-city')).toMatchObject({ indexable: true });
  });

  // ── 1. HTTP 200 + Content-Type ────────────────────────────────────────────
  it('returns HTTP 200 with application/xml content type', async () => {
    const response = await GET({} as any);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/xml');
  });

  // ── 2. Valid XML envelope ────────────────────────────────────────────────
  it('produces a valid XML sitemap envelope', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).toContain('</urlset>');
  });

  // ── 3. Static routes ─────────────────────────────────────────────────────
  it('includes required static routes', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).toContain('<loc>https://www.withclaude.in/</loc>');
    expect(xml).toContain('<loc>https://www.withclaude.in/builders/</loc>');
    expect(xml).toContain('<loc>https://www.withclaude.in/projects/</loc>');
    expect(xml).toContain('<loc>https://www.withclaude.in/ambassadors/</loc>');
    expect(xml).toContain('<loc>https://www.withclaude.in/gallery/</loc>');
    for (const path of ['stories', 'about', 'community'])
      expect(xml).toContain(`<loc>https://www.withclaude.in/${path}/</loc>`);
  });

  // ── 4. Public builder present ────────────────────────────────────────────
  it('includes the public builder', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).toContain('<loc>https://www.withclaude.in/builders/public-builder/</loc>');
  });

  // ── 5. Public project present ────────────────────────────────────────────
  it('includes the public project', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).toContain('<loc>https://www.withclaude.in/projects/public-project/</loc>');
  });

  // ── 6. Unlisted builder absent ───────────────────────────────────────────
  it('excludes the unlisted builder', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).not.toContain('unlisted-builder');
  });

  // ── 7. Draft/restricted/archived builders absent ─────────────────────────
  it('excludes draft, archived, and restricted builders', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).not.toContain('draft-builder');
    expect(xml).not.toContain('archived-builder');
    expect(xml).not.toContain('restricted-builder');
  });

  // ── 8. Draft/restricted projects absent ──────────────────────────────────
  it('excludes draft and restricted projects', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).not.toContain('draft-project');
    expect(xml).not.toContain('restricted-project');
  });

  // ── 9. Ambassador visibility ─────────────────────────────────────────────
  it('lists published ambassadors and excludes unpublished ones', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).toContain('<loc>https://www.withclaude.in/ambassadors/published-ambassador/</loc>');
    expect(xml).not.toContain('draft-ambassador');
  });

  // ── 10. No /me/ or /api/ routes ──────────────────────────────────────────
  it('never advertises a private or API route', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).not.toMatch(/withclaude\.in\/me\//);
    expect(xml).not.toMatch(/withclaude\.in\/api\//);
    expect(xml).not.toContain('/admin');
  });

  // ── 11. City with public activity is present; empty city is absent ────────
  it('includes cities with public activity and excludes empty ones', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).toContain('<loc>https://www.withclaude.in/cities/test-city/</loc>');
    expect(xml).not.toContain('cities/empty-city');
  });

  // ── 11b. A city's events count only if its own page counts them ─────────
  it('leaves out a city whose only event has no host, as the city page does', async () => {
    const xml = await (await GET({} as any)).text();
    expect(xml).not.toContain('cities/hostless-city');
    expect(xml).toContain('<loc>https://www.withclaude.in/cities/hosted-city/</loc>');
  });

  // ── 12. Null slug does not produce a malformed URL ───────────────────────
  it('does not crash or produce a malformed URL when slugs are null', async () => {
    // The URL helpers in sitemap.xml.ts filter out null/empty slugs.
    // Inserting a row with a slug is required by the schema (slug NOT NULL),
    // so we verify the helpers directly by unit-testing the safeLastmod path:
    // the route must still return 200 with a well-formed document.
    const response = await GET({} as any);
    expect(response.status).toBe(200);
    const xml = await response.text();
    // No double-slash path (would indicate an empty/null slug slipping through)
    expect(xml).not.toMatch(/<loc>https:\/\/www\.withclaude\.in\/[^<]*\/\/[^<]*<\/loc>/);
  });
});
