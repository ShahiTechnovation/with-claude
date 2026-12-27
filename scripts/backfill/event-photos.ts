/**
 * The event-photograph backfill: strictly additive, one transaction, reversible.
 *
 * `src/data/events.ts` references every photograph in `src/assets/events/`,
 * except those of synced events, which `src/data/feed-event-photos.ts` lists.
 * The six the initial commit added were already live; the ones added since
 * (from `2322e4c` on) reach the database only through this script, because
 * `db:import` runs nowhere automatically. This closes that gap and nothing else.
 *
 * ── WHY THIS IS NOT `npm run db:import` ──────────────────────────────────
 *
 * `db:import` would produce the right photograph delta and three things we do
 * not want (VIS-3 `gap-baseline` §11.2):
 *
 *  1. It has no transaction, and thirteen `replaceOrdered` sites that delete
 *     every child of a parent and then insert. A dropped connection between
 *     those two statements leaves a room empty until somebody re-runs it.
 *  2. It is authority-blind. It references `contentAuthority` zero times, while
 *     its `events` and `projects` upserts conflict on slug and overwrite title,
 *     summary, links, dates and `publication_status` — whether or not an
 *     organiser adopted that event into Baserow or a member claimed that
 *     project. Whether that fires depends on live data we cannot read.
 *  3. It has no inverse. No ledger, no batch id, no `rollback` verb; the only
 *     undo is a database restore.
 *
 * ── WHAT THIS DOES INSTEAD ───────────────────────────────────────────────
 *
 * Two inserts and one targeted update, inside one transaction:
 *
 *  - `media`, `ON CONFLICT (path) DO NOTHING` — DO NOTHING, not DO UPDATE, so
 *    the rows that are already there are not touched.
 *  - `event_photos`, `ON CONFLICT DO NOTHING`. Every row appends: the live
 *    plates sit at positions 0, 1, 2 and the new entries start at 3, so
 *    nothing collides with the unique `(event_id, position)` index and no
 *    existing row has to move. `plan` verifies that against the target
 *    database rather than trusting it, because `DO NOTHING` would otherwise
 *    swallow a collision silently.
 *
 *    How many rows this writes is **not fixed**. The record declared 11 events
 *    at `81fe1e7` and has gained more since; a photo-bearing event with no row in the
 *    target is skipped and reported rather than treated as an error, because a
 *    database behind on events is an expected state. The dry run is what
 *    produces the real number.
 *  - `media.width` / `media.height` for the rows that lack them, measured off
 *    the files in git. `db/import/index.ts` writes no `width` or `height`, so
 *    every row it writes carries nulls, and a null dimension makes a plate
 *    non-renderable once photographs are served from object storage. This is
 *    the one update worth making: it writes no field a human owns, and it
 *    deliberately leaves `updated_at` alone.
 *
 * Nothing here touches a row with a `content_authority` column, so hazard 2
 * cannot fire. `apply` writes a receipt, and `rollback` deletes exactly what
 * that receipt records — reversible without a restore.
 *
 * `media.consent` is written `true` on the rows this script inserts, with its
 * basis beside it in `media.consent_basis` as `registration_terms`: the same
 * pair migration 0017 and `db/import/index.ts` write, so one photograph set
 * never carries two consent values because two code paths wrote it.
 *
 * Why `true`: the people in these photographs registered for the events and
 * accepted the registration terms, which permit public web use. Confirmed by
 * Vishal on 2026-10-05 (VIS-14) for the events up to then, and confirmed by
 * Vishal on 2026-10-16 for 10 and 11 October, and on 2026-11-12 for 23 October
 * to 7 November, and on 2026-11-22 for 14 to 19 November (photos from the
 * hosts' LinkedIn recap posts), and on 2026-12-15 for 26 November and 6 and
 * 12 December, when he approved the 17 photographs chosen from the organisers'
 * original files. Leaving the column at its `false` default would be wrong on
 * the facts.
 *
 * 15 October (`claude-code-workshop-october`), 22 November
 * (`claude-build-day-22-november`) and 29 November
 * (`claude-code-workshop-for-government-officials-29-november`) fall inside
 * that window but have no photos and have not been confirmed: whoever adds
 * their photos confirms them first.
 *
 * Nothing confirms an event held after `CONSENT_CONFIRMED_THROUGH`. The dry run
 * prints a WARNING naming any such event whose photographs it would insert;
 * `apply` still writes them. Whether it should refuse instead is an open
 * product call, not something this script decides.
 *
 * Corrected 2026-10-05. This script first recorded the basis as
 * `provenance = 'event-showcase-release'`, a written release signed at the
 * event (VIS-11, decision record `consent-decision`). Vishal confirmed the
 * basis is the registration terms, so it now writes `consent_basis` like
 * every other writer, and leaves `provenance` alone.
 *
 * Rows the target database **already** has are not touched. The same reasoning
 * that put the dimension update behind a flag applies harder to a consent
 * column: the run worth approving is pure-insert. Existing event-photograph
 * rows carrying no basis are measured and reported by the dry run, with the
 * exact `UPDATE` printed and not executed — see `consentBasisCandidates`. That
 * correction is arthur's separate issue over every existing row, not a statement
 * smuggled into this one.
 *
 * The site build reads both: `src/data/source-db.ts` shows an event photograph
 * only when it has consent and a basis.
 *
 * ── PHOTOGRAPHS SOMEBODY MANAGES IN THE ADMIN ────────────────────────────
 *
 * Once an editor has changed an event's photographs in the admin (alt text,
 * order, a removal), the database is the only record of them, and this script
 * leaves that event alone. It adds nothing to it and calls no order wrong. What
 * the record lists and the event lacks is reported as `leftToAdmin`.
 *
 * Before any of it, every path is checked against the asset registry the
 * reader resolves through — see `assetRegistryKeys`.
 *
 * `src/data/events.ts` is the authority for curated archive content, and
 * `src/data/feed-event-photos.ts` for the photographs of synced events. The alt
 * text and the ordering are copied from them; this script invents neither.
 */
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import sharp from 'sharp';

import { events } from '../../src/data/events';
import { feedEventPhotos } from '../../src/data/feed-event-photos';
import { PUBLIC_CONTENT_STATUS } from '../../src/data/source-db';
import type { CommunityEvent, IsoDate } from '../../src/data/types';
import { eventsManagedInAdmin } from '../../src/server/photos/managed';
import * as schema from '../../db/schema';

/** Either pooled driver, or PGlite in the tests. Needs real transactions. */
export type BackfillDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

/** `media.path` is relative to this directory — see `src/lib/images.ts`. */
export const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../src/assets');

/**
 * What `media.consent_basis` records on an event photograph, and therefore what
 * `media.consent = true` means on one: the subject accepted the event
 * registration terms (confirmed by Vishal on 2026-10-05, VIS-14, for the events
 * up to then, and on 2026-10-16 for 10 and 11 October, and on 2026-11-12 for
 * 23 October to 7 November, and on 2026-11-22 for 14 to 19 November (photos
 * from the hosts' LinkedIn recap posts), and on 2026-12-15 for 26 November and
 * 6 and 12 December (photos from the organisers' original files)). The value
 * migration 0017 and `db/import/index.ts` write. See the header of this file.
 *
 * One constant: the insert writes it, the dry run reports against it, and the
 * printed correction SQL quotes it.
 */
