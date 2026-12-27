/**
 * The event-photograph backfill, against a real PostgreSQL rewound to the
 * `81fe1e7` baseline.
 *
 * The seed is not invented. `importRecords` builds the whole graph from the
 * current record, and then the paths commit `81fe1e7` added (`LIVE_SIX`) are
 * kept and every photograph added since is removed (VIS-3 `gap-baseline`
 * §11.1). So these tests measure the delta from the `81fe1e7` baseline.
 * Against a real target `plan` prints less, by whatever earlier applies
 * landed (see imports/*.json).
 *
 * The record's counts are derived from `src/data/events.ts` below, so a new
 * photo batch changes nothing here, and the gallery assertion is the same
 * derivation `/gallery/` renders rather than a restatement of the insert.
 */
import { mkdtemp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import { importRecords } from '../db/import';
import * as schema from '../db/schema';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import { RecordSelectors } from '../src/data/selectors';
import { tsRecordSet } from '../src/data/source-ts';
import { loadLiveRecords } from '../src/server/directory';
import { galleryRooms } from '../src/server/public/pages';
import {
  applyBackfill,
  ASSET_EXTENSIONS,
  assetRegistryKeys,
  buildBackfillPlan,
  CONSENT_BASIS,
  isApplicable,
  LIVE_SIX,
  measure,
  renderPlan,
  renderPlannedRollbackSql,
  rollbackBackfill,
  wantedPhotos,
} from '../scripts/backfill/event-photos';
import { emitReceipt } from '../scripts/backfill/cli';
import { recordsWithSyncedEvents, syncedFeedEvents } from './support/synced-events';

let db: TestDatabase;

/** /gallery/ as a build taken from this database now would render it. */
const liveGallery = async () =>
  galleryRooms(new RecordSelectors(await loadLiveRecords(db as never)));

/** What migration 0017 recorded on the six. A build shows no photograph without it. */
const recordConsent = () =>
  db
    .update(schema.media)
    .set({ consent: true, consentBasis: CONSENT_BASIS })
    .where(inArray(schema.media.path, LIVE_SIX));

// Derived from the record, never from `wantedPhotos()` (the code under test). The `LIVE_SIX`
// numbers below stay pinned: that baseline is history and does not move. The synced events the
// target holds (see ./support/synced-events.ts) count with their photographs.
const ts = tsRecordSet();
const record = { ...ts, events: [...ts.events, ...syncedFeedEvents()] };
/** Every photo entry on the record: the `event_photos` rows a full apply leaves. */
const RECORD = record.events.flatMap((event) => event.photos ?? []);
/** The distinct files: the `media` rows a full apply leaves. */
const PATHS = new Set(RECORD.map((photo) => photo.src));
/** The files the backfill adds to the baseline. */
const NEW = [...PATHS].filter((path) => !LIVE_SIX.includes(path));
/** The join rows it adds. */
const NEW_ROWS = RECORD.filter((photo) => !LIVE_SIX.includes(photo.src)).length;
/** What /gallery/ shows once every row is in. Through the selectors, so `featured` events count. */
const ROOMS = new RecordSelectors(record).photoRecordByEvent();
const PLATES = ROOMS.reduce((sum, room) => sum + room.plates.length, 0);

const photoCount = async () => {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.eventPhotos);
  return row.n;
};

const mediaPhotoCount = async () => {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.media)
    .where(eq(schema.media.kind, 'photo'));
  return row.n;
};

const nullDimensionCount = async () => {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.media)
    .where(
      and(
        eq(schema.media.kind, 'photo'),
        or(isNull(schema.media.width), isNull(schema.media.height)),
      ),
    );
  return row.n;
};

beforeEach(async () => {
  db = await createTestDatabase();
  await importRecords(db as never, recordsWithSyncedEvents);
  // Rewind to the `81fe1e7` baseline: drop every photograph added after it.
  const stale = await db
    .select({ id: schema.media.id })
    .from(schema.media)
    .where(and(eq(schema.media.kind, 'photo'), notInArray(schema.media.path, LIVE_SIX)));
  const staleIds = stale.map((row) => row.id);
  if (staleIds.length) {
    await db.delete(schema.eventPhotos).where(inArray(schema.eventPhotos.mediaId, staleIds));
    await db.delete(schema.media).where(inArray(schema.media.id, staleIds));
  }
  // And to that baseline's consent: its six read `false` with no basis until
  // migration 0017 runs, while `importRecords` now writes the basis on import.
  await db
    .update(schema.media)
    .set({ consent: false, consentBasis: null })
    .where(inArray(schema.media.path, LIVE_SIX));
}, 180_000);

afterEach(async () => {
  await db?.$close();
});

