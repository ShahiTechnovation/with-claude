/**
 * FROM A FILE ON AN EDITOR'S COMPUTER TO A PHOTO WAITING TO BE PUBLISHED.
 *
 *   1. `startUpload`    makes a row for the photo and a link that takes that one file
 *   2. the browser       sends the file straight to the store
 *   3. `confirmUpload`  reads the stored file, checks it and puts the photo on the event
 *
 * Until step 3 the photo is on no event, so nothing shows it. An upload that stops halfway is
 * deleted a week later (`src/server/photos/purge.ts`).
 *
 * The file is checked here, not only in the browser: a photo that still says where it was taken
 * must not get in, whatever sent it.
 *
 * Relative imports only, for the same reason as `photos.ts`.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { pooledDb } from '../../../db/pool';
import * as schema from '../../../db/schema';
import { MAX_EDGE } from '../../../src/lib/resave-image';
import { checkImage } from '../../../src/server/media/check-image';
import { PHOTO_ACTIONS } from '../../../src/server/photos/managed';
import type { EventPhotos, UploadTicket } from '../../../src/server/photos/types';
import { photoStore, type PhotoStore } from '../../../src/server/storage';
import {
  audit,
  MAX_UPLOAD_BYTES,
  PhotoError,
  save,
  UPLOAD_TYPES,
  type Db,
  type Editor,
} from './photos';

/** How long an upload link works. */
const LINK_MS = 5 * 60_000;

const REJECTED = {
  size: 'This file is over 4 MB. Add the photo again.',
  type: 'This file is not a JPEG, PNG or WebP picture. Add the photo again.',
  metadata:
    'This file still says where or how the photo was taken. Reload the page and add it again.',
  other: 'A different file arrived than the one announced. Add the photo again.',
};

/** Which photo a stored file belongs to can be read from its key, and so can its event. */
const folderOf = (eventId: string) => `events/${eventId}/`;

function openStore(): PhotoStore {
  const store = photoStore();
  if (!store) {
    throw new PhotoError(503, 'uploads_not_set_up', 'Adding photos is not switched on yet.');
  }
  return store;
}

const isWhole = (value: number, max: number) =>
  Number.isInteger(value) && value > 0 && value <= max;

export async function startUpload(
  eventId: string,
  file: { type: string; size: number; width: number; height: number },
  db: Db = pooledDb(),
): Promise<UploadTicket> {
  const store = openStore();
  const extension = Object.entries(UPLOAD_TYPES).find(([type]) => type === file.type)?.[1];
  if (
    !extension ||
    !isWhole(file.size, MAX_UPLOAD_BYTES) ||
    !isWhole(file.width, MAX_EDGE) ||
    !isWhole(file.height, MAX_EDGE)
  ) {
    throw new PhotoError(
      422,
      'upload_invalid',
      `Photos must be JPEG, PNG or WebP, up to 4 MB and ${MAX_EDGE} pixels on the longest side.`,
    );
  }
  const [event] = await db
    .select({ id: schema.events.id })
    .from(schema.events)
    .where(eq(schema.events.id, eventId));
  if (!event) throw new PhotoError(404, 'event_not_found', 'There is no such event.');

  const photoId = randomUUID();
  const key = `${folderOf(eventId)}${photoId}.${extension}`;
  const upload = await store.uploadLink(
    { key, type: file.type, size: file.size },
    new Date(Date.now() + LINK_MS),
  );
  await db.insert(schema.media).values({
    id: photoId,
    storage: store.name,
    storageKey: key,
    mimeType: file.type,
    sizeBytes: file.size,
    width: file.width,
    height: file.height,
    alt: '',
    kind: 'photo',
    status: 'staged',
  });
  return { photoId, upload };
}

/** Safe to call twice: the second call finds the photo on the event and changes nothing. */
export async function confirmUpload(
  eventId: string,
  photoId: string,
  editor: Editor,
  db: Db = pooledDb(),
): Promise<EventPhotos> {
  const store = openStore();
  const [upload] = await db
    .select({
      key: schema.media.storageKey,
      type: schema.media.mimeType,
      size: schema.media.sizeBytes,
      onEvent: schema.eventPhotos.eventId,
    })
    .from(schema.media)
    .leftJoin(schema.eventPhotos, eq(schema.eventPhotos.mediaId, schema.media.id))
    .where(eq(schema.media.id, photoId));
  if (!upload?.key?.startsWith(folderOf(eventId))) {
    throw new PhotoError(404, 'photo_not_found', 'There is no such upload for this event.');
  }

  if (!upload.onEvent) {
    const bytes = await store.read(upload.key);
    if (!bytes) {
      throw new PhotoError(409, 'not_uploaded', 'The file has not arrived. Send it again.');
    }
    const check = checkImage(bytes, MAX_UPLOAD_BYTES);
    const announced = check.ok && check.type === upload.type && bytes.length === upload.size;
    if (!announced) {
      // The row stays until the purge. The link may work for another minute, and a file without a
      // row would never be deleted.
      await store.delete([upload.key]);
      throw new PhotoError(422, 'file_rejected', REJECTED[check.ok ? 'other' : check.reason]);
    }
  }

  return save(eventId, db, async ({ tx, event, rows }) => {
    if (rows.some(({ id }) => id === photoId)) return null;
    // After every photo of the event, the removed ones included: they keep their places.
    const position = Math.max(-1, ...rows.map((row) => row.position)) + 1;
    await tx.insert(schema.eventPhotos).values({ eventId, mediaId: photoId, position });
    await audit(tx, editor, [
      {
        action: PHOTO_ACTIONS.uploaded,
        entityType: 'media',
        entityId: photoId,
        toStatus: 'staged',
        note: event.title,
      },
    ]);
    return null;
  });
}
