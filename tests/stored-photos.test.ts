/**
 * THE FILES OF UPLOADED PHOTOS, AFTER THE UPLOAD: into a build, and out of the store.
 *
 * The site publishes every file under `src/assets`, whether a page shows it or not. So what the
 * prebuild leaves in `src/assets/stored/` is what the public can open, and these tests read the
 * folder and not only the answer.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { importRecords } from '../db/import';
import * as schema from '../db/schema';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import { buildBackfillPlan, isApplicable } from '../scripts/backfill/event-photos';
import { loadRecordSet } from '../src/data/source-db';
import { purgeStoredPhotos } from '../src/server/photos/purge';
import { fetchStoredPhotos } from '../src/server/photos/stored-files';
import { memoryStore, type MemoryStore } from './support/memory-store';
import { picture } from './support/tagged-images';
import { recordsWithSyncedEvents } from './support/synced-events';

const DAY = 24 * 60 * 60_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

let stored: MemoryStore;
beforeEach(() => {
  stored = memoryStore();
});

describe('the photos a build downloads', () => {
  let assets: string;
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    assets = mkdtempSync(join(tmpdir(), 'stored-photos-'));
    log = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    log.mockRestore();
    rmSync(assets, { recursive: true, force: true });
  });

  const listing = (...keys: string[]) =>
    ({
      events: [
        { photos: [{ src: 'events/vol02-1.jpg', alt: 'Committed' }] },
        { photos: keys.map((key) => ({ src: `stored/${key}`, alt: 'Uploaded' })) },
        {},
      ],
    }) as unknown as Parameters<typeof fetchStoredPhotos>[0];
  const inFolder = () =>
    readdirSync(assets, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort();

  it('holds the uploaded photos of the record and nothing else', async () => {
    const [a, b] = [await picture('jpeg'), await picture('png')];
    stored.files.set('events/e/a.jpg', a);
    stored.files.set('events/e/b.png', b);

    expect(
      await fetchStoredPhotos(listing('events/e/a.jpg', 'events/e/b.png'), stored.store, assets),
    ).toEqual({ ready: 2, missing: [] });
    expect(inFolder()).toEqual(['a.jpg', 'b.png']);
    expect(readFileSync(join(assets, 'stored/events/e/a.jpg')).equals(a)).toBe(true);

    // `b` has been removed since. A file never changes under its key, so `a` is not read again.
    stored.state.reads = 0;
    expect(await fetchStoredPhotos(listing('events/e/a.jpg'), stored.store, assets)).toEqual({
      ready: 1,
      missing: [],
    });
    expect(inFolder()).toEqual(['a.jpg']);
    expect(stored.state.reads).toBe(0);

    await fetchStoredPhotos({ events: [] }, null, assets);
    expect(inFolder()).toEqual([]);
  });

  it('leaves out what it cannot use, says so, and carries on', async () => {
    const whole = await picture('jpeg', { width: 400, height: 300, noisy: true });
    stored.files.set('events/e/good.jpg', whole);
    stored.files.set('events/e/cut-short.jpg', whole.subarray(0, whole.length / 2));
    stored.files.set('events/e/tagged.jpg', await picture('jpeg', { exif: true }));

    const photos = listing(
      'events/e/cut-short.jpg',
      'events/e/good.jpg',
      'events/e/lost.jpg',
      'events/e/tagged.jpg',
    );
    const { ready, missing } = await fetchStoredPhotos(photos, stored.store, assets);
    expect(ready).toBe(1);
    expect(missing.sort()).toEqual([
      'stored/events/e/cut-short.jpg',
      'stored/events/e/lost.jpg',
      'stored/events/e/tagged.jpg',
    ]);
    expect(inFolder()).toEqual(['good.jpg']);
    expect(log).toHaveBeenCalledTimes(3);
  });

  it('asks once more for a photo before leaving it out', async () => {
    stored.files.set('events/e/a.jpg', await picture('jpeg'));
    const read = vi.fn(stored.store.read).mockRejectedValueOnce(new Error('fetch failed'));
    const found = await fetchStoredPhotos(
      listing('events/e/a.jpg'),
      { ...stored.store, read },
      assets,
    );
    expect(found).toEqual({ ready: 1, missing: [] });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('stops waiting for a store that hangs', async () => {
    const keys = Array.from({ length: 30 }, (_, i) => `events/e/${i}.jpg`);
    const clock = vi.spyOn(Date, 'now');
    const read = vi.fn(async () => {
      clock.mockReturnValue(performance.timeOrigin + performance.now() + 5 * 60_000);
      throw new Error('timed out');
    });
    const { ready, missing } = await fetchStoredPhotos(
      listing(...keys),
      { ...stored.store, read },
      assets,
    );
    clock.mockRestore();
    expect({ ready, missing: missing.length }).toEqual({ ready: 0, missing: 30 });
    expect(read.mock.calls.length).toBeLessThanOrEqual(16);
  });

  it('builds without the photos when the store is down or was never set up', async () => {
    stored.state.down = true;
    for (const store of [stored.store, null]) {
      expect(await fetchStoredPhotos(listing('events/e/a.jpg'), store, assets)).toEqual({
        ready: 0,
        missing: ['stored/events/e/a.jpg'],
      });
    }
    expect(inFolder()).toEqual([]);
  });
});

describe('on a database', () => {
  let db: TestDatabase;
  let eventId: string;
  beforeAll(async () => {
    db = await createTestDatabase();
    await importRecords(db as never, recordsWithSyncedEvents);
    [{ id: eventId }] = await db
      .select({ id: schema.events.id })
      .from(schema.events)
      .where(eq(schema.events.slug, 'claude-meetup'));
  }, 120_000);
  afterAll(async () => db?.$close());

  /** An uploaded photo with its file, published last unless told otherwise. */
  async function uploaded(
    name: string,
    overrides: Partial<typeof schema.media.$inferInsert> = {},
    position: number | null = null,
  ): Promise<string> {
    const storageKey = `events/${eventId}/${name}.jpg`;
    stored.files.set(storageKey, await picture('jpeg'));
    const [{ id }] = await db
      .insert(schema.media)
      .values({
        storage: 'r2',
        storageKey,
        alt: name,
        kind: 'photo',
        consent: true,
        consentBasis: 'registration_terms',
        ...overrides,
      })
      .returning({ id: schema.media.id });
    if (position !== null) {
      await db.insert(schema.eventPhotos).values({ eventId, mediaId: id, position });
    }
    return id;
  }
  afterEach(async () => {
    const mine = (await db.select().from(schema.media)).filter((row) => row.path === null);
    for (const { id } of mine) {
      await db.delete(schema.eventPhotos).where(eq(schema.eventPhotos.mediaId, id));
      await db.delete(schema.media).where(eq(schema.media.id, id));
    }
  });

  it('gives the build a stored photo under stored/, after the committed ones', async () => {
    await uploaded('new', {}, 50);
    await uploaded('waiting', { status: 'staged', consent: false, consentBasis: null }, 51);
    const { events } = await loadRecordSet(db as never);
    const photos = events.find((event) => event.id === eventId)!.photos!;
    expect(photos.at(-1)).toEqual({ src: `stored/events/${eventId}/new.jpg`, alt: 'new' });
    expect(photos.at(-2)!.src).toMatch(/^events\//);
  });

  it('does not stop the script that adds committed photos', async () => {
    await uploaded('new', {}, 50);
    expect(isApplicable(await buildBackfillPlan(db as never))).toBe(true);
  });

  it('deletes the files nobody may see again, and keeps every other one', async () => {
    const removed = (days: number) => ({
      status: 'deleted' as const,
      deletedAt: ago(days),
      deletionReason: 'Asked to',
    });
    const staged = { status: 'staged' as const, consent: false, consentBasis: null };
    const gone = await uploaded('removed-32-days-ago', removed(32), 60);
    const unfinished = await uploaded('unfinished-8-days', { ...staged, createdAt: ago(8) });
    await uploaded('removed-30-days-ago', removed(30), 61);
    await uploaded('held-by-a-moderator', { status: 'deleted', updatedAt: ago(90) }, 62);
    await uploaded('unfinished-6-days', { ...staged, createdAt: ago(6) });
    await uploaded('staged-long-ago', { ...staged, createdAt: ago(90) }, 63);
    await uploaded('published', { createdAt: ago(90) }, 64);

    expect(await purgeStoredPhotos(db as never, stored.store)).toBe(2);
    expect([...stored.files.keys()].map((key) => key.split('/').at(-1)).sort()).toEqual([
      'held-by-a-moderator.jpg',
      'published.jpg',
      'removed-30-days-ago.jpg',
      'staged-long-ago.jpg',
      'unfinished-6-days.jpg',
    ]);
    const rows = new Map((await db.select().from(schema.media)).map((row) => [row.id, row]));
    expect(rows.get(gone)).toMatchObject({
      status: 'deleted',
      deletionReason: 'Asked to',
      storage: null,
      storageKey: null,
    });
    expect(rows.has(unfinished)).toBe(false);
    expect(await purgeStoredPhotos(db as never, stored.store)).toBe(0);
  });

  it('forgets nothing when the store is down, so the next night tries again', async () => {
    const old = { status: 'deleted' as const, deletedAt: ago(40) };
    const id = await uploaded('removed', old, 60);
    stored.state.down = true;
    await expect(purgeStoredPhotos(db as never, stored.store)).rejects.toThrow();
    const [row] = await db.select().from(schema.media).where(eq(schema.media.id, id));
    expect(row.storageKey).toContain('removed.jpg');
    stored.state.down = false;
    expect(await purgeStoredPhotos(db as never, stored.store)).toBe(1);
    expect(stored.files.size).toBe(0);
  });

  it('has nothing to do without a store', async () => {
    expect(await purgeStoredPhotos(db as never, null)).toBe(0);
  });
});
