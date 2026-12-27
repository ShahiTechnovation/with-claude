-- ============================================================================
-- 0023 - Event photos managed in the admin: where a photo's file is, and who
--        confirmed consent for it.
--
-- ADDITIVE ONLY. Four nullable columns on "media", with the type, the check,
-- the foreign key and the unique index they need. No row is written, and
-- nothing the live code reads changes.
--
--   storage               which store holds the file: `repo` (this repository,
--                         under src/assets), `blob` (Vercel Blob) or `r2`
--                         (Cloudflare R2).
--   storage_key           the file's key in a private store, such as
--                         events/<event id>/<media id>.jpg. A key is written
--                         once and never reused, so a file never changes under
--                         its key. No web address is stored.
--   consent_confirmed_by  the staff account that ticked the consent box when
--                         the photo was published.
--   consent_confirmed_at  when it did.
--
-- NULL means what the row meant before this migration: the file is the one
-- `path` or `blob_url` names, and consent was recorded before anybody was
-- asked to tick a box. Existing rows stay NULL.
--
-- The columns are NOT in `db/schema.ts` until this has been applied in
-- production: Drizzle names every column it knows in a whole-row select and in
-- every insert, so the site build and member uploads would fail without them.
-- Until then `src/server/photos/columns.ts` is the one place that names them.
--
-- Safe to run twice. Neon's migrator runs each statement on its own.
-- ============================================================================

DO $$ BEGIN
  CREATE TYPE "public"."media_storage" AS ENUM('repo', 'blob', 'r2');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "storage" "media_storage";
--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "storage_key" text;
--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "consent_confirmed_by" uuid
  CONSTRAINT "media_consent_confirmed_by_users_id_fk"
  REFERENCES "public"."users"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "consent_confirmed_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "media_storage_key_unique" ON "media" ("storage_key");
--> statement-breakpoint
-- A key nobody can place is a file nobody can find, or delete.
DO $$ BEGIN
  ALTER TABLE "media" ADD CONSTRAINT "media_storage_key_has_store"
    CHECK ("storage_key" IS NULL OR ("storage" IS NOT NULL AND "storage" <> 'repo'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
