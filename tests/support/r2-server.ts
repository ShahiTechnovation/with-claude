/**
 * A bucket over HTTP that refuses what R2 says it refuses: a request whose signature does not match
 * the headers it names, a link past its time, and a second file under a key (`If-None-Match: *`).
 *
 * The signature is worked out here from the AWS Signature Version 4 specification and not with
 * `aws4fetch`, so each checks the other.
 */
import { createHash, createHmac } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

const SECRET = 'not-a-real-secret';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const hmac = (key: string | Buffer, text: string) =>
  createHmac('sha256', key).update(text).digest();

/** Why the request is refused, as R2's error code, or null when it is signed correctly. */
function refusal(request: IncomingMessage, url: URL): string | null {
  const query = url.searchParams;
  const header = /Credential=(.+?), SignedHeaders=(.+?), Signature=(\w+)/.exec(
    request.headers.authorization ?? '',
  );
  const [credential, names, signature, date, payload] = header
    ? [
        ...header.slice(1),
        String(request.headers['x-amz-date']),
        String(request.headers['x-amz-content-sha256']),
      ]
    : [
        ...['Credential', 'SignedHeaders', 'Signature', 'Date'].map(
          (name) => query.get(`X-Amz-${name}`) ?? '',
        ),
        'UNSIGNED-PAYLOAD',
      ];
  if (!signature) return 'AccessDenied';

  const signedQuery = [...query]
    .filter(([name]) => name !== 'X-Amz-Signature')
    .map((pair) => pair.map(encodeURIComponent).join('='))
    .sort()
    .join('&');
  const canonical = [
    request.method,
    url.pathname,
    signedQuery,
    ...names.split(';').map((name) => `${name}:${request.headers[name] ?? ''}`),
    '',
    names,
    payload,
  ].join('\n');
  const [, ...scope] = credential.split('/');
  const key = scope.reduce<string | Buffer>(hmac, `AWS4${SECRET}`);
  const expected = hmac(
    key,
    ['AWS4-HMAC-SHA256', date, scope.join('/'), sha256(canonical)].join('\n'),
  ).toString('hex');
  if (signature !== expected) return 'SignatureDoesNotMatch';

  const [, y, m, d, h, min, s] = /(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/.exec(date)!;
  const signedAt = Date.UTC(+y, +m - 1, +d, +h, +min, +s);
  const expires = Number(query.get('X-Amz-Expires') ?? 900) * 1000;
  return Date.now() > signedAt + expires ? 'AccessDenied' : null;
}

export async function r2Server() {
  const files = new Map<string, { type: string | undefined; bytes: Uint8Array }>();
  /** Answered to the next requests instead of doing what they ask. */
  const failures: number[] = [];
  const settings = { bucket: 'photos', accessKeyId: 'test-key', secretAccessKey: SECRET };

  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const refuse = (status: number, code: string) =>
      response.writeHead(status).end(`<Error><Code>${code}</Code></Error>`);

    const url = new URL(request.url!, 'http://localhost');
    const failure = failures.shift();
    if (failure) return refuse(failure, 'InternalError');
    const refused = refusal(request, url);
    if (refused) return refuse(403, refused);
    const [, bucket, ...rest] = url.pathname.split('/');
    const key = rest.join('/');
    if (bucket !== settings.bucket) return refuse(404, 'NoSuchBucket');

    const file = files.get(key);
    if (request.method === 'PUT') {
      if (file && request.headers['if-none-match'] === '*')
        return refuse(412, 'PreconditionFailed');
      files.set(key, { type: request.headers['content-type'], bytes: Buffer.concat(chunks) });
      return response.writeHead(200).end();
    }
    if (request.method === 'DELETE') {
      files.delete(key);
      return response.writeHead(204).end();
    }
    if (!file) return refuse(404, 'NoSuchKey');
    return response.writeHead(200, { 'Content-Type': file.type }).end(file.bytes);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;

  return {
    settings: { ...settings, endpoint: `http://127.0.0.1:${port}` },
    files,
    failures,
    close: () => new Promise((done) => server.close(done)),
  };
}
