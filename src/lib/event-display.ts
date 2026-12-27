import type { CommunityEvent } from '@/data/types';
import { feedEventAbout } from '../data/feed-event-about';

/**
 * WHAT THE PUBLIC RECORD CLEANS ON THE WAY OUT.
 *
 * A feed event is stored exactly as its organiser typed it into Luma. Two of
 * those habits read badly once the site prints the city as its own label:
 * a title that opens with the city again ("Bangalore | Claude Fable Build
 * Day"), and Luma's stand-in text sitting where a venue should be. Both are
 * cleaned here, at display, so the stored row stays what the source said.
 */

/**
 * What ingestion stores for an event with no public venue. Display replaces it
 * with the city (see `displayEvent`); it is shown only when the city is unknown.
 */
export const PRIVATE_VENUE_NAME = 'Venue shared with registrants';

/**
 * Luma's two ways of saying "registrants only": its stand-in sentence, and a
 * LOCATION that is nothing but the event's own link.
 */
const VENUE_PLACEHOLDER = /^(?:check event page for more details\.?|https?:\/\/\S+)$/i;

/**
 * True when there is no venue to name: an empty value, either of Luma's
 * placeholders, or the stand-in ingestion stored for one of them.
 */
export function isVenuePlaceholder(value: string | null | undefined): boolean {
  const venue = value?.trim();
  return !venue || venue === PRIVATE_VENUE_NAME || VENUE_PLACEHOLDER.test(venue);
}

/**
 * Other spellings of the SAME city, keyed by the name the record uses.
 *
 * Deliberately not the metro map in `src/server/events/india.ts`. That one
 * folds Thane into Mumbai and Gandhinagar into Ahmedabad, which is right for
 * deciding which city page an event belongs to and wrong here: a suburb in a
 * title is a real place the organiser chose to name, and it stays.
 */
const CITY_SPELLINGS: Record<string, string[]> = {
  ahmedabad: ['amdavad'],
  bengaluru: ['bangalore'],
  chennai: ['madras'],
  delhi: ['new delhi', 'delhi ncr', 'dilli'],
  gurugram: ['gurgaon'],
  kochi: ['cochin'],
  kolkata: ['calcutta'],
  mumbai: ['bombay'],
  mysuru: ['mysore'],
  puducherry: ['pondicherry'],
  pune: ['poona'],
  thiruvananthapuram: ['trivandrum'],
  vadodara: ['baroda'],
  visakhapatnam: ['vizag'],
};

const cityKey = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Drop a leading "<city> |" when it names the event's own city, and the other form a
 * feed title takes: "<name> <city> | Claude Workshop".
 *
 * Only the event's city, or another spelling of it, is removed: "Claude Code |
 * Build Day" has a pipe too, and that prefix is part of the name. The trailing form
 * needs "Claude" in what is left, so a place such as "Navi Mumbai" is not cut in two,
 * and is left alone after "in", "at", "of" or "for", where the city ends the phrase.
 */
export function stripCityPrefix(title: string, cityName: string | undefined): string {
  if (!cityName) return title;
  const city = cityKey(cityName);
  // Longest first, so "New Delhi" is taken whole before "Delhi".
  const spellings = [city, ...(CITY_SPELLINGS[city] ?? [])].sort((a, b) => b.length - a.length);

  const leading = /^([^|]{2,40})\|\s*(\S.*)$/.exec(title);
  if (leading && spellings.includes(cityKey(leading[1]))) return leading[2].trim();

  const trailing = /^([^|]+)\|\s*Claude Workshop\s*$/i.exec(title);
  if (!trailing) return title;
  const words = trailing[1].trim().split(/\s+/);
  for (const spelling of spellings) {
    const size = spelling.split(' ').length;
    const name = words.slice(0, -size);
    if (cityKey(words.slice(-size).join(' ')) !== spelling) continue;
    const rest = name.join(' ');
    if (/\bclaude\b/i.test(rest) && !/\b(in|at|of|for)$/i.test(rest)) return rest;
  }
  return title;
}

/**
 * A spaced dash keeps to the word before it ("Build Day\u00a0- Fable 5.1"), so a
 * wrapped heading never starts a line with "- Fable 5.1".
 */
export const keepDash = (title: string): string => title.replace(/ ([-–—]) /g, '\u00a0$1 ');

/**
 * What kind of event it is, for its poster and its stand-in About: its format, except that a
 * title naming a build day is one, whatever format the feed filed it under.
 */
export function eventKind(event: { format: string; title: string }): string {
  return /\bbuild[\s-]*day\b/i.test(event.title) ? 'build-day' : event.format;
}

const KIND_LABELS: Record<string, string> = {
  workshop: 'Workshop',
  meetup: 'Meetup',
  'impact-lab': 'Impact Lab',
  'build-day': 'Build Day',
  conversation: 'Conversation',
  hackathon: 'Hackathon',
  campus: 'Campus Event',
  demo: 'Demo',
};

/** The kind as a poster's type line ("Impact Lab"); none for `other` or an unknown format. */
export function kindLabel(kind: string): string | undefined {
  return Object.hasOwn(KIND_LABELS, kind) ? KIND_LABELS[kind] : undefined;
}

const KIND_NOUNS: Record<string, string> = {
  workshop: 'workshop',
  meetup: 'meetup',
  'impact-lab': 'Impact Lab',
  'build-day': 'build day',
  conversation: 'conversation',
  hackathon: 'hackathon',
  campus: 'campus event',
  demo: 'demo',
};

