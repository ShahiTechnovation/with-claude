/**
 * REBUILDING A DATABASE FROM A BACKUP, AND PROVING IT MATCHES.
 *
 *   1. refuse   anything but an empty database. A restore never writes over
 *               data, so it cannot be pointed at production by mistake and
 *               do harm.
 *   2. schema   the migrations the backed-up database had applied, from this
 *               checkout, matched by the journal `when` Drizzle records. A
 *               checkout that lacks one of them is refused, a file whose
 *               hash changed since is reported, and a migration the backup
 *               predates is not applied, so the schema is the one the rows
 *               came from.
 *   3. load     in one transaction. The rows migrations seeded
 *               (`reserved_usernames`) are cleared first; `audit_log`'s
 *               append-only TRUNCATE guard is switched off for that one
 *               statement and back on before the transaction commits. Tables
 *               load parents first. Tables that reference each other in a
 *               cycle (`ambassadors`, `builders`, `cities`, `events`,
 *               `media`, `projects`) load in ONE statement of chained
 *               inserts, because Postgres checks a foreign key at the end
 *               of the statement. Sequences are set to the values the
 *               backup saw.
 *   4. verify   every table's row count and checksum against the manifest,
 *               and every trigger enabled.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql, type SQL } from 'drizzle-orm';
import {
  quoteIdent,
  readCatalog,
  rowsOf,
  sessionSettingsSql,
  tableDigestSql,
  type AnyDatabase,
} from './export';
import type { AppliedMigration, Backup, BackupManifest } from './format';

type Executor = Pick<AnyDatabase, 'execute'>;

export interface JournalMigration {
  tag: string;
  when: number;
  hash: string;
}

export interface MigrationPlan {
  apply: JournalMigration[];
  /** Applied from a file whose hash is not the one the backed-up database recorded. */
  changed: string[];
  /** In this checkout but not in the backed-up database, so not applied. */
  notApplied: string[];
}

export interface TableCheck {
  name: string;
  expectedRows: number;
  actualRows: number | null;
  matches: boolean;
}

export interface VerifyReport {
  ok: boolean;
  tables: TableCheck[];
  disabledTriggers: string[];
}

export interface RestoreReport {
  migrations: MigrationPlan;
  cleared: string[];
  emptyInTarget: string[];
  sequences: number;
  verify: VerifyReport;
}

export interface RestoreOptions {
  /** The checkout's `db/migrations`. */
  migrationsFolder: string;
  /** Runs Drizzle's migrator for the target's driver against a folder. */
  migrate: (folder: string) => Promise<void>;
  log?: (line: string) => void;
}

export function readJournal(folder: string): JournalMigration[] {
  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string; when: number }[];
  };
  return journal.entries.map(({ tag, when }) => ({
    tag,
    when,
    hash: createHash('sha256')
      .update(readFileSync(join(folder, `${tag}.sql`)).toString())
      .digest('hex'),
  }));
}

export function planMigrations(
  journal: readonly JournalMigration[],
  applied: readonly AppliedMigration[],
): MigrationPlan {
  if (applied.length === 0) {
    throw new Error(
      'The backup records no applied migrations, so its schema cannot be rebuilt from this checkout.',
    );
  }
  const chosen = new Set<JournalMigration>();
  const changed: string[] = [];
  const unknown: number[] = [];
  for (const row of applied) {
    const migration = journal.find((m) => m.when === row.createdAt);
    if (!migration) {
      unknown.push(row.createdAt);
      continue;
    }
    chosen.add(migration);
    if (migration.hash !== row.hash) changed.push(migration.tag);
  }
  if (unknown.length > 0) {
    throw new Error(
      `The backed-up database had ${unknown.length} migration(s) this checkout does not have ` +
        `(journal "when" ${unknown.join(', ')}). Check out the commit the backup was taken at ` +
        `(manifest.commit) or a later one.`,
    );
  }
  return {
    apply: journal.filter((m) => chosen.has(m)),
    changed,
    notApplied: journal.filter((m) => !chosen.has(m)).map((m) => m.tag),
  };
}

