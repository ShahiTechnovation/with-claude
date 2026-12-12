/**
 * `/api/health` with the cron bearer reports the database's migration state;
 * without it, it still runs no query at all.
 *
 * The database is PGlite, migrated by the same migrator `npm run db:migrate`
 * uses, so the migrations table is the real one. Expectations come from the
 * committed journal, so a new migration needs no change here.
 */
import { readFileSync } from 'node:fs';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import { MIGRATIONS_TABLE } from '../db/migration-status';

const table = sql.raw(MIGRATIONS_TABLE);

const state = vi.hoisted(() => ({ db: undefined as unknown, calls: 0 }));
vi.mock('../db/pool', () => ({
  pooledDb: () => {
    state.calls += 1;
    return state.db;
  },
}));

import { GET as health } from '../src/pages/api/health';

const { entries } = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as {
  entries: { tag: string; when: number }[];
};
const last = entries.at(-1)!;
const BEARER = { authorization: 'Bearer cron-secret-for-tests' };

let db: TestDatabase;

const call = async (headers: Record<string, string> = {}) => {
  const response = (await health({
    request: new Request('https://www.withclaude.in/api/health/', { headers }),
  } as never)) as Response;
  return { status: response.status, body: await response.json() };
};

/** Runs `change` against the migrations table, calls health, then puts the table back. */
async function withMigrationsTable(change: SQL) {
  await db.execute(sql`begin`);
  try {
    await db.execute(change);
    return await call(BEARER);
  } finally {
    await db.execute(sql`rollback`);
  }
}

beforeAll(async () => {
  db = await createTestDatabase();
  state.db = db;
}, 60_000);

afterAll(async () => {
  await db?.$close();
});

afterEach(() => {
  vi.unstubAllEnvs();
  state.calls = 0;
});

describe('/api/health migration state', () => {
  it('is not reported, and nothing touches the database, without the bearer', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    expect(await call()).toEqual({ status: 200, body: { ok: true } });
    expect(await call({ authorization: 'Bearer wrong' })).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(state.calls).toBe(0);
  });

  it('gives the latest applied tag and no pending migrations when the database is in sync', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    vi.stubEnv('DATABASE_URL', 'postgresql://health@127.0.0.1:5432/health');
    const { status, body } = await call(BEARER);
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.migrations).toEqual({ latest: last.tag, pending: 0, unknown: 0 });
  });

  it('counts a migration the database lacks as pending', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    const { body } = await withMigrationsTable(
      sql`delete from ${table} where created_at = ${last.when}`,
    );
    expect(body.migrations).toEqual({ latest: entries.at(-2)!.tag, pending: 1, unknown: 0 });
  });

  it('counts a row this deployment does not know as unknown', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    const { body } = await withMigrationsTable(
      sql`insert into ${table} (hash, created_at) values ('from-another-branch', ${last.when + 60_000})`,
    );
    expect(body.migrations).toEqual({ latest: last.tag, pending: 0, unknown: 1 });
  });

  it('reports null, and keeps the database reachable, when the table cannot be read', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    vi.stubEnv('DATABASE_URL', 'postgresql://health@127.0.0.1:5432/health');
    const { status, body } = await withMigrationsTable(
      sql`alter table ${table} rename to moved_away`,
    );
    expect(status).toBe(200);
    expect(body.database.reachable).toBe(true);
    expect(body.migrations).toBeNull();
  });
});
