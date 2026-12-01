import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';
import { parseIcs, parseIcsDate, unescapeText, unfold } from '../src/server/events/ics';
import { classifyIndia, nearestIndianCity } from '../src/server/events/india';
import {
  LumaIcsSource,
  normalizeLumaIcsEvent,
  lumaExternalId,
  parseGeo,
  lumaIcsUrl,
} from '../src/server/events/luma';
import { ManualEventSource } from '../src/server/events/registry';
import { fingerprint, inferFormat, syncSource } from '../src/server/events/sync';
import { withAttribution } from '../src/lib/attribution';
import { isRegistrationOpen } from '../src/lib/status';
import { loadRecordSet } from '../src/data/source-db';
import type { NormalizedEvent } from '../src/server/events/source';

/**
 * EVENT INGESTION, TESTED AGAINST THE REAL FEED AND A REAL DATABASE.
 *
 * `luma-sample.ics` is a capture of the live Claude Community calendar (317
 * events, fetched 2026-09-13). It is committed deliberately: the parser's two
 * hard parts — line unfolding and the URL-only venue case — were both
 * discovered from real data and neither would be exercised by a hand-written
 * fixture, because a hand-written fixture is written by whoever also wrote the
 * parser and shares its assumptions.
 *
 * The database assertions run on PGlite, so the constraints doing the
 * idempotency work are the real PostgreSQL ones.
 */
const SAMPLE = new URL('../luma-sample.ics', import.meta.url);

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase();
}, 60_000);

afterAll(async () => {
  await db?.$close();
});

/** The atlas cities the sync resolves against. */
async function seedCities(): Promise<void> {
  await db.insert(schema.cities).values([
    {
      slug: 'bhopal',
      name: 'Bhopal',
      region: 'Madhya Pradesh',
      lat: 23.2599,
      lon: 77.4126,
      blurb: 'Where it started.',
    },
    {
      slug: 'mumbai',
      name: 'Mumbai',
      region: 'Maharashtra',
      lat: 19.076,
      lon: 72.8777,
      blurb: 'On the coast.',
    },
    {
      slug: 'bengaluru',
      name: 'Bengaluru',
      region: 'Karnataka',
      lat: 12.9716,
      lon: 77.5946,
      blurb: 'On the plateau.',
    },
  ]);
}

function event(overrides: Partial<NormalizedEvent> = {}): NormalizedEvent {
  return {
    externalId: 'evt-test-1',
    title: 'Bhopal | Claude Code Build Day',
    startsAt: new Date('2026-12-01T04:30:00Z'),
    location: 'Bhopal, Madhya Pradesh, India',
    latitude: 23.2599,
    longitude: 77.4126,
    registrationUrl: 'https://luma.com/example',
    ...overrides,
  };
}

describe('the ICS parser', () => {
  it('unfolds continuation lines before reading properties', () => {
    /**
     * The exact failure this guards: without unfolding, `LOCATION` is
     * invisible — it reads as an unknown property and the address is lost from
     * all 317 events in the live feed.
     *
     * Note that the leading space is CONSUMED, not preserved. Per RFC 5545
     * §3.1 the single space after the line break is part of the folding rather
     * than part of the value, so a producer that wants a space encodes it
     * before the break. Luma folds mid-token and relies on exactly this.
     */
    const folded = 'BEGIN:VEVENT\r\nLOCATION:Bahnhofstrasse 75, 80\r\n 01 Zürich\r\nEND:VEVENT';
    expect(unfold(folded)).toContain('LOCATION:Bahnhofstrasse 75, 8001 Zürich');
  });

  it('unescapes in one pass, so an escaped backslash is not re-read', () => {
    expect(unescapeText('a\\nb')).toBe('a\nb');
    expect(unescapeText('a\\,b')).toBe('a,b');
    // The ordering bug: chained replaces turn this into a newline.
    expect(unescapeText('a\\\\nb')).toBe('a\\nb');
  });

  it('does not split a parameter on a colon inside a quoted value', () => {
    const calendar = parseIcs(
      'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:evt-1\nSUMMARY:X\nDTSTART:20260101T000000Z\nORGANIZER;CN="A: B":MAILTO:a@b.c\nEND:VEVENT\nEND:VCALENDAR',
    );
    expect(calendar.events[0].ORGANIZER.params.CN).toBe('A: B');
    expect(calendar.events[0].ORGANIZER.value).toBe('MAILTO:a@b.c');
  });

  it('ignores properties belonging to a nested component', () => {
    const calendar = parseIcs(
      'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:evt-1\nDTSTART:20260101T000000Z\nSUMMARY:Real\nBEGIN:VALARM\nSUMMARY:Alarm\nEND:VALARM\nEND:VEVENT\nEND:VCALENDAR',
    );
    expect(calendar.events).toHaveLength(1);
    expect(calendar.events[0].SUMMARY.value).toBe('Real');
  });

  it('reads the three date forms and flags what it could not resolve', () => {
    expect(parseIcsDate({ value: '20251009T161500Z', params: {} })).toMatchObject({
      utc: true,
      dateOnly: false,
    });
    expect(parseIcsDate({ value: '20251009', params: {} })).toMatchObject({ dateOnly: true });
    expect(
      parseIcsDate({ value: '20251009T161500', params: { TZID: 'Asia/Kolkata' } }),
    ).toMatchObject({
      utc: false,
      zone: 'Asia/Kolkata',
    });
    expect(parseIcsDate({ value: 'nonsense', params: {} })).toBeNull();
  });

  it('reads a TZID or floating time on its own wall clock, not as UTC', () => {
    const at = (value: string, params: Record<string, string>) =>
      parseIcsDate({ value, params })?.date.toISOString();
    // 18:00 in Kolkata is 12:30 UTC. Read as UTC it would render as 23:30 IST.
    expect(at('20260912T180000', { TZID: 'Asia/Kolkata' })).toBe('2026-09-12T12:30:00.000Z');
    expect(at('20260701T180000', { TZID: 'America/New_York' })).toBe('2026-07-01T22:00:00.000Z');
    expect(at('20260112T180000', { TZID: 'America/New_York' })).toBe('2026-01-12T23:00:00.000Z');
    // Floating: no Z and no TZID is read as IST, without claiming a zone.
    expect(at('20260912T180000', {})).toBe('2026-09-12T12:30:00.000Z');
    expect(parseIcsDate({ value: '20260912T180000', params: {} })?.zone).toBeUndefined();
    // A date is the whole day in IST, so it starts at midnight IST rather than 05:30.
    expect(at('20261205', {})).toBe('2026-12-04T18:30:00.000Z');
    // A TZID Intl does not know reads like a floating time: IST, claiming no zone.
    for (const TZID of [
      'India Standard Time',
      'GMT+05:30',
      '/mozilla.org/20050126_1/Asia/Kolkata',
    ]) {
      expect(at('20260912T180000', { TZID }), TZID).toBe('2026-09-12T12:30:00.000Z');
      expect(
        parseIcsDate({ value: '20260912T180000', params: { TZID } })?.zone,
        TZID,
      ).toBeUndefined();
    }
  });

  it('parses the live 317-event feed without losing a location or a date', () => {
    const calendar = parseIcs(readFileSync(SAMPLE, 'utf8'));
    expect(calendar.name).toBe('Claude Community Events');
    expect(calendar.events.length).toBeGreaterThan(300);
    // Both were zero before unfolding was applied first.
    const withLocation = calendar.events.filter((e) => e.LOCATION).length;
    expect(withLocation).toBe(calendar.events.length);
    const normalized = calendar.events.map(normalizeLumaIcsEvent);
    expect(normalized.every(Boolean)).toBe(true);
  });
});

