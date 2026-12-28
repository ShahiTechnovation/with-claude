/**
 * THE PHOTOS OF AN EVENT, AS AN EDITOR MANAGES THEM.
 *
 * Everything the photo routes do, and the two reads an admin page renders from: `photoEvents()`
 * and `eventPhotos()`. The routes are under `admin/src/pages/api/photos/`; the answers are typed
 * in `src/server/photos/types.ts`.
 *
 * ── ONE WRITE ────────────────────────────────────────────────────────────
 *
 * Each write is one transaction (`save`): lock the event, check the request against the photos as
 * they are now, write, add the audit entries, and read the result. A request built from an old
 * page is refused with `photos_changed` and nothing is saved. Two editors on one event take turns.
 *
 * ── THE WEBSITE ──────────────────────────────────────────────────────────
 *
 * Alt text and order are saved at once and wait for Publish: only Publish, Remove and Restore ask
 * for a rebuild, so an editing session costs one. It is asked for after the commit, through
 * `triggerDeploy()`, and its answer cannot undo the write.
 *
 * ── REMOVED IS NOT DELETED ───────────────────────────────────────────────
 *
 * A removed photo keeps its row and its place on the event, so Restore can put it back where it
 * was. A photo a moderator took down from a report is listed too, but only moderation restores it.
 *
 * Relative imports only: the root test suite imports this file, and there `@/` is the public
 * site's `src`.
 */
