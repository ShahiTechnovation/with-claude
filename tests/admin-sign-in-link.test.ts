/**
 * The emailed sign-in link, from the email to the session.
 *
 * Opening it shows a page with a button and changes nothing, however often it is opened. Pressing
 * the button uses the link up and signs in, once.
 *
 * The auth library and the database are real; only Resend is replaced, and what it is handed is
 * where the link is read from. The page comes from the admin's build, run the way Vercel runs it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { createTestDatabase, type TestDatabase } from '../db/testing';

const state = vi.hoisted(() => ({
  db: undefined as unknown,
  inbox: [] as { to: string; text: string }[],
}));
vi.mock('../db/pool', () => ({ pooledDb: () => state.db }));
vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async (mail: { to: string; text: string }) => {
        state.inbox.push(mail);
        return { data: { id: 'sent' }, error: null };
      },
    };
  },
}));

import { POST } from '../admin/src/pages/api/login';
import { auth } from '../admin/src/server/auth';
import { requestMagicLink, resetLoginThrottle } from '../admin/src/server/login';
import { resolveSession } from '../admin/src/server/session';

const ORIGIN = 'https://admin.withclaude.in';
const STAFF = 'staff@example.com';
const MINUTE = 60_000;

let db: TestDatabase;

beforeAll(async () => {
  vi.stubEnv('BETTER_AUTH_URL', ORIGIN);
  vi.stubEnv('BETTER_AUTH_SECRET', 'a-secret-for-this-test-file-and-nothing-else');
  vi.stubEnv('RESEND_API_KEY', 'test');
  vi.stubEnv('RESEND_FROM', 'admin@example.com');
  // Read by the built admin only, which has its own copy of the pool. Nothing listens there, so a
  // page it answers with cannot have touched a database.
  vi.stubEnv('DATABASE_URL', 'postgresql://nobody@127.0.0.1:1/none');

  db = await createTestDatabase();
  state.db = db;
  await db.insert(schema.users).values({ email: STAFF, role: 'admin' });
}, 60_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await db?.$close();
});

beforeEach(async () => {
  resetLoginThrottle();
  state.inbox.length = 0;
  await db.delete(schema.sessions);
  await db.delete(schema.verifications);
});

afterEach(() => {
  vi.useRealTimers();
});

/** Ask for a link as the login page does, and take it out of the email. */
async function emailedLink(next: string): Promise<string> {
  const outcome = await requestMagicLink({ email: STAFF, next });
  expect(outcome).toEqual({ ok: true, sent: true });
  expect(state.inbox).toHaveLength(1);
  const links = [...state.inbox[0].text.matchAll(/https:\/\/\S+/g)].map(([link]) => link);
  expect(links).toHaveLength(1);
  return links[0];
}

/** GET the link from the built admin, middleware included, with no session. */
async function open(link: string): Promise<Response> {
  const built = 'admin/.vercel/output/functions/_render.func';
  expect(existsSync(built), 'run `npm run build:admin` before this test').toBe(true);
  const { handler } = JSON.parse(readFileSync(`${built}/.vc-config.json`, 'utf8'));
  const admin = await import(pathToFileURL(resolve(built, handler)).href);
  return admin.default.fetch(new Request(link));
}

interface Form {
  action: string;
  fields: Record<string, string>;
}

/** The form on the page, as a browser would send it. */
async function formOn(page: Response): Promise<Form> {
  const html = await page.text();
  const [, attributes, inside] = /<form([^>]*)>([\s\S]*?)<\/form>/.exec(html) ?? [];
  expect(attributes).toMatch(/method="POST"/);
  expect(inside).toMatch(/<button[^>]*type="submit"[^>]*>\s*Sign in\s*<\/button>/);
  const hidden = [...inside.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)];
  return {
    action: /action="([^"]+)"/.exec(attributes)?.[1] ?? '',
    fields: Object.fromEntries(
      hidden.map(([, name, value]) => [name, value.replaceAll('&amp;', '&')]),
    ),
  };
}

