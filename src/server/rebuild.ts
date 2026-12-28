/**
 * ASKING VERCEL FOR A REBUILD, WITHOUT SPENDING THE MONTH'S DEPLOYMENTS.
 *
 * Every public page is built ahead of time, so a change in the database
 * reaches the site through a build. `requestRebuild()` is the one place that
 * asks for one, and the only code in the repository that reads
 * `VERCEL_DEPLOY_HOOK_URL`. The admin, the member site, the syncs and the
 * nightly cron all call it.
 *
 * In November 2026 there were 68 production deploys in 30 days: one a night
 * and one per publish. Each one read the whole record from the database and
 * emptied the caches, and three free limits ran out. So a request is one of
 * three kinds:
 *
 *   urgent    a staff takedown. Always calls the hook.
 *   nightly   the 22:30 UTC cron. Always calls the hook.
 *   normal    everything else. Skipped when
 *               · a call was made in the last 5 seconds: that build has not
 *                 read the database yet, so it will carry this change too;
 *               · an urgent call was made in the last 10 minutes: Vercel
 *                 documents that a second call for the same commit cancels
 *                 the build in flight, and a takedown must not be started
 *                 over. Seen once, on 1 Dec 2026, it did not cancel: a call
 *                 90 seconds after the first left that build running, and
 *                 both were promoted. The hold is unchanged;
 *               · 20 normal calls were already made this day (IST). Urgent
 *                 and nightly calls do not count toward the 20;
 *               · the change is a member's own, and that member's changes
 *                 have already started 5 this day. Without a share, one
 *                 account saving twenty times would spend everybody's day,
 *                 and every other member's publish or archive would wait
 *                 for the nightly build. Staff and sync calls name no
 *                 member and have no share;
 *               · it is part of a cron or webhook run with less than 22
 *                 seconds left (see "THE RUN'S DEADLINE" below).
 *
 * The same cancelling, when it happens, means a burst of calls ends in one
 * build. Nothing drains a skipped request: it rides the next rebuild of any
 * kind, at the latest the nightly one, and the caller's message says so.
 *
 * ── STATE ────────────────────────────────────────────────────────────────
 *
 * One row in `integration_state` (key `site.rebuild`), so no migration. A call
 * claims its turn in ONE statement (an upsert whose WHERE is the rules
 * above), so two requests arriving together cannot both pass. The claim is
 * made before the hook is called. A call the hook refuses gives back the 5
 * seconds and the 10 minutes it claimed, so the next request tries again; it
 * still counts toward the day's 20 and the member's 5, which count calls
 * made, not builds that started. A takedown whose call fails gives back only
 * its own hold: an earlier takedown's ten minutes are put back as they were.
 *
 * The hook is given 20 seconds. On 1 Dec 2026 it took about 10 to answer, and
 * it starts the build even when the caller has stopped listening. With the 5
 * seconds it had before, the one call measured that day (the nightly cron,
 * run by hand) was reported as unreachable, though its build started. A
 * takedown reported that way tells the moderator the website could not be
 * told, and gives back the window and the hold it claimed. A member's
 * publish and a moderator's hide wait on this call, so they take as long as
 * the hook does, and a hook that never answers holds them for the 20 seconds
 * and no longer.
 *
 * ── THE RUN'S DEADLINE ───────────────────────────────────────────────────
 *
 * Both apps' `maxDuration` is 40 seconds. A cron or webhook run (the event
 * sync, the Baserow webhook and reconcile, the nightly cron) passes its
 * `Deadline` (`src/server/deadline.ts`), started as its handler began, with
 * 35 seconds to spend. The feed fetch and the Baserow requests before this
 * call have already taken theirs out of it. Then:
 *
 *   normal    with less than the claim and the hook's full 20 seconds left
 *             (`NORMAL_CALL_NEEDS_MS`), skipped as `deadline` before the
 *             claim: no state is written, so nothing is held back for the
 *             next request. The run's writes are saved, and like any skip it
 *             rides the next rebuild, at the latest the nightly one. The two
 *             nightly syncs run at 21:15 and 21:45 UTC and the nightly cron
 *             at 22:30. Hobby only promises the hour; in practice each fires
 *             a fixed delay late (the events sync at about 21:47, the nightly
 *             at about 23:13), so theirs is the same night's build. One that goes ahead waits for the
 *             hook as long as the run has left, 20 seconds at most.
 *   nightly   always calls. Its wait is cut to what is left of the run,
 *             and never below `MIN_HOOK_MS`, enough to send the request
 *             that starts the build.
 *   urgent    takes no deadline: a takedown always gets the hook's full 20
 *             seconds. No cron or webhook asks for one.
 *
 * A call with no deadline (the member site, the admin) is unchanged.
 *
 * The hook's address is a secret (anyone holding it can start builds). It is
 * read here and nowhere else, and it is taken out of every message this file
 * logs or returns: Node quotes the whole address in "Failed to parse URL".
 *
 * ── IT NEVER THROWS, AND NEVER UNDOES THE CALLER'S WRITE ─────────────────
 *
 * The database is the source of truth and a build is how the truth reaches
 * the CDN. Every caller has already committed its change when it calls this,
 * so every failure here is returned as an outcome. If the state row cannot be
 * written, a takedown and the nightly build go out regardless; a normal
 * request waits, because without the state there is no cap.
 *
 * Relative imports only: the admin app imports this file, and there `@/`
 * means the admin's own `src`.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { pooledDb } from '../../db/pool';
import * as schema from '../../db/schema';
import { istDay } from '../lib/datetime';
import type { Deadline } from './deadline';
import type { WebsiteUpdate } from '../lib/website-update';

type AnyDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The `integration_state` row. */
export const REBUILD_STATE_KEY = 'site.rebuild';
/**
 * A build takes longer than this to start reading the database, so a change saved this soon after
 * the call is in it. In the 53 production builds of 14 to 27 Dec 2026 the earliest read began 7.7
 * seconds after Vercel created the build, usually about 10, and the call comes before that.
 */