/** The kind inside a sentence ("a Claude Community build day"); `event` when there is no better word. */
export function kindNoun(kind: string): string {
  return Object.hasOwn(KIND_NOUNS, kind) ? KIND_NOUNS[kind] : 'event';
}

/** The line Luma's ICS feed opens every description with. */
const LUMA_LINK_LINE =
  /^Get up-to-date information at:\s*https?:\/\/(?:www\.)?(?:luma\.com|lu\.ma)\/\S*$/i;

const isLumaLinkLine = (line: string | undefined): boolean =>
  LUMA_LINK_LINE.test(line?.trim() ?? '');

const isAddressBlock = (block: string | undefined): boolean => /^Address:/i.test(block ?? '');

const isHostedByLine = (block: string | undefined): boolean =>
  /^Hosted by \S[^\n]*$/.test(block ?? '');

/**
 * The organiser's own words inside a Luma feed description, without the wrapper the feed puts
 * around them: the opening "Get up-to-date information at: <link>" line, the `Address:` block
 * and a "Hosted by …" line. Undefined when the wrapper is all there is.
 *
 * Only a text that OPENS with the link line is a wrapper; any other text, hand-written or not,
 * is returned exactly as it came.
 */
export function feedDescription(text: string | undefined): string | undefined {
  if (!text) return text;
  const lines = text.replace(/\r\n?/g, '\n').trimStart().split('\n');
  if (!isLumaLinkLine(lines[0])) return text;

  const blocks = lines
    .slice(1)
    .join('\n')
    .split(/\n[ \t]*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (isAddressBlock(blocks[0])) blocks.shift();
  if (isHostedByLine(blocks[0])) blocks.shift();
  if (isHostedByLine(blocks.at(-1))) blocks.pop();
  return blocks.join('\n\n') || undefined;
}

/** The event as the public record shows it. The same object when it is already clean. */
export function displayEvent(event: CommunityEvent, cityName: string | undefined): CommunityEvent {
  const title = keepDash(stripCityPrefix(event.title, cityName));
  const placeholder = isVenuePlaceholder(event.venue.name);
  if (title === event.title && !placeholder) return event;

  return {
    ...event,
    title,
    // A private venue is named by its city, as the curated record names one.
    // The pages print "Shared with confirmed registrants" beneath it, so a
    // name that said the same would say it twice.
    venue: placeholder
      ? { ...event.venue, name: cityName ?? PRIVATE_VENUE_NAME, private: true }
      : event.venue,
  };
}

/**
 * The place's own name, out of the full Indian postal address the feed writes as a venue:
 * "Peoples Auditorium, 7CXF+X56, …, Madhya Pradesh 462037, India". Any other text comes back as
 * it is, and so does an address that opens with a number, a map code, a floor, a unit or a
 * landmark instead of a name.
 */
export function venuePlace(name: string): string {
  const match = /^([^,\d+]+),(?:.*,)?\s*[^,]+\s\d{6},\s*India$/.exec(name);
  const place = match?.[1].trim();
  return place && !NOT_A_PLACE_NAME.test(place) ? place : name;
}

const NOT_A_PLACE_NAME =
  /\bfloor\b|^(shop|plot|flat|house no|unit|block|near|opp|opposite|behind)\b/i;

const sameText = (a: string, b: string) => cityKey(a) === cityKey(b);

/**
 * The summary a card, a search result or a meta tag may print: the event's own, unless it is
 * empty, the feed's wrapper (or just its link line), or only repeats the title (what the sync
 * stores when the feed has no text). Then, while the record has no description either, the text
 * held for that page in `feedEventAbout`; failing that, a sentence built only from the record's
 * own facts: "A Claude Community workshop in Bhopal."
 */
export function eventSummary(event: CommunityEvent, cityName: string): string {
  const summary = event.summary?.trim() ?? '';
  const repeatsTitle =
    sameText(summary, event.title) ||
    sameText(
      keepDash(stripCityPrefix(summary, cityName)),
      keepDash(stripCityPrefix(event.title, cityName)),
    );
  if (summary && feedDescription(summary) && !repeatsTitle) return event.summary;

  const described = feedDescription(event.description)?.trim();
  if (!described && Object.hasOwn(feedEventAbout, event.slug)) return feedEventAbout[event.slug];

  const noun = kindNoun(eventKind(event));
  return `A Claude Community ${noun}${cityName ? ` in ${cityName}` : ''}.`;
}

/**
 * The event page's About text, and the description meta tags and structured data carry. The
 * description, with Luma's wrapper stripped (`feedDescription`); with nothing left,
 * `eventSummary`. Hand-written text comes back exactly as it was written.
 */
export function eventAbout(event: CommunityEvent, cityName: string): string {
  const description = feedDescription(event.description);
  if (description?.trim()) return description;
  return eventSummary(event, cityName);
}

/**
 * Feed titles arrive as "Bhopal | Claude Code Build Day - Fable 5.1"; the city
 * renders separately. Cleaned by the archive's own rule, so a filter option
 * and the event page it leads to carry the same name.
 */
export function eventLabel(
  title: string,
  shortTitle: string | null,
  cityName: string | null,
): string {
  if (shortTitle?.trim()) return keepDash(shortTitle.trim());
  return keepDash(stripCityPrefix(title, cityName ?? undefined));
}
