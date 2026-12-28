/**
 * THE NIGHTLY ENCRYPTED DATABASE BACKUP.
 *
 * Vercel Cron calls this once a night (22:45 UTC in `vercel.json`; Hobby only
 * promises the hour, and either way it runs after the events sync). It exports
 * every table, encrypts the export to the public keys committed in
 * `db/backup/recipients.ts`, stores it in Vercel Blob and prunes old backups.
 * The whole job is `src/server/backup.ts`; restoring is
 * `docs/runbook-backups.md`.
 *
 * Refuses, rather than half-works, in three cases:
 *
 *   503  no `CRON_SECRET`. An open endpoint that reads the whole database is
 *        not something to leave running because a variable was forgotten.
 *   401  the wrong bearer.
 *   503  no public key committed. Nothing is stored unencrypted, ever.
 *
 * 200 is a stored backup. 207 is a stored backup whose old-backup pruning
 * failed or was left for the next night.
 *
 * Then it deletes the files of event photos removed more than 30 days ago
 * (`src/server/photos/purge.ts`): after the backup, and only when it succeeded.
 * A failure there is logged and answered as 207 too, and the next night tries again.
 */
import type { APIRoute } from 'astro';
import { pooledDb } from '../../../../db/pool';
import { BACKUP_RECIPIENTS } from '../../../../db/backup/recipients';
import { RETENTION_CUTOFF_MS, runNightlyBackup, vercelBlobStore } from '@/server/backup';
import { secretMatches } from '@/server/integrations/baserow/webhook';
import { purgeStoredPhotos } from '@/server/photos/purge';

export const prerender = false;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** Never throws: the backup is stored, and that is what this job is for. */
async function purge(elapsedMs: number): Promise<{ deleted: number } | 'time' | 'failed'> {
  if (elapsedMs > RETENTION_CUTOFF_MS) return 'time';
  try {
    return { deleted: await purgeStoredPhotos(pooledDb()) };
  } catch (error) {
    console.error('[cron/db-backup] The backup is stored, but deleting photo files failed.', error);
    return 'failed';
  }
}

async function run(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error('[cron/db-backup] CRON_SECRET is not set. Refusing to run.');
    return json({ error: 'Not configured.' }, 503);
  }
  if (!secretMatches(request.headers.get('authorization'), `Bearer ${secret}`)) {
    return json({ error: 'Not authorised.' }, 401);
  }
  if (BACKUP_RECIPIENTS.length === 0) {
    console.error(
      '[cron/db-backup] No public key in db/backup/recipients.ts. Refusing to store a backup.',
    );
    return json({ error: 'No backup key configured.' }, 503);
  }

  try {
    const result = await runNightlyBackup({
      db: pooledDb(),
      store: vercelBlobStore(),
      recipients: BACKUP_RECIPIENTS,
      commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
    });
    const photos = await purge(result.elapsedMs);
    console.log(
      `[cron/db-backup] Stored ${result.createdAt}: ${result.tables} tables, ${result.rows} rows, ` +
        `${result.bytes} bytes in ${result.elapsedMs} ms. Retention: ${JSON.stringify(result.retention)}. ` +
        `Photo files: ${JSON.stringify(photos)}.`,
    );
    const done = 'kept' in result.retention && typeof photos === 'object';
    return json({ ok: true, ...result, photos }, done ? 200 : 207);
  } catch (error) {
    console.error('[cron/db-backup] Backup failed. No old backup was deleted.', error);
    return json({ ok: false, error: 'Backup failed.' }, 500);
  }
}

/** Vercel Cron issues a GET. */
export const GET: APIRoute = ({ request }) => run(request);

/** Accepted too, so a backup can be taken by hand before a risky change. */
export const POST: APIRoute = ({ request }) => run(request);
