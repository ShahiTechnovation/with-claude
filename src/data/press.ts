/**
 * THE NIGHT BHOPAL TRENDED ON X — one story, told on the Claude Community
 * Bhopal blog, linked from `/community/` and from the Build Day it led to.
 *
 * Every figure here is quoted from that post and credited to it on the page,
 * with the date it was counted. The X headline is quoted word for word. Do not
 * add a claim the post does not make: in particular, the post's own answer to
 * "why Bhopal" is that the local chapter had an event on the calendar, not that
 * anyone picked the city.
 */
export const bhopalTrend = {
  title: 'The night Bhopal trended on X',
  url: 'https://claude-community-bhopal.netlify.app/blog/fable-5-1-build-days-bhopal/',
  source: 'Claude Community Bhopal blog',
  /** When it happened (the announcement and the trend). */
  date: '2026-09-11',
  /** The Build Day that came out of it: the event page links here too. */
  eventSlug: 'claude-code-build-day-fable',
  /** A real photo from that Build Day: the "We went Viral on Twitter" slide. */
  image: 'events/vol12-2.jpg',
  imageAlt:
    'A speaker on stage beside a slide headed We went Viral on Twitter, showing the X headline about the Fable 5.1 Buildathons with a Bhopal spotlight',
  /** X's trend headline, verbatim. */
  headline: 'Anthropic’s Fable 5.1 Buildathons Launch Globally with Bhopal Spotlight in India',
  /** As the post counted them, updated 16 September 2026. */
  countedOn: '16 September 2026',
  stats: [
    { value: '4,776', label: 'posts in the trend' },
    { value: '2.1M', label: 'views on the announcement' },
    { value: '5.1K', label: 'likes' },
  ],
} as const;
