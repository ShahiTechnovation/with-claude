/**
 * THE MORNING CHECK, AFTER NIGHTS THAT WENT WELL AND NIGHTS THAT DID NOT.
 *
 * Each test runs the real cron routes on PGlite, at the times they fire in
 * production, and then both callers of `/api/cron/nightly-check/`: Vercel's cron at
 * about 01:20 UTC and the GitHub workflow at about 03:25. The services are faked on
 * `fetch`. The fake Resend keeps its real rule for idempotency keys, because "one
 * email a night" rests on it, and the fake GitHub signs its tokens with a real key.
 */
import { existsSync, readFileSync } from 'node:fs';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateBackupKeyPair } from '../db/backup/crypto';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';

const FEED = 'https://calendar.invalid/feed.ics';
const HOOK = 'https://hook.invalid/deploy';
const CRON = 'cron-secret-for-tests';
const VISHAL = 'alerts@example.test';

const world = vi.hoisted(() => ({
  db: undefined as unknown,
  /** Set to make every connection fail, or hang. */
  database: 'up' as 'up' | 'down' | 'hung',
  opened: 0,
  /** When the site that is answering was built. */
  builtAt: null as Date | null,
  blob: { fail: '' as string, puts: 0, lists: 0 },
  recipients: [] as string[],
}));

vi.mock('../db/pool', () => ({
  pooledDb: () => {
    world.opened += 1;
    if (world.database === 'down') throw new Error('connect ECONNREFUSED');
    if (world.database === 'hung') {
      const never = { from: () => never, where: () => new Promise(() => {}) };
      return { select: () => never };
    }
    return world.db;
  },
}));
vi.mock('../db/backup/recipients', () => ({ BACKUP_RECIPIENTS: world.recipients }));
vi.mock('@vercel/blob', () => ({
  put: async () => {
    if (world.blob.fail) throw new Error(world.blob.fail);
    world.blob.puts += 1;
  },
  list: async () => {
    world.blob.lists += 1;
    return { blobs: [], hasMore: false };
  },
  del: async () => {},
}));
vi.mock('../src/data/dataset', async (original) => ({
  ...(await original<typeof import('../src/data/dataset')>()),
  snapshotTakenAt: () => world.builtAt,
}));

import { GET as backupCron } from '../src/pages/api/cron/db-backup';
import { GET as syncCron } from '../src/pages/api/cron/events-sync';
import { GET as nightlyCheck } from '../src/pages/api/cron/nightly-check';
import { GET as rebuildCron } from '../src/pages/api/cron/rebuild';
import { GET as health } from '../src/pages/api/health';
import { NIGHTLY_CHECK_URL, NIGHTLY_WORKFLOW } from '../src/server/http/github-actions';
import { alertRecipient } from '../src/server/nightly';

// ── the services ─────────────────────────────────────────────────────────

/** How each service behaves. A test changes what it needs. */
const services = {
  feed: () => new Response(calendar(), { headers: { 'content-type': 'text/calendar' } }),
  hook: () => new Response(null, { status: 201 }),
  /** Whether a build the hook starts goes live. */
  builds: true,
  resend: true,
};
const defaults = { ...services };

