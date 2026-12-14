/**
 * LUMA'S WRAPPER IS NOT AN ABOUT. A feed event's description is the ICS feed's own wrapper
 * ("Get up-to-date information at: <link>", an `Address:` block, "Hosted by …") and its summary
 * is that first line, so the event page's About printed it. eventAbout() drops the wrapper and
 * keeps whatever the organiser wrote; with nothing left it uses a real summary, else a sentence
 * made of the record's facts. Hand-written text is never touched, and displayEvent() (cards,
 * search, meta, JSON-LD) is deliberately left alone: the source is being fixed.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { events } from '../src/data/events';
import type { CommunityEvent } from '../src/data/types';
import { displayEvent, eventAbout, feedDescription } from '../src/lib/event-display';
import { parseIcs } from '../src/server/events/ics';
import { normalizeLumaIcsEvent } from '../src/server/events/luma';

const sample = parseIcs(readFileSync('luma-sample.ics', 'utf8'))
  .events.map(normalizeLumaIcsEvent)
  .flatMap((e) => (e?.description ? [e.description] : []));

const WRAPPER_WORDS =
  /Get up-to-date information at|Check event page for more details|Address:|Hosted by/;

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
  summary: 'Get up-to-date information at: https://luma.com/claude-064n',
  description:
    'Get up-to-date information at: https://luma.com/claude-064n\n\nAddress:\nCheck event page for more details.\n\nHosted by Aniket Sahu',
  free: true,
  ...over,
});

describe('feedDescription', () => {
  it('reduces every wrapper in luma-sample.ics to nothing', () => {
    expect(sample.length).toBeGreaterThan(300);
    const left = sample.filter((text) => feedDescription(text) !== undefined);
    expect(left).toEqual([]);
  });

  it('drops a venue Address block, "Check event page…", and "& 3 others" host lines', () => {
    const forms = [
      'Get up-to-date information at: https://luma.com/claudecode-zurich\n\nAddress:\nBahnhofstrasse 75\nEntrance next to Massimo Dutti\nZürich, Zürich\nSwitzerland\n\nHosted by Nile Holmes',
      'Get up-to-date information at: https://luma.com/rh6y6y9p\n\nAddress:\nCheck event page for more details.\n\nHosted by Hakkei Sekine',
      'Get up-to-date information at: https://luma.com/ef0pvxwj\n\nAddress:\n108 Wickham St\nFortitude Valley, Queensland\nAustralia\n\nHosted by Austin Wilshire & 3 others',
      'Get up-to-date information at: https://lu.ma/abc123\n\nAddress:\nMP Nagar\nBhopal, Madhya Pradesh\nIndia\n\nHosted by Aniket Sahu',
      'Get up-to-date information at: https://lu.ma/abc123\r\n\r\nHosted by Aniket Sahu',
      'Get up-to-date information at: https://luma.com/claude-4582',
    ];
    for (const form of forms) {
      expect(feedDescription(form), form).toBeUndefined();
    }
  });

  it('keeps the organiser’s own words after the wrapper', () => {
    const text =
      'Get up-to-date information at: https://lu.ma/claude-bhopal\n\nAddress:\nMP Nagar\nBhopal\n\nHosted by Aniket Sahu\n\nBring a laptop with Claude Code installed.\n\nWe will build a small app together.';
    expect(feedDescription(text)).toBe(
      'Bring a laptop with Claude Code installed.\n\nWe will build a small app together.',
    );
    expect(
      feedDescription(
        'Get up-to-date information at: https://luma.com/x\n\nAddress:\nMP Nagar\n\nBring a laptop.\n\nHosted by Aniket Sahu',
      ),
    ).toBe('Bring a laptop.');
  });

  it('leaves a text that is not the wrapper byte-identical', () => {
    const texts = [
      'Hosted by Aniket Sahu',
      'Address:\nMP Nagar, Bhopal\n\nHosted by Aniket Sahu',
      'Details at https://luma.com/claude-064n\n\nHosted by Aniket Sahu',
      'A hands-on evening.\n\nGet up-to-date information at: https://luma.com/claude-064n',
      'Get up-to-date information at: https://example.com/not-luma\n\nHosted by Someone',
      '  Two spaces first.\r\n',
    ];
    for (const text of texts) expect(feedDescription(text)).toBe(text);
    expect(feedDescription(undefined)).toBeUndefined();
    expect(feedDescription('')).toBe('');
  });
});

describe('eventAbout', () => {
  it('reads the stand-in for a wrapper-only feed event, a page never seen before included', () => {
    for (const description of sample.slice(0, 40)) {
      const about = eventAbout(
        feedEvent({ slug: 'bhopal-claude-code-workshop-new', description }),
        'Bhopal',
      );
      expect(about).toBe('A Claude Community workshop in Bhopal.');
      expect(about).not.toMatch(WRAPPER_WORDS);
    }
    expect(eventAbout(feedEvent(), 'Bhopal')).toBe('A Claude Community workshop in Bhopal.');
  });

  it('reads the stand-in for the repaired shape: no description, summary equal to the title', () => {
    const repaired = (over: Partial<CommunityEvent>) =>
      feedEvent({ description: undefined, ...over });
    expect(eventAbout(repaired({ summary: 'Bhopal | Claude Code Workshop' }), 'Bhopal')).toBe(
      'A Claude Community workshop in Bhopal.',
    );
    // The page passes the displayed event, whose title has lost its "City |" prefix.
    expect(
      eventAbout(
        repaired({ title: 'Claude Code Workshop', summary: 'Bhopal | Claude Code Workshop' }),
        'Bhopal',
      ),
    ).toBe('A Claude Community workshop in Bhopal.');
    expect(
      eventAbout(
        repaired({
          title: 'Claude Community Bhopal\u00a0- Year End Meetup',
          format: 'meetup',
          summary: 'Claude Community Bhopal - Year End Meetup',
        }),
        'Bhopal',
      ),
    ).toBe('A Claude Community meetup in Bhopal.');
    expect(eventAbout(repaired({ summary: '' }), 'Indore')).toBe(
      'A Claude Community workshop in Indore.',
    );
  });

  it('names the kind in the stand-in, build day from the title', () => {
    const cases: Array<[Partial<CommunityEvent>, string]> = [
      [{ format: 'meetup', title: 'Claude Community Bhopal - Year End Meetup' }, 'meetup'],
      [{ format: 'impact-lab', title: 'Claude Impact Lab' }, 'Impact Lab'],
      [{ format: 'workshop', title: 'Bhopal | Claude Code Build Day - Fable 5.1' }, 'build day'],
      [{ format: 'conversation', title: 'Claude Conversation' }, 'conversation'],
      [{ format: 'hackathon', title: 'Claude Hackathon' }, 'hackathon'],
      [{ format: 'campus', title: 'Claude on Campus' }, 'campus event'],
      [{ format: 'demo', title: 'Claude Demo' }, 'demo'],
      [{ format: 'other', title: 'Claude Evening' }, 'event'],
    ];
    for (const [over, noun] of cases) {
      expect(eventAbout(feedEvent(over), 'Pune')).toBe(`A Claude Community ${noun} in Pune.`);
    }
  });

  it('keeps the organiser’s words after the wrapper', () => {
    const about = eventAbout(
      feedEvent({
        description:
          'Get up-to-date information at: https://lu.ma/claude-064n\n\nAddress:\nCheck event page for more details.\n\nHosted by Aniket Sahu & 3 others\n\nBring a laptop.\nWe start at five.',
      }),
      'Bhopal',
    );
    expect(about).toBe('Bring a laptop.\nWe start at five.');
  });

  it('uses a real summary when there is no description', () => {
    const summary = 'A hands-on Claude Code evening for CA students.';
    expect(eventAbout(feedEvent({ description: undefined, summary }), 'Bhopal')).toBe(summary);
    expect(eventAbout(feedEvent({ summary }), 'Bhopal')).toBe(summary);
  });

  it('returns a hand-written description byte-identical', () => {
    const description = 'Our own words.\n\nHosted by Aniket Sahu';
    expect(eventAbout(feedEvent({ description, summary: 'One line.' }), 'Bhopal')).toBe(
      description,
    );
    for (const event of events.filter((e) => e.description)) {
      expect(eventAbout(event, 'Bhopal'), event.slug).toBe(event.description);
    }
  });
});

describe('displayEvent is not part of this guard', () => {
  it('leaves a feed event’s summary and description as stored', () => {
    const event = feedEvent();
    const shown = displayEvent(event, 'Bhopal');
    expect(shown.summary).toBe(event.summary);
    expect(shown.description).toBe(event.description);
  });
});
