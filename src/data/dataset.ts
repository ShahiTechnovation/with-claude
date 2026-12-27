/**
 * THE DATASET THE BUILD RENDERS FROM.
 *
 * One `RecordSet`, loaded once, read synchronously by every selector in
 * `src/data/index.ts` and therefore by every page and component on the site.
 *
 * ── WHY THIS IS SYNCHRONOUS, WHICH IS THE WHOLE DESIGN ───────────────────
 *
 * A database read is asynchronous and `src/data/index.ts` is not. It exports
 * around forty things, and most of them are module-scope constants
 * (`publicBuilders`, `cityBySlug`, `eventsChronological`) or synchronous
 * functions built on top of them (`nationalSignal()`, `citySignal()`,
 * `timeline()`, `photoRecord()`). Roughly fifty files consume them, including
 * inside `getStaticPaths`.
 *
 * Turning those exports async would mean editing every one of those fifty
 * consumers, which is precisely the rewrite this migration is supposed to
 * avoid — the point of having an abstraction boundary is that moving what is
 * behind it does not move what is in front of it.
 *
 * So the asynchrony is moved OUT of the render and into a step before it:
 *
 *     npm run build
 *       ├── prebuild   read PostgreSQL once  →  .astro/dataset.json
 *       └── astro build   every page reads that file synchronously
 *
 * With `DATA_SOURCE=ts` there is no snapshot, and the prebuild does nothing:
 * the record is imported directly. `records()` runs the single-host filter
 * (`./host-filter`) on both paths, and every curated event passes it
 * (`tests/single-host-filter.test.ts`), so the rollback still renders the
 * TypeScript record unchanged.
 *
 * ── TWO SECTIONS ─────────────────────────────────────────────────────────
 *
 * `records` is the record set above. `directory` is what the project and
 * builder pages need and the record set does not hold: the Project
 * Directory's cards and counts, each project page, each event's projects and
 * each builder's row, read by the same functions that used to run per request
 * (`loadDirectory()` in `db/snapshot.ts`). Every public page is now built
 * from this file, so a reader or a crawler costs no database time. With
 * `DATA_SOURCE=ts` the directory is empty: no project or builder page is
 * written, and /projects/ says none are published yet.
 *
 * ── WHY A FILE AND NOT A TOP-LEVEL AWAIT ─────────────────────────────────
 *
 * Because a module that awaits a database cannot be imported without one, and
 * every rendered page imports this one through `src/data/index.ts`, as does
 * the test suite. With a top-level await, every build, `astro dev` session
 * and test run would need a live connection. A snapshot on disk is read
 * synchronously instead, with no driver in the browser bundle. The prebuild
 * (`db/snapshot.ts`) imports this module too, for the snapshot's path and
 * version.
 *
 * It also happens to give §26 and §27 for free and by construction: one
 * finite load per build, in memory for every page, with no possibility of a
 * per-page query because there is no connection open at render time at all.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hostedByAniketSahu } from './host-filter';
import { dataSourceName, type DataSourceName, type RecordSet } from './source';
import { tsRecordSet } from './source-ts';
// Types only, and relative: nothing from the server runs here, and the prebuild
// loads this file through `tsx`, which does not apply the `@` alias.
import type { PublicBuilderRow } from '../server/directory';
import type {
  ProjectListResult,
  PublicProjectCard,
  PublicProjectDetail,
} from '../server/public/projects';

/**
 * Where the prebuild writes its snapshot.
 *
 * Inside `.astro/`, which is already the build's scratch directory and already
 * git-ignored. It is a build artefact and must never be committed: a stale
 * snapshot in the repository is a copy of the record that looks authoritative
 * and is not, which is the exact hazard §15 warns about.
 *
 * ── WHY THIS IS RESOLVED FROM THE WORKING DIRECTORY ──────────────────────
 *
 * `import.meta.url` would be the obvious way to find it, and it is wrong here.
 * Vite bundles this module into `dist/server/chunks/`, so a path relative to
 * the module resolves somewhere different at build time than it did in source
 * — the build fails looking for `dist/server/.astro/dataset.json`, which is
 * nowhere.
 *
 * `process.cwd()` is stable across both, because the prebuild and `astro
 * build` are two commands in the same `npm run build`, run from the project
 * root. `SNAPSHOT_DIR` overrides it for anything that needs to say otherwise.
 */
export const SNAPSHOT_PATH = resolve(
  process.env.SNAPSHOT_DIR ?? join(process.cwd(), '.astro'),
  'dataset.json',
);