/** Ids in the feed. A new one makes the sync ask for a rebuild of its own, as in production. */
let events: string[] = [];
const calendar = () =>
  [
    'BEGIN:VCALENDAR',
    ...events.flatMap((id) => [
      'BEGIN:VEVENT',
      `UID:${id}@events.lu.ma`,
      `SUMMARY:Bhopal | ${id}`,
      'DTSTART:20270120T123000Z',
      'LOCATION:Bhopal, Madhya Pradesh, India',
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ].join('\r\n');

/** Every email Resend accepted, and the bodies it has seen by key. */
let emails: { to: string; from: string; subject: string; text: string }[] = [];
let sentAt = 0;
let keys = new Map<string, string>();

function resend(init: RequestInit): Response {
  if (!services.resend) return Response.json({ name: 'internal_server_error' }, { status: 500 });
  const key = new Headers(init.headers).get('Idempotency-Key');
  const body = String(init.body);
  if (key && keys.has(key)) {
    return keys.get(key) === body
      ? Response.json({ id: key })
      : Response.json({ name: 'invalid_idempotent_request' }, { status: 409 });
  }
  if (key) keys.set(key, body);
  emails.push(JSON.parse(body));
  sentAt = Date.now();
  return Response.json({ id: key });
}

const github = await generateKeyPair('RS256');
const stranger = await generateKeyPair('RS256');
const jwks = { keys: [{ ...(await exportJWK(github.publicKey)), kid: 'github', alg: 'RS256' }] };

async function fakeFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = String(input);
  if (url === FEED) return services.feed();
  if (url === HOOK) {
    const answer = services.hook();
    if (answer.ok && services.builds) world.builtAt = new Date(Date.now() + 40_000);
    return answer;
  }
  if (url === 'https://api.resend.com/emails') return resend(init);
  if (url === 'https://token.actions.githubusercontent.com/.well-known/jwks') {
    return Response.json(jwks);
  }
  throw new Error(`unexpected fetch: ${url}`);
}

// ── the callers ──────────────────────────────────────────────────────────

type Route = (context: never) => unknown;
const ask = async (route: Route, authorization?: string, query = '') => {
  const response = (await route({
    request: new Request(`${NIGHTLY_CHECK_URL}${query}`, {
      headers: authorization ? { authorization } : {},
    }),
  } as never)) as Response;
  return { status: response.status, body: await response.json() };
};

/** What GitHub signs for our workflow's job, with any claim replaced. */
const token = (claims: Record<string, unknown> = {}, key = github.privateKey) =>
  new SignJWT({ workflow_ref: NIGHTLY_WORKFLOW, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'github' })
    .setIssuer((claims.iss as string) ?? 'https://token.actions.githubusercontent.com')
    .setAudience((claims.aud as string) ?? NIGHTLY_CHECK_URL)
    .setIssuedAt()
    .setExpirationTime((claims.exp as string) ?? '5m')
    .sign(key);

const vercel = (query?: string) => ask(nightlyCheck, `Bearer ${CRON}`, query);
const workflow = async () => ask(nightlyCheck, `Bearer ${await token()}`);

type Job = 'sync' | 'backup' | 'rebuild';
/** The night before `morning` (a UTC date), without the jobs in `skip`. */
async function night(morning: string, skip: Job[] = []) {
  const evening = new Date(Date.parse(`${morning}T00:00:00Z`) - 86_400_000).toISOString();
  const at = (time: string) => vi.setSystemTime(`${evening.slice(0, 10)}T${time}Z`);
  at('21:47:00');
  if (!skip.includes('sync')) await ask(syncCron, `Bearer ${CRON}`);
  at('22:56:00');
  if (!skip.includes('backup')) await ask(backupCron, `Bearer ${CRON}`);
  at('23:13:00');
  if (!skip.includes('rebuild')) await ask(rebuildCron, `Bearer ${CRON}`);
}

/** Both callers, on the morning of 28 December. */
async function morning() {
  vi.setSystemTime('2026-12-28T01:20:00Z');
  const first = await vercel();
  vi.setSystemTime('2026-12-28T03:25:00Z');
  const second = await workflow();
  return [first, second];
}

/** The size, tables and rows depend on the schema, not on the check. */
const plain = (text: string) =>
  text.replace(/\(\d+ KB, \d+ tables, [\d,]+ rows\)/, '(SIZE, TABLES, ROWS)');

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase();
  world.db = db;
  world.recipients.push(generateBackupKeyPair().publicKeyPem);
  await db.insert(schema.cities).values({
    slug: 'bhopal',
    name: 'Bhopal',
    region: 'Madhya Pradesh',
    lat: 23.2599,
    lon: 77.4126,
    blurb: 'Where it started.',
    status: 'published',
  });
}, 60_000);

afterAll(async () => {
  await db?.$close();
});

