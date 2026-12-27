/**
 * NO FILE GETS A MEDIA ROW UNCHECKED, whichever way the upload is reported.
 *
 * The two routes are called as the browser and Blob call them: the confirm request, and the
 * completion callback with the signature Blob puts on it. Only the store is a stand-in, an
 * in-memory one that counts what is asked of it, because Blob's free limits are shared.
 */
import { createHmac } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';

const TOKEN = 'vercel_blob_rw_TestStore_not-a-real-secret';
const STORE = 'https://teststore.public.blob.vercel-storage.com';

const blob = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  down: false,
  get: vi.fn(),
  del: vi.fn(),
}));
vi.mock('@vercel/blob', () => ({ get: blob.get, del: blob.del }));

let db: TestDatabase;
let signedInAs = '';
vi.mock('../db/pool', async (original) => ({
  ...(await original<typeof import('../db/pool')>()),
  pooledDb: () => db,
}));
vi.mock('../src/server/auth/privy', async (original) => ({
  ...(await original<typeof import('../src/server/auth/privy')>()),
  verifyRequest: async () => ({ ok: true, privyUserId: signedInAs }),
}));

import { getPayloadFromClientToken } from '@vercel/blob/client';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';
import { POST as confirmRoute } from '../src/pages/api/media/confirm';
import { POST as uploadRoute } from '../src/pages/api/media/upload';
import { provisionMember } from '../src/server/auth/member';
import { FORMATS, picture, type Format, type Picture } from './support/tagged-images';

let memberId: string;
let projectId: string;
let n = 0;

beforeAll(async () => {
  db = await createTestDatabase();
  signedInAs = 'did:privy:zz-accept';
  memberId = (await provisionMember(signedInAs, db)).member.id;
  const [project] = await db
    .insert(schema.projects)
    .values({
      ownerMemberId: memberId,
      slug: 'zz-accept',
      title: 'ZZ Accept',
      publicationStatus: 'draft',
      moderationState: 'clean',
      status: 'draft',
      featured: false,
      category: 'product',
      contentAuthority: 'member',
    })
    .returning({ id: schema.projects.id });
  projectId = project.id;
}, 60_000);
afterAll(async () => {
  await db?.$close();
});

