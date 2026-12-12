/**
 * WHAT IS INSIDE A BACKUP, BEFORE IT IS ENCRYPTED.
 *
 * Gzipped UTF-8 text, one JSON value per line:
 *
 *   line 1        the manifest (below)
 *   line 2 + i    the rows of `manifest.tables[i]`, as the JSON array
 *                 Postgres produced (`jsonb_agg(to_jsonb(row))`)
 *
 * The rows are never parsed in JavaScript, on the way out or back in: a
 * table's line is handed to Postgres as one `jsonb` parameter and
 * `jsonb_populate_recordset` turns it back into rows of the table's own type.
 * That keeps every value exactly as Postgres printed it (a bigint past 2^53,
 * a numeric's scale, a timestamp's microseconds) and keeps the work on the
 * database rather than on the function's CPU. `jsonb` text never contains a
 * raw newline, which is what makes one line per table safe.
 *
 * The manifest carries what a restore needs to rebuild the schema and prove
 * the result: the migrations the database had applied, its enums and
 * sequences, and per table the columns, the row count and a checksum (MD5
 * over the rows' `jsonb` text, sorted bytewise; see `tableDigestSql()`).
 */
import { gunzipSync, gzipSync } from 'node:zlib';

export const FORMAT = 'with-claude-db-backup';
export const FORMAT_VERSION = 1;

export interface BackupColumn {
  name: string;
  /** `format_type()`: `text`, `timestamp with time zone`, `numeric(3,2)`, `report_status`. */
  type: string;
}

export interface BackupTable {
  name: string;
  columns: BackupColumn[];
  rows: number;
  checksum: string;
}

/** A row of `drizzle.__drizzle_migrations`: the file's SHA-256 and its journal `when`. */
export interface AppliedMigration {
  hash: string;
  createdAt: number;
}

export interface BackupSequence {
  name: string;
  /** As text, because a sequence is a bigint. Null when it was never used. */
  lastValue: string | null;
}

export interface BackupManifest {
  format: typeof FORMAT;
  version: typeof FORMAT_VERSION;
  createdAt: string;
  /** The deployment's commit when the cron wrote it; null from the CLI. */
  commit: string | null;
  serverVersion: string;
  migrations: AppliedMigration[];
  enums: Record<string, string[]>;
  sequences: BackupSequence[];
  /** Tables deliberately left out, with the reason. */
  excluded: Record<string, string>;
  tables: BackupTable[];
}

export interface Backup {
  manifest: BackupManifest;
  /** `data[i]` is the JSON array text of `manifest.tables[i]`. */
  data: string[];
}

export function packBackup(backup: Backup): Buffer {
  if (backup.data.length !== backup.manifest.tables.length) {
    throw new Error('Every table in the manifest needs exactly one data line.');
  }
  for (const [i, line] of backup.data.entries()) {
    if (line.includes('\n'))
      throw new Error(`The rows of ${backup.manifest.tables[i]!.name} span lines.`);
  }
  const text = [JSON.stringify(backup.manifest), ...backup.data].join('\n');
  return gzipSync(Buffer.from(text, 'utf8'));
}

export function unpackBackup(packed: Buffer): Backup {
  const lines = gunzipSync(packed).toString('utf8').split('\n');
  const manifest = JSON.parse(lines[0] ?? '') as BackupManifest;
  if (manifest.format !== FORMAT || manifest.version !== FORMAT_VERSION) {
    throw new Error(`Not a version ${FORMAT_VERSION} ${FORMAT} file.`);
  }
  const data = lines.slice(1);
  if (data.length !== manifest.tables.length || data.some((line) => !line.startsWith('['))) {
    throw new Error('The backup has a different number of tables than its manifest lists.');
  }
  return { manifest, data };
}
