import type { Speaker } from './types';

/**
 * SPEAKERS — everyone who has spoken at a community event, from every city.
 * Rendered by `src/pages/speakers.astro` as a grid of photo tiles, in the
 * order listed here.
 *
 * ── HOW TO ADD OR COMPLETE A SPEAKER ─────────────────────────────────────
 *
 *  1. Photo: put a square (or portrait) JPG/PNG/WebP in `src/assets/speakers/`,
 *     named after the slug (`src/assets/speakers/aniket-sahu.jpg`), and set
 *     `image: 'speakers/aniket-sahu.jpg'`. It is cropped to a square tile,
 *     centred near the top, so keep the face in the upper half.
 *  2. `company`: where they work now. `role`: their title there.
 *  3. `linkedin` / `x`: full profile URLs. Each shows as an icon on the tile.
 *  4. `eventSlugs`: the `slug` of each event in `src/data/events.ts` they
 *     spoke at. `tests/speakers-sponsors.test.ts` fails on a slug that does
 *     not exist, a link to the wrong site or a photo key with no file behind it.
 *
 * Nothing is invented: leave a field out until the real value is known. A
 * missing photo shows initials, and a missing company, role or link is not shown.
 */
export const speakers: Speaker[] = [
  {
    slug: 'aniket-sahu',
    name: 'Aniket Sahu',
    // TODO: company, role, linkedin, x, image
    eventSlugs: ['claude-code-workshop'],
  },
  {
    slug: 'vishal-kumar',
    name: 'Vishal Kumar',
    // TODO: company, role, linkedin, x, image
    eventSlugs: ['claude-code-workshop'],
  },
];
