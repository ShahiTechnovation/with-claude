/**
 * MIGRATION 0021, ON A REAL DATABASE (PGlite, every migration).
 *
 * The record is imported, then put back the way the database stood before this
 * migration: the 21 rooms whose About was the summary have a NULL description,
 * and the 3 revised rooms hold the sentence they published. Then 0021's
 * statements run twice. After the first run the database has to read back
 * exactly as `src/data/events.ts` says, the second run has to change nothing,
 * a row somebody has edited since must be left alone, and a Baserow-adopted or
 * feed-owned row must be skipped without stopping the migration.
 *
 * The production state on 14 December 2026 is rebuilt too: 22 targets already
 * at the after-image (written by the release packet, with audit rows) and two
 * Baserow rows holding NULL, their old text or the new text. There 0021 has to
 * succeed, change no row, and be recorded by the real migrator.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { eq, inArray, sql } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import { importRecords } from '../db/import';
import { MIGRATIONS_FOLDER } from '../db/migrate';
import { compareMigrations, toAppliedRows, APPLIED_MIGRATIONS_SQL } from '../db/migration-status';
import { repositoryMigrations } from '../db/status';
import * as schema from '../db/schema';
import { loadRecordSet } from '../src/data/source-db';
import { tsRecordSet } from '../src/data/source-ts';

type Database = TestDatabase;
let db: Database;

const FILE = join(process.cwd(), 'db/migrations/0021_events_archive_descriptions.sql');

/** slug → the description the database carried before 0021 ran. */
const BEFORE = new Map<string, string | null>(
  tsRecordSet().events.map((event) => [event.slug, event.description ?? null]),
);

/** The 24 slugs 0021 writes, read from the migration itself. */
const TARGETS = [...readFileSync(FILE, 'utf8').matchAll(/^WHERE "slug" = '([^']+)'$/gm)].map(
  (m) => m[1]!,
);

/** The three rooms whose published sentence 0021 replaces, with that sentence. */
const OLD: Record<string, string> = {
  'claude-code-workshop-september':
    'A free hands-on workshop: a tour of Claude.ai, Claude Code, the Anthropic API and MCP, then a guided build of a small project with Claude Code.',
  'claude-conversation-september':
    'A small, focused evening for founders and builders around one question. The room picks a real problem worth solving — and the Impact Lab builds the answer.',
  'claude-impact-lab-september':
    'Teams take the problem that came out of the Claude Conversation, prototype a solution with Claude, test it, and demo by evening.',
};

/** The two targets production holds as Baserow rows. */
const BASEROW = ['claude-impact-lab-september', 'claude-code-impact-lab-october'] as const;

/** The after-image: what `src/data/events.ts` says. */
const after = (slug: string) => tsRecordSet().events.find((e) => e.slug === slug)!.description!;