export const CONSENT_BASIS = 'registration_terms';

/** The last event date a consent confirmation covers. See the header. */
export const CONSENT_CONFIRMED_THROUGH: IsoDate = '2026-12-12';

/**
 * The six plates the initial commit (`81fe1e7`) added: the rehearsal's
 * baseline. Nothing reads it on the way to a write.
 */
export const LIVE_SIX = [
  'events/vol02-1.jpg',
  'events/vol02-2.jpg',
  'events/vol02-3.jpg',
  'events/vol06-1.jpg',
  'events/vol06-2.jpg',
  'events/vol06-3.jpg',
];

export interface WantedPhoto {
  eventSlug: string;
  /** Path relative to `src/assets`, e.g. `events/vol02-1.jpg`. */
  path: string;
  alt: string;
  /** The index in the event's `photos` array — what the gallery orders by. */
  position: number;
}

export interface Dimensions {
  width: number;
  height: number;
}

export interface MediaInsert extends Dimensions {
  path: string;
  alt: string;
}

export interface DimensionUpdate extends Dimensions {
  id: string;
  path: string;
  was: { width: number | null; height: number | null };
}

/**
 * An existing `media` row for a photograph the record describes whose consent
 * basis is missing or says something else.
 *
 * Reported by the dry run and never written. See the header: correcting rows
 * the database already has is a separate decision over every existing row, not
 * a statement folded into a pure-insert backfill.
 */
export interface ConsentBasisCandidate {
  id: string;
  path: string;
  was: { consent: boolean; consentBasis: string | null };
}

export interface PhotoInsert {
  eventSlug: string;
  eventId: string;
  path: string;
  position: number;
}

export interface PositionCollision {
  eventSlug: string;
  position: number;
  wantedPath: string;
  occupiedByMediaId: string;
}

export interface PositionDrift {
  eventSlug: string;
  path: string;
  recordPosition: number;
  livePosition: number;
}

export interface BackfillPlan {
  /** `media` rows to insert, with dimensions measured off disk. */
  mediaInserts: MediaInsert[];
  /**
   * `width`/`height` to write to `media` rows that already exist.
   *
   * **Empty unless `withDimensions` is set.** This is the only statement in the
   * operation that modifies a row the target database already has, and nothing
   * that renders today reads those two columns for an event photograph:
   * `src/data/source-db.ts:619` maps a plate to `{ src, alt }`, and the
   * gallery's dimensions come from `requireAsset`, which is Astro's own asset
   * import. The columns are read only on the project-logo path
   * (`src/lib/project-logo.ts:67,71`, `src/server/public/projects.ts:156`).
   *
   * So the run worth approving is pure-insert, and this is opt-in. See
   * `dimensionCandidates` for what the flag would write.
   */
  dimensionUpdates: DimensionUpdate[];
  /**
   * Existing `media` rows whose stored dimensions are null **or disagree with
   * the file**. What `--with-dimensions` would write; reported either way.
   */
  dimensionCandidates: DimensionUpdate[];
  /** Whether this plan intends to write `dimensionCandidates`. */
  withDimensions: boolean;
  /**
   * Existing `media` rows for record photographs that carry no consent basis.
   *
   * **Always reported, never written** — there is no flag for this one. The
   * rows this script inserts get `consent = true` and
   * `consent_basis = 'registration_terms'` for free, at insert time; rows the
   * database already has would need an `UPDATE`, and the correction belongs to
   * one decision over every existing row rather than to this backfill. The dry
   * run prints the exact statement so the number and the fix are both visible
   * without either being run here.
   */
  consentBasisCandidates: ConsentBasisCandidate[];
  /** `event_photos` rows to insert. */
  photoInserts: PhotoInsert[];
  /** Wanted plates already joined to their event. Nothing to do for these. */
  photosAlreadyPresent: number;
  /** Record paths that already have a `media` row. */
  mediaAlreadyPresent: number;
  /**
   * Photo-bearing events the record describes that have no row in the target.
   *
   * Reported and skipped, not fatal. `src/data/events.ts` declared 11 events at
   * `81fe1e7` and has gained more since, and photo-bearing ones such as
   * `claude-for-businesses` and `claude-code-build-day-fable` are not among the
   * original 11 — so a target database behind on events is an expected state,
   * not a broken one. A photograph cannot join to an event row that does not
   * exist; inserting the event here would be `db:import`'s job and would carry
   * the authority hazard this script exists to avoid. So its `media` row still
   * lands (the file is real) and its `event_photos` row waits for a re-run.
   *
   * This is why the dry run is load-bearing rather than ceremonial: it is what
   * tells us the real `event_photos` number.
   */
  unknownEventSlugs: string[];
  /** Photographs not inserted because their event has no row. */
  photosSkippedForMissingEvent: number;
  /**
   * Photographs the record lists on an event that does not have them, where an
   * editor manages that event's photographs in the admin. Skipped and reported:
   * they are added there. See the header.
   */
  leftToAdmin: { eventSlug: string; path: string }[];
  /**
   * Refusals. Either one means the operation would not do what it says, so
   * `apply` declines rather than writing a partial result or letting
   * `ON CONFLICT DO NOTHING` hide the difference.
   */
  positionCollisions: PositionCollision[];
  unresolvableAssetPaths: string[];
  /**
   * Also a refusal: the `media.path` of each row the public reader serves whose
   * file the asset registry lacks and the record does not name, as when a
   * photograph leaves the record and its file is deleted but its row stays.
   * `requireAsset` throws on such a row, which takes `/gallery` down, so `plan`
   * exits 2 and `apply` agrees with it.
   *
   * "Serves" is the reader's own filter: a published `media` row with no
   * tombstone, on a published event. Every event counts, not only the ones the
   * record shows photos for, so a room taken out of the record is caught too.
   * A photograph taken down in the admin is not served, so it is not listed.
   * Consent and the single-host filter are not applied, so a photograph or an
   * event they hide can still refuse: the safe side.
   */
  staleLiveRows: string[];
  /**
   * Events held after `CONSENT_CONFIRMED_THROUGH` whose photographs get a new
   * `media` row here. Printed as a WARNING; not a refusal.
   */
  consentUnconfirmed: string[];
  /** Reported, never corrected — this script does not move existing rows. */
  positionDrift: PositionDrift[];
  /** `event_photos` rows on these events that the record does not describe. */
  undescribedLiveRows: number;
}

/**
 * True when applying the plan would do exactly what the plan says, to a target
 * whose gallery resolves.
 *
 * A missing event is deliberately **not** a refusal — its photographs are
 * skipped and reported, and the rest still land. A position collision, an
 * unresolvable asset path and a stale live row are: the first would make the
 * script claim the full delta while writing less, the second would take
 * `/gallery` down, and the third, a served row whose file is gone, already has.
 */
