/**
 * THE LUMA FEED'S PLACEHOLDER, KEPT OUT OF THE PUBLIC RECORD.
 *
 * The feed wraps every DESCRIPTION in one block: `Get up-to-date information at: <url>`, an
 * `Address:` paragraph and a `Hosted by <names>` line. The sync stored that block as the event's
 * description and its first line as the summary, so event pages printed it as About and as their
 * meta, og and JSON-LD descriptions. Three things keep it out now, each held here against the
 * shapes the real feed sends:
 *
 *   - `lumaTextFromDescription()`, which the normaliser uses for the description;
 *   - the next sync, which rewrites every row still in the feed under promote()'s own guards;
 *   - migration 0022, which clears the rows the feed no longer lists (every past event).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';
import { parseIcs, text } from '../src/server/events/ics';
import {
  LumaIcsSource,
  lumaTextFromDescription,
  normalizeLumaIcsEvent,
} from '../src/server/events/luma';
import { ManualEventSource } from '../src/server/events/registry';
import { syncSource } from '../src/server/events/sync';

const SAMPLE = new URL('../luma-sample.ics', import.meta.url);
const FILE = join(process.cwd(), 'db/migrations/0022_events_luma_placeholder.sql');
const KEY = 'luma:claudecommunity';
const FEED = 'https://calendar.example/claude-community.ics';

/** The block in each shape the feed sent on 14 December 2026, unescaped. */
const BLOCKS: Record<string, string> = {
  'a registrant-only venue and one host (every Bhopal event)':
    'Get up-to-date information at: https://luma.com/claude-064n\n\nAddress:\nCheck event page for more details.\n\nHosted by Aniket Sahu',
  'two hosts':
    'Get up-to-date information at: https://luma.com/abcd1234\n\nAddress:\nCheck event page for more details.\n\nHosted by Asha Rao & Dev Mehta',
  'three hosts':
    'Get up-to-date information at: https://luma.com/claudecodecafe\n\nAddress:\nCheck event page for more details.\n\nHosted by Asha Rao, Dev Mehta & Liam D',
  'a host and others':
    'Get up-to-date information at: https://luma.com/ef0pvxwj\n\nAddress:\n108 Example St\nFortitude Valley, Queensland\nAustralia\n\nHosted by Asha Rao & 3 others',
  'a street address over several lines':
    'Get up-to-date information at: https://luma.com/claude-zurich\n\nAddress:\nBahnhofstrasse 75\nEntrance next to the bakery\nZürich, Zürich\nSwitzerland\n\nHosted by Dev Mehta',
  'no host':
    'Get up-to-date information at: https://luma.com/n2slj20w\n\nAddress:\nCheck event page for more details.',
  'the link alone': 'Get up-to-date information at: https://luma.com/claude-xrjz',
  // Not in the 14 December feed, but once in luma-sample.ics.
  'no address': 'Get up-to-date information at: https://luma.com/abc\n\nHosted by Aniket Sahu',
};

/** Descriptions with something of the organiser's in them, and what should be kept. */
const WRITTEN: [string, string, string][] = [
  [
    'between the link and the address',
    'Get up-to-date information at: https://luma.com/abc\n\nBring a laptop.\nClaude Code is installed on the day.\n\nThe room opens at 5.\n\nAddress:\nMP Nagar\nBhopal, Madhya Pradesh\n\nHosted by Aniket Sahu',
    'Bring a laptop.\nClaude Code is installed on the day.\n\nThe room opens at 5.',
  ],
  [
    'a paragraph of their own that opens "Hosted by"',
    'Get up-to-date information at: https://luma.com/abc\n\nHosted by the Claude Community, with lunch.\n\nAddress:\nMP Nagar\n\nHosted by Aniket Sahu',
    'Hosted by the Claude Community, with lunch.',
  ],
  [
    'before the link',
    'A workshop for students.\n\nGet up-to-date information at: https://luma.com/abc\n\nHosted by Aniket Sahu',
    'A workshop for students.',
  ],
  ['no block at all', '  A meetup for founders.  ', 'A meetup for founders.'],
  [
    'after the block',
    'Get up-to-date information at: https://luma.com/abc\n\nAddress:\nMP Nagar\nBhopal\n\nHosted by Aniket Sahu\n\nBring a laptop.\n\nWe will build a small app together.',
    'Bring a laptop.\n\nWe will build a small app together.',
  ],
  [
    'between the address and the host',
    'Get up-to-date information at: https://luma.com/abc\n\nAddress:\nMP Nagar\n\nBring a laptop.\n\nHosted by Aniket Sahu',
    'Bring a laptop.',
  ],
  [
    'with no link line, even where it ends as the block does',
    'A meetup for founders.\n\nHosted by the Claude Community',
    'A meetup for founders.\n\nHosted by the Claude Community',
  ],
];