import { and, asc, desc, eq, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { pooledDb } from '../../../db/pool';
import * as schema from '../../../db/schema';
import { hostedByAniketSahu } from '../../../src/data/host-filter';
import type { CommunityEvent } from '../../../src/data/types';
import { PHOTO_ACTIONS, PHOTOS_REORDERED } from '../../../src/server/photos/managed';
import type {
  EventPhotos,
  EventRef,
  Photo,
  PhotoEvent,
  PhotoFailureCode,
  RemovedPhoto,
} from '../../../src/server/photos/types';
import {
  RECENT_CALL_MS,
  REBUILD_STATE_KEY,
  websiteUpdate,
  type RebuildState,
} from '../../../src/server/rebuild';
import { photoStore } from '../../../src/server/storage';
import { UUID } from './moderation';
import { triggerDeploy, type DeployOutcome } from './publishing';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Editor = { id: string; email: string };

const PUBLIC_SITE = process.env.PUBLIC_SITE_URL ?? 'https://www.withclaude.in';

/** What an editor confirms: the people shown accepted the event's registration terms. */
const CONSENT_BASIS = 'registration_terms';
const ALT_MAX = 300;
const REASON_MAX = 500;
/** What the browser step saves, and the extension each is stored under. */
export const UPLOAD_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
/** How long the previews of stored photos keep working. */
const PREVIEW_MS = 5 * 60_000;
const RESTORE_MS = 30 * 24 * 60 * 60_000;
/** From asking for a rebuild to the site showing it. It took about 2 minutes on 1 Dec 2026. */
const BUILD_MS = 3 * 60_000;
/** Long enough for a nightly rebuild to have run, however late in its hour it fires. */
const NIGHTLY_MS = 26 * 60 * 60_000;

/** A refusal the editor can act on. Nothing was saved. */
export class PhotoError extends Error {
  constructor(
    readonly status: number,
    readonly code: PhotoFailureCode,
    message: string,
    readonly photoIds?: string[],
  ) {
    super(message);
    this.name = 'PhotoError';
  }
}

const photosChanged = () =>
  new PhotoError(
    409,
    'photos_changed',
    'These photos have changed since you opened the page. Nothing was saved. Reload and try again.',
  );

// ── Reading ───────────────────────────────────────────────────────────────

/** Where this admin's own build serves the repository's photos from. */
const repositoryPhotos = import.meta.glob<string>(
  '../../../src/assets/events/**/*.{jpg,jpeg,png,webp,avif}',
  { eager: true, query: '?url', import: 'default' },
);

/** An address for each photo, by id, and when the ones of stored photos stop working. */
async function previewsOf(rows: PhotoRow[], now: Date) {
  const store = photoStore();
  const expiresAt = new Date(now.getTime() + PREVIEW_MS);
  const urls = new Map<string, string | null>();
  let expire = false;
  for (const { id, path, storage, storageKey } of rows) {
    if (path) urls.set(id, repositoryPhotos[`../../../src/assets/${path}`] ?? null);
    if (!storageKey || storage !== store?.name) continue;
    try {
      urls.set(id, await store.viewLink(storageKey, expiresAt));
      expire = true;
    } catch (error) {
      // The page still works without the picture, and a write that is already saved must not fail.
      console.error(`[photos] no preview for ${id}`, error);
    }
  }
  return { of: (id: string) => urls.get(id) ?? null, expiresAt: expire ? expiresAt : null };
}

type Media = typeof schema.media.$inferSelect;

const isRemoved = (row: Pick<Media, 'status' | 'deletedAt'>) =>
  row.status === 'deleted' || row.deletedAt !== null;
/** Recorded when a photo is published, and kept when it is removed. */
const hasConsent = (row: Pick<Media, 'consent' | 'consentBasis'>) =>
  row.consent && row.consentBasis !== null;
/** What the site build shows: the same rule as `src/data/source-db.ts`. */
const isPublished = (row: Pick<Media, 'status' | 'deletedAt' | 'consent' | 'consentBasis'>) =>
  row.status === 'published' && !isRemoved(row) && hasConsent(row);

/** A moderator's Restrict sets no `deleted_at`, and nothing changes a removed row after that. */
const removedAt = (row: Pick<Media, 'deletedAt' | 'updatedAt'>) => row.deletedAt ?? row.updatedAt;
const canStillRestore = (row: Pick<Media, 'deletedAt' | 'updatedAt'>, now: Date) =>
  now.getTime() - removedAt(row).getTime() <= RESTORE_MS;

async function photoRows(db: Db, eventId: string, lock = false) {
  const query = db
    .select({
      id: schema.media.id,
      position: schema.eventPhotos.position,
      path: schema.media.path,
      storage: schema.media.storage,
      storageKey: schema.media.storageKey,
      alt: schema.media.alt,
      width: schema.media.width,
      height: schema.media.height,
      status: schema.media.status,
      consent: schema.media.consent,
      consentBasis: schema.media.consentBasis,
      confirmedBy: schema.users.email,
      confirmedAt: schema.media.consentConfirmedAt,
      updatedAt: schema.media.updatedAt,
      deletedAt: schema.media.deletedAt,
      reason: schema.media.deletionReason,
    })
    .from(schema.eventPhotos)
    .innerJoin(schema.media, eq(schema.media.id, schema.eventPhotos.mediaId))
    .leftJoin(schema.users, eq(schema.users.id, schema.media.consentConfirmedBy))
    .where(eq(schema.eventPhotos.eventId, eventId))
    .orderBy(asc(schema.eventPhotos.position));
  const rows = await (lock ? query.for('update', { of: schema.media }) : query);

  // Who took each removed photo down, and from where: the latest entry that did so.
  const removedIds = rows.filter(isRemoved).map((row) => row.id);
  const removals = removedIds.length
    ? await db
        .select({
          photoId: schema.auditLog.entityId,
          action: schema.auditLog.action,
          by: sql<string | null>`coalesce(${schema.auditLog.actorEmail}, ${schema.users.email})`,
        })
        .from(schema.auditLog)
        .leftJoin(schema.users, eq(schema.users.id, schema.auditLog.actorId))
        .where(
          and(
            eq(schema.auditLog.entityType, 'media'),
            inArray(schema.auditLog.entityId, removedIds),
            eq(schema.auditLog.toStatus, 'deleted'),
          ),
        )
        .orderBy(desc(schema.auditLog.createdAt))
    : [];

  return rows.map((row) => {
    const removal = removals.find((entry) => entry.photoId === row.id);
    return {
      ...row,
      removedBy: removal?.by ?? null,
      /** Removed on the photo screen, so Restore there may undo it. */
      removedHere: removal?.action === PHOTO_ACTIONS.removed,
    };
  });
}

type PhotoRow = Awaited<ReturnType<typeof photoRows>>[number];

/** One event, or every event an editor may want to add photos to, newest first. */
async function eventRefs(db: Db, eventId?: string): Promise<EventRef[]> {
  const publishedAmbassador = eq(schema.ambassadors.status, 'published');
  const rows = await db
    .select({
      id: schema.events.id,
      slug: schema.events.slug,
      title: schema.events.title,
      date: schema.events.date,
      status: schema.events.status,
      city: schema.cities.name,
      ambassadorSlug: schema.ambassadors.slug,
    })
    .from(schema.events)
    .innerJoin(schema.cities, eq(schema.cities.id, schema.events.cityId))
    .leftJoin(
      schema.ambassadors,
      and(eq(schema.ambassadors.id, schema.events.ambassadorId), publishedAmbassador),
    )
    .where(
      eventId
        ? eq(schema.events.id, eventId)
        : notInArray(schema.events.status, ['archived', 'rejected']),
    )
    .orderBy(desc(schema.events.date), desc(schema.events.startTime), asc(schema.events.title));
  const credits = await db
    .select({ eventId: schema.eventHosts.eventId, slug: schema.ambassadors.slug })
    .from(schema.eventHosts)
    .innerJoin(schema.ambassadors, eq(schema.ambassadors.id, schema.eventHosts.ambassadorId))
    .where(and(publishedAmbassador, eventId ? eq(schema.eventHosts.eventId, eventId) : undefined));
  const coHosts = await db
    .select({ eventId: schema.eventCoHosts.eventId, slug: schema.builders.slug })
    .from(schema.eventCoHosts)
    .innerJoin(schema.builders, eq(schema.builders.id, schema.eventCoHosts.builderId))
    .where(
      and(
        ne(schema.builders.status, 'archived'),
        inArray(schema.builders.moderationState, ['clean', 'reported']),
        isNull(schema.builders.deletedAt),
        eventId ? eq(schema.eventCoHosts.eventId, eventId) : undefined,
      ),
    );

  return rows.map(({ status, ambassadorSlug, ...event }) => {
    // The site's own filter, given the hosts it would be given by the build.
    const host = {
      ambassadorSlug: ambassadorSlug ?? undefined,
      credits: credits
        .filter((credit) => credit.eventId === event.id)
        .map((credit) => ({ ambassadorSlug: credit.slug })),
      builderSlugs: coHosts.filter((host) => host.eventId === event.id).map((host) => host.slug),
    };
    const shown =
      status === 'published' && hostedByAniketSahu({ host } as unknown as CommunityEvent);
    return { ...event, page: shown ? `${PUBLIC_SITE}/events/${event.slug}/` : null };
  });
}

/** When a rebuild was last asked for, or null when that is not known. */
async function lastRebuild(db: Db): Promise<number | null> {
  const [row] = await db
    .select({ value: schema.integrationState.value })
    .from(schema.integrationState)
    .where(eq(schema.integrationState.key, REBUILD_STATE_KEY));
  const at = (row?.value as RebuildState | undefined)?.at;
  return at ? Date.parse(at) : null;
}

/**
 * Whether the site has a change yet: no rebuild has picked it up, one is building, or it is there.
 *
 * An estimate, because nothing records that a build finished. A rebuild asked for in the
 * `RECENT_CALL_MS` before the change carries it: that build has not read the database yet, which is
 * why the limiter skips a second one. Only the last call is known, so a change that a nightly
 * rebuild has already carried stays `yes` while a later one builds. After a refused hook call the
 * time is not known, and then only such an old change counts as shown.
 */
function onSite(changedAt: Date, askedAt: number | null, now: Date): 'no' | 'building' | 'yes' {
  const changed = changedAt.getTime();
  const nightlySince = now.getTime() - changed > NIGHTLY_MS;
  if (askedAt === null) return nightlySince ? 'yes' : 'no';
  if (changed > askedAt + RECENT_CALL_MS) return 'no';
  return nightlySince || now.getTime() - askedAt >= BUILD_MS ? 'yes' : 'building';
}

async function present(
  event: EventRef,
  rows: PhotoRow[],
  askedAt: number | null,
  now = new Date(),
): Promise<EventPhotos> {
  const previews = await previewsOf(rows, now);
  const photos = rows.filter((row) => !isRemoved(row));
  const removed = rows
    .filter((row) => isRemoved(row) && canStillRestore(row, now))
    .sort((a, b) => removedAt(b).getTime() - removedAt(a).getTime());
  return {
    event,
    photos: photos.map((row): Photo => {
      const published = isPublished(row);
      const live = event.page !== null && onSite(row.updatedAt, askedAt, now) === 'yes';
      return {
        id: row.id,
        alt: row.alt,
        width: row.width,
        height: row.height,
        previewUrl: previews.of(row.id),
        state: !published ? 'staged' : live ? 'live' : 'waiting',
        consent: published
          ? {
              basis: row.consentBasis!,
              confirmedBy: row.confirmedBy,
              confirmedAt: row.confirmedAt?.toISOString() ?? null,
            }
          : null,
        changedAt: row.updatedAt.toISOString(),
      };
    }),
    removed: removed.map((row): RemovedPhoto => ({
      id: row.id,
      alt: row.alt,
      width: row.width,
      height: row.height,
      previewUrl: previews.of(row.id),
      removedAt: removedAt(row).toISOString(),
      removedBy: row.removedBy,
      reason: row.reason,
      restoreUntil: row.removedHere
        ? new Date(removedAt(row).getTime() + RESTORE_MS).toISOString()
        : null,
      stillPublic: needsRebuild(event, row, askedAt, now),
    })),
    unpublishedChanges: rows.some((row) => needsRebuild(event, row, askedAt, now)),
    uploads: {
      ready: photoStore() !== null,
      types: Object.keys(UPLOAD_TYPES),
      maxBytes: MAX_UPLOAD_BYTES,
    },
    previewsExpireAt: previews.expiresAt?.toISOString() ?? null,
  };
}

/** The site shows the photo as it was before its last change, and has not been asked to rebuild since. */
const needsRebuild = (event: EventRef, row: PhotoRow, askedAt: number | null, now: Date): boolean =>
  event.page !== null && hasConsent(row) && onSite(row.updatedAt, askedAt, now) === 'no';

/** The event's photos, or null when there is no such event. */
export async function eventPhotos(
  eventId: string,
  db: Db = pooledDb(),
): Promise<EventPhotos | null> {
  if (!UUID.test(eventId)) return null;
  const [event] = await eventRefs(db, eventId);
  if (!event) return null;
  return present(event, await photoRows(db, eventId), await lastRebuild(db));
}

/** Every event with its number of photos, newest first. Archived and rejected events are left out. */
export async function photoEvents(db: Db = pooledDb()): Promise<PhotoEvent[]> {
  const now = new Date();
  const events = await eventRefs(db);
  const rows = await db
    .select({
      eventId: schema.eventPhotos.eventId,
      status: schema.media.status,
      consent: schema.media.consent,
      consentBasis: schema.media.consentBasis,
      deletedAt: schema.media.deletedAt,
      updatedAt: schema.media.updatedAt,
    })
    .from(schema.eventPhotos)
    .innerJoin(schema.media, eq(schema.media.id, schema.eventPhotos.mediaId));
  const counts = new Map(
    events.map((event) => [event.id, { published: 0, staged: 0, removed: 0 }]),
  );
  for (const row of rows) {
    const count = counts.get(row.eventId);
    if (!count) continue;
    if (!isRemoved(row)) count[isPublished(row) ? 'published' : 'staged'] += 1;
    else if (canStillRestore(row, now)) count.removed += 1;
  }
  return events.map((event) => ({ ...event, counts: counts.get(event.id)! }));
}

// ── Writing ───────────────────────────────────────────────────────────────

/** What a write asks of the website, once it is saved. */
type Rebuild = 'urgent' | 'normal' | null;

interface Write {
  tx: Db;
  event: EventRef;
  rows: PhotoRow[];
  askedAt: number | null;
  now: Date;
}

export async function save(
  eventId: string,
  db: Db,
  write: (current: Write) => Promise<Rebuild>,
): Promise<EventPhotos> {
  const saved = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: schema.events.id })
      .from(schema.events)
      .where(eq(schema.events.id, eventId))
      .for('no key update');
    const [event] = locked ? await eventRefs(tx, eventId) : [];
    if (!event) throw new PhotoError(404, 'event_not_found', 'There is no such event.');
    const rebuild = await write({
      tx,
      event,
      rows: await photoRows(tx, eventId, true),
      askedAt: await lastRebuild(tx),
      now: new Date(),
    });
    return { event, rebuild, rows: await photoRows(tx, eventId) };
  });

  // Saved. From here on nothing may fail the request: the editor would be told it was not.
  const outcome: DeployOutcome | null = saved.rebuild
    ? await triggerDeploy({ urgent: saved.rebuild === 'urgent' })
    : null;
  const askedAt = await lastRebuild(db).catch(() => null);
  return {
    ...(await present(saved.event, saved.rows, askedAt)),
    website: outcome && { update: websiteUpdate(outcome), started: outcome.triggered },
  };
}

