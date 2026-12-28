/**
 * `npm run db:status`, against a real PostgreSQL (PGlite) migrated by the same
 * Drizzle migrator `npm run db:migrate` uses.
 *
 * Each case edits the migrations table into one state production could be
 * in, and `beforeEach` puts the rows back. The repository side is always the
 * committed journal, so a new migration needs no change here.
 */
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { PGlite } from '@electric-sql/pglite';
import type { Client } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER } from '../db/migrate';
import {
  clientFor,
  readAppliedMigrations,
  redact,
  repositoryMigrations,
  runStatus,
  type SqlClient,
  type StatusClient,
} from '../db/status';
import { MIGRATIONS_TABLE } from '../db/migration-status';

const URL_WITH_SECRETS =
  'postgresql://status_owner:pa55-w0rd-xyz@ep-quiet-sky-123.ap-southeast-1.aws.neon.tech/withclaude?sslmode=require';
const repository = repositoryMigrations();
const last = repository.at(-1)!;

let client: PGlite;
let original: { id: number; hash: string; created_at: string }[];

/** The PGlite session as `db:status` sees it, recording every statement it is sent. */
function session(log: string[] = []): StatusClient {
  return {
    connect: async () => undefined,
    end: async () => undefined,
    query: async (text: string) => {
      log.push(text);
      return client.query(text);
    },
  };
}

const status = (log?: string[]) => runStatus(URL_WITH_SECRETS, () => session(log));

beforeAll(async () => {
  client = new PGlite();
  await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
  original = (
    await client.query<{ id: number; hash: string; created_at: string }>(
      `select id, hash, created_at::text from ${MIGRATIONS_TABLE} order by id`,
    )
  ).rows;
}, 60_000);

afterAll(async () => {
  await client?.close();
});

beforeEach(async () => {
  await client.query(`delete from ${MIGRATIONS_TABLE}`);
  for (const row of original) {
    await client.query(
      `insert into ${MIGRATIONS_TABLE} (id, hash, created_at) values ($1, $2, $3)`,
      [row.id, row.hash, row.created_at],
    );
  }
});