describe('the seed reproduces the 81fe1e7 baseline', () => {
  it('serves six plates in two rooms, and db:import left every dimension null', async () => {
    expect(await mediaPhotoCount()).toBe(6);
    expect(await photoCount()).toBe(6);
    // `db/import/index.ts:324` writes only { path, alt, kind } — the reason
    // this script measures the files rather than leaving a later backfill.
    expect(await nullDimensionCount()).toBe(6);

    expect(await liveGallery()).toEqual([]);
    await recordConsent();
    const rooms = await liveGallery();
    expect(rooms).toHaveLength(2);
    expect(rooms.reduce((sum, room) => sum + room.plates.length, 0)).toBe(6);
  });
});

describe('the dry run', () => {
  it('prints the whole delta from the baseline, with no deletes and no refusals', async () => {
    const plan = await buildBackfillPlan(db as never);

    expect(plan.mediaInserts).toHaveLength(NEW.length);
    // Which files, not only how many.
    expect(new Set(plan.mediaInserts.map((row) => row.path))).toEqual(new Set(NEW));
    expect(plan.photoInserts).toHaveLength(NEW_ROWS);
    // Pure-insert by default: the one statement that touches existing rows is
    // reported as a candidate and not written without --with-dimensions.
    expect(plan.dimensionUpdates).toEqual([]);
    expect(plan.dimensionCandidates).toHaveLength(6);
    expect(plan.withDimensions).toBe(false);
    // Same shape, and this one has no flag at all: the six live rows carry no
    // consent basis, and correcting them is not this operation's business.
    expect(plan.consentBasisCandidates).toHaveLength(6);
    expect(plan.photosAlreadyPresent).toBe(6);
    expect(plan.unknownEventSlugs).toEqual([]);
    expect(plan.photosSkippedForMissingEvent).toBe(0);
    expect(plan.positionCollisions).toEqual([]);
    expect(plan.unresolvableAssetPaths).toEqual([]);
    expect(plan.positionDrift).toEqual([]);
    expect(plan.undescribedLiveRows).toBe(0);
    expect(isApplicable(plan)).toBe(true);

    // Every insert appends, which is what makes the operation additive.
    expect(plan.photoInserts.every((row) => row.position >= 0)).toBe(true);
    for (const row of plan.photoInserts.filter((r) => r.eventSlug === 'claude-meetup')) {
      expect(row.position).toBeGreaterThanOrEqual(3);
    }

    // The inserts carry measured dimensions, not nulls.
    for (const row of plan.mediaInserts) {
      expect(row.width, row.path).toBeGreaterThan(0);
      expect(row.height, row.path).toBeGreaterThan(0);
      expect(row.alt.trim(), row.path).not.toBe('');
    }

    // The dry run carries its own undo, keyed on path so it needs no receipt.
    const undo = renderPlannedRollbackSql(plan);
    // Every inserted pair in the first delete, and every inserted path in the second.
    expect(undo.match(/'events\//g) ?? []).toHaveLength(NEW_ROWS + NEW.length);
    expect(undo).toContain('DELETE FROM event_photos');
    expect(undo).toContain('DELETE FROM media');
    expect(undo).toContain('COMMIT;');
    for (const live of LIVE_SIX) expect(undo, live).not.toContain(live);

    // The counts the CLI prints as "expect N" are derived from these two.
    expect(plan.mediaAlreadyPresent + plan.mediaInserts.length).toBe(PATHS.size);
    expect(plan.photosAlreadyPresent + plan.photoInserts.length).toBe(RECORD.length);

    const printed = renderPlan(plan);
    expect(printed).toContain(`media             +${NEW.length} inserted, 0 updated`);
    expect(printed).toContain('NOT writing them');
    expect(printed).toContain(`event_photos      +${NEW_ROWS} inserted`);
    expect(printed).toContain('deletes           0');
    expect(printed).toContain('APPLICABLE');
    expect(printed).toContain(`consent = true, consent_basis = '${CONSENT_BASIS}'`);
    expect(printed).toContain('6 EXISTING row(s) carry no consent basis. NOT writing them');
  });

  it('writes nothing', async () => {
    await buildBackfillPlan(db as never);
    expect(await mediaPhotoCount()).toBe(6);
    expect(await photoCount()).toBe(6);
  });
});

describe('apply', () => {
  it('brings the gallery to every room and photograph the record shows', async () => {
    const plan = await buildBackfillPlan(db as never);
    const receipt = await applyBackfill(db as never, plan, {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });

    expect(receipt.insertedMedia).toHaveLength(NEW.length);
    expect(receipt.insertedPhotos).toHaveLength(NEW_ROWS);
    // Pure insert by default — no existing row modified at all.
    expect(receipt.dimensionsUpdated).toEqual([]);

    expect(await mediaPhotoCount()).toBe(PATHS.size);
    expect(await photoCount()).toBe(RECORD.length);
    // The new rows carry measured dimensions; the 6 that were already there
    // keep their nulls until somebody asks for --with-dimensions.
    expect(await nullDimensionCount()).toBe(6);
    expect(wantedPhotos()).toHaveLength(RECORD.length);

    // The real check: what the page derives from what rendered.
    await recordConsent();
    const rooms = await liveGallery();
    expect(rooms).toHaveLength(ROOMS.length);
    expect(rooms.reduce((sum, room) => sum + room.plates.length, 0)).toBe(PLATES);
    for (const plate of rooms.flatMap((room) => room.plates)) {
      expect(plate.image, plate.src).toBeTruthy();
      expect(plate.alt.trim(), plate.src).not.toBe('');
    }
  });

  const liveRows = () => db.select().from(schema.media).where(inArray(schema.media.path, LIVE_SIX));

  it('leaves the six live rows byte-for-byte untouched by default', async () => {
    const before = await liveRows();
    await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });
    expect(await liveRows()).toEqual(before);
  });

  it('writes width/height and nothing else to them under --with-dimensions', async () => {
    const before = await liveRows();
    const plan = await buildBackfillPlan(db as never, { withDimensions: true });
    expect(plan.dimensionUpdates).toHaveLength(6);

    const receipt = await applyBackfill(db as never, plan, {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });
    expect(receipt.dimensionsUpdated).toHaveLength(6);
    expect(await nullDimensionCount()).toBe(0);

    const after = await liveRows();
    expect(after).toHaveLength(6);
    for (const row of after) {
      const was = before.find((b) => b.id === row.id)!;
      // Every column but the two, compared whole.
      expect({ ...row, width: null, height: null }).toEqual({ ...was, width: null, height: null });
      // `media.updated_at` has no trigger, so the dimension write does not move it.
      expect(row.updatedAt).toEqual(was.updatedAt);
      expect(row.width).toBeGreaterThan(0);
      expect(row.height).toBeGreaterThan(0);
    }
  });

  it('is idempotent — a second run inserts nothing', async () => {
    await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });

    const second = await buildBackfillPlan(db as never);
    expect(second.mediaInserts).toEqual([]);
    expect(second.photoInserts).toEqual([]);
    expect(second.dimensionUpdates).toEqual([]);
    expect(second.photosAlreadyPresent).toBe(RECORD.length);

    const receipt = await applyBackfill(db as never, second, {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });
    expect(receipt.insertedMedia).toEqual([]);
    expect(receipt.insertedPhotos).toEqual([]);
    expect(await photoCount()).toBe(RECORD.length);
    expect(await mediaPhotoCount()).toBe(PATHS.size);
  });

  it('rolls the whole transaction back when the database moved since the dry run', async () => {
    const plan = await buildBackfillPlan(db as never);

    // Somebody else inserts one of the new paths between the dry run and the write.
    const [raced] = plan.mediaInserts;
    await db.insert(schema.media).values({ path: raced.path, alt: raced.alt, kind: 'photo' });

    await expect(
      applyBackfill(db as never, plan, { databaseHost: 'pglite', databaseName: 'memory' }),
    ).rejects.toThrow(/target database changed since the dry run/);

    // Nothing from the aborted attempt survived: the one raced row, and the
    // six live ones. No event_photos row, and no dimension written.
    expect(await mediaPhotoCount()).toBe(7);
    expect(await photoCount()).toBe(6);
    expect(await nullDimensionCount()).toBe(7);
  });

  /**
   * `rolls the whole transaction back when the database moved since the dry
   * run` aborts at the FIRST count check, before the dimension `UPDATE` has
   * run — so it cannot tell you whether that update rolls back. Found by
   * `reviewer` on [VIS-9]: an assertion that cannot fail is worse than none.
   *
   * This squats a wanted `(event_id, position)` with a media row that is not
   * one of the new paths, so the media insert still returns all of them, the
   * `UPDATE` runs, and the `event_photos` insert is the statement that comes
   * back short.
   */
  it('rolls the dimension update back too, when the abort comes after it', async () => {
    const plan = await buildBackfillPlan(db as never, { withDimensions: true });
    expect(plan.dimensionUpdates).toHaveLength(6);
    expect(await nullDimensionCount()).toBe(6);

    const [event] = await db
      .select({ id: schema.events.id })
      .from(schema.events)
      .where(eq(schema.events.slug, 'claude-meetup'));
    const [squatter] = await db
      .insert(schema.media)
      .values({
        path: 'events/not-on-the-record.jpg',
        alt: 'Not on the record',
        kind: 'photo',
        width: 1,
        height: 1,
      })
      .returning({ id: schema.media.id });
    await db
      .insert(schema.eventPhotos)
      .values({ eventId: event.id, mediaId: squatter.id, position: 3 });

    await expect(
      applyBackfill(db as never, plan, { databaseHost: 'pglite', databaseName: 'memory' }),
    ).rejects.toThrow(/event_photos rows but inserted/);

    // The update ran inside the transaction and went back with it.
    expect(await nullDimensionCount()).toBe(6);
    expect(await mediaPhotoCount()).toBe(7);
    expect(await photoCount()).toBe(7);
  });
});