/** A project page: the project, three neighbours, and how many public projects its event has. */
export interface ProjectPageData {
  project: PublicProjectDetail;
  related: PublicProjectCard[];
  eventTotal: number;
}

/** A builder page: the builder's row and their public projects. */
export interface BuilderPageData {
  builder: PublicBuilderRow;
  projects: PublicProjectCard[];
}

/**
 * What the project and builder pages are built from. JSON holds no `Date`, so
 * `publishedAt`, `updatedAt` and `deletedAt` are ISO strings here; their types
 * allow both.
 */
export interface PublicDirectory {
  /**
   * `listPublicProjects()` with no filter: the totals and the facets. `items`
   * is emptied, because `cards` already holds every one of them.
   */
  archive: ProjectListResult;
  /** `allPublicProjectCards()`: every public card, in the directory's default order. */
  cards: PublicProjectCard[];
  /** By project slug. Public projects only. */
  projects: Record<string, ProjectPageData>;
  /** By event id: the first twelve public projects built there, and the true count. */
  events: Record<string, { items: PublicProjectCard[]; total: number }>;
  /** By builder slug: published, clean and not deleted. Unlisted builders are here too. */
  builders: Record<string, BuilderPageData>;
}

/** The directory of a build with no database (`DATA_SOURCE=ts`). */
export const EMPTY_DIRECTORY: PublicDirectory = {
  archive: {
    items: [],
    total: 0,
    totalPublic: 0,
    atEvents: 0,
    page: 1,
    pageCount: 1,
    pageSize: 60,
    query: {
      events: [],
      categories: [],
      cities: [],
      statuses: [],
      has: [],
      sort: 'event',
      page: 1,
    },
    facets: { events: [], categories: [], cities: [], statuses: [], has: [] },
    featuredAvailable: false,
  },
  cards: [],
  projects: {},
  events: {},
  builders: {},
};

/** What the prebuild writes. Versioned so a stale shape fails loudly. */
export interface Snapshot {
  version: 2;
  source: DataSourceName;
  /** When the snapshot was taken. Reported by the build, never rendered. */
  generatedAt: string;
  records: RecordSet;
  directory: PublicDirectory;
}

export const SNAPSHOT_VERSION = 2 as const;

let cached: RecordSet | undefined;
let cachedDirectory: PublicDirectory | undefined;
let snapshot: Snapshot | undefined;

/**
 * The record for this build.
 *
 * Memoized for the life of the process. A build renders around ninety pages
 * and most of them touch several selectors, so this is called hundreds of
 * times and does its work once.
 */
export function records(): RecordSet {
  if (cached) return cached;
  const set = dataSourceName() === 'db' ? readSnapshot().records : tsRecordSet();
  // The single-host filter: this site is one ambassador's record, so an event
  // nobody on it hosts gets no page and no link. See `./host-filter`.
  cached = { ...set, events: set.events.filter(hostedByAniketSahu) };
  return cached;
}

/**
 * The project and builder pages' data for this build. Empty with
 * `DATA_SOURCE=ts`, where there is no database to have read it from.
 */
export function directory(): PublicDirectory {
  if (cachedDirectory) return cachedDirectory;
  if (dataSourceName() !== 'db') return (cachedDirectory = EMPTY_DIRECTORY);
  const found = readSnapshot().directory;
  if (!found) {
    throw new Error(
      `The dataset snapshot at ${SNAPSHOT_PATH} has no directory section. ` +
        `Delete it and re-run the build.`,
    );
  }
  return (cachedDirectory = found);
}

/**
 * When this build read the database, seconds after the build began. Null with
 * `DATA_SOURCE=ts`. The nightly check (`src/server/nightly.ts`) reads it to see
 * how old the site is.
 */
export function snapshotTakenAt(): Date | null {
  return dataSourceName() === 'db' ? new Date(readSnapshot().generatedAt) : null;
}

/** Which source the current dataset came from. For build logs and tests. */
export function activeSource(): DataSourceName {
  return dataSourceName();
}

/**
 * Read the snapshot the prebuild wrote.
 *
 * Every failure here is loud and specific. A missing or unreadable snapshot
 * must never degrade to the TypeScript record: a `DATA_SOURCE=db` build that
 * quietly renders from `src/data/*.ts` would report success having verified
 * nothing, and somebody would believe the database path worked.
 */