function press({ action, fields }: Form, origin = ORIGIN): Promise<Response> {
  expect(action).toBe('/api/login');
  return (POST as unknown as (context: { request: Request }) => Promise<Response>)({
    request: new Request(ORIGIN + action, {
      method: 'POST',
      headers: { origin },
      body: new URLSearchParams(fields),
    }),
  });
}

/** A press without the page, for the cases that are about the button only. */
const formFor = (link: string): Form => ({
  action: '/api/login',
  fields: Object.fromEntries(new URL(link).searchParams),
});

async function rows() {
  const count = { n: sql<number>`count(*)::int` };
  const [sessions] = await db.select(count).from(schema.sessions);
  const [links] = await db.select(count).from(schema.verifications);
  return { sessions: sessions.n, unusedLinks: links.n };
}

const signedIn = (response: Response) => response.headers.getSetCookie().length > 0;

describe('the emailed sign-in link', () => {
  it('can be opened any number of times, and the button on it signs in once', async () => {
    const wanted = '/submissions?status=pending&page=2';
    const link = await emailedLink(wanted);

    const pages: Response[] = [];
    for (let i = 0; i < 5; i += 1) pages.push(await open(link));
    for (const page of pages) {
      expect(page.status).toBe(200);
      expect(page.headers.getSetCookie()).toEqual([]);
      expect(page.headers.get('cache-control')).toBe('no-store');
    }
    expect(await rows()).toEqual({ sessions: 0, unusedLinks: 1 });

    const form = await formOn(pages[4]);
    const first = await press(form);
    expect(first.status).toBe(303);
    expect(first.headers.get('location')).toBe(wanted);
    expect(await rows()).toEqual({ sessions: 1, unusedLinks: 0 });

    const [cookie] = first.headers.getSetCookie();
    expect(cookie).toMatch(/HttpOnly/i);
    const session = await resolveSession(
      new Request(ORIGIN, { headers: { cookie: cookie.split(';')[0] } }),
      db,
    );
    expect(session).toMatchObject({ authenticated: true, user: { email: STAFF } });

    const second = await press(form);
    expect(second.status).toBe(303);
    expect(second.headers.get('location')).toBe(
      `/login?${new URLSearchParams({ next: wanted, reason: 'link' })}`,
    );
    expect(signedIn(second)).toBe(false);
    expect(await rows()).toEqual({ sessions: 1, unusedLinks: 0 });
  });

  it('signs in once when the button is pressed several times at the same moment', async () => {
    const form = formFor(await emailedLink('/audit'));
    const presses = await Promise.all(Array.from({ length: 5 }, () => press(form)));
    expect(presses.filter(signedIn)).toHaveLength(1);
    expect(await rows()).toEqual({ sessions: 1, unusedLinks: 0 });
  });

  it.each([
    [9, true],
    [11, false],
  ])('%i minutes after it was sent, the button signing in is %s', async (minutes, works) => {
    const form = formFor(await emailedLink('/audit'));
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + minutes * MINUTE });
    expect(signedIn(await press(form))).toBe(works);
    expect((await rows()).sessions).toBe(works ? 1 : 0);
  });

  it('is used by the button and nothing else', async () => {
    const link = await emailedLink('/audit');
    const { search } = new URL(link);
    const library = await auth().handler(
      new Request(`${ORIGIN}/api/auth/magic-link/verify${search}`),
    );
    expect(library.status).toBe(404);
    expect((await press(formFor(link), 'https://www.withclaude.in')).status).toBe(403);
    expect(await rows()).toEqual({ sessions: 0, unusedLinks: 1 });
  });

  it('never leads off this site', async () => {
    const { action, fields } = formFor(await emailedLink('/audit'));
    const response = await press({ action, fields: { ...fields, next: '/\t/www.example.com' } });
    expect(signedIn(response)).toBe(true);
    expect(response.headers.get('location')).toBe('/submissions');
  });
});
