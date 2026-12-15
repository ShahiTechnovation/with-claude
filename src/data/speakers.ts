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
 *
 * PLACEHOLDERS (all to be replaced before launch):
 *
 *  · `PLACEHOLDER.company`, `.role`, `.linkedin` and `.x` stand in for details
 *    not collected yet, so every tile shows its company, role and both icons.
 *    The links go to the LinkedIn and X home pages. Swap each for the real
 *    value; search this file for `PLACEHOLDER` to find what is left.
 *  · The entries marked `placeholder: true` at the end only hold the grid's
 *    shape. Each shows a silhouette. Replace one with a real speaker for each
 *    person you add, and delete the rest.
 */
const PLACEHOLDER = {
  company: 'Company',
  role: 'Role',
  linkedin: 'https://www.linkedin.com/',
  x: 'https://x.com/',
} as const;

const placeholder = (n: number): Speaker => ({
  slug: `placeholder-${n}`,
  name: 'Speaker name',
  ...PLACEHOLDER,
  eventSlugs: [],
  placeholder: true,
});

export const speakers: Speaker[] = [
  {
    slug: 'aniket-sahu',
    name: 'Aniket Sahu',
    company: PLACEHOLDER.company,
    role: PLACEHOLDER.role,
    linkedin: PLACEHOLDER.linkedin,
    x: PLACEHOLDER.x,
    // image: 'speakers/aniket-sahu.jpg',
    eventSlugs: ['claude-code-workshop'],
  },
  {
    slug: 'vishal-kumar',
    name: 'Vishal Kumar',
    company: PLACEHOLDER.company,
    role: PLACEHOLDER.role,
    linkedin: PLACEHOLDER.linkedin,
    x: PLACEHOLDER.x,
    // image: 'speakers/vishal-kumar.jpg',
    eventSlugs: ['claude-code-workshop'],
  },

  // TODO: replace these with real speakers, then delete what is left.
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(placeholder),
];