export function isApplicable(plan: BackfillPlan): boolean {
  return (
    plan.positionCollisions.length === 0 &&
    plan.unresolvableAssetPaths.length === 0 &&
    plan.staleLiveRows.length === 0
  );
}

type PhotographedEvent = Pick<CommunityEvent, 'slug' | 'date' | 'photos'>;

/**
 * Every event this script has photographs for: the curated record, then the
 * events the Luma sync owns (`src/data/feed-event-photos.ts`). Both are joined
 * by slug to the row the target already has; neither creates one.
 */
export const photographedEvents: PhotographedEvent[] = [...events, ...feedEventPhotos];

/**
 * The events in `record` held after `CONSENT_CONFIRMED_THROUGH` that show any
 * of `paths`. `record` is a parameter so the test can supply a later event.
 */
export function eventsPastConsent(
  paths: string[],
  record: PhotographedEvent[] = photographedEvents,
): string[] {
  const inserted = new Set(paths);
  return record
    .filter(
      (event) =>
        event.date > CONSENT_CONFIRMED_THROUGH &&
        (event.photos ?? []).some((photo) => inserted.has(photo.src)),
    )
    .map((event) => event.slug);
}

/**
 * Every photograph the record describes, in record order, then those of the
 * synced events in `src/data/feed-event-photos.ts`.
 *
 * The position is the array index, which is exactly what `replaceOrdered`
 * writes in `db/import/index.ts:760` — so a row this script inserts is
 * indistinguishable from one the importer would have written.
 */
export function wantedPhotos(): WantedPhoto[] {
  return photographedEvents.flatMap((event) =>
    (event.photos ?? []).map((photo, position) => ({
      eventSlug: event.slug,
      path: photo.src,
      alt: photo.alt,
      position,
    })),
  );
}

/**
 * The distinct paths, with the alt text the record gives each one.
 *
 * `media.path` is unique, so one file is one row however many events show it.
 * Two events describing the same file differently is ambiguous rather than
 * additive, so it throws instead of picking a winner.
 */
export function distinctPaths(wanted: WantedPhoto[]): { path: string; alt: string }[] {
  const byPath = new Map<string, string>();
  for (const photo of wanted) {
    const seen = byPath.get(photo.path);
    if (seen === undefined) byPath.set(photo.path, photo.alt);
    else if (seen !== photo.alt) {
      throw new Error(
        `${photo.path} is described two different ways in src/data/events.ts or src/data/feed-event-photos.ts. ` +
          `media.path is unique, so one of the two descriptions would be lost. Reconcile the record first.`,
      );
    }
  }
  return [...byPath].map(([path, alt]) => ({ path, alt }));
}

/**
 * The extensions `src/lib/images.ts:12` globs. Keep the two in step — the test
 * reads that line and fails if they drift.
 *
 * Case-sensitive, because the glob is: a file named `.JPG` does not reach the
 * registry however happily the filesystem opens it.
 */
export const ASSET_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.avif'];

/**
 * The keys `requireAsset` will answer to, derived the way the registry derives
 * them: every file under `src/assets` with a globbed extension, keyed by its
 * path relative to that directory.
 *
 * **Why this is not "the file exists".** `galleryRooms()` resolves
 * `plate.src` through the registry (`src/server/public/pages.ts`,
 * `src/lib/images.ts`), and a key the registry cannot resolve is left out of
 * the gallery and the event page, with a line in the build log. So one
 * `media.path` that opens on disk but keys differently in the bundle is a
 * photograph nobody sees. On a case-insensitive filesystem `sharp` will read
 * `events/VOL02-1.jpg` quite happily; the registry, built from the real
 * directory entries, will not. Checking the key set rather than `existsSync`
 * is the difference between a failed dry run and a missing photograph.
 *
 * `import.meta.glob` is a Vite transform and does not exist in a tsx script,
 * so this walks the directory instead. Same inputs, same keys.
 */
export async function assetRegistryKeys(assetsDir = ASSETS_DIR): Promise<Set<string>> {
  const keys = new Set<string>();
  const walk = async (dir: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const key = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(join(dir, entry.name), key);
      else if (ASSET_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) keys.add(key);
    }
  };
  await walk(assetsDir, '');
  return keys;
}

/**
 * Measure the files in git.
 *
 * A missing or unreadable file throws: a `media` row for a file nobody can
 * open is the silently-broken graph `db/import/index.ts` refuses to write.
 */
export async function measure(
  paths: string[],
  assetsDir = ASSETS_DIR,
): Promise<Map<string, Dimensions>> {
  const measured = new Map<string, Dimensions>();
  for (const path of paths) {
    const { width, height, orientation } = await sharp(join(assetsDir, path)).metadata();
    if (!width || !height) throw new Error(`Could not read the dimensions of src/assets/${path}.`);
    // `metadata()` reports the stored pixels. EXIF orientation 5–8 rotates the
    // image a quarter turn on display, which is how the site shows it, so the
    // dimensions the database records have to be the displayed ones.
    const quarterTurn = orientation !== undefined && orientation >= 5 && orientation <= 8;
    measured.set(path, quarterTurn ? { width: height, height: width } : { width, height });
  }
  return measured;
}

/**
 * The dry run. Reads the target database, writes nothing, and returns the
 * exact delta `apply` would produce against the state it just read.
 */
