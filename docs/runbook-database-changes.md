# Production database changes

One procedure for every change to the production database: a schema migration, a data-only
migration, or a content release packet. Production is one Neon database, shared by the public site,
the admin, the cron jobs and anyone holding its `DATABASE_URL`. Changes to it are run by hand from a
laptop, so the procedure is the safety net: nothing in CI or in the deploy applies a migration.

> **Who may run production writes: TODO (owner).** Name the people who may run `db:migrate`, a
> release packet, an import or a backfill against production, who must approve each run, and where
> the production credential lives. Until this is filled in, follow the rule in the README's
> Contributing section: a maintainer runs it, from reviewed code on `main`, after a rehearsal.

## What the procedure rests on

- **`npm run db:migrate` against Neon has no transaction.** Neon's HTTP migrator sends each
  statement on its own. Its rows in `drizzle.__drizzle_migrations` are written only after every
  pending statement has succeeded. If a statement fails, everything before it stays applied and
  nothing from that run is recorded, not even a migration that finished before the failure. The
  next run starts again from the first pending migration. So **every statement must be safe to run
  twice**.
- **Against a local PostgreSQL the same command uses one transaction** (node-postgres), and so does
  the PGlite replay in the tests. A local rehearsal therefore never shows a half-applied migration.
  A Neon branch does.
- **The migrator only looks forward.** It applies a journal entry only when the entry's `when` is
  later than the newest `created_at` in the migrations table. An older entry is skipped, with no
  error.
- **The migrations table records a hash and a `when`, not a tag.** `npm run db:status` maps the
  rows back to `db/migrations/meta/_journal.json` and prints what is applied, what is pending and
  what is unknown (in the database, not in your checkout). It is read-only and prints only the
  host. Exit codes: `0` in sync, `1` pending or unknown, `2` could not check.
- **New code fails on an old schema.** A whole-row Drizzle select names every column in
  `db/schema.ts`, so code that knows a column the database lacks fails on every read of that table.
  A push to `main` deploys the public site, and the admin too when it changes anything the admin
  may use, which includes all of `db/`.
- **Public pages show the database as of their build.** A data change reaches the site only after a
  rebuild: the nightly one at 22:30 UTC (04:00 IST), or a redeploy.
- **Previews and local Vercel tooling use the Neon `staging` branch.** Since 2026-12-15 the
  `with-claude` project's Production `DATABASE_URL` comes from the Vercel–Neon integration and
  targets Production only. Preview and Development have their own entries, pointing at `staging`,
  a branch of production. So:
  - preview deployments' API and member routes, `vercel env pull` and `vercel dev` read and write
    `staging`, not production;
  - `staging` shares production's `neondb_owner` password, because a Neon branch inherits its
    parent's roles (accepted by the owner on 2026-12-15), so its connection string is still a
    production-grade credential;
  - previews built before 2026-12-15 10:17 UTC still have the production URL built in until they
    expire or are deleted;
  - a pull request's preview fails on its API and member routes if its code reads a column
    `staging` does not have yet;
  - `staging` uses the same Neon Free compute allowance as production.

  **Reset `staging` from its parent** after every production migration, data apply or release
  packet, and otherwise weekly: Neon console → Branches → `staging` → Reset from parent (reach the
  console from Vercel → Storage → the Neon store → Open in Neon). A reset replaces its schema and
  data with production's and keeps its endpoint and connection string. It also discards everything
  written there. If production's password is ever rotated, the next reset leaves the Preview and
  Development entries stale; update them after that reset.

  `vercel storage update --environment` on the Neon store recreates the env entries with new ids,
  so check Production afterwards by a fingerprint of the value (role, host hash, password digest,
  computed in-process), never by entry id. Never try a migration on a preview. Admin previews have
  no `DATABASE_URL` and reach no database.

- **Production deploys only by merging to `main`.** Both Vercel projects hold a production build
  until the `check` Deployment Check passes on its commit. `vercel --prod` from a laptop skips
  `check` on both projects and goes live anyway; it happened four times in November 2026. Do not use
  it, for this procedure or any other.
- **There is no down migration and no automatic rollback.** Vercel's Instant Rollback rolls back
  code, never the database.

## Pick the shape of the change

