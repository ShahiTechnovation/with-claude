/**
 * WHAT AN EDITOR DOES TO AN EVENT'S PHOTOS SURVIVES THE SCRIPTS.
 *
 * Two scripts write event photos from the record in `src/data`. `db:import` used to put every
 * event's photos back as the record lists them, and `backfill:photos` calls any other order
 * drift and tells its operator to roll it back. Both now leave alone what the admin manages.
 */
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reorderPhotos, removePhoto, setAltText } from '../admin/src/server/photos';
import { importRecords } from '../db/import';
import * as schema from '../db/schema';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import { nothingToDo, planOutcome } from '../scripts/backfill/cli';
import { applyBackfill, buildBackfillPlan, renderPlan } from '../scripts/backfill/event-photos';
import { recordsWithSyncedEvents } from './support/synced-events';

const MANAGED = 'claude-meetup';
const UNTOUCHED = 'claude-for-businesses';

let db: TestDatabase;
let editor: { id: string; email: string };

beforeEach(async () => {
  db = await createTestDatabase();
  await importRecords(db as never, recordsWithSyncedEvents);
  [editor] = await db
    .insert(schema.users)
    .values({ email: 'editor@example.com', role: 'editor' })
    .returning({ id: schema.users.id, email: schema.users.email });
}, 180_000);

afterEach(async () => {
  await db?.$close();
});

const photosOf = (slug: string) =>
  db
    .select({
      eventId: schema.events.id,
      id: schema.media.id,
      position: schema.eventPhotos.position,
      path: schema.media.path,
      alt: schema.media.alt,
      status: schema.media.status,
      consent: schema.media.consent,
      updatedAt: schema.media.updatedAt,
    })
    .from(schema.eventPhotos)
    .innerJoin(schema.media, eq(schema.media.id, schema.eventPhotos.mediaId))
    .innerJoin(schema.events, eq(schema.events.id, schema.eventPhotos.eventId))
    .where(eq(schema.events.slug, slug))
    .orderBy(asc(schema.eventPhotos.position));

/** New alt text, the reverse order and one removal, the way the admin makes them. */
async function editInAdmin(): Promise<void> {
  const photos = await photosOf(MANAGED);
  const [{ eventId }] = photos;
  const ids = photos.map((photo) => photo.id);
  await setAltText(eventId, ids[0], 'Written in the admin', editor, db as never);
  await reorderPhotos(eventId, [...ids].reverse(), editor, db as never);
  await removePhoto(eventId, ids[1], '', editor, db as never);
}

/** As if the record had just gained this photo: the database has never heard of it. */
async function forget(photo: { id: string; path: string | null }): Promise<string> {
  await db.delete(schema.eventPhotos).where(eq(schema.eventPhotos.mediaId, photo.id));
  await db.delete(schema.media).where(eq(schema.media.id, photo.id));
  return photo.path!;
}

describe('db:import', () => {
  it('leaves the photos of an event that has some exactly as they are', async () => {
    await editInAdmin();
    const [before, others] = [await photosOf(MANAGED), await photosOf(UNTOUCHED)];
    expect(before.map((photo) => photo.alt)).toContain('Written in the admin');
    expect(before.filter((photo) => photo.status === 'deleted')).toHaveLength(1);

    await importRecords(db as never, recordsWithSyncedEvents);

    expect(await photosOf(MANAGED)).toEqual(before);
    expect(await photosOf(UNTOUCHED)).toEqual(others);
  });

  it('gives an event with none its photos, in the order of the record and with consent', async () => {
    const before = await photosOf(UNTOUCHED);
    for (const photo of before) await forget(photo);
    expect(await photosOf(UNTOUCHED)).toEqual([]);

    await importRecords(db as never, recordsWithSyncedEvents);

    const after = await photosOf(UNTOUCHED);
    expect(after.map(({ path, alt }) => [path, alt])).toEqual(
      before.map(({ path, alt }) => [path, alt]),
    );
    expect(after.every((photo) => photo.consent)).toBe(true);
  });
});

describe('backfill:photos', () => {
  it('calls an order set in the admin no drift, and has nothing to do', async () => {
    await editInAdmin();
    const plan = await buildBackfillPlan(db as never);
    expect(plan.positionDrift).toEqual([]);
    expect(plan.leftToAdmin).toEqual([]);
    expect(planOutcome(plan)).toMatchObject({ code: 0 });
  });

  it('adds nothing to an event managed in the admin, and says so', async () => {
    await editInAdmin();
    const path = await forget((await photosOf(MANAGED)).at(-1)!);

    const plan = await buildBackfillPlan(db as never);

    expect(plan.leftToAdmin).toEqual([{ eventSlug: MANAGED, path }]);
    expect(plan.mediaInserts).toEqual([]);
    expect(plan.photoInserts).toEqual([]);
    expect(nothingToDo(plan)).toMatchObject({ code: 2 });
    const printed = renderPlan(plan);
    expect(printed).toContain('MANAGED IN THE ADMIN — 1 photograph(s) skipped:');
    expect(printed).toContain(`  ${MANAGED}  ${path}`);
    expect(printed).not.toContain('NOTHING TO DO');
  });

  it('still adds to the events nobody has touched', async () => {
    await editInAdmin();
    await forget((await photosOf(MANAGED)).at(-1)!);
    const path = await forget((await photosOf(UNTOUCHED)).at(-1)!);

    const plan = await buildBackfillPlan(db as never);
    expect(plan.photoInserts.map((row) => row.path)).toEqual([path]);

    await applyBackfill(db as never, plan, { databaseHost: 'pglite', databaseName: 'memory' });
    expect((await photosOf(UNTOUCHED)).at(-1)?.path).toBe(path);
  });
});
