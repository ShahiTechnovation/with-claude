/**
 * DID LAST NIGHT'S JOBS WORK? ONE EMAIL IF NOT.
 *
 * Nobody watches the nightly jobs, and Vercel keeps their logs for an hour. So
 * every morning `/api/cron/nightly-check/` looks at three things and emails one
 * person if any of them is wrong. A good night sends nothing.
 *
 *   backup    a backup was stored during the night. The job records each one,
 *             and why it failed when it did, in `integration_state`
 *             (`nightly.backup`). Vercel Blob is never listed: a list counts
 *             against a small monthly limit that uploads and backups share.
 *   sync      every event source synced during the night and did not fail. The
 *             sync already keeps that on `event_sources`.
 *   rebuild   the nightly call was made (`nightly.rebuild`), and the site now
 *             answering was built after it. The build is the test and not the
 *             deploy hook's answer, so a build that failed, one Vercel is
 *             holding back and a rollback all count as a missing rebuild.
 *             `site.rebuild` cannot say this: every rebuild stamps it, the one
 *             the sync asks for an hour earlier included.
 *
 * ── TWO CLOCKS, ONE EMAIL ────────────────────────────────────────────────
 *
 * A check that only Vercel starts says nothing on the day Vercel's crons stop,
 * so a GitHub workflow calls the same address about two hours later
 * (`.github/workflows/nightly-check.yml`). Both run the whole check. The email
 * carries the night as its idempotency key, and Resend sends one email per key
 * in 24 hours, so the second call cannot send a second one. That needs no
 * record of ours, so it holds with the database down as well.
 */
import { eq, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Resend } from 'resend';
import { resendConfig } from '../../db/env';
import * as schema from '../../db/schema';
import type { ClockTime, IsoDate } from '../data/types';
import { dateParts, formatDateCompact, formatTime, istDay } from '../lib/datetime';
import type { RebuildOutcome } from './rebuild';

type AnyDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

const HOUR_MS = 3_600_000;

// ── What the jobs record ─────────────────────────────────────────────────

export const NIGHTLY_BACKUP_KEY = 'nightly.backup';
export const NIGHTLY_REBUILD_KEY = 'nightly.rebuild';

export type BackupFailure = 'export' | 'upload' | 'store-suspended';

/** Times, counts and fixed codes only: `/api/health` answers with this as it is. */
export interface BackupState {
  lastSuccess?: { at: string; bytes: number; tables: number; rows: number };
  lastFailure?: { at: string; reason: BackupFailure } | null;
}

export interface RebuildCall {
  /** When the hook was called, not when it answered, so its build is always newer. */
  at: string;
  outcome: 'triggered' | Exclude<RebuildOutcome, { triggered: true }>['reason'];
  /** The hook's refusal, such as `HTTP 403`. */
  detail: string | null;
}

