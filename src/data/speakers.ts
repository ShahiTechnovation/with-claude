import type { Speaker } from './types';

/**
 * SPEAKERS — everyone who has spoken at a community event, from every city.
 * Rendered by `src/pages/speakers.astro`, in the order listed here.
 *
 * ── HOW TO ADD OR COMPLETE A SPEAKER ─────────────────────────────────────
 *
 *  1. Photo: put a square-ish JPG/PNG/WebP in `src/assets/speakers/`, named
 *     after the slug (`src/assets/speakers/aniket-sahu.jpg`), and set
 *     `image: 'speakers/aniket-sahu.jpg'`. It is cropped to a circle.
 *  2. `position`: their current role and organisation, in their own words.
 *  3. `linkedin`: the full https://www.linkedin.com/in/… URL.
 *  4. `eventSlugs`: the `slug` of each event in `src/data/events.ts` they
 *     spoke at. `tests/speakers-sponsors.test.ts` fails on a slug that does
 *     not exist, a non-LinkedIn URL or a photo key with no file behind it.
 *
 * Nothing is invented: leave a field out until the real value is known. A
 * missing photo shows initials, and a missing position or LinkedIn is not shown.
 */
export const speakers: Speaker[] = [
  {
    slug: 'aniket-sahu',
    name: 'Aniket Sahu',
    // TODO: position, linkedin, image
    eventSlugs: ['claude-code-workshop'],
  },
  {
    slug: 'vishal-kumar',
    name: 'Vishal Kumar',
    // TODO: position, linkedin, image
    eventSlugs: ['claude-code-workshop'],
  },
];
