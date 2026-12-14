/**
 * `npx tsx db/backup/cli.ts <command>` — keys, manual backups, and restores.
 *
 *   keygen  --out <file>                 a new key pair; the private key is
 *                                        written to <file> (outside this
 *                                        repository, passphrase-protected)
 *                                        and the public key is printed
 *   export  --out <file> [--recipient <public.pem>]...
 *                                        back up DATABASE_URL, encrypted to the
 *                                        committed keys or the given ones
 *   inspect --in <file|url> --key <private.pem>
 *                                        decrypt and print the manifest
 *   restore --in <file|url> --key <private.pem>
 *                                        rebuild DATABASE_URL (which must be an
 *                                        EMPTY database) from a backup and verify
 *   verify  --in <file|url> --key <private.pem>
 *                                        compare DATABASE_URL with a backup
 *
 * DATABASE_URL is read from the environment only; this command does not load
 * `.env`, so it cannot pick up a production URL from a file by accident. A
 * non-local database needs `--allow-remote-db`.
 *
 * The passphrase comes from BACKUP_KEY_PASSPHRASE when set, otherwise from a
 * prompt.
 */
import type { KeyObject } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { migrate as migrateNeon } from 'drizzle-orm/neon-serverless/migrator';
import { drizzle as drizzleNode } from 'drizzle-orm/node-postgres';
import { migrate as migrateNode } from 'drizzle-orm/node-postgres/migrator';
import { Pool as NeonPool } from '@neondatabase/serverless';
import { Pool as NodePool } from 'pg';
import { isNeonUrl } from '../pool';
import * as schema from '../schema';
import {
  decryptBackup,
  generateBackupKeyPair,
  keyIdOf,
  privateKeyFromPem,
  publicKeyFromPem,
  readEnvelope,
} from './crypto';
import { createEncryptedBackup, type AnyDatabase } from './export';
import { unpackBackup, type Backup } from './format';
import { BACKUP_RECIPIENTS } from './recipients';
import { restoreDatabase, verifyDatabase, type VerifyReport } from './restore';

const REPOSITORY = fileURLToPath(new URL('../..', import.meta.url));
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../migrations', import.meta.url));
const [command, ...args] = process.argv.slice(2);

const flag = (name: string) => args.includes(`--${name}`);
const options = (name: string) =>
  args.flatMap((a, i) => (a === `--${name}` && args[i + 1] ? [args[i + 1]!] : []));
const option = (name: string) => options(name)[0];

function fail(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function required(name: string): string {
  return option(name) ?? fail(`--${name} is required.`);
}

async function prompt(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY)
    fail('Set BACKUP_KEY_PASSPHRASE, or run this in a terminal to be asked for the passphrase.');
  process.stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((done) => {
    let value = '';
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\u0003') {
          process.stdout.write('\n');
          process.exit(130);
        } else if (char === '\r' || char === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          done(value);
          return;
        } else if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
        } else {
          value += char;
        }
      }
    };
    stdin.on('data', onData);
  });
}

async function passphrase(confirm: boolean): Promise<string> {
  const fromEnv = process.env.BACKUP_KEY_PASSPHRASE;
  if (fromEnv !== undefined) return fromEnv;
  const first = await prompt('Passphrase for the private key: ');
  if (confirm && (await prompt('Again: ')) !== first) fail('The passphrases differ.');
  return first;
}

function insideRepository(path: string): boolean {
  const rel = relative(REPOSITORY, resolve(path));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function readInput(source: string): Promise<Buffer> {
  if (/^https:\/\//.test(source)) {
    const response = await fetch(source);
    if (!response.ok) fail(`Download failed: HTTP ${response.status}.`);
    return Buffer.from(await response.arrayBuffer());
  }
  return readFileSync(source);
}

async function openBackup(): Promise<Backup> {
  const file = await readInput(required('in'));
  const pem = readFileSync(required('key'), 'utf8');
  const encrypted = pem.includes('ENCRYPTED');
  const secret = encrypted ? await passphrase(false) : undefined;
  let key: KeyObject;
  try {
    key = privateKeyFromPem(pem, secret);
  } catch (error) {
    fail(encrypted ? 'Could not open the private key. Is the passphrase right?' : String(error));
  }
  return unpackBackup(decryptBackup(file, key));
}

function connect(): {
  db: AnyDatabase;
  migrate: (folder: string) => Promise<void>;
  close: () => Promise<void>;
} {
  const url = process.env.DATABASE_URL ?? fail('DATABASE_URL is not set.');
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    fail('DATABASE_URL is not a URL.');
  }
  const local = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  console.log(`Database: ${host}${local ? ' (local)' : ''}`);
  if (!local && !flag('allow-remote-db'))
    fail('Refusing a non-local database without --allow-remote-db.');

  if (isNeonUrl(url)) {
    const pool = new NeonPool({ connectionString: url });
    const db = drizzleNeon(pool, { schema });
    return {
      db,
      migrate: (folder) => migrateNeon(db, { migrationsFolder: folder }),
      close: () => pool.end(),
    };
  }
  const pool = new NodePool({ connectionString: url });
  const db = drizzleNode(pool, { schema });
  return {
    db,
    migrate: (folder) => migrateNode(db, { migrationsFolder: folder }),
    close: () => pool.end(),
  };
}

