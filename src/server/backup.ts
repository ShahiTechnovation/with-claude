/**
 * THE NIGHTLY DATABASE BACKUP: EXPORT, ENCRYPT, STORE, PRUNE.
 *
 * Neon's free plan can restore at most six hours back, and nothing else held
 * a copy of the database. So once a night `/api/cron/db-backup` reads every
 * table in one read-only snapshot, encrypts the result to the public keys in
 * `db/backup/recipients.ts`, and stores the file in the site's Vercel Blob
 * store. Restoring is a laptop job with the private key
 * (`docs/runbook-backups.md`).
 *
 * ── WHERE THE FILES GO ───────────────────────────────────────────────────
 *
 * `db-backups/<UTC time>-<32 random hex>.wcbak`. The store is a public one
 * (member uploads are served from it), so any file in it can be downloaded
 * by whoever has its URL. Two things make that acceptable here: the file is
 * encrypted to a key that is not on Vercel, and the 128 random bits make the
 * URL impossible to guess. Listing the store needs the store's credentials.
 * Files are written with a 60-second CDN cache, so a pruned backup stops
 * being served within a minute.
 *
 * ── HOW MANY ARE KEPT ────────────────────────────────────────────────────
 *
 * After a successful upload, and never otherwise (a broken night deletes
 * nothing): the newest backup of each of the last 30 days, the newest of each
 * of the last 12 weeks (weeks start Monday, UTC), and the newest 7 whatever
 * their dates, so a wrong clock cannot empty the store. Files under the
 * prefix whose names do not match are never touched. That is about 42 files
 * in steady state.
 *
 * ── WHAT IT COSTS ────────────────────────────────────────────────────────
 *
 * Blob on Hobby: one upload and one list a night are two of the 2,000
 * advanced operations a month (deletes are free); a few hundred KB each.
 * Function: one connection, one query per table, gzip and AES over a few MB;
 * seconds, most of it waiting on Neon. Retention is skipped (and left for the
 * next night) when the run has already taken 30 of its 40 seconds.
 *
 * ── HOW ANYONE KNOWS IT WORKED ───────────────────────────────────────────
 *
 * Each stored backup's time, size, tables and rows go in one
 * `integration_state` row, and so does the reason a failed one failed
 * (`src/server/nightly.ts`). `/api/health` reports the row and the morning
 * check reads it, so nothing has to list the store to find out.
 */
import { randomBytes } from 'node:crypto';
import { del, list, put } from '@vercel/blob';
import { createEncryptedBackup, type AnyDatabase } from '../../db/backup/export';
import { recordBackup, type BackupFailure } from './nightly';

export const BACKUP_PREFIX = 'db-backups/';
const NAME = /^db-backups\/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-[0-9a-f]{32}\.wcbak$/;
const DAY_MS = 86_400_000;

export const RETENTION = { days: 30, weeks: 12, newest: 7 } as const;

/** The run stops before retention after this long; the cap is 40 s. */
export const RETENTION_CUTOFF_MS = 30_000;

export interface BackupStore {
  put(pathname: string, body: Buffer): Promise<void>;
  list(prefix: string): Promise<string[]>;
  remove(pathnames: readonly string[]): Promise<void>;
}

export function vercelBlobStore(): BackupStore {
  return {
    async put(pathname, body) {
      await put(pathname, body, {
        access: 'public',
        addRandomSuffix: false,
        allowOverwrite: false,
        contentType: 'application/octet-stream',
        cacheControlMaxAge: 60,
        abortSignal: AbortSignal.timeout(20_000),
      });
    },
    async list(prefix) {
      const names: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ prefix, cursor, limit: 1000 });
        names.push(...page.blobs.map((blob) => blob.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return names;
    },
    async remove(pathnames) {
      if (pathnames.length > 0) await del([...pathnames]);
    },
  };
}

