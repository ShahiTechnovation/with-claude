import type { EventPhoto, IsoDate } from './types';

/**
 * Photographs of events the Luma sync owns.
 *
 * A synced event has no entry in `src/data/events.ts`: its row is written by
 * the sync (`src/server/events/sync.ts`), which never reads or writes
 * `event_photos`. Adding the event to the record to hang photos on it would
 * make it a hand-added event with a second owner. So its photographs are
 * listed here, keyed by the slug the sync gave it, and reach the database the
 * way every other event photograph does: through `npm run backfill:photos`,
 * which joins them to whatever row carries that slug and leaves the row alone.
 *
 * `date` is the day the event was held, for the backfill's consent check
 * against `CONSENT_CONFIRMED_THROUGH`. The event row itself stays the sync's.
 */
export interface FeedEventPhotos {
  slug: string;
  date: IsoDate;
  photos: EventPhoto[];
}

export const feedEventPhotos: FeedEventPhotos[] = [
  {
    slug: 'bhopal-elevencreative-claude-build-workshop',
    date: '2026-12-12',
    // From the organisers’ original files: the Drive folders of Arun Pratap Singh (1, 2, 5) and
    // Aniket Sahu (3, 4, 6), shared on 13 December 2026.
    photos: [
      {
        src: 'events/bhopal-elevencreative-claude-build-workshop-1.jpg',
        alt: 'A large group posing for a photo among the desks of an open-plan workspace',
      },
      {
        src: 'events/bhopal-elevencreative-claude-build-workshop-2.jpg',
        alt: 'Participants working on laptops along rows of long desks under a ceiling of orange and white octagons',
      },
      {
        src: 'events/bhopal-elevencreative-claude-build-workshop-3.jpg',
        alt: 'A wide view of the workspace, participants at their desks with laptops and food',
      },
      {
        src: 'events/bhopal-elevencreative-claude-build-workshop-4.jpg',
        alt: 'Participants at their desks with pizza and drinks, several raising their hands',
      },
      {
        src: 'events/bhopal-elevencreative-claude-build-workshop-5.jpg',
        alt: 'A speaker with a microphone beside a projected slide and a pull-up banner reading HeyGen',
      },
      {
        src: 'events/bhopal-elevencreative-claude-build-workshop-6.jpg',
        alt: 'Participants typing on laptops at a long desk, a Claude Community banner at the far right',
      },
    ],
  },
];
