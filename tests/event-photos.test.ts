/**
 * EVENT PHOTOS IN THE ADMIN: the routes, against a real PostgreSQL.
 *
 * Every write is driven through its route, because the refusals an editor sees (`code`) and the
 * rebuild a write asks for are the contract the admin screens are built on. What the site would
 * show is read with `loadRecordSet()`, the reader the site build uses, not by reading rows back.
 */
import { asc, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import { loadRecordSet } from '../src/data/source-db';
import type { EventPhotos, UploadTicket } from '../src/server/photos/types';
import { memoryStore, type MemoryStore } from './support/memory-store';
import { picture, type Picture } from './support/tagged-images';

const state = vi.hoisted(() => ({ db: undefined as unknown, store: null as unknown }));
vi.mock('../db/pool', () => ({ pooledDb: () => state.db }));
vi.mock('../src/server/storage', () => ({ photoStore: () => state.store }));

/** The deploy trigger, recorded. It also writes the state row the real one writes when it is told. */
const deploys = vi.hoisted(() => ({ calls: [] as unknown[], outcome: undefined as unknown }));
vi.mock('../admin/src/server/publishing', async (original) => ({
  ...(await original<typeof import('../admin/src/server/publishing')>()),
  triggerDeploy: async (options?: { urgent?: boolean }) => {
    deploys.calls.push(options);
    const outcome = (deploys.outcome ?? { triggered: true }) as { triggered: boolean };
    if (outcome.triggered) await rebuildAskedFor(new Date());
    return outcome;
  },
}));

import { ALL as notGet, GET } from '../admin/src/pages/api/photos/events/[eventId]/index';
import { PUT as order } from '../admin/src/pages/api/photos/events/[eventId]/order';
import { POST as publish } from '../admin/src/pages/api/photos/events/[eventId]/publish';
import { PATCH as describePhoto } from '../admin/src/pages/api/photos/events/[eventId]/photos/[photoId]/index';
import { POST as remove } from '../admin/src/pages/api/photos/events/[eventId]/photos/[photoId]/remove';
import { POST as restore } from '../admin/src/pages/api/photos/events/[eventId]/photos/[photoId]/restore';
import { POST as startUpload } from '../admin/src/pages/api/photos/events/[eventId]/uploads/index';
import { POST as confirmUpload } from '../admin/src/pages/api/photos/events/[eventId]/uploads/[photoId]/confirm';
import { eventPhotos, photoEvents } from '../admin/src/server/photos';
import { moderationWrite } from '../admin/src/server/moderation';

const ORIGIN = 'http://localhost:4322';
const EDITOR = { email: 'editor@example.com', role: 'editor' as const };
const OLD = new Date('2026-10-05T08:00:00Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let db: TestDatabase;
let editorId: string;
let cityId: string;
let eventId: string;
let otherEventId: string;

const ago = (ms: number) => new Date(Date.now() - ms);

async function rebuildAskedFor(at: Date | null): Promise<void> {
  const value = { at: at?.toISOString() ?? null, urgentAt: null, day: '2026-12-27', count: 1 };
  await db
    .insert(schema.integrationState)
    .values({ key: 'site.rebuild', value })
    .onConflictDoUpdate({ target: schema.integrationState.key, set: { value } });
}

type Handler = (context: unknown) => Promise<Response>;

/** Call a route as the signed-in editor, from the admin's own origin, unless told otherwise. */
async function call(
  handler: unknown,
  method: string,
  params: Record<string, string>,
  body?: unknown,
  { role = 'editor', origin = ORIGIN, user = true, raw = false } = {},
) {
  const response = await (handler as Handler)({
    request: new Request(`${ORIGIN}/api/photos`, {
      method,
      headers: { origin, 'content-type': 'application/json' },
      body: body === undefined ? undefined : raw ? String(body) : JSON.stringify(body),
    }),
    params,
    locals: { user: user ? { id: editorId, email: EDITOR.email, name: null, role } : undefined },
  });
  return { status: response.status, body: await response.json() };
}

const read = async (id = eventId) => (await eventPhotos(id))!;
const alts = (photos: { alt: string }[]) => photos.map((photo) => photo.alt);
/** What the site build would show for the event, in its order. */
const shownOnSite = async (id = eventId) => {
  const { events } = await loadRecordSet(db as never);
  return (events.find((event) => event.id === id)?.photos ?? []).map((photo) => photo.alt);
};
const auditOf = (entityId: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(eq(schema.auditLog.entityId, entityId))
    .orderBy(desc(schema.auditLog.createdAt));

let n = 0;
/** One photo at the end of an event. Published long ago with consent, unless told otherwise. */
async function photo(
  alt: string,
  overrides: Partial<typeof schema.media.$inferInsert> = {},
  onEvent = eventId,
): Promise<string> {
  n += 1;
  const [row] = await db
    .insert(schema.media)
    .values({
      path: `events/test-${n}.jpg`,
      alt,
      kind: 'photo',
      consent: true,
      consentBasis: 'registration_terms',
      width: 1600,
      height: 1067,
      createdAt: OLD,
      updatedAt: OLD,
      ...overrides,
    })
    .returning({ id: schema.media.id });
  const taken = await db
    .select({ position: schema.eventPhotos.position })
    .from(schema.eventPhotos)
    .where(eq(schema.eventPhotos.eventId, onEvent))
    .orderBy(asc(schema.eventPhotos.position));
  await db
    .insert(schema.eventPhotos)
    .values({ eventId: onEvent, mediaId: row.id, position: (taken.at(-1)?.position ?? -1) + 1 });
  return row.id;
}
const stagedPhoto = (alt: string) =>
  photo(alt, { status: 'staged', consent: false, consentBasis: null });

async function seed(target: TestDatabase): Promise<void> {
  db = target;
  state.db = target;
  [{ id: editorId }] = await db
    .insert(schema.users)
    .values(EDITOR)
    .returning({ id: schema.users.id });
  [{ id: cityId }] = await db
    .insert(schema.cities)
    .values({
      slug: 'zz-photos-city',
      name: 'Photo City',
      region: 'Test',
      lat: 23,
      lon: 77,
      blurb: 'Fixture.',
      status: 'published',
    })
    .returning({ id: schema.cities.id });
  const [host] = await db
    .insert(schema.ambassadors)
    .values({
      slug: 'aniket-sahu',
      name: 'Aniket Sahu',
      cityId,
      title: 'Claude Community Ambassador',
      verifiedVia: 'Fixture.',
      status: 'published',
    })
    .returning({ id: schema.ambassadors.id });
  const event = (slug: string, date: string, ambassadorId: string | null) => ({
    slug,
    title: `Event ${slug}`,
    format: 'meetup' as const,
    cityId,
    ambassadorId,
    date,
    startTime: '10:00',
    venueName: 'Somewhere',
    summary: 'A fixture.',
    status: 'published' as const,
  });
  [{ id: eventId }, { id: otherEventId }] = await db
    .insert(schema.events)
    .values([
      event('zz-photos-shown', '2026-12-12', host.id),
      event('zz-photos-not-shown', '2026-12-20', null),
    ])
    .returning({ id: schema.events.id });
}

async function reset(): Promise<void> {
  deploys.calls = [];
  deploys.outcome = undefined;
  state.store = null;
  await db.delete(schema.eventPhotos);
  await db.delete(schema.media);
  await rebuildAskedFor(ago(DAY));
}

describe('the photo routes', () => {
  beforeAll(async () => seed(await createTestDatabase()), 120_000);
  afterAll(async () => db?.$close());
  beforeEach(reset);

  describe('GET', () => {
    it('answers with the photos in site order, and what an editor needs about each', async () => {
      const real = await photo('A room full of builders', { path: 'events/vol02-1.jpg' });
      await photo('No file for this one', { width: null, height: null });
      await stagedPhoto('');

      const { status, body } = await call(GET, 'GET', { eventId });

      expect(status).toBe(200);
      expect(body.event).toEqual({
        id: eventId,
        slug: 'zz-photos-shown',
        title: 'Event zz-photos-shown',
        date: '2026-12-12',
        city: 'Photo City',
        page: 'https://www.withclaude.in/events/zz-photos-shown/',
      });
      expect(body.photos[0]).toEqual({
        id: real,
        alt: 'A room full of builders',
        width: 1600,
        height: 1067,
        previewUrl: expect.stringMatching(/vol02-1.*\.jpg$/),
        state: 'live',
        consent: { basis: 'registration_terms', confirmedBy: null, confirmedAt: null },
        changedAt: OLD.toISOString(),
      });
      expect(body.photos[1]).toMatchObject({ previewUrl: null, width: null, state: 'live' });
      expect(body.photos[2]).toMatchObject({ alt: '', state: 'staged', consent: null });
      expect(body).toMatchObject({
        removed: [],
        unpublishedChanges: false,
        uploads: {
          ready: false,
          types: ['image/jpeg', 'image/png', 'image/webp'],
          maxBytes: 4194304,
        },
        previewsExpireAt: null,
      });
      expect(body).not.toHaveProperty('website');
    });

    it('has no page for an event the site does not show, and never calls its photos live', async () => {
      await photo('Somebody else hosted this', {}, otherEventId);
      const body = await read(otherEventId);
      expect(body.event.page).toBeNull();
      expect(body.photos[0].state).toBe('waiting');
      expect(body.unpublishedChanges).toBe(false);
    });

    it('finds the page of an event he is only credited on', async () => {
      const [{ id: ambassadorId }] = await db.select().from(schema.ambassadors);
      await db.insert(schema.eventHosts).values({
        eventId: otherEventId,
        ambassadorId,
        role: 'co_host',
        source: 'manual',
      });
      const { event } = await read(otherEventId);
      await db.delete(schema.eventHosts).where(eq(schema.eventHosts.eventId, otherEventId));
      expect(event.page).toMatch(/zz-photos-not-shown/);
    });

    it('says when there is no such event, and when the id is not one', async () => {
      const missing = await call(GET, 'GET', { eventId: crypto.randomUUID() });
      expect(missing).toMatchObject({ status: 404, body: { code: 'event_not_found' } });
      const malformed = await call(GET, 'GET', { eventId: 'claude-meetup' });
      expect(malformed).toMatchObject({ status: 400, body: { code: 'invalid_request' } });
      expect(await eventPhotos('claude-meetup')).toBeNull();
    });
  });

  describe('state', () => {
    const stateAfter = async (changedAt: Date, askedAt: Date | null) => {
      await db.delete(schema.eventPhotos);
      await db.delete(schema.media);
      await photo('One photo', { updatedAt: changedAt });
      await rebuildAskedFor(askedAt);
      const { photos, unpublishedChanges } = await read();
      return [photos[0].state, unpublishedChanges];
    };

    it.each<[string, number, number | null, [string, boolean]]>([
      ['a rebuild two minutes ago, and an old change', 2 * DAY, 2 * MINUTE, ['live', false]],
      ['no rebuild since the change', 5 * MINUTE, 10 * MINUTE, ['waiting', true]],
      ['a rebuild two minutes ago', 5 * MINUTE, 2 * MINUTE, ['waiting', false]],
      ['a rebuild four minutes ago', 5 * MINUTE, 4 * MINUTE, ['live', false]],
      // The limiter skips a second call within 5 seconds: that build carries this change too.
      ['a change 3 seconds after the call', 10 * MINUTE, 10 * MINUTE + 3_000, ['live', false]],
      ['a change 20 seconds after the call', 10 * MINUTE, 10 * MINUTE + 20_000, ['waiting', true]],
      ['a refused call, and a recent change', 60 * MINUTE, null, ['waiting', true]],
      ['a refused call, and an old change', 2 * DAY, null, ['live', false]],
    ])('%s', async (_, changed, asked, expected) => {
      expect(await stateAfter(ago(changed), asked === null ? null : ago(asked))).toEqual(expected);
    });
  });

  describe('PATCH alt text', () => {
    it('saves one line, and waits for Publish', async () => {
      const id = await photo('Before');
      const { status, body } = await call(
        describePhoto,
        'PATCH',
        { eventId, photoId: id },
        {
          alt: '  A speaker\n at the front  ',
        },
      );
      expect(status).toBe(200);
      expect(body.photos[0]).toMatchObject({ alt: 'A speaker at the front', state: 'waiting' });
      expect(body).toMatchObject({ unpublishedChanges: true, website: null });
      expect(deploys.calls).toEqual([]);
      expect((await auditOf(id))[0]).toMatchObject({
        action: 'photo.described',
        entityType: 'media',
        actorId: editorId,
        actorEmail: EDITOR.email,
        before: { alt: 'Before' },
        after: { alt: 'A speaker at the front' },
      });
    });

    it('changes nothing when the text is the same', async () => {
      const id = await photo('Same');
      const { body } = await call(
        describePhoto,
        'PATCH',
        { eventId, photoId: id },
        { alt: 'Same ' },
      );
      expect(body.photos[0]).toMatchObject({ state: 'live', changedAt: OLD.toISOString() });
      expect(await auditOf(id)).toEqual([]);
    });

    it.each([
      ['empty', ' \n ', 422, 'alt_text_invalid'],
      ['too long', 'x'.repeat(301), 422, 'alt_text_invalid'],
      ['not text', 7, 400, 'invalid_request'],
      ['missing', undefined, 400, 'invalid_request'],
    ])('refuses alt text that is %s', async (_, alt, status, code) => {
      const id = await photo('Kept');
      const answer = await call(describePhoto, 'PATCH', { eventId, photoId: id }, { alt });
      expect(answer).toMatchObject({ status, body: { code } });
      expect(alts((await read()).photos)).toEqual(['Kept']);
    });

    it('refuses a removed photo, and one on another event', async () => {
      const gone = await photo('Gone');
      await call(remove, 'POST', { eventId, photoId: gone });
      expect(
        await call(describePhoto, 'PATCH', { eventId, photoId: gone }, { alt: 'New' }),
      ).toMatchObject({ status: 409, body: { code: 'photos_changed' } });
      const elsewhere = await photo('Elsewhere', {}, otherEventId);
      expect(
        await call(describePhoto, 'PATCH', { eventId, photoId: elsewhere }, { alt: 'New' }),
      ).toMatchObject({ status: 404, body: { code: 'photo_not_found' } });
    });
  });

  describe('PUT order', () => {
    it('writes any order against the unique index, and waits for Publish', async () => {
      const ids = [await photo('A'), await photo('B'), await photo('C'), await photo('D')];
      const [a, b, c, d] = ids;
      for (const next of [
        [d, c, b, a],
        [c, a, d, b],
        [a, b, c, d],
      ]) {
        const { status, body } = await call(order, 'PUT', { eventId }, { photoIds: next });
        expect(status).toBe(200);
        expect(body.photos.map((p: { id: string }) => p.id)).toEqual(next);
        expect(body).toMatchObject({ unpublishedChanges: true, website: null });
      }
      expect(deploys.calls).toEqual([]);
      expect(await shownOnSite()).toEqual(['A', 'B', 'C', 'D']);
      expect((await auditOf(eventId))[0]).toMatchObject({
        action: 'event.photos_reordered',
        entityType: 'event',
        before: { photoIds: [c, a, d, b] },
        after: { photoIds: [a, b, c, d] },
      });
    });

    it('marks only the photos that moved', async () => {
      const [a, b, c] = [await photo('A'), await photo('B'), await photo('C')];
      const { body } = await call(order, 'PUT', { eventId }, { photoIds: [b, a, c] });
      expect(body.photos.map((p: { state: string }) => p.state)).toEqual([
        'waiting',
        'waiting',
        'live',
      ]);
    });

    it('is no change for the site when only a photo it has not got moves', async () => {
      const [a, b, staged] = [await photo('A'), await photo('B'), await stagedPhoto('New')];
      const { body } = await call(order, 'PUT', { eventId }, { photoIds: [staged, a, b] });
      expect(alts(body.photos)).toEqual(['New', 'A', 'B']);
      expect(body.unpublishedChanges).toBe(false);
    });

    it('keeps the place of a removed photo, so Restore puts it back there', async () => {
      const [a, b, c] = [await photo('A'), await photo('B'), await photo('C')];
      await call(remove, 'POST', { eventId, photoId: b });
      const { body } = await call(order, 'PUT', { eventId }, { photoIds: [c, a] });
      expect(alts(body.photos)).toEqual(['C', 'A']);
      const restored = await call(restore, 'POST', { eventId, photoId: b });
      expect(alts(restored.body.photos)).toEqual(['C', 'B', 'A']);
    });

    it('refuses a list that is not exactly the current photos, and saves nothing', async () => {
      const [a, b, c] = [await photo('A'), await photo('B'), await photo('C')];
      await call(remove, 'POST', { eventId, photoId: c });
      const elsewhere = await photo('Elsewhere', {}, otherEventId);
      for (const photoIds of [[], [b], [b, b], [b, a, a], [b, a, c], [b, elsewhere]]) {
        expect(await call(order, 'PUT', { eventId }, { photoIds })).toMatchObject({
          status: 409,
          body: { code: 'photos_changed' },
        });
      }
      for (const photoIds of [undefined, 'a', [1], ['not-an-id']]) {
        expect(await call(order, 'PUT', { eventId }, { photoIds })).toMatchObject({
          status: 400,
          body: { code: 'invalid_request' },
        });
      }
      expect(alts((await read()).photos)).toEqual(['A', 'B']);
    });
  });

  describe('POST publish', () => {
    const consentConfirmed = true;

    it('publishes the photos it names with one rebuild, and records who confirmed consent', async () => {
      await photo('Already there');
      const [a, b, later] = [
        await stagedPhoto('First'),
        await stagedPhoto('Second'),
        await stagedPhoto('Uploaded a moment ago'),
      ];
      expect(await shownOnSite()).toEqual(['Already there']);

      const { status, body } = await call(
        publish,
        'POST',
        { eventId },
        {
          photoIds: [a, b],
          consentConfirmed,
        },
      );

      expect(status).toBe(200);
      expect(body.website).toEqual({ update: 'soon', started: true });
      expect(deploys.calls).toEqual([{ urgent: false }]);
      expect(await shownOnSite()).toEqual(['Already there', 'First', 'Second']);
      const [, first, , untouched] = (body as EventPhotos).photos;
      expect(first).toMatchObject({
        state: 'waiting',
        consent: { basis: 'registration_terms', confirmedBy: EDITOR.email },
      });
      expect(Date.now() - Date.parse(first.consent!.confirmedAt!)).toBeLessThan(MINUTE);
      expect(untouched).toMatchObject({ id: later, state: 'staged', consent: null });
      expect((await auditOf(a))[0]).toMatchObject({
        action: 'photo.published',
        fromStatus: 'staged',
        toStatus: 'published',
        actorId: editorId,
      });
    });

    it('needs the consent box ticked', async () => {
      const id = await stagedPhoto('Ready');
      for (const body of [{ photoIds: [id] }, { photoIds: [id], consentConfirmed: 'true' }]) {
        expect(await call(publish, 'POST', { eventId }, body)).toMatchObject({
          status: 422,
          body: { code: 'consent_required' },
        });
      }
      expect(await shownOnSite()).toEqual([]);
    });

    it('publishes all of them or none', async () => {
      const [ready, blank] = [await stagedPhoto('Ready'), await stagedPhoto('')];
      expect(
        await call(publish, 'POST', { eventId }, { photoIds: [ready, blank], consentConfirmed }),
      ).toMatchObject({ status: 422, body: { code: 'alt_text_required', photoIds: [blank] } });
      const published = await photo('Published');
      expect(
        await call(
          publish,
          'POST',
          { eventId },
          { photoIds: [ready, published], consentConfirmed },
        ),
      ).toMatchObject({ status: 409, body: { code: 'photos_changed' } });
      expect(await shownOnSite()).toEqual(['Published']);
      expect(deploys.calls).toEqual([]);
    });

    it('sends saved changes with no photos and no tick, and has nothing to send twice', async () => {
      const id = await photo('Before');
      await call(describePhoto, 'PATCH', { eventId, photoId: id }, { alt: 'After' });
      const sent = await call(publish, 'POST', { eventId }, { photoIds: [] });
      expect(sent).toMatchObject({ status: 200, body: { website: { started: true } } });
      expect(sent.body.unpublishedChanges).toBe(false);
      expect(deploys.calls).toEqual([{ urgent: false }]);
      expect(await call(publish, 'POST', { eventId }, { photoIds: [] })).toMatchObject({
        status: 409,
        body: { code: 'nothing_to_publish' },
      });
    });

    it('stays saved and can be sent again when the website could not be told', async () => {
      const id = await stagedPhoto('New');
      deploys.outcome = { triggered: false, reason: 'unreachable' };
      const { status, body } = await call(
        publish,
        'POST',
        { eventId },
        {
          photoIds: [id],
          consentConfirmed,
        },
      );
      expect(status).toBe(200);
      expect(body).toMatchObject({
        unpublishedChanges: true,
        website: { update: 'later', started: false },
      });
      deploys.outcome = { triggered: false, reason: 'skipped', detail: 'daily-cap' };
      const capped = await call(publish, 'POST', { eventId }, { photoIds: [] });
      expect(capped.body.website).toEqual({ update: 'capped', started: false });
    });

    it('asks for no rebuild for an event the site does not show', async () => {
      const id = await photo(
        'Elsewhere',
        { status: 'staged', consent: false, consentBasis: null },
        otherEventId,
      );
      const { status, body } = await call(
        publish,
        'POST',
        { eventId: otherEventId },
        {
          photoIds: [id],
          consentConfirmed,
        },
      );
      expect(status).toBe(200);
      expect(body.website).toBeNull();
      expect(body.photos[0].state).toBe('waiting');
      expect(deploys.calls).toEqual([]);
    });
  });

  describe('POST remove and restore', () => {
    it('takes a published photo down with an urgent rebuild, and puts it back in its place', async () => {
      const [, b] = [await photo('A'), await photo('B'), await photo('C')];
      const removed = await call(remove, 'POST', { eventId, photoId: b }, { reason: 'Asked to' });

      expect(removed.status).toBe(200);
      expect(removed.body.website).toEqual({ update: 'soon', started: true });
      expect(deploys.calls).toEqual([{ urgent: true }]);
      expect(alts(removed.body.photos)).toEqual(['A', 'C']);
      expect(removed.body.removed).toEqual([
        expect.objectContaining({ id: b, alt: 'B', removedBy: EDITOR.email, reason: 'Asked to' }),
      ]);
      const [{ removedAt, restoreUntil }] = removed.body.removed;
      expect(Date.parse(restoreUntil) - Date.parse(removedAt)).toBe(30 * DAY);
      expect(await shownOnSite()).toEqual(['A', 'C']);

      const restored = await call(restore, 'POST', { eventId, photoId: b });
      expect(restored.body.website).toMatchObject({ started: true });
      expect(deploys.calls).toEqual([{ urgent: true }, { urgent: false }]);
      expect(restored.body.removed).toEqual([]);
      expect(await shownOnSite()).toEqual(['A', 'B', 'C']);
      expect((await auditOf(b)).map((entry) => entry.action)).toEqual([
        'photo.restored',
        'photo.removed',
      ]);
    });

    it('asks again only while the website has not been told', async () => {
      const id = await photo('A');
      deploys.outcome = { triggered: false, reason: 'refused', detail: 'HTTP 500' };
      const first = await call(remove, 'POST', { eventId, photoId: id });
      expect(first.body.website).toEqual({ update: 'later', started: false });
      expect(first.body.photos).toEqual([]);
      expect(first.body.removed).toEqual([expect.objectContaining({ id, stillPublic: true })]);
      // On a reload too, also with the state a refused call really leaves.
      expect((await read()).removed[0].stillPublic).toBe(true);
      await rebuildAskedFor(null);
      expect((await read()).removed[0].stillPublic).toBe(true);

      deploys.outcome = undefined;
      const second = await call(remove, 'POST', { eventId, photoId: id });
      expect(second.body.website).toEqual({ update: 'soon', started: true });
      expect(second.body.removed).toEqual([expect.objectContaining({ id, stillPublic: false })]);
      expect((await read()).removed[0].stillPublic).toBe(false);
      const third = await call(remove, 'POST', { eventId, photoId: id });
      expect(third).toMatchObject({ status: 200, body: { website: null } });
      expect(deploys.calls).toEqual([{ urgent: true }, { urgent: true }]);
      expect(await auditOf(id)).toHaveLength(1);
    });

    it('needs no rebuild for a photo that was never public, before or after', async () => {
      const id = await stagedPhoto('Wrong file');
      const removed = await call(remove, 'POST', { eventId, photoId: id });
      expect(removed.body).toMatchObject({
        website: null,
        unpublishedChanges: false,
        removed: [{ id, stillPublic: false }],
      });
      const restored = await call(restore, 'POST', { eventId, photoId: id });
      expect(restored.body.website).toBeNull();
      expect(restored.body.photos[0]).toMatchObject({ id, state: 'staged', consent: null });
      expect(deploys.calls).toEqual([]);
    });

    it('calls no photo public on an event the site does not show', async () => {
      const id = await photo('Elsewhere', {}, otherEventId);
      deploys.outcome = { triggered: false, reason: 'refused', detail: 'HTTP 500' };
      const { body } = await call(remove, 'POST', { eventId: otherEventId, photoId: id });
      expect(body.removed).toEqual([expect.objectContaining({ id, stillPublic: false })]);
    });

    it('restores for 30 days, then lists it no more', async () => {
      const id = await photo('Old');
      await call(remove, 'POST', { eventId, photoId: id });
      const at = (when: Date) =>
        db
          .update(schema.media)
          .set({ deletedAt: when, updatedAt: when })
          .where(eq(schema.media.id, id));
      await at(ago(31 * DAY));
      expect((await read()).removed).toEqual([]);
      expect(await call(restore, 'POST', { eventId, photoId: id })).toMatchObject({
        status: 409,
        body: { code: 'restore_expired' },
      });
      await at(ago(29 * DAY));
      expect((await read()).removed).toHaveLength(1);
      expect((await call(restore, 'POST', { eventId, photoId: id })).status).toBe(200);
    });

    it.each(['delete', 'restrict'] as const)(
      'leaves a photo a moderator took down (%s) to moderation',
      async (action) => {
        const id = await photo('Reported');
        const write = moderationWrite('media', action, editorId)!;
        await db.update(schema.media).set(write.columns).where(eq(schema.media.id, id));
        await db.insert(schema.auditLog).values({
          actorId: editorId,
          action: write.auditAction,
          entityType: 'media',
          entityId: id,
          fromStatus: 'published',
          toStatus: write.state,
        });
        const body = await read();
        expect(body.photos).toEqual([]);
        expect(body.removed[0]).toMatchObject({ id, removedBy: EDITOR.email, restoreUntil: null });
        expect(await call(restore, 'POST', { eventId, photoId: id })).toMatchObject({
          status: 409,
          body: { code: 'removed_by_moderation' },
        });
      },
    );

    it('refuses to restore what is not removed, and a reason that is not one', async () => {
      const id = await photo('Here');
      expect(await call(restore, 'POST', { eventId, photoId: id })).toMatchObject({
        status: 409,
        body: { code: 'photos_changed' },
      });
      for (const reason of [7, 'x'.repeat(501)]) {
        expect(await call(remove, 'POST', { eventId, photoId: id }, { reason })).toMatchObject({
          status: 400,
          body: { code: 'invalid_request' },
        });
      }
      expect(await shownOnSite()).toEqual(['Here']);
    });
  });

  describe('POST uploads and confirm', () => {
    let stored: MemoryStore;
    beforeEach(() => {
      stored = memoryStore();
      state.store = stored.store;
    });

    /** A file as the browser step saves it, and what the screen says about it. */
    async function aFile(options: Picture = {}) {
      const bytes = await picture('jpeg', { width: 160, height: 90, ...options });
      return { bytes, about: { type: 'image/jpeg', size: bytes.length, width: 160, height: 90 } };
    }
    const start = async (about: unknown, id = eventId) => {
      const { status, body } = await call(startUpload, 'POST', { eventId: id }, about);
      return { status, body: body as UploadTicket & { code?: string } };
    };
    const confirm = (photoId: string, id = eventId) =>
      call(confirmUpload, 'POST', { eventId: id, photoId });
    /** The three steps of one upload. */
    async function upload(options: Picture = {}) {
      const { bytes, about } = await aFile(options);
      const { body } = await start(about);
      expect(stored.send(body.upload, bytes)).toBe(200);
      return { photoId: body.photoId, answer: await confirm(body.photoId) };
    }

    it('puts a checked photo at the end of the event, staged, with a preview that expires', async () => {
      await photo('A');
      const { bytes, about } = await aFile();
      const started = await start(about);
      expect(started.status).toBe(201);
      const { photoId, upload: link } = started.body;
      expect(link).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/jpeg' } });
      expect(stored.send(link, bytes)).toBe(200);
      // On no event until it is confirmed.
      expect(alts((await read()).photos)).toEqual(['A']);

      const { status, body } = await confirm(photoId);
      expect(status).toBe(200);
      expect(body.website).toBeNull();
      expect(body.photos).toHaveLength(2);
      expect(body.photos[1]).toMatchObject({
        id: photoId,
        alt: '',
        width: 160,
        height: 90,
        state: 'staged',
        consent: null,
      });
      expect(body.photos[1].previewUrl).toContain(`events/${eventId}/${photoId}.jpg`);
      const left = Date.parse(body.previewsExpireAt) - Date.now();
      expect(left).toBeGreaterThan(4 * MINUTE);
      expect(left).toBeLessThanOrEqual(5 * MINUTE);
      expect(body.uploads).toEqual({
        ready: true,
        types: ['image/jpeg', 'image/png', 'image/webp'],
        maxBytes: 4 * 1024 * 1024,
      });
      expect(await shownOnSite()).toEqual(['A']);
      expect(deploys.calls).toEqual([]);

      expect(alts((await confirm(photoId)).body.photos)).toEqual(['A', '']);
      expect((await auditOf(photoId)).map((entry) => entry.action)).toEqual(['photo.uploaded']);
    });

    it('goes to the site like any other photo once it is described and published', async () => {
      const { photoId } = await upload();
      await call(describePhoto, 'PATCH', { eventId, photoId }, { alt: 'The room' });
      const { body } = await call(
        publish,
        'POST',
        { eventId },
        { photoIds: [photoId], consentConfirmed: true },
      );
      expect(body.photos[0]).toMatchObject({
        state: 'waiting',
        consent: { basis: 'registration_terms', confirmedBy: EDITOR.email },
      });
      const { events } = await loadRecordSet(db as never);
      expect(events.find((event) => event.id === eventId)?.photos).toEqual([
        { src: `stored/events/${eventId}/${photoId}.jpg`, alt: 'The room' },
      ]);
    });

    it('keeps a removed photo in its place when the next one arrives', async () => {
      const gone = await photo('Removed');
      await call(remove, 'POST', { eventId, photoId: gone });
      const { photoId } = await upload();
      const { body } = await call(restore, 'POST', { eventId, photoId: gone });
      expect(body.photos.map(({ id }: { id: string }) => id)).toEqual([gone, photoId]);
    });

    it.each([
      ['still says where it was taken', { exif: true }, {}],
      ['is not the size announced', {}, { size: 10 }],
      ['is not the type announced', {}, { type: 'image/webp' }],
    ])('deletes a file that %s, and puts nothing on the event', async (_, options, lie) => {
      const { bytes, about } = await aFile(options);
      const { body } = await start({ ...about, ...lie });
      // Straight into the store: a real one refuses the last two before they arrive.
      const [{ storageKey }] = await db
        .select()
        .from(schema.media)
        .where(eq(schema.media.id, body.photoId));
      stored.files.set(storageKey!, bytes);

      expect(await confirm(body.photoId)).toMatchObject({
        status: 422,
        body: { code: 'file_rejected' },
      });
      expect(stored.files.size).toBe(0);
      expect((await read()).photos).toEqual([]);
      expect(await confirm(body.photoId)).toMatchObject({
        status: 409,
        body: { code: 'not_uploaded' },
      });
      // The purge finds the key by this row, should another file arrive on the same link.
      const [row] = await db.select().from(schema.media).where(eq(schema.media.id, body.photoId));
      expect(row).toMatchObject({ status: 'staged', storageKey });
    });

    it('waits for a file that has not arrived', async () => {
      const { bytes, about } = await aFile();
      const { body } = await start(about);
      expect(await confirm(body.photoId)).toMatchObject({
        status: 409,
        body: { code: 'not_uploaded' },
      });
      stored.send(body.upload, bytes);
      expect((await confirm(body.photoId)).status).toBe(200);
    });

    it('confirms an upload only on the event it was for', async () => {
      const { bytes, about } = await aFile();
      const { body } = await start(about);
      stored.send(body.upload, bytes);
      expect(await confirm(body.photoId, otherEventId)).toMatchObject({
        status: 404,
        body: { code: 'photo_not_found' },
      });
      expect(stored.files.size).toBe(1);
    });

    it('takes a JPEG, PNG or WebP of up to 4 MB and 1,600 px, and nothing else', async () => {
      const { about } = await aFile();
      for (const wrong of [
        { type: 'image/gif' },
        { type: 'image/svg+xml' },
        { size: 4 * 1024 * 1024 + 1 },
        { size: 0 },
        { size: 1.5 },
        { width: 1601 },
        { height: 1601 },
      ]) {
        const answer = await start({ ...about, ...wrong });
        expect(answer, JSON.stringify(wrong)).toMatchObject({
          status: 422,
          body: { code: 'upload_invalid' },
        });
      }
      expect(await start({ type: 'image/jpeg' })).toMatchObject({
        status: 400,
        body: { code: 'invalid_request' },
      });
      expect(await start(about, crypto.randomUUID())).toMatchObject({
        status: 404,
        body: { code: 'event_not_found' },
      });
      expect(await db.select().from(schema.media)).toEqual([]);
    });

    it('is switched off without the storage settings, and nothing else is', async () => {
      const id = await photo('A');
      state.store = null;
      const { about } = await aFile();
      expect((await read()).uploads.ready).toBe(false);
      for (const answer of [await start(about), await confirm(id)]) {
        expect(answer).toMatchObject({ status: 503, body: { code: 'uploads_not_set_up' } });
      }
      const edited = await call(describePhoto, 'PATCH', { eventId, photoId: id }, { alt: 'B' });
      expect(edited.status).toBe(200);
    });

    it('still answers when the store cannot make a preview', async () => {
      const { photoId } = await upload();
      stored.state.down = true;
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { status, body } = await call(
        describePhoto,
        'PATCH',
        { eventId, photoId },
        { alt: 'Saved' },
      );
      log.mockRestore();
      expect(status).toBe(200);
      expect(body.photos[0]).toMatchObject({ alt: 'Saved', previewUrl: null });
      expect(body.previewsExpireAt).toBeNull();
    });
  });

  describe('who may call', () => {
    it('turns away a signed-out caller, another role and another origin', async () => {
      const id = await photo('Safe');
      const params = { eventId, photoId: id };
      expect(await call(GET, 'GET', { eventId }, undefined, { user: false })).toMatchObject({
        status: 401,
        body: { code: 'not_signed_in' },
      });
      expect(await call(remove, 'POST', params, {}, { role: 'member' })).toMatchObject({
        status: 401,
      });
      expect(
        await call(remove, 'POST', params, {}, { origin: 'https://evil.example' }),
      ).toMatchObject({ status: 403, body: { code: 'cross_origin' } });
      expect(await shownOnSite()).toEqual(['Safe']);
    });

    it('answers other methods with 405', async () => {
      expect((await call(notGet, 'POST', { eventId })).status).toBe(405);
    });

    it('refuses a body that is not a JSON object', async () => {
      const id = await photo('Safe');
      for (const body of ['{', '[]', 'null', '"alt"']) {
        expect(
          await call(describePhoto, 'PATCH', { eventId, photoId: id }, body, { raw: true }),
        ).toMatchObject({ status: 400, body: { code: 'invalid_request' } });
      }
    });

    it('says nothing was saved when the database fails, and is right', async () => {
      const id = await photo('Kept');
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await db.execute(sql`alter table audit_log rename to audit_log_away`);
      try {
        expect(
          await call(describePhoto, 'PATCH', { eventId, photoId: id }, { alt: 'Lost' }),
        ).toMatchObject({ status: 500, body: { code: 'save_failed' } });
      } finally {
        await db.execute(sql`alter table audit_log_away rename to audit_log`);
        log.mockRestore();
      }
      expect(alts((await read()).photos)).toEqual(['Kept']);
    });
  });

  it('lists every event with its counts, newest first', async () => {
    await photo('Published');
    await stagedPhoto('Staged');
    const gone = await photo('Removed');
    await call(remove, 'POST', { eventId, photoId: gone });
    const [archived] = await db
      .insert(schema.events)
      .values({
        slug: 'zz-photos-archived',
        title: 'Archived',
        format: 'meetup',
        cityId,
        date: '2026-12-25',
        startTime: '10:00',
        venueName: 'Nowhere',
        summary: 'A fixture.',
        status: 'archived',
      })
      .returning({ id: schema.events.id });

    const events = await photoEvents();
    await db.delete(schema.events).where(eq(schema.events.id, archived.id));

    expect(events.map((event) => [event.slug, event.page !== null, event.counts])).toEqual([
      ['zz-photos-not-shown', false, { published: 0, staged: 0, removed: 0 }],
      ['zz-photos-shown', true, { published: 1, staged: 1, removed: 1 }],
    ]);
  });
});
