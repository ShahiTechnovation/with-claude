/**
 * FROM A STORED FILE TO A MEDIA ROW. The only way there.
 *
 * Two callers report a finished upload, in either order: Blob's own callback
 * (`/api/media/upload`) and the browser (`/api/media/confirm`). Whichever comes
 * first has the stored file read and checked here before a row exists; the other
 * finds the row. So a file is checked even when the browser never confirms it, and
 * an upload normally costs one read.
 *
 * A refused file is deleted and leaves no row.
 */
import { del, get } from '@vercel/blob';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../../../db/schema';
import { checkImage } from './check-image';
import {
  avatarPathPrefix,
  coverPathPrefix,
  findRecordedUpload,
  isBlobUrlUnder,
  MAX_COVER_BYTES,
  recordAvatarUpload,
  recordCoverUpload,
  type RecordResult,
} from './covers';

type AnyDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

export type AcceptResult =
  | RecordResult
  /** Blob could not be read, or a refused file could not be deleted. Nothing was recorded. */
  | { ok: false; status: 503; error: string };

/** For the read and the delete together. Left alone, the SDK retries a delete for minutes. */
const BLOB_WAIT_MS = 15_000;

const REFUSED = {
  size: 'That image is larger than 5 MB.',
  type: 'That file is not a JPEG, PNG or WebP image.',
  metadata:
    'That image still carries details such as where it was taken. Reload the page and upload it again.',
};

/** `projectId` is the project a cover is for, or `null` for the member's own portrait. */
export async function acceptUpload(
  db: AnyDatabase,
  upload: { memberId: string; projectId: string | null; alt: string; url: string },
): Promise<AcceptResult> {
  const { memberId, projectId, alt, url } = upload;
  const prefix = projectId ? coverPathPrefix(projectId) : avatarPathPrefix(memberId);
  if (!isBlobUrlUnder(url, prefix)) {
    const error = 'That upload is not one this account was allowed to make.';
    return { ok: false, status: 422, error };
  }
  const recorded = await findRecordedUpload(db, upload);
  if (recorded) return recorded;

  const checked = await checkStoredFile(url);
  if (!checked.ok) return checked;
  const facts = {
    url,
    pathname: decodeURIComponent(new URL(url).pathname.slice(1)),
    contentType: checked.type,
    size: checked.size,
  };
  return projectId
    ? recordCoverUpload(db, { memberId, projectId, alt, facts })
    : recordAvatarUpload(db, { memberId, alt, facts });
}

type StoredFile =
  { ok: true; type: string; size: number } | { ok: false; status: 404 | 422 | 503; error: string };

async function checkStoredFile(url: string): Promise<StoredFile> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), BLOB_WAIT_MS);
  // The store the upload token was for (`/api/media/upload` signs it with this one).
  const store = { token: process.env.BLOB_READ_WRITE_TOKEN, abortSignal: stop.signal };
  try {
    // By path, so the SDK builds the address from our own token. The address the browser gave
    // could be somebody else's store, where the file can be swapped after the check.
    const stored = await get(new URL(url).pathname.slice(1), { access: 'public', ...store });
    if (!stored?.stream || new URL(stored.blob.url).href !== new URL(url).href) {
      await stored?.stream?.cancel();
      const error = 'That upload could not be found. Reload the page and upload it again.';
      return { ok: false, status: 404, error };
    }
    const bytes = new Uint8Array(await new Response(stored.stream).arrayBuffer());
    const check = checkImage(bytes, MAX_COVER_BYTES);
    if (check.ok) return { ok: true, type: check.type, size: bytes.length };
    await del(url, store);
    return { ok: false, status: 422, error: REFUSED[check.reason] };
  } catch (error) {
    console.error('[media.check] failed', error instanceof Error ? error.message : '');
    return { ok: false, status: 503, error: 'Image uploads are temporarily unavailable.' };
  } finally {
    clearTimeout(timer);
  }
}
