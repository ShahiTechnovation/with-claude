/**
 * WHICH EVENTS' PHOTOS THE ADMIN LOOKS AFTER.
 *
 * Once somebody has changed an event's photos in the admin, the database is the only record of
 * them: `src/data` still lists them as they were committed. `backfill:photos` asks this before
 * it plans anything for an event, so it cannot undo what an editor did.
 *
 * The answer comes from the audit log, which every photo write adds to in its own transaction
 * and which the database lets nobody edit.
 *
 * Relative imports only: scripts load this file through `tsx`.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../../../db/schema';

/** What the admin's photo screen writes to `audit_log.action` for one photo (`media`). */
export const PHOTO_ACTIONS = {
  uploaded: 'photo.uploaded',
  described: 'photo.described',
  published: 'photo.published',
  removed: 'photo.removed',
  restored: 'photo.restored',
} as const;

/** And for an event's order (`event`). */
export const PHOTOS_REORDERED = 'event.photos_reordered';

/** The ids of the events whose photos somebody has changed in the admin. */
export async function eventsManagedInAdmin(
  db: PgDatabase<PgQueryResultHKT, typeof schema>,
): Promise<Set<string>> {
  const byPhoto = await db
    .selectDistinct({ id: schema.eventPhotos.eventId })
    .from(schema.eventPhotos)
    .innerJoin(schema.auditLog, eq(schema.auditLog.entityId, schema.eventPhotos.mediaId))
    .where(
      and(
        eq(schema.auditLog.entityType, 'media'),
        inArray(schema.auditLog.action, Object.values(PHOTO_ACTIONS)),
      ),
    );
  const byOrder = await db
    .selectDistinct({ id: schema.auditLog.entityId })
    .from(schema.auditLog)
    .where(
      and(eq(schema.auditLog.entityType, 'event'), eq(schema.auditLog.action, PHOTOS_REORDERED)),
    );
  return new Set([...byPhoto, ...byOrder].flatMap(({ id }) => (id ? [id] : [])));
}