/** A migrations folder holding only the planned migrations, for Drizzle's migrator. */
function writeMigrationsFolder(source: string, apply: readonly JournalMigration[]): string {
  const folder = mkdtempSync(join(tmpdir(), 'with-claude-restore-'));
  mkdirSync(join(folder, 'meta'));
  const journal = JSON.parse(readFileSync(join(source, 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  const tags = new Set(apply.map((m) => m.tag));
  journal.entries = journal.entries.filter((entry) => tags.has(entry.tag));
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal, null, 2));
  for (const tag of tags) copyFileSync(join(source, `${tag}.sql`), join(folder, `${tag}.sql`));
  return folder;
}

/**
 * Tables grouped and ordered so every group's parents are loaded before it.
 * A group is one table, or every table of a foreign-key cycle (Tarjan's
 * strongly connected components, which come out parents first).
 */
export function loadOrder(
  tables: readonly string[],
  edges: readonly { child: string; parent: string }[],
): string[][] {
  const names = [...tables].sort();
  const parents = new Map(names.map((name) => [name, new Set<string>()]));
  for (const { child, parent } of edges) {
    if (child !== parent && parents.has(child) && parents.has(parent))
      parents.get(child)!.add(parent);
  }

  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const groups: string[][] = [];
  let counter = 0;

  const visit = (node: string) => {
    index.set(node, counter);
    low.set(node, counter);
    counter += 1;
    stack.push(node);
    onStack.add(node);
    for (const parent of [...parents.get(node)!].sort()) {
      if (!index.has(parent)) {
        visit(parent);
        low.set(node, Math.min(low.get(node)!, low.get(parent)!));
      } else if (onStack.has(parent)) {
        low.set(node, Math.min(low.get(node)!, index.get(parent)!));
      }
    }
    if (low.get(node) === index.get(node)) {
      const group: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        group.push(member);
      } while (member !== node);
      groups.push(group.sort());
    }
  };
  for (const name of names) if (!index.has(name)) visit(name);
  return groups;
}

async function assertEmpty(db: Executor): Promise<void> {
  const [state] = rowsOf<{ objects: number; migrated: boolean }>(
    await db.execute(sql`
      select (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'S')) as objects,
             to_regclass('drizzle.__drizzle_migrations') is not null as migrated`),
  );
  if (state!.objects > 0 || state!.migrated) {
    throw new Error(
      'The target database is not empty. A restore only goes into a new, empty database ' +
        '(createdb, or a new Neon branch or project), never over an existing one.',
    );
  }
}

async function foreignKeys(db: Executor): Promise<{ child: string; parent: string }[]> {
  return rowsOf<{ child: string; parent: string }>(
    await db.execute(sql`
      select child.relname as child, parent.relname as parent
      from pg_constraint k
      join pg_class child on child.oid = k.conrelid
      join pg_class parent on parent.oid = k.confrelid
      join pg_namespace n on n.oid = child.relnamespace
      where k.contype = 'f' and n.nspname = 'public'`),
  );
}

function schemaProblems(
  manifest: BackupManifest,
  target: Awaited<ReturnType<typeof readCatalog>>,
): string[] {
  const problems: string[] = [];
  const tables = new Map(
    target.tables.map((t) => [t.name, new Map(t.columns.map((c) => [c.name, c.type]))]),
  );
  for (const table of manifest.tables) {
    const columns = tables.get(table.name);
    if (!columns) {
      problems.push(`table ${table.name} does not exist`);
      continue;
    }
    for (const column of table.columns) {
      const type = columns.get(column.name);
      if (type === undefined) problems.push(`${table.name}.${column.name} does not exist`);
      else if (type !== column.type)
        problems.push(`${table.name}.${column.name} is ${type}, the backup has ${column.type}`);
    }
  }
  for (const [name, labels] of Object.entries(manifest.enums)) {
    const have = new Set(target.enums[name] ?? []);
    const missing = labels.filter((label) => !have.has(label));
    if (missing.length > 0) problems.push(`enum ${name} lacks ${missing.join(', ')}`);
  }
  return problems;
}

function groupInsertSql(backup: Backup, group: readonly string[]): SQL {
  const position = new Map(backup.manifest.tables.map((t, i) => [t.name, i]));
  const parts: SQL[] = [];
  group.forEach((name, i) => {
    const at = position.get(name)!;
    const table = `public.${quoteIdent(name)}`;
    const list = backup.manifest.tables[at]!.columns.map((c) => quoteIdent(c.name)).join(', ');
    parts.push(
      sql`${sql.raw(`${i === 0 ? 'with' : ','} load_${i} as (insert into ${table} (${list}) overriding system value select ${list} from jsonb_populate_recordset(null::${table}, `)}${backup.data[at]!}${sql.raw(`::jsonb) returning 1)`)}`,
    );
  });
  const counts = group.map(
    (name, i) => `(select count(*)::int from load_${i}) as ${quoteIdent(name)}`,
  );
  return sql.join([...parts, sql.raw(` select ${counts.join(', ')}`)], sql.raw(''));
}

