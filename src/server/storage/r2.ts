/**
 * CLOUDFLARE R2, THROUGH ITS S3 API. One private bucket.
 *
 * `aws4fetch` signs everything: a request from here in its headers, a link in its address.
 */
import { AwsClient } from 'aws4fetch';
import type { PhotoStore } from './index';

export interface R2Settings {
  /** `https://<account id>.r2.cloudflarestorage.com` */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** For one call here, retries included. The admin's requests and the nightly job stop at 40 s. */
const TIMEOUT_MS = 8_000;
const DELETES_AT_ONCE = 20;

export function r2Store({
  endpoint,
  bucket,
  accessKeyId,
  secretAccessKey,
}: R2Settings): PhotoStore {
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region: 'auto',
    retries: 2,
  });
  const urlOf = (key: string) => new URL(`/${bucket}/${key}`, endpoint);

  async function link(
    method: 'GET' | 'PUT',
    key: string,
    expiresAt: Date,
    headers: Record<string, string> = {},
  ): Promise<string> {
    const url = urlOf(key);
    const seconds = Math.ceil((expiresAt.getTime() - Date.now()) / 1000);
    url.searchParams.set('X-Amz-Expires', String(seconds));
    const aws = { signQuery: true, allHeaders: true };
    return (await client.sign(url, { method, headers, aws })).url;
  }

  /** The answer, or null when the bucket has no such file. */
  async function send(
    method: 'GET' | 'DELETE',
    key: string,
    signal: AbortSignal,
  ): Promise<Response | null> {
    const response = await client.fetch(urlOf(key), { method, signal });
    if (response.ok) return response;
    // The code alone: the rest of the answer can repeat the access key.
    const code = /<Code>(\w+)<\/Code>/.exec(await response.text())?.[1] ?? 'no code';
    if (code === 'NoSuchKey') return null;
    throw new Error(`R2 answered ${response.status} (${code}) to ${method} ${key}`);
  }

  return {
    name: 'r2',

    async uploadLink({ key, type, size }, expiresAt) {
      // `If-None-Match: *` makes R2 refuse a second file, so the file that was checked is the one
      // that stays.
      const headers = { 'Content-Type': type, 'If-None-Match': '*' };
      // A browser adds the length by itself and lets no script set it.
      const signed = { ...headers, 'Content-Length': String(size) };
      return {
        method: 'PUT',
        url: await link('PUT', key, expiresAt, signed),
        headers,
        expiresAt: expiresAt.toISOString(),
      };
    },

    viewLink: (key, expiresAt) => link('GET', key, expiresAt),

    async read(key) {
      const response = await send('GET', key, AbortSignal.timeout(TIMEOUT_MS));
      return response && new Uint8Array(await response.arrayBuffer());
    },

    async delete(keys) {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      for (let i = 0; i < keys.length; i += DELETES_AT_ONCE) {
        const some = keys.slice(i, i + DELETES_AT_ONCE);
        await Promise.all(some.map((key) => send('DELETE', key, signal)));
      }
    },
  };
}
