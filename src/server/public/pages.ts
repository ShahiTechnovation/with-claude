/**
 * PAGE-FACING PUBLIC READS.
 *
 * Pages may not import a database module (`tests/admin-isolation.test.ts`), so
 * this is where a page gets its data.
 *
 * The public pages are built ahead of time, from the snapshot the prebuild
 * wrote (`src/data/dataset.ts`). Everything down to `publicPaths()` reads that
 * snapshot and nothing else: no connection is opened, so a reader or a crawler
 * costs no database time and `astro build` needs no database.
 *
 * The moderator's routes under /me/moderate/ are rendered on demand and read
 * the database, through the two functions at the foot of this file.
 *
 * Nothing here decides visibility — `src/server/public/projects.ts` and
 * `src/server/projects/lifecycle.ts` do.
 */
import { pooledDb } from '../../../db/pool';
import { getStatic } from '../../data';
import {
  directory,
  type BuilderPageData,
  type ProjectPageData,
  type PublicDirectory,
} from '../../data/dataset';
import type { RecordSelectors } from '../../data/selectors';
import { asset } from '../../lib/images';
import { isCityIndexable } from '../../lib/indexable';
import type { OnWebsite } from '../../lib/website-update';
import { getPublicBuilderBySlug } from '../directory';
import { isRequestModerator } from '../moderation';
import {
  getProjectDetail,
  publicProjectCountForEvent,
  publicProjectsForBuilder,
  relatedPublicProjects,
  type ProjectListResult,
  type PublicEventRef,
  type PublicProjectCard,
  type PublicProjectDetail,
} from './projects';

export type {
  BuilderPageData,
  ProjectListResult,
  ProjectPageData,
  PublicEventRef,
  PublicProjectCard,
  PublicProjectDetail,
};

// ── the build snapshot ───────────────────────────────────────────────────

/** The unfiltered directory: its totals and facets. Filters run in the browser. */
export function projectArchive(): ProjectListResult {
  return directory().archive;
}

/**
 * Every public project, one group per event in arrival order: newest event first, projects with no
 * public event last (`event: null`).
 *
 * ponytail: /projects/ carries every card on one page. Past about 500 projects, build one page per
 * event instead.
 */
export function projectGroups(
  cards: PublicProjectCard[] = directory().cards,
): { event: PublicEventRef | null; items: PublicProjectCard[] }[] {
  const groups = new Map<
    string | null,
    { event: PublicEventRef | null; items: PublicProjectCard[] }
  >();
  for (const card of cards) {
    const key = card.event?.id ?? null;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { event: card.event, items: [] }));
    group.items.push(card);
  }
  return [...groups.values()];
}

/** A public project's page, or null: a project that is not public has no page. */
export function projectPage(slug: string): ProjectPageData | null {
  return directory().projects[slug] ?? null;
}

/** An event's first public projects and their true count — the same predicate as the directory. */
export function eventProjects(eventId: string): { items: PublicProjectCard[]; total: number } {
  return directory().events[eventId] ?? { items: [], total: 0 };
}

/** A public builder's page (unlisted builders too), or null. */
export function builderPage(slug: string): BuilderPageData | null {
  return directory().builders[slug] ?? null;
}

/**
 * The photographs by event. One photo with no file (a row applied before its deploy, or a file
 * since dropped) must not stop a build: it is left out and the log says so, as on the event page.
 */
export function galleryRooms(selectors: RecordSelectors = getStatic()) {
  return selectors
    .photoRecordByEvent()
    .map(({ event, plates }) => ({
      event,
      city: selectors.cityName(event.citySlug),
      plates: plates.flatMap((plate) => {
        const image = asset(plate.src);
        if (image) return [{ ...plate, image }];
        console.error(
          `[gallery] photo ${plate.src} from ${event.slug} is in the database but not in src/assets; left out`,
        );
        return [];
      }),
    }))
    .filter((room) => room.plates.length > 0);
}

export type GalleryRoom = ReturnType<typeof galleryRooms>[number];

/**
 * EVERY PREBUILT RECORD PAGE, FROM ONE LIST.
 *
 * Each `getStaticPaths` and the sitemap read this, so the sitemap cannot name
 * a page the build did not write, and the build writes no record page this
 * does not name. The sitemap used to run its own queries, and at one point
 * advertised 26 event URLs while 9 of them answered 404.
 *
 *   events        the public events the single-host filter keeps
 *   cities        every public city; `indexable` is the page's own noindex rule
 *   ambassadors   the published ones on the leaderboard (the page renders a standing)
 *   projects      the public projects
 *   builders      published, clean, not deleted; `listed` is false for an
 *                 unlisted one, which has a page and is not in the sitemap
 *
 * `updatedAt` is a calendar date for records and an instant for projects and
 * builders; the sitemap turns either into a `<lastmod>`.
 */