export async function verifyDatabase(
  db: AnyDatabase,
  manifest: BackupManifest,
): Promise<VerifyReport> {
  return db.transaction(
    async (tx) => {
      await tx.execute(sessionSettingsSql(60_000));
      const target = await readCatalog(tx);
      const present = new Map(
        target.tables.map((t) => [t.name, new Set(t.columns.map((c) => c.name))]),
      );

      const tables: TableCheck[] = [];
      for (const table of manifest.tables) {
        const columns = present.get(table.name);
        if (!columns || table.columns.some((c) => !columns.has(c.name))) {
          tables.push({
            name: table.name,
            expectedRows: table.rows,
            actualRows: null,
            matches: false,
          });
          continue;
        }
        const [digest] = rowsOf<{ rows: number; checksum: string }>(
          await tx.execute(tableDigestSql(table.name, table.columns)),
        );
        tables.push({
          name: table.name,
          expectedRows: table.rows,
          actualRows: Number(digest!.rows),
          matches: Number(digest!.rows) === table.rows && digest!.checksum === table.checksum,
        });
      }

      const disabledTriggers = rowsOf<{ name: string }>(
        await tx.execute(sql`
          select c.relname || '.' || t.tgname as name
          from pg_trigger t
          join pg_class c on c.oid = t.tgrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and not t.tgisinternal and t.tgenabled = 'D'
          order by 1`),
      ).map((row) => row.name);

      return {
        ok: tables.every((t) => t.matches) && disabledTriggers.length === 0,
        tables,
        disabledTriggers,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

export async function restoreDatabase(
  db: AnyDatabase,
  backup: Backup,
  options: RestoreOptions,
): Promise<RestoreReport> {
  const log = options.log ?? (() => {});
  const { manifest } = backup;

  await assertEmpty(db);

  const plan = planMigrations(readJournal(options.migrationsFolder), manifest.migrations);
  log(
    `Applying ${plan.apply.length} migration(s), ${plan.apply[0]?.tag} to ${plan.apply.at(-1)?.tag}.`,
  );
  if (plan.changed.length > 0)
    log(`Changed since the backed-up database applied them: ${plan.changed.join(', ')}.`);
  if (plan.notApplied.length > 0)
    log(`Newer than the backup, not applied: ${plan.notApplied.join(', ')}.`);
  const folder = writeMigrationsFolder(options.migrationsFolder, plan.apply);
  try {
    await options.migrate(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }

  const loaded = await db.transaction(async (tx) => {
    await tx.execute(sessionSettingsSql(120_000));
    const target = await readCatalog(tx);
    const problems = schemaProblems(manifest, target);
    if (problems.length > 0) {
      throw new Error(`The migrated schema does not fit the backup:\n  ${problems.join('\n  ')}`);
    }

    const allTables = target.tables.map((t) => t.name);
    const cleared: string[] = [];
    for (const name of allTables) {
      const [row] = rowsOf<{ present: boolean }>(
        await tx.execute(
          sql.raw(`select exists (select 1 from public.${quoteIdent(name)}) as present`),
        ),
      );
      if (row!.present) cleared.push(name);
    }
    if (cleared.length > 0) {
      log(`Clearing the rows the migrations seeded in ${cleared.join(', ')}.`);
      const guards = rowsOf<{ table: string; name: string }>(
        await tx.execute(sql`
          select c.relname as "table", t.tgname as name
          from pg_trigger t
          join pg_class c on c.oid = t.tgrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and not t.tgisinternal and t.tgenabled <> 'D' and (t.tgtype & 32) <> 0`),
      );
      const toggle = async (state: 'disable' | 'enable') => {
        for (const g of guards) {
          await tx.execute(
            sql.raw(
              `alter table public.${quoteIdent(g.table)} ${state} trigger ${quoteIdent(g.name)}`,
            ),
          );
        }
      };
      await toggle('disable');
      await tx.execute(
        sql.raw(`truncate ${allTables.map((t) => `public.${quoteIdent(t)}`).join(', ')}`),
      );
      await toggle('enable');
    }

    const names = manifest.tables.map((t) => t.name);
    const expected = new Map(manifest.tables.map((t) => [t.name, t.rows]));
    for (const group of loadOrder(names, await foreignKeys(tx))) {
      const [counts] = rowsOf<Record<string, number>>(
        await tx.execute(groupInsertSql(backup, group)),
      );
      for (const name of group) {
        if (Number(counts![name]) !== expected.get(name)) {
          throw new Error(
            `${name}: loaded ${counts![name]} rows, the backup has ${expected.get(name)}.`,
          );
        }
      }
      log(`Loaded ${group.map((name) => `${name} (${expected.get(name)})`).join(', ')}.`);
    }

    const sequences = new Set(target.sequences.map((s) => s.name));
    let set = 0;
    for (const sequence of manifest.sequences) {
      if (sequence.lastValue === null || !sequences.has(sequence.name)) continue;
      await tx.execute(
        sql`select setval(${`public.${quoteIdent(sequence.name)}`}::regclass, ${sequence.lastValue}::bigint, true)`,
      );
      set += 1;
    }

    return {
      cleared,
      emptyInTarget: allTables.filter((t) => !expected.has(t)).sort(),
      sequences: set,
    };
  });

  return { migrations: plan, ...loaded, verify: await verifyDatabase(db, manifest) };
}
