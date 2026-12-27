/**
 * WHICH MIGRATIONS DOES THIS DATABASE HAVE? Read-only.
 *
 * `npm run db:status`. Reads `DATABASE_URL`, compares its migrations table
 * with `db/migrations/meta/_journal.json`, and prints every migration as
 * applied, pending or unknown (in the database, not in this checkout).
 *
 *     exit 0   in sync: nothing pending, nothing unknown
 *     exit 1   something is pending or unknown
 *     exit 2   the check could not run (no DATABASE_URL, no connection)
 *
 * Run it before `npm run db:migrate`, to see exactly what will be applied, and
 * after, to see that it was. `docs/runbook-database-changes.md` has the whole
 * procedure.
 *
 * ── READ-ONLY ───────────────────────────────────────────────────────────
 *
 * Every statement runs inside `BEGIN TRANSACTION READ ONLY`, which ends in a
 * ROLLBACK, and every statement is a SELECT. PostgreSQL refuses a write in a
 * read-only transaction, so even a mistake here cannot change the database.
 * Unlike `db:migrate`, it does not create the `drizzle` schema when it is
 * missing: an empty database reports every migration pending.
 *
 * ── WHAT IT PRINTS ABOUT THE CONNECTION ─────────────────────────────────
 *
 * The host, and nothing else from `DATABASE_URL`. A driver error is printed
 * with the URL, user name and password cut out.
 *
 * The driver is chosen from the host as `db/pool.ts` chooses it: Neon's
 * WebSocket client for a Neon host, node-postgres for anything else. Both
 * hold one session, which the read-only transaction needs.
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client as NeonClient } from '@neondatabase/serverless';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { Client as NodeClient } from 'pg';
import { databaseUrl } from './env';
import { MIGRATIONS_FOLDER } from './migrate';
import {
  APPLIED_MIGRATIONS_SQL,
  MIGRATIONS_TABLE,
  compareMigrations,
  toAppliedRows,
  type AppliedRow,
  type MigrationStatus,
  type RepositoryMigration,
} from './migration-status';
import { isNeonUrl } from './pool';

/** What this file needs from a connection. node-postgres, Neon's client and PGlite all fit. */
export interface SqlClient {
  query(text: string): Promise<{ rows: unknown[] }>;
}

export interface StatusClient extends SqlClient {
  connect(): Promise<unknown>;
  end(): Promise<unknown>;
}

/** The journal's migrations, each with the hash `db:migrate` records for its file. */
export function repositoryMigrations(folder: string = MIGRATIONS_FOLDER): RepositoryMigration[] {
  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string; when: number }[];
  };
  // Drizzle's own reader, so the hash is computed exactly as the migrator computes it.
  const files = readMigrationFiles({ migrationsFolder: folder });
  return journal.entries.map((entry, i) => ({
    tag: entry.tag,
    when: entry.when,
    hash: files[i]!.hash,
  }));
}

/**
 * The migrations table, read in a read-only transaction that is rolled back.
 * `null` when the table does not exist.
 */
export async function readAppliedMigrations(client: SqlClient): Promise<AppliedRow[] | null> {
  await client.query('begin transaction read only');
  try {
    const { rows } = await client.query(
      `select to_regclass('${MIGRATIONS_TABLE}') is not null as present`,
    );
    if (!(rows[0] as { present: boolean }).present) return null;
    return toAppliedRows((await client.query(APPLIED_MIGRATIONS_SQL)).rows);
  } finally {
    await client.query('rollback');
  }
}

/** The host of a connection string, and nothing else from it. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname || '(no host)';
  } catch {
    return '(DATABASE_URL is not a URL)';
  }
}

/** `message` with the connection string, user name and password removed. */
export function redact(message: string, url: string): string {
  const secrets = [url];
  try {
    const { username, password } = new URL(url);
    for (const part of [username, password]) {
      if (part) secrets.push(part, decodeURIComponent(part));
    }
  } catch {
    // Not a URL: only the whole string is known to be secret.
  }
  return secrets
    .filter((secret) => secret.length > 0)
    .sort((a, b) => b.length - a.length)
    .reduce((text, secret) => text.split(secret).join('[redacted]'), message);
}