export async function buildBackfillPlan(
  db: BackfillDatabase,
  options: { assetsDir?: string; withDimensions?: boolean } = {},
): Promise<BackfillPlan> {
  const withDimensions = options.withDimensions ?? false;
  const wanted = wantedPhotos();
  const declared = distinctPaths(wanted);

  // Before anything else, and before the write: would the reader resolve these?
  const registry = await assetRegistryKeys(options.assetsDir);
  const unresolvableAssetPaths = declared.filter((p) => !registry.has(p.path)).map((p) => p.path);
  const unresolvable = new Set(unresolvableAssetPaths);
  const paths = declared.filter((p) => !unresolvable.has(p.path));

  const measured = await measure(
    paths.map((p) => p.path),
    options.assetsDir,
  );

  const slugs = [...new Set(wanted.map((photo) => photo.eventSlug))];
  const eventRows = await db
    .select({ id: schema.events.id, slug: schema.events.slug })
    .from(schema.events)
    .where(inArray(schema.events.slug, slugs));
  const eventIdBySlug = new Map(eventRows.map((row) => [row.slug, row.id]));
  const unknownEventSlugs = slugs.filter((slug) => !eventIdBySlug.has(slug));

  const managed = await eventsManagedInAdmin(db);
  const inAdmin = new Set(eventRows.filter((row) => managed.has(row.id)).map((row) => row.slug));

  const mediaRows = await db
    .select({
      id: schema.media.id,
      path: schema.media.path,
      width: schema.media.width,
      height: schema.media.height,
      consent: schema.media.consent,
      consentBasis: schema.media.consentBasis,
    })
    .from(schema.media)
    .where(
      inArray(
        schema.media.path,
        paths.map((p) => p.path),
      ),
    );
  const mediaByPath = new Map(mediaRows.map((row) => [row.path as string, row]));

  const eventIds = eventRows.map((row) => row.id);
  const liveRows = eventIds.length
    ? await db
        .select({
          eventId: schema.eventPhotos.eventId,
          mediaId: schema.eventPhotos.mediaId,
          position: schema.eventPhotos.position,
        })
        .from(schema.eventPhotos)
        .where(inArray(schema.eventPhotos.eventId, eventIds))
    : [];
  const livePositionOwner = new Map(
    liveRows.map((row) => [`${row.eventId}:${row.position}`, row.mediaId]),
  );
  const livePositionByPair = new Map(
    liveRows.map((row) => [`${row.eventId}:${row.mediaId}`, row.position]),
  );

  // A file only the admin's events show gets no `media` row either: nothing would join to it.
  const ours = new Set(wanted.filter((p) => !inAdmin.has(p.eventSlug)).map((p) => p.path));
  const mediaInserts: MediaInsert[] = [];
  for (const { path, alt } of paths) {
    if (mediaByPath.has(path) || !ours.has(path)) continue;
    mediaInserts.push({ path, alt, ...measured.get(path)! });
  }

  const dimensionCandidates: DimensionUpdate[] = [];
  for (const { path } of paths) {
    const row = mediaByPath.get(path);
    if (!row) continue;
    const want = measured.get(path)!;
    if (row.width === want.width && row.height === want.height) continue;
    dimensionCandidates.push({
      id: row.id,
      path,
      ...want,
      was: { width: row.width, height: row.height },
    });
  }

  // Measured, reported, and left alone. A row already carrying the basis is
  // not a candidate; one carrying a different basis is, because that is
  // exactly the ambiguity the decision asked to end.
  const consentBasisCandidates: ConsentBasisCandidate[] = [];
  for (const { path } of paths) {
    const row = mediaByPath.get(path);
    if (!row) continue;
    if (row.consent && row.consentBasis === CONSENT_BASIS) continue;
    consentBasisCandidates.push({
      id: row.id,
      path,
      was: { consent: row.consent, consentBasis: row.consentBasis },
    });
  }

  const photoInserts: PhotoInsert[] = [];
  const positionCollisions: PositionCollision[] = [];
  const positionDrift: PositionDrift[] = [];
  let photosAlreadyPresent = 0;

  let photosSkippedForMissingEvent = 0;
  const leftToAdmin: BackfillPlan['leftToAdmin'] = [];

  for (const photo of wanted) {
    if (unresolvable.has(photo.path)) continue; // Already refused; nothing to plan.
    const eventId = eventIdBySlug.get(photo.eventSlug);
    if (!eventId) {
      // Reported, not fatal. The media row still lands; the join waits for the
      // event row to exist. See `unknownEventSlugs`.
      photosSkippedForMissingEvent += 1;
      continue;
    }
    const mediaId = mediaByPath.get(photo.path)?.id;

    if (mediaId !== undefined) {
      const livePosition = livePositionByPair.get(`${eventId}:${mediaId}`);
      if (livePosition !== undefined) {
        photosAlreadyPresent += 1;
        // Additive only: a plate the record has moved stays where it is. The
        // reorder is a different operation and belongs to whoever wants it. An
        // order set in the admin is the right one, so it is no drift at all.
        if (livePosition !== photo.position && !inAdmin.has(photo.eventSlug)) {
          positionDrift.push({
            eventSlug: photo.eventSlug,
            path: photo.path,
            recordPosition: photo.position,
            livePosition,
          });
        }
        continue;
      }
    }

    if (inAdmin.has(photo.eventSlug)) {
      leftToAdmin.push({ eventSlug: photo.eventSlug, path: photo.path });
      continue;
    }

    // The slot this plate wants. If something else holds it, `ON CONFLICT DO
    // NOTHING` would skip the insert without a word — so refuse instead.
    const occupant = livePositionOwner.get(`${eventId}:${photo.position}`);
    if (occupant !== undefined) {
      positionCollisions.push({
        eventSlug: photo.eventSlug,
        position: photo.position,
        wantedPath: photo.path,
        occupiedByMediaId: occupant,
      });
      continue;
    }

    photoInserts.push({
      eventSlug: photo.eventSlug,
      eventId,
      path: photo.path,
      position: photo.position,
    });
  }

  const wantedPairs = new Set(
    wanted.flatMap((photo) => {
      const eventId = eventIdBySlug.get(photo.eventSlug);
      const mediaId = mediaByPath.get(photo.path)?.id;
      return eventId && mediaId ? [`${eventId}:${mediaId}`] : [];
    }),
  );
  const undescribedLiveRows = liveRows.filter(
    (row) => !wantedPairs.has(`${row.eventId}:${row.mediaId}`),
  ).length;

  // Every path the public reader serves, on any event, filtered the way
  // `src/data/source-db.ts` filters. A path the registry lacks is stale unless
  // the record names it, because then it is already refused as unresolvable.
  // A null path is an uploaded photo: its file comes from the store, not the registry.
  const served = await db
    .selectDistinct({ path: schema.media.path })
    .from(schema.eventPhotos)
    .innerJoin(schema.media, eq(schema.media.id, schema.eventPhotos.mediaId))
    .innerJoin(schema.events, eq(schema.events.id, schema.eventPhotos.eventId))
    .where(
      and(
        eq(schema.events.status, PUBLIC_CONTENT_STATUS),
        eq(schema.media.status, 'published'),
        isNull(schema.media.deletedAt),
      ),
    );
  const staleLiveRows = served
    .map((row) => row.path)
    .filter(
      (path): path is string => path !== null && !registry.has(path) && !unresolvable.has(path),
    )
    .sort();

  return {
    mediaInserts,
    dimensionUpdates: withDimensions ? dimensionCandidates : [],
    dimensionCandidates,
    withDimensions,
    consentBasisCandidates,
    photoInserts,
    photosAlreadyPresent,
    mediaAlreadyPresent: paths.filter(({ path }) => mediaByPath.has(path)).length,
    unknownEventSlugs,
    photosSkippedForMissingEvent,
    leftToAdmin,
    positionCollisions,
    unresolvableAssetPaths,
    positionDrift,
    undescribedLiveRows,
    staleLiveRows,
    consentUnconfirmed: eventsPastConsent(mediaInserts.map((row) => row.path)),
  };
}

export interface BackfillReceipt {
  appliedAt: string;
  /**
   * Host and database name — never the connection string, which carries a
   * password, and a receipt is a file.
   *
   * The name is here because the host alone does not identify a database: for
   * local work every database is `localhost`, so a host-only check would let a
   * receipt be replayed against the wrong one. It fails safe either way — the
   * keys are UUIDs, so a cross-database rollback matches nothing — but a rail
   * should match its description.
   */
  databaseHost: string;
  databaseName: string;
  insertedMedia: { id: string; path: string }[];
  insertedPhotos: {
    eventId: string;
    eventSlug: string;
    mediaId: string;
    path: string;
    position: number;
  }[];
  /**
   * The dimension update, with the values it replaced.
   *
   * `rollback` does not revert these. Putting a null back would restore the
   * defect rather than the state, and no reader or editor can see the
   * difference. The previous values are recorded so a human who disagrees can
   * reverse it by hand.
   */
  dimensionsUpdated: {
    id: string;
    path: string;
    width: number;
    height: number;
    was: { width: number | null; height: number | null };
  }[];
  /** The inverse, as SQL, so the undo is readable without running anything. */
  rollbackSql: string;
}

