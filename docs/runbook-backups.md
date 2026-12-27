# Database backups and restores

Neon's free plan can restore at most 6 hours back. Everything older than that exists only in the
nightly backups described here. This page is for the people who hold a backup key and for
whoever has to restore.

## What runs every night

|                |                                                                                                                                                                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Job            | `/api/cron/db-backup/` (`src/pages/api/cron/db-backup.ts`, `src/server/backup.ts`), Vercel Cron `45 22 * * *` (04:15 IST). Hobby only promises the hour, so it can be up to 59 minutes off, but it is always after the events sync at `45 21` |
| What it reads  | Every table in `public` except `sessions` and `verifications` (below), in one `REPEATABLE READ READ ONLY` transaction, so all tables come from the same instant and Postgres refuses any write on that connection                             |
| What it writes | One file, `db-backups/<UTC time>-<32 random hex>.wcbak`, in the `with-claude-blob` Vercel Blob store                                                                                                                                          |
| Encryption     | To every public key in `db/backup/recipients.ts` (X25519, HKDF-SHA256, AES-256-GCM, Node's own crypto). The private keys are offline; nothing on Vercel or in the repository can decrypt a backup                                             |
| Retention      | After each successful upload: the newest backup of each of the last 30 days, the newest of each of the last 12 weeks (Monday–Sunday, UTC), and the newest 7 whatever their dates. About 42 files. A failed night deletes nothing              |
| Answers        | 200 stored; 207 stored but pruning failed or was left for the next night; 500 failed (nothing deleted); 503 `CRON_SECRET` or a backup key is missing; 401 wrong bearer                                                                        |
| Did it work?   | `GET /api/health/` with the cron bearer reports the last stored backup (time, size, tables, rows) and any failure since. It reads the database, not Blob. A night without a backup is emailed to `NIGHTLY_ALERT_EMAIL` in the morning         |

**Left out on purpose.** `sessions` holds staff session cookies in clear and every session ends
within 12 hours; staff sign in again after a restore. `verifications` holds magic links that live
10 minutes. Neither is worth restoring, and both would make a stolen backup more useful.

**Not in a backup at all.** Files in Vercel Blob (member uploads, and the backups themselves),
event photos in Cloudflare R2 (a backup holds their details, not the pictures), images committed to
git, environment variables and secrets, Neon roles and grants (re-create the read-only role from
`db/readonly-role.sql`), and anything written after the last nightly run. For the last few hours,
Neon's own 6-hour restore is the better tool.

**What a backup holds.** Gzipped JSON: a manifest, then one line of rows per table, as Postgres
printed them (`db/backup/format.ts`). The manifest records the migrations the database had applied
(`drizzle.__drizzle_migrations`), its enums and sequences, and each table's columns, row count and
checksum. It is the only place production's migration state is recorded.

**What the job does afterwards.** Once the backup is stored it deletes the files of event photos
removed more than 30 days ago, and of uploads nobody finished (`src/server/photos/purge.ts`). A 207
can also mean that this failed or was left for the next night.

### Where the files are and what they cost

Vercel → project `with-claude` → Storage → `with-claude-blob` → Browser → `db-backups/`. File
names start with the UTC time they were taken.

The store is a public one (member uploads are served from it), so a file can be downloaded by
anyone who has its exact URL. The file is encrypted and the name carries 128 random bits, so the
URL cannot be guessed; listing the store needs the store's credentials. Files are written with a
60-second CDN cache, so a deleted backup stops being served within a minute. Vercel creates
private stores on every plan now, but a store's access mode is fixed when it is created, so moving
backups to one means a second store and a settings change.

Vercel Blob on Hobby includes 1 GB of storage, 2,000 advanced operations (upload, list, copy) and
10,000 simple operations a month, and 10 GB of transfer. Deletes are free. **Going over any of
these blocks Blob for 30 days, member uploads included.** A night costs one upload and one list,
about 62 advanced operations a month. A file was 134 KB for the 1,155 rows of the local rehearsal;
production is the same order, so the whole set is a few MB. Every refresh of the dashboard's Blob
browser is a list operation too: open it when you need a file, not to watch it.

## Keys

### Generating the key (the key holder, once)

On your own machine, in a checkout of this repository after `npm ci`:

```sh
npx tsx db/backup/cli.ts keygen --out ~/with-claude-backup-key.pem
```

It asks for a passphrase twice, writes the private key encrypted with it (PKCS#8, file mode
`0600`), refuses to write inside the repository, and prints the key id and the public key. Then:

1. Keep the private key file in two places that are not this laptop alone: a password manager
   entry and an offline copy (an encrypted USB stick, or printed). Keep the passphrase in the
   password manager, not next to the offline copy.
2. Never put the private key or the passphrase in the repository, Vercel, Slack, email, a chat or
   an agent session.
3. Put the printed public key (`-----BEGIN PUBLIC KEY-----` …) into `db/backup/recipients.ts` as a
   new entry, with a comment naming the holder and the date. A public key is not a secret; it can
   go through a PR or a chat.

OpenSSL 3 makes a key the CLI accepts too:
`openssl genpkey -algorithm X25519 -aes-256-cbc -out key.pem` and
`openssl pkey -in key.pem -pubout` for the public half. macOS's own `openssl` is LibreSSL; use
Homebrew's.

A second holder is worth having: with two entries in `recipients.ts`, every backup opens with
either key, and losing one key loses nothing.

### Rotating, losing, leaking

- **Rotate:** add the new public key, deploy, and keep the old private key until the last backup
  written before that deploy has been pruned (12 weeks). Then remove the old entry.
- **Lost (and no second holder):** every existing backup is unreadable. Generate a new key and
  deploy it the same day; the next night's backup is readable again.
- **Leaked:** rotate at once. Anyone holding the old key and a backup URL can read that backup, so
  once a backup under the new key exists, delete the older files in the Blob browser.

## Restoring

A restore only ever goes into a new, empty database. It refuses one that has any table in it, so
it cannot be pointed at production and do damage.

1. **Get the file.** Download it from the Blob browser, or copy its URL and pass the URL as
   `--in`.
2. **Check what it is:**

   ```sh
   npx tsx db/backup/cli.ts inspect --in <file or URL> --key ~/with-claude-backup-key.pem
   ```

   It prints when the backup was taken, the commit that was deployed, the migrations, and the row
   count of every table. The passphrase is asked for, or read from `BACKUP_KEY_PASSPHRASE`.

3. **Check out that commit or a later one,** and `npm ci`. The restore rebuilds the schema from
   this checkout's migrations: exactly the ones the backed-up database had applied, matched by
   the journal. It refuses a checkout that lacks one, notes a file that changed since, and leaves
   newer migrations unapplied.
4. **Create an empty database.** Locally: `createdb withclaude_restore`. For a real recovery, a
   new database in Neon (an empty one, not a branch, since a branch copies its parent's data).
5. **Restore:**

   ```sh
   DATABASE_URL=postgresql://localhost/withclaude_restore \
     npx tsx db/backup/cli.ts restore --in <file or URL> --key ~/with-claude-backup-key.pem
   ```

   `DATABASE_URL` is read from the command line only; this CLI does not load `.env`. A non-local
   database needs `--allow-remote-db`. The restore applies the migrations, clears the rows they
   seed (`reserved_usernames`), loads every table in one transaction (parents first; the tables
   that reference each other in a cycle in one statement), sets the sequences, and then checks
   every table's row count and checksum against the backup. It ends with
   `Verified: N tables, M rows, every count and checksum matches.` or exits non-zero.

6. **For a real recovery,** after it verifies: point the apps at the new database (on `with-claude`
   `DATABASE_URL` comes from the Neon integration; on `with-claude-admin` it is a manual entry),
   re-create the read-only role from `db/readonly-role.sql`, and rebuild the site. Staff sign in
   again.

`verify` runs step 5's check alone, against any database, for example after a manual repair.

## Drills

**Local rehearsal, no key needed.** With a local PostgreSQL on 127.0.0.1:55432:

```sh
scripts/dev/rehearse-backup-restore.sh
```

It builds a source database (migrations, `db:import`, the Luma feed snapshot, plus staff, session,
audit and submission rows), makes a throwaway key, exports, restores into a second empty database,
verifies, compares both databases with `pg_dump` (schema and every row), checks that `sessions` was
left out and `audit_log` is still append-only, and checks that a second restore is refused.

**A drill against a real backup**, after the job is deployed, then every quarter and after any key
rotation:

1. Wait for a night, or run the job by hand: Vercel → `with-claude` → Observability → Schedules →
   Cron Jobs → `/api/cron/db-backup/` → Run. Its log lines start with `[cron/db-backup]` (Hobby
   keeps runtime logs for 1 hour).
2. Download the newest file from the Blob browser and run `inspect` on it.
3. Restore it into a local empty database as above, and check that it ends with `Verified`.
4. Spot-check it against the live site: for example, the number of published projects, and the
   newest event.
5. Copy the files in the production photo bucket to the machine that holds the key. No backup has
   them.
6. `dropdb withclaude_restore` and delete the downloaded backup. It is production data, with member
   emails in it.
7. Add a line below.

| Date       | Backup                     | Tables / rows | Result   | By            |
| ---------- | -------------------------- | ------------- | -------- | ------------- |
| 2026-12-15 | 2026-12-14T22:56Z, d65ee6e | 48 / 2,989    | Verified | Vishal + crew |