beforeEach(async () => {
  await db.delete(schema.eventSourceRecords);
  await db.delete(schema.events);
  await db.delete(schema.eventSources);
  await db.delete(schema.integrationState);
  Object.assign(services, defaults);
  Object.assign(world, { database: 'up', builtAt: null });
  Object.assign(world.blob, { fail: '', puts: 0, lists: 0 });
  events = ['evt-first'];
  emails = [];
  keys = new Map();
  vi.stubEnv('CRON_SECRET', CRON);
  vi.stubEnv('NIGHTLY_ALERT_EMAIL', VISHAL);
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_FROM', 'WITH CLAUDE <hello@example.test>');
  vi.stubEnv('VERCEL_DEPLOY_HOOK_URL', HOOK);
  vi.stubEnv('LUMA_ICS_URL', FEED);
  vi.stubEnv('LUMA_API_KEY', '');
  vi.stubGlobal('fetch', fakeFetch);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});

  // The night before, which went well. Every "last" time in the emails is from it.
  await night('2026-12-27');
  events.push('evt-second');
  world.opened = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('a good night', () => {
  it('sends nothing, whoever asks', async () => {
    await night('2026-12-28');
    const good = { ok: true, night: '2026-12-28', problems: [], alert: 'none' };
    expect(await morning()).toEqual([
      { status: 200, body: good },
      { status: 200, body: good },
    ]);
    expect(emails).toEqual([]);
  });

  it('is still good when the hook never answered but its build went live', async () => {
    services.hook = () => {
      world.builtAt = new Date(Date.now() + 40_000);
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    };
    await night('2026-12-28');
    await morning();
    expect(emails).toEqual([]);
  });

  it('needs no address, because there is nothing to say', async () => {
    vi.stubEnv('NIGHTLY_ALERT_EMAIL', '');
    await night('2026-12-28');
    expect((await morning()).map((answer) => answer.status)).toEqual([200, 200]);
  });
});