export function publicPaths(selectors: RecordSelectors = getStatic(), dir = directory()) {
  const standing = new Set(
    selectors.activityLeaderboard({ window: 'all' }).map((entry) => entry.ambassador.slug),
  );
  return {
    events: [...selectors.eventBySlug.values()].map((event) => ({
      slug: event.slug,
      updatedAt: event.updatedAt,
    })),
    cities: [...selectors.cityBySlug.values()].map((city) => ({
      slug: city.slug,
      indexable: isCityIndexable(city, selectors.rs),
    })),
    ambassadors: selectors.publicAmbassadors
      .filter((ambassador) => standing.has(ambassador.slug))
      .map((ambassador) => ({ slug: ambassador.slug, updatedAt: ambassador.updatedAt })),
    projects: Object.values(dir.projects).map(({ project }) => ({
      slug: project.slug,
      updatedAt: project.updatedAt,
    })),
    builders: Object.values(dir.builders).map(({ builder }) => ({
      slug: builder.slug,
      updatedAt: builder.updatedAt,
      listed: builder.profileVisibility !== 'unlisted',
    })),
  };
}

// ── what the account area may say about the website ──────────────────────

/**
 * Two timestamps naming the same instant. The snapshot keeps a row's
 * `updated_at` as an ISO string, the account pages read it as a `Date`, and
 * the column allows NULL (an imported row that was never edited): two NULLs
 * are the same version.
 */
function sameInstant(a: Date | string | null | undefined, b: Date | string | null | undefined) {
  if (a == null || b == null) return a == null && b == null;
  return new Date(a).getTime() === new Date(b).getTime();
}

/** The snapshot's answer, or `unknown` (and a line in the log) when it cannot be read. */
function held(read: (dir: PublicDirectory) => OnWebsite, dir?: PublicDirectory): OnWebsite {
  try {
    return read(dir ?? directory());
  } catch (error) {
    console.error('[account] the build snapshot could not be read:', error);
    return 'unknown';
  }
}

/**
 * What this deployment's pages hold of a member's project, for the account
 * area. The account pages run in the same deployment as the prebuilt pages,
 * so the snapshot read here is the one those pages were built from: a project
 * is "on the website" as it is now only when the snapshot has its page, built
 * from this version of the row. Every write that changes what the public sees
 * sets `updated_at`, and a save that changes nothing does not.
 *
 * Read on a page load, never in a route that writes: a save must not fail on
 * a snapshot it has no use for.
 */
export function projectOnWebsite(
  row: { slug: string; updatedAt: Date | string | null },
  dir?: PublicDirectory,
): OnWebsite {
  return held((snapshot) => {
    const page = snapshot.projects[row.slug];
    if (!page) return 'absent';
    return sameInstant(page.project.updatedAt, row.updatedAt) ? 'current' : 'older';
  }, dir);
}

/**
 * The same for the builder row a member owns. Listed or unlisted is the
 * member's own profile row, which the public reader takes at build time, so
 * a switch the snapshot has not seen makes the page an older one.
 */
export function builderOnWebsite(
  row: { slug: string; updatedAt: Date | string | null; visibility: string },
  dir?: PublicDirectory,
): OnWebsite {
  return held((snapshot) => {
    const page = snapshot.builders[row.slug];
    if (!page) return 'absent';
    const listed = (visibility: string | undefined) => visibility !== 'unlisted';
    return sameInstant(page.builder.updatedAt, row.updatedAt) &&
      listed(page.builder.profileVisibility) === listed(row.visibility)
      ? 'current'
      : 'older';
  }, dir);
}

// ── the moderator's view: live, and never for anyone else ────────────────

/**
 * A project as it is in the database NOW, hidden ones included, for a
 * moderator. Null for everybody else, and for a slug that names nothing: the
 * route answers both with the same 404, so it cannot be used to learn which
 * hidden slugs exist. The moderator is checked before anything is read.
 *
 * A project that is not public shows no neighbours, as before.
 */
export async function moderatorProject(
  request: Request,
  slug: string,
): Promise<ProjectPageData | null> {
  if (!(await isRequestModerator(request))) return null;
  const db = pooledDb();
  const project = await getProjectDetail(db, slug);
  if (!project) return null;
  const [related, eventTotal] = project.isPublic
    ? await Promise.all([
        relatedPublicProjects(db, project, 3),
        project.event ? publicProjectCountForEvent(db, project.event.id) : 0,
      ])
    : [[], 0];
  return { project, related, eventTotal };
}

/** The same for a builder profile. */
export async function moderatorBuilder(
  request: Request,
  slug: string,
): Promise<BuilderPageData | null> {
  if (!(await isRequestModerator(request))) return null;
  if (!/^[a-z0-9][a-z0-9_-]{0,80}$/.test(slug)) return null;
  const db = pooledDb();
  const builder = await getPublicBuilderBySlug(slug, db);
  if (!builder) return null;
  return { builder, projects: await publicProjectsForBuilder(db, builder) };
}
