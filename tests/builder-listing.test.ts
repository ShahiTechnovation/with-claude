/**
 * THE BUILDERS LISTING AND THE BUILDER PAGES — what the next build shows.
 *
 * /builders/ and /builders/[slug]/ are built ahead of time, from the snapshot
 * the prebuild takes of the database. So "does this builder appear" is a
 * question about that snapshot, and this asks it the way a build does:
 *
 *   the listing   `RecordSelectors.publicBuilders` over `loadRecordSet()`
 *   the pages     `loadDirectory().builders`, one page per entry
 *
 * The canonical visibility predicate is unchanged: published (or featured),
 * clean and not deleted. An unlisted builder keeps a page and leaves the
 * listing.
 *
 * A member who publishes does not appear at once any more. Publishing asks for
 * a rebuild, and the profile shows when that build has read the database.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { loadDirectory } from '../db/snapshot';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';
import { RecordSelectors } from '../src/data/selectors';
import { loadRecordSet } from '../src/data/source-db';
import { provisionMember, ensureProfileShell, type Member } from '../src/server/auth/member';
import { publishProfile } from '../src/server/members/publish';
import { publicPaths } from '../src/server/public/pages';

let db: TestDatabase;
let cityId: string;

const noDeploy = async () => {};

beforeAll(async () => {
  db = await createTestDatabase();
  const [city] = await db
    .insert(schema.cities)
    .values({
      slug: 'zz-listing-city',
      name: 'Listing City',
      region: 'Listing Region',
      lat: 23.25,
      lon: 77.41,
      blurb: 'Disposable.',
      status: 'published',
    })
    .returning({ id: schema.cities.id });
  cityId = city.id;
}, 60_000);

afterAll(async () => {
  await db?.$close();
});

beforeEach(async () => {
  await db.delete(schema.memberProfiles).catch(() => {});
  await db.delete(schema.builders).catch(() => {});
});

/** Member with a fully-filled passport, ready to publish. */
async function publishedMember(did: string, username: string): Promise<Member> {
  const { member } = await provisionMember(did, db);
  await ensureProfileShell(member, db);
  await db
    .update(schema.memberProfiles)
    .set({ username, displayName: 'ZZ Listing Person', primaryRole: 'Developer', cityId })
    .where(eq(schema.memberProfiles.memberId, member.id));
  await publishProfile(member, db, noDeploy);
  return member;
}

/** What a build started now would show: the listing, the pages, and the sitemap's view of them. */
async function nextBuild() {
  const records = await loadRecordSet(db);
  const selectors = new RecordSelectors(records);
  const directory = await loadDirectory(db, records);
  return {
    listing: selectors.publicBuilders,
    listed: selectors.publicBuilders.map((b) => b.slug),
    pages: directory.builders,
    paths: publicPaths(selectors, directory).builders,
  };
}

// =============================================================================
describe('canonical visibility: published builders appear', () => {
  it('a newly published member is in the next build, which their publish asks for', async () => {
    const { member } = await provisionMember('did:privy:zz-list-pub', db);
    await ensureProfileShell(member, db);
    await db
      .update(schema.memberProfiles)
      .set({
        username: 'zz-list-pub',
        displayName: 'ZZ Listing Person',
        primaryRole: 'Developer',
        cityId,
      })
      .where(eq(schema.memberProfiles.memberId, member.id));

    expect((await nextBuild()).listed).not.toContain('zz-list-pub');

    const deploy = vi.fn(async () => {});
    expect(await publishProfile(member, db, deploy)).toMatchObject({ ok: true });
    // Not instant any more: the pages are files, so publishing asks for a rebuild.
    expect(deploy).toHaveBeenCalledTimes(1);

    const build = await nextBuild();
    expect(build.listed).toContain('zz-list-pub');
    expect(build.pages['zz-list-pub']?.builder).toMatchObject({
      slug: 'zz-list-pub',
      name: 'ZZ Listing Person',
    });
  });

  it('includes a featured builder', async () => {
    /**
     * `'featured'` is not a `content_status` value — the enum is
     * `draft | pending | ... | published | rejected | archived`. Featured is
     * its own boolean column layered on top of `published`, the same
     * `status` + `featured` pair `moderationOf()` combines into the
     * `ModerationStatus` string `'featured'` for the public record. See
     * `db/schema.ts`'s `builders` table.
     */
    await db.insert(schema.builders).values({
      slug: 'zz-list-featured',
      name: 'ZZ Featured',
      cityId,
      role: 'Builder',
      status: 'published',
      featured: true,
      moderationState: 'clean',
    });
    const build = await nextBuild();
    expect(build.listed).toContain('zz-list-featured');
    expect(build.pages['zz-list-featured']).toBeDefined();
  });
});

