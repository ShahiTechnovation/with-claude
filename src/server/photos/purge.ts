/**
 * DELETING THE FILES NOBODY MAY SEE AGAIN.
 *
 * Runs once a night, after the backup (`/api/cron/db-backup`), on two kinds of uploaded photo:
 *
 *   · one removed more than 30 days ago, which Restore no longer brings back. Its file goes. Its
 *     row stays, so there is still a record of what was removed, by whom and why.
 *   · one whose upload was never finished, after a week. Its file and its row go.
 *
 * The file goes first. If the run stops in between, the row still names the key and the next
 * night deletes it again, which is no error.
 */
import { and, eq, inArray, isNotNull, isNull, lt, or } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../../../db/schema';
import { photoStore, type PhotoStore } from '../storage';

const DAY_MS = 24 * 60 * 60_000;
/** A day more than Restore works for, so the two can never meet. */
const REMOVED_FOR_DAYS = 31;
const UNFINISHED_FOR_DAYS = 7;
/** What is over this waits for the next night. */
const AT_MOST = 200;

/** How many files were deleted. */
export async function purgeStoredPhotos(
  db: PgDatabase<PgQueryResultHKT, typeof schema>,
  store: PhotoStore | null = photoStore(),
  now = new Date(),
): Promise<number> {
  if (!store) return 0;
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const due = await db
    .select({
      id: schema.media.id,
      key: schema.media.storageKey,
      onEvent: schema.eventPhotos.eventId,
    })
    .from(schema.media)
    .leftJoin(schema.eventPhotos, eq(schema.eventPhotos.mediaId, schema.media.id))
    .where(
      and(
        eq(schema.media.storage, store.name),
        isNotNull(schema.media.storageKey),
        or(
          and(
            eq(schema.media.status, 'deleted'),
            lt(schema.media.deletedAt, before(REMOVED_FOR_DAYS)),
          ),
          and(
            eq(schema.media.status, 'staged'),
            isNull(schema.eventPhotos.eventId),
            lt(schema.media.createdAt, before(UNFINISHED_FOR_DAYS)),
          ),
        ),
      ),
    )
    .limit(AT_MOST);
  if (!due.length) return 0;

  await store.delete(due.map(({ key }) => key!));
  const removed = due.filter(({ onEvent }) => onEvent).map(({ id }) => id);
  const unfinished = due.filter(({ onEvent }) => !onEvent).map(({ id }) => id);
  if (removed.length) {
    await db
      .update(schema.media)
      .set({ storage: null, storageKey: null })
      .where(inArray(schema.media.id, removed));
  }
  if (unfinished.length) {
    await db.delete(schema.media).where(inArray(schema.media.id, unfinished));
  }
  return due.length;
}