describe('npm run db:status', () => {
  it('reports in sync, and exits 0, when every migration in the journal is applied', async () => {
    const { code, output } = await status();
    expect(code).toBe(0);
    expect(output).toContain(`Applied (${repository.length}):`);
    expect(output).toContain('Pending (0):');
    expect(output).toContain(`In sync. Latest applied: ${last.tag}.`);
    for (const m of repository) expect(output).toContain(`  ${m.tag}`);
  });

  it('lists a migration the database has not had as pending, and exits 1', async () => {
    await client.query(`delete from ${MIGRATIONS_TABLE} where created_at = $1`, [last.when]);
    const { code, output } = await status();
    expect(code).toBe(1);
    expect(output).toContain(`Pending (1):\n  ${last.tag}\n`);
    expect(output).toContain(`Latest applied: ${repository.at(-2)!.tag}.`);
    expect(output).not.toContain('SKIP');
  });

  it('lists a row this checkout does not know as unknown, and exits 1', async () => {
    const when = last.when + 60_000;
    await client.query(
      `insert into ${MIGRATIONS_TABLE} (hash, created_at) values ('0badc0ffee0123456789', $1)`,
      [when],
    );
    const { code, output } = await status();
    expect(code).toBe(1);
    expect(output).toMatch(
      new RegExp(
        `Unknown, in the database but not in this checkout \\(1\\):\\n  row \\d+: when ${when} \\(${new Date(when).toISOString()}\\), hash 0badc0ffee01`,
      ),
    );
    expect(output).toContain('NOT in sync: 0 pending, 1 unknown.');
  });

  it('warns that db:migrate will skip a pending migration older than the newest applied one', async () => {
    const middle = repository[repository.length - 2]!;
    await client.query(`delete from ${MIGRATIONS_TABLE} where created_at = $1`, [middle.when]);
    const { code, output } = await status();
    expect(code).toBe(1);
    expect(output).toContain(`  ${middle.tag}  ! db:migrate will SKIP this`);
  });

  it('notes a file changed since it was applied, or a row recorded under another `when`, without failing', async () => {
    await client.query(`update ${MIGRATIONS_TABLE} set hash = 'edited' where created_at = $1`, [
      repository[3]!.when,
    ]);
    await client.query(
      `update ${MIGRATIONS_TABLE} set created_at = created_at - 1 where created_at = $1`,
      [repository[5]!.when],
    );
    const { code, output } = await status();
    expect(code).toBe(0);
    expect(output).toContain(
      `  ${repository[3]!.tag}  ! the file has changed since it was applied`,
    );
    expect(output).toContain(`  ${repository[5]!.tag}  ! recorded under another journal \`when\``);
  });

  it('reads inside a read-only transaction, with SELECTs only, and rolls it back', async () => {
    const log: string[] = [];
    await status(log);
    expect(log[0]).toBe('begin transaction read only');
    expect(log.at(-1)).toBe('rollback');
    for (const statement of log.slice(1, -1)) expect(statement).toMatch(/^select /);
    // And the transaction it opens really refuses a write.
    await client.query('begin transaction read only');
    await expect(client.query(`delete from ${MIGRATIONS_TABLE}`)).rejects.toThrow(
      /read-only transaction/,
    );
    await client.query('rollback');
  });

  it('prints the host and never the user name, password or connection string', async () => {
    const { output } = await status();
    expect(output).toContain('Database host: ep-quiet-sky-123.ap-southeast-1.aws.neon.tech');
    for (const secret of ['status_owner', 'pa55-w0rd-xyz', 'postgresql://', 'withclaude?sslmode']) {
      expect(output).not.toContain(secret);
    }
  });

  it('exits 2, without the credentials, when the database cannot be read', async () => {
    const failing: StatusClient = {
      connect: async () => {
        throw Object.assign(
          new Error('password authentication failed for user "status_owner" (pa55-w0rd-xyz)'),
          {
            code: '28P01',
          },
        );
      },
      end: async () => undefined,
      query: async () => ({ rows: [] }),
    };
    const { code, output } = await runStatus(URL_WITH_SECRETS, () => failing);
    expect(code).toBe(2);
    expect(output).toBe(
      'db:status could not read ep-quiet-sky-123.ap-southeast-1.aws.neon.tech: 28P01 password authentication failed for user "[redacted]" ([redacted])',
    );
    expect(redact(`connect to ${URL_WITH_SECRETS} failed`, URL_WITH_SECRETS)).toBe(
      'connect to [redacted] failed',
    );
  });
});

/**
 * With Neon's own driver, sent to a server on this machine. A stand-in for the
 * driver would pass either way: what matters here is how the driver behaves
 * once its connection has failed.
 */
describe('when the connection to Neon fails', () => {
  const handshake = (request: IncomingMessage) =>
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${createHash('sha1')
        .update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64')}`,
      '\r\n',
    ].join('\r\n');

  it.each<[string, (request: IncomingMessage, socket: Duplex) => void]>([
    ['never opens', (_request, socket) => socket.destroy()],
    ['opens and then drops', (request, socket) => socket.end(handshake(request))],
  ])('prints the error and exits 2 when it %s', async (_name, answer) => {
    const server = createServer().on('upgrade', answer).listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const { code, output } = await runStatus(URL_WITH_SECRETS, (url) => {
        const neon = clientFor(url) as Client;
        neon.neonConfig.wsProxy = () => `127.0.0.1:${(server.address() as AddressInfo).port}`;
        neon.neonConfig.useSecureWebSocket = false;
        return neon;
      });
      expect(code).toBe(2);
      expect(output).toMatch(/^db:status could not read ep-quiet-sky-123\S+: \S/);
    } finally {
      server.close();
    }
  });
});

describe('a database db:migrate has never touched', () => {
  it('has every migration pending, and is not given a migrations schema by the check', async () => {
    const empty = new PGlite();
    try {
      const plain: SqlClient = { query: (text) => empty.query(text) };
      expect(await readAppliedMigrations(plain)).toBeNull();
      const { code, output } = await runStatus(URL_WITH_SECRETS, () => ({
        ...plain,
        connect: async () => undefined,
        end: async () => undefined,
      }));
      expect(code).toBe(1);
      expect(output).toContain(`Pending (${repository.length}):`);
      expect(output).toContain(`No ${MIGRATIONS_TABLE} table`);
      const { rows } = await empty.query(
        `select 1 from information_schema.schemata where schema_name = 'drizzle'`,
      );
      expect(rows).toHaveLength(0);
    } finally {
      await empty.close();
    }
  });
});
