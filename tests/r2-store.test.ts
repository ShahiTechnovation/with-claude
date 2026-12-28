/**
 * THE STORE FOR UPLOADED PHOTOS, over HTTP, against a bucket that checks every signature.
 *
 * What the upload routes rely on is what the bucket refuses, so most of this is refusals.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { photoStore, type UploadLink } from '../src/server/storage';
import { r2Store } from '../src/server/storage/r2';
import { r2Server } from './support/r2-server';

const KEY = 'events/7c1f/2b9d.jpg';
const PICTURE = new TextEncoder().encode('a small picture');
const ANNOUNCED = { key: KEY, type: 'image/jpeg', size: PICTURE.length };
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);

let r2: Awaited<ReturnType<typeof r2Server>>;
beforeAll(async () => {
  r2 = await r2Server();
});
afterAll(() => r2.close());
beforeEach(() => {
  r2.files.clear();
  r2.failures.length = 0;
});
afterEach(() => vi.useRealTimers());

/** What the browser does. It adds `Content-Length` by itself. */
const send = (link: UploadLink, bytes = PICTURE, headers = link.headers) =>
  fetch(link.url, { method: link.method, headers, body: bytes }).then(({ status }) => status);

describe('an upload link', () => {
  it('takes the file it was made for, once', async () => {
    const store = r2Store(r2.settings);
    const expiresAt = inMinutes(5);
    const link = await store.uploadLink(ANNOUNCED, expiresAt);
    expect(link.expiresAt).toBe(expiresAt.toISOString());
    expect(await send(link)).toBe(200);
    expect(r2.files.get(KEY)?.type).toBe('image/jpeg');

    // The file that was checked is the file that stays.
    const other = new TextEncoder().encode('another picture');
    expect(other).toHaveLength(PICTURE.length);
    expect(await send(link, other)).toBe(412);
    expect(await store.read(KEY)).toEqual(PICTURE);
  });

  it('takes no other file, type or key, and nothing without its headers', async () => {
    const link = await r2Store(r2.settings).uploadLink(ANNOUNCED, inMinutes(5));
    expect(await send(link, new Uint8Array(PICTURE.length + 1))).toBe(403);
    expect(await send(link, PICTURE, { ...link.headers, 'Content-Type': 'text/html' })).toBe(403);
    expect(await send(link, PICTURE, { 'Content-Type': 'image/jpeg' })).toBe(403);
    expect(await send({ ...link, url: link.url.replace('2b9d', '0000') })).toBe(403);
    expect((await fetch(link.url)).status).toBe(403);
    expect(r2.files.size).toBe(0);
  });

  it('stops working', async () => {
    const link = await r2Store(r2.settings).uploadLink(ANNOUNCED, inMinutes(5));
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 * 60_000 + 2_000 });
    expect(await send(link)).toBe(403);
  });
});

it('shows a file through a link that stops working', async () => {
  const store = r2Store(r2.settings);
  r2.files.set(KEY, { type: 'image/jpeg', bytes: PICTURE });
  const url = await store.viewLink(KEY, inMinutes(5));
  const shown = await fetch(url);
  expect(shown.headers.get('content-type')).toBe('image/jpeg');
  expect(new Uint8Array(await shown.arrayBuffer())).toEqual(PICTURE);
  expect((await fetch(url.split('?')[0])).status).toBe(403);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 * 60_000 + 2_000 });
  expect((await fetch(url)).status).toBe(403);
});

it('reads null for a file that is not there, and fails for every other reason', async () => {
  const store = r2Store(r2.settings);
  expect(await store.read(KEY)).toBeNull();
  await expect(r2Store({ ...r2.settings, bucket: 'typo' }).read(KEY)).rejects.toThrow(
    'R2 answered 404 (NoSuchBucket)',
  );
  await expect(r2Store({ ...r2.settings, secretAccessKey: 'typo' }).read(KEY)).rejects.toThrow(
    'R2 answered 403 (SignatureDoesNotMatch)',
  );
});

it('tries again when the store stumbles, and gives up when it is down', async () => {
  const store = r2Store(r2.settings);
  r2.files.set(KEY, { type: 'image/jpeg', bytes: PICTURE });
  r2.failures.push(503, 500);
  expect(await store.read(KEY)).toEqual(PICTURE);
  r2.failures.push(503, 503, 503);
  await expect(store.read(KEY)).rejects.toThrow('R2 answered 503');
});

it('deletes every file it is given, those already gone included', async () => {
  const keys = Array.from({ length: 45 }, (_, i) => `events/e/${i}.jpg`);
  for (const key of [...keys, KEY]) r2.files.set(key, { type: 'image/jpeg', bytes: PICTURE });
  await r2Store(r2.settings).delete([...keys, 'events/e/never-was.jpg']);
  expect([...r2.files.keys()]).toEqual([KEY]);
});

describe('photoStore()', () => {
  const all = {
    R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
    R2_MEDIA_BUCKET: 'photos',
    R2_MEDIA_ACCESS_KEY_ID: 'key',
    R2_MEDIA_SECRET_ACCESS_KEY: 'secret',
  };
  afterEach(() => vi.unstubAllEnvs());

  it('is there only with every setting', async () => {
    for (const [name, value] of Object.entries(all)) vi.stubEnv(name, value);
    const link = await photoStore()!.viewLink(KEY, inMinutes(5));
    expect(link).toContain(`https://account.r2.cloudflarestorage.com/photos/${KEY}?`);
    expect(link).not.toContain('secret');
    for (const name of Object.keys(all)) {
      vi.stubEnv(name, '');
      expect(photoStore(), name).toBeNull();
      vi.stubEnv(name, all[name as keyof typeof all]);
    }
  });
});