describe('the India filter', () => {
  it('accepts an explicit country', () => {
    const verdict = classifyIndia({ location: 'Koramangala, Bengaluru, Karnataka, India' });
    expect(verdict.inIndia).toBe(true);
    expect(verdict.city).toBe('Bengaluru');
  });

  it('rejects a foreign country even when an Indian city name appears', () => {
    // The real trap: `Hyderabad House` is a restaurant in Washington.
    const verdict = classifyIndia({ location: 'Hyderabad House, Washington, United States' });
    expect(verdict.inIndia).toBe(false);
    expect(verdict).toMatchObject({ reason: 'foreign-country' });
  });

  it('rejects coordinates outside India', () => {
    const verdict = classifyIndia({
      location: 'Bahnhofstrasse 75, 8001 Zürich, Switzerland',
      latitude: 47.37,
      longitude: 8.53,
    });
    expect(verdict.inIndia).toBe(false);
  });

  it('accepts coordinates near a known Indian city when the address is a bare URL', () => {
    /**
     * THE REGRESSION THIS FILE EXISTS FOR.
     *
     * Eleven real Indian events — three in Bhopal — publish no address at all,
     * only `LOCATION: https://luma.com/event/evt-…`, because the venue goes to
     * registrants. Scored on a bounding box they sat below the publish
     * threshold and went to review, which silently emptied the most active
     * chapter out of the directory.
     */
    const verdict = classifyIndia({
      location: 'https://luma.com/event/evt-IcKOSAOGP6GAeEX',
      latitude: 23.266962370695772,
      longitude: 77.4572836601048,
    });
    expect(verdict.inIndia).toBe(true);
    expect(verdict.confidence).toBe(100);
    expect(verdict.city).toBe('Bhopal');
  });

  it('does not treat the bounding box alone as conclusive', () => {
    // Kathmandu: inside the box around India, not in India, not near a city
    // we know. Must corroborate, never decide.
    const verdict = classifyIndia({ location: 'Somewhere', latitude: 27.7172, longitude: 85.324 });
    expect(verdict.inIndia).toBe(false);
  });

  it('holds an online event for review rather than publishing or dropping it', () => {
    const verdict = classifyIndia({ location: undefined });
    expect(verdict).toMatchObject({ inIndia: false, reason: 'no-location-signal' });
  });

  it('finds every Indian event in the live feed, and nothing else', () => {
    const calendar = parseIcs(readFileSync(SAMPLE, 'utf8'));
    const accepted = calendar.events
      .map(normalizeLumaIcsEvent)
      .filter((e): e is NormalizedEvent => Boolean(e))
      .filter(
        (e) =>
          classifyIndia({
            location: e.location,
            country: e.country,
            latitude: e.latitude,
            longitude: e.longitude,
            timezone: e.timezone,
          }).inIndia,
      );

    // 13 established by inspecting all 317 by hand. Bhopal appears 3 times.
    expect(accepted).toHaveLength(13);
    expect(accepted.filter((e) => /bhopal/i.test(e.title))).toHaveLength(3);
    // No foreign event may slip in.
    expect(accepted.some((e) => /zurich|tokyo|austin|sydney/i.test(e.title))).toBe(false);
  });

  it('places a point outside every known city as not-near', () => {
    expect(nearestIndianCity(23.2599, 77.4126)?.name).toBe('Bhopal');
    expect(nearestIndianCity(47.37, 8.53)).toBeUndefined();
  });
});