/**
 * Vishal's answer on VIS-11 (`consent-decision`, interaction `ecd8df0e`):
 * attendees signed a written release. So `consent = true` is a fact about these
 * photographs, and the basis for it has to be legible next to it — a bare
 * boolean is how this column became a mystery in the first place.
 */
describe('consent and its basis', () => {
  it('writes consent with its basis on the rows it inserts, and leaves the live six alone', async () => {
    const before = await db.select().from(schema.media).where(inArray(schema.media.path, LIVE_SIX));
    expect(before.every((row) => row.consent === false)).toBe(true);

    await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });

    const inserted = await db
      .select()
      .from(schema.media)
      .where(and(eq(schema.media.kind, 'photo'), notInArray(schema.media.path, LIVE_SIX)));
    expect(inserted).toHaveLength(NEW.length);
    for (const row of inserted) {
      expect(row.consent, row.path!).toBe(true);
      expect(row.consentBasis, row.path!).toBe(CONSENT_BASIS);
    }

    // The correction to existing rows is a separate decision over every row,
    // so this run must not have made it — not even as a side effect.
    expect(
      await db.select().from(schema.media).where(inArray(schema.media.path, LIVE_SIX)),
    ).toEqual(before);
  });

  it('reports the existing rows that carry no basis, and prints the UPDATE without running it', async () => {
    const plan = await buildBackfillPlan(db as never);
    expect(plan.consentBasisCandidates.map((row) => row.path).sort()).toEqual([...LIVE_SIX].sort());
    for (const row of plan.consentBasisCandidates) {
      expect(row.was).toEqual({ consent: false, consentBasis: null });
    }

    const printed = renderPlan(plan);
    expect(printed).toContain(
      `UPDATE media SET consent = true, consent_basis = '${CONSENT_BASIS}'`,
    );
    for (const row of plan.consentBasisCandidates) expect(printed).toContain(row.id);

    // Printed, not applied. The dry run writes nothing, including this.
    const after = await db
      .select({ consent: schema.media.consent })
      .from(schema.media)
      .where(inArray(schema.media.path, LIVE_SIX));
    expect(after.every((row) => row.consent === false)).toBe(true);
  });

  it('stops reporting a row once it carries the basis', async () => {
    await db
      .update(schema.media)
      .set({ consent: true, consentBasis: CONSENT_BASIS })
      .where(eq(schema.media.path, LIVE_SIX[0]));

    const plan = await buildBackfillPlan(db as never);
    expect(plan.consentBasisCandidates.map((row) => row.path)).not.toContain(LIVE_SIX[0]);
    expect(plan.consentBasisCandidates).toHaveLength(5);
  });

  it('still reports a row whose consent is true but says nothing about why', async () => {
    // The ambiguity the decision asked to end: `true` with a basis that means
    // something else — the subject supplied this image of themselves.
    await db
      .update(schema.media)
      .set({ consent: true, consentBasis: 'self_upload' })
      .where(eq(schema.media.path, LIVE_SIX[0]));

    const plan = await buildBackfillPlan(db as never);
    const flagged = plan.consentBasisCandidates.find((row) => row.path === LIVE_SIX[0]);
    expect(flagged?.was).toEqual({ consent: true, consentBasis: 'self_upload' });
  });
});