function statements(): string[] {
  return readFileSync(FILE, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Each statement on its own, as Neon's HTTP migrator sends them. */
async function run0021(on: Database = db) {
  for (const statement of statements()) await on.execute(sql.raw(statement));
}

/** Runs 0021 and returns the database's error, or '' if every statement ran. */
async function run0021Error(): Promise<string> {
  try {
    await run0021();
    return '';
  } catch (error) {
    return ((error as Error).cause as Error | undefined)?.message ?? String(error);
  }
}

/** The database as it stood before 0021: every target curated, nobody's feed row, no mapping. */
async function resetToBefore(on: Database = db) {
  await on.delete(schema.integrationMappings);
  await on
    .update(schema.events)
    .set({ contentAuthority: 'curated', sourceId: null })
    .where(inArray(schema.events.slug, TARGETS));
  for (const [slug, description] of BEFORE) {
    await on.update(schema.events).set({ description: null }).where(eq(schema.events.slug, slug));
    void description;
  }
  // The three revised rooms keep the sentence they published, so the guard that
  // replaces (rather than fills) a description is exercised too.
  for (const [slug, description] of Object.entries(OLD)) {
    await on.update(schema.events).set({ description }).where(eq(schema.events.slug, slug));
  }
}

type Holds = 'null' | 'old' | 'new';

/**
 * Production on 14 December 2026: the release packet wrote the 22 curated
 * targets (with an `archive.about.applied` audit row each), and the two Baserow
 * rows, each with an active mapping, hold what `holds` says.
 */
async function toProductionState(holds: Record<(typeof BASEROW)[number], Holds>, on = db) {
  await resetToBefore(on);
  const rows = await on
    .select({ id: schema.events.id, slug: schema.events.slug })
    .from(schema.events)
    .where(inArray(schema.events.slug, TARGETS));
  let rowId = 1;
  for (const { id, slug } of rows) {
    const owned = BASEROW.find((b) => b === slug);
    if (owned) {
      const description =
        holds[owned] === 'new' ? after(slug) : holds[owned] === 'old' ? (OLD[slug] ?? null) : null;
      await on
        .update(schema.events)
        .set({ contentAuthority: 'baserow', description })
        .where(eq(schema.events.id, id));
      await on.insert(schema.integrationMappings).values({
        provider: 'baserow',
        tableId: 9001,
        rowId: rowId++,
        entityType: 'event',
        entityId: id,
        status: 'active',
      });
      continue;
    }
    await on
      .update(schema.events)
      .set({ description: after(slug) })
      .where(eq(schema.events.id, id));
    await on.insert(schema.auditLog).values({
      action: 'archive.about.applied',
      entityType: 'event',
      entityId: id,
      before: { description: OLD[slug] ?? null },
      after: { description: after(slug) },
      note: 'batch-032 / past event archive / description',
    });
  }
}

/** Whole rows, so the no-op check would catch any column moving, not just the description. */
const rows = async (on: Database = db) =>
  on.select().from(schema.events).orderBy(schema.events.slug);

/** Everything 0021 could touch, and the tables beside it that it must not. */
const everything = async (on: Database = db) => ({
  events: await rows(on),
  audit: await on.select().from(schema.auditLog).orderBy(schema.auditLog.id),
  mappings: await on
    .select()
    .from(schema.integrationMappings)
    .orderBy(schema.integrationMappings.rowId),
});

beforeAll(async () => {
  db = await createTestDatabase();
  await importRecords(db);
}, 180_000);

afterAll(async () => {
  await db?.$close();
});

describe('migration 0021: the past archive descriptions', () => {
  it('targets the 24 archive rooms', () => {
    expect(TARGETS).toHaveLength(24);
    expect(new Set(TARGETS).size).toBe(24);
    for (const slug of TARGETS) expect(after(slug)).toBeTruthy();
  });

  it('fills the 21 and replaces the 3, and is a no-op the second time', async () => {
    await resetToBefore();

    await run0021();
    const once = await rows();
    await run0021();
    expect(await rows()).toEqual(once);

    const fromDb = (await loadRecordSet(db as never)).events.sort((a, b) =>
      a.slug.localeCompare(b.slug),
    );
    const fromTs = tsRecordSet().events.sort((a, b) => a.slug.localeCompare(b.slug));
    expect(fromDb.map((e) => [e.slug, e.description ?? null])).toEqual(
      fromTs.map((e) => [e.slug, e.description ?? null]),
    );
  });

  it('leaves a row somebody has edited since, and changes nothing else about it', async () => {
    await resetToBefore();
    const edited = 'claude-for-college-builders';
    await db
      .update(schema.events)
      .set({ description: 'Edited by an organiser after the fact.' })
      .where(eq(schema.events.slug, edited));

    await run0021();

    const [row] = await db
      .select({ description: schema.events.description })
      .from(schema.events)
      .where(eq(schema.events.slug, edited));
    expect(row!.description).toBe('Edited by an organiser after the fact.');
    const others = await db
      .select({ slug: schema.events.slug, description: schema.events.description })
      .from(schema.events)
      .where(inArray(schema.events.slug, ['claude-meetup', 'claude-meetup-indore']));
    for (const other of others) {
      const expected = tsRecordSet().events.find((e) => e.slug === other.slug)!.description;
      expect(other.description).toBe(expected);
    }
  });

  it('skips a feed-owned target, writes the others, and does not stop', async () => {
    await resetToBefore();
    const [source] = await db
      .insert(schema.eventSources)
      .values({
        key: 'batch034:feed-owned',
        provider: 'luma',
        label: 'Rehearsal source',
        syncMode: 'ics',
        calendarId: 'batch034-rehearsal',
      })
      .returning();
    await db
      .update(schema.events)
      .set({ sourceId: source!.id })
      .where(eq(schema.events.slug, 'claude-meetup'));
    const [feedRow] = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.slug, 'claude-meetup'));

    expect(await run0021Error()).toBe('');

    const [afterRun] = await db
      .select()
      .from(schema.events)
      .where(eq(schema.events.slug, 'claude-meetup'));
    expect(afterRun).toEqual(feedRow);
    const [neighbour] = await db
      .select({ description: schema.events.description })
      .from(schema.events)
      .where(eq(schema.events.slug, 'claude-meetup-indore'));
    expect(neighbour!.description).toBe(after('claude-meetup-indore'));

    await resetToBefore();
    await db.delete(schema.eventSources).where(eq(schema.eventSources.id, source!.id));
  });

  it.each<Holds>(['null', 'old', 'new'])(
    'skips a Baserow target holding %s text, writes the others, and does not stop',
    async (holds) => {
      await resetToBefore();
      const slug = 'claude-impact-lab-september';
      const description = holds === 'new' ? after(slug) : holds === 'old' ? OLD[slug]! : null;
      await db
        .update(schema.events)
        .set({ contentAuthority: 'baserow', description })
        .where(eq(schema.events.slug, slug));
      const [baserowRow] = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.slug, slug));

      expect(await run0021Error()).toBe('');

      const [afterRun] = await db.select().from(schema.events).where(eq(schema.events.slug, slug));
      expect(afterRun).toEqual(baserowRow);
      const [neighbour] = await db
        .select({ description: schema.events.description })
        .from(schema.events)
        .where(eq(schema.events.slug, 'claude-conversation-september'));
      expect(neighbour!.description).toBe(after('claude-conversation-september'));
    },
  );

  it('still stops at the end when a curated target it owns is left with no description', async () => {
    await resetToBefore();
    // Curated, but NULL where the guard expects the published sentence: skipped, so incomplete.
    await db
      .update(schema.events)
      .set({ description: null })
      .where(eq(schema.events.slug, 'claude-impact-lab-september'));

    expect(await run0021Error()).toMatch(
      /^0021 stopped: no description after the migration on claude-impact-lab-september\. /,
    );
  });

  it('names every curated target left with no description, and no Baserow or feed row', async () => {
    await resetToBefore();
    const [source] = await db
      .insert(schema.eventSources)
      .values({
        key: 'batch034:closing-check',
        provider: 'luma',
        label: 'Rehearsal source',
        syncMode: 'ics',
        calendarId: 'batch034-closing-check',
      })
      .returning();
    // Two curated targets the guards skip, both left NULL.
    await db
      .update(schema.events)
      .set({ description: null })
      .where(
        inArray(schema.events.slug, [
          'claude-impact-lab-september',
          'claude-conversation-september',
        ]),
      );
    // NULL too, but another writer's: a feed row, and a Baserow row the feed also owns.
    await db
      .update(schema.events)
      .set({ sourceId: source!.id })
      .where(eq(schema.events.slug, 'claude-meetup'));
    await db
      .update(schema.events)
      .set({ contentAuthority: 'baserow', sourceId: source!.id })
      .where(eq(schema.events.slug, 'claude-code-impact-lab-october'));

    expect(await run0021Error()).toMatch(
      /^0021 stopped: no description after the migration on claude-conversation-september, claude-impact-lab-september\. /,
    );
    const others = await db
      .select({ slug: schema.events.slug, description: schema.events.description })
      .from(schema.events)
      .where(inArray(schema.events.slug, ['claude-meetup', 'claude-code-impact-lab-october']));
    expect(others.map((o) => o.description)).toEqual([null, null]);

    await resetToBefore();
    await db.delete(schema.eventSources).where(eq(schema.eventSources.id, source!.id));
  });

  it('writes none of the 24 when every target is feed-owned, or every one is a Baserow row', async () => {
    await resetToBefore();
    const [source] = await db
      .insert(schema.eventSources)
      .values({
        key: 'batch034:every-target',
        provider: 'luma',
        label: 'Rehearsal source',
        syncMode: 'ics',
        calendarId: 'batch034-every-target',
      })
      .returning();
    for (const owner of [{ sourceId: source!.id }, { contentAuthority: 'baserow' as const }]) {
      await resetToBefore();
      await db.update(schema.events).set(owner).where(inArray(schema.events.slug, TARGETS));
      const before = await rows();

      expect(await run0021Error()).toBe('');
      expect(await rows()).toEqual(before);
    }

    await resetToBefore();
    await db.delete(schema.eventSources).where(eq(schema.eventSources.id, source!.id));
  });
});

