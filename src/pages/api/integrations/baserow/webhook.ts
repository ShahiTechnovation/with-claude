/**
 * POST /api/integrations/baserow/webhook/ — Baserow row events.
 *
 *   1. bounded body, then the shared secret header (constant time)
 *   2. parse to row ids — payload CONTENT is never trusted or applied
 *   3. persist jobs in Neon BEFORE answering
 *   4. answer 200 at once, and work the queue for a bounded slice after the
 *      answer: the run is handed to Vercel's request context (`waitUntil`),
 *      which keeps the function alive until it settles, within the 40 s cap.
 *      Baserow's default is to wait 5 s for an answer and to switch a webhook
 *      off after 8 failed calls in a row (its configuration docs; not checked
 *      on this workspace), and the slice can take longer: a sleeping Neon,
 *      then the deploy hook (about 10 s on 1 Dec 2026). Without that context
 *      (tests, local dev, another host) the slice runs first and the answer
 *      carries its counts, as before.
 *   5. the work is durable whether or not the slice finished
 *
 * With the feature flag off the call is acknowledged and ignored (a non-2xx
 * would make Baserow retry and eventually disable the webhook), and nothing
 * in Neon changes. See docs/baserow/setup.md.
 */
import type { APIRoute } from 'astro';
import { pooledDb } from '../../../../../db/pool';
import { startDeadline } from '@/server/deadline';
import { json } from '@/server/http/guard';
import { baserowSettings } from '@/server/integrations/baserow/config';
import { runSync, WEBHOOK_BUDGET_MS } from '@/server/integrations/baserow/runtime';
import { enqueue } from '@/server/integrations/baserow/sync';
import {
  MAX_BODY_BYTES,
  parseWebhook,
  secretMatches,
  WEBHOOK_SECRET_HEADER,
} from '@/server/integrations/baserow/webhook';

export const prerender = false;

type RequestContext = { waitUntil?: (promise: Promise<unknown>) => void };

/**
 * Vercel's context for this request, read the way `@vercel/functions` 3.11.1 reads it: see
 * `get-context.js` and `wait-until.js` in
 * `node_modules/@astrojs/vercel/node_modules/@vercel/functions/` (installed only under the
 * adapter). Not imported: the site does not declare that package, and its `waitUntil` cannot
 * tell the caller whether a context exists.
 */
function requestContext(): RequestContext | undefined {
  const store = Reflect.get(globalThis, Symbol.for('@vercel/request-context')) as
    { get?: () => RequestContext | undefined } | undefined;
  return store?.get?.();
}

export const POST: APIRoute = async ({ request }) => {
  // Started now, not after the answer: the work handed to `waitUntil` is stopped at the same cap.
  const deadline = startDeadline();
  const settings = baserowSettings();
  if (!settings.enabled) return json({ ok: true, ignored: 'sync disabled' }, 200);
  if (settings.problem || !settings.config) return json({ error: 'Not configured.' }, 503);

  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) return json({ error: 'Too large.' }, 413);

  // Authenticate before reading or parsing anything an attacker controls.
  if (!secretMatches(request.headers.get(WEBHOOK_SECRET_HEADER), settings.webhookSecret)) {
    return json({ error: 'Not authorised.' }, 401);
  }

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return json({ error: 'Too large.' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: 'Not JSON.' }, 400);
  }

  const parsed = parseWebhook(body, settings.config);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  if (parsed.ignored) return json({ ok: true, ignored: parsed.reason }, 200);

  // Durable first. If anything after this fails, the jobs are still there.
  const accepted = await enqueue(pooledDb(), settings.config, parsed.jobs);
  const received = parsed.jobs.length;
  const sync = runSync('webhook', { reconcileFirst: false, budgetMs: WEBHOOK_BUDGET_MS, deadline });

  const context = requestContext();
  if (typeof context?.waitUntil === 'function') {
    // `runSync()` catches what fails inside its run, but `startRun()` comes before that and can
    // reject. Nothing is lost: the jobs stay queued for the next webhook, the daily
    // reconciliation or the admin's "Process queue now", and a job leased by this run is
    // claimed again once its lease runs out.
    context.waitUntil(
      sync.catch((error) => console.error('[baserow] webhook run after the answer failed', error)),
    );
    console.log(
      `[baserow] webhook: answered before the sync (received ${received}, accepted ${accepted})`,
    );
    return json({ ok: true, received, accepted, processed: null, deferred: true }, 200);
  }

  const run = await sync;
  return json({ ok: true, received, accepted, processed: run.counts ?? null }, 200);
};

export const ALL: APIRoute = () => json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