describe('refusals', () => {
  it('declines when a wanted position is held by a different media row', async () => {
    const [event] = await db
      .select({ id: schema.events.id })
      .from(schema.events)
      .where(eq(schema.events.slug, 'claude-meetup'));
    const [squatter] = await db
      .insert(schema.media)
      .values({
        path: 'events/not-on-the-record.jpg',
        alt: 'A plate the record does not describe',
        kind: 'photo',
      })
      .returning({ id: schema.media.id });
    await db
      .insert(schema.eventPhotos)
      .values({ eventId: event.id, mediaId: squatter.id, position: 3 });

    const plan = await buildBackfillPlan(db as never);

    expect(plan.positionCollisions).toHaveLength(1);
    expect(plan.positionCollisions[0]).toMatchObject({
      eventSlug: 'claude-meetup',
      position: 3,
      wantedPath: 'events/vol02-4.jpg',
    });
    expect(plan.undescribedLiveRows).toBe(1);
    expect(isApplicable(plan)).toBe(false);
    expect(renderPlan(plan)).toContain('REFUSING');

    await expect(
      applyBackfill(db as never, plan, { databaseHost: 'pglite', databaseName: 'memory' }),
    ).rejects.toThrow(/not applicable/);
    expect(await photoCount()).toBe(7);
  });

  it('refuses a path the asset registry would not resolve, rather than 503ing the gallery', async () => {
    // Every file but one, so the odd path out is unresolvable the way a
    // case-mismatched or wrong-extension `media.path` would be.
    const assetsDir = await mkdtemp(join(tmpdir(), 'vis7-assets-'));
    await mkdir(join(assetsDir, 'events'));
    const absent = 'events/vol07-1.jpg';
    for (const { path } of wantedPhotos()) {
      if (path === absent) continue;
      await symlink(join(process.cwd(), 'src/assets', path), join(assetsDir, path)).catch(() => {});
    }

    const plan = await buildBackfillPlan(db as never, { assetsDir });

    expect(plan.unresolvableAssetPaths).toEqual([absent]);
    expect(isApplicable(plan)).toBe(false);
    expect(renderPlan(plan)).toContain('REFUSING — the asset registry would not resolve');
    // Not planned at all, so a refusal that someone overrode could not write it.
    expect(plan.mediaInserts.map((row) => row.path)).not.toContain(absent);
    expect(plan.photoInserts.map((row) => row.path)).not.toContain(absent);
    await expect(
      applyBackfill(db as never, plan, { databaseHost: 'pglite', databaseName: 'memory' }),
    ).rejects.toThrow(/not applicable/);
  });
});

