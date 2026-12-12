/**
 * GET /api/cities/: the published cities the account editors offer, cached at Vercel's CDN.
 *
 * The route is unauthenticated, and it used to answer `private, no-store` and read the
 * database on every call, so anyone could keep Neon awake with it. It now answers the same
 * list in the same shape with a CDN lifetime, and `vercel.json` leaves it out of the
 * `no-store` it puts on every other API route. Vercel's CDN stores a function's answer only
 * when the request has no Authorization header and the answer sets no cookie and is not
 * private, so the callers and the route are pinned to that as well.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getTransformedRoutes } from '@vercel/routing-utils';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';

let db: TestDatabase;
vi.mock('../db/pool', async (original) => ({
  ...(await original<typeof import('../db/pool')>()),
  pooledDb: () => db,
}));

import { ALL, GET } from '../src/pages/api/cities';
import {
  CITY_LIST_CACHE_CONTROL,
  CITY_LIST_CDN_SECONDS,
  CITY_LIST_STALE_SECONDS,
} from '../src/server/http/cache';

const call = (handler: typeof GET, method = 'GET') =>
  handler({
    request: new Request('https://www.withclaude.in/api/cities/', {
      method,
      headers: { cookie: 'privy-token=abc' },
    }),
  } as never) as Promise<Response>;

beforeAll(async () => {
  db = await createTestDatabase();
  const city = (slug: string, name: string, status: 'published' | 'draft' | 'archived') => ({
    slug,
    name,
    region: 'Test',
    lat: 23,
    lon: 77,
    blurb: 'Fixture.',
    status,
  });
  await db
    .insert(schema.cities)
    .values([
      city('zz-indore', 'ZZ Indore', 'published'),
      city('zz-agra', 'ZZ Agra', 'published'),
      city('zz-draft', 'ZZ Draft', 'draft'),
      city('zz-gone', 'ZZ Gone', 'archived'),
    ]);
}, 60_000);

afterAll(async () => {
  await db?.$close();
});

describe('GET /api/cities/', () => {
  it('answers the published cities, by name, as { id, name, slug } and nothing more', async () => {
    const response = await call(GET);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    const rows = (await response.json()) as { id: string; name: string; slug: string }[];
    const ours = rows.filter((row) => row.slug.startsWith('zz-'));
    expect(ours.map((row) => row.slug)).toEqual(['zz-agra', 'zz-indore']);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(['id', 'name', 'slug']);
      // The database id: what `projects.city_id` references.
      expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('may be kept by the CDN for an hour, served stale for a day while it refreshes or the database fails, and never by the browser', async () => {
    const response = await call(GET);
    expect(response.headers.get('cache-control')).toBe(CITY_LIST_CACHE_CONTROL);
    expect(CITY_LIST_CACHE_CONTROL).toBe(
      'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=86400',
    );
    expect(CITY_LIST_CDN_SECONDS).toBe(3_600);
    expect(CITY_LIST_STALE_SECONDS).toBe(86_400);
    // What would stop the CDN storing it.
    expect(response.headers.get('cache-control')).not.toMatch(/private|no-store|no-cache/);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('vary')).toBeNull();
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('cannot answer differently for different callers: it reads nothing from the request', () => {
    const code = readFileSync('src/pages/api/cities.ts', 'utf8').replace(
      /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
      '',
    );
    expect(code).toMatch(/export const GET: APIRoute = async \(\) =>/);
    expect(code).not.toMatch(/\b(request|cookies|locals|headers)\b/);
  });

  it('still refuses other methods, uncached', async () => {
    const response = await call(ALL, 'POST');
    expect(response.status).toBe(405);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
});

describe('who calls it', () => {
  // `account.fetch` adds `Authorization: Bearer`, and Vercel's CDN does not store an answer
  // to a request that carries one.
  it('the two account editors, with a plain fetch that sends no Authorization header', () => {
    for (const editor of [
      'src/components/react/ProjectEditor.tsx',
      'src/components/react/ProfileEditor.tsx',
    ]) {
      const code = readFileSync(editor, 'utf8');
      expect(code, editor).toMatch(/[^.]fetch\('\/api\/cities\/'\)/);
      expect(code, editor).not.toMatch(/account\.fetch\('\/api\/cities/);
    }
  });
});

describe('vercel.json', () => {
  /** The headers vercel.json adds to an address, applied in order as Vercel does. */
  const headersFor = (path: string): Record<string, string> => {
    const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
    const { routes, error } = getTransformedRoutes({ headers: vercel.headers });
    expect(error).toBeNull();
    type HeaderRule = { src: string; headers?: Record<string, string> };
    const merged: Record<string, string> = {};
    for (const route of (routes ?? []).filter((r): r is typeof r & HeaderRule => 'src' in r)) {
      if (route.headers && new RegExp(route.src).test(path)) Object.assign(merged, route.headers);
    }
    return merged;
  };

  it('puts no-store on every API route but the city list, and noindex on all of them', () => {
    const routes = [
      '/api/submit/',
      '/api/health/',
      '/api/cron/rebuild/',
      '/api/cron/events-sync/',
      '/api/integrations/baserow/webhook/',
      '/api/member/me/',
      '/api/projects/',
      '/api/projects/0b1c/',
      '/api/media/upload/',
      '/api/cities-of-the-world/',
      '/api/cities/0b1c/',
    ];
    for (const path of routes) {
      expect(headersFor(path), path).toMatchObject({
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      });
    }
    for (const path of ['/api/cities/', '/api/cities']) {
      const headers = headersFor(path);
      expect(headers['Cache-Control'], path).toBeUndefined();
      expect(headers['X-Robots-Tag'], path).toBe('noindex, nofollow');
      expect(headers['X-Content-Type-Options'], path).toBe('nosniff');
    }
  });
});
