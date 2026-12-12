/**
 * POST /api/integrations/baserow/webhook/: answered once its jobs are queued.
 *
 * With Vercel's request context (faked here on `globalThis`, under the key
 * `@vercel/functions` reads) the route answers before the sync and hands the
 * run to `waitUntil`. Without it the route runs the sync first, as before.
 * The settings, `enqueue()` and `runSync()` are mocked; the parser is real.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { BaserowConfig, BaserowSettings } from '../src/server/integrations/baserow/config';
import type { SyncOutcome } from '../src/server/integrations/baserow/runtime';
import { MAX_BODY_BYTES } from '../src/server/integrations/baserow/webhook';

const SECRET = 'webhook-secret-for-tests-0123456789abcdef';
const CONFIG = {
  tables: {
    events: { tableId: 102, fields: {} },
    projects: { tableId: 103, fields: {} },
    credits: { tableId: 104, fields: {} },
  },
} as BaserowConfig;
const READY: BaserowSettings = {
  enabled: true,
  apiUrl: 'https://api.baserow.io',
  readToken: 'read-token',
  webhookSecret: SECRET,
  config: CONFIG,
  problem: null,
};

const mocks = vi.hoisted(() => ({
  settings: undefined as unknown,
  enqueue: vi.fn(),
  runSync: vi.fn(),
}));
vi.mock('../db/pool', () => ({ pooledDb: () => ({}) }));
vi.mock('../src/server/integrations/baserow/config', async (original) => ({
  ...(await original<typeof import('../src/server/integrations/baserow/config')>()),
  baserowSettings: () => mocks.settings,
}));
vi.mock('../src/server/integrations/baserow/sync', () => ({ enqueue: mocks.enqueue }));
vi.mock('../src/server/integrations/baserow/runtime', async (original) => ({
  ...(await original<typeof import('../src/server/integrations/baserow/runtime')>()),
  runSync: mocks.runSync,
}));

import { POST } from '../src/pages/api/integrations/baserow/webhook';
import { RUN_BUDGET_MS } from '../src/server/deadline';
import { WEBHOOK_BUDGET_MS } from '../src/server/integrations/baserow/runtime';

const CONTEXT = Symbol.for('@vercel/request-context');
const EDIT = { table_id: 103, event_type: 'rows.updated', items: [{ id: 7 }, { id: 8 }] };
const COUNTS = {
  claimed: 2,
  applied: 1,
  unchanged: 1,
  held: 0,
  quarantined: 0,
  skipped: 0,
  tombstoned: 0,
  failed: 0,
  enqueued: 0,
};

function call(payload: unknown = EDIT, headers: Record<string, string> = {}) {
  const request = new Request('https://www.withclaude.in/api/integrations/baserow/webhook/', {
    method: 'POST',
    headers: { 'x-withclaude-webhook-secret': SECRET, ...headers },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
  return POST({ request } as never) as Promise<Response>;
}

/** The fake request context. Returns what the route hands to `waitUntil`. */
function withRequestContext() {
  const handed: Promise<unknown>[] = [];
  Reflect.set(globalThis, CONTEXT, {
    get: () => ({ waitUntil: (promise: Promise<unknown>) => void handed.push(promise) }),
  });
  return handed;
}

/** A sync that stays open until the test settles it. */
function heldSync() {
  let settle!: { resolve: (outcome: SyncOutcome) => void; reject: (error: Error) => void };
  mocks.runSync.mockReturnValueOnce(
    new Promise<SyncOutcome>((resolve, reject) => {
      settle = { resolve, reject };
    }),
  );
  return settle;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

let log: MockInstance<typeof console.log>;
let error: MockInstance<typeof console.error>;

beforeEach(() => {
  mocks.settings = READY;
  mocks.enqueue.mockReset().mockResolvedValue(1);
  mocks.runSync.mockReset();
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, CONTEXT);
  vi.restoreAllMocks();
});