describe('the asset registry check', () => {
  it('derives the same keys src/lib/images.ts globs', async () => {
    const keys = await assetRegistryKeys();
    for (const { path } of wantedPhotos()) expect(keys.has(path), path).toBe(true);
    // Case-sensitive, like the glob: the filesystem may open it, the bundle will not.
    expect(keys.has('events/VOL02-1.jpg')).toBe(false);
  });

  it('globs the extensions the registry globs', async () => {
    const images = await readFile('src/lib/images.ts', 'utf8');
    const braces = images.match(/\*\.\{([a-z,]+)\}/)?.[1];
    expect(braces, 'the glob in src/lib/images.ts moved').toBeDefined();
    expect(
      braces!
        .split(',')
        .map((ext) => `.${ext}`)
        .sort(),
    ).toEqual([...ASSET_EXTENSIONS].sort());
  });
});

describe('an event the record photographs but the target has not got', () => {
  // `src/data/events.ts` declared 11 events at `81fe1e7` and has gained more
  // since, so a target behind on events is expected. Skip and report; never
  // fail, never insert the event row — that is `db:import`'s job and carries
  // its hazard.
  const orphanSlug = 'claude-for-businesses';

  /** Remove the event row, keeping it so the re-run test can put it back verbatim. */
  const drop = async () => {
    const [row] = await db.select().from(schema.events).where(eq(schema.events.slug, orphanSlug));
    await db.delete(schema.eventPhotos).where(eq(schema.eventPhotos.eventId, row.id));
    await db.delete(schema.events).where(eq(schema.events.id, row.id));
    return row;
  };

  it('skips its photographs, reports the slug, and still applies the rest', async () => {
    await drop();
    const photos = wantedPhotos().filter((p) => p.eventSlug === orphanSlug).length;
    expect(photos).toBe(3);

    const plan = await buildBackfillPlan(db as never);

    expect(plan.unknownEventSlugs).toEqual([orphanSlug]);
    expect(plan.photosSkippedForMissingEvent).toBe(photos);
    // media is still every new path — the files are real. event_photos is
    // that less those.
    expect(plan.mediaInserts).toHaveLength(NEW.length);
    expect(plan.photoInserts).toHaveLength(NEW_ROWS - photos);
    expect(plan.mediaAlreadyPresent + plan.mediaInserts.length).toBe(PATHS.size);
    expect(plan.photosAlreadyPresent + plan.photoInserts.length).toBe(RECORD.length - photos);
    expect(isApplicable(plan)).toBe(true);

    const printed = renderPlan(plan);
    expect(printed).toContain('MISSING EVENTS');
    expect(printed).toContain(orphanSlug);
    expect(printed).toContain('APPLICABLE');
    expect(printed).not.toContain('REFUSING');

    const receipt = await applyBackfill(db as never, plan, {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });
    expect(receipt.insertedMedia).toHaveLength(NEW.length);
    expect(receipt.insertedPhotos).toHaveLength(NEW_ROWS - photos);
    expect(await mediaPhotoCount()).toBe(PATHS.size);
    expect(await photoCount()).toBe(RECORD.length - photos);

    const rooms = await liveGallery();
    expect(rooms).toHaveLength(ROOMS.length - 1);
  });

  it('joins the skipped photographs on a re-run once the event row exists', async () => {
    const dropped = await drop();
    await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });
    expect(await photoCount()).toBe(RECORD.length - 3);

    // Whoever owns that decision inserts the event; this script then completes.
    await db.insert(schema.events).values(dropped);

    const second = await buildBackfillPlan(db as never);
    expect(second.unknownEventSlugs).toEqual([]);
    expect(second.mediaInserts).toEqual([]); // the media rows already landed
    expect(second.photoInserts).toHaveLength(3);

    await applyBackfill(db as never, second, { databaseHost: 'pglite', databaseName: 'memory' });
    expect(await photoCount()).toBe(RECORD.length);
    expect(await mediaPhotoCount()).toBe(PATHS.size);
  });
});

