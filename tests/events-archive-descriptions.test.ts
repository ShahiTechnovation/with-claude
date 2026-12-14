/**
 * MIGRATION 0021, ON A REAL DATABASE (PGlite, every migration).
 *
 * The record is imported, then put back the way the database stood before this
 * migration: the 21 rooms whose About was the summary have a NULL description,
 * and the 3 revised rooms hold the sentence they published. Then 0021's
 * statements run twice. After the first run the database has to read back
 * exactly as `src/data/events.ts` says, the second run has to change nothing,
 * a row somebody has edited since must be left alone, and a Baserow-adopted
 * row must stop the migration before any write.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq, inArray, sql } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import { importRecords } from '../db/import';
import * as schema from '../db/schema';
import { loadRecordSet } from '../src/data/source-db';
import { tsRecordSet } from '../src/data/source-ts';

let db: TestDatabase;

/** slug → the description the database carried before 0021 ran. */
const BEFORE = new Map<string, string | null>(
  tsRecordSet().events.map((event) => [event.slug, event.description ?? null]),
);

function statements(): string[] {
  return readFileSync(
    join(process.cwd(), 'db/migrations/0021_events_archive_descriptions.sql'),
    'utf8',
  )
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function run0021() {
  for (const statement of statements()) await db.execute(sql.raw(statement));
}

/** The database as it stood before 0021: no description where this batch adds one. */
async function resetToBefore() {
  for (const [slug, description] of BEFORE) {
    await db.update(schema.events).set({ description: null }).where(eq(schema.events.slug, slug));
    void description;
  }
  // The three revised rooms keep the sentence they published, so the guard that
  // replaces (rather than fills) a description is exercised too.
  for (const slug of [
    'claude-code-workshop-september',
    'claude-conversation-september',
    'claude-impact-lab-september',
  ]) {
    await db
      .update(schema.events)
      .set({
        description:
          slug === 'claude-code-workshop-september'
            ? 'A free hands-on workshop: a tour of Claude.ai, Claude Code, the Anthropic API and MCP, then a guided build of a small project with Claude Code.'
            : slug === 'claude-conversation-september'
              ? 'A small, focused evening for founders and builders around one question. The room picks a real problem worth solving — and the Impact Lab builds the answer.'
              : 'Teams take the problem that came out of the Claude Conversation, prototype a solution with Claude, test it, and demo by evening.',
      })
      .where(eq(schema.events.slug, slug));
  }
}

/** Whole rows, so the no-op check would catch any column moving, not just the description. */
const rows = async () => db.select().from(schema.events).orderBy(schema.events.slug);

beforeAll(async () => {
  db = await createTestDatabase();
  await importRecords(db);
}, 180_000);

afterAll(async () => {
  await db?.$close();
});

describe('migration 0021: the past archive descriptions', () => {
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

  it('stops before any write when a target row is feed-owned', async () => {
    await resetToBefore();
    const [source] = await db
      .insert(schema.eventSources)
      .values({
        key: 'batch032:feed-owned',
        provider: 'luma',
        label: 'Rehearsal source',
        syncMode: 'ics',
        calendarId: 'batch032-rehearsal',
      })
      .returning();
    await db
      .update(schema.events)
      .set({ sourceId: source!.id })
      .where(eq(schema.events.slug, 'claude-meetup'));

    const before = await rows();
    await expect(run0021()).rejects.toThrow(/0021 stopped before any change/);

    expect(await rows()).toEqual(before);
  });

  it('stops before any write when a target row is a Baserow row', async () => {
    await resetToBefore();
    await db
      .update(schema.events)
      .set({ contentAuthority: 'baserow' })
      .where(eq(schema.events.slug, 'agent-and-learn-workshop'));

    await expect(run0021()).rejects.toThrow(/0021 stopped before any change/);

    const [row] = await db
      .select({ description: schema.events.description })
      .from(schema.events)
      .where(eq(schema.events.slug, 'agent-and-learn-workshop'));
    expect(row!.description).toBeNull();
    const [before] = await db
      .select({ description: schema.events.description })
      .from(schema.events)
      .where(eq(schema.events.slug, 'claude-meetup'));
    expect(before!.description).toBeNull();
  });
});
