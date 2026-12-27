/**
 * THE SYNCED DECEMBER PAGES.
 *
 * A person is named once among an event's hosts, a feed title that tags "<city> | Claude Workshop"
 * onto its end reads without it, and six events the sync stores with no description carry the
 * About text held in `feedEventAbout`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { feedEventAbout } from '../src/data/feed-event-about';
import { RecordSelectors } from '../src/data/selectors';
import { tsRecordSet } from '../src/data/source-ts';
import type { CommunityEvent, EventHostCredit, EventHostRoleName } from '../src/data/types';
import {
  displayEvent,
  eventAbout,
  eventSummary,
  stripCityPrefix,
  venuePlace,
} from '../src/lib/event-display';

const LINK_LINE = 'Get up-to-date information at: https://luma.com/claude-ybzi';
const BLOCK = `${LINK_LINE}\n\nAddress:\nCheck event page for more details.\n\nHosted by Aniket Sahu`;

const synced = (over: Partial<CommunityEvent> = {}): CommunityEvent => ({
  id: 'evt-synced',
  slug: 'bhopal-claude-code-for-developers-workshop',
  status: 'published',
  title: 'Bhopal | Claude Code for Developers Workshop',
  host: { credits: [] },
  format: 'workshop',
  citySlug: 'bhopal',
  date: '2026-12-25',
  startTime: '17:30',
  venue: { name: 'Venue shared with registrants', private: true },
  summary: LINK_LINE,
  description: BLOCK,
  free: true,
  ...over,
});

const credit = (role: EventHostRoleName): EventHostCredit => ({
  ambassadorSlug: 'aniket-sahu',
  role,
  source: role === 'primary_host' ? 'ingest' : 'manual',
  confidence: 1,
});

describe('a person is named once among the hosts', () => {
  const selectors = new RecordSelectors(tsRecordSet());
  const named = (host: CommunityEvent['host']) => {
    const hosts = selectors.namedHosts(synced({ host }));
    return [
      hosts.host?.name,
      ...hosts.credits.map(({ ambassador }) => ambassador.name),
      ...hosts.coHosts.map(({ name }) => name),
      ...hosts.organisations,
    ].filter(Boolean);
  };

  it.each<EventHostRoleName>(['organizer', 'co_host', 'partner'])(
    'the headline host is not listed again for a %s credit',
    (role) => {
      expect(
        named({ ambassadorSlug: 'aniket-sahu', credits: [credit('primary_host'), credit(role)] }),
      ).toEqual(['Aniket Sahu']);
    },
  );

  it('nor as a co-host or as an organisation of the same name', () => {
    expect(
      named({
        ambassadorSlug: 'aniket-sahu',
        credits: [credit('primary_host'), credit('organizer'), credit('co_host')],
        builderSlugs: ['aniket-sahu', 'vishal-kumar'],
        organisations: ['aniket  sahu', 'The Origin Guild'],
      }),
    ).toEqual(['Aniket Sahu', 'Vishal Kumar', 'The Origin Guild']);
  });

  it('every event in the repository keeps the hosts it listed before', () => {
    for (const event of selectors.publicEvents) {
      const hosts = selectors.namedHosts(event);
      expect(hosts.host, event.slug).toBe(selectors.hostAmbassador(event));
      expect(hosts.coHosts, event.slug).toEqual(selectors.coHostsOf(event));
      expect(hosts.organisations, event.slug).toEqual(event.host.organisations ?? []);
      expect(hosts.credits, event.slug).toEqual([]);
    }
  });

  it('the event page and the featured card both read that one list', () => {
    for (const file of ['src/pages/events/[slug].astro', 'src/components/EventFeature.astro']) {
      const source = readFileSync(file, 'utf8');
      expect(source).toContain('selectors.namedHosts(event)');
      expect(source).not.toMatch(/event\??\.host\.organisations|\.eventCredits\(|\.coHostsOf\(/);
    }
  });
});

describe('a city and "Claude Workshop" tagged onto the end of a title', () => {
  const tagged = 'Claude AI for Creators and Filmmakers Bhopal | Claude Workshop';

  it('are dropped for the event’s own city', () => {
    expect(stripCityPrefix(tagged, 'Bhopal')).toBe('Claude AI for Creators and Filmmakers');
    expect(displayEvent(synced({ title: tagged }), 'Bhopal').title).toBe(
      'Claude AI for Creators and Filmmakers',
    );
    expect(stripCityPrefix('Claude Night New  Delhi|claude workshop', 'Delhi')).toBe(
      'Claude Night',
    );
  });

  it.each([
    'Claude AI for Creators and Filmmakers Indore | Claude Workshop',
    'Claude AI for Creators and Filmmakers | Claude Workshop',
    'Claude for Founders in Bhopal | Claude Workshop',
    'Claude AI for Creators Bhopal | Claude Meetup',
    'Claude AI for Creators Bhopal | Claude Workshop for Teams',
    'San Diego | Claude x AI Tinkerers Meetup | Physical AI',
  ])('leave any other title alone: %s', (title) => {
    expect(stripCityPrefix(title, 'Bhopal')).toBe(title);
  });

  it('never cut a longer place name in two', () => {
    expect(stripCityPrefix('Navi Mumbai | Claude Workshop', 'Mumbai')).toBe(
      'Navi Mumbai | Claude Workshop',
    );
    expect(stripCityPrefix('Central London | Claude Workshop', 'London')).toBe(
      'Central London | Claude Workshop',
    );
  });
});

describe('About text for synced events with no description', () => {
  const slugs = [
    'bhopal-elevencreative-claude-build-workshop',
    'bhopal-claude-for-founders-meetup-and-workshop',
    'bhopal-claude-code-workshop-l5j0wisz',
    'bhopal-claude-code-build-day',
    'claude-ai-for-creators-and-filmmakers-bhopal-claude-workshop',
    'bhopal-claude-code-workshop-sezluyqa',
  ];

  it('is held for exactly the six December events', () => {
    expect(Object.keys(feedEventAbout).sort()).toEqual([...slugs].sort());
  });

  it.each(slugs)('reaches the card, the link preview and structured data: %s', (slug) => {
    for (const event of [synced({ slug }), synced({ slug, description: undefined, summary: '' })]) {
      expect(eventSummary(event, 'Bhopal')).toBe(feedEventAbout[slug]);
      expect(eventAbout(event, 'Bhopal')).toBe(feedEventAbout[slug]);
    }
  });

  it('gives way to text the record holds', () => {
    const slug = slugs[0];
    const summary = 'Written in the admin.';
    expect(eventSummary(synced({ slug, summary }), 'Bhopal')).toBe(summary);
    expect(eventAbout(synced({ slug, summary }), 'Bhopal')).toBe(summary);

    const described = synced({ slug, description: `${BLOCK}\n\nBring a laptop.` });
    expect(eventAbout(described, 'Bhopal')).toBe('Bring a laptop.');
    expect(eventSummary(described, 'Bhopal')).toBe('A Claude Community workshop in Bhopal.');
  });

  it('leaves every other event as it read, and names no Build Day participant', () => {
    expect(eventAbout(synced(), 'Bhopal')).toBe('A Claude Community workshop in Bhopal.');
    for (const event of tsRecordSet().events)
      expect(Object.hasOwn(feedEventAbout, event.slug), event.slug).toBe(false);
    expect(feedEventAbout['bhopal-claude-code-build-day']).not.toMatch(
      /Ayush|Harsh|Pratik|Shreyansh/,
    );
  });
});

describe('a synced venue names the place, not the postal address', () => {
  const full =
    'Peoples Auditorium, 7CXF+X56, Peoples Campus, Bhanpur, Bhopal, Madhya Pradesh 462037, India';
  const selectors = new RecordSelectors(tsRecordSet());
  const label = (venue: CommunityEvent['venue']) => selectors.venueLabel(synced({ venue }));

  it('on the page, while the record keeps the address for structured data', () => {
    const event = synced({ venue: { name: full, private: false } });
    expect(selectors.venueLabel(event)).toBe('Peoples Auditorium');
    expect(displayEvent(event, 'Bhopal').venue.name).toBe(full);
    expect(readFileSync('src/pages/events/[slug].astro', 'utf8')).toContain(
      'name: event.venue.name,',
    );
  });

  it.each([
    'Starbucks, DB Mall',
    'Peoples Auditorium',
    'Poppin’ Deli, 265, E-2, Arera Colony, Bhopal',
    '265, E-2, Arera Colony, Bhopal, Madhya Pradesh 462016, India',
    '7CXF+X56, Bhanpur, Bhopal, Madhya Pradesh 462037, India',
    'CXQF+XG Bhanpur, Bhopal, Madhya Pradesh 462037, India',
    'Second Floor, MP Nagar, Bhopal, Madhya Pradesh 462011, India',
    'Near DB Mall, Arera Hills, Bhopal, Madhya Pradesh 462011, India',
    'Moscone Center, 747 Howard St, San Francisco, CA 94103, USA',
  ])('leaves any other venue text alone: %s', (name) => {
    expect(venuePlace(name)).toBe(name);
  });

  it('says nothing for a private venue, or an address that is only the city', () => {
    expect(label({ name: full, private: true })).toBeUndefined();
    expect(label({ name: 'Bhopal, Madhya Pradesh 462001, India' })).toBeUndefined();
  });

  it('every hand-added venue reads as it did', () => {
    for (const event of selectors.publicEvents)
      expect(venuePlace(event.venue.name), event.slug).toBe(event.venue.name);
  });
});