describe('rollback', () => {
  it('returns the database to the six live plates without a restore', async () => {
    const receipt = await applyBackfill(
      db as never,
      await buildBackfillPlan(db as never, { withDimensions: true }),
      { databaseHost: 'pglite', databaseName: 'memory' },
    );
    expect(await photoCount()).toBe(RECORD.length);

    const result = await rollbackBackfill(db as never, receipt);

    expect(result.photosDeleted).toBe(NEW_ROWS);
    expect(result.mediaDeleted).toBe(NEW.length);
    expect(result.mediaRetained).toEqual([]);
    expect(result.mediaAlreadyGone).toBe(0);
    expect(await photoCount()).toBe(6);
    expect(await mediaPhotoCount()).toBe(6);

    await recordConsent();
    const rooms = await liveGallery();
    expect(rooms).toHaveLength(2);
    expect(rooms.reduce((sum, room) => sum + room.plates.length, 0)).toBe(6);

    // The dimension update is not reverted — see `BackfillReceipt`.
    expect(await nullDimensionCount()).toBe(0);
    for (const row of receipt.dimensionsUpdated) {
      expect(row.was).toEqual({ width: null, height: null });
    }
  });

  it('keeps a media row something else adopted, and says which column', async () => {
    const receipt = await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });

    const adopted = receipt.insertedMedia.find((row) => row.path === 'events/vol07-1.jpg')!;
    await db
      .update(schema.cities)
      .set({ imageId: adopted.id })
      .where(eq(schema.cities.slug, 'bhopal'));

    const result = await rollbackBackfill(db as never, receipt);

    expect(result.photosDeleted).toBe(NEW_ROWS);
    expect(result.mediaDeleted).toBe(NEW.length - 1);
    expect(result.mediaRetained).toEqual([
      { path: 'events/vol07-1.jpg', reason: 'adopted as cities.image_id' },
    ]);

    // The city still points at a row that exists, rather than at a blanked null.
    const [city] = await db
      .select({ imageId: schema.cities.imageId })
      .from(schema.cities)
      .where(eq(schema.cities.slug, 'bhopal'));
    expect(city.imageId).toBe(adopted.id);
  });

  it('prints its own inverse as SQL', async () => {
    const receipt = await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });
    expect(receipt.rollbackSql).toContain('DELETE FROM event_photos');
    expect(receipt.rollbackSql).toContain('DELETE FROM media');
    expect(receipt.rollbackSql).toContain('events/vol02-4.jpg');
    expect(receipt.rollbackSql).toContain('COMMIT;');
  });
});

/**
 * The printed SQL, which is the undo a human in a hurry actually copies.
 *
 * `reviewer` demonstrated on [VIS-9] that rev 2's version blanked
 * `cities.image_id` — the command protected the adopted row and the SQL it
 * printed did not. Both now emit guards from `MEDIA_ADOPTERS`.
 */
describe('the rollback SQL it prints', () => {
  it('guards the media delete against every column that could adopt a row', async () => {
    const plan = await buildBackfillPlan(db as never);
    const receipt = await applyBackfill(db as never, plan, {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });

    for (const sqlText of [receipt.rollbackSql, renderPlannedRollbackSql(plan)]) {
      expect(sqlText).toContain('AND id NOT IN (SELECT media_id FROM event_photos)');
      for (const [table, column] of [
        ['events', 'cover_image_id'],
        ['cities', 'image_id'],
        ['builders', 'image_id'],
        ['ambassadors', 'image_id'],
        ['projects', 'image_id'],
        ['projects', 'logo_media_id'],
        ['member_profiles', 'avatar_media_id'],
        ['stories', 'image_id'],
        ['use_cases', 'image_id'],
        ['guides', 'image_id'],
      ] as const) {
        expect(sqlText, `${table}.${column}`).toContain(
          `AND id NOT IN (SELECT ${column} FROM ${table} WHERE ${column} IS NOT NULL)`,
        );
      }
      expect(sqlText).toContain('Prefer `npm run backfill:photos -- rollback');
    }
  });

  it('actually leaves an adopted row alone when executed', async () => {
    const receipt = await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });
    const adopted = receipt.insertedMedia.find((row) => row.path === 'events/vol07-1.jpg')!;
    await db
      .update(schema.cities)
      .set({ imageId: adopted.id })
      .where(eq(schema.cities.slug, 'bhopal'));

    // The printed SQL, run as a human would run it. Statement by statement,
    // because the extended protocol parses one at a time; BEGIN/COMMIT are the
    // transaction a psql session would give it and add nothing here.
    const statements = receipt.rollbackSql
      .replace(/^\s*--.*$/gm, '')
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part && !/^(BEGIN|COMMIT)$/i.test(part));
    expect(statements).toHaveLength(2);
    for (const statement of statements) await db.execute(sql.raw(statement));

    const [city] = await db
      .select({ imageId: schema.cities.imageId })
      .from(schema.cities)
      .where(eq(schema.cities.slug, 'bhopal'));
    expect(city.imageId, 'the printed SQL blanked a human-chosen cover').toBe(adopted.id);
    expect(await mediaPhotoCount()).toBe(7); // the 6 live + the one it rightly kept
    expect(await photoCount()).toBe(6);
  });

  it('deletes only the join rows the backfill would write, not every row for those media', async () => {
    const plan = await buildBackfillPlan(db as never);
    // vol07-1 shown by a second event too — the planned SQL must not touch it.
    expect(renderPlannedRollbackSql(plan)).toContain('AND ep.media_id = m.id');
    expect(renderPlannedRollbackSql(plan)).not.toContain('WHERE media_id IN (SELECT id FROM media');
  });
});