/** One VEVENT, its values escaped as the feed escapes them. */
function vevent(fields: {
  uid: string;
  summary: string;
  start: string;
  end: string;
  slug: string;
  geo?: string;
}): string[] {
  return [
    'BEGIN:VEVENT',
    `DTSTART:${fields.start}`,
    `DTEND:${fields.end}`,
    'ORGANIZER;CN="Aniket Sahu":MAILTO:calendar-invite@lu.ma',
    `UID:${fields.uid}@events.lu.ma`,
    `SUMMARY:${fields.summary}`,
    `DESCRIPTION:Get up-to-date information at: https://luma.com/${fields.slug}\\n\\nAddress:\\nCheck event page for more details.\\n\\nHosted by Aniket Sahu`,
    `LOCATION:https://luma.com/event/${fields.uid}`,
    `GEO:${fields.geo ?? '23.25855669413698;77.41133174065159'}`,
    'STATUS:TENTATIVE',
    'END:VEVENT',
  ];
}

const calendar = (...events: string[][]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Claude Community Events',
    ...events.flat(),
    'END:VCALENDAR',
  ].join('\r\n');

/** Bhopal's December, as the feed listed it. 12 Dec is over by the 14th, and Luma drops it. */
const DEC = {
  d12: vevent({
    uid: 'evt-fji2CEIUzdRHWN2',
    summary: 'Bhopal | ElevenCreative × Claude Build Workshop',
    start: '20261212T093000Z',
    end: '20261212T120000Z',
    slug: 'claude-4582',
  }),
  d16: vevent({
    uid: 'evt-L5j0wiSzUOWqudU',
    summary: 'Bhopal | Claude Code Workshop',
    start: '20261216T113000Z',
    end: '20261216T143000Z',
    slug: 'claude-064n',
  }),
  d17: vevent({
    uid: 'evt-ygmDNQfzT6G49Sb',
    summary: 'Bhopal | Claude Code Build Day',
    start: '20261217T120000Z',
    end: '20261217T150000Z',
    slug: 'claude-kfru',
  }),
  d23: vevent({
    uid: 'evt-SEzLuyqaJ44NwS8',
    summary: 'Bhopal | Claude Code Workshop',
    start: '20261223T123000Z',
    end: '20261223T143000Z',
    slug: 'claude-qi89',
    geo: '23.258862293243112;77.41401635016537',
  }),
  d25: vevent({
    uid: 'evt-gQmIVKM3qaUzrei',
    summary: 'Bhopal | Claude Code for Developers Workshop',
    start: '20261225T120000Z',
    end: '20261225T143000Z',
    slug: 'claude-ybzi',
  }),
  d27: vevent({
    uid: 'evt-UMcYphvBvQu19xm',
    summary: 'Bhopal | Claude Code Workshop',
    start: '20261227T120000Z',
    end: '20261227T143000Z',
    slug: 'claude-27q4',
  }),
  d30: vevent({
    uid: 'evt-rZY6Mfg8UhqSDc9',
    summary: 'Claude Community Bhopal - Year End Meetup',
    start: '20261230T130000Z',
    end: '20261230T150000Z',
    slug: 'claude-y475',
    geo: '23.26010938466674;77.41445414219326',
  }),
};

/** The two patterns 0022 uses, read from the migration itself. */
const PATTERNS = [...readFileSync(FILE, 'utf8').matchAll(/~ '([^']+)'/g)].map((m) => m[1]!);
const BLOCK = PATTERNS.find((p) => p.includes('Address'))!;
const LINE = PATTERNS.find((p) => !p.includes('Address'))!;

function statements(): string[] {
  return readFileSync(FILE, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function errorOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return '';
  } catch (error) {
    return ((error as Error).cause as Error | undefined)?.message ?? String(error);
  }
}

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase();
  await db.insert(schema.cities).values({
    slug: 'bhopal',
    name: 'Bhopal',
    region: 'Madhya Pradesh',
    lat: 23.2599,
    lon: 77.4126,
    blurb: 'Where it started.',
  });
}, 60_000);

