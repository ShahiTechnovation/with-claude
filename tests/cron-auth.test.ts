import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as health } from '../src/pages/api/health';

const { ping } = vi.hoisted(() => ({ ping: vi.fn() }));
vi.mock('../db/pool', () => ({ pooledDb: () => ({ execute: ping }) }));

describe('the cron secret', () => {
  it('is compared in constant time by every cron route', () => {
    const routes = readdirSync('src/pages/api/cron').map((file) => `src/pages/api/cron/${file}`);
    expect(routes.length).toBeGreaterThanOrEqual(3);
    for (const route of routes) {
      const source = readFileSync(route, 'utf8');
      expect(source, route).toContain('secretMatches(');
      expect(source, route).not.toMatch(/[!=]==?\s*`Bearer /);
    }
  });
});

describe('/api/health', () => {
  const call = (headers: Record<string, string> = {}) =>
    health({
      request: new Request('https://www.withclaude.in/api/health/', { headers }),
    } as never) as Promise<Response>;

  afterEach(() => {
    vi.unstubAllEnvs();
    ping.mockReset();
  });

  it('tells the public only that it answers, and runs no query to say so', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    ping.mockResolvedValue([]);
    const attempts: Record<string, string>[] = [
      {},
      { authorization: 'Bearer wrong' },
      { authorization: 'cron-secret-for-tests' },
    ];
    for (const headers of attempts) {
      const response = await call(headers);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    }
    // An unset secret is a refusal, never a match for "Bearer undefined".
    vi.stubEnv('CRON_SECRET', '');
    expect(await (await call({ authorization: 'Bearer undefined' })).json()).toEqual({ ok: true });
    // Every query keeps Neon awake five more minutes: a monitor must not be able to cause one.
    expect(ping).not.toHaveBeenCalled();
  });

  it('answers 200 to a bare ping with the database unreachable', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    ping.mockRejectedValue(new Error('connection refused'));
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(ping).not.toHaveBeenCalled();
  });

  it('gives the details to the cron bearer', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    ping.mockRejectedValue(new Error('connection refused'));
    const response = await call({ authorization: 'Bearer cron-secret-for-tests' });
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({
      ok: false,
      configured: { cron: true },
      database: { reachable: false },
    });
    expect(body.events).toHaveProperty('mode');
  });

  it('says whether this deployment can reach the uploaded event photos', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    ping.mockRejectedValue(new Error('connection refused'));
    const reported = async () => {
      const response = await call({ authorization: 'Bearer cron-secret-for-tests' });
      return (await response.json()).configured.photoStorage;
    };
    vi.stubEnv('R2_ENDPOINT', '');
    expect(await reported()).toBe(false);
    vi.stubEnv('R2_ENDPOINT', 'https://account.r2.cloudflarestorage.com');
    for (const name of ['BUCKET', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY']) {
      vi.stubEnv(`R2_MEDIA_${name}`, 'set');
    }
    expect(await reported()).toBe(true);
  });
});
