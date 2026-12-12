/**
 * READING THE WHOLE DATABASE, ONCE, WITHOUT WRITING TO IT.
 *
 * One transaction, `REPEATABLE READ READ ONLY`: every table is read from the
 * same snapshot, so a member who saves a project halfway through the export
 * is either entirely in the backup or entirely not, and Postgres itself
 * refuses any write on this connection while it runs.
 *
 * Every table in `public` is exported except the ones in `EXCLUDED_TABLES`,
 * so a table added by a later migration is in the next night's backup without
 * anybody remembering to list it. One query per table, and Postgres does the
 * work: it serialises the rows and computes the count and checksum the
 * restore is checked against.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from '../schema';
import { encryptBackup, publicKeyFromPem } from './crypto';
import {
  FORMAT,
  FORMAT_VERSION,
  packBackup,
  type AppliedMigration,
  type Backup,
  type BackupColumn,
  type BackupManifest,
  type BackupSequence,
  type BackupTable,
} from './format';

export type AnyDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;
type Executor = Pick<AnyDatabase, 'execute'>;

/**
 * Left out on purpose. Both hold short-lived credentials rather than records,
 * and a restored database is better off without them.
 */
export const EXCLUDED_TABLES: Readonly<Record<string, string>> = {
  sessions:
    'Staff sign-in sessions. The token column is the session cookie itself and every session ends within 12 hours; staff sign in again after a restore.',
  verifications: 'Pending magic links, valid for 10 minutes. There is nothing in them to restore.',
};

/** Node-postgres, Neon and PGlite answer `{ rows }`; Neon over HTTP answers the array. */
export function rowsOf<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : (result as { rows: T[] }).rows) as T[];
}

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * The session settings that decide how values print as text. Both the export
 * and the verification set them, so the same row prints the same way on
 * Neon and on a laptop: timestamps in UTC, floats at full precision.
 */
export function sessionSettingsSql(statementTimeoutMs: number): SQL {
  return sql`select
    set_config('TimeZone', 'UTC', true),
    set_config('extra_float_digits', '3', true),
    set_config('bytea_output', 'hex', true),
    set_config('IntervalStyle', 'postgres', true),
    set_config('statement_timeout', ${String(statementTimeoutMs)}, true)`;
}

function rowsSource(table: string, columns: readonly BackupColumn[]): string {
  const list = columns.map((c) => quoteIdent(c.name)).join(', ');
  return `select to_jsonb(t) as j, to_jsonb(t)::text as r from (select ${list} from public.${quoteIdent(table)}) t`;
}

const DIGEST = `count(*)::int as rows, md5(coalesce(string_agg(r, E'\\n' order by r collate "C"), '')) as checksum`;

/**
 * A table's row count and checksum: MD5 over each row's `jsonb` text, sorted
 * bytewise, so neither the physical row order nor the database's collation
 * changes it. Only the backup's own columns are read, so a column a later
 * migration added does not change the answer.
 */
export function tableDigestSql(table: string, columns: readonly BackupColumn[]): SQL {
  return sql.raw(`select ${DIGEST} from (${rowsSource(table, columns)}) s`);
}

function tableExportSql(table: string, columns: readonly BackupColumn[]): SQL {
  return sql.raw(
    `select ${DIGEST}, coalesce(jsonb_agg(j order by r collate "C"), '[]'::jsonb)::text as data ` +
      `from (${rowsSource(table, columns)}) s`,
  );
}

export interface Catalog {
  serverVersion: string;
  tables: { name: string; columns: BackupColumn[] }[];
  enums: Record<string, string[]>;
  sequences: BackupSequence[];
  migrations: AppliedMigration[];
}