afterAll(async () => {
  await db?.$close();
});

const eventByExternalId = async (externalId: string) =>
  (await db.select().from(schema.events).where(eq(schema.events.externalId, externalId)))[0]!;

describe('lumaTextFromDescription()', () => {
  it.each(Object.entries(BLOCKS))('reads the block with %s as no description', (_shape, block) => {
    expect(lumaTextFromDescription(block)).toBeUndefined();
    expect(lumaTextFromDescription(block.replace(/\n/g, '\r\n'))).toBeUndefined();
  });

  it('reads no description in any of the 317 events in luma-sample.ics, and still finds the link and host', () => {
    const events = parseIcs(readFileSync(SAMPLE, 'utf8')).events;
    expect(events).toHaveLength(317);
    for (const raw of events) {
      const event = normalizeLumaIcsEvent(raw)!;
      expect(event.description).toBeUndefined();
      expect(event.registrationUrl).toMatch(/^https:\/\/luma\.com\//);
      if (/\n\s*Hosted by /.test(text(raw, 'DESCRIPTION') ?? ''))
        expect(event.organizer).toBeTruthy();
    }
  });

  it.each(WRITTEN)("keeps the organiser's own words %s", (_where, description, kept) => {
    expect(lumaTextFromDescription(description)).toBe(kept);
  });

  it('reads nothing as nothing', () => {
    expect(lumaTextFromDescription(undefined)).toBeUndefined();
    expect(lumaTextFromDescription('')).toBeUndefined();
    expect(lumaTextFromDescription('\n\n \n')).toBeUndefined();
  });
});

describe('the first sync after the fix', () => {
  const rebuild = vi.fn(async () => ({ triggered: true }) as const);
  let summary: Awaited<ReturnType<typeof syncSource>>;

  beforeAll(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-10T00:00:00Z'), toFake: ['Date'] });
    const [city] = await db.select({ id: schema.cities.id }).from(schema.cities);
    // Say a person had also authored 25 Dec: the sync links that event and never writes it.
    await db.insert(schema.events).values({
      slug: 'claude-code-for-developers-25-december',
      title: 'Claude Code for Developers',
      format: 'workshop',
      cityId: city!.id,
      date: '2026-12-25',
      startTime: '17:30:00',
      venueName: 'A Real Venue',
      summary: 'Authored by a person.',
      description: 'Written for the record.',
      status: 'published',
      registrationUrl: 'https://luma.com/claude-ybzi',
    } as never);

    // Before the fix: the normaliser passed the block through as the description.
    const before = parseIcs(calendar(...Object.values(DEC))).events.map((raw) => ({
      ...normalizeLumaIcsEvent(raw)!,
      description: text(raw, 'DESCRIPTION'),
    }));
    await syncSource(new ManualEventSource(before, { key: KEY, complete: true }), db, rebuild);
    const d16 = await eventByExternalId('evt-L5j0wiSzUOWqudU');
    expect(d16.description).toBe(
      BLOCKS['a registrant-only venue and one host (every Bhopal event)'],
    );
    expect(d16.summary).toBe('Get up-to-date information at: https://luma.com/claude-064n');

    // And say the organisers adopted 27 Dec into Baserow, and an editor took 17 Dec down.
    await db
      .update(schema.events)
      .set({ contentAuthority: 'baserow' })
      .where(eq(schema.events.externalId, 'evt-UMcYphvBvQu19xm'));
    await db
      .update(schema.events)
      .set({ status: 'archived', canceledAt: null })
      .where(eq(schema.events.externalId, 'evt-ygmDNQfzT6G49Sb'));
    rebuild.mockClear();

    // The night after the deploy: 12 Dec is over and gone from the feed.
    vi.setSystemTime(new Date('2026-12-14T21:47:00Z'));
    const { d12: _over, ...listed } = DEC;
    const body = calendar(...Object.values(listed));
    vi.stubGlobal(
      'fetch',
      async () => new Response(body, { headers: { 'content-type': 'text/calendar' } }),
    );
    try {
      summary = await syncSource(new LumaIcsSource({ key: KEY, feedUrl: FEED }), db, rebuild);
    } finally {
      vi.unstubAllGlobals();
    }
  }, 60_000);

  afterAll(() => {
    vi.useRealTimers();
  });

  it('rewrites every published feed row still in the feed, and asks for a rebuild', async () => {
    expect(summary).toMatchObject({ ok: true, seen: 6, updated: 6, withdrawn: 0 });
    for (const externalId of [
      'evt-L5j0wiSzUOWqudU',
      'evt-SEzLuyqaJ44NwS8',
      'evt-rZY6Mfg8UhqSDc9',
    ]) {
      const row = await eventByExternalId(externalId);
      expect(row.description).toBeNull();
      // promote()'s own rule for an event with no description of its own.
      expect(row.summary).toBe(row.title);
      expect(row.status).toBe('published');
    }
    expect(rebuild).toHaveBeenCalledExactlyOnceWith({}, { db });
    const staged = await db
      .select({ description: schema.eventSourceRecords.description })
      .from(schema.eventSourceRecords)
      .where(eq(schema.eventSourceRecords.externalId, 'evt-rZY6Mfg8UhqSDc9'));
    expect(staged).toEqual([{ description: null }]);
  });

  it('leaves the curated, the Baserow-adopted and the taken-down rows as they were', async () => {
    const [curated] = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.slug, 'claude-code-for-developers-25-december'));
    expect(curated).toMatchObject({
      sourceId: null,
      summary: 'Authored by a person.',
      description: 'Written for the record.',
    });
    const adopted = await eventByExternalId('evt-UMcYphvBvQu19xm');
    expect(adopted).toMatchObject({
      contentAuthority: 'baserow',
      summary: 'Get up-to-date information at: https://luma.com/claude-27q4',
    });
    expect(adopted.description).toMatch(/^Get up-to-date information at: /);
    const takenDown = await eventByExternalId('evt-ygmDNQfzT6G49Sb');
    expect(takenDown).toMatchObject({ status: 'archived', canceledAt: null });
    expect(takenDown.description).toMatch(/^Get up-to-date information at: /);
  });

  it('cannot reach a past event the feed has dropped, which is what 0022 is for', async () => {
    const over = await eventByExternalId('evt-fji2CEIUzdRHWN2');
    expect(over).toMatchObject({ status: 'published', canceledAt: null });
    expect(over.summary).toBe('Get up-to-date information at: https://luma.com/claude-4582');
  });

  it('changes nothing on the night after', async () => {
    const { d12: _over, ...listed } = DEC;
    const body = calendar(...Object.values(listed));
    vi.stubGlobal(
      'fetch',
      async () => new Response(body, { headers: { 'content-type': 'text/calendar' } }),
    );
    try {
      const again = await syncSource(new LumaIcsSource({ key: KEY, feedUrl: FEED }), db, rebuild);
      expect(again).toMatchObject({ ok: true, unchanged: 6, updated: 0 });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(rebuild).toHaveBeenCalledTimes(1);
  });
});

