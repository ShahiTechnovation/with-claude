/**
 * What the admin's Photos screen says and when it offers Publish
 * (admin/src/components/photos/wording.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  NOT_TOLD,
  dayInIndia,
  eventDate,
  isHeic,
  publishOffer,
  published,
  removeWarning,
  removed,
  restored,
} from '../admin/src/components/photos/wording';
import type { EventPhotos, Photo } from '../src/server/photos/types';

const photo = (id: string, state: Photo['state'], alt = 'People at a table'): Photo => ({
  id,
  alt,
  width: 1600,
  height: 1200,
  previewUrl: null,
  state,
  consent: null,
  changedAt: '2026-12-27T12:00:00.000Z',
});
const doc = (photos: Photo[], more: Partial<EventPhotos> = {}): EventPhotos => ({
  event: { id: 'e', slug: 'e', title: 'E', date: '2026-12-06', city: 'Bhopal', page: '/events/e/' },
  photos,
  removed: [],
  unpublishedChanges: false,
  uploads: { ready: true, types: ['image/jpeg'], maxBytes: 4194304 },
  previewsExpireAt: null,
  ...more,
});
const saved = (p: Photo) => p.alt;

describe('publishOffer', () => {
  it('names only the new photos, and needs alt text on each and the consent tick', () => {
    const page = doc([photo('a', 'live'), photo('b', 'staged', ''), photo('c', 'staged')]);
    const off = publishOffer(page, saved, false, false);
    expect(off.photoIds).toEqual(['b', 'c']);
    expect(off.needsConsent).toBe(true);
    expect(off.blocked).toBe('Publishing needs alt text for 1 photo and the box above ticked.');
    expect(publishOffer(page, saved, true, false).blocked).toBe(
      'Publishing needs alt text for 1 photo.',
    );
    const typed = (p: Photo) => (p.id === 'b' ? 'A full room' : p.alt);
    expect(publishOffer(page, typed, true, true).blocked).toBeNull();
    expect(publishOffer(page, () => '  ', true, false).blocked).toContain('2 photos');
  });

  it('offers saved changes without asking for consent', () => {
    const offer = publishOffer(
      doc([photo('a', 'waiting')], { unpublishedChanges: true }),
      saved,
      false,
      false,
    );
    expect(offer).toMatchObject({ photoIds: [], needsConsent: false, blocked: null });
  });

  it('says so when a removed photo is still public', () => {
    const gone = { ...photo('a', 'live'), removedAt: null, removedBy: null, reason: null };
    const removedPhotos = [{ ...gone, restoreUntil: null, stillPublic: true }];
    const page = doc([], { removed: removedPhotos, unpublishedChanges: true });
    expect(publishOffer(page, saved, false, false).summary).toContain('still public');
  });

  it('is off when nothing waits, and does not call a waiting photo up to date', () => {
    const live = publishOffer(doc([photo('a', 'live')]), saved, false, false);
    expect(live.blocked).not.toBeNull();
    expect(live.summary).toContain('up to date');
    const waiting = publishOffer(doc([photo('a', 'waiting')]), saved, false, false);
    expect(waiting.summary).toContain('after its next update');
  });
});

describe('when the website will show it', () => {
  const site = (update: 'soon' | 'capped' | 'later', started = update === 'soon') => ({
    update,
    started,
  });

  it('says minutes, tomorrow morning, or that no update was started', () => {
    expect(published(site('soon'), true)).toContain('within a few minutes');
    expect(published(site('capped'), true)).toContain('by tomorrow morning');
    expect(published(site('later'), true)).toContain('no website update was started');
    expect(restored(site('soon'), true)).toMatch(/^Restored\. .*within a few minutes/);
    expect(restored(null, true)).toContain('until you publish');
  });

  it('never promises an update for an event the website does not show', () => {
    expect(published(site('soon'), false)).not.toContain('minutes');
    expect(published(site('soon'), false)).toContain('does not show this event');
    expect(removed(site('soon'), false, false)).not.toContain('stays on the website');
    expect(removeWarning(false, false)).not.toContain('minutes');
  });

  it('says a removed photo is still public when the website was not told', () => {
    expect(removed(site('later', false), false, true)).toBe(NOT_TOLD);
    expect(NOT_TOLD).toContain('still public');
    expect(removed(site('soon'), false, true)).toContain(
      'stays on the website until the next update',
    );
    expect(removed(null, false, true)).not.toContain('never');
    expect(removed(null, true, true)).toContain('never on the website');
  });
});

it('reads dates as calendar days, and moments in India', () => {
  expect(eventDate('2026-12-06')).toBe('6 Dec 2026');
  expect(dayInIndia('2026-12-26T20:00:00.000Z')).toBe('27 Dec 2026');
});

it('knows a HEIC by type or by name', () => {
  expect(isHeic({ name: 'IMG_1.HEIC', type: '' })).toBe(true);
  expect(isHeic({ name: 'a.jpg', type: 'image/heif' })).toBe(true);
  expect(isHeic({ name: 'heic.jpg', type: 'image/jpeg' })).toBe(false);
});