export const RECENT_CALL_MS = 5_000;
/** How long a takedown's build is left alone. */
export const URGENT_HOLD_MS = 10 * 60_000;
/** Normal calls in one IST day. To be tuned after the first week of use. */
export const DAILY_CAP = 20;
/** How many of those one member's own changes may start. */
export const MEMBER_DAILY_CAP = 5;
/** How long the hook is given to answer: twice the 10 seconds it took on 1 Dec 2026. */
export const HOOK_TIMEOUT_MS = 20_000;
/** What a normal request in a cron or webhook run needs left of it: the claim, then the hook's full 20 seconds. */
export const NORMAL_CALL_NEEDS_MS = HOOK_TIMEOUT_MS + 2_000;
/** The least a nightly call is given when its run is nearly out of time. */
export const MIN_HOOK_MS = 3_000;

/** `at` and `urgentAt` are ISO instants; `day` is the IST day `count` and `members` belong to. */
export interface RebuildState {
  at: string | null;
  urgentAt: string | null;
  /** The hold the last urgent call replaced, put back if its hook call fails. */
  urgentBefore?: string | null;
  day: string;
  count: number;
  /** Member id to the normal calls that member's own changes made in `day`. At most 20 entries. */
  members?: Record<string, number>;
}

export type RebuildSkip =
  'recent' | 'urgent-in-flight' | 'daily-cap' | 'member-cap' | 'state-unavailable' | 'deadline';

export type RebuildOutcome =
  | { triggered: true }
  | { triggered: false; reason: 'not-configured' | 'refused' | 'unreachable'; detail?: string }
  | { triggered: false; reason: 'skipped'; detail: RebuildSkip };

export interface RebuildOptions {
  /** A staff takedown. Nothing a member can do is urgent. */
  urgent?: boolean;
  /** The nightly cron. */
  nightly?: boolean;
  /**
   * The member whose own change is asking (a save, a publish, an archive, a
   * claim). Counted against that member's share of the day. Staff actions and
   * syncs pass none.
   */
  member?: string;
}

/** For tests, and for a caller that already holds a connection. */
export interface RebuildDeps {
  db?: AnyDatabase;
  fetch?: typeof fetch;
  now?: () => Date;
  env?: Record<string, string | undefined>;
  /** The cron or webhook run this call is part of. See "THE RUN'S DEADLINE" above. */
  deadline?: Deadline;
}

type Kind = 'urgent' | 'nightly' | 'normal';