function photoIn(rows: PhotoRow[], photoId: string): PhotoRow {
  const row = rows.find(({ id }) => id === photoId);
  if (!row) throw new PhotoError(404, 'photo_not_found', 'This photo is not on the event.');
  return row;
}

type Entry = Pick<
  typeof schema.auditLog.$inferInsert,
  'action' | 'entityType' | 'entityId' | 'fromStatus' | 'toStatus' | 'before' | 'after' | 'note'
>;

export const audit = (tx: Db, editor: Editor, entries: Entry[]) =>
  tx
    .insert(schema.auditLog)
    .values(entries.map((entry) => ({ ...entry, actorId: editor.id, actorEmail: editor.email })));

/** One line of text: line breaks and control characters become spaces. */
const oneLine = (text: string) => text.replace(/[\s\p{Cc}]+/gu, ' ').trim();

export async function setAltText(
  eventId: string,
  photoId: string,
  text: string,
  editor: Editor,
  db: Db = pooledDb(),
): Promise<EventPhotos> {
  const alt = oneLine(text);
  if (!alt || alt.length > ALT_MAX) {
    throw new PhotoError(
      422,
      'alt_text_invalid',
      `Describe the photo in one line of 1 to ${ALT_MAX} characters.`,
    );
  }
  return save(eventId, db, async ({ tx, event, rows, now }) => {
    const row = photoIn(rows, photoId);
    if (isRemoved(row)) throw photosChanged();
    if (row.alt === alt) return null;
    await tx.update(schema.media).set({ alt, updatedAt: now }).where(eq(schema.media.id, row.id));
    await audit(tx, editor, [
      {
        action: PHOTO_ACTIONS.described,
        entityType: 'media',
        entityId: row.id,
        before: { alt: row.alt },
        after: { alt },
        note: event.title,
      },
    ]);
    return null;
  });
}

