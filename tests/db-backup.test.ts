import { generateKeyPairSync } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAGIC,
  decryptBackup,
  encryptBackup,
  generateBackupKeyPair,
  keyIdOf,
  publicKeyFromPem,
} from '../db/backup/crypto';
import {
  EXCLUDED_TABLES,
  createEncryptedBackup,
  exportDatabase,
  rowsOf,
  type AnyDatabase,
} from '../db/backup/export';
import { packBackup, unpackBackup, type Backup } from '../db/backup/format';
import {
  loadOrder,
  planMigrations,
  readJournal,
  restoreDatabase,
  verifyDatabase,
} from '../db/backup/restore';
import { importRecords } from '../db/import';
import { MIGRATIONS_FOLDER } from '../db/migrate';
import * as schema from '../db/schema';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import { BACKUP_PREFIX, backupPathname, planRetention, RETENTION } from '../src/server/backup';

/**
 * The nightly backup and the restore, end to end on PGlite.
 *
 * The claim that matters is that a backup restores to a database that is the
 * same as the one it was taken from, so the round trip below compares every
 * table row by row with its own query, not only with the checksums the
 * restore reports on itself.
 */

const blob = vi.hoisted(() => ({
  files: new Map<string, Buffer>(),
  puts: [] as { pathname: string; options: Record<string, unknown> }[],
  failPut: false,
}));
const hoisted = vi.hoisted(() => ({ db: undefined as unknown, recipients: [] as string[] }));

vi.mock('@vercel/blob', () => ({
  put: vi.fn(async (pathname: string, body: Buffer, options: Record<string, unknown>) => {
    if (blob.failPut) throw new Error('Blob is down');
    if (blob.files.has(pathname)) throw new Error('exists');
    blob.files.set(pathname, Buffer.from(body));
    blob.puts.push({ pathname, options });
    return { pathname, url: `https://store.public.blob.vercel-storage.com/${pathname}` };
  }),
  list: vi.fn(async ({ prefix }: { prefix: string }) => ({
    blobs: [...blob.files.keys()]
      .filter((p) => p.startsWith(prefix))
      .map((pathname) => ({ pathname })),
    hasMore: false,
  })),
  del: vi.fn(async (pathnames: string[]) => {
    for (const p of pathnames) blob.files.delete(p);
  }),
}));
vi.mock('../db/pool', () => ({ pooledDb: () => hoisted.db }));
vi.mock('../db/backup/recipients', () => ({ BACKUP_RECIPIENTS: hoisted.recipients }));

const { GET: cronBackup } = await import('../src/pages/api/cron/db-backup');

const keys = generateBackupKeyPair();
const otherKeys = generateBackupKeyPair();

interface Target {
  db: AnyDatabase;
  migrate: (folder: string) => Promise<void>;
  close: () => Promise<void>;
}

function emptyTarget(): Target {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  return {
    db: db as unknown as AnyDatabase,
    migrate: (folder) => migrate(db, { migrationsFolder: folder }),
    close: () => client.close(),
  };
}

async function tableNames(db: AnyDatabase): Promise<string[]> {
  return rowsOf<{ name: string }>(
    await db.execute(
      sql`select tablename as name from pg_tables where schemaname = 'public' order by 1`,
    ),
  ).map((r) => r.name);
}

async function rowsAsText(db: AnyDatabase, table: string): Promise<string[]> {
  return rowsOf<{ r: string }>(
    await db.execute(sql.raw(`select to_jsonb(t)::text as r from public."${table}" t order by 1`)),
  ).map((row) => row.r);
}