/**
 * Apply the plan in one transaction.
 *
 * Both inserts count their returned rows against the plan and throw on a
 * difference, which rolls the whole thing back. That is what makes `DO NOTHING`
 * safe here: a target database that moved since the dry run aborts loudly
 * instead of writing a partial delta.
 */
export async function applyBackfill(
  db: BackfillDatabase,
  plan: BackfillPlan,
  context: { databaseHost: string; databaseName: string },
): Promise<BackfillReceipt> {
  if (!isApplicable(plan)) {
    throw new Error(
      'This plan is not applicable — re-run the dry run and resolve its refusals first.',
    );
  }

  return db.transaction(async (tx) => {
    const returned = plan.mediaInserts.length
      ? await tx
          .insert(schema.media)
          .values(
            plan.mediaInserts.map((row) => ({
              path: row.path,
              alt: row.alt,
              kind: 'photo' as const,
              width: row.width,
              height: row.height,
              // The registration terms, and that they are the basis. Free on an
              // insert, and the only moment it costs nothing: see the header.
              consent: true,
              consentBasis: CONSENT_BASIS,
            })),
          )
          .onConflictDoNothing({ target: schema.media.path })
          .returning({ id: schema.media.id, path: schema.media.path })
      : [];
    if (returned.length !== plan.mediaInserts.length) {
      throw new Error(
        `Expected to insert ${plan.mediaInserts.length} media rows but inserted ${returned.length}. ` +
          `The target database changed since the dry run. Rolled back; re-run the dry run.`,
      );
    }
    // `media.path` is nullable — an uploaded blob has a `pathname`, not an
    // asset path. Every row here was given one, and the receipt is the undo,
    // so a null would make this run unrollbackable rather than merely odd.
    const insertedMedia = returned.map((row) => {
      if (row.path === null) throw new Error('A media row came back with no path. Rolled back.');
      return { id: row.id, path: row.path };
    });

    // `media.updated_at` has no trigger and no `$onUpdate`, so writing the two
    // dimension columns leaves it alone. That is deliberate: these rows did
    // not change in any way a reader or an editor would recognise.
    for (const update of plan.dimensionUpdates) {
      await tx
        .update(schema.media)
        .set({ width: update.width, height: update.height })
        .where(eq(schema.media.id, update.id));
    }

    // The join on `media.path`, materialised. The rows inserted above are
    // already visible inside this transaction.
    const mediaRows = await tx
      .select({ id: schema.media.id, path: schema.media.path })
      .from(schema.media)
      .where(
        inArray(
          schema.media.path,
          plan.photoInserts.map((row) => row.path),
        ),
      );
    const mediaIdByPath = new Map(mediaRows.map((row) => [row.path as string, row.id]));

    const photoValues = plan.photoInserts.map((row) => {
      const mediaId = mediaIdByPath.get(row.path);
      if (!mediaId) throw new Error(`No media row for ${row.path} after the insert. Rolled back.`);
      return { ...row, mediaId };
    });

    const insertedPhotos = photoValues.length
      ? await tx
          .insert(schema.eventPhotos)
          .values(
            photoValues.map((row) => ({
              eventId: row.eventId,
              mediaId: row.mediaId,
              position: row.position,
            })),
          )
          .onConflictDoNothing()
          .returning({ eventId: schema.eventPhotos.eventId, mediaId: schema.eventPhotos.mediaId })
      : [];
    if (insertedPhotos.length !== photoValues.length) {
      throw new Error(
        `Expected to insert ${photoValues.length} event_photos rows but inserted ${insertedPhotos.length}. ` +
          `The target database changed since the dry run. Rolled back; re-run the dry run.`,
      );
    }

    const receipt: BackfillReceipt = {
      appliedAt: new Date().toISOString(),
      databaseHost: context.databaseHost,
      databaseName: context.databaseName,
      insertedMedia,
      insertedPhotos: photoValues.map((row) => ({
        eventId: row.eventId,
        eventSlug: row.eventSlug,
        mediaId: row.mediaId,
        path: row.path,
        position: row.position,
      })),
      dimensionsUpdated: plan.dimensionUpdates.map(({ id, path, width, height, was }) => ({
        id,
        path,
        width,
        height,
        was,
      })),
      rollbackSql: '',
    };
    receipt.rollbackSql = renderRollbackSql(receipt);
    return receipt;
  });
}

/**
 * Undo exactly what a receipt records.
 *
 * Driven by the receipt rather than recomputed from the record, because "the
 * rows the record describes" and "the rows this run inserted" stop being the
 * same set the moment anything else writes. A `media` row that something else has
 * since adopted is left alone and reported.
 */