/** Replaces the fields given and keeps the others. Never throws: a job that worked must not fail here. */
async function record(db: () => AnyDatabase, key: string, fields: BackupState | RebuildCall) {
  try {
    await db()
      .insert(schema.integrationState)
      .values({ key, value: fields })
      .onConflictDoUpdate({
        target: schema.integrationState.key,
        set: {
          value: sql`${schema.integrationState.value} || ${JSON.stringify(fields)}::jsonb`,
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    console.error(`[nightly] ${key} could not be recorded.`, error);
  }
}

export function recordBackup(db: AnyDatabase, fields: BackupState): Promise<void> {
  return record(() => db, NIGHTLY_BACKUP_KEY, fields);
}

export function recordRebuild(
  db: () => AnyDatabase,
  at: Date,
  outcome: RebuildOutcome,
): Promise<void> {
  return record(db, NIGHTLY_REBUILD_KEY, {
    at: at.toISOString(),
    outcome: outcome.triggered ? 'triggered' : outcome.reason,
    detail: !outcome.triggered && outcome.reason === 'refused' ? (outcome.detail ?? null) : null,
  });
}

export async function backupState(db: AnyDatabase): Promise<BackupState | null> {
  const [row] = await db
    .select({ value: schema.integrationState.value })
    .from(schema.integrationState)
    .where(eq(schema.integrationState.key, NIGHTLY_BACKUP_KEY));
  return (row?.value as BackupState | undefined) ?? null;
}

// ── The check ────────────────────────────────────────────────────────────

export interface Problem {
  job: 'database' | 'backup' | 'sync' | 'rebuild';
  /** False when the job left no trace of the night. */
  ran: boolean;
  text: string;
  /** What to do about it. */
  next: string;
}

export interface NightReport {
  /** The night's date in India. */
  day: IsoDate;
  problems: Problem[];
  /** One line for each job that worked. */
  worked: string[];
}

/**
 * The last night that is over at `now`.
 *
 * The jobs are due between 21:15 and 22:45 UTC. A Hobby cron may fire anywhere
 * in its hour, and the rebuild fires at about 23:13, so a night runs from 21:00
 * to midnight UTC. In India that is 2:30 to 5:30 AM, all on one date.
 */
export function lastNight(now: Date): { began: Date; day: IsoDate } {
  const midnight = new Date(now);
  midnight.setUTCHours(0, 0, 0, 0);
  return { began: new Date(midnight.getTime() - 3 * HOUR_MS), day: istDay(midnight) as IsoDate };
}

/** `4:26 AM`, in India. */
function clock(at: Date): string {
  const india = new Date(at.getTime() + 5.5 * HOUR_MS).toISOString();
  return formatTime(india.slice(11, 16) as ClockTime);
}

/** `27 Dec, 4:26 AM IST` */
function stamp(at: Date): string {
  const { day, monthShort } = dateParts(istDay(at) as IsoDate);
  return `${day} ${monthShort}, ${clock(at)} IST`;
}

const CRON_JOBS = 'Vercel > with-claude > Observability > Schedules > Cron Jobs';
const runByHand = (job: string) => `${CRON_JOBS} > /api/cron/${job}/ > Run`;

const READ_ATTEMPTS = 3;
const READ_LIMIT_MS = 6_000;
const READ_PAUSE_MS = 2_000;

/**
 * A database that is asleep, or drops one connection, is not worth an email, so
 * a read gets three tries. One that hangs must not take the function's 40
 * seconds with it, because the email still has to go out: the tries end within 22.
 */
async function patiently<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('The database did not answer.')),
            READ_LIMIT_MS,
          );
        }),
      ]);
    } catch (error) {
      if (attempt === READ_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, READ_PAUSE_MS));
    } finally {
      clearTimeout(timer);
    }
  }
}

async function readJobs(db: AnyDatabase, sources: readonly string[]) {
  const rows = await db
    .select({ key: schema.integrationState.key, value: schema.integrationState.value })
    .from(schema.integrationState)
    .where(inArray(schema.integrationState.key, [NIGHTLY_BACKUP_KEY, NIGHTLY_REBUILD_KEY]));
  const state = new Map(rows.map((row) => [row.key, row.value]));
  const synced = await db
    .select({
      key: schema.eventSources.key,
      enabled: schema.eventSources.enabled,
      at: schema.eventSources.lastSyncedAt,
      status: schema.eventSources.lastSyncStatus,
      message: schema.eventSources.lastSyncMessage,
    })
    .from(schema.eventSources)
    .where(inArray(schema.eventSources.key, [...sources]));
  return {
    backup: state.get(NIGHTLY_BACKUP_KEY) as BackupState | undefined,
    rebuild: state.get(NIGHTLY_REBUILD_KEY) as RebuildCall | undefined,
    // A source with no row has never synced.
    sources: sources.map(
      (key) =>
        synced.find((row) => row.key === key) ?? {
          key,
          enabled: true,
          at: null,
          status: 'never' as const,
          message: null,
        },
    ),
  };
}
type Jobs = Awaited<ReturnType<typeof readJobs>>;

export interface CheckOptions {
  /** Opened inside the check, so a database that cannot be opened is reported like one that is down. */
  db: () => AnyDatabase;
  /** The keys of the event sources this deployment syncs. */
  sources: readonly string[];
  /** When the site now answering read its content from the database, or null when it did not. */
  builtAt: Date | null;
  now: Date;
}