export async function readCatalog(db: Executor): Promise<Catalog> {
  const columns = rowsOf<{ table: string; name: string; type: string }>(
    await db.execute(sql`
      select c.relname as "table", a.attname as name, format_type(a.atttypid, a.atttypmod) as type
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where n.nspname = 'public' and c.relkind = 'r' and a.attgenerated = ''
      order by c.relname, a.attnum`),
  );
  const tables = new Map<string, BackupColumn[]>();
  for (const column of columns) {
    const list = tables.get(column.table) ?? [];
    list.push({ name: column.name, type: column.type });
    tables.set(column.table, list);
  }

  const enums = rowsOf<{ name: string; labels: string[] }>(
    await db.execute(sql`
      select t.typname as name, array_agg(e.enumlabel::text order by e.enumsortorder) as labels
      from pg_type t
      join pg_enum e on e.enumtypid = t.oid
      join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'public'
      group by t.typname
      order by t.typname`),
  );

  const sequences = rowsOf<{ name: string; lastValue: string | null }>(
    await db.execute(sql`
      select sequencename as name, last_value::text as "lastValue"
      from pg_sequences
      where schemaname = 'public'
      order by sequencename`),
  );

  const [meta] = rowsOf<{ version: string; migrated: boolean }>(
    await db.execute(sql`
      select current_setting('server_version') as version,
             to_regclass('drizzle.__drizzle_migrations') is not null as migrated`),
  );
  const migrations = meta!.migrated
    ? rowsOf<{ hash: string; created_at: string | number }>(
        await db.execute(
          sql`select hash, created_at from drizzle.__drizzle_migrations order by created_at, id`,
        ),
      ).map((row) => ({ hash: row.hash, createdAt: Number(row.created_at) }))
    : [];

  return {
    serverVersion: meta!.version,
    tables: [...tables].map(([name, list]) => ({ name, columns: list })),
    enums: Object.fromEntries(enums.map((e) => [e.name, e.labels])),
    sequences,
    migrations,
  };
}

export interface ExportOptions {
  now?: Date;
  commit?: string | null;
  statementTimeoutMs?: number;
}

export async function exportDatabase(
  db: AnyDatabase,
  options: ExportOptions = {},
): Promise<Backup> {
  const createdAt = (options.now ?? new Date()).toISOString();

  return db.transaction(
    async (tx) => {
      await tx.execute(sessionSettingsSql(options.statementTimeoutMs ?? 20_000));
      const catalog = await readCatalog(tx);

      const tables: BackupTable[] = [];
      const data: string[] = [];
      for (const { name, columns } of catalog.tables) {
        if (Object.hasOwn(EXCLUDED_TABLES, name)) continue;
        const [row] = rowsOf<{ rows: number; checksum: string; data: string }>(
          await tx.execute(tableExportSql(name, columns)),
        );
        tables.push({ name, columns, rows: Number(row!.rows), checksum: row!.checksum });
        data.push(row!.data);
      }

      const manifest: BackupManifest = {
        format: FORMAT,
        version: FORMAT_VERSION,
        createdAt,
        commit: options.commit ?? null,
        serverVersion: catalog.serverVersion,
        migrations: catalog.migrations,
        enums: catalog.enums,
        sequences: catalog.sequences,
        excluded: Object.fromEntries(
          catalog.tables
            .filter((t) => Object.hasOwn(EXCLUDED_TABLES, t.name))
            .map((t) => [t.name, EXCLUDED_TABLES[t.name]!]),
        ),
        tables,
      };
      return { manifest, data };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/**
 * Export, compress and encrypt, in that order. The recipients are parsed
 * first, so a bad key fails before the database is touched, and plaintext
 * never leaves this function.
 */
export async function createEncryptedBackup(
  db: AnyDatabase,
  recipientPems: readonly string[],
  options: ExportOptions = {},
): Promise<{ file: Buffer; manifest: BackupManifest }> {
  const recipients = recipientPems.map(publicKeyFromPem);
  if (recipients.length === 0) throw new Error('No backup public key is configured.');
  const backup = await exportDatabase(db, options);
  return { file: encryptBackup(packBackup(backup), recipients), manifest: backup.manifest };
}
