import type { ImageMetadata } from 'astro';
import { eventKind, kindLabel } from './event-display';
import { asset } from './images';

/**
 * The square image that stands for an event, first match wins:
 * 1. its own cover;
 * 2. the event-kit plate made for it (src/assets/plates/<slug>.jpg);
 * 3. the kit plate for its city and kind (src/assets/plate-kit/<city>-<kind>.jpg), else its
 *    city's plate with no type line (plate-kit/<city>.jpg). Never another city's or kind's.
 * With none, the page draws the typographic plate from `kitPlateText()`. The same order the
 * event page's share image uses.
 *
 * Not in event-display.ts: images.ts uses import.meta.glob, and event-display.ts is imported by
 * src/server/events/sync.ts, which scripts/dev/ingest-sample-feed.ts runs under tsx.
 */
export function eventPlate(event: {
  slug: string;
  coverImage?: string | null;
  citySlug?: string;
  format?: string;
  title?: string;
}): ImageMetadata | undefined {
  return (
    asset(event.coverImage ?? undefined) ?? asset(`plates/${event.slug}.jpg`) ?? kitPlate(event)
  );
}

function kitPlate(event: {
  citySlug?: string;
  format?: string;
  title?: string;
}): ImageMetadata | undefined {
  if (!event.citySlug || !event.format) return undefined;
  const kind = eventKind({ format: event.format, title: event.title ?? '' });
  return (
    asset(`plate-kit/${event.citySlug}-${kind}.jpg`) ?? asset(`plate-kit/${event.citySlug}.jpg`)
  );
}

/** What the typographic kit plate prints: the city, and the kind's type line (none for `other`). */
export function kitPlateText(
  event: { format: string; title: string },
  cityName: string,
): { city: string; label?: string } {
  const label = kindLabel(eventKind(event));
  return label ? { city: cityName, label } : { city: cityName };
}