/**
 * The client for this host. A dropped connection rejects the waiting query,
 * which `runStatus` reports, and also emits `error`: with no listener, that
 * would crash the process first, with exit 1.
 */
export function clientFor(url: string): StatusClient {
  const client = isNeonUrl(url)
    ? new NeonClient({ connectionString: url })
    : new NodeClient({ connectionString: url });
  client.on('error', () => undefined);
  return client;
}

const iso = (when: number) => (Number.isFinite(when) ? new Date(when).toISOString() : String(when));

export function formatStatus(
  status: MigrationStatus,
  { host, tableMissing }: { host: string; tableMissing: boolean },
): string {
  const lines = [`Database host: ${host} (read-only check)`];
  if (tableMissing) {
    lines.push(`No ${MIGRATIONS_TABLE} table: nothing has been applied by db:migrate.`);
  }

  lines.push('', `Applied (${status.applied.length}):`);
  for (const m of status.applied) {
    const note =
      m.note === 'changed'
        ? '  ! the file has changed since it was applied (hash differs)'
        : m.note === 'retimed'
          ? '  ! recorded under another journal `when`; matched by its hash'
          : '';
    lines.push(`  ${m.tag}${note}`);
  }

  lines.push('', `Pending (${status.pending.length}):`);
  for (const m of status.pending) {
    const note = m.skipped
      ? '  ! db:migrate will SKIP this: its `when` is older than the newest applied migration'
      : '';
    lines.push(`  ${m.tag}${note}`);
  }

  lines.push('', `Unknown, in the database but not in this checkout (${status.unknown.length}):`);
  for (const row of status.unknown) {
    lines.push(
      `  row ${row.id}: when ${row.createdAt} (${iso(row.createdAt)}), hash ${row.hash.slice(0, 12)}`,
    );
  }

  lines.push(
    '',
    status.inSync
      ? `In sync. Latest applied: ${status.latest ?? '(none)'}.`
      : `NOT in sync: ${status.pending.length} pending, ${status.unknown.length} unknown. Latest applied: ${status.latest ?? '(none)'}.`,
  );
  return lines.join('\n');
}

/**
 * The whole check: its exit code, and what to print.
 *
 * `end()` is not awaited. Once a connection has failed, Neon's client never
 * finishes ending it, and Node would run out of work and exit 0 with nothing
 * printed.
 */
export async function runStatus(
  url: string,
  connect: (url: string) => StatusClient = clientFor,
  folder: string = MIGRATIONS_FOLDER,
): Promise<{ code: 0 | 1 | 2; output: string }> {
  const host = hostOf(url);
  let client: StatusClient | undefined;
  try {
    const repository = repositoryMigrations(folder);
    client = connect(url);
    await client.connect();
    const rows = await readAppliedMigrations(client);
    const status = compareMigrations(repository, rows ?? []);
    return {
      code: status.inSync ? 0 : 1,
      output: formatStatus(status, { host, tableMissing: rows === null }),
    };
  } catch (error) {
    const e = (error ?? {}) as { code?: unknown; message?: unknown };
    const detail = [e.code, e.message].filter((part) => part).join(' ') || 'the connection failed';
    return { code: 2, output: `db:status could not read ${host}: ${redact(String(detail), url)}` };
  } finally {
    client?.end().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  let url: string;
  try {
    url = databaseUrl();
  } catch (error) {
    console.error(`db:status: ${(error as Error).message}`);
    process.exit(2);
  }
  runStatus(url).then(({ code, output }) => {
    (code === 2 ? console.error : console.log)(output);
    process.exit(code);
  });
}
