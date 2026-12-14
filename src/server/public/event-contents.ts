/**
 * WHAT ONE EVENT HAS TO SHOW: its photos, the projects built there and what was written about it.
 *
 * The event page draws its sections from this, and says how many of each it holds, from the same
 * lists. Anything that counts an event's material (a list row's marker, say) reads it here too, so
 * a count and the section it points to can never disagree.
 *
 * Read from the prebuild's snapshot only, like the rest of `src/server/public/`.
 */
import { getStatic } from '../../data';
import { directory } from '../../data/dataset';
import type { RecordSelectors } from '../../data/selectors';
import type { CommunityEvent } from '../../data/types';
import { writtenForEvent, type WrittenEntry } from '../../lib/event-reading';
import { asset } from '../../lib/images';

export function eventContents(event: CommunityEvent, selectors: RecordSelectors = getStatic()) {
  // A photo with no file (a row applied before its deploy, or a file since dropped) must not take
  // the page down: it is left out, and the log says so.
  const photos = (event.photos ?? []).flatMap((photo) => {
    const image = asset(photo.src);
    if (image) return [{ ...photo, image }];
    console.error(
      `[event ${event.slug}] photo ${photo.src} is in the database but not in src/assets; left out`,
    );
    return [];
  });
  /**
   * Projects built here: the SAME query and visibility predicate as the Project Directory
   * (`publicProjectsForEvent`), joined on the event's UUID, so the event page, its directory
   * filter and every project's "Built at" badge agree about which projects, and how many.
   */
  const projects = directory().events[event.id] ?? { items: [], total: 0 };
  const written: WrittenEntry[] = writtenForEvent(event.slug, [
    ...selectors.storiesForEvent(event.slug).map((story) => ({
      href: `/stories/${story.slug}/`,
      title: story.title,
      sub: story.standfirst,
    })),
    ...selectors.useCasesForEvent(event.slug).map((useCase) => ({
      href: `/use-cases/${useCase.slug}/`,
      title: useCase.title,
      sub: useCase.summary,
    })),
    ...selectors.guidesForEvent(event.slug).map((guide) => ({
      href: `/guides/${guide.slug}/`,
      title: guide.title,
      sub: guide.standfirst,
    })),
  ]);
  return { photos, projects, written };
}
