/**
 * WHAT THE ADMIN'S EVENT PHOTO ROUTES ANSWER.
 *
 * Every route answers with `EventPhotos`: the event's photos as they are after the request. A
 * page that renders on the server gets the same document from `admin/src/server/photos.ts`.
 *
 * Types only, so a browser script can import this file. Every time is ISO 8601 in UTC.
 */
import type { WebsiteUpdate } from '../../lib/website-update';
import type { UploadLink } from '../storage';

export interface EventPhotos {
  event: EventRef;
  /** In site order. The first one leads the event page. Removed photos are not in it. */
  photos: Photo[];
  /** Removed in the last 30 days, newest first. */
  removed: RemovedPhoto[];
  /** A saved change to a published or removed photo that no rebuild has picked up yet. */
  unpublishedChanges: boolean;
  uploads: {
    /** False until the storage settings exist. */
    ready: boolean;
    types: string[];
    maxBytes: number;
  };
  /** When the preview links of stored photos stop working, or null when none expires. */
  previewsExpireAt: string | null;
  /** On a write only. Null when the write changed nothing the site shows. */
  website?: Website | null;
}

export interface EventRef {
  id: string;
  slug: string;
  title: string;
  /** `2026-12-12` */
  date: string;
  city: string;
  /** The event's address on the site, or null when the site does not show this event. */
  page: string | null;
}

/** One line of the admin's Events list. */
export interface PhotoEvent extends EventRef {
  counts: { published: number; staged: number; removed: number };
}

/**
 *   staged    not published yet: nobody outside the admin has seen it
 *   waiting   published or changed, and the live site does not show that yet
 *   live      a rebuild has carried it
 *
 * The last two are an estimate. The admin knows when a rebuild was asked for, not whether it
 * finished.
 */
export type PhotoState = 'staged' | 'waiting' | 'live';

export interface Photo {
  id: string;
  /** Empty on a new upload. */
  alt: string;
  /** Null on a few old repository photos. */
  width: number | null;
  height: number | null;
  /** Works as an `<img src>`. Null when the file is missing. */
  previewUrl: string | null;
  state: PhotoState;
  /** Null until the photo is published. */
  consent: {
    basis: string;
    /** The editor's email. Null on photos published before the consent box existed. */
    confirmedBy: string | null;
    confirmedAt: string | null;
  } | null;
  changedAt: string;
}

export interface RemovedPhoto {
  id: string;
  alt: string;
  width: number | null;
  height: number | null;
  previewUrl: string | null;
  removedAt: string | null;
  /** The email of whoever removed it. */
  removedBy: string | null;
  reason: string | null;
  /** Restore works until then. Null when a moderator took it down from a report. */
  restoreUntil: string | null;
  /**
   * The site still shows this photo, and has not been asked to rebuild since it was removed.
   * Removing it again asks. False once a rebuild was asked for, while that one is still building.
   */
  stillPublic: boolean;
}

export interface Website {
  /** When the change reaches the site: `websiteUpdate()` in `src/server/rebuild.ts`. */
  update: WebsiteUpdate;
  /** Whether this request started a rebuild. */
  started: boolean;
}

/** What `POST …/uploads` answers. The photo joins the event once the upload is confirmed. */
export interface UploadTicket {
  photoId: string;
  upload: UploadLink;
}

/** Every other answer. Decide on `code`; `error` is a sentence for the editor. */
export interface PhotoFailure {
  error: string;
  code: PhotoFailureCode;
  /** With `alt_text_required`: the photos that have none. */
  photoIds?: string[];
}

export type PhotoFailureCode =
  | 'invalid_request'
  | 'not_signed_in'
  | 'cross_origin'
  | 'event_not_found'
  | 'photo_not_found'
  | 'photos_changed'
  | 'alt_text_invalid'
  | 'alt_text_required'
  | 'consent_required'
  | 'nothing_to_publish'
  | 'restore_expired'
  | 'removed_by_moderation'
  | 'uploads_not_set_up'
  | 'upload_invalid'
  | 'not_uploaded'
  | 'file_rejected'
  | 'save_failed';