describe('rollback when a receipt row has vanished', () => {
  it('reports it and still undoes the rest', async () => {
    const receipt = await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });
    const gone = receipt.insertedMedia[0];
    await db.delete(schema.eventPhotos).where(eq(schema.eventPhotos.mediaId, gone.id));
    await db.delete(schema.media).where(eq(schema.media.id, gone.id));

    const result = await rollbackBackfill(db as never, receipt);

    expect(result.mediaAlreadyGone).toBe(1);
    expect(result.mediaDeleted).toBe(NEW.length - 1);
    expect(result.photosDeleted).toBe(NEW_ROWS - 1);
    // The whole undo completed rather than wedging on the one missing row.
    expect(await photoCount()).toBe(6);
    expect(await mediaPhotoCount()).toBe(6);
  });

  it('refuses a receipt that lists a media id twice, instead of misreporting the count', async () => {
    const receipt = await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });

    // A receipt is a file and a file can be edited. Without the shape check
    // this undoes every row and then reports one of them as "already deleted by
    // something else", which is the opposite of what happened.
    const duplicated = {
      ...receipt,
      insertedMedia: [...receipt.insertedMedia, { ...receipt.insertedMedia[0] }],
    };

    await expect(rollbackBackfill(db as never, duplicated)).rejects.toThrow(/more than once/);
    // Refused before the transaction opened, so nothing was undone.
    expect(await photoCount()).toBe(RECORD.length);
    expect(await mediaPhotoCount()).toBe(PATHS.size);
  });

  /**
   * The same lie, in the three forms a `Set` keyed on the raw receipt text does
   * not see. `media.id` is `uuid`, and PostgreSQL canonicalises `uuid` input —
   * case is ignored, braces and hyphens are stripped — so `A0EE…` and `a0ee…`
   * are two keys to JavaScript and one value to the DELETE. [VIS-24]
   */
  it.each([
    ['upper-cased', (id: string) => id.toUpperCase()],
    ['without its hyphens', (id: string) => id.replace(/-/g, '')],
    ['brace-wrapped', (id: string) => `{${id}}`],
  ])('refuses a media id the receipt lists twice, the second copy %s', async (_label, restate) => {
    const receipt = await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });
    const first = receipt.insertedMedia[0];
    const duplicated = {
      ...receipt,
      insertedMedia: [...receipt.insertedMedia, { ...first, id: restate(first.id) }],
    };

    await expect(rollbackBackfill(db as never, duplicated)).rejects.toThrow(/more than once/);
    expect(await photoCount()).toBe(RECORD.length);
    expect(await mediaPhotoCount()).toBe(PATHS.size);
  });

  /**
   * The difference between "the DELETE returned nothing because the row is
   * gone" and "...because something stopped it". Only the first is
   * `mediaAlreadyGone`. [VIS-17]
   */
  it('refuses when a row it counted as already gone is still there', async () => {
    const receipt = await applyBackfill(db as never, await buildBackfillPlan(db as never), {
      databaseHost: 'pglite',
      databaseName: 'memory',
    });
    const survivor = receipt.insertedMedia.find((row) => row.path === 'events/vol02-4.jpg')!;

    // A BEFORE DELETE trigger returning NULL: no error, no returned row, the
    // row still present. Exactly what the dry run warns it cannot see.
    await db.execute(
      sql.raw(
        `CREATE FUNCTION veto_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$`,
      ),
    );
    await db.execute(
      sql.raw(
        `CREATE TRIGGER veto_delete BEFORE DELETE ON media FOR EACH ROW ` +
          `WHEN (OLD.id = '${survivor.id}') EXECUTE FUNCTION veto_delete()`,
      ),
    );

    await expect(rollbackBackfill(db as never, receipt)).rejects.toThrow(/still exist/);

    // Rolled back whole: nothing half-undone, and the operator can fix the
    // trigger and re-run the same receipt.
    expect(await photoCount()).toBe(RECORD.length);
    expect(await mediaPhotoCount()).toBe(PATHS.size);
    const [still] = await db
      .select({ id: schema.media.id })
      .from(schema.media)
      .where(eq(schema.media.id, survivor.id));
    expect(still.id).toBe(survivor.id);
  });
});

