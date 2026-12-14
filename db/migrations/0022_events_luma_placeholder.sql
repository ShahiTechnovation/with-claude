-- ============================================================================
-- 0022 - Luma feed placeholder: cleared from the feed's own event rows.
--
-- DATA ONLY. No schema change.
--
-- The Luma ICS feed puts the same block in every event's DESCRIPTION:
-- "Get up-to-date information at: <url>", an "Address:" paragraph and a
-- "Hosted by <names>" line. The sync stored that block as the description and
-- its first line as the summary, so event pages printed it as About and as
-- their meta, og and JSON-LD descriptions. The sync now drops the block
-- (`lumaTextFromDescription()` in src/server/events/luma.ts), and its next run
-- rewrites every event still in the feed. Luma drops an event from the feed
-- once it is over, so the sync never rewrites a past event: this clears them.
--
-- Targets are the feed's own rows (`source_id` set), whatever their status,
-- and never a curated row or one the organisers adopted into Baserow. Only an
-- exact placeholder changes: a description that is the block and nothing
-- else becomes NULL, and then a summary that is the block's first line
-- becomes the title. Those are the values `promote()` now writes for an event
-- with no description of its own. Nothing else is touched. A description
-- holding the organiser's own text besides the block is left to the sync; the
-- feed has carried none (0 of 296 events on 14 December 2026, 0 of 317 in
-- luma-sample.ics).
--
-- Rows are found by their text, not by slug: which feed rows production holds
-- is not known without reading it, and the text is what is being removed.
-- `tests/events-luma-placeholder.test.ts` holds both patterns against every
-- description in luma-sample.ics, the shapes in the 14 December feed and
-- `lumaTextFromDescription()`.
--
-- The first statement stops before any write when the patterns do not read
-- the block as written; the last stops when a target still holds the
-- placeholder. Each UPDATE is guarded on the old value, so a re-run changes
-- nothing. Neon's migrator runs each statement on its own, with no
-- transaction, and records the migration only when all of them succeed.
-- ============================================================================

-- STOP before any change if the two patterns below do not read the block.
DO $$
BEGIN
  IF NOT (
    E'Get up-to-date information at: https://luma.com/claude-4582\n\nAddress:\nCheck event page for more details.\n\nHosted by Aniket Sahu'
      ~ '^\s*Get up-to-date information at:\s*https?://\S+[ \t]*(\n[ \t]*\n[ \t]*Address:[ \t]*(\n[^\n]*\S[^\n]*)+)?(\n[ \t]*\n[ \t]*Hosted by [^\n]+)?\s*$'
    AND E'Get up-to-date information at: https://luma.com/claude-xrjz'
      ~ '^\s*Get up-to-date information at:\s*https?://\S+[ \t]*(\n[ \t]*\n[ \t]*Address:[ \t]*(\n[^\n]*\S[^\n]*)+)?(\n[ \t]*\n[ \t]*Hosted by [^\n]+)?\s*$'
    AND E'Get up-to-date information at: https://luma.com/abc\n\nAddress:\nMP Nagar\nBhopal, Madhya Pradesh\nIndia\n\nHosted by A, B & C'
      ~ '^\s*Get up-to-date information at:\s*https?://\S+[ \t]*(\n[ \t]*\n[ \t]*Address:[ \t]*(\n[^\n]*\S[^\n]*)+)?(\n[ \t]*\n[ \t]*Hosted by [^\n]+)?\s*$'
    AND NOT (
      E'Get up-to-date information at: https://luma.com/abc\n\nBring a laptop.\n\nHosted by Aniket Sahu'
        ~ '^\s*Get up-to-date information at:\s*https?://\S+[ \t]*(\n[ \t]*\n[ \t]*Address:[ \t]*(\n[^\n]*\S[^\n]*)+)?(\n[ \t]*\n[ \t]*Hosted by [^\n]+)?\s*$'
    )
    AND 'Get up-to-date information at: https://luma.com/claude-4582' ~ '^\s*Get up-to-date information at:\s*https?://\S+\s*$'
    AND NOT ('Bhopal | Claude Code Workshop' ~ '^\s*Get up-to-date information at:\s*https?://\S+\s*$')
  ) THEN
    RAISE EXCEPTION '0022 stopped before any change: its patterns do not match the Luma feed placeholder as written.';
  END IF;
END $$;

--> statement-breakpoint

UPDATE "events"
SET "description" = NULL,
    "updated_at" = now()
WHERE "source_id" IS NOT NULL
  AND "content_authority" <> 'baserow'
  AND "description" ~ '^\s*Get up-to-date information at:\s*https?://\S+[ \t]*(\n[ \t]*\n[ \t]*Address:[ \t]*(\n[^\n]*\S[^\n]*)+)?(\n[ \t]*\n[ \t]*Hosted by [^\n]+)?\s*$';

--> statement-breakpoint

UPDATE "events"
SET "summary" = "title",
    "updated_at" = now()
WHERE "source_id" IS NOT NULL
  AND "content_authority" <> 'baserow'
  AND "description" IS NULL
  AND "summary" ~ '^\s*Get up-to-date information at:\s*https?://\S+\s*$';

--> statement-breakpoint

-- STOP when a feed row this migration owns still holds the placeholder.
DO $$
DECLARE
  "remaining" text;
BEGIN
  SELECT string_agg("slug", ', ' ORDER BY "slug")
    INTO "remaining"
  FROM "events"
  WHERE "source_id" IS NOT NULL
    AND "content_authority" <> 'baserow'
    AND (
      "description" ~ '^\s*Get up-to-date information at:\s*https?://\S+[ \t]*(\n[ \t]*\n[ \t]*Address:[ \t]*(\n[^\n]*\S[^\n]*)+)?(\n[ \t]*\n[ \t]*Hosted by [^\n]+)?\s*$'
      OR ("description" IS NULL AND "summary" ~ '^\s*Get up-to-date information at:\s*https?://\S+\s*$')
    );
  IF "remaining" IS NOT NULL THEN
    RAISE EXCEPTION '0022 stopped: % still hold the Luma feed placeholder. Every write here is guarded, so run the migrations again.', "remaining";
  END IF;
END $$;