/** `photoIds` is every photo of the event that is not removed, in the new order. */
export async function reorderPhotos(
  eventId: string,
  photoIds: string[],
  editor: Editor,
  db: Db = pooledDb(),
): Promise<EventPhotos> {
  return save(eventId, db, async ({ tx, event, rows, now }) => {
    // A removed photo keeps its place, so the others are dealt the places left over, in order.
    const current = rows.filter((row) => !isRemoved(row));
    const wanted = photoIds.flatMap((id) => current.find((row) => row.id === id) ?? []);
    if (
      photoIds.length !== current.length ||
      wanted.length !== current.length ||
      new Set(photoIds).size !== current.length
    ) {
      throw photosChanged();
    }
    const moved = wanted
      .map(({ id }, i) => ({ id, from: current[i].id, position: current[i].position }))
      .filter(({ id, from }) => id !== from);
    if (!moved.length) return null;

    // Two steps, because Postgres checks the unique (event, position) index row by row: out of
    // the way first, then each to its place.
    const theirs = and(
      eq(schema.eventPhotos.eventId, eventId),
      inArray(
        schema.eventPhotos.mediaId,
        moved.map(({ id }) => id),
      ),
    );
    await tx
      .update(schema.eventPhotos)
      .set({ position: sql`-1 - ${schema.eventPhotos.position}` })
      .where(theirs);
    const places = moved.map(
      ({ id, position }) => sql`when ${id}::uuid then ${position}::smallint`,
    );
    await tx
      .update(schema.eventPhotos)
      .set({ position: sql`case ${schema.eventPhotos.mediaId} ${sql.join(places, sql` `)} end` })
      .where(theirs);

    // The photos the site shows somewhere else than before have changed; the rest have not.
    const shown = current.filter(isPublished);
    const changed = wanted
      .filter(isPublished)
      .filter((row, i) => row.id !== shown[i].id)
      .map((row) => row.id);
    if (changed.length) {
      await tx
        .update(schema.media)
        .set({ updatedAt: now })
        .where(inArray(schema.media.id, changed));
    }
    await audit(tx, editor, [
      {
        action: PHOTOS_REORDERED,
        entityType: 'event',
        entityId: eventId,
        before: { photoIds: current.map((row) => row.id) },
        after: { photoIds },
        note: event.title,
      },
    ]);
    return null;
  });
}