// =============================================================================
describe('canonical visibility: non-public builders are excluded', () => {
  it.each([
    ['an archived builder', { status: 'archived', moderationState: 'clean' }],
    ['a pending (non-published) builder', { status: 'pending', moderationState: 'clean' }],
    [
      'a published builder in "restricted" moderation state',
      { status: 'published', moderationState: 'restricted' },
    ],
    [
      'a published builder in "reported" moderation state',
      { status: 'published', moderationState: 'reported' },
    ],
    [
      'a soft-deleted builder',
      { status: 'published', moderationState: 'clean', deletedAt: new Date() },
    ],
  ] as const)('%s gets no listing entry and no page', async (_name, state) => {
    await db.insert(schema.builders).values({
      slug: 'zz-list-hidden',
      name: 'ZZ Hidden',
      cityId,
      role: 'Builder',
      ...state,
    });
    const build = await nextBuild();
    expect(build.listed).not.toContain('zz-list-hidden');
    expect(build.pages['zz-list-hidden']).toBeUndefined();
    expect(build.paths.map((b) => b.slug)).not.toContain('zz-list-hidden');
  });
});

// =============================================================================
describe('unlisted visibility semantics', () => {
  it('keeps the page of an unlisted member, and leaves them out of the listing and the sitemap', async () => {
    const member = await publishedMember('did:privy:zz-list-unlisted', 'zz-list-unlisted');

    // Set member profile to unlisted
    await db
      .update(schema.memberProfiles)
      .set({ visibility: 'unlisted' })
      .where(eq(schema.memberProfiles.memberId, member.id));

    const build = await nextBuild();
    expect(build.listed).not.toContain('zz-list-unlisted');
    expect(build.pages['zz-list-unlisted']?.builder.profileVisibility).toBe('unlisted');
    expect(build.paths.find((b) => b.slug === 'zz-list-unlisted')).toMatchObject({ listed: false });
  });

  it('includes a member whose visibility is public (the default)', async () => {
    const member = await publishedMember('did:privy:zz-list-public', 'zz-list-public');

    await db
      .update(schema.memberProfiles)
      .set({ visibility: 'public' })
      .where(eq(schema.memberProfiles.memberId, member.id));

    const build = await nextBuild();
    expect(build.listed).toContain('zz-list-public');
    expect(build.paths.find((b) => b.slug === 'zz-list-public')).toMatchObject({ listed: true });
  });
});

// =============================================================================
describe('city slug resolution', () => {
  it('resolves the city slug for a builder with a city, on the listing and on the page', async () => {
    await publishedMember('did:privy:zz-list-city', 'zz-list-city');
    const build = await nextBuild();
    expect(build.listing.find((b) => b.slug === 'zz-list-city')?.citySlug).toBe('zz-listing-city');
    expect(build.pages['zz-list-city']?.builder.citySlug).toBe('zz-listing-city');
  });
});

// =============================================================================
describe('an update reaches the next build', () => {
  it('a second publish after a profile update shows the new data', async () => {
    const member = await publishedMember('did:privy:zz-list-update', 'zz-list-update');

    // Update the profile.
    await db
      .update(schema.memberProfiles)
      .set({ displayName: 'ZZ Updated Name' })
      .where(eq(schema.memberProfiles.memberId, member.id));

    // Saved, not published: the public record still carries the old name.
    expect((await nextBuild()).pages['zz-list-update']?.builder.name).toBe('ZZ Listing Person');

    // Re-publish.
    await publishProfile(member, db, noDeploy);

    const build = await nextBuild();
    expect(build.listing.find((b) => b.slug === 'zz-list-update')?.name).toBe('ZZ Updated Name');
    expect(build.pages['zz-list-update']?.builder.name).toBe('ZZ Updated Name');
  });
});