export function backupPathname(at: Date, random: string = randomBytes(16).toString('hex')): string {
  const stamp = at
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  return `${BACKUP_PREFIX}${stamp}-${random}.wcbak`;
}

/** Which stored backups to keep and which to delete, as of `now`. */
export function planRetention(
  pathnames: readonly string[],
  now: Date,
): { keep: string[]; remove: string[] } {
  const backups = pathnames
    .flatMap((pathname) => {
      const m = NAME.exec(pathname);
      if (!m) return [];
      const [, y, mo, d, h, mi, s] = m.map(Number);
      return [{ pathname, at: Date.UTC(y!, mo! - 1, d!, h!, mi!, s!) }];
    })
    .sort((a, b) => b.at - a.at || (a.pathname < b.pathname ? 1 : -1));

  const keep = new Set(backups.slice(0, RETENTION.newest).map((b) => b.pathname));
  const days = new Set<number>();
  const weeks = new Set<number>();
  for (const backup of backups) {
    const age = now.getTime() - backup.at;
    const day = Math.floor(backup.at / DAY_MS);
    const week = Math.floor((day + 3) / 7);
    if (age < RETENTION.days * DAY_MS && !days.has(day)) {
      days.add(day);
      keep.add(backup.pathname);
    }
    if (age < RETENTION.weeks * 7 * DAY_MS && !weeks.has(week)) {
      weeks.add(week);
      keep.add(backup.pathname);
    }
  }

  return {
    keep: backups.filter((b) => keep.has(b.pathname)).map((b) => b.pathname),
    remove: backups.filter((b) => !keep.has(b.pathname)).map((b) => b.pathname),
  };
}

export interface NightlyBackupOptions {
  db: AnyDatabase;
  store: BackupStore;
  recipients: readonly string[];
  commit?: string | null;
  now?: () => Date;
}

export interface NightlyBackupResult {
  createdAt: string;
  tables: number;
  rows: number;
  bytes: number;
  elapsedMs: number;
  retention: { kept: number; deleted: number } | { skipped: 'time' } | { failed: true };
}

export async function runNightlyBackup(
  options: NightlyBackupOptions,
): Promise<NightlyBackupResult> {
  const started = Date.now();
  const createdAt = options.now?.() ?? new Date();

  let step: BackupFailure = 'export';
  let backup: Awaited<ReturnType<typeof createEncryptedBackup>>;
  try {
    backup = await createEncryptedBackup(options.db, options.recipients, {
      now: createdAt,
      commit: options.commit ?? null,
    });
    step = 'upload';
    await options.store.put(backupPathname(createdAt), backup.file);
  } catch (error) {
    if (step === 'upload' && /store has been suspended/i.test(String(error))) {
      step = 'store-suspended';
    }
    await recordBackup(options.db, {
      lastFailure: { at: createdAt.toISOString(), reason: step },
    });
    throw error;
  }

  const { file, manifest } = backup;
  const stored = {
    tables: manifest.tables.length,
    rows: manifest.tables.reduce((sum, t) => sum + t.rows, 0),
    bytes: file.length,
  };
  // Before the pruning, which the 40-second cap may cut short.
  await recordBackup(options.db, {
    lastSuccess: { at: manifest.createdAt, ...stored },
    lastFailure: null,
  });

  let retention: NightlyBackupResult['retention'];
  if (Date.now() - started > RETENTION_CUTOFF_MS) {
    retention = { skipped: 'time' };
  } else {
    try {
      const plan = planRetention(await options.store.list(BACKUP_PREFIX), createdAt);
      await options.store.remove(plan.remove);
      retention = { kept: plan.keep.length, deleted: plan.remove.length };
    } catch (error) {
      console.error(
        '[cron/db-backup] The backup is stored, but pruning old backups failed.',
        error,
      );
      retention = { failed: true };
    }
  }

  return {
    createdAt: manifest.createdAt,
    ...stored,
    elapsedMs: Date.now() - started,
    retention,
  };
}