/**
 * Publish the staged photos named in `photoIds`, together or not at all, and send every saved
 * change to the site. With no ids it only does the second.
 */
export async function publishPhotos(
  eventId: string,
  photoIds: string[],
  consentConfirmed: boolean,
  editor: Editor,
  db: Db = pooledDb(),
): Promise<EventPhotos> {
  if (photoIds.length && !consentConfirmed) {
    throw new PhotoError(
      422,
      'consent_required',
      'Confirm that the people in these photos accepted the event terms, then publish.',
    );
  }
  return save(eventId, db, async ({ tx, event, rows, askedAt, now }) => {
    if (!photoIds.length) {
      if (rows.some((row) => needsRebuild(event, row, askedAt, now))) return 'normal';
      throw new PhotoError(409, 'nothing_to_publish', 'There is nothing to publish.');
    }

    const wanted = new Set(photoIds);
    const chosen = rows.filter((row) => wanted.has(row.id) && !isRemoved(row) && !isPublished(row));
    if (chosen.length !== wanted.size) throw photosChanged();
    const undescribed = chosen.filter((row) => !row.alt.trim()).map((row) => row.id);
    if (undescribed.length) {
      throw new PhotoError(
        422,
        'alt_text_required',
        'Every photo needs alt text before it can be published.',
        undescribed,
      );
    }
    const ids = chosen.map((row) => row.id);
    await tx
      .update(schema.media)
      .set({
        status: 'published',
        consent: true,
        consentBasis: CONSENT_BASIS,
        consentConfirmedBy: editor.id,
        consentConfirmedAt: now,
        updatedAt: now,
      })
      .where(inArray(schema.media.id, ids));
    await audit(
      tx,
      editor,
      chosen.map((row) => ({
        action: PHOTO_ACTIONS.published,
        entityType: 'media',
        entityId: row.id,
        fromStatus: row.status,
        toStatus: 'published',
        after: { consentBasis: CONSENT_BASIS },
        note: event.title,
      })),
    );
    return event.page ? 'normal' : null;
  });
}