export async function checkNight(options: CheckOptions): Promise<NightReport> {
  const { began, day } = lastNight(options.now);
  const report: NightReport = { day, problems: [], worked: [] };
  let jobs: Jobs | null = null;
  try {
    jobs = await patiently(async () => readJobs(options.db(), options.sources));
  } catch (error) {
    console.error('[nightly] The database could not be read.', error);
    report.problems.push({
      job: 'database',
      ran: false,
      text: 'Database: it did not answer, so the backup and the event sync could not be checked.',
      next: "Look at it in Vercel > Storage. On Neon's free plan the database is switched off until next month once the month's compute hours run out.",
    });
  }
  if (jobs) {
    judgeBackup(report, jobs.backup, began);
    judgeSync(report, jobs.sources, began);
  }
  judgeRebuild(report, jobs, options.builtAt, began);
  return report;
}

function judgeBackup(report: NightReport, state: BackupState | undefined, began: Date): void {
  const last = state?.lastSuccess;
  if (last && new Date(last.at) >= began) {
    const size = `${Math.round(last.bytes / 1000).toLocaleString('en-IN')} KB`;
    report.worked.push(
      `Backup: stored at ${clock(new Date(last.at))} IST (${size}, ${last.tables} tables, ${last.rows.toLocaleString('en-IN')} rows).`,
    );
    return;
  }
  const newest = last
    ? `The newest backup is from ${stamp(new Date(last.at))}.`
    : 'No backup has been recorded yet.';
  const failure = state?.lastFailure;
  if (!failure || new Date(failure.at) < began) {
    report.problems.push({
      job: 'backup',
      ran: false,
      text: `Backup: it did not run, or stopped before it finished. ${newest}`,
      next: `Run it by hand: ${runByHand('db-backup')}.`,
    });
    return;
  }
  const why = {
    export: 'The database could not be exported.',
    upload: 'The file could not be saved in Vercel Blob.',
    'store-suspended':
      'Vercel has suspended the Blob store, so nothing can be saved there, member photo uploads included.',
  }[failure.reason];
  report.problems.push({
    job: 'backup',
    ran: true,
    text: `Backup: it failed at ${clock(new Date(failure.at))} IST. ${why} ${newest}`,
    next:
      failure.reason === 'store-suspended'
        ? 'Look at the store in Vercel > Storage. Vercel usually suspends it when a free monthly limit is passed.'
        : `Run it by hand: ${runByHand('db-backup')}.`,
  });
}

function judgeSync(report: NightReport, sources: Jobs['sources'], began: Date): void {
  const due = sources.filter((source) => source.enabled);
  const missed = due.find((source) => !source.at || source.at < began);
  const failed = due.find((source) => source.status === 'failed');
  const next = `It tries again tonight. To run it now: ${runByHand('events-sync')}.`;
  if (missed) {
    const last = missed.at ? `The last sync was ${stamp(missed.at)}.` : 'It has never synced.';
    report.problems.push({
      job: 'sync',
      ran: false,
      text: `Event sync: it did not run, or stopped before it finished. ${last}`,
      next,
    });
  } else if (failed) {
    report.problems.push({
      job: 'sync',
      ran: true,
      text: `Event sync: it failed at ${clock(failed.at!)} IST. The Luma calendar could not be read (${failed.message ?? 'no reason given'}). Events on the site stay as they were.`,
      next,
    });
  } else {
    const at = due[0]?.at;
    report.worked.push(
      at ? `Event sync: done at ${clock(at)} IST.` : 'Event sync: switched off in the database.',
    );
  }
}

function judgeRebuild(
  report: NightReport,
  jobs: Jobs | null,
  builtAt: Date | null,
  began: Date,
): void {
  if (!jobs && !builtAt) return;
  const recorded = jobs?.rebuild;
  const call = recorded && new Date(recorded.at) >= began ? recorded : null;
  // With the database down there is no call to compare with, only the hour the rebuild is due from.
  const due = call ? new Date(call.at) : new Date(began.getTime() + HOUR_MS);
  const live = builtAt ? builtAt >= due : call?.outcome === 'triggered';

  const again = `To start a new one: ${runByHand('rebuild')}.`;
  let wrong: string | undefined;
  let next = `Look at the newest production build in Vercel > with-claude > Deployments. ${again}`;
  if (jobs && !call) wrong = 'it did not run.';
  else if (call?.outcome === 'refused') {
    wrong = `Vercel refused to start it (${call.detail}).`;
    next = `${again} If that is refused too, check that the deploy hook still exists: Vercel > with-claude > Settings > Git > Deploy Hooks.`;
  } else if (call?.outcome === 'not-configured') {
    wrong = "it could not start, because the deploy hook's address is not set in Vercel.";
    next =
      'Put it back in Vercel > with-claude > Settings > Environment Variables, then redeploy. The README names the variable, under Scheduled jobs.';
  }
  // A hook that did not answer has usually started the build all the same
  // (`src/server/rebuild.ts`), so the build decides.
  else if (!live)
    wrong = 'no new version went live, so the build failed or Vercel is holding it back.';

  if (!wrong) {
    report.worked.push(
      builtAt
        ? `Site rebuild: the live site was built at ${clock(builtAt)} IST.`
        : `Site rebuild: started at ${clock(due)} IST.`,
    );
    return;
  }
  report.problems.push({
    job: 'rebuild',
    ran: Boolean(call),
    text: `Site rebuild: ${wrong}${builtAt ? ` The live site was built ${stamp(builtAt)}.` : ''}`,
    next,
  });
}

