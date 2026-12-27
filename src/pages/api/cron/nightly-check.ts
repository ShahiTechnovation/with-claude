/**
 * GET /api/cron/nightly-check/ — last night's backup, sync and rebuild, checked.
 *
 * `src/server/nightly.ts` has what is checked and what the email says. Two
 * callers are let in, so that neither one stopping silences the alert:
 *
 *   Vercel Cron, with `CRON_SECRET`, between 01:00 and 02:00 UTC (6:30 to
 *   7:30 AM IST), after the last of the night's jobs;
 *
 *   `.github/workflows/nightly-check.yml`, with GitHub's own signed token, a
 *   couple of hours later. It needs no `CRON_SECRET`, so it still gets in when
 *   that is the thing that is missing. The firewall challenges scripts
 *   everywhere but under `/api/cron/`, which is why the address is here.
 *
 * 200 is a good night, or a bad one that was reported. 502 and 503 are a bad
 * night nobody could be told about: the workflow then fails, and GitHub's own
 * email about that is the alert.
 */
import type { APIRoute } from 'astro';
import { snapshotTakenAt } from '@/data/dataset';
import { configuredEventSources } from '@/server/events/registry';
import { isNightlyWorkflow } from '@/server/http/github-actions';
import { json } from '@/server/http/guard';
import { secretMatches } from '@/server/integrations/baserow/webhook';
import { alertEmail, checkNight, sendAlert, TEST_EMAIL, type AlertOutcome } from '@/server/nightly';
import { pooledDb } from '../../../../db/pool';

export const prerender = false;

const STATUS: Record<AlertOutcome, number> = {
  sent: 200,
  'already-sent': 200,
  'not-configured': 503,
  failed: 502,
};

export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get('authorization');
  const allowed =
    secretMatches(authorization, secret ? `Bearer ${secret}` : null) ||
    (await isNightlyWorkflow(authorization));
  if (!allowed) return json({ error: 'Not authorised.' }, 401);

  const now = new Date();
  if (new URL(request.url).searchParams.get('test') === '1') {
    const alert = await sendAlert(TEST_EMAIL, `nightly-alert/test/${now.toISOString()}`);
    return json({ test: true, alert }, STATUS[alert]);
  }

  const report = await checkNight({
    db: pooledDb,
    sources: configuredEventSources().map((source) => source.key),
    builtAt: snapshotTakenAt(),
    now,
  });
  const problems = report.problems.map((problem) => problem.job);
  if (problems.length === 0) {
    console.log(`[cron/nightly-check] ${report.day}: all three jobs worked.`);
    return json({ ok: true, night: report.day, problems, alert: 'none' }, 200);
  }
  const alert = await sendAlert(alertEmail(report), `nightly-alert/${report.day}`);
  console.log(`[cron/nightly-check] ${report.day}: ${problems.join(', ')}. Alert: ${alert}.`);
  return json({ ok: false, night: report.day, problems, alert }, STATUS[alert]);
};

export const ALL: APIRoute = () => json({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