/**
 * Take a photo off the site. Called again on a photo already removed, it asks for the rebuild
 * again, but only if none has picked the removal up: a second urgent call can start the first
 * one's build over.
 */
export async function removePhoto(
  eventId: string,
  photoId: string,
  why: string,
  editor: Editor,
  db: Db = pooledDb(),
): Promise<EventPhotos> {
  const reason = oneLine(why) || null;
  if (reason && reason.length > REASON_MAX) {
    throw new PhotoError(400, 'invalid_request', `Keep the reason under ${REASON_MAX} characters.`);
  }
  return save(eventId, db, async ({ tx, event, rows, askedAt, now }) => {
    const row = photoIn(rows, photoId);
    if (isRemoved(row)) {
      return hasConsent(row) && onSite(row.updatedAt, askedAt, now) === 'no' ? 'urgent' : null;
    }
    await tx
      .update(schema.media)
      .set({
        status: 'deleted',
        deletedAt: now,
        deletedBy: editor.id,
        deletionReason: reason,
        updatedAt: now,
      })
      .where(eq(schema.media.id, row.id));
    await audit(tx, editor, [
      {
        action: PHOTO_ACTIONS.removed,
        entityType: 'media',
        entityId: row.id,
        fromStatus: row.status,
        toStatus: 'deleted',
        note: reason ? `${event.title}: ${reason}` : event.title,
      },
    ]);
    return isPublished(row) ? 'urgent' : null;
  });
}

/** Put a removed photo back in its old place: on the site if it had been published there. */
export async function restorePhoto(
  eventId: string,
  photoId: string,
  editor: Editor,
  db: Db = pooledDb(),
): Promise<EventPhotos> {
  return save(eventId, db, async ({ tx, event, rows, now }) => {
    const row = photoIn(rows, photoId);
    if (!isRemoved(row)) throw photosChanged();
    if (!row.removedHere) {
      throw new PhotoError(
        409,
        'removed_by_moderation',
        'A moderator took this photo down from a report. Only moderation can restore it.',
      );
    }
    if (!canStillRestore(row, now)) {
      throw new PhotoError(
        409,
        'restore_expired',
        'This photo was removed more than 30 days ago and cannot be restored.',
      );
    }
    const status = hasConsent(row) ? 'published' : 'staged';
    await tx
      .update(schema.media)
      .set({ status, deletedAt: null, deletedBy: null, deletionReason: null, updatedAt: now })
      .where(eq(schema.media.id, row.id));
    await audit(tx, editor, [
      {
        action: PHOTO_ACTIONS.restored,
        entityType: 'media',
        entityId: row.id,
        fromStatus: 'deleted',
        toStatus: status,
        note: event.title,
      },
    ]);
    return status === 'published' && event.page ? 'normal' : null;
  });
}
