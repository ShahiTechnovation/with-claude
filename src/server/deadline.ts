/**
 * ONE CLOCK FOR A CRON OR WEBHOOK RUN, SHARED BY EVERY WAIT IN IT.
 *
 * Both apps' functions are stopped at 40 seconds (`maxDuration` in both Astro
 * configs). A cron or webhook run is a chain of waits on other services, and
 * each has a limit that is reasonable on its own: the Luma feed 20 seconds
 * (`src/server/events/luma.ts`), a Baserow request 8 seconds an attempt for up
 * to five attempts (`src/server/integrations/baserow/client.ts`), the deploy
 * hook 20 seconds (`src/server/rebuild.ts`). Added up they pass 40, and a
 * function stopped at the cap logs nothing, answers nothing, and leaves a
 * rebuild claim taken for a hook call nobody saw finish.
 *
 * So each run starts one `Deadline` as its handler begins, and hands it down.
 * Every wait takes what it needs out of what is left, keeping back what the
 * steps after it need, and work that does not fit is left for the next run:
 *
 *   the events sync   the feed fetch is cut so the writes still fit; a second
 *                     source that would not fit is not started
 *   Baserow           no attempt starts and no backoff sleeps past the run's
 *                     slice; jobs not reached stay queued
 *   the rebuild       a normal request without the hook's full 20 seconds
 *                     left is skipped as `deadline` and rides the next build,
 *                     at the latest the nightly one; the nightly call is
 *                     always made, its wait cut to what is left; a takedown
 *                     never takes a deadline
 *
 * Database queries are not cut. They are short, they are the writes the run is
 * there to make, and stopping one halfway would leave a run half-recorded.
 * `RUN_BUDGET_MS` keeps 5 seconds of the 40 for them, for a cold start before
 * the handler runs, and for the answer.
 *
 * Relative imports only: the admin app imports `src/server/rebuild.ts`, which
 * imports this.
 */

/** What a cron or webhook run may spend: the 40-second cap, less 5 seconds. */
export const RUN_BUDGET_MS = 35_000;

export interface Deadline {
  /** The instant the run must be done by, in epoch milliseconds. */
  readonly at: number;
  /** What is left after keeping `reserveMs` back for the steps that follow. Never below 0. */
  remaining(reserveMs?: number): number;
}

/** Start a run's clock. `now` is for tests. */
export function startDeadline(
  budgetMs: number = RUN_BUDGET_MS,
  now: () => number = () => Date.now(),
): Deadline {
  const at = now() + budgetMs;
  return {
    at,
    remaining: (reserveMs = 0) => Math.max(0, at - now() - reserveMs),
  };
}
