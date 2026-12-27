/**
 * OPERATIONAL HEALTH, WITHOUT GIVING ANYTHING AWAY.
 *
 * §42 asks for a safe operational check, and the operative word is safe. The
 * temptation with a health endpoint is to make it useful by making it
 * detailed, and detail here means telling an unauthenticated caller which
 * credentials a deployment holds, which database it talks to and what version
 * it is running. So the rule for this file:
 *
 *   EVERY VALUE IS A BOOLEAN, A COUNT, A FIXED CODE OR A TIMESTAMP.
 *
 * Never a connection string, never a key, never a key prefix or length,
 * never an error message from a driver, never a hostname. `configured: true`
 * tells an operator what they need and an attacker nothing they can use.
 *
 * ── WHO GETS THE DATABASE CHECKED ────────────────────────────────────────
 *
 * Only a caller holding the cron bearer. A bare ping answers `{ ok: true }`
 * and runs no query: every query keeps Neon awake for five more minutes, so a
 * monitor pinging this every few minutes would by itself keep the database
 * awake all month, which is what ran the free allowance out in November 2026.
 * A bare ping therefore says the function answers, and no longer whether the
 * database does.
 *
 * With the bearer: "is the site up" is answered by the site being up, and the
 * thing that actually breaks independently is the connection to Neon from a
 * function in `sin1`. A `select 1` is the cheapest true answer to that, and
 * the reason `db.reachable` is worth a round trip.
 *
 * The event-source rows come from the same query batch because sync freshness
 * is the other thing that fails silently — a feed that stopped parsing three
 * weeks ago looks exactly like a quiet community until someone checks
 * `lastSyncedAt`.
 *
 * `backup` is the row the nightly backup writes: the last one stored (time,
 * size, tables, rows) and, if a later one failed, when and at which step. It
 * is read from the database and never from Vercel Blob, where every list
 * counts against a small monthly limit that uploads and backups share.
 *
 * `migrations` is the third: which migration the database has applied last,
 * and how many this deployment's journal has that the database does not. A
 * pending count above zero means this deployment's code is ahead of the
 * database, which is how a column a page reads goes missing. Rows
 * are matched by the journal's `when`, as `db:migrate` matches them; the
 * hashes are not checked here, because the SQL files are not in the function.
 * `npm run db:status` checks them. `null` when the table could not be read,
 * which does not make the database unreachable.
 */
import type { APIRoute } from 'astro';
import { sql } from 'drizzle-orm';
import journal from '../../../db/migrations/meta/_journal.json';
import {
  APPLIED_MIGRATIONS_SQL,
  compareMigrations,
  toAppliedRows,
} from '../../../db/migration-status';
import { pooledDb, type PooledDatabase } from '../../../db/pool';
import { ingestionMode } from '@/server/events/registry';
import { sourceHealth } from '@/server/events/sync';
import { photoStore } from '@/server/storage';
import { privyConfig } from '@/server/auth/privy';
import { baserowSettings } from '@/server/integrations/baserow/config';
import { secretMatches } from '@/server/integrations/baserow/webhook';
import { json } from '@/server/http/guard';
import { alertRecipient, backupState } from '@/server/nightly';

export const prerender = false;

async function migrationState(db: PooledDatabase) {
  const result = await db.execute(sql.raw(APPLIED_MIGRATIONS_SQL));
  const status = compareMigrations(journal.entries, toAppliedRows(result.rows));
  return { latest: status.latest, pending: status.pending.length, unknown: status.unknown.length };
}