export async function rollbackBackfill(
  db: BackfillDatabase,
  receipt: BackfillReceipt,
): Promise<{
  photosDeleted: number;
  mediaDeleted: number;
  mediaRetained: { path: string; reason: string }[];
  /** Receipt rows something else had already deleted. Reported, not an error. */
  mediaAlreadyGone: number;
}> {
  // A receipt is a file, and a file can be edited. Listing a media id twice
  // makes the undo lie rather than fail: `inArray` de-duplicates, so the DELETE
  // comes back one row short of `deletable.length` and the run reports "1 media
  // row had already been deleted by something else" about a row it deleted
  // itself. Nothing downstream can tell the difference, so refuse here.
  //
  // Compared the way PostgreSQL compares them, not the way JavaScript does.
  // `media.id` is `uuid`, and `uuid` input is canonicalised: case is ignored,
  // braces are stripped, and hyphens are stripped wherever they fall. So
  // `A0EE…`, `a0eeb2c4…` and `{a0ee…}` are three distinct JS strings and one
  // PostgreSQL value, and a `Set` keyed on the raw text would wave the pair
  // through into the `inArray` that then de-duplicates it. [VIS-24]
  const asPostgresUuid = (id: string) => id.trim().replace(/[{}-]/g, '').toLowerCase();
  const seen = new Set<string>();
  const duplicated: string[] = [];
  for (const row of receipt.insertedMedia) {
    const key = asPostgresUuid(row.id);
    // Reported as the receipt spells it, so the operator can find the line.
    if (seen.has(key)) duplicated.push(row.id);
    seen.add(key);
  }
  if (duplicated.length) {
    throw new Error(
      `This receipt lists ${duplicated.length} media id(s) more than once (${duplicated.join(', ')}). ` +
        `Refusing: the counts it reports would be wrong. Nothing was deleted.`,
    );
  }

  return db.transaction(async (tx) => {
    const photosDeleted = receipt.insertedPhotos.length
      ? (
          await tx
            .delete(schema.eventPhotos)
            .where(
              or(
                ...receipt.insertedPhotos.map((row) =>
                  and(
                    eq(schema.eventPhotos.eventId, row.eventId),
                    eq(schema.eventPhotos.mediaId, row.mediaId),
                  ),
                ),
              ),
            )
            .returning({ mediaId: schema.eventPhotos.mediaId })
        ).length
      : 0;

    const mediaRetained: { path: string; reason: string }[] = [];
    const deletable: string[] = [];

    for (const row of receipt.insertedMedia) {
      // `event_photos.media_id` is ON DELETE RESTRICT, so a row some other
      // event now shows would abort the whole transaction. Every other
      // reference to `media` is ON DELETE SET NULL, which would quietly blank
      // a cover, a logo or an avatar a human chose. Neither is an undo.
      const [stillUsed] = await tx
        .select({ eventId: schema.eventPhotos.eventId })
        .from(schema.eventPhotos)
        .where(eq(schema.eventPhotos.mediaId, row.id))
        .limit(1);
      if (stillUsed) {
        mediaRetained.push({ path: row.path, reason: 'another event_photos row references it' });
        continue;
      }
      const adopted = await adoptedElsewhere(tx, row.id);
      if (adopted) {
        mediaRetained.push({ path: row.path, reason: `adopted as ${adopted}` });
        continue;
      }
      deletable.push(row.id);
    }

    const mediaDeleted = deletable.length
      ? (
          await tx
            .delete(schema.media)
            .where(inArray(schema.media.id, deletable))
            .returning({ id: schema.media.id })
        ).length
      : 0;

    // A row somebody else already deleted is neither retained nor deleted by
    // us. Counting it as a failure used to abort the transaction and take
    // every other join-row delete down with it, leaving nothing undone and no
    // way forward but editing the receipt. One missing row is not a reason to
    // refuse the whole undo — it is a reason to say so.
    // NO ARITHMETIC GUARD HERE, deliberately. The loop above puts every
    // receipt row into exactly one of `mediaRetained` or `deletable`, so
    // `deleted + retained + gone === listed` is an algebraic identity and an
    // `if` on it cannot fail. One stood here and was removed rather than
    // reworded: a throw that cannot fire is worse than no throw, because it
    // reads as a check on the one path where assurance matters most.
    const mediaAlreadyGone = deletable.length - mediaDeleted;

    // What can actually be false is "a row the DELETE did not return is gone".
    // A `BEFORE DELETE` trigger returning NULL suppresses a delete silently:
    // no error, no returned row, the row still there. Reporting a surviving
    // row as "already deleted by something else" would undercount the undo.
    //
    // The second of two guards, and neither subsumes the other: `duplicated`
    // above validates the receipt before the deletes; this validates the
    // database after them. [VIS-17]
    if (mediaAlreadyGone) {
      const stillThere = await tx
        .select({ id: schema.media.id })
        .from(schema.media)
        .where(inArray(schema.media.id, deletable));
      if (stillThere.length) {
        throw new Error(
          `${stillThere.length} of the ${receipt.insertedMedia.length} media rows the receipt lists were neither ` +
            `deleted nor retained, and still exist — something is suppressing the delete. Look for a BEFORE ` +
            `DELETE trigger on media: SELECT tgname FROM pg_trigger WHERE tgrelid = 'media'::regclass AND NOT ` +
            `tgisinternal. Rolled back.`,
        );
      }
    }

    return { photosDeleted, mediaDeleted, mediaRetained, mediaAlreadyGone };
  });
}

/**
 * Every foreign key to `media.id` outside `event_photos`.
 *
 * `db/schema.ts` has eleven references to `media.id`. One is
 * `event_photos.media_id`, which is ON DELETE RESTRICT and handled on its own;
 * these are the other ten, and every one is ON DELETE **SET NULL**. So
 * deleting a `media` row that any of them points at does not fail — it quietly
 * blanks a cover, a logo or an avatar a human chose. That is not an undo.
 *
 * ONE list, deliberately. `rollbackBackfill` runs `present` to decide what to
 * keep, and the rollback SQL the dry run prints emits a guard clause from
 * `table`/`column`. They were two lists once and they disagreed: the command
 * protected an adopted row and the SQL it printed did not. Add a column here
 * and both paths learn about it at the same time.
 *
 * `present` goes through Drizzle's builder, so nothing on the execution path is
 * assembled from a string. `table`/`column` are for the printed SQL only.
 */
const MEDIA_ADOPTERS: {
  table: string;
  column: string;
  present: (tx: BackfillDatabase, mediaId: string) => Promise<boolean>;
}[] = [
  {
    table: 'events',
    column: 'cover_image_id',
    present: async (tx, id) =>
      (
        await tx
          .select({ k: schema.events.id })
          .from(schema.events)
          .where(eq(schema.events.coverImageId, id))
          .limit(1)
      ).length > 0,
  },
  {
    table: 'cities',
    column: 'image_id',
    present: async (tx, id) =>
      (
        await tx
          .select({ k: schema.cities.id })
          .from(schema.cities)
          .where(eq(schema.cities.imageId, id))
          .limit(1)
      ).length > 0,
  },
  {
    table: 'builders',
    column: 'image_id',
    present: async (tx, id) =>
      (
        await tx
          .select({ k: schema.builders.id })
          .from(schema.builders)
          .where(eq(schema.builders.imageId, id))
          .limit(1)
      ).length > 0,
  },
  {
    table: 'ambassadors',
    column: 'image_id',
    present: async (tx, id) =>
      (
        await tx
          .select({ k: schema.ambassadors.id })
          .from(schema.ambassadors)
          .where(eq(schema.ambassadors.imageId, id))
          .limit(1)
      ).length > 0,
  },
  {
    table: 'projects',
    column: 'image_id',
    present: async (tx, id) =>
      (
        await tx
          .select({ k: schema.projects.id })
          .from(schema.projects)
          .where(eq(schema.projects.imageId, id))
          .limit(1)
      ).length > 0,
  },
  {
    table: 'projects',
    column: 'logo_media_id',
    present: async (tx, id) =>
      (
        await tx
          .select({ k: schema.projects.id })
          .from(schema.projects)
          .where(eq(schema.projects.logoMediaId, id))
          .limit(1)
      ).length > 0,
  },
  {
    table: 'member_profiles',
    column: 'avatar_media_id',
    present: async (tx, id) =>
      (
        await tx
          .select({ k: schema.memberProfiles.memberId })
          .from(schema.memberProfiles)
          .where(eq(schema.memberProfiles.avatarMediaId, id))
          .limit(1)
      ).length > 0,
  },
  {
    table: 'stories',
    column: 'image_id',
    present: async (tx, id) =>
      (
        await tx
          .select({ k: schema.stories.id })
          .from(schema.stories)
          .where(eq(schema.stories.imageId, id))
          .limit(1)
      ).length > 0,
  },
  {
    table: 'use_cases',
    column: 'image_id',
    present: async (tx, id) =>
      (
        await tx
          .select({ k: schema.useCases.id })
          .from(schema.useCases)
          .where(eq(schema.useCases.imageId, id))
          .limit(1)
      ).length > 0,
  },
  {
    table: 'guides',
    column: 'image_id',
    present: async (tx, id) =>
      (
        await tx
          .select({ k: schema.guides.id })
          .from(schema.guides)
          .where(eq(schema.guides.imageId, id))
          .limit(1)
      ).length > 0,
  },
];