function printVerify(report: VerifyReport): void {
  for (const t of report.tables) {
    const actual = t.actualRows === null ? 'missing' : String(t.actualRows);
    console.log(
      `  ${t.matches ? 'ok  ' : 'DIFF'}  ${t.name.padEnd(28)} ${String(t.expectedRows).padStart(7)} ${actual.padStart(7)}`,
    );
  }
  if (report.disabledTriggers.length > 0)
    console.log(`  Disabled triggers: ${report.disabledTriggers.join(', ')}`);
  const rows = report.tables.reduce((sum, t) => sum + t.expectedRows, 0);
  console.log(
    report.ok
      ? `\nVerified: ${report.tables.length} tables, ${rows} rows, every count and checksum matches.`
      : '\nVERIFICATION FAILED: the database does not match the backup.',
  );
}

async function keygen(): Promise<void> {
  const out = required('out');
  if (insideRepository(out)) fail('Write the private key outside this repository.');
  const secret = flag('no-passphrase') ? undefined : await passphrase(true);
  if (secret === '')
    fail('An empty passphrase is not a passphrase. Use --no-passphrase to mean it.');
  const pair = generateBackupKeyPair();
  const pem = pair.privateKey
    .export(
      secret === undefined
        ? { type: 'pkcs8', format: 'pem' }
        : { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: secret },
    )
    .toString();
  writeFileSync(out, pem, { mode: 0o600, flag: 'wx' });
  console.log(`Private key written to ${resolve(out)} (key id ${pair.keyId}).`);
  console.log('Keep it offline. Anyone with it and its passphrase can read every backup.\n');
  console.log('Public key, for db/backup/recipients.ts:\n');
  console.log(pair.publicKeyPem);
}

async function exportCommand(): Promise<void> {
  const out = required('out');
  const pems = options('recipient').map((path) => readFileSync(path, 'utf8'));
  const recipients = pems.length > 0 ? pems : BACKUP_RECIPIENTS;
  if (recipients.length === 0)
    fail('No recipient: pass --recipient <public.pem> or commit a key to db/backup/recipients.ts.');
  const connection = connect();
  try {
    const { file, manifest } = await createEncryptedBackup(connection.db, recipients);
    writeFileSync(out, file, { flag: 'wx' });
    const rows = manifest.tables.reduce((sum, t) => sum + t.rows, 0);
    const ids = recipients.map((pem) => keyIdOf(publicKeyFromPem(pem)));
    console.log(
      `Wrote ${out}: ${manifest.tables.length} tables, ${rows} rows, ${file.length} bytes, for key(s) ${ids.join(', ')}.`,
    );
  } finally {
    await connection.close();
  }
}

async function inspect(): Promise<void> {
  const file = await readInput(required('in'));
  console.log(
    `Encrypted to key(s): ${readEnvelope(file)
      .header.recipients.map((r) => r.keyId)
      .join(', ')}`,
  );
  const { manifest } = await openBackup();
  console.log(
    `Created ${manifest.createdAt} at commit ${manifest.commit ?? 'unknown'}, Postgres ${manifest.serverVersion}.`,
  );
  console.log(
    `${manifest.migrations.length} migrations applied; excluded: ${Object.keys(manifest.excluded).join(', ') || 'none'}.`,
  );
  for (const t of manifest.tables)
    console.log(`  ${t.name.padEnd(28)} ${String(t.rows).padStart(7)}  ${t.checksum}`);
}

async function restore(): Promise<void> {
  const backup = await openBackup();
  console.log(`Backup of ${backup.manifest.createdAt}, ${backup.manifest.tables.length} tables.`);
  const connection = connect();
  try {
    const report = await restoreDatabase(connection.db, backup, {
      migrationsFolder: MIGRATIONS_FOLDER,
      migrate: connection.migrate,
      log: (line) => console.log(line),
    });
    console.log(
      `Left empty (not in the backup): ${report.emptyInTarget.join(', ') || 'none'}. Sequences set: ${report.sequences}.`,
    );
    printVerify(report.verify);
    if (!report.verify.ok) process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

async function verify(): Promise<void> {
  const backup = await openBackup();
  const connection = connect();
  try {
    const report = await verifyDatabase(connection.db, backup.manifest);
    printVerify(report);
    if (!report.ok) process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

const commands: Record<string, () => Promise<void>> = {
  keygen,
  export: exportCommand,
  inspect,
  restore,
  verify,
};
const run = command ? commands[command] : undefined;
if (!run)
  fail(
    'Usage: npx tsx db/backup/cli.ts keygen|export|inspect|restore|verify (see the header of db/backup/cli.ts).',
  );
run().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
