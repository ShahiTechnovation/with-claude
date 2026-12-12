#!/usr/bin/env bash
# LOCAL REHEARSAL of the nightly backup and a restore, end to end, with a
# throwaway key that is deleted when the script exits:
#
#   migrations → curated import → Luma feed snapshot → rows the record does
#   not seed (staff, a session, audit entries, a submission) → export and
#   encrypt → inspect → restore into a second, empty database → verify →
#   an independent pg_dump comparison of schema and data → a second restore
#   into the now non-empty database, which must be refused.
#
#   scripts/dev/rehearse-backup-restore.sh [source_db] [target_db]
#
# Needs a local PostgreSQL on 127.0.0.1:${PGPORT:-55432}. Refuses anything else.
set -euo pipefail

SRC="${1:-withclaude_backup_source}"
DST="${2:-withclaude_backup_restored}"
PORT="${PGPORT:-55432}"
BASE="postgresql://postgres@127.0.0.1:${PORT}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

sql() { psql -h 127.0.0.1 -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -qX "$@"; }
dump() { pg_dump -h 127.0.0.1 -p "$PORT" -U postgres --no-owner --no-privileges "$@"; }
# One line per row, prefixed with its table: COPY escapes newlines, so a row never spans lines.
# pg_dump's warnings about the foreign-key cycle are about restoring its own data-only dumps, not this.
rows() { dump --data-only --exclude-table-data=public.sessions --exclude-table-data=public.verifications "$1" 2> /dev/null |
  awk '/^COPY /{t=$2; next} /^\\\.$/{t=""; next} t!=""{print t "\t" $0}' | LC_ALL=C sort; }
schema() { dump --schema-only "$1" | grep -v '^\\\(un\)\?restrict '; }

sql -c "DROP DATABASE IF EXISTS ${SRC}" -c "DROP DATABASE IF EXISTS ${DST}" \
  -c "CREATE DATABASE ${SRC}" -c "CREATE DATABASE ${DST}"

echo "── source: migrations, curated import, Luma snapshot, extra rows"
export DATABASE_URL="${BASE}/${SRC}"
npx tsx db/migrate.ts
npm run --silent db:import > /dev/null
npx tsx scripts/dev/ingest-sample-feed.ts > /dev/null
sql -d "$SRC" <<'SQL'
insert into users (id, email, name, role) values
  ('00000000-0000-4000-8000-000000000001', 'editor@example.test', 'Rehearsal Editor', 'editor');
insert into sessions (id, token, user_id, expires_at) values
  ('rehearsal', 'rehearsal-session-token', '00000000-0000-4000-8000-000000000001', now() + interval '1 hour');
insert into verifications (id, identifier, value, expires_at) values
  ('rehearsal', 'editor@example.test', 'hashed', now() + interval '10 minutes');
insert into audit_log (actor_id, actor_email, action, entity_type, before, after, note) values
  ('00000000-0000-4000-8000-000000000001', 'editor@example.test', 'builder.published', 'builder',
   '{"status": "draft"}', '{"status": "published", "names": ["Ā", "😀"]}', E'two\nlines, a\ttab and a "quote"');
insert into submissions (kind, payload, submitter_email, status, ip_hash) values
  ('project', '{"name": "Rehearsal", "deep": {"x": [1, 2.50, null]}}', 'someone@example.test', 'pending', 'abc123');
SQL

echo "── throwaway key, export, inspect"
export BACKUP_KEY_PASSPHRASE="rehearsal-$RANDOM-$RANDOM"
npx tsx db/backup/cli.ts keygen --out "$WORK/key.pem" | tee "$WORK/keygen.txt" | head -1
sed -n '/BEGIN PUBLIC KEY/,/END PUBLIC KEY/p' "$WORK/keygen.txt" > "$WORK/public.pem"
npx tsx db/backup/cli.ts export --recipient "$WORK/public.pem" --out "$WORK/backup.wcbak"
npx tsx db/backup/cli.ts inspect --in "$WORK/backup.wcbak" --key "$WORK/key.pem" | head -3

echo "── restore into ${DST}"
DATABASE_URL="${BASE}/${DST}" npx tsx db/backup/cli.ts restore --in "$WORK/backup.wcbak" --key "$WORK/key.pem"

echo "── independent check with pg_dump"
diff <(schema "$SRC") <(schema "$DST") > /dev/null && echo "schema: identical (tables, enums, constraints, triggers, migration table)"
diff <(rows "$SRC") <(rows "$DST") > "$WORK/rows.diff" &&
  echo "data: identical, $(rows "$DST" | wc -l | tr -d ' ') rows (with the migration record; sessions and verifications aside)" ||
  { cat "$WORK/rows.diff"; exit 1; }
[ "$(sql -d "$DST" -tAc 'select count(*) from sessions')" = 0 ] && echo "sessions: not restored, as designed"
if sql -d "$DST" -c "update audit_log set note = 'rewritten'" 2> /dev/null; then
  echo "audit_log accepted an UPDATE after the restore" && exit 1
fi
echo "audit_log: still append-only"

echo "── a second restore into ${DST} must be refused"
if DATABASE_URL="${BASE}/${DST}" npx tsx db/backup/cli.ts restore --in "$WORK/backup.wcbak" --key "$WORK/key.pem" > /dev/null 2> "$WORK/refusal.txt"; then
  echo "restored over a non-empty database" && exit 1
fi
grep -o 'The target database is not empty[^.]*' "$WORK/refusal.txt"
echo "── rehearsal passed"
