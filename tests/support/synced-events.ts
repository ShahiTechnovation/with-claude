import { repositoryRecords, type RecordSource } from '../../db/import';
import { feedEventPhotos } from '../../src/data/feed-event-photos';
import type { CommunityEvent } from '../../src/data/types';

/**
 * The synced events `src/data/feed-event-photos.ts` photographs, as rows a
 * test database can hold.
 *
 * In production the Luma sync writes these rows; `db:import` never does,
 * because they are not in `src/data/events.ts`. A test that stands for a
 * production target therefore adds them, shaped the way the sync stores a
 * feed event (the Luma link as its summary, the venue withheld, an `ingest`
 * primary-host credit), so the backfill has a row to join their photos to.
 */
const syncedEvents: Record<string, Omit<CommunityEvent, 'photos'>> = {
  'bhopal-elevencreative-claude-build-workshop': {
    id: 'evt-synced-bhopal-2026-12-12',
    slug: 'bhopal-elevencreative-claude-build-workshop',
    status: 'published',
    createdAt: '2026-12-01',
    updatedAt: '2026-12-13',
    title: 'Bhopal | ElevenCreative × Claude Build Workshop',
    format: 'workshop',
    citySlug: 'bhopal',
    host: {
      ambassadorSlug: 'aniket-sahu',
      credits: [
        { ambassadorSlug: 'aniket-sahu', role: 'primary_host', source: 'ingest', confidence: 1 },
      ],
    },
    date: '2026-12-12',
    startTime: '15:00',
    endTime: '17:30',
    venue: { name: 'Venue shared with registrants', private: true },
    summary: 'Get up-to-date information at: https://luma.com/claude-4582',
    registrationUrl: 'https://luma.com/claude-4582',
    free: true,
  },
};

/** One row per photographed synced event, with its photographs: the state a complete backfill leaves. */
export function syncedFeedEvents(): CommunityEvent[] {
  return feedEventPhotos.map(({ slug, date, photos }) => {
    const event = syncedEvents[slug];
    if (!event) throw new Error(`tests/support/synced-events.ts has no stand-in row for ${slug}.`);
    if (event.date !== date)
      throw new Error(`${slug}: the stand-in row and the photo list disagree on the date.`);
    return { ...event, photos };
  });
}

/** The repository's record plus the synced events, with their photographs. */
export const recordsWithSyncedEvents: RecordSource = {
  ...repositoryRecords,
  events: [...repositoryRecords.events, ...syncedFeedEvents()],
};