beforeEach(() => {
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', TOKEN);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  blob.files.clear();
  blob.down = false;
  // As the SDK does: a path is looked up in the store the token belongs to.
  blob.get.mockReset().mockImplementation(async (path: string, { token }: { token: string }) => {
    if (blob.down) throw new Error('Vercel Blob: Failed to fetch blob: 500');
    const url = `https://${token.split('_')[3]}.public.blob.vercel-storage.com/${path}`;
    const file = blob.files.get(new URL(url).href);
    return file ? { stream: new Response(new Uint8Array(file)).body, blob: { url } } : null;
  });
  blob.del.mockReset().mockImplementation(async (url: string) => {
    if (blob.down) throw new Error('Vercel Blob: The service is unavailable');
    blob.files.delete(url);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

type Purpose = 'cover' | 'avatar';
const PURPOSES: Purpose[] = ['cover', 'avatar'];

/** Put a file in the store, as an upload leaves it. */
function stored(purpose: Purpose, bytes: Uint8Array, origin = STORE): string {
  const folder = purpose === 'cover' ? `projects/${projectId}` : `avatars/${memberId}`;
  const url = `${origin}/${folder}/photo-${(n += 1)}.jpg`;
  blob.files.set(url, bytes);
  return url;
}

const site = 'https://www.withclaude.in';
const post = (path: string, body: unknown, headers: Record<string, string>) => ({
  request: new Request(`${site}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }),
});

/** What the browser sends once its upload is done. */
async function confirm(purpose: Purpose, url: string) {
  const body = { purpose, url, alt: 'A photo', ...(purpose === 'cover' ? { projectId } : {}) };
  const context = post('/api/media/confirm/', body, { Origin: site });
  const response = (await confirmRoute(context as never)) as Response;
  return { status: response.status, body: await response.json() };
}

/** What Blob sends once the file is stored, signed with the store's token. */
async function callback(purpose: Purpose, url: string) {
  const tokenPayload = JSON.stringify({
    purpose,
    memberId,
    alt: 'A photo',
    ...(purpose === 'cover' ? { projectId } : {}),
  });
  const pathname = new URL(url).pathname.slice(1);
  const body = {
    type: 'blob.upload-completed',
    payload: { blob: { url, pathname, contentType: 'image/jpeg' }, tokenPayload },
  };
  const signature = createHmac('sha256', TOKEN).update(JSON.stringify(body)).digest('hex');
  const context = post('/api/media/upload/', body, { 'x-vercel-signature': signature });
  return ((await uploadRoute(context as never)) as Response).status;
}

const rows = (url: string) => db.select().from(schema.media).where(eq(schema.media.blobUrl, url));

const tags: [string, Picture][] = [
  ['EXIF', { exif: true }],
  ['XMP', { xmp: true }],
];
const everyTaggedFile = FORMATS.flatMap((format) =>
  tags.map(([name, options]): [string, Format, Picture] => [
    `${format} with ${name}`,
    format,
    options,
  ]),
);

describe.each(PURPOSES)('a %s', (purpose) => {
  it.each(FORMATS)('that is a clean %s is recorded as what it is', async (format) => {
    const bytes = await picture(format);
    const url = stored(purpose, bytes);
    const answer = await confirm(purpose, url);
    expect(answer.status).toBe(200);
    expect(await rows(url)).toMatchObject([
      {
        id: answer.body.mediaId,
        mimeType: `image/${format}`,
        sizeBytes: bytes.length,
        pathname: new URL(url).pathname.slice(1),
        kind: purpose === 'cover' ? 'cover' : 'portrait',
        status: 'staged',
      },
    ]);
    expect(blob.files.has(url)).toBe(true);
  });

  it.each(everyTaggedFile)(
    'that is a %s is deleted and never recorded',
    async (_n, format, tag) => {
      const viaBrowser = stored(purpose, await picture(format, tag));
      const answer = await confirm(purpose, viaBrowser);
      expect(answer.status).toBe(422);
      expect(answer.body.error).toContain('still carries details');

      const viaCallback = stored(purpose, await picture(format, tag));
      expect(await callback(purpose, viaCallback), 'Blob need not send it again').toBe(200);

      for (const url of [viaBrowser, viaCallback]) {
        expect(blob.files.has(url)).toBe(false);
        expect(await rows(url)).toEqual([]);
      }
    },
  );

  it('is read once, whichever report comes first', async () => {
    const bytes = await picture('jpeg');
    const callbackFirst = stored(purpose, bytes);
    expect(await callback(purpose, callbackFirst)).toBe(200);
    const [row] = await rows(callbackFirst);
    expect(row.sizeBytes, 'the real size').toBe(bytes.length);
    expect((await confirm(purpose, callbackFirst)).body.mediaId).toBe(row.id);
    expect(blob.get).toHaveBeenCalledOnce();

    const browserFirst = stored(purpose, bytes);
    const answer = await confirm(purpose, browserFirst);
    expect(await callback(purpose, browserFirst)).toBe(200);
    expect(await rows(browserFirst)).toMatchObject([{ id: answer.body.mediaId }]);
    expect(blob.get).toHaveBeenCalledTimes(2);
    expect(blob.del).not.toHaveBeenCalled();
  });
});

describe('a file that is not a photo we store', () => {
  it('is deleted and never recorded', async () => {
    const files = [
      Buffer.from('<!doctype html><script>1</script>'),
      Buffer.from('GIF89a'),
      Buffer.concat([await picture('jpeg'), Buffer.alloc(5 * 1024 * 1024)]),
    ];
    for (const bytes of files) {
      const url = stored('avatar', bytes);
      expect((await confirm('avatar', url)).status).toBe(422);
      expect(blob.files.has(url)).toBe(false);
      expect(await rows(url)).toEqual([]);
    }
  });
});

describe('a file that cannot be checked', () => {
  it('is not recorded, and Blob is asked to report it again', async () => {
    const url = stored('avatar', await picture('jpeg'));
    blob.down = true;
    expect((await confirm('avatar', url)).status).toBe(503);
    expect(await callback('avatar', url)).toBe(500);
    expect(await rows(url)).toEqual([]);

    blob.down = false;
    expect(await callback('avatar', url)).toBe(200);
    expect(await rows(url)).toHaveLength(1);
  });

  it('is not recorded when it was refused and could not be deleted', async () => {
    const url = stored('avatar', await picture('jpeg', { exif: true }));
    blob.del.mockRejectedValueOnce(new Error('Vercel Blob: The service is unavailable'));
    expect((await confirm('avatar', url)).status).toBe(503);
    expect(await rows(url)).toEqual([]);
    expect(await callback('avatar', url)).toBe(200);
    expect(blob.files.has(url), 'the callback deletes it').toBe(false);
  });

  it('is not recorded when it is gone', async () => {
    const answer = await confirm('avatar', `${STORE}/avatars/${memberId}/gone.jpg`);
    expect(answer.status).toBe(404);
  });
});

describe('a file outside this member’s uploads', () => {
  it('is refused in another store, where it could be swapped after the check', async () => {
    const elsewhere = 'https://someoneelse.public.blob.vercel-storage.com';
    const url = stored('avatar', await picture('jpeg'), elsewhere);
    // The same path exists in our own store: checking that file must not vouch for this one.
    blob.files.set(url.replace(elsewhere, STORE), await picture('jpeg'));
    expect((await confirm('avatar', url)).status).toBe(404);
    expect(await rows(url)).toEqual([]);
    expect(blob.del).not.toHaveBeenCalled();
  });

  it('is refused under another member’s folder without being read', async () => {
    const url = `${STORE}/avatars/00000000-0000-0000-0000-000000000000/x.jpg`;
    blob.files.set(url, await picture('jpeg'));
    expect((await confirm('avatar', url)).status).toBe(422);
    expect(blob.get).not.toHaveBeenCalled();
    expect(blob.files.has(url)).toBe(true);
  });
});

describe('the upload token', () => {
  it('allows only the types that are stored', async () => {
    const body = {
      type: 'blob.generate-client-token',
      payload: {
        pathname: `avatars/${memberId}/x.jpg`,
        clientPayload: JSON.stringify({ purpose: 'avatar', alt: 'A photo' }),
        multipart: false,
      },
    };
    const context = post('/api/media/upload/', body, { Origin: site });
    const response = (await uploadRoute(context as never)) as Response;
    const { clientToken } = await response.json();
    expect(getPayloadFromClientToken(clientToken)).toMatchObject({
      allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp'],
      maximumSizeInBytes: 5 * 1024 * 1024,
      addRandomSuffix: true,
    });
  });
});