/**
 * The window between `COMMIT` and the undo being reachable.
 *
 * Found by `reviewer` on [VIS-17]: the apply used to write the receipt file
 * first and print the rollback SQL after it, so a failed write left rows
 * committed with no undo on stdout and no file — and a fresh `plan` cannot
 * regenerate one, because after a successful apply there is nothing to insert.
 */
describe('emitReceipt', () => {
  const receipt = {
    appliedAt: '2026-10-05T00:00:00.000Z',
    databaseHost: 'pglite',
    databaseName: 'memory',
    insertedMedia: [{ id: 'm1', path: 'events/vol07-1.jpg' }],
    insertedPhotos: [],
    dimensionsUpdated: [],
    rollbackSql: 'BEGIN;\n-- the undo\nCOMMIT;',
  };

  const capture = async (io: { mkdir: never; writeFile: never } | undefined) => {
    const out: string[] = [];
    const err: string[] = [];
    const [log, error] = [console.log, console.error];
    console.log = (...args: unknown[]) => void out.push(args.join(' '));
    console.error = (...args: unknown[]) => void err.push(args.join(' '));
    try {
      const code = await emitReceipt(receipt as never, io as never);
      return { code, out: out.join('\n'), err: err.join('\n') };
    } finally {
      [console.log, console.error] = [log, error];
    }
  };

  it('prints the rollback SQL before it writes the receipt', async () => {
    const order: string[] = [];
    const result = await capture({
      mkdir: (async () => void order.push('mkdir')) as never,
      writeFile: (async () => void order.push('writeFile')) as never,
    } as never);

    expect(result.code).toBe(0);
    expect(result.out).toContain('-- the undo');
    expect(result.out.indexOf('-- the undo')).toBeLessThan(result.out.indexOf('Receipt: imports/'));
    expect(order).toEqual(['mkdir', 'writeFile']);
  });

  it('still reaches the undo when the receipt cannot be written, and exits non-zero', async () => {
    const result = await capture({
      mkdir: (async () => {}) as never,
      writeFile: (async () => {
        throw new Error('EROFS: read-only file system');
      }) as never,
    } as never);

    // The rows are committed by this point. Both undo paths must survive it.
    expect(result.out).toContain('-- the undo');
    expect(result.err).toContain('EROFS: read-only file system');
    expect(result.err).toContain('"rollbackSql"');
    expect(result.code).toBe(3);
  });
});

/**
 * The EXIF branch, which none of the record's files exercises. Written by `reviewer`
 * on [VIS-9] — it was three lines no suite had ever run.
 *
 * `metadata()` reports the stored pixels. Orientations 5–8 rotate the image a
 * quarter turn on display, and a browser applies that rotation itself
 * (`image-orientation: from-image` is the CSS default), so the dimensions the
 * database records have to be the displayed ones.
 */
describe('measure', () => {
  const plate = async (dir: string, name: string, orientation?: number) => {
    let image = sharp({ create: { width: 4, height: 2, channels: 3, background: '#000' } }).jpeg();
    if (orientation !== undefined) image = image.withMetadata({ orientation });
    await writeFile(join(dir, name), await image.toBuffer());
  };

  it('swaps width and height for the quarter-turn orientations and only those', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'backfill-measure-'));
    await plate(dir, 'none.jpg');
    for (const o of [1, 2, 3, 4, 5, 6, 7, 8]) await plate(dir, `o${o}.jpg`, o);

    const measured = await measure(
      ['none.jpg', ...[1, 2, 3, 4, 5, 6, 7, 8].map((o) => `o${o}.jpg`)],
      dir,
    );

    // Stored 4x2. Upright and the 180° flips keep it; 5–8 are the quarter turns.
    for (const name of ['none.jpg', 'o1.jpg', 'o2.jpg', 'o3.jpg', 'o4.jpg']) {
      expect(measured.get(name), name).toEqual({ width: 4, height: 2 });
    }
    for (const name of ['o5.jpg', 'o6.jpg', 'o7.jpg', 'o8.jpg']) {
      expect(measured.get(name), name).toEqual({ width: 2, height: 4 });
    }
  });

  it('throws rather than writing a media row for a file nobody can open', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'backfill-measure-'));
    await expect(measure(['missing.jpg'], dir)).rejects.toThrow();
  });
});