describe('with a request context that has waitUntil', () => {
  it('answers while the sync is still running, and hands over the run', async () => {
    const handed = withRequestContext();
    const sync = heldSync();

    const before = Date.now();
    const response = await call();
    const after = Date.now();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      received: 2,
      accepted: 1,
      processed: null,
      deferred: true,
    });
    expect(mocks.enqueue).toHaveBeenCalledOnce();
    expect(mocks.runSync).toHaveBeenCalledWith('webhook', {
      reconcileFirst: false,
      budgetMs: WEBHOOK_BUDGET_MS,
      deadline: expect.objectContaining({ at: expect.any(Number) }),
    });
    // The run's clock started with the request, not after the answer: `waitUntil` work is
    // stopped at the same 40-second cap.
    const { at } = mocks.runSync.mock.calls[0][1].deadline;
    expect(at).toBeGreaterThanOrEqual(before + RUN_BUDGET_MS);
    expect(at).toBeLessThanOrEqual(after + RUN_BUDGET_MS);
    expect(handed).toHaveLength(1);

    // The promise handed over settles only when the sync has.
    let settled = false;
    void handed[0].then(() => (settled = true));
    await tick();
    expect(settled).toBe(false);
    sync.resolve({ ran: true, started: true, counts: COUNTS });
    await handed[0];
    expect(settled).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });

  it('logs a run that rejects, and the handed-over promise still resolves', async () => {
    const handed = withRequestContext();
    const sync = heldSync();

    expect((await call()).status).toBe(200);
    sync.reject(new Error('connection refused'));
    await expect(handed[0]).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
    expect(String(error.mock.calls[0][0])).toContain('[baserow] webhook');
    expect(error.mock.calls[0][1]).toEqual(new Error('connection refused'));
  });

  it('logs one line, with the counts only', async () => {
    withRequestContext();
    heldSync();

    await call();
    expect(log).toHaveBeenCalledOnce();
    const line = log.mock.calls[0].join(' ');
    expect(line).toContain('received 2, accepted 1');
    for (const leak of [SECRET, 'x-withclaude-webhook-secret', 'rows.updated', '103', '"id"']) {
      expect(line).not.toContain(leak);
    }
  });

  it('does not answer 200, and hands nothing over, when the jobs could not be queued', async () => {
    const handed = withRequestContext();
    mocks.enqueue.mockRejectedValueOnce(new Error('pool timeout'));

    await expect(call()).rejects.toThrow('pool timeout');
    expect(mocks.runSync).not.toHaveBeenCalled();
    expect(handed).toHaveLength(0);
  });

  const early: {
    name: string;
    settings?: Partial<BaserowSettings>;
    payload?: unknown;
    headers?: Record<string, string>;
    status: number;
    body: unknown;
  }[] = [
    {
      name: 'sync disabled',
      settings: { enabled: false },
      status: 200,
      body: { ok: true, ignored: 'sync disabled' },
    },
    {
      name: 'not configured',
      settings: { problem: 'BASEROW_CONFIG is not set' },
      status: 503,
      body: { error: 'Not configured.' },
    },
    {
      name: 'declared too large',
      headers: { 'content-length': String(MAX_BODY_BYTES + 1) },
      status: 413,
      body: { error: 'Too large.' },
    },
    {
      name: 'body too large',
      payload: 'x'.repeat(MAX_BODY_BYTES + 1),
      status: 413,
      body: { error: 'Too large.' },
    },
    {
      name: 'wrong secret',
      headers: { 'x-withclaude-webhook-secret': 'wrong' },
      status: 401,
      body: { error: 'Not authorised.' },
    },
    { name: 'not JSON', payload: '{not json', status: 400, body: { error: 'Not JSON.' } },
    {
      name: 'a parse error',
      payload: { table_id: 'x' },
      status: 422,
      body: { error: 'unrecognised webhook payload' },
    },
    {
      name: 'an ignored event',
      payload: { ...EDIT, event_type: 'field.created' },
      status: 200,
      body: { ok: true, ignored: 'event field.created is not handled' },
    },
  ];

  it.each(early)('answers $name with $status, as before', async (c) => {
    const handed = withRequestContext();
    mocks.settings = { ...READY, ...c.settings };

    const response = await call(c.payload ?? EDIT, c.headers);
    expect(response.status).toBe(c.status);
    expect(await response.json()).toEqual(c.body);
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.runSync).not.toHaveBeenCalled();
    expect(handed).toHaveLength(0);
  });
});

describe('without a request context', () => {
  const contexts: [string, () => void][] = [
    ['none on globalThis', () => {}],
    ['outside a request', () => Reflect.set(globalThis, CONTEXT, { get: () => undefined })],
    ['no waitUntil', () => Reflect.set(globalThis, CONTEXT, { get: () => ({}) })],
  ];

  it.each(contexts)('runs the sync before answering, with its counts (%s)', async (_, setUp) => {
    setUp();
    const sync = heldSync();

    let answered = false;
    const pending = call().then((response) => {
      answered = true;
      return response;
    });
    await tick();
    expect(answered).toBe(false);
    sync.resolve({ ran: true, started: true, counts: COUNTS });

    const response = await pending;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      received: 2,
      accepted: 1,
      processed: COUNTS,
    });
    expect(log).not.toHaveBeenCalled();
  });

  it('answers processed: null when the run has no counts', async () => {
    mocks.runSync.mockResolvedValueOnce({ ran: false, started: false, reason: 'disabled' });
    expect(await (await call()).json()).toEqual({
      ok: true,
      received: 2,
      accepted: 1,
      processed: null,
    });
  });
});