/** Which column has adopted this media row, if any. */
async function adoptedElsewhere(tx: BackfillDatabase, mediaId: string): Promise<string | null> {
  for (const adopter of MEDIA_ADOPTERS) {
    if (await adopter.present(tx, mediaId)) return `${adopter.table}.${adopter.column}`;
  }
  return null;
}

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
const list = (values: string[], indent: string) =>
  values.map((v) => `${indent}${quote(v)}`).join(',\n');

/**
 * The guard clauses that keep a `DELETE FROM media` from blanking somebody's
 * cover. Generated from `MEDIA_ADOPTERS`, so the printed SQL cannot protect
 * less than `rollback --receipt` does.
 */
function mediaDeleteGuards(): string {
  return [
    '   AND id NOT IN (SELECT media_id FROM event_photos)',
    ...MEDIA_ADOPTERS.map(
      (a) => `   AND id NOT IN (SELECT ${a.column} FROM ${a.table} WHERE ${a.column} IS NOT NULL)`,
    ),
  ].join('\n');
}

const PREFER_THE_COMMAND = [
  '-- Prefer `npm run backfill:photos -- rollback --receipt <file> --yes` to this file.',
  '-- The command does the same two deletes and reports what it kept and why.',
  '-- This SQL is here so the undo is readable, and so it exists if the receipt',
  '-- does not. The guards below are what stop a DELETE FROM media blanking a',
  '-- cover, logo or avatar that something has pointed at since the backfill.',
].join('\n');

/** The inverse of a receipt, as SQL. Printed, never executed. */
export function renderRollbackSql(receipt: BackfillReceipt): string {
  if (!receipt.insertedMedia.length && !receipt.insertedPhotos.length)
    return '-- Nothing was inserted; nothing to undo.';
  const pairs = receipt.insertedPhotos
    .map((row) => `  (${quote(row.eventId)}, ${quote(row.mediaId)})`)
    .join(',\n');
  const paths = list(
    receipt.insertedMedia.map((row) => row.path),
    '  ',
  );
  return [
    PREFER_THE_COMMAND,
    '',
    'BEGIN;',
    '',
    '-- 1. the join rows this backfill wrote, and only those',
    'DELETE FROM event_photos',
    ` WHERE (event_id, media_id) IN (\n${pairs}\n );`,
    '',
    '-- 2. the media rows, which exist only because of this backfill',
    'DELETE FROM media',
    ` WHERE path IN (\n${paths}\n )`,
    mediaDeleteGuards(),
    ' ;',
    '',
    'COMMIT;',
  ].join('\n');
}

/**
 * The inverse of a *plan*, as SQL — keyed on path, because no id exists yet.
 *
 * `renderRollbackSql` is exact: a receipt knows the ids it wrote. This one is
 * printed by the dry run, before the write, so it has only paths to go on.
 *
 * Narrowed on purpose. `DELETE FROM event_photos WHERE media_id IN (SELECT id
 * FROM media WHERE path IN (…))` would take **every** join row for those media
 * across every event, not only the rows this backfill would write. So the
 * `event_photos` delete is restricted to the exact `(event slug, path)` pairs
 * the plan would insert, and the `media` delete carries the same adoption
 * guards the command applies.
 */
export function renderPlannedRollbackSql(plan: BackfillPlan): string {
  if (!plan.mediaInserts.length && !plan.photoInserts.length)
    return '-- Nothing would be inserted; nothing to undo.';
  const pairs = plan.photoInserts
    .map((row) => `    (${quote(row.eventSlug)}, ${quote(row.path)})`)
    .join(',\n');
  const paths = list(
    plan.mediaInserts.map((row) => row.path),
    '    ',
  );
  const lines = [PREFER_THE_COMMAND, '', 'BEGIN;', ''];
  if (plan.photoInserts.length) {
    lines.push(
      '-- 1. only the join rows this backfill would write, matched the way it',
      '--    matched them: event by slug, media by path.',
      'DELETE FROM event_photos ep',
      ' USING events e, media m',
      ' WHERE ep.event_id = e.id',
      '   AND ep.media_id = m.id',
      `   AND (e.slug, m.path) IN (\n${pairs}\n   );`,
      '',
    );
  }
  if (plan.mediaInserts.length) {
    lines.push(
      '-- 2. the media rows, which would exist only because of this backfill',
      'DELETE FROM media',
      ` WHERE path IN (\n${paths}\n )`,
      mediaDeleteGuards(),
      ' ;',
      '',
    );
  }
  lines.push('COMMIT;');
  return lines.join('\n');
}

