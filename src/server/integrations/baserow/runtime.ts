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
import { startDeadline, type Deadline } from '../../deadline';
import { requestRebuild } from '../../rebuild';
import { createBaserowClient } from './client';
import { baserowSettings, type BaserowSettings } from './config';
import { endRun, pruneJobs, reconcile, runQueue, startRun, type RunCounts } from './sync';

/**
 * How long one run works the queue (the cron's scan comes out of the same slice). Set when the
 * functions were capped at 15 s and not changed. The cap is now 40 s, and the whole run, the
 * scan, the queue and the rebuild it asks for, is bounded by its `Deadline`
 * (`src/server/deadline.ts`).
 */
export const WEBHOOK_BUDGET_MS = 8_000;
export const CRON_BUDGET_MS = 12_000;
/** What a run keeps back from its deadline to record itself: `endRun()`, and `pruneJobs()` for the cron. */
export const CLOSE_RESERVE_MS = 3_000;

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

/**
 * One bounded run. `deadline` is the run's clock, started when the webhook or cron handler began;
 * without one (the admin's buttons) the run starts its own.
 *
 *   the scan    may use the run's time, less `CLOSE_RESERVE_MS`. A table it could not finish
 *               is reported incomplete, which infers no deletion, and is scanned again next run
 *   the queue   works until `budgetMs` after the run started, and no later than the scan's end.
 *               No Baserow request outlasts it (`stopAt`); a job cut short is retried later
 *   the rebuild skipped as `deadline` when the hook's 20 seconds no longer fit, and then rides
 *               the next build, at the latest the nightly one (`src/server/rebuild.ts`)
 */
export async function runSync(
  trigger: 'webhook' | 'reconcile' | 'manual',
  options: { reconcileFirst: boolean; budgetMs: number; deadline?: Deadline },
): Promise<SyncOutcome> {
  const deadline = options.deadline ?? startDeadline();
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
  const client = (stopAt: number) =>
    createBaserowClient({ baseUrl: settings.apiUrl, token: settings.readToken, stopAt });
  const started = Date.now();
  const runId = await startRun(db, trigger);
  const workEnd = deadline.at - CLOSE_RESERVE_MS;
  try {
    const report = options.reconcileFirst
      ? await reconcile(db, client(workEnd), settings.config)
      : undefined;
    const queueEnd = Math.min(started + options.budgetMs, workEnd);
    const counts = await runQueue(db, client(queueEnd), settings.config, {
      budgetMs: Math.max(0, queueEnd - Date.now()),
      trigger,
    });
    await endRun(db, runId, { ...counts, ...(report ? { reconcile: report } : {}) });
    if (trigger === 'reconcile') await pruneJobs(db);
    // The public pages are built ahead of time. A run that wrote a record (applied it, held it
    // back as a draft, or archived one deleted upstream) asks for a rebuild; a run that found
    // nothing changed asks for none. The reconcile cron no longer has to finish before the
    // nightly rebuild starts.
    if (counts.applied + counts.held + counts.tombstoned > 0) {
      await requestRebuild({}, { db, deadline });
    }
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