describe('a bad night sends one email', () => {
  const reported = (problems: string[]) => [
    { status: 200, body: { ok: false, night: '2026-12-28', problems, alert: 'sent' } },
    { status: 200, body: { ok: false, night: '2026-12-28', problems, alert: 'sent' } },
  ];

  it('when the backup did not run', async () => {
    await night('2026-12-28', ['backup']);
    expect(await morning()).toEqual(reported(['backup']));
    expect(emails).toEqual([
      {
        from: 'WITH CLAUDE <hello@example.test>',
        to: VISHAL,
        subject: "WITH CLAUDE — last night's backup did not run",
        text: `Last night's jobs on withclaude.in, 28 Dec 2026.

WHAT WENT WRONG

Backup: it did not run, or stopped before it finished. The newest backup is from 27 Dec, 4:26 AM IST.
What to do: Run it by hand: Vercel > with-claude > Observability > Schedules > Cron Jobs > /api/cron/db-backup/ > Run.

WHAT WORKED

Event sync: done at 3:17 AM IST.
Site rebuild: the live site was built at 4:43 AM IST.

—
You get this email only when something is wrong, and at most once a night.`,
      },
    ]);
  });

  it('when the backup failed, with the step it failed at', async () => {
    world.blob.fail = 'Vercel Blob: This store has been suspended.';
    await night('2026-12-28');
    expect(await morning()).toEqual(reported(['backup']));
    expect(emails).toHaveLength(1);
    expect(emails[0]!.subject).toBe("WITH CLAUDE — last night's backup failed");
    expect(emails[0]!.text).toContain(
      'Backup: it failed at 4:26 AM IST. Vercel has suspended the Blob store, so nothing can be saved there, member photo uploads included. The newest backup is from 27 Dec, 4:26 AM IST.',
    );

    // An ordinary upload failure names the step and keeps the message to itself.
    keys.clear();
    world.blob.fail = 'getaddrinfo ENOTFOUND blob.example.test';
    await night('2026-12-28');
    await morning();
    expect(emails[1]!.text).toContain('The file could not be saved in Vercel Blob.');
    expect(emails[1]!.text).not.toContain('blob.example.test');
  });

  it('when the sync failed', async () => {
    services.feed = () => new Response('busy', { status: 503 });
    await night('2026-12-28');
    expect(await morning()).toEqual(reported(['sync']));
    expect(emails.map((email) => ({ ...email, text: plain(email.text) }))).toEqual([
      {
        from: 'WITH CLAUDE <hello@example.test>',
        to: VISHAL,
        subject: "WITH CLAUDE — last night's event sync failed",
        text: `Last night's jobs on withclaude.in, 28 Dec 2026.

WHAT WENT WRONG

Event sync: it failed at 3:17 AM IST. The Luma calendar could not be read (HTTP_503). Events on the site stay as they were.
What to do: It tries again tonight. To run it now: Vercel > with-claude > Observability > Schedules > Cron Jobs > /api/cron/events-sync/ > Run.

WHAT WORKED

Backup: stored at 4:26 AM IST (SIZE, TABLES, ROWS).
Site rebuild: the live site was built at 4:43 AM IST.

—
You get this email only when something is wrong, and at most once a night.`,
      },
    ]);
  });

  it('when the sync did not run', async () => {
    await night('2026-12-28', ['sync']);
    expect(await morning()).toEqual(reported(['sync']));
    expect(emails[0]!.subject).toBe("WITH CLAUDE — last night's event sync did not run");
    expect(emails[0]!.text).toContain('The last sync was 27 Dec, 3:17 AM IST.');
  });

  // The sync's own rebuild at 21:47 stamps `site.rebuild` and puts a fresh build live. Neither may
  // pass for the nightly one.
  it('when the rebuild did not run, although the sync rebuilt the site that same night', async () => {
    await night('2026-12-28', ['rebuild']);
    expect(world.builtAt?.toISOString()).toBe('2026-12-27T21:47:40.000Z');
    expect(await morning()).toEqual(reported(['rebuild']));
    expect(emails.map((email) => ({ ...email, text: plain(email.text) }))).toEqual([
      {
        from: 'WITH CLAUDE <hello@example.test>',
        to: VISHAL,
        subject: "WITH CLAUDE — last night's site rebuild did not run",
        text: `Last night's jobs on withclaude.in, 28 Dec 2026.

WHAT WENT WRONG

Site rebuild: it did not run. The live site was built 28 Dec, 3:17 AM IST.
What to do: Look at the newest production build in Vercel > with-claude > Deployments. To start a new one: Vercel > with-claude > Observability > Schedules > Cron Jobs > /api/cron/rebuild/ > Run.

WHAT WORKED

Backup: stored at 4:26 AM IST (SIZE, TABLES, ROWS).
Event sync: done at 3:17 AM IST.

—
You get this email only when something is wrong, and at most once a night.`,
      },
    ]);
  });

  it('when the rebuild started and its build never went live', async () => {
    services.builds = false;
    await night('2026-12-28');
    expect(await morning()).toEqual(reported(['rebuild']));
    expect(emails[0]!.subject).toBe("WITH CLAUDE — last night's site rebuild failed");
    expect(emails[0]!.text).toContain(
      'Site rebuild: no new version went live, so the build failed or Vercel is holding it back. The live site was built 27 Dec, 4:43 AM IST.',
    );
  });

  it('when Vercel refused the rebuild', async () => {
    services.hook = () => new Response(null, { status: 403 });
    await night('2026-12-28');
    await morning();
    expect(emails).toHaveLength(1);
    expect(emails[0]!.text).toContain('Site rebuild: Vercel refused to start it (HTTP 403).');
    expect(emails[0]!.text).toContain('check that the deploy hook still exists');
    expect(emails[0]!.text).not.toContain('hook.invalid');
  });

  it('when the rebuild has no deploy hook to call, without suggesting to run it again', async () => {
    vi.stubEnv('VERCEL_DEPLOY_HOOK_URL', '');
    await night('2026-12-28');
    await morning();
    expect(emails).toHaveLength(1);
    expect(emails[0]!.text).toContain("the deploy hook's address is not set in Vercel.");
    expect(emails[0]!.text).toContain('What to do: Set VERCEL_DEPLOY_HOOK_URL');
    expect(emails[0]!.text).not.toContain('/api/cron/rebuild/ > Run');
  });

  it("when nothing ran because Vercel's crons stopped, and only GitHub asked", async () => {
    vi.setSystemTime('2026-12-28T03:25:00Z');
    expect(await workflow()).toEqual(reported(['backup', 'sync', 'rebuild'])[0]);
    expect(emails).toHaveLength(1);
    expect(emails[0]!.subject).toBe(
      "WITH CLAUDE — last night's backup, event sync and site rebuild did not run",
    );
    expect(emails[0]!.text).toBe(`Last night's jobs on withclaude.in, 28 Dec 2026.

None of the three ran, so Vercel's cron jobs have probably stopped. Check that they are still switched on: Vercel > with-claude > Observability > Schedules > Cron Jobs.

WHAT WENT WRONG

Backup: it did not run, or stopped before it finished. The newest backup is from 27 Dec, 4:26 AM IST.

Event sync: it did not run, or stopped before it finished. The last sync was 27 Dec, 3:17 AM IST.

Site rebuild: it did not run. The live site was built 27 Dec, 4:43 AM IST.

—
You get this email only when something is wrong, and at most once a night.`);
  });

  it('when CRON_SECRET went missing, which stops every job and Vercel itself from getting in', async () => {
    vi.stubEnv('CRON_SECRET', '');
    await night('2026-12-28');
    vi.setSystemTime('2026-12-28T01:20:00Z');
    expect((await ask(nightlyCheck, 'Bearer ')).status).toBe(401);
    expect((await ask(nightlyCheck, 'Bearer undefined')).status).toBe(401);
    vi.setSystemTime('2026-12-28T03:25:00Z');
    expect((await workflow()).status).toBe(200);
    expect(emails).toHaveLength(1);
  });

  // The function has 40 seconds in all, and Resend may take 8 of them.
  it.each([
    ['down', 4],
    ['hung', 22],
  ] as const)('when the database is %s, %i seconds after being asked', async (state, seconds) => {
    await night('2026-12-28');
    world.database = state;
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date() });
    let finished = false;
    const answers = morning().finally(() => (finished = true));
    while (!finished) {
      if (vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync();
      else await new Promise((resolve) => setImmediate(resolve));
    }
    expect(await answers).toEqual(reported(['database']));
    expect(sentAt - Date.parse('2026-12-28T01:20:00Z')).toBe(seconds * 1_000);
    expect(emails).toHaveLength(1);
    expect(emails[0]!.subject).toBe('WITH CLAUDE — the database did not answer this morning');
    expect(emails[0]!.text).toContain(
      'Database: it did not answer, so the backup and the event sync could not be checked.',
    );
    expect(emails[0]!.text).toContain('Site rebuild: the live site was built at 4:43 AM IST.');
    expect(emails[0]!.text).not.toContain('ECONNREFUSED');
  });

  it('when a second look finds something else wrong: the first email stands', async () => {
    await night('2026-12-28', ['backup']);
    vi.setSystemTime('2026-12-28T01:20:00Z');
    await vercel();
    world.builtAt = new Date('2026-12-26T23:13:40Z');
    vi.setSystemTime('2026-12-28T03:25:00Z');
    expect(await workflow()).toMatchObject({
      status: 200,
      body: { problems: ['backup', 'rebuild'], alert: 'already-sent' },
    });
    expect(emails).toHaveLength(1);
  });
});