describe('migration 0022', () => {
  let sourceId: string;
  let cityId: string;

  /** A feed row as the old sync wrote it, or as described. */
  async function feedRow(
    slug: string,
    values: {
      description: string | null;
      summary: string;
      authority?: 'curated' | 'baserow';
      sourced?: boolean;
    },
  ) {
    await db.insert(schema.events).values({
      slug,
      title: `Bhopal | ${slug}`,
      format: 'workshop',
      cityId,
      date: '2026-12-05',
      startTime: '17:00:00',
      venueName: 'Shared with confirmed registrants',
      venuePrivate: true,
      summary: values.summary,
      description: values.description,
      status: 'published',
      sourceId: values.sourced === false ? null : sourceId,
      externalId: values.sourced === false ? null : `evt-${slug}`,
      contentAuthority: values.authority ?? 'curated',
    } as never);
  }

  const bySlug = async (slug: string) =>
    (await db.select().from(schema.events).where(eq(schema.events.slug, slug)))[0]!;

  beforeAll(async () => {
    [{ id: sourceId }] = await db
      .select({ id: schema.eventSources.id })
      .from(schema.eventSources)
      .where(eq(schema.eventSources.key, KEY));
    [{ id: cityId }] = await db.select({ id: schema.cities.id }).from(schema.cities);
    const block = BLOCKS['a registrant-only venue and one host (every Bhopal event)'];
    await feedRow('organiser-words', {
      description: WRITTEN[0]![1],
      summary: 'Get up-to-date information at: https://luma.com/abc',
    });
    await feedRow('edited-summary', { description: block, summary: 'Edited by hand.' });
    await feedRow('half-applied', {
      description: null,
      summary: 'Get up-to-date information at: https://luma.com/claude-064n',
    });
    await feedRow('street-address', {
      description: BLOCKS['a host and others']!,
      summary: 'Get up-to-date information at: https://luma.com/ef0pvxwj',
    });
    await feedRow('curated-with-the-block', {
      description: block,
      summary: 'Get up-to-date information at: https://luma.com/claude-064n',
      sourced: false,
    });
  });

  it('uses two patterns, the same in every statement', () => {
    expect(new Set(PATTERNS)).toEqual(new Set([BLOCK, LINE]));
    expect(PATTERNS.filter((p) => p === BLOCK).length).toBeGreaterThanOrEqual(3);
  });

  it('agrees with lumaTextFromDescription() on every description the feed has sent', async () => {
    const samples = [
      ...parseIcs(readFileSync(SAMPLE, 'utf8')).events.map((raw) => text(raw, 'DESCRIPTION')!),
      ...Object.values(BLOCKS),
      ...WRITTEN.map(([, description]) => description).filter((d) =>
        d.startsWith('Get up-to-date'),
      ),
    ];
    for (const description of samples) {
      const { rows } = await db.execute<{ block: boolean; line: boolean }>(
        sql`select ${description} ~ ${BLOCK} as "block", ${description.split('\n')[0]!} ~ ${LINE} as "line"`,
      );
      expect(rows[0]!.block, description).toBe(lumaTextFromDescription(description) === undefined);
      expect(rows[0]!.line, description).toBe(true);
    }
    const { rows } = await db.execute<{ line: boolean }>(
      sql`select ${'Bhopal | Claude Code Workshop'} ~ ${LINE} as "line"`,
    );
    expect(rows[0]!.line).toBe(false);
  });

  it('clears exactly the placeholder on the feed rows, and runs twice without a change', async () => {
    for (const statement of statements()) await db.execute(sql.raw(statement));

    // 12 Dec, past and out of the feed, and the row an editor took down.
    for (const externalId of ['evt-fji2CEIUzdRHWN2', 'evt-ygmDNQfzT6G49Sb']) {
      const row = await eventByExternalId(externalId);
      expect(row.description).toBeNull();
      expect(row.summary).toBe(row.title);
    }
    expect((await eventByExternalId('evt-ygmDNQfzT6G49Sb')).status).toBe('archived');
    expect(await bySlug('street-address')).toMatchObject({
      description: null,
      summary: 'Bhopal | street-address',
    });
    expect(await bySlug('half-applied')).toMatchObject({
      description: null,
      summary: 'Bhopal | half-applied',
    });
    // The text is the guard: an edited summary stays, and so does the organiser's own description.
    expect(await bySlug('edited-summary')).toMatchObject({
      description: null,
      summary: 'Edited by hand.',
    });
    expect(await bySlug('organiser-words')).toMatchObject({ description: WRITTEN[0]![1] });
    // Never a curated row, never a Baserow row.
    expect((await bySlug('curated-with-the-block')).description).toMatch(/^Get up-to-date/);
    expect((await eventByExternalId('evt-UMcYphvBvQu19xm')).description).toMatch(/^Get up-to-date/);
    expect(await bySlug('claude-code-for-developers-25-december')).toMatchObject({
      summary: 'Authored by a person.',
      description: 'Written for the record.',
    });

    const after = await db.select().from(schema.events).orderBy(schema.events.slug);
    for (const statement of statements()) await db.execute(sql.raw(statement));
    expect(await db.select().from(schema.events).orderBy(schema.events.slug)).toEqual(after);
  });

  it('stops, naming the row, when a feed row still holds the placeholder', async () => {
    await feedRow('written-tonight', {
      description: BLOCKS['no host']!,
      summary: 'Get up-to-date information at: https://luma.com/n2slj20w',
    });
    const last = statements().at(-1)!;
    expect(await errorOf(() => db.execute(sql.raw(last)))).toMatch(
      /0022 stopped: written-tonight still hold the Luma feed placeholder/,
    );
    // The first statement only checks its own patterns, and passes.
    expect(await errorOf(() => db.execute(sql.raw(statements()[0]!)))).toBe('');
    await db.delete(schema.events).where(eq(schema.events.slug, 'written-tonight'));
  });
});