/** The dry run, as text. */
export function renderPlan(plan: BackfillPlan): string {
  const lines: string[] = [];
  const byEvent = new Map<string, PhotoInsert[]>();
  for (const row of plan.photoInserts) {
    const list = byEvent.get(row.eventSlug) ?? [];
    list.push(row);
    byEvent.set(row.eventSlug, list);
  }

  lines.push('DELTA');
  lines.push(
    `  media             +${plan.mediaInserts.length} inserted` +
      (plan.dimensionUpdates.length
        ? `, ${plan.dimensionUpdates.length} updated (width/height only)`
        : ', 0 updated'),
  );
  lines.push(
    `  event_photos      +${plan.photoInserts.length} inserted` +
      (plan.photosSkippedForMissingEvent
        ? `  (${plan.photosSkippedForMissingEvent} skipped — see MISSING EVENTS)`
        : ''),
  );
  lines.push('  deletes           0');
  lines.push('  other tables      untouched');
  if (plan.mediaInserts.length) {
    lines.push('');
    lines.push(
      `  New media rows carry consent = true, consent_basis = '${CONSENT_BASIS}' — the event`,
    );
    lines.push(
      '  registration terms, confirmed by Vishal 2026-10-05 (VIS-14) for the events up to',
    );
    lines.push('  then, and confirmed by Vishal 2026-10-16 for 10 and 11 October,');
    lines.push('  and confirmed by Vishal 2026-11-12 for 23 October to 7 November,');
    lines.push('  and confirmed by Vishal 2026-11-22 for 14 to 19 November,');
    lines.push('  and confirmed by Vishal 2026-12-15 for 26 November and 6 and 12 December.');
    lines.push('  On the insert, so it is not a separate statement and touches nothing existing.');
    if (plan.consentUnconfirmed.length) {
      lines.push(
        `  WARNING: ${plan.consentUnconfirmed.length} event(s) here were held after ${CONSENT_CONFIRMED_THROUGH}, the last date`,
      );
      lines.push(`  a confirmation covers: ${plan.consentUnconfirmed.join(', ')}.`);
      lines.push('  Confirm their registration terms carry the same photo clause before `apply`.');
      lines.push('  `apply` does not check this.');
    }
  }
  lines.push('');

  if (plan.photoInserts.length) {
    lines.push(`event_photos — ${plan.photoInserts.length} rows across ${byEvent.size} events`);
    for (const [slug, rows] of byEvent) {
      lines.push(`  ${slug}`);
      for (const row of rows.sort((a, b) => a.position - b.position)) {
        const size = plan.mediaInserts.find((m) => m.path === row.path);
        lines.push(
          `    position ${String(row.position).padStart(2)}  ${row.path}${size ? `  ${size.width}x${size.height}` : ''}`,
        );
      }
    }
    lines.push('');
  }

  if (plan.dimensionCandidates.length) {
    lines.push(
      plan.withDimensions
        ? `media — WRITING width/height to ${plan.dimensionCandidates.length} EXISTING rows (no other column, no updated_at)`
        : `media — ${plan.dimensionCandidates.length} existing row(s) have no or stale width/height. NOT writing them:`,
    );
    for (const row of plan.dimensionCandidates) {
      const was =
        row.was.width === null && row.was.height === null
          ? 'null'
          : `${row.was.width}x${row.was.height}`;
      lines.push(`  ${row.path}  ${was} -> ${row.width}x${row.height}`);
    }
    lines.push(
      plan.withDimensions
        ? '  This is the only statement here that modifies a row the database already has. Nothing'
        : '  Pass --with-dimensions to write them. Left off by default because this is the only',
    );
    lines.push(
      plan.withDimensions
        ? '  rendering today reads these two columns for an event photograph.'
        : '  statement that would modify a row the database already has, and nothing rendering today',
    );
    if (!plan.withDimensions) lines.push('  reads these two columns for an event photograph.');
    lines.push('');
  }

  if (plan.consentBasisCandidates.length) {
    lines.push(
      `media — ${plan.consentBasisCandidates.length} EXISTING row(s) carry no consent basis. NOT writing them:`,
    );
    for (const row of plan.consentBasisCandidates) {
      const was = `consent=${row.was.consent}, consent_basis=${row.was.consentBasis === null ? 'null' : quote(row.was.consentBasis)}`;
      lines.push(`  ${row.path}  ${was}`);
    }
    lines.push(
      '  There is no flag for this one. The rows inserted above get the basis for free; these',
    );
    lines.push(
      '  would need an UPDATE against rows the database already has, and correcting every',
    );
    lines.push(
      '  existing row is one decision rather than a statement inside a pure-insert backfill.',
    );
    lines.push('  The statement, for whoever takes that decision — not run here:');
    lines.push('');
    lines.push(`    UPDATE media SET consent = true, consent_basis = ${quote(CONSENT_BASIS)}`);
    lines.push('    WHERE id IN (');
    lines.push(
      list(
        plan.consentBasisCandidates.map((row) => row.id),
        '      ',
      ),
    );
    lines.push('    );');
    lines.push('');
  }

  lines.push('ALREADY IN PLACE');
  lines.push(
    `  ${plan.photosAlreadyPresent} of ${wantedPhotos().length} plates the record describes are already joined to their event.`,
  );
  if (plan.undescribedLiveRows) {
    lines.push(
      `  ${plan.undescribedLiveRows} event_photos row(s) on these events are not in the record. Left alone — this operation never deletes.`,
    );
  }
  lines.push('');

  if (plan.positionDrift.length) {
    lines.push('DRIFT — reported, not corrected');
    for (const row of plan.positionDrift) {
      lines.push(
        `  ${row.eventSlug} ${row.path}: record says position ${row.recordPosition}, database has ${row.livePosition}`,
      );
    }
    lines.push('  Reordering existing plates is a different operation. This one only appends.');
    lines.push('');
  }

  if (plan.unknownEventSlugs.length) {
    lines.push(
      `MISSING EVENTS — ${plan.photosSkippedForMissingEvent} photograph(s) skipped, not an error:`,
    );
    for (const slug of plan.unknownEventSlugs) lines.push(`  ${slug}`);
    lines.push(
      '  These events are in the record and have no row in the target, so their photographs',
    );
    lines.push(
      '  have nothing to join to. Their media rows still land; the joins appear on a re-run',
    );
    lines.push("  once the event rows exist. Creating an event row is `db:import`'s job (the Luma");
    lines.push("  sync's, for an event in src/data/feed-event-photos.ts), not this script's —");
    lines.push('  report these slugs rather than folding them in.');
    lines.push('');
  }

  if (plan.leftToAdmin.length) {
    lines.push(`MANAGED IN THE ADMIN — ${plan.leftToAdmin.length} photograph(s) skipped:`);
    for (const { eventSlug, path } of plan.leftToAdmin) lines.push(`  ${eventSlug}  ${path}`);
    lines.push(
      "  An editor has changed these events' photographs in the admin, so this script adds",
    );
    lines.push('  nothing to them. The admin can add photographs once its storage is set up.');
    lines.push('');
  }

  if (plan.unresolvableAssetPaths.length) {
    lines.push('REFUSING — the asset registry would not resolve these paths:');
    for (const path of plan.unresolvableAssetPaths) lines.push(`  ${path}`);
    lines.push(
      '  `requireAsset` throws on an unresolved key and `/gallery` answers 503 for the whole',
    );
    lines.push(
      '  page, so one of these in `media.path` takes every room down. Fix the path or the file.',
    );
    lines.push('');
  }

  if (plan.staleLiveRows.length) {
    lines.push('REFUSING — STALE: published rows name files the registry lacks:');
    for (const path of plan.staleLiveRows) lines.push(`  ${path}`);
    lines.push(
      '  Each is a published photograph on a published event that the record does not name.',
    );
    lines.push(
      '  `requireAsset` throws on it whenever the reader serves it, which takes every room of',
    );
    lines.push(
      '  `/gallery` down. Restore the file, take the photograph down in the admin, or remove the',
    );
    lines.push('  row. If a backfill run added it,');
    lines.push('    npm run backfill:photos -- rollback --receipt imports/<file>.json --yes');
    lines.push('  undoes that whole run, not only this row.');
    lines.push('');
  }

  if (plan.positionCollisions.length) {
    lines.push('REFUSING — these positions are already held by a different media row:');
    for (const row of plan.positionCollisions) {
      lines.push(
        `  ${row.eventSlug} position ${row.position} wanted by ${row.wantedPath}, held by media ${row.occupiedByMediaId}`,
      );
    }
    lines.push(
      '  ON CONFLICT DO NOTHING would skip these without a word, so apply declines instead.',
    );
    lines.push('');
  }

  // The call `plan` and `apply` exit on in cli.ts: `isApplicable`, then
  // whether a plain apply would write anything (`nothingToDo`).
  const writes =
    plan.mediaInserts.length || plan.photoInserts.length || plan.dimensionUpdates.length;
  if (!isApplicable(plan)) lines.push('NOT APPLICABLE — resolve the refusals above first.');
  else if (writes) lines.push('APPLICABLE — re-run with `apply --yes` to write it.');
  else if (plan.positionDrift.length)
    lines.push(
      'DRIFT ONLY — a plain apply would write nothing, and it cannot move the plates above.',
    );
  else if (plan.leftToAdmin.length)
    lines.push('NOTHING WRITTEN HERE — the photographs above are for the admin to add.');
  else lines.push('NOTHING TO DO — a plain apply would write nothing.');
  return lines.join('\n');
}
