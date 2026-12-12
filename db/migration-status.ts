/**
 * WHICH MIGRATIONS A DATABASE HAS, AGAINST THE ONES THIS CHECKOUT HAS.
 *
 * `npm run db:migrate` records each migration it applies as one row of
 * `drizzle.__drizzle_migrations`: the SHA-256 of the file and the journal's
 * `when` for it, stored as `created_at`. The tag is not stored, so this module
 * maps rows back to `db/migrations/meta/_journal.json`.
 *
 * Two facts about Drizzle's migrator shape the comparison:
 *
 *   · It applies a journal entry only when its `when` is later than the
 *     newest `created_at` in the table. An entry older than that is skipped
 *     without an error, so a pending entry that old is flagged `skipped`.
 *   · It never reads the hash. A row whose hash differs from today's file
 *     still counts as applied; the difference is reported, not repaired.
 *
 * Pure: no driver, no filesystem, no environment. `db/status.ts` (the CLI,
 * which also hashes the files) and `/api/health` (which has only the journal)
 * both call `compareMigrations()`.
 */

export const MIGRATIONS_TABLE = 'drizzle.__drizzle_migrations';

/** Every recorded migration, oldest first. Plain SQL so any client can run it. */
export const APPLIED_MIGRATIONS_SQL = `select id, hash, created_at from ${MIGRATIONS_TABLE} order by created_at, id`;

/** One journal entry, with the SHA-256 of its file when the caller has read it. */
export interface RepositoryMigration {
  tag: string;
  when: number;
  hash?: string;
}

/** One row of the migrations table. */
export interface AppliedRow {
  id: number;
  hash: string;
  createdAt: number;
}

export interface AppliedMigration {
  tag: string;
  when: number;
  /**
   * `changed`: the file's hash is not the one recorded when it was applied.
   * `retimed`: recorded under another `when`, matched by its hash instead.
   */
  note?: 'changed' | 'retimed';
}

export interface PendingMigration {
  tag: string;
  when: number;
  /** Older than the newest applied row, so `db:migrate` will not apply it. */
  skipped: boolean;
}

export interface MigrationStatus {
  applied: AppliedMigration[];
  pending: PendingMigration[];
  /** Rows that match no migration in this checkout. */
  unknown: AppliedRow[];
  /** The newest applied migration this checkout knows, by journal order. */
  latest: string | null;
  /** Nothing pending and nothing unknown. Notes on applied rows do not count. */
  inSync: boolean;
}

/** Rows from any driver: `id` and `created_at` may arrive as strings or bigints. */
export function toAppliedRows(rows: readonly unknown[]): AppliedRow[] {
  return rows.map((row) => {
    const r = row as { id: unknown; hash: unknown; created_at: unknown };
    return { id: Number(r.id), hash: String(r.hash), createdAt: Number(r.created_at) };
  });
}

export function compareMigrations(
  repository: readonly RepositoryMigration[],
  rows: readonly AppliedRow[],
): MigrationStatus {
  const matched = new Map<number, AppliedMigration>();
  const unmatched: AppliedRow[] = [];

  for (const row of rows) {
    const index = repository.findIndex((m, i) => m.when === row.createdAt && !matched.has(i));
    if (index === -1) {
      unmatched.push(row);
      continue;
    }
    const migration = repository[index]!;
    const changed = migration.hash !== undefined && migration.hash !== row.hash;
    matched.set(index, {
      tag: migration.tag,
      when: migration.when,
      ...(changed && { note: 'changed' }),
    });
  }

  const unknown = unmatched.filter((row) => {
    const index = repository.findIndex((m, i) => m.hash === row.hash && !matched.has(i));
    if (index === -1) return true;
    const migration = repository[index]!;
    matched.set(index, { tag: migration.tag, when: migration.when, note: 'retimed' });
    return false;
  });

  const newest = rows.reduce((max, row) => Math.max(max, row.createdAt), -Infinity);
  const applied: AppliedMigration[] = [];
  const pending: PendingMigration[] = [];
  repository.forEach((migration, index) => {
    const hit = matched.get(index);
    if (hit) applied.push(hit);
    else
      pending.push({ tag: migration.tag, when: migration.when, skipped: migration.when <= newest });
  });

  return {
    applied,
    pending,
    unknown,
    latest: applied.at(-1)?.tag ?? null,
    inSync: pending.length === 0 && unknown.length === 0,
  };
}
