/**
 * The synced events in `src/data/feed-event-photos.ts` go through the backfill exactly as the
 * record's events do: their photographs are wanted, at their array positions, and the consent
 * check sees their dates. The list is replaced here with one event held after the cutoff, so the
 * test fails if either path reads only `src/data/events.ts`.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/feed-event-photos', () => ({
  feedEventPhotos: [
    {
      slug: 'a-later-synced-event',
      date: '2099-01-01',
      photos: [
        { src: 'events/a-later-synced-event-1.jpg', alt: 'one' },
        { src: 'events/a-later-synced-event-2.jpg', alt: 'two' },
      ],
    },
  ],
}));

const { eventsPastConsent, wantedPhotos } = await import('../scripts/backfill/event-photos');

describe('photographs of synced events in the backfill', () => {
  it('wants them, at their array positions, after the record', () => {
    const wanted = wantedPhotos();
    expect(wanted.slice(-2)).toEqual([
      {
        eventSlug: 'a-later-synced-event',
        path: 'events/a-later-synced-event-1.jpg',
        alt: 'one',
        position: 0,
      },
      {
        eventSlug: 'a-later-synced-event',
        path: 'events/a-later-synced-event-2.jpg',
        alt: 'two',
        position: 1,
      },
    ]);
  });

  it('names a synced event held after the cutoff when its photographs would be inserted', () => {
    expect(eventsPastConsent(['events/a-later-synced-event-2.jpg'])).toEqual([
      'a-later-synced-event',
    ]);
    expect(eventsPastConsent([])).toEqual([]);
  });
});