describe('a bad night nobody could be told about fails the workflow', () => {
  it('without one valid address', async () => {
    await night('2026-12-28', ['backup']);
    for (const value of ['', 'vishal', 'one@example.test, two@example.test']) {
      vi.stubEnv('NIGHTLY_ALERT_EMAIL', value);
      const answers = await morning();
      expect(answers.map((answer) => answer.status)).toEqual([503, 503]);
      expect(answers[1]!.body.alert).toBe('not-configured');
    }
    expect(emails).toEqual([]);
    expect(alertRecipient({ NIGHTLY_ALERT_EMAIL: ` ${VISHAL} ` } as never)).toBe(VISHAL);
  });

  it('while Resend is down, and tells them once it is back', async () => {
    await night('2026-12-28', ['backup']);
    services.resend = false;
    vi.setSystemTime('2026-12-28T01:20:00Z');
    expect(await vercel()).toMatchObject({ status: 502, body: { alert: 'failed' } });
    services.resend = true;
    vi.setSystemTime('2026-12-28T03:25:00Z');
    expect(await workflow()).toMatchObject({ status: 200, body: { alert: 'sent' } });
    expect(emails).toHaveLength(1);
  });
});

describe('recording a job', () => {
  it('never fails the job', async () => {
    vi.setSystemTime('2026-12-27T23:13:00Z');
    world.database = 'down';
    expect(await ask(rebuildCron, `Bearer ${CRON}`)).toEqual({
      status: 202,
      body: { triggered: true },
    });
  });
});

