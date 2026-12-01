/**
 * Wiring for deployed functions: settings → client → bounded runs.
 *
 * Every entry point (the webhook, the cron and the admin's sync buttons) goes
 * through `runSync()`, so there is one place that decides the time budget,
 * records a run, and refuses to do anything while the feature flag is off.
 * The admin's Retry re-queues failed jobs before it calls `runSync()`, flag
 * or not.
 */
import { pooledDb } from '../../../../db/pool';
import { requestRebuild } from '../../rebuild';
import { createBaserowClient } from './client';
import { baserowSettings, type BaserowSettings } from './config';
import { endRun, pruneJobs, reconcile, runQueue, startRun, type RunCounts } from './sync';

/**
 * Vercel functions here are capped at 40 s; the header of `src/server/rebuild.ts` has what that
 * covers. These budgets were set when the cap was 15 s and were not changed.
 */
export const WEBHOOK_BUDGET_MS = 8_000;
export const CRON_BUDGET_MS = 12_000;

export function readySettings():
  (BaserowSettings & { config: NonNullable<BaserowSettings['config']>; readToken: string }) | null {
  const settings = baserowSettings();
  if (!settings.enabled || settings.problem || !settings.config || !settings.readToken) return null;
  return settings as BaserowSettings & {
    config: NonNullable<BaserowSettings['config']>;
    readToken: string;
  };
}

/**
 * What `runSync()` did. `started` is true once the run has a row: a run that
 * started and failed keeps its message there, in the admin's Recent runs.
 */
export interface SyncOutcome {
  ran: boolean;
  started: boolean;
  /** Why it did not run, when it did not. */
  reason?: string;
  counts?: RunCounts;
  reconcile?: unknown;
}

export async function runSync(
  trigger: 'webhook' | 'reconcile' | 'manual',
  options: { reconcileFirst: boolean; budgetMs: number },
): Promise<SyncOutcome> {
  const settings = readySettings();
  if (!settings) {
    const s = baserowSettings();
    return {
      ran: false,
      started: false,
      reason: s.enabled ? (s.problem ?? 'not configured') : 'disabled',
    };
  }
  const db = pooledDb();
  const client = createBaserowClient({ baseUrl: settings.apiUrl, token: settings.readToken });
  const started = Date.now();
  const runId = await startRun(db, trigger);
  try {
    const report = options.reconcileFirst
      ? await reconcile(db, client, settings.config)
      : undefined;
    const remaining = Math.max(1_000, options.budgetMs - (Date.now() - started));
    const counts = await runQueue(db, client, settings.config, { budgetMs: remaining, trigger });
    await endRun(db, runId, { ...counts, ...(report ? { reconcile: report } : {}) });
    if (trigger === 'reconcile') await pruneJobs(db);
    // The public pages are built ahead of time. A run that wrote a record (applied it, held it
    // back as a draft, or archived one deleted upstream) asks for a rebuild; a run that found
    // nothing changed asks for none. The reconcile cron no longer has to finish before the
    // nightly rebuild starts.
    if (counts.applied + counts.held + counts.tombstoned > 0) await requestRebuild({}, { db });
    return { ran: true, started: true, counts, reconcile: report };
  } catch (error) {
    // Before `endRun`: it keeps 300 characters and no stack, and it can fail
    // on the same fault, so this line is the one record of the cause.
    console.error(`[baserow] ${trigger} run failed`, error);
    const message = error instanceof Error ? error.message : 'unknown error';
    await endRun(db, runId, {}, message);
    return { ran: false, started: true, reason: 'run failed' };
  }
}