/** A migrations folder: the committed migrations, cut to the first `count`, plus `extra` SQL files. */
function migrationsFolder(count: number, extra: Record<string, string> = {}): string {
  const folder = mkdtempSync(join(tmpdir(), 'backup-test-migrations-'));
  mkdirSync(join(folder, 'meta'));
  const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, 'meta/_journal.json'), 'utf8'));
  journal.entries = journal.entries.slice(0, count);
  let when = journal.entries.at(-1).when;
  for (const [tag, body] of Object.entries(extra)) {
    when += 1000;
    journal.entries.push({
      idx: journal.entries.length,
      version: '7',
      when,
      tag,
      breakpoints: true,
    });
    writeFileSync(join(folder, `${tag}.sql`), body);
  }
  for (const entry of journal.entries) {
    if (!(entry.tag in extra))
      copyFileSync(join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  }
  writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
  return folder;
}

async function seedExtras(db: AnyDatabase): Promise<void> {
  const statements = `
    insert into users (id, email, name, role) values
      ('00000000-0000-4000-8000-000000000001', 'editor@example.test', 'An Editor', 'editor');
    insert into sessions (id, token, user_id, expires_at) values
      ('s1', 'live-session-token', '00000000-0000-4000-8000-000000000001', now() + interval '1 hour');
    insert into verifications (id, identifier, value, expires_at) values
      ('v1', 'editor@example.test', 'hashed', now() + interval '10 minutes');
    insert into audit_log (actor_id, actor_email, action, entity_type, before, after, note, created_at) values
      ('00000000-0000-4000-8000-000000000001', 'editor@example.test', 'builder.published', 'builder',
       '{"status": "draft"}', '{"status": "published", "names": ["Ā", "😀"], "n": 12345678901234567890.5}',
       E'first line\\nsecond line, with a tab\\tand a "quote"', '2026-12-01 10:11:12.123456+05:30'),
      (null, null, 'system.note', 'site', null, null, null, '2026-12-02 00:00:00+00');
    insert into submissions (kind, payload, submitter_email, status, ip_hash, created_at) values
      ('project', '{"name": "Sample", "links": ["https://example.test/a?b=c&d=e"], "deep": {"x": [1, 2.50, null]}}',
       'someone@example.test', 'pending', 'abc123', '2026-12-03 09:00:00.000001+00');
    insert into integration_state (key, value) values ('backup.test', '{"ok": true}')
  `.split(';\n');
  for (const statement of statements) await db.execute(sql.raw(statement));
  const [source] = rowsOf<{ id: string }>(
    await db.execute(sql`
      insert into event_sources (key, provider, label, sync_mode)
      values ('luma:test', 'luma', 'Test feed', 'ics') returning id`),
  );
  await db.execute(sql`
    insert into event_source_records
      (source_id, external_id, title, starts_at, latitude, longitude, sequence, india_confidence, raw_hash)
    values (${source!.id}, 'evt-1', 'A room', '2026-12-20 18:30:00.5+05:30', 12.971599, 77.594566,
            9007199254740993, 90, 'hash')`);
}