function readSnapshot(): Snapshot {
  if (snapshot) return snapshot;
  let raw: string;
  try {
    raw = readFileSync(SNAPSHOT_PATH, 'utf8');
  } catch {
    throw new Error(
      `DATA_SOURCE=db but there is no dataset snapshot at ${SNAPSHOT_PATH}.\n` +
        `The database is read once, before the build, by \`npm run prebuild\` — ` +
        `\`npm run build\` does this for you. Run the build rather than \`astro build\` ` +
        `directly, or set DATA_SOURCE=ts to render from the TypeScript record.`,
    );
  }

  const parsed = JSON.parse(raw) as Snapshot;

  if (parsed.version !== SNAPSHOT_VERSION) {
    throw new Error(
      `The dataset snapshot at ${SNAPSHOT_PATH} is version ${String(parsed.version)}; ` +
        `this build expects ${SNAPSHOT_VERSION}. Delete it and re-run the build.`,
    );
  }
  if (parsed.source !== 'db') {
    throw new Error(
      `DATA_SOURCE=db but the snapshot was taken from "${parsed.source}". ` +
        `Delete ${SNAPSHOT_PATH} and re-run the build.`,
    );
  }

  snapshot = parsed;
  return parsed;
}

/**
 * Replace the dataset. TEST ONLY.
 *
 * The equivalence suite needs to evaluate the whole selector layer against two
 * different record sets in one process, which is the only reason a setter
 * exists. Nothing in `src/` calls it, and nothing should: a build has one
 * dataset, decided by one environment variable, before the first page renders.
 */
export function __setRecords(next: RecordSet | undefined): void {
  cached = next;
}

/** Replace the directory. TEST ONLY, for the same reason as `__setRecords`. */
export function __setDirectory(next: PublicDirectory | undefined): void {
  cachedDirectory = next;
}

/**
 * A value derived from the dataset, computed once per dataset.
 *
 * `src/data/index.ts` exports a dozen or so derived collections —
 * `publicBuilders`, `eventsChronological`, `cityBySlug` and the rest. They
 * were plain module-scope constants, which was correct for a build (one
 * dataset per process, so a constant is a cache with perfect hit rate) and
 * wrong for anything that needs to evaluate the selector layer against two
 * datasets in one process. The equivalence suite needs exactly that, and with
 * frozen constants it silently compared the first dataset with itself and
 * passed — which is a worse failure than not having the suite.
 *
 * So each one becomes a getter over this: memoized on the IDENTITY of the
 * record set it was computed from. Same dataset, same object, computed once.
 * Different dataset, recomputed. A build gets exactly the previous behaviour;
 * a test that swaps the dataset gets an honest answer.
 */
export function derived<T>(compute: (records: RecordSet) => T): () => T {
  let forDataset: RecordSet | undefined;
  let value: T;
  return () => {
    const current = records();
    if (forDataset !== current) {
      value = compute(current);
      forDataset = current;
    }
    return value;
  };
}

/**
 * A live array view over a derived value.
 *
 * `src/data/index.ts` exports collections as VALUES — `publicBuilders.map(…)`,
 * `[...eventsChronological]`, `cityBySlug.get(slug)`. Fifty files read them
 * that way and this migration is explicitly not a rewrite of those fifty
 * files, so the exports have to stay values while becoming lazy.
 *
 * A Proxy is what makes both true at once. Every read forwards to the memoized
 * array for the CURRENT dataset, so the export behaves as an ordinary array —
 * indexing, iteration, spread, `length`, every method — while the array it
 * behaves as is resolved at the moment of the read rather than at import.
 *
 * The cost is one property-lookup indirection per access, on a build that
 * renders ninety static pages. Measured against the alternative — editing
 * fifty consumers to await an accessor — it is not a trade worth thinking
 * about twice.
 */
export function listProxy<T>(read: () => T[]): ProxyHandler<T[]> {
  return {
    get(_target, property, receiver) {
      const list = read();
      const value = Reflect.get(list, property, receiver);
      return typeof value === 'function' ? value.bind(list) : value;
    },
    has: (_target, property) => Reflect.has(read(), property),
    ownKeys: () => Reflect.ownKeys(read()),
    getOwnPropertyDescriptor: (_target, property) =>
      Reflect.getOwnPropertyDescriptor(read(), property),
    getPrototypeOf: () => Array.prototype,
  };
}

/** The same, for a `Map` lookup exported as a value. */
export function mapProxy<K, V>(read: () => Map<K, V>): ProxyHandler<Map<K, V>> {
  return {
    get(_target, property, receiver) {
      const map = read();
      const value = Reflect.get(map, property, receiver);
      return typeof value === 'function' ? value.bind(map) : value;
    },
    has: (_target, property) => Reflect.has(read(), property),
    getPrototypeOf: () => Map.prototype,
  };
}