/** Why a normal request waits, or null when it may go. The same rules as the claim's WHERE. */
export function skipReason(
  state: RebuildState | undefined,
  now: Date,
  member?: string,
): RebuildSkip | null {
  if (!state) return null;
  const since = (iso: string | null) => (iso ? now.getTime() - Date.parse(iso) : Infinity);
  if (since(state.at) < RECENT_CALL_MS) return 'recent';
  if (since(state.urgentAt) < URGENT_HOLD_MS) return 'urgent-in-flight';
  const today = state.day === istDay(now);
  if (today && state.count >= DAILY_CAP) return 'daily-cap';
  if (member && today && (state.members?.[member] ?? 0) >= MEMBER_DAILY_CAP) return 'member-cap';
  return null;
}

/**
 * What a member is told about when a change they just saved reaches the
 * website (`src/lib/website-update.ts` has the sentences). A call skipped as
 * `recent` rides a build that has not read the database yet, so it is as soon
 * as one that started its own.
 */
export function websiteUpdate(outcome: RebuildOutcome): WebsiteUpdate {
  if (outcome.triggered) return 'soon';
  if (outcome.reason !== 'skipped') return 'later';
  if (outcome.detail === 'recent') return 'soon';
  return outcome.detail === 'daily-cap' || outcome.detail === 'member-cap' ? 'capped' : 'later';
}

/**
 * Take this call's turn. Returns why not, for a normal request the rules hold
 * back; urgent and nightly calls always get theirs.
 */
async function claim(
  db: AnyDatabase,
  kind: Kind,
  now: Date,
  member?: string,
): Promise<RebuildSkip | null> {
  const value = schema.integrationState.value;
  const at = now.toISOString();
  const day = istDay(now);
  const insert = db.insert(schema.integrationState);

  if (kind !== 'normal') {
    // A takedown keeps the hold it replaces, so `release` can put it back.
    const first = kind === 'urgent' ? { at, urgentAt: at, urgentBefore: null } : { at };
    const stamp =
      kind === 'urgent'
        ? sql`jsonb_build_object('at', ${at}::text, 'urgentAt', ${at}::text, 'urgentBefore', ${value}->'urgentAt')`
        : sql`jsonb_build_object('at', ${at}::text)`;
    await insert
      .values({
        key: REBUILD_STATE_KEY,
        value: { urgentAt: null, day, count: 0, members: {}, ...first },
      })
      .onConflictDoUpdate({
        target: schema.integrationState.key,
        set: { value: sql`${value} || ${stamp}`, updatedAt: now },
      });
    return null;
  }

  const recent = new Date(now.getTime() - RECENT_CALL_MS).toISOString();
  const held = new Date(now.getTime() - URGENT_HOLD_MS).toISOString();
  // The day's counts start again when the IST day changes.
  const sameDay = sql`${value}->>'day' = ${day}`;
  const carried = sql`case when ${sameDay} then coalesce(${value}->'members', '{}'::jsonb) else '{}'::jsonb end`;
  const mine = sql`coalesce((${value}->'members'->>(${member ?? ''}::text))::int, 0)`;
  const members = member
    ? sql`${carried} || jsonb_build_object(${member}::text, case when ${sameDay} then ${mine} + 1 else 1 end)`
    : carried;
  const share = member
    ? sql` and (${value}->>'day' is distinct from ${day} or ${mine} < ${MEMBER_DAILY_CAP})`
    : sql``;
  const claimed = await insert
    .values({
      key: REBUILD_STATE_KEY,
      value: { at, urgentAt: null, day, count: 1, members: member ? { [member]: 1 } : {} },
    })
    .onConflictDoUpdate({
      target: schema.integrationState.key,
      set: {
        value: sql`jsonb_build_object(
          'at', ${at}::text,
          'urgentAt', ${value}->'urgentAt',
          'urgentBefore', ${value}->'urgentBefore',
          'day', ${day}::text,
          'count', case when ${sameDay} then (${value}->>'count')::int + 1 else 1 end,
          'members', ${members})`,
        updatedAt: now,
      },
      setWhere: sql`(${value}->>'at' is null or (${value}->>'at')::timestamptz <= ${recent}::timestamptz)
        and (${value}->>'urgentAt' is null or (${value}->>'urgentAt')::timestamptz <= ${held}::timestamptz)
        and (${value}->>'day' is distinct from ${day} or (${value}->>'count')::int < ${DAILY_CAP})${share}`,
    })
    .returning({ key: schema.integrationState.key });
  if (claimed.length > 0) return null;

  // Held back. One more read, only to say which rule did it.
  const [row] = await db
    .select({ value })
    .from(schema.integrationState)
    .where(eq(schema.integrationState.key, REBUILD_STATE_KEY));
  return skipReason(row?.value as RebuildState | undefined, now, member) ?? 'recent';
}