// ── The email ────────────────────────────────────────────────────────────

export interface AlertEmail {
  subject: string;
  text: string;
}

const NAMES = { backup: 'backup', sync: 'event sync', rebuild: 'site rebuild' } as const;

export function alertEmail({ day, problems, worked }: NightReport): AlertEmail {
  const stopped = problems.length === 3 && problems.every((p) => p.job !== 'database' && !p.ran);
  const names = problems.flatMap((p) => (p.job === 'database' ? [] : [NAMES[p.job]]));
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const headline = problems.some((p) => p.job === 'database')
    ? 'the database did not answer this morning'
    : `last night's ${list} ${problems.every((p) => !p.ran) ? 'did not run' : 'failed'}`;

  return {
    subject: `WITH CLAUDE — ${headline}`,
    text: [
      `Last night's jobs on withclaude.in, ${formatDateCompact(day)}.`,
      ...(stopped
        ? [
            `None of the three ran, so Vercel's cron jobs have probably stopped. Check that they are still switched on: ${CRON_JOBS}.`,
          ]
        : []),
      'WHAT WENT WRONG',
      ...problems.map((p) => (stopped ? p.text : `${p.text}\nWhat to do: ${p.next}`)),
      ...(worked.length > 0 ? ['WHAT WORKED', worked.join('\n')] : []),
      '—\nYou get this email only when something is wrong, and at most once a night.',
    ].join('\n\n'),
  };
}

/** Sent on request from the workflow's "Run workflow" button, to see that an alert arrives. */
export const TEST_EMAIL: AlertEmail = {
  subject: 'WITH CLAUDE — test of the nightly alert',
  text: 'This is a test, and nothing is wrong. The real email comes from the same place on a morning after the backup, the event sync or the site rebuild failed or did not run.',
};

/** The one person the alert goes to, or null when `NIGHTLY_ALERT_EMAIL` is not one address. */
export function alertRecipient(env: NodeJS.ProcessEnv = process.env): string | null {
  const address = env.NIGHTLY_ALERT_EMAIL?.trim() ?? '';
  return /^[^\s@,;<>]+@[^\s@,;<>]+$/.test(address) ? address : null;
}

export type AlertOutcome = 'sent' | 'already-sent' | 'not-configured' | 'failed';

/** Never throws. `key` is what makes a second send of the same night's alert do nothing. */
export async function sendAlert(email: AlertEmail, key: string): Promise<AlertOutcome> {
  const to = alertRecipient();
  const { apiKey, from } = resendConfig();
  if (!to || !apiKey || !from) {
    const missing = [
      !to && 'NIGHTLY_ALERT_EMAIL',
      !apiKey && 'RESEND_API_KEY',
      !from && 'RESEND_FROM',
    ];
    console.error(`[nightly] No alert was sent: ${missing.filter(Boolean).join(', ')} not set.`);
    return 'not-configured';
  }
  try {
    const { error } = await new Resend(apiKey).emails.send(
      { from, to, ...email },
      { idempotencyKey: key, signal: AbortSignal.timeout(8_000) },
    );
    if (!error) return 'sent';
    // The night's alert went out already with other words, or is going out now.
    if (
      error.name === 'invalid_idempotent_request' ||
      error.name === 'concurrent_idempotent_requests'
    ) {
      return 'already-sent';
    }
    console.error(`[nightly] Resend refused the alert: ${error.name}.`);
  } catch (error) {
    console.error('[nightly] Resend could not be reached.', error);
  }
  return 'failed';
}