describe('backup encryption', () => {
  const plaintext = Buffer.from('builder-slug-that-must-not-leak and some more text', 'utf8');

  it('opens with the private key and only with it', () => {
    const file = encryptBackup(plaintext, [publicKeyFromPem(keys.publicKeyPem)]);
    expect(file.subarray(0, MAGIC.length).equals(MAGIC)).toBe(true);
    expect(file.includes(Buffer.from('builder-slug-that-must-not-leak'))).toBe(false);
    expect(decryptBackup(file, keys.privateKey).equals(plaintext)).toBe(true);
    expect(() => decryptBackup(file, otherKeys.privateKey)).toThrow(
      `not encrypted to key ${otherKeys.keyId}. It was encrypted to: ${keys.keyId}`,
    );
  });

  it('opens with any one of several recipients', () => {
    const file = encryptBackup(
      plaintext,
      [keys.publicKeyPem, otherKeys.publicKeyPem].map(publicKeyFromPem),
    );
    expect(decryptBackup(file, keys.privateKey).equals(plaintext)).toBe(true);
    expect(decryptBackup(file, otherKeys.privateKey).equals(plaintext)).toBe(true);
  });

  it('refuses a file changed anywhere, header included', () => {
    const file = encryptBackup(plaintext, [publicKeyFromPem(keys.publicKeyPem)]);
    const body = Buffer.from(file);
    body[body.length - 20]! ^= 1;
    expect(() => decryptBackup(body, keys.privateKey)).toThrow('integrity check');

    const header = Buffer.from(file);
    const at = header.indexOf('"nonce":"') + 9;
    header[at] = header[at] === 0x41 ? 0x42 : 0x41;
    expect(() => decryptBackup(header, keys.privateKey)).toThrow('integrity check');
    expect(() => decryptBackup(file.subarray(0, 30), keys.privateKey)).toThrow();
  });

  it('accepts X25519 keys only, and names a key by its public half', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({
      type: 'spki',
      format: 'pem',
    });
    expect(() => publicKeyFromPem(rsa.toString())).toThrow('X25519');
    expect(keyIdOf(keys.privateKey)).toBe(keys.keyId);
    expect(keyIdOf(publicKeyFromPem(keys.publicKeyPem))).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('backup retention', () => {
  const at = (iso: string) => new Date(iso);
  const nightly = (days: number, end = '2026-12-12T22:45:00Z') =>
    Array.from({ length: days }, (_, i) =>
      backupPathname(new Date(at(end).getTime() - i * 86_400_000)),
    );

  it('keeps 30 days of dailies and one a week for 12 weeks, and deletes the rest', () => {
    const now = at('2026-12-12T22:45:30Z');
    const dayOf = (name: string) =>
      new Date(name.replace(/^db-backups\/(\d{4})(\d{2})(\d{2})T.*$/, '$1-$2-$3T00:00:00Z'));
    const ageInDays = (name: string) => (now.getTime() - dayOf(name).getTime()) / 86_400_000;

    const names = nightly(120);
    const { keep, remove } = planRetention(names, now);
    expect([...keep, ...remove].sort()).toEqual([...names].sort());
    expect(keep.slice(0, RETENTION.days)).toEqual(names.slice(0, RETENTION.days));

    const weekly = keep.slice(RETENTION.days);
    expect(weekly.length).toBeGreaterThanOrEqual(7);
    for (const name of weekly) {
      expect(dayOf(name).getUTCDay(), name).toBe(0);
      expect(ageInDays(name)).toBeLessThan(RETENTION.weeks * 7);
    }
    for (const name of remove) expect(ageInDays(name)).toBeGreaterThan(RETENTION.days - 1);
    expect(keep.length).toBeLessThanOrEqual(RETENTION.days + RETENTION.weeks);
  });

  it('keeps the newest of two in one day', () => {
    const early = backupPathname(at('2026-11-01T01:00:00Z'));
    const late = backupPathname(at('2026-11-01T22:00:00Z'));
    const recent = nightly(7);
    const { remove } = planRetention([early, late, ...recent], at('2026-12-12T23:00:00Z'));
    expect(remove).toEqual([early]);
  });

  it('never deletes the newest seven, files it did not name, or anything while there are few', () => {
    const names = nightly(10, '2020-01-10T22:45:00Z');
    const foreign = `${BACKUP_PREFIX}notes.txt`;
    const { keep, remove } = planRetention([...names, foreign], at('2030-01-01T00:00:00Z'));
    expect(keep).toEqual(names.slice(0, 7));
    expect(remove).toEqual(names.slice(7));
    expect(
      planRetention(nightly(5, '2020-01-10T22:45:00Z'), at('2030-01-01T00:00:00Z')).remove,
    ).toEqual([]);
  });
});

describe('backup format', () => {
  it('refuses rows that span lines and files that are not backups', () => {
    const backup: Backup = {
      manifest: {
        format: 'with-claude-db-backup',
        version: 1,
        tables: [{ name: 't', columns: [], rows: 0, checksum: '' }],
      } as never,
      data: ['[{"a": "x\ny"}]'],
    };
    expect(() => packBackup(backup)).toThrow('span lines');
    expect(() => unpackBackup(packBackup({ ...backup, data: ['[]', '[]'] }))).toThrow();
    expect(unpackBackup(packBackup({ ...backup, data: ['[]'] })).data).toEqual(['[]']);
  });
});

describe('export and restore, on PGlite', () => {
  let source: TestDatabase;
  let backup: Backup;
  let file: Buffer;

  beforeAll(async () => {
    source = await createTestDatabase();
    await importRecords(source);
    await seedExtras(source as unknown as AnyDatabase);
    ({ file } = await createEncryptedBackup(source as unknown as AnyDatabase, [keys.publicKeyPem], {
      now: new Date('2026-12-12T22:45:00Z'),
      commit: 'abc1234',
    }));
    backup = unpackBackup(decryptBackup(file, keys.privateKey));
  }, 120_000);

  afterAll(async () => {
    await source?.$close();
  });

  it('exports every table but the two that hold credentials, with the migration record', async () => {
    const all = await tableNames(source as unknown as AnyDatabase);
    expect(Object.keys(EXCLUDED_TABLES).sort()).toEqual(['sessions', 'verifications']);
    expect(backup.manifest.tables.map((t) => t.name).sort()).toEqual(
      all.filter((t) => !(t in EXCLUDED_TABLES)),
    );
    expect(Object.keys(backup.manifest.excluded).sort()).toEqual(['sessions', 'verifications']);
    expect(backup.manifest.migrations.map((m) => m.createdAt)).toEqual(
      readJournal(MIGRATIONS_FOLDER).map((m) => m.when),
    );
    expect(Object.keys(backup.manifest.enums).length).toBe(39);
    expect(backup.manifest).toMatchObject({
      createdAt: '2026-12-12T22:45:00.000Z',
      commit: 'abc1234',
    });
    expect(file.includes(Buffer.from('someone@example.test'))).toBe(false);
    expect(backup.data.join('\n')).not.toContain('live-session-token');
    const builders = backup.manifest.tables.find((t) => t.name === 'builders')!;
    expect(builders.rows).toBeGreaterThan(50);
  });

  it('restores into an empty database that matches the source row for row', async () => {
    const target = emptyTarget();
    try {
      const report = await restoreDatabase(target.db, backup, {
        migrationsFolder: MIGRATIONS_FOLDER,
        migrate: target.migrate,
      });
      expect(report.verify.ok).toBe(true);
      expect(report.verify.disabledTriggers).toEqual([]);
      expect(report.cleared).toContain('reserved_usernames');
      expect(report.emptyInTarget).toEqual(['sessions', 'verifications']);
      expect(report.migrations.notApplied).toEqual([]);

      for (const table of backup.manifest.tables) {
        expect(await rowsAsText(target.db, table.name), table.name).toEqual(
          await rowsAsText(source as unknown as AnyDatabase, table.name),
        );
      }
      const [record] = rowsOf<{ sequence: string; latitude: number; starts: string }>(
        await target.db.execute(sql`
          select sequence::text as sequence, latitude, to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') as starts
          from event_source_records`),
      );
      expect(record).toEqual({
        sequence: '9007199254740993',
        latitude: 12.971599,
        starts: '2026-12-20 13:00:00.500000',
      });

      await expect(
        target.db.execute(sql`update audit_log set note = 'rewritten'`),
      ).rejects.toThrow();
      await expect(target.db.execute(sql`truncate audit_log`)).rejects.toThrow();
      expect(await rowsAsText(target.db, 'sessions')).toEqual([]);

      await expect(
        restoreDatabase(target.db, backup, {
          migrationsFolder: MIGRATIONS_FOLDER,
          migrate: target.migrate,
        }),
      ).rejects.toThrow('not empty');

      await target.db.execute(
        sql`insert into integration_state (key, value) values ('drift', '{}')`,
      );
      const drifted = await verifyDatabase(target.db, backup.manifest);
      expect(drifted.ok).toBe(false);
      expect(drifted.tables.filter((t) => !t.matches).map((t) => t.name)).toEqual([
        'integration_state',
      ]);
    } finally {
      await target.close();
    }
  }, 120_000);

  it('loads tables that reference each other in a cycle in one statement', async () => {
    const order = loadOrder(
      ['a', 'b', 'c', 'd'],
      [
        { child: 'b', parent: 'a' },
        { child: 'a', parent: 'b' },
        { child: 'c', parent: 'b' },
        { child: 'd', parent: 'd' },
      ],
    );
    expect(order).toEqual([['a', 'b'], ['c'], ['d']]);
    const groups = loadOrder(
      backup.manifest.tables.map((t) => t.name),
      [
        ...rowsOf<{ child: string; parent: string }>(
          await source.execute(sql`
          select c.relname as child, p.relname as parent from pg_constraint k
          join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid
          where k.contype = 'f'`),
        ),
      ],
    );
    expect(groups.find((g) => g.length > 1)).toEqual([
      'ambassadors',
      'builders',
      'cities',
      'events',
      'media',
      'projects',
    ]);
  });

  it('rebuilds the schema the backup came from, not the newest one', async () => {
    const older = migrationsFolder(18);
    const client = new PGlite();
    const db = drizzle(client, { schema });
    const target = emptyTarget();
    try {
      await migrate(db, { migrationsFolder: older });
      const old = await exportDatabase(db as unknown as AnyDatabase);
      const report = await restoreDatabase(target.db, old, {
        migrationsFolder: MIGRATIONS_FOLDER,
        migrate: target.migrate,
      });
      expect(report.migrations.apply).toHaveLength(18);
      expect(report.migrations.notApplied).toEqual(
        readJournal(MIGRATIONS_FOLDER)
          .slice(18)
          .map((m) => m.tag),
      );
      expect(report.verify.ok).toBe(true);
    } finally {
      await client.close();
      await target.close();
      rmSync(older, { recursive: true, force: true });
    }
  }, 120_000);

  it('refuses a checkout without a migration the backup had, and reports one whose file changed', () => {
    const journal = readJournal(MIGRATIONS_FOLDER);
    const applied = journal.map((m) => ({ hash: m.hash, createdAt: m.when }));
    expect(() => planMigrations(journal.slice(0, -1), applied)).toThrow('does not have');
    expect(() => planMigrations(journal, [])).toThrow('no applied migrations');
    const changed = planMigrations(journal, [
      { ...applied[0]!, hash: 'different' },
      ...applied.slice(1),
    ]);
    expect(changed.changed).toEqual([journal[0]!.tag]);
  });

  it('restores identity columns and puts sequences back where they were', async () => {
    const folder = migrationsFolder(readJournal(MIGRATIONS_FOLDER).length, {
      '9000_backup_sequence_probe':
        'CREATE TABLE "backup_sequence_probe" ("id" integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "n" serial NOT NULL, "label" text);',
    });
    const client = new PGlite();
    const db = drizzle(client, { schema });
    const target = emptyTarget();
    try {
      await migrate(db, { migrationsFolder: folder });
      await db.execute(sql`insert into backup_sequence_probe (label) values ('a'), ('b'), ('c')`);
      await db.execute(
        sql`select nextval('backup_sequence_probe_id_seq'), nextval('backup_sequence_probe_id_seq')`,
      );
      const probe = await exportDatabase(db as unknown as AnyDatabase);

      const report = await restoreDatabase(target.db, probe, {
        migrationsFolder: folder,
        migrate: target.migrate,
      });
      expect(report.verify.ok).toBe(true);
      expect(report.sequences).toBe(2);
      const [next] = rowsOf<{ id: number; n: number }>(
        await target.db.execute(
          sql`insert into backup_sequence_probe (label) values ('d') returning id, n`,
        ),
      );
      expect(next).toEqual({ id: 6, n: 4 });
    } finally {
      await client.close();
      await target.close();
      rmSync(folder, { recursive: true, force: true });
    }
  }, 120_000);

  describe('/api/cron/db-backup', () => {
    const call = (authorization?: string) =>
      cronBackup({
        request: new Request('https://www.withclaude.in/api/cron/db-backup/', {
          headers: authorization ? { authorization } : {},
        }),
      } as never) as Promise<Response>;

    beforeEach(() => {
      hoisted.db = source;
      hoisted.recipients.splice(0, hoisted.recipients.length, keys.publicKeyPem);
      blob.files.clear();
      blob.puts.length = 0;
      blob.failPut = false;
      vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    });

    it('refuses without the secret, with the wrong bearer, and without a public key', async () => {
      vi.stubEnv('CRON_SECRET', '');
      expect((await call('Bearer ')).status).toBe(503);
      vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
      expect((await call('Bearer wrong')).status).toBe(401);
      hoisted.recipients.length = 0;
      expect((await call('Bearer cron-secret-for-tests')).status).toBe(503);
      expect(blob.puts).toEqual([]);
    });

    it('stores one encrypted backup under an unguessable name and prunes old ones', async () => {
      const old = Array.from({ length: 50 }, (_, i) =>
        backupPathname(new Date(Date.now() - (i + 1) * 86_400_000)),
      );
      for (const name of old) blob.files.set(name, Buffer.from('old'));
      blob.files.set(`${BACKUP_PREFIX}keep-me.txt`, Buffer.from('not ours'));
      blob.files.set('projects/p/cover.png', Buffer.from('member upload'));

      const response = await call('Bearer cron-secret-for-tests');
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toMatchObject({ ok: true, tables: backup.manifest.tables.length });
      expect(body.retention.deleted).toBeGreaterThan(0);

      expect(blob.puts).toHaveLength(1);
      const [{ pathname, options }] = blob.puts;
      expect(pathname).toMatch(/^db-backups\/\d{8}T\d{6}Z-[0-9a-f]{32}\.wcbak$/);
      expect(options).toMatchObject({
        access: 'public',
        addRandomSuffix: false,
        allowOverwrite: false,
        cacheControlMaxAge: 60,
      });

      const stored = blob.files.get(pathname)!;
      expect(stored.includes(Buffer.from('editor@example.test'))).toBe(false);
      const restored = unpackBackup(decryptBackup(stored, keys.privateKey));
      expect(restored.manifest.tables.map((t) => [t.name, t.rows, t.checksum])).toEqual(
        backup.manifest.tables.map((t) => [t.name, t.rows, t.checksum]),
      );

      expect(blob.files.has(`${BACKUP_PREFIX}keep-me.txt`)).toBe(true);
      expect(blob.files.has('projects/p/cover.png')).toBe(true);
      const remaining = [...blob.files.keys()].filter((p) => p.endsWith('.wcbak'));
      expect(remaining).toContain(pathname);
      expect(remaining.length).toBe(body.retention.kept);
      expect(remaining.length).toBeLessThanOrEqual(RETENTION.days + RETENTION.weeks);
    }, 60_000);

    it('deletes nothing when the upload fails', async () => {
      const old = Array.from({ length: 50 }, (_, i) =>
        backupPathname(new Date(Date.now() - (i + 1) * 86_400_000)),
      );
      for (const name of old) blob.files.set(name, Buffer.from('old'));
      blob.failPut = true;
      const response = await call('Bearer cron-secret-for-tests');
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ ok: false, error: 'Backup failed.' });
      expect([...blob.files.keys()].sort()).toEqual([...old].sort());
    }, 60_000);
  });
});