| Change                                                                                        | Pull requests                                                          | Order                                                             |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Additive schema: a table, a nullable column, a column with a default, an index, an enum value | Two: the migration alone, then the code and `db/schema.ts` that use it | Merge the migration, apply it, then merge the code                |
| Data only: content mirrored from `src/data`, a backfill, a correction                         | One: the `src/data` change and its migration                           | Merge, apply, rebuild                                             |
| Content release packet (the with-claude#71 pattern)                                           | One, plus a packet kept with its rehearsal evidence                    | Merge, apply the packet, run `db:migrate`, rebuild                |
| Destructive: drop or rename a column or table, add `NOT NULL`, tighten a `CHECK`              | Two: the code that stops using it, then the migration                  | Merge the code, let it deploy, then merge and apply the migration |

Apply migrations **only from `main`**. If you apply one from an unmerged branch and the pull request
then changes, renumbers or closes, production holds a migration `main` does not have (`db:status`
reports it as unknown), and any later migration with an older `when` is skipped without an error.
That is why a schema change and the code that reads it are two pull requests: the migration has to
be on `main` and applied before the code can merge.

Merging a migration-only pull request deploys code that does not mention the new column or table,
so it is safe to merge before the apply. Between the merge and the apply, `db:status` against
production reports the migration as pending, which is the truth.

## The procedure

### 1. Claim a migration number

Take the next number free across `main` **and every open pull request**:

```bash
git fetch origin main
git ls-tree --name-only origin/main db/migrations/ | grep -E '/[0-9]{4}_' | tail -1
gh pr list --state open --limit 100 --json number,title,files --jq '.[]
  | {number, title, m: [.files[].path | select(test("^db/migrations/[0-9]{4}_"))]}
  | select(.m | length > 0) | "#\(.number) \(.title): \(.m | join(", "))"'
```

- Name the number in the pull request body ("Claims migration 0022").
- Add the journal entry by hand: the next `idx`, the file's `tag`, and `when` set to the current
  time in milliseconds (`date +%s000`). It must be later than every other entry, and later than
  the latest migration production has applied. `tests/migration-strict.test.ts` checks the order
  and that every file has an entry.
- If another pull request merges the same number first, renumber yours: the file name, the `tag`,
  the `idx`, and a new `when` later than the merged one.
- Do not run `drizzle-kit generate`. `docs/architecture.md` §11 explains why it is unsafe here.

### 2. Write the SQL by hand, and guard it

Every migration:

- One statement per `--> statement-breakpoint`, and no `BEGIN` or `COMMIT`: the Neon migrator sends
  each statement on its own, so a transaction cannot span them. A `DO $$ … $$` block is one
  statement, and a single statement is atomic. When several writes must happen together or not at
  all, put them in one `DO` block.
- Safe to run twice. For schema, use `IF NOT EXISTS` and `IF EXISTS` (`CREATE TABLE`,
  `CREATE INDEX`, `ADD COLUMN`), and a `DO` block that catches `duplicate_object` for a type or a
  constraint.
- Additive first. Nothing the code that is live now reads may be dropped, renamed or tightened (see
  "Destructive changes" below).

A data migration also follows `0018`–`0020`:

- A header that says **DATA ONLY**, where the values come from, and which test checks them.
- A first `DO` block that `RAISE`s before any write when a precondition fails: a row owned by
  Baserow (`content_authority = 'baserow'`), the feed's own row (`source_id IS NOT NULL`), a slug
  or link already held by another row. A migration that mirrors a release packet skips rows owned
  by another writer instead (see "Content release packets").
- Rows targeted by slug or another stable identity, never by a text search. Every `UPDATE` is
  guarded on the old value, so a re-run, or a row someone has edited since, is left alone. Every
  `INSERT` uses `WHERE NOT EXISTS`.
- A last `DO` block that `RAISE`s when the end state is not what the migration promises.

Tests: `tests/db.test.ts` replays every migration on PGlite. Add a test that checks what yours does;
for a data migration, that the database agrees with `src/data` afterwards, as
`tests/events-luma-late-november.test.ts` does. Run `npm run build`, `npm run build:admin` and
`npx vitest run` before opening the pull request.

### 3. Rehearse

On the **Neon `staging` branch**, which has production's rows and production's migrator. It is the
branch Preview and Development use. Rehearse there only when it has been reset from production
since production last changed: `db:status` against it must show the same applied migrations as
production, plus yours pending.

1. Reset `staging` from its parent if production has changed since its last reset.
2. Pull the Development environment into a temporary directory, pass only `DATABASE_URL` to each
   command, and delete the directory before anything connects. Check that the host is the
   `staging` endpoint, not production's.
3. Run the same sequence you will run on production:

   ```bash
   npm run db:status      # expect: only your migration pending
   # the migration's check queries, before
   npm run db:migrate
   npm run db:status      # expect: in sync, exit 0
   # the check queries again: compare the rows your migration changed
   ```

4. After the production apply, reset `staging` again (step 7).

Previews read `staging` while it holds your rehearsal, so a rehearsal there is visible to them
until the next reset. For a change previews must not see early, make a separate branch in the Neon
console instead. The database lives in a Neon organisation that Vercel's marketplace integration
manages, which a personal Neon login and `neonctl` may not reach: open it from Vercel → Storage →
the Neon store → Open in Neon.

`staging`, and any branch of production, holds production's personal data and shares its
password. Treat its connection string as a production credential, and delete any extra branch when
you are done.

On a **local PostgreSQL**, to prove the SQL runs from empty and twice:

```bash
createdb withclaude_rehearse
export DATABASE_URL="postgresql://postgres@127.0.0.1:5432/withclaude_rehearse"
npm run db:migrate && npm run db:import
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/migrations/0022_example.sql   # a second run must change nothing
```

The `--> statement-breakpoint` lines are SQL comments, so `psql -f` runs the file as written. Never
rehearse on production, and never on a preview.

### 4. Check production before applying

From a clean checkout of `origin/main`, with the production `DATABASE_URL` set for this command
only. Do not put it in `.env`: every CLI here reads `.env`, including `npm run db:import`, which
would overwrite production's edits.

```bash
git switch --detach origin/main && npm ci
DATABASE_URL="<production>" npm run db:status
```

Go on only when it exits `1` with **exactly your migration pending**, nothing unknown, and no
`SKIP` note. Otherwise stop:

| `db:status` shows                           | Meaning                                                                      | Do                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| More pending than yours                     | Another merged migration has not been applied. `db:migrate` runs all of them | Apply them in order, each through this procedure, or wait                |
| Unknown rows                                | Someone applied a migration from a branch                                    | Find out which before anything else                                      |
| `SKIP` on a pending migration               | Its `when` is older than the newest applied row                              | Fix the journal on `main` first                                          |
| `the file has changed since it was applied` | The committed file is not what was run                                       | Diff it against the history and record what you find in the pull request |
| `recorded under another journal when`       | The journal's `when` was edited after the apply                              | Record it. `db:migrate` already treats it as applied                     |

**Known warnings.** Production reports `the file has changed since it was applied` for four
migrations: `0000_init`, `0001_audit_log_append_only`, `0014_phase_a_project_authority` and
`0017_media_consent_basis`. They were applied from a checkout with CRLF line endings: each hash
production recorded is the SHA-256 of today's file with CRLF endings, and the 2026-12-15 restore
drill (`docs/runbook-backups.md`) found production's tables, columns, types and enums identical to
the schema the repository builds. These four are harmless, and `staging` shows them too. A
`changed` warning on any other migration is new: stop and find out why.

### 5. Apply

1. Make a restore point. Create a branch of production with no compute, named for the change, in
   the Neon console (`neonctl` may not reach the project). The nightly encrypted backup
   (`docs/runbook-backups.md`) and Neon's restore window of at most 6 hours are the fallbacks.

2. Apply, from the same checkout:

   ```bash
   DATABASE_URL="<production>" npm run db:migrate
   ```

3. If it stops on a `RAISE`, read the message: it names the rows. Nothing from this run is
   recorded. Fix those rows as a reviewed change of their own, then run `db:migrate` again. Every
   write is guarded, so the re-run does only what is still missing.
4. If it fails on any other error, the statements before the failure are applied and nothing is
   recorded. Find the cause, then run it again; the statements already applied must be no-ops the
   second time, which is why step 2 requires it.

### 6. Verify

```bash
DATABASE_URL="<production>" npm run db:status   # exit 0, and your tag as "Latest applied"
```

- Run the check queries from the migration's header or the pull request on production.
- `GET /api/health` with `Authorization: Bearer $CRON_SECRET` reports `migrations.latest`,
  `migrations.pending` (migrations this deployment knows that the database lacks) and
  `migrations.unknown`. The live site's firewall challenges scripts (`docs/caching.md`), so this
  works only from a client it lets through; `db:status` is the check that always works.
- Record the apply in a comment on the migration's pull request: who ran it, when (UTC), the `main`
  commit, and the `db:status` summary line. This is the history of what production has applied.
- Delete the restore point once the change has settled.

### 7. Ship what depends on it

- **Schema change:** merge the pull request with the code and `db/schema.ts` change now, and not
  before. Its deploy updates both the public site and the admin.
- **Data change:** rebuild, so the pages carry it. Either wait for the nightly rebuild or redeploy
  the current production deployment in Vercel. Then check the pages in a browser.
- **Either way:** reset `staging` from its parent, so previews see production's schema and data
  again.

Never ship with `vercel --prod` from a laptop: it skips the `check` gate on both projects.

## Data-only migrations

A data-only migration changes rows, not the schema, and no code depends on it, so the pull request
merges first and the apply follows from `main`. The values live twice: in `src/data/*.ts`, which
is the seed, the `DATA_SOURCE=ts` fallback and what CI builds, and in the migration, which is how
production gets them. A test replays the migrations on PGlite and asserts the two agree.

Production rows may have been edited since the pull request was written, by an editor, a member,
the Luma sync or Baserow. The guards on old values leave those rows alone, and the final check
stops the migration when that leaves the result incomplete. A stop is a decision for a person, not
something to force through.

## Content release packets

with-claude#71 adds the pattern: a pull request carries the `src/data` change and a guarded data
migration (`0021`), and a release packet outside the repository carries a separate guarded apply
with a dry run, a ledger of every write, and a rollback that undoes only the writes it recorded.
The packet is rehearsed against a scratch PostgreSQL.

- Use a packet only when you need what it adds over a migration: a dry run against production, a
  per-row ledger, and a targeted rollback. Otherwise a plain data migration is simpler.
- The packet is a production write, and goes through this procedure: approved, applied after its
  pull request merges, with a restore point and a `db:status` check before.
- The packet and the migration must agree. The migration's guards must treat the packet's result as
  already done, so that running the migration after the packet changes nothing and its final check
  passes. A row the packet skips because another writer owns it (Baserow, the feed) must be skipped
  by the migration too, not stop it: that stop clears only by taking the row back from its writer,
  so until then the migration is never recorded and every later one waits behind it. 0021 shipped
  with that stop and was revised before production recorded it.
- The packet does not write `drizzle.__drizzle_migrations`. After the packet, run
  `npm run db:migrate` so the table records the migration. Until then `db:status` reports it
  pending, which is correct, because it is.
- Link the packet from the pull request, with its rehearsal evidence. Nobody can review a file they
  cannot find.
- **If the packet is rolled back,** the migration that mirrors it is still pending, and the next
  `db:migrate`, by anyone, would apply the same change again. Before anyone runs `db:migrate`,
  land a pull request that settles it: keep the change, or add a migration that restores the old
  values.
- Rebuild after the apply, as for any data change.

## Rollback

Nothing on Neon is transactional and there is no down migration, so a rollback is a choice:

1. **Fix forward (the default).** A new migration that corrects or undoes the change, guarded the
   same way, through this whole procedure. For a data change, that is the reverse `UPDATE`s, guarded
   on the new values.
2. **The packet's rollback**, for a change applied by a release packet. Then see the note above about
   the mirroring migration.
3. **Restore** production from the restore point branch (Neon console → Branches → production →
   Restore, keeping the current state under another name), or to a point in time within Neon's
   restore window, which is at most 6 hours on the Free plan. That is why step 5 makes a restore
   point branch first. Past that window, the nightly encrypted backup is the last resort
   (`docs/runbook-backups.md`). A restore loses every write since, including member edits,
   submissions and audit rows. It is the owner's decision.

Do not delete or edit rows in `drizzle.__drizzle_migrations` to undo a migration. Deleting the
newest row makes the next `db:migrate` run that file again. Deleting an older one only hides the
record, because the migrator skips anything older than the newest row. Either way the schema and
the data are not rolled back.

A code rollback (Vercel Instant Rollback) does not touch the database. It stays safe only while
every migration also works with the previous deployment's code, which additive migrations do. Read
"Rollbacks and old deployments" in `docs/caching.md` before using it: a rollback can also bring back
content that was taken down.

## Destructive changes

Expand first, contract later. To drop a column or a table:

1. If the column is `NOT NULL` with no default, first a migration that drops the `NOT NULL` or adds
   a default. Otherwise inserts from code that no longer names it fail.
2. A pull request that stops reading and writing it: `db/schema.ts` no longer names it, and no query
   does. Merge it and let both projects deploy.
3. Wait until no deployment you might roll back to still names it.
4. A migration-only pull request that drops it, applied through this procedure.

A rename is an addition and a drop: add the new column, write both, backfill, read the new one,
then drop the old one as above. Adding `NOT NULL` or tightening a `CHECK` comes last: first ship
code that only writes valid values, then fix existing rows with a guarded data migration, then add
the constraint.

Old `*.vercel.app` deployments keep running their own functions against the same database. After a
drop, any of them that still name the column fail on those reads.