/**
 * The hook refused: give back the windows this call claimed, so the next
 * request tries again instead of waiting on a build that never started.
 * Only if the row still carries this call's own stamp.
 *
 * A takedown gives back its own hold and no more: the hold it replaced goes
 * back as it was. Clearing it would let a normal request cancel an earlier
 * takedown's build in flight; keeping this call's own would hold every
 * request for ten minutes behind a build that never started.
 */
async function release(db: AnyDatabase, kind: Kind, at: string): Promise<void> {
  const value = schema.integrationState.value;
  const cleared =
    kind === 'urgent'
      ? sql`jsonb_build_object('at', null, 'urgentAt', ${value}->'urgentBefore')`
      : sql`jsonb_build_object('at', null)`;
  await db
    .update(schema.integrationState)
    .set({ value: sql`${value} || ${cleared}` })
    .where(and(eq(schema.integrationState.key, REBUILD_STATE_KEY), sql`${value}->>'at' = ${at}`));
}

/** An error's message, with the hook's address taken out of it. */
function text(error: unknown, hook?: string): string {
  const message = error instanceof Error ? error.message : String(error);
  return hook ? message.split(hook).join('<the deploy hook>') : message;
}

/**
 * Ask for a production build. See the file header for when it calls the hook.
 *
 * Returns what happened and never throws: the caller's change is already
 * saved, and a build that did not start must not look like a change that
 * failed.
 */
export async function requestRebuild(
  options: RebuildOptions = {},
  deps: RebuildDeps = {},
): Promise<RebuildOutcome> {
  const kind: Kind = options.urgent ? 'urgent' : options.nightly ? 'nightly' : 'normal';
  let hook: string | undefined;
  try {
    hook = (deps.env ?? process.env).VERCEL_DEPLOY_HOOK_URL;
    // Before the state and the network: with no hook there is nothing to cap.
    if (!hook) return { triggered: false, reason: 'not-configured' };
    const deadline = kind === 'urgent' ? undefined : deps.deadline;
    if (kind === 'normal' && deadline && deadline.remaining() < NORMAL_CALL_NEEDS_MS) {
      console.log(`[rebuild] ${kind}: skipped (deadline)`);
      return { triggered: false, reason: 'skipped', detail: 'deadline' };
    }

    const now = (deps.now ?? (() => new Date()))();
    let db: AnyDatabase | undefined;
    try {
      db = deps.db ?? pooledDb();
      const skip = await claim(db, kind, now, options.member);
      if (skip) {
        console.log(`[rebuild] ${kind}: skipped (${skip})`);
        return { triggered: false, reason: 'skipped', detail: skip };
      }
    } catch (error) {
      console.error(`[rebuild] ${kind}: the state row could not be written: ${text(error, hook)}`);
      db = undefined;
      if (kind === 'normal') {
        return { triggered: false, reason: 'skipped', detail: 'state-unavailable' };
      }
    }

    let outcome: RebuildOutcome;
    try {
      const response = await (deps.fetch ?? fetch)(hook, {
        method: 'POST',
        signal: AbortSignal.timeout(
          deadline
            ? Math.max(MIN_HOOK_MS, Math.min(HOOK_TIMEOUT_MS, deadline.remaining()))
            : HOOK_TIMEOUT_MS,
        ),
      });
      outcome = response.ok
        ? { triggered: true }
        : { triggered: false, reason: 'refused', detail: `HTTP ${response.status}` };
    } catch (error) {
      outcome = { triggered: false, reason: 'unreachable', detail: text(error, hook) };
    }

    if (outcome.triggered) console.log(`[rebuild] ${kind}: triggered`);
    else {
      console.error(
        `[rebuild] ${kind}: ${outcome.reason}${outcome.detail ? ` (${outcome.detail})` : ''}`,
      );
      if (db) await release(db, kind, now.toISOString()).catch(() => {});
    }
    return outcome;
  } catch (error) {
    console.error(`[rebuild] ${kind}: failed: ${text(error, hook)}`);
    return { triggered: false, reason: 'unreachable', detail: text(error, hook) };
  }
}
