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
 * Companies and roles were taken from each speaker's LinkedIn profile in
 * December 2026.
 *
 * PLACEHOLDER (to be replaced before launch): `PLACEHOLDER.x` stands in for X
 * profiles not collected yet; its icon goes to the X home page. Search this
 * file for `PLACEHOLDER` to find what is left. A speaker with
 * `placeholder: true` is drawn as a silhouette stand-in.
 */
const PLACEHOLDER = {
  x: 'https://x.com/',
} as const;

export const speakers: Speaker[] = [
  {
    slug: 'aniket-sahu',
    name: 'Aniket Sahu',
    company: 'The Origin Guild',
    role: 'Founder',
    linkedin: 'https://www.linkedin.com/in/aniketsahu115/',
    x: PLACEHOLDER.x,
    image: 'speakers/aniket-sahu.png',
    eventSlugs: ['claude-code-workshop'],
  },
  {
    slug: 'vishal-kumar',
    name: 'Vishal Kumar',
    company: 'The Origin Guild',
    role: 'AI Engineer & Developer Relations',
    linkedin: 'https://www.linkedin.com/in/vishal4743/',
    x: PLACEHOLDER.x,
    image: 'speakers/vishal-kumar.png',
    eventSlugs: ['claude-code-workshop'],
  },
  {
    slug: 'arun-pratap-singh-chandel',
    name: 'Arun Pratap Singh Chandel',
    company: 'The Origin Guild',
    role: 'Co-founder',
    linkedin: 'https://www.linkedin.com/in/arun-pratap-singh-chandel-7aa101259/',
    x: PLACEHOLDER.x,
    image: 'speakers/arun-pratap-singh-chandel.png',
    eventSlugs: [],
  },
  {
    slug: 'rahul-sharma',
    name: 'Rahul Sharma',
    company: 'Turing',
    role: 'AI Architect',
    linkedin: 'https://www.linkedin.com/in/raooll/',
    x: PLACEHOLDER.x,
    image: 'speakers/rahul-sharma.jpeg',
    eventSlugs: [],
  },
  {
    slug: 'aayushi-jain',
    name: 'Aayushi Jain',
    company: 'ZeroSwap Labs',
    role: 'Founder',
    linkedin: 'https://www.linkedin.com/in/a17jain/',
    x: PLACEHOLDER.x,
    image: 'speakers/aayushi-jain.jpeg',
    eventSlugs: [],
  },
  {
    slug: 'aishwarya-murali',
    name: 'Aishwarya Murali',
    company: 'X8 Studio',
    role: 'Founder',
    linkedin: 'https://www.linkedin.com/in/rudrakanya/',
    x: PLACEHOLDER.x,
    image: 'speakers/aishwarya-murali.jpeg',
    eventSlugs: [],
  },
  {
    slug: 'aviraj-khare',
    name: 'Aviraj Khare',
    company: 'Enrich Labs',
    role: 'Full Stack Developer',
    linkedin: 'https://www.linkedin.com/in/avirajkhare00/',
    x: PLACEHOLDER.x,
    image: 'speakers/aviraj-khare.png',
    // Demonstrated an agent build at the Claude Code Workshop (see its event description).
    eventSlugs: ['claude-code-workshop'],
  },
  {
    slug: 'laksh-sadhwani',
    name: 'Laksh Sadhwani',
    role: 'Engineer',
    linkedin: 'https://www.linkedin.com/in/sadhwanilaksh/',
    x: PLACEHOLDER.x,
    image: 'speakers/laksh-sadhwani.png',
    eventSlugs: [],
  },
  {
    slug: 'prakhar-tripathi',
    name: 'Prakhar Tripathi',
    company: 'X8 Studio',
    role: 'Co-founder',
    linkedin: 'https://www.linkedin.com/in/prakhar-tripathi-34953a18b/',
    x: PLACEHOLDER.x,
    image: 'speakers/prakhar-tripathi.png',
    eventSlugs: [],
  },
  {
    slug: 'siddharth-rajput',
    name: 'Siddharth Rajput',
    company: 'ServiceNow',
    role: 'Staff Security Engineer',
    linkedin: 'https://www.linkedin.com/in/siddharthrajput09/',
    x: PLACEHOLDER.x,
    image: 'speakers/siddharth-rajput.jpeg',
    eventSlugs: [],
  },
];