describe('Luma specifics', () => {
  it('strips the UID domain so ICS and API ids agree', () => {
    expect(lumaExternalId('evt-RPZwseE12orCSQ0@events.lu.ma')).toBe('evt-RPZwseE12orCSQ0');
    expect(lumaExternalId('evt-plain')).toBe('evt-plain');
  });

  it('builds the ICS URL on api.lu.ma with the calendar api_id', () => {
    // Both halves are load-bearing: the slug 404s and lu.ma returns HTML.
    expect(lumaIcsUrl('cal-X')).toBe('https://api.lu.ma/ics/get?entity=calendar&id=cal-X');
  });

  it('treats a 0;0 GEO as absent', () => {
    expect(parseGeo('23.2;77.4')).toEqual({ lat: 23.2, lon: 77.4 });
    expect(parseGeo('0;0')).toBeUndefined();
    expect(parseGeo(undefined)).toBeUndefined();
  });

  it('prefers the description address when LOCATION is a URL', () => {
    const calendar = parseIcs(
      [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'UID:evt-a@events.lu.ma',
        'SUMMARY:Bhopal | Claude',
        'DTSTART:20260101T043000Z',
        'LOCATION:https://luma.com/event/evt-a',
        'DESCRIPTION:Get up-to-date information at: https://luma.com/abc\\n\\nAddress:\\nMP Nagar\\nBhopal, Madhya Pradesh\\nIndia\\n\\nHosted by Aniket Sahu',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\n'),
    );
    const normalized = normalizeLumaIcsEvent(calendar.events[0]);
    expect(normalized?.location).toBe('MP Nagar, Bhopal, Madhya Pradesh, India');
    expect(normalized?.registrationUrl).toBe('https://luma.com/abc');
    expect(normalized?.organizer).toBe('Aniket Sahu');
  });
});

describe('UTM attribution', () => {
  it('adds the convention', () => {
    expect(withAttribution('https://luma.com/x')).toBe(
      'https://luma.com/x?utm_source=withclaude.in&utm_medium=event&utm_campaign=india-community',
    );
  });

  it('never overwrites a parameter the source already set', () => {
    const result = withAttribution('https://luma.com/x?utm_source=whatsapp');
    expect(result).toContain('utm_source=whatsapp');
    expect(result).not.toContain('withclaude');
    expect(result).toContain('utm_medium=event');
  });

  it('refuses a non-http scheme', () => {
    expect(withAttribution('javascript:alert(1)')).toBeNull();
    expect(withAttribution(null)).toBeNull();
  });
});

describe('the sync', () => {
  /**
   * The clock every sync below reads: a month before the fixture's 1 Dec start, whatever today is,
   * so a withdrawal test still withdraws after that date. Only `Date` is faked; timers stay real.
   */
  const NOV_1 = new Date('2026-11-01T00:00:00Z');
  beforeAll(() => {
    vi.useFakeTimers({ now: NOV_1, toFake: ['Date'] });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it('is idempotent: running twice creates one row and one event', async () => {
    await seedCities();
    const source = new ManualEventSource([event()], { key: 'test:idem', complete: true });

    const first = await syncSource(source, db);
    expect(first).toMatchObject({ ok: true, seen: 1, created: 1, promoted: 1 });

    const second = await syncSource(source, db);
    // The whole point: nothing changed, so nothing was written.
    expect(second).toMatchObject({ ok: true, seen: 1, created: 0, updated: 0, unchanged: 1 });

    const records = await db
      .select()
      .from(schema.eventSourceRecords)
      .where(eq(schema.eventSourceRecords.externalId, 'evt-test-1'));
    expect(records).toHaveLength(1);

    const events = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.externalId, 'evt-test-1'));
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe('published');
  });

  it('renders an Indian event at its IST wall clock, not UTC', async () => {
    const events = await db
      .select({ date: schema.events.date, startTime: schema.events.startTime })
      .from(schema.events)
      .where(eq(schema.events.externalId, 'evt-test-1'));
    // 04:30 UTC is 10:00 IST on the same day.
    expect(events[0].date).toBe('2026-12-01');
    expect(events[0].startTime).toBe('10:00:00');
  });

  it("stores Luma's venue placeholder as no venue", async () => {
    const source = new ManualEventSource(
      [event({ externalId: 'evt-placeholder', location: 'CHECK EVENT PAGE FOR MORE DETAILS.' })],
      { key: 'test:placeholder', complete: true },
    );
    expect(await syncSource(source, db)).toMatchObject({ ok: true, promoted: 1 });

    const [row] = await db
      .select({ venueName: schema.events.venueName, venuePrivate: schema.events.venuePrivate })
      .from(schema.events)
      .where(eq(schema.events.externalId, 'evt-placeholder'));
    expect(row).toEqual({ venueName: 'Venue shared with registrants', venuePrivate: true });
  });

  it('stores a bare event link as no venue', async () => {
    const source = new ManualEventSource(
      [event({ externalId: 'evt-link-only', location: 'https://luma.com/event/evt-link-only' })],
      { key: 'test:link-only', complete: true },
    );
    expect(await syncSource(source, db)).toMatchObject({ ok: true, promoted: 1 });

    const [row] = await db
      .select({ venueName: schema.events.venueName, venuePrivate: schema.events.venuePrivate })
      .from(schema.events)
      .where(eq(schema.events.externalId, 'evt-link-only'));
    expect(row).toEqual({ venueName: 'Venue shared with registrants', venuePrivate: true });
  });

  it('stores the end time on the IST wall clock, and none when it is not on the same day', async () => {
    const source = new ManualEventSource(
      [
        // 09:00–18:00 IST. Without an end it would read "Past" from 11:00.
        event({
          externalId: 'evt-day',
          title: 'Bhopal | Full Day',
          startsAt: new Date('2026-12-02T03:30:00Z'),
          endsAt: new Date('2026-12-02T12:30:00Z'),
        }),
        // 20:00–02:00 IST: 02:00 on the start date would break `events_end_after_start`.
        event({
          externalId: 'evt-overnight',
          title: 'Bhopal | Overnight',
          startsAt: new Date('2026-12-03T14:30:00Z'),
          endsAt: new Date('2026-12-03T20:30:00Z'),
        }),
        event({
          externalId: 'evt-two-days',
          title: 'Bhopal | Two Days',
          startsAt: new Date('2026-12-04T03:30:00Z'),
          endsAt: new Date('2026-12-05T12:30:00Z'),
        }),
      ],
      { key: 'test:end', complete: true },
    );
    expect(await syncSource(source, db)).toMatchObject({ ok: true, promoted: 3 });

    const endOf = async (externalId: string) =>
      (
        await db
          .select({ endTime: schema.events.endTime })
          .from(schema.events)
          .where(eq(schema.events.externalId, externalId))
      )[0].endTime;
    expect(await endOf('evt-day')).toBe('18:00:00');
    expect(await endOf('evt-overnight')).toBeNull();
    expect(await endOf('evt-two-days')).toBeNull();
  });

  it('holds a confidently-Indian event with no atlas city for review', async () => {
    const source = new ManualEventSource(
      [
        event({
          externalId: 'evt-pny',
          title: 'Puducherry | Claude',
          location: 'Puducherry, India',
          latitude: 11.9416,
          longitude: 79.8083,
        }),
      ],
      { key: 'test:atlas', complete: true },
    );
    const summary = await syncSource(source, db);
    // Not rejected — it is a real Indian event with nowhere to live yet.
    expect(summary).toMatchObject({ ok: true, review: 1, promoted: 0 });

    const [record] = await db
      .select()
      .from(schema.eventSourceRecords)
      .where(eq(schema.eventSourceRecords.externalId, 'evt-pny'));
    expect(record.state).toBe('review');
    expect(record.stateReason).toBe('city-not-in-atlas');
    expect(record.eventId).toBeNull();
  });

  /** One VEVENT through the real parser and normaliser. */
  const lumaEvent = (...lines: string[]) =>
    normalizeLumaIcsEvent(
      parseIcs(
        ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\n'),
      ).events[0],
    )!;
  const eventRow = async (externalId: string) =>
    (await db.select().from(schema.events).where(eq(schema.events.externalId, externalId)))[0];

  it('publishes a date-only event on its own date as the whole day, not at 05:30', async () => {
    const allDay = lumaEvent(
      'UID:evt-allday@events.lu.ma',
      'SUMMARY:Bhopal | Claude Day',
      'DTSTART;VALUE=DATE:20261205',
      'LOCATION:Bhopal, Madhya Pradesh, India',
    );
    const summary = await syncSource(
      new ManualEventSource([allDay], { key: 'test:allday', complete: true }),
      db,
    );
    expect(summary).toMatchObject({ ok: true, promoted: 1, review: 0 });
    expect(await eventRow('evt-allday')).toMatchObject({
      status: 'published',
      date: '2026-12-05',
      startTime: '00:00:00',
      endTime: '23:59:59',
    });
  });

  it('keeps a published date-only event published when it is synced again', async () => {
    // As main published it: the date read as midnight UTC, so 05:30 IST.
    const key = 'test:allday-resync';
    const before = event({
      externalId: 'evt-allday-2',
      title: 'Bhopal | Build Weekend',
      startsAt: new Date('2026-12-06T00:00:00Z'),
    });
    await syncSource(new ManualEventSource([before], { key, complete: true }), db);
    expect(await eventRow('evt-allday-2')).toMatchObject({
      status: 'published',
      startTime: '05:30:00',
    });

    const edited = lumaEvent(
      'UID:evt-allday-2@events.lu.ma',
      'SUMMARY:Bhopal | Build Weekend (edited)',
      'DTSTART;VALUE=DATE:20261206',
      'DTEND;VALUE=DATE:20261208',
      'LOCATION:Bhopal, Madhya Pradesh, India',
    );
    const summary = await syncSource(new ManualEventSource([edited], { key, complete: true }), db);
    expect(summary).toMatchObject({ ok: true, promoted: 1, withdrawn: 0 });
    expect(await eventRow('evt-allday-2')).toMatchObject({
      status: 'published',
      canceledAt: null,
      date: '2026-12-06',
      startTime: '00:00:00',
      endTime: '23:59:59',
    });
  });

  it('fills in the end time of an event published before end times were stored', async () => {
    const [city] = await db.select({ id: schema.cities.id }).from(schema.cities).limit(1);
    await db.insert(schema.events).values({
      slug: 'curated-full-day',
      title: 'Curated Full Day',
      format: 'workshop',
      cityId: city.id,
      date: '2026-12-09',
      startTime: '09:00:00',
      venueName: 'A Real Venue',
      summary: 'Authored by a person.',
      status: 'published',
      registrationUrl: 'https://luma.com/curated-full-day',
    } as never);
    const ends = (start: string, end: string) => ({
      startsAt: new Date(start),
      endsAt: new Date(end),
    });
    const source = new ManualEventSource(
      [
        event({
          externalId: 'evt-old-day',
          title: 'Bhopal | Old Day',
          ...ends('2026-12-07T03:30:00Z', '2026-12-07T12:30:00Z'),
        }),
        event({
          externalId: 'evt-old-night',
          title: 'Bhopal | Old Night',
          ...ends('2026-12-08T14:30:00Z', '2026-12-08T20:30:00Z'),
        }),
        event({
          externalId: 'evt-curated-day',
          registrationUrl: 'https://luma.com/curated-full-day',
          ...ends('2026-12-09T03:30:00Z', '2026-12-09T12:30:00Z'),
        }),
      ],
      { key: 'test:end-backfill', complete: true },
    );
    await syncSource(source, db);
    // As main left it: promoted, and no end time.
    await db
      .update(schema.events)
      .set({ endTime: null })
      .where(eq(schema.events.externalId, 'evt-old-day'));

    // Nothing in the feed changed, so promote() does not run again.
    const rebuild = vi.fn(async () => ({ triggered: true }) as const);
    expect(await syncSource(source, db, rebuild)).toMatchObject({
      ok: true,
      unchanged: 3,
      withdrawn: 0,
    });
    expect((await eventRow('evt-old-day')).endTime).toBe('18:00:00');
    // An end time changes what the event's page says, so this run asks for a rebuild although
    // every feed row was unchanged. The next run fills nothing and asks for none.
    expect(rebuild).toHaveBeenCalledExactlyOnceWith({}, { db });
    await syncSource(source, db, rebuild);
    expect(rebuild).toHaveBeenCalledTimes(1);
    // The same guards as promote(): no end on a later day, and never a curated event.
    expect((await eventRow('evt-old-night')).endTime).toBeNull();
    const [curated] = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.slug, 'curated-full-day'));
    expect(curated.endTime).toBeNull();
  });

  // The public pages are built ahead of time, so a sync asks for a rebuild: an ordinary one,
  // naming no member, and only when the run changed something a visitor can see.
  it('asks for a rebuild when a run wrote or withdrew an event, and for none when nothing changed', async () => {
    const key = 'test:rebuild-trigger';
    const rebuild = vi.fn(
      async (_options?: unknown, _deps?: unknown) => ({ triggered: true }) as const,
    );
    const run = (events: NormalizedEvent[]) =>
      syncSource(new ManualEventSource(events, { key, complete: true }), db, rebuild);
    const first = event({ externalId: 'evt-trigger-1', title: 'Bhopal | Trigger One' });

    // A new event is promoted: one call.
    expect(await run([first])).toMatchObject({ ok: true, created: 1, promoted: 1 });
    expect(rebuild).toHaveBeenCalledExactlyOnceWith({}, { db });

    // The usual night: the same feed again. `promoted` still says 1, and nothing was written.
    expect(await run([first])).toMatchObject({ ok: true, unchanged: 1, promoted: 1 });
    expect(rebuild).toHaveBeenCalledTimes(1);

    // The organiser renames it: written again.
    expect(await run([{ ...first, title: 'Bhopal | Trigger One, renamed' }])).toMatchObject({
      updated: 1,
    });
    expect(rebuild).toHaveBeenCalledTimes(2);

    // It leaves the feed before it starts: withdrawn.
    expect(await run([])).toMatchObject({ ok: true, withdrawn: 1 });
    expect(rebuild).toHaveBeenCalledTimes(3);
    // And is not withdrawn a second time.
    expect(await run([])).toMatchObject({ ok: true, withdrawn: 0 });
    expect(rebuild).toHaveBeenCalledTimes(3);
    for (const [options] of rebuild.mock.calls) expect(options).toEqual({});
  });

  it('a run that only stages a foreign event asks for none', async () => {
    const rebuild = vi.fn(async () => ({ triggered: true }) as const);
    const source = new ManualEventSource(
      [
        event({
          externalId: 'evt-trigger-foreign',
          title: 'Tallinn | Claude',
          location: 'Telliskivi 60, Tallinn, Estonia',
          latitude: 59.44,
          longitude: 24.73,
        }),
      ],
      { key: 'test:rebuild-foreign', complete: true },
    );
    expect(await syncSource(source, db, rebuild)).toMatchObject({ rejected: 1, promoted: 0 });
    expect(rebuild).not.toHaveBeenCalled();
  });

  it('never publishes a foreign event', async () => {
    const source = new ManualEventSource(
      [
        event({
          externalId: 'evt-zrh',
          title: 'Zurich | Claude',
          location: 'Bahnhofstrasse 75, Zürich, Switzerland',
          latitude: 47.37,
          longitude: 8.53,
        }),
      ],
      { key: 'test:foreign', complete: true },
    );
    const summary = await syncSource(source, db);
    expect(summary).toMatchObject({ rejected: 1, promoted: 0 });
    const events = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.externalId, 'evt-zrh'));
    expect(events).toHaveLength(0);
  });

  it('cancels an event that has not started when it disappears from a complete feed', async () => {
    // The fixture starts on 1 Dec, a month after the pinned clock.
    const key = 'test:withdraw';
    await syncSource(
      new ManualEventSource([event({ externalId: 'evt-gone' })], { key, complete: true }),
      db,
    );
    const [before] = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.externalId, 'evt-gone'));
    expect(before.canceledAt).toBeNull();

    // Same source, event no longer present.
    const summary = await syncSource(new ManualEventSource([], { key, complete: true }), db);
    expect(summary.withdrawn).toBe(1);

    const [after] = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.externalId, 'evt-gone'));
    expect(after.canceledAt).not.toBeNull();
    // canceledAt is the sync's mark; the door state is left to people.
    expect(after.statusOverride).toBeNull();
    expect(after.status).toBe('archived');
  });

  it('keeps an event that has started when it disappears from a complete feed', async () => {
    // Luma drops an event once it is over, which is not a cancellation. Nor is leaving at the start.
    const key = 'test:started';
    const started = [
      event({ externalId: 'evt-over', startsAt: new Date('2026-10-25T12:30:00Z') }),
      event({ externalId: 'evt-starting', startsAt: NOV_1 }),
    ];
    await syncSource(new ManualEventSource(started, { key, complete: true }), db);

    const summary = await syncSource(new ManualEventSource([], { key, complete: true }), db);
    expect(summary).toMatchObject({ ok: true, withdrawn: 0 });

    for (const { externalId } of started) {
      const row = await eventRow(externalId);
      expect(row, externalId).toMatchObject({ status: 'published', canceledAt: null });
      const [record] = await db
        .select()
        .from(schema.eventSourceRecords)
        .where(eq(schema.eventSourceRecords.externalId, externalId));
      expect(record, externalId).toMatchObject({ state: 'promoted', stateReason: null });
      const audit = await db
        .select({ action: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.entityId, row.id));
      expect(audit, externalId).not.toContainEqual({ action: 'event.cancelled' });
    }
  });

  it('does NOT cancel anything when the fetch was incomplete', async () => {
    /**
     * The most consequential branch in `sync.ts`. A paginated or webhook fetch
     * says nothing about the events it did not mention; acting on its silence
     * would cancel the entire calendar.
     */
    const key = 'test:partial';
    await syncSource(
      new ManualEventSource([event({ externalId: 'evt-keep' })], { key, complete: true }),
      db,
    );
    const summary = await syncSource(new ManualEventSource([], { key, complete: false }), db);
    expect(summary.withdrawn).toBe(0);

    const [row] = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.externalId, 'evt-keep'));
    expect(row.canceledAt).toBeNull();
  });

  it('leaves a curated event untouched', async () => {
    /**
     * Rule 3. A hand-authored event has `sourceId IS NULL`, and every write in
     * `promote()`/`withdrawEvent()` is scoped by `sourceId`, so a feed cannot
     * reach it even if it claims the same external id.
     */
    const [city] = await db.select({ id: schema.cities.id }).from(schema.cities).limit(1);
    const [curated] = await db
      .insert(schema.events)
      .values({
        slug: 'curated-room',
        title: 'Curated Room',
        format: 'workshop',
        cityId: city.id,
        date: '2026-05-01',
        startTime: '10:00:00',
        venueName: 'A Real Venue',
        summary: 'Authored by a person.',
        status: 'published',
        externalId: 'evt-gone',
      } as never)
      .returning({ id: schema.events.id });

    await syncSource(new ManualEventSource([], { key: 'test:withdraw', complete: true }), db);

    const [after] = await db.select().from(schema.events).where(eq(schema.events.id, curated.id));
    expect(after.canceledAt).toBeNull();
    expect(after.status).toBe('published');
    expect(after.sourceId).toBeNull();
  });

  it('does not duplicate an event the curated archive already has', async () => {
    /**
     * THE DUPLICATE THIS PREVENTS, MEASURED ON LIVE DATA.
     *
     * The curated events were authored from the same Luma calendar the feed
     * comes from, so two of them ARE feed events:
     * `claude-code-for-builders` is `luma.com/hphplrbx` and
     * `claude-impact-lab-september` is `luma.com/claude-r61u`. Without
     * registration-URL matching, the first sync creates a second copy of each
     * and both Bhopal events appear twice in the directory.
     *
     * The authored row must win: it has a real venue, a real summary and an
     * ambassador credit, none of which the feed carries. §17 and §38.
     */
    const [city] = await db.select({ id: schema.cities.id }).from(schema.cities).limit(1);
    const [curated] = await db
      .insert(schema.events)
      .values({
        slug: 'claude-code-for-builders',
        title: 'Claude Code for Builders',
        format: 'workshop',
        cityId: city.id,
        date: '2026-03-01',
        startTime: '10:00:00',
        venueName: 'A Real Venue, Authored By Hand',
        summary: 'Written by a person.',
        registrationUrl: 'https://luma.com/hphplrbx',
        status: 'published',
      } as never)
      .returning({ id: schema.events.id });

    const source = new ManualEventSource(
      [
        event({
          externalId: 'evt-dupe',
          title: 'Bhopal | Claude Code for Builders',
          // Same event, and carrying OUR own UTM parameters — the comparison
          // has to ignore the query string or it will not match.
          registrationUrl: 'https://luma.com/hphplrbx?utm_source=withclaude.in',
        }),
      ],
      { key: 'test:dedupe', complete: true },
    );

    const summary = await syncSource(source, db);
    expect(summary).toMatchObject({ ok: true, promoted: 1, matchedCurated: 1 });

    // Exactly one event with that registration URL: the authored one.
    const rows = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.slug, 'claude-code-for-builders'));
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(curated.id);
    // Untouched: the feed did not overwrite the authored venue or summary.
    expect(rows[0].venueName).toBe('A Real Venue, Authored By Hand');
    expect(rows[0].summary).toBe('Written by a person.');
    expect(rows[0].sourceId).toBeNull();

    // And the staging row points at it, so the link is traceable.
    const [record] = await db
      .select()
      .from(schema.eventSourceRecords)
      .where(eq(schema.eventSourceRecords.externalId, 'evt-dupe'));
    expect(record.eventId).toBe(curated.id);
    expect(record.stateReason).toBe('matched-curated-event');
  });

  it('records a failed fetch without changing any event', async () => {
    const key = 'test:failure';
    await syncSource(
      new ManualEventSource([event({ externalId: 'evt-survive' })], { key, complete: true }),
      db,
    );

    const failing = {
      key,
      provider: 'test',
      label: 'Failing',
      syncMode: 'ics' as const,
      fetch: async () => ({ ok: false as const, reason: 'TIMEOUT' }),
    };
    const summary = await syncSource(failing, db);
    expect(summary).toMatchObject({ ok: false, reason: 'TIMEOUT', withdrawn: 0 });

    const [row] = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.externalId, 'evt-survive'));
    expect(row.canceledAt).toBeNull();

    const [sourceRow] = await db
      .select()
      .from(schema.eventSources)
      .where(eq(schema.eventSources.key, key));
    expect(sourceRow.lastSyncStatus).toBe('failed');
    expect(sourceRow.lastSyncMessage).toBe('TIMEOUT');
  });

  it('retries a promotion the database failed, instead of filing it as unchanged', async () => {
    const source = new ManualEventSource(
      [
        event({
          externalId: 'evt-retry',
          title: 'Bhopal | Retry Night',
          registrationUrl: 'https://luma.com/retry-test',
        }),
      ],
      { key: 'test:retry', complete: true },
    );

    // A database blip mid-run: every insert into `events` fails.
    await db.execute(sql`
      CREATE FUNCTION refuse_event() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'blip'; END $$
    `);
    await db.execute(sql`
      CREATE TRIGGER refuse_event BEFORE INSERT ON events
      FOR EACH ROW EXECUTE FUNCTION refuse_event()
    `);
    try {
      await expect(syncSource(source, db)).rejects.toThrow();
    } finally {
      await db.execute(sql`DROP TRIGGER refuse_event ON events`);
      await db.execute(sql`DROP FUNCTION refuse_event()`);
    }

    // The feed has not changed since, so only a retry can publish the event.
    await syncSource(source, db);
    const [published] = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.externalId, 'evt-retry'));
    expect(published?.status).toBe('published');
    const [record] = await db
      .select()
      .from(schema.eventSourceRecords)
      .where(eq(schema.eventSourceRecords.externalId, 'evt-retry'));
    expect(record.eventId).toBe(published.id);
  });

  it('does not withdraw an event the feed still lists but can no longer read', async () => {
    const feed = (dtstart: string) =>
      [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'UID:evt-unread@events.lu.ma',
        'SUMMARY:Bhopal | Claude Evening',
        dtstart,
        'LOCATION:Bhopal, Madhya Pradesh, India',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
    let body = feed('DTSTART:20261210T123000Z');
    vi.stubGlobal(
      'fetch',
      async () => new Response(body, { headers: { 'content-type': 'text/calendar' } }),
    );
    try {
      const source = new LumaIcsSource({
        key: 'test:unreadable',
        feedUrl: 'https://calendar.example/feed.ics',
      });
      expect(await syncSource(source, db)).toMatchObject({ ok: true, promoted: 1 });
      // Still in the feed, in a shape the parser does not read: that is not a cancellation.
      body = feed('DTSTART:2026-12-10 18:00');
      expect(await syncSource(source, db)).toMatchObject({ ok: true, withdrawn: 0 });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(await eventRow('evt-unread')).toMatchObject({ status: 'published', canceledAt: null });
  });

  it('still withdraws an unreadable event that the feed marks cancelled', async () => {
    const feed = (...lines: string[]) =>
      [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'UID:evt-unread-off@events.lu.ma',
        'SUMMARY:Bhopal | Claude Morning',
        ...lines,
        'LOCATION:Bhopal, Madhya Pradesh, India',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
    let body = feed('DTSTART:20261211T043000Z');
    vi.stubGlobal(
      'fetch',
      async () => new Response(body, { headers: { 'content-type': 'text/calendar' } }),
    );
    try {
      const source = new LumaIcsSource({
        key: 'test:unreadable-cancelled',
        feedUrl: 'https://calendar.example/feed.ics',
      });
      expect(await syncSource(source, db)).toMatchObject({ ok: true, promoted: 1 });
      body = feed('DTSTART:2026-12-11 10:00', 'STATUS:CANCELLED');
      expect(await syncSource(source, db)).toMatchObject({ ok: true, withdrawn: 1 });
    } finally {
      vi.unstubAllGlobals();
    }
    const row = await eventRow('evt-unread-off');
    expect(row).toMatchObject({ status: 'archived', statusOverride: null });
    expect(row.canceledAt).not.toBeNull();
  });

  /** A complete feed for `key` that lists one event, as described tonight. */
  const listed = (key: string, externalId: string, description: string) =>
    syncSource(
      new ManualEventSource(
        [event({ externalId, registrationUrl: `https://luma.com/${externalId}`, description })],
        { key, complete: true },
      ),
      db,
    );
  /** The same feed with the event gone. */
  const dropped = (key: string) =>
    syncSource(new ManualEventSource([], { key, complete: true }), db);
  /** The event as the record reader hands it to `/events/[slug]`. */
  const publicRecord = async (externalId: string) => {
    const { id } = await eventRow(externalId);
    return (await loadRecordSet(db)).events.find((record) => record.id === id)!;
  };

  it("keeps an editor's takedown when the feed edits, drops or relists the event", async () => {
    const key = 'test:takedown';
    await listed(key, 'evt-takedown', 'First copy.');
    // What the admin's Archive writes (PUBLISH_RULES.archive): the status, and no canceledAt.
    await db
      .update(schema.events)
      .set({ status: 'archived' })
      .where(eq(schema.events.externalId, 'evt-takedown'));

    await listed(key, 'evt-takedown', 'The host added a recap.');
    expect(await eventRow('evt-takedown')).toMatchObject({ status: 'archived', canceledAt: null });

    // Not re-filed as a sync withdrawal, which a relisting would undo.
    expect((await dropped(key)).withdrawn).toBe(0);
    await listed(key, 'evt-takedown', 'Edited again after it came back.');
    expect(await eventRow('evt-takedown')).toMatchObject({ status: 'archived', canceledAt: null });
  });

  it('does not withdraw an event the organisers adopted into Baserow', async () => {
    const key = 'test:adopted';
    await listed(key, 'evt-adopted', 'First copy.');
    await db
      .update(schema.events)
      .set({ contentAuthority: 'baserow' })
      .where(eq(schema.events.externalId, 'evt-adopted'));

    expect((await dropped(key)).withdrawn).toBe(0);
    expect(await eventRow('evt-adopted')).toMatchObject({ status: 'published', canceledAt: null });
  });

  it('republishes an event it withdrew itself, Register and all, once the feed lists it again', async () => {
    const key = 'test:relisted';
    await listed(key, 'evt-relisted', 'First copy.');
    expect((await dropped(key)).withdrawn).toBe(1);

    await listed(key, 'evt-relisted', 'Back on the calendar.');
    expect(await eventRow('evt-relisted')).toMatchObject({
      status: 'published',
      canceledAt: null,
      statusOverride: null,
    });
    expect(isRegistrationOpen(await publicRecord('evt-relisted'), NOV_1)).toBe(true);
  });

  it('republishes an event it withdrew when the feed lists the same copy again', async () => {
    const key = 'test:relisted-same';
    await listed(key, 'evt-relisted-same', 'The same copy.');
    expect((await dropped(key)).withdrawn).toBe(1);

    // The absence pass keeps the stored hash, so the hash alone would file this as unchanged.
    expect(await listed(key, 'evt-relisted-same', 'The same copy.')).toMatchObject({
      promoted: 1,
      unchanged: 0,
    });
    expect(await eventRow('evt-relisted-same')).toMatchObject({
      status: 'published',
      canceledAt: null,
    });
    expect(isRegistrationOpen(await publicRecord('evt-relisted-same'), NOV_1)).toBe(true);
    // Settled again, so the next quiet night is back to the one UPDATE.
    expect(await listed(key, 'evt-relisted-same', 'The same copy.')).toMatchObject({
      unchanged: 1,
      updated: 0,
    });
  });

  it('keeps a row the feed still marks cancelled settled, so a quiet night stays one UPDATE', async () => {
    const source = new ManualEventSource(
      [event({ externalId: 'evt-still-cancelled', status: 'CANCELLED' })],
      {
        key: 'test:still-cancelled',
        complete: true,
      },
    );
    await syncSource(source, db);
    expect(await syncSource(source, db)).toMatchObject({ unchanged: 1, updated: 0 });
  });

  it("keeps an editor's own cancelled door state through a withdrawal and a relisting", async () => {
    const key = 'test:editor-cancelled';
    await listed(key, 'evt-editor-cancelled', 'First copy.');
    // Set by hand: still listed, marked cancelled.
    await db
      .update(schema.events)
      .set({ statusOverride: 'cancelled' })
      .where(eq(schema.events.externalId, 'evt-editor-cancelled'));
    expect((await dropped(key)).withdrawn).toBe(1);

    await listed(key, 'evt-editor-cancelled', 'Back on the calendar.');
    expect(await eventRow('evt-editor-cancelled')).toMatchObject({
      status: 'published',
      canceledAt: null,
      statusOverride: 'cancelled',
    });
    expect(isRegistrationOpen(await publicRecord('evt-editor-cancelled'), NOV_1)).toBe(false);
  });

  it('writes an append-only audit entry for each run', async () => {
    const entries = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'event.synced'));
    expect(entries.length).toBeGreaterThan(0);
    // A scheduled job is not a person, and the table allows that.
    expect(entries[0].actorId).toBeNull();
    expect(entries[0].actorMemberId).toBeNull();
  });
});

describe('fingerprinting', () => {
  it('ignores fields the source churns on every export', () => {
    // Luma bumps SEQUENCE and DTSTAMP every time; including them would mean
    // nothing is ever unchanged and every sync rewrites all 317 rows.
    expect(fingerprint(event({ sequence: 1 }))).toBe(fingerprint(event({ sequence: 999 })));
  });

  it('changes when something a visitor would see changes', () => {
    expect(fingerprint(event({ title: 'A' }))).not.toBe(fingerprint(event({ title: 'B' })));
    expect(fingerprint(event({ startsAt: new Date('2026-01-01T00:00:00Z') }))).not.toBe(
      fingerprint(event({ startsAt: new Date('2026-01-02T00:00:00Z') })),
    );
  });

  it('infers a format without deciding anything that matters', () => {
    expect(inferFormat('Bhopal | Claude Impact Lab')).toBe('impact-lab');
    expect(inferFormat('Claude Code Meetup Mumbai')).toBe('meetup');
    expect(inferFormat('Fable 5.1 Build Day')).toBe('hackathon');
    expect(inferFormat('Something Else Entirely')).toBe('other');
  });
});
