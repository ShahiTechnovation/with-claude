/**
 * A FEED EVENT'S TEXT NEVER REPEATS ITS TITLE OR PRINTS LUMA'S BLOCK.
 *
 * The Luma feed has no description of its own: its generated block is stored as the description and
 * its first line as the summary (today's rows), and once the sync is repaired the row has no
 * description and a summary equal to the title. The card, the meta tags, the structured data and
 * the search result read the same text through `eventSummary()` and `eventAbout()` and must show a
 * sentence from the record in both shapes, while hand-written text is printed exactly as written.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { events } from '../src/data/events';
import { RecordSelectors } from '../src/data/selectors';
import { tsRecordSet } from '../src/data/source-ts';
import type { CommunityEvent } from '../src/data/types';
import { eventAbout, eventSummary } from '../src/lib/event-display';
import { buildSearchIndex } from '../src/lib/search';

const LUMA_WORDS =
  /Get up-to-date information at|Check event page for more details|Address:|Hosted by/;
const SENTENCE = 'A Claude Community workshop in Bhopal.';
const BLOCK =
  'Get up-to-date information at: https://luma.com/claude-064n\n\nAddress:\nCheck event page for more details.\n\nHosted by Aniket Sahu';
const LINK_LINE = 'Get up-to-date information at: https://luma.com/claude-064n';

const feedEvent = (over: Partial<CommunityEvent> = {}): CommunityEvent => ({
  id: 'evt-feed',
  slug: 'bhopal-claude-code-workshop-l5j0wisz',
  status: 'published',
  title: 'Bhopal | Claude Code Workshop',
  host: { credits: [] },
  format: 'workshop',
  citySlug: 'bhopal',
  date: '2026-12-16',
  startTime: '17:00',
  venue: { name: 'Venue shared with registrants', private: true },
  summary: LINK_LINE,
  description: BLOCK,
  free: true,
  ...over,
});

const today = feedEvent();
const repaired = feedEvent({ description: undefined, summary: 'Bhopal | Claude Code Workshop' });
const repairedShownTitle = feedEvent({
  description: undefined,
  title: 'Claude Code Workshop',
  summary: 'Bhopal | Claude Code Workshop',
});
const wholeBlock = feedEvent({ summary: BLOCK });

describe('a feed event in either shape', () => {
  it.each([
    ['today: block as description, its link line as summary', today],
    ['today: the whole block as the summary', wholeBlock],
    ['repaired: no description, summary equal to the title', repaired],
    ['repaired, title already shown without its city', repairedShownTitle],
  ])('prints a sentence from the record, not the title or the block (%s)', (_name, event) => {
    for (const text of [eventSummary(event, 'Bhopal'), eventAbout(event, 'Bhopal')]) {
      expect(text).toBe(SENTENCE);
      expect(text).not.toMatch(LUMA_WORDS);
      expect(text).not.toBe(event.title);
    }
  });

  it('keeps the organiser’s words in the description, and a real summary on the card', () => {
    const organiser = feedEvent({ description: `${BLOCK}\n\nBring a laptop.` });
    expect(eventAbout(organiser, 'Bhopal')).toBe('Bring a laptop.');
    expect(eventSummary(organiser, 'Bhopal')).toBe(SENTENCE);

    const summary = 'A hands-on Claude Code evening for CA students.';
    expect(eventSummary(feedEvent({ summary }), 'Bhopal')).toBe(summary);
    expect(eventAbout(feedEvent({ description: undefined, summary }), 'Bhopal')).toBe(summary);
  });
});

describe('hand-written text is printed exactly as written', () => {
  it('every curated event reads back its own summary and description', () => {
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      const city = tsRecordSet().cities.find((c) => c.slug === event.citySlug)?.name ?? '';
      expect(eventSummary(event, city), event.slug).toBe(event.summary);
      expect(eventAbout(event, city), event.slug).toBe(event.description ?? event.summary);
    }
  });
});

describe('the search index', () => {
  const rs = tsRecordSet();
  const selectors = new RecordSelectors({
    ...rs,
    events: [...rs.events, today, { ...repaired, id: 'evt-repaired', slug: 'bhopal-repaired' }],
  });
  const index = buildSearchIndex(selectors, new Date('2026-12-14T12:00:00+05:30'));
  const record = (slug: string) => index.find((r) => r.id === `event:${slug}`)!;

  it('shows a feed event’s sentence, never its title or the block, in both shapes', () => {
    for (const slug of [today.slug, 'bhopal-repaired']) {
      const { summary, title } = record(slug);
      expect(summary).toBe(SENTENCE);
      expect(summary).not.toBe(title);
      expect(summary).not.toMatch(LUMA_WORDS);
    }
  });

  it('shows a curated event’s own summary', () => {
    for (const event of rs.events) {
      expect(record(event.slug)?.summary, event.slug).toBe(event.summary);
    }
  });
});

describe('the pages read the text through the helpers', () => {
  const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  const raw = /event\.summary\b|event\.description \?\? event\.summary/;

  it('the featured card, the event page head, the home structured data and search never read the raw summary', () => {
    const feature = read('src/components/EventFeature.astro');
    expect(feature).toContain('eventSummary(event, city)');
    const page = read('src/pages/events/[slug].astro');
    expect(page).toContain('description: eventAbout(event, selectors.cityName(event.citySlug)),');
    expect(page).toMatch(/Register for \$\{event\.title\}: \$\{eventAbout\(event, /);
    const home = read('src/pages/index.astro');
    expect(home).toContain('description: eventAbout(event, selectors.cityName(event.citySlug)),');
    for (const source of [feature, page, home]) expect(source).not.toMatch(raw);
    expect(read('src/lib/search.ts')).toContain('summary: eventSummary(event, ');
  });
});