describe('who may ask', () => {
  it("lets in only our workflow's own token, and opens no connection for anyone else", async () => {
    vi.setSystemTime('2026-12-28T03:25:00Z');
    const elsewhere = 'ShahiTechnovation/with-claude/.github/workflows';
    const refused = {
      'no token': undefined,
      'not a token': 'Bearer a.b.c',
      'another branch': await token({
        workflow_ref: `${elsewhere}/nightly-check.yml@refs/heads/other`,
      }),
      'another workflow': await token({ workflow_ref: `${elsewhere}/ci.yml@refs/heads/main` }),
      'a fork': await token({
        workflow_ref: 'someone/with-claude/.github/workflows/nightly-check.yml@refs/heads/main',
      }),
      'another audience': await token({ aud: 'https://example.test/' }),
      'another issuer': await token({ iss: 'https://example.test' }),
      expired: await token({ exp: '-10m' }),
      'another key': await token({}, stranger.privateKey),
    };
    for (const [who, value] of Object.entries(refused)) {
      const header = value?.startsWith('Bearer ') || !value ? value : `Bearer ${value}`;
      expect((await ask(nightlyCheck, header)).status, who).toBe(401);
    }
    expect(world.opened).toBe(0);
    expect((await workflow()).status).toBe(200);
  });

  it('agrees with the workflow file about its name, its address and its lack of secrets', () => {
    const [, path, ref] = /^ShahiTechnovation\/with-claude\/(.+)@(.+)$/.exec(NIGHTLY_WORKFLOW)!;
    expect(ref).toBe('refs/heads/main');
    expect(existsSync(path!)).toBe(true);
    const file = readFileSync(path!, 'utf8');
    expect(file).toContain(`CHECK_URL: ${NIGHTLY_CHECK_URL}\n`);
    expect(file).toMatch(/^permissions:\n {2}id-token: write\n\n/m);
    expect(file).not.toContain('secrets.');
  });
});

describe('a test email', () => {
  it('is sent every time it is asked for, whatever the night was like', async () => {
    vi.setSystemTime('2026-12-28T10:00:00Z');
    expect(await vercel('?test=1')).toEqual({ status: 200, body: { test: true, alert: 'sent' } });
    vi.setSystemTime('2026-12-28T10:05:00Z');
    await vercel('?test=1');
    expect(emails.map((email) => [email.to, email.subject])).toEqual([
      [VISHAL, 'WITH CLAUDE — test of the nightly alert'],
      [VISHAL, 'WITH CLAUDE — test of the nightly alert'],
    ]);
  });
});

describe('/api/health', () => {
  it('reports the last backup and sync to the cron bearer, and never lists Blob', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://health@127.0.0.1:5432/health');
    const { status, body } = await ask(health, `Bearer ${CRON}`);
    expect(status).toBe(200);
    expect(body.backup).toEqual({
      lastSuccess: {
        at: '2026-12-26T22:56:00.000Z',
        bytes: expect.any(Number),
        tables: expect.any(Number),
        rows: expect.any(Number),
      },
      lastFailure: null,
    });
    expect(body.backup.lastSuccess.tables).toBeGreaterThan(40);
    expect(body.events.sources).toMatchObject([
      { lastSyncedAt: '2026-12-26T21:47:00.000Z', lastSyncStatus: 'ok' },
    ]);
    expect(body.configured.nightlyAlert).toBe(true);

    // The one list so far is the backup's own, to prune old files.
    expect(world.blob).toMatchObject({ puts: 1, lists: 1 });
    expect(JSON.stringify(body)).not.toContain(VISHAL);
  });

  it('keeps the last good backup beside a later failure, and says nothing without the bearer', async () => {
    world.blob.fail = 'Vercel Blob: This store has been suspended.';
    await night('2026-12-28');
    expect((await ask(health, `Bearer ${CRON}`)).body.backup).toMatchObject({
      lastSuccess: { at: '2026-12-26T22:56:00.000Z' },
      lastFailure: { at: '2026-12-27T22:56:00.000Z', reason: 'store-suspended' },
    });
    expect((await ask(health)).body).toEqual({ ok: true });
  });
});