describe('migration 0021 on production as it stood on 14 December 2026', () => {
  const CASES: Record<(typeof BASEROW)[number], Holds>[] = [
    // As read on 14 December: the September row has its old sentence, October none.
    { 'claude-impact-lab-september': 'old', 'claude-code-impact-lab-october': 'null' },
    // Vishal enters the approved copy in Baserow before db:migrate runs.
    { 'claude-impact-lab-september': 'new', 'claude-code-impact-lab-october': 'new' },
    // Somebody clears both in Baserow.
    { 'claude-impact-lab-september': 'null', 'claude-code-impact-lab-october': 'null' },
    // One entered, one not.
    { 'claude-impact-lab-september': 'new', 'claude-code-impact-lab-october': 'null' },
    { 'claude-impact-lab-september': 'old', 'claude-code-impact-lab-october': 'new' },
  ];

  it.each(CASES)('succeeds and changes no row when the Baserow rows hold %o', async (holds) => {
    await toProductionState(holds);
    const before = await everything();

    expect(await run0021Error()).toBe('');
    expect(await everything()).toEqual(before);

    // A re-run, as after a failure later in the same `db:migrate`.
    expect(await run0021Error()).toBe('');
    expect(await everything()).toEqual(before);
  });

  it('is recorded by the real migrator with 0000-0020 applied, changing no row, and stays in sync', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'wc-0021-'));
    const client = new PGlite();
    try {
      // A database migrated to 0020 only, as production is.
      cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
      const journalPath = join(folder, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
        entries: { tag: string }[];
      };
      const through0020 = journal.entries.findIndex((e) => e.tag.startsWith('0021_'));
      expect(through0020).toBe(21);
      writeFileSync(
        journalPath,
        JSON.stringify({ ...journal, entries: journal.entries.slice(0, through0020) }),
      );
      rmSync(join(folder, '0021_events_archive_descriptions.sql'));

      const base = drizzle(client, { schema });
      const prod = Object.assign(base, { $close: () => client.close() }) as Database;
      await migrate(base, { migrationsFolder: folder });
      // The importer names every column in `db/schema.ts`, so `media` needs the ones 0023 adds.
      // The migrator runs 0023 again below, where it changes nothing.
      await client.exec(
        readFileSync(join(MIGRATIONS_FOLDER, `${journal.entries[23]!.tag}.sql`), 'utf8'),
      );
      await importRecords(prod);
      await toProductionState(
        { 'claude-impact-lab-september': 'old', 'claude-code-impact-lab-october': 'null' },
        prod,
      );

      const applied = async () =>
        toAppliedRows((await prod.execute(sql.raw(APPLIED_MIGRATIONS_SQL))).rows);
      const before = await everything(prod);
      const status0 = compareMigrations(repositoryMigrations(), await applied());
      expect(status0.pending.map((m) => [m.tag, m.skipped])).toEqual([
        ['0021_events_archive_descriptions', false],
        ['0022_events_luma_placeholder', false],
        ['0023_media_storage_and_consent_record', false],
      ]);

      await migrate(base, { migrationsFolder: MIGRATIONS_FOLDER });

      const recorded = await applied();
      expect(recorded).toHaveLength(24);
      const files = readMigrationFiles({ migrationsFolder: MIGRATIONS_FOLDER });
      expect(recorded.slice(21).map((m) => m.hash)).toEqual([
        files[21]!.hash,
        files[22]!.hash,
        files[23]!.hash,
      ]);
      const status1 = compareMigrations(repositoryMigrations(), recorded);
      expect(status1.inSync).toBe(true);
      expect(status1.latest).toBe('0023_media_storage_and_consent_record');
      expect(status1.applied.every((m) => m.note === undefined)).toBe(true);
      expect(await everything(prod)).toEqual(before);

      // A second db:migrate has nothing to do.
      await migrate(base, { migrationsFolder: MIGRATIONS_FOLDER });
      expect(await applied()).toEqual(recorded);
      expect(await everything(prod)).toEqual(before);
    } finally {
      await client.close();
      rmSync(folder, { recursive: true, force: true });
    }
  }, 180_000);

  it('records 0021 on a database built from empty, where it has no rows to write', async () => {
    const fresh = await createTestDatabase();
    try {
      const recorded = toAppliedRows((await fresh.execute(sql.raw(APPLIED_MIGRATIONS_SQL))).rows);
      expect(compareMigrations(repositoryMigrations(), recorded).inSync).toBe(true);
      expect(await fresh.select().from(schema.events)).toEqual([]);
    } finally {
      await fresh.$close();
    }
  }, 180_000);
});