export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  // A bare ping is answered without a query (see the header); the details need the cron bearer.
  if (!secret || !secretMatches(request.headers.get('authorization'), `Bearer ${secret}`)) {
    return json({ ok: true }, 200);
  }

  const mode = ingestionMode();

  /**
   * Which capabilities are configured — as booleans and fixed codes only.
   *
   * `privy` mirrors `privyConfig()` exactly: the server app id is the only
   * hard requirement, and verification uses the static PEM when one is set
   * and the app's published JWKS otherwise. This used to require the static
   * key too, so a correctly configured JWKS deployment reported `false`.
   * Configured is not the same as working — an app id that does not match
   * the browser's, or a dashboard origin that is not allowed, still fails —
   * which is why `privyAppIdsMatch` is reported alongside.
   */
  const privy = privyConfig();
  const baserow = baserowSettings();
  const publicAppId = process.env.PUBLIC_PRIVY_APP_ID?.trim();
  const configured = {
    database: Boolean(process.env.DATABASE_URL?.trim()),
    dataSource: (process.env.DATA_SOURCE ?? 'ts').trim().toLowerCase() || 'ts',
    privy: Boolean(privy),
    privyVerification: !privy ? 'none' : privy.verificationKey ? 'static-key' : 'jwks',
    privyAppIdsMatch: privy && publicAppId ? publicAppId === privy.appId : null,
    privyPublic: Boolean(process.env.PUBLIC_PRIVY_APP_ID?.trim()),
    /**
     * `BLOB_READ_WRITE_TOKEN` AND NOTHING ELSE.
     *
     * This deliberately does NOT accept `VERCEL_OIDC_TOKEN` as a substitute,
     * which an earlier version did. The two are not interchangeable:
     * `handleUpload()` in `@vercel/blob/client` mints its client upload token
     * from the read-write token specifically, so a deployment with OIDC and no
     * blob token cannot accept an upload.
     *
     * Reporting them as equivalent made this endpoint answer `blob: true` on a
     * deployment where every upload would fail — the exact opposite of what a
     * health check is for. Connecting the store gives a deployment
     * `BLOB_STORE_ID`, not this token. Production has the token; previews have
     * only the store id, so they correctly read false.
     */
    blob: Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim()),
    /** Without it a build leaves out every event photo uploaded in the admin. */
    photoStorage: photoStore() !== null,
    resend: Boolean(process.env.RESEND_API_KEY?.trim()),
    /** `NIGHTLY_ALERT_EMAIL` holds one address, so a bad night can be reported. */
    nightlyAlert: alertRecipient() !== null,
    cron: Boolean(process.env.CRON_SECRET?.trim()),
    lumaApi: Boolean(process.env.LUMA_API_KEY?.trim()),
    lumaWebhook: Boolean(process.env.LUMA_WEBHOOK_SECRET?.trim()),
    /** Coarse only. Sync diagnostics live behind the admin sign-in. */
    baserow: baserow.enabled ? (baserow.problem ? 'misconfigured' : 'enabled') : 'disabled',
  };

  let database: { reachable: boolean; latencyMs?: number } = { reachable: false };
  let sources: Awaited<ReturnType<typeof sourceHealth>> = [];
  let migrations: Awaited<ReturnType<typeof migrationState>> | null = null;
  let backup: Awaited<ReturnType<typeof backupState>> = null;

  try {
    const db = pooledDb();
    const started = Date.now();
    await db.execute(sql`select 1`);
    database = { reachable: true, latencyMs: Date.now() - started };
    sources = await sourceHealth(db);
    backup = await backupState(db);
    migrations = await migrationState(db).catch(() => null);
  } catch {
    // The reason is deliberately dropped. A driver error can name a host, a
    // user and a database, and this response is public.
    database = { reachable: false };
  }

  const healthy = configured.database && database.reachable;

  return new Response(
    JSON.stringify({
      ok: healthy,
      region: process.env.VERCEL_REGION ?? null,
      environment: process.env.VERCEL_ENV ?? 'development',
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
      configured,
      database,
      migrations,
      backup,
      events: {
        mode: mode.mode,
        // Never true. §56.
        realtime: mode.realtime,
        description: mode.description,
        sources: sources.map((source) => ({
          key: source.key,
          provider: source.provider,
          syncMode: source.syncMode,
          enabled: source.enabled,
          lastSyncedAt: source.lastSyncedAt,
          lastSyncStatus: source.lastSyncStatus,
          seen: source.lastSeenCount,
          promoted: source.lastPromotedCount,
        })),
      },
    }),
    {
      status: healthy ? 200 : 503,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    },
  );
};
