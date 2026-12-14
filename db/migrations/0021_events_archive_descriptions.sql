-- ============================================================================
-- 0021 - Archive refresh: historical descriptions for 24 curated past events.
--
-- DATA ONLY. No schema change.
--
-- Source: the retained organizer and co-host posts for each room, checked on
-- 12 December 2026; the wording is fact-checked in batch 032 and the same
-- values are in `src/data/events.ts`, which `tests/events-archive-descriptions.test.ts`
-- holds this migration against.
--
-- Each UPDATE names one slug and is guarded on the row still being curated and
-- still holding the exact description this migration expects to replace: NULL
-- for the 21 rooms whose About was the summary, the published sentence for the
-- 3 it revises. A re-run, and a row someone has edited since, are left alone.
-- A Baserow-adopted or feed-owned target stops the migration before it writes
-- anything, because those rows take their copy from another writer. Summaries,
-- times, venues, credits, photos, projects and registration links are not
-- touched.
--
-- The first statement stops the migration before any write when a target slug
-- is adopted or feed-owned; the last stops it when a target that exists still
-- has no description (a skipped or partially applied run). On a database
-- without these rows yet, both are no-ops.
-- Neon's migrator runs each statement on its own, with no transaction, and
-- records the migration only when all of them succeed.
-- ============================================================================

-- STOP before any change if a target row is not a curated row. A Baserow row
-- takes its description from Baserow, and a feed-owned row from the feed; this
-- migration must not overwrite either.
DO $$
DECLARE
  "blocked" text;
BEGIN
  SELECT string_agg("slug" || ' (' || "content_authority" || CASE WHEN "source_id" IS NOT NULL THEN ', feed-owned' ELSE '' END || ')', '; ' ORDER BY "slug")
    INTO "blocked"
  FROM "events"
  WHERE "slug" IN (
    'agent-and-learn-workshop',
    'claude-code-build-day-fable',
    'claude-code-for-builders',
    'claude-code-impact-lab',
    'claude-code-impact-lab-october',
    'claude-code-meetup-workshop-3-november',
    'claude-code-workshop',
    'claude-code-workshop-14-november',
    'claude-code-workshop-19-november',
    'claude-code-workshop-october',
    'claude-code-workshop-part-two',
    'claude-code-workshop-september',
    'claude-community-conversation',
    'claude-community-workshop',
    'claude-conversation-september',
    'claude-for-businesses',
    'claude-for-college-builders',
    'claude-for-working-professionals-26-november',
    'claude-impact-lab-september',
    'claude-meetup',
    'claude-meetup-18-november',
    'claude-meetup-delhi',
    'claude-meetup-indore',
    'getting-started-with-claude'
  )
    AND ("content_authority" <> 'curated' OR "source_id" IS NOT NULL);
  IF "blocked" IS NOT NULL THEN
    RAISE EXCEPTION '0021 stopped before any change: %. Those rows take their copy from another writer, so send them there instead.', "blocked";
  END IF;
END $$;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'The workshop explored how AI agents use tools and memory. In a live build-along, Laksh Sadhwani demonstrated AI Launch Scout, a Claude Managed Agent that checks primary sources for new AI launches and writes a short brief. The slides and example code are linked below.',
    "updated_at" = now()
WHERE "slug" = 'agent-and-learn-workshop'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'Participants built projects in a day at Bhopal’s September Claude Code Build Day with Fable 5.1. The Origin Guild’s recap describes builders debugging their projects minutes before the deadline.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-build-day-fable'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'Aniket Sahu’s recap lists Anthropic’s approach to AI, developer productivity use cases, agent-based workflows and live prompt-design demos, plus an interactive Q&A.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-for-builders'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'The August Impact Lab asked how AI could help solve problems in Bhopal. Teams used Claude and Claude Code to prototype ideas for waterlogging, mobility and public services. BhojNav, the winning prototype, detected flooded stretches from roadside camera footage and used those hazards to suggest detours.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-impact-lab'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'Claude Impact Lab was the build day of Bhopal’s two-day Claude Community programme. Its two tracks asked teams to build tools for looking up Madhya Pradesh building rules and using past water tests to flag risks before idol immersion in Bhopal.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-impact-lab-october'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'During Devcon week in Mumbai, the meetup brought people together to share what they were building with Claude. The organizer’s recap describes two project demos.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-meetup-workshop-3-november'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'Aniket Sahu and Vishal Kumar ran this workshop on building and debugging applications with Claude Code. Aviraj Khare demonstrated how to take a lightweight AI agent from a plan to a working prototype.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-workshop'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'Claude Community Bhopal planned Ship It as a hands-on build sprint. Host Aniket Sahu said he changed the format when builders wanted to talk about their projects, where they were getting stuck and how they used Claude Code.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-workshop-14-november'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'Claude Community Bhopal’s Claude Code for Student Builders was a hands-on workshop for college students. It covered setup, prompts and context, and using Claude Code to read and debug code. The workshop then walked through building a small project step by step.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-workshop-19-november'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'This hands-on workshop introduced Claude, Claude Code, the Anthropic API and the Model Context Protocol (MCP). The session included a live demonstration of building a small project with Claude Code.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-workshop-october'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'This follow-up workshop was planned around advanced Claude Code workflows, including working with larger codebases and live coding. The organizer’s recap highlights project demos that showed how people were using Claude and Claude Code in their development work.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-workshop-part-two'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'The announced agenda introduced Claude.ai, Claude Code, the Anthropic API and the Model Context Protocol (MCP). It also listed best practices for AI-assisted development, a guided build of a small project with Claude Code, and a Q&A.',
    "updated_at" = now()
WHERE "slug" = 'claude-code-workshop-september'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM 'A free hands-on workshop: a tour of Claude.ai, Claude Code, the Anthropic API and MCP, then a guided build of a small project with Claude Code.';

--> statement-breakpoint

UPDATE "events"
SET "description" = 'The group discussed how AI was changing work, learning and creative practice, and the opportunities and challenges facing people building with AI in 2026.',
    "updated_at" = now()
WHERE "slug" = 'claude-community-conversation'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'This workshop was the first day of Bhopal’s two-day Claude Community programme. The published agenda covered adding the partner platform’s inference API to applications built with Claude and Claude Code, an expert Q&A, and an orientation for the next day’s Impact Lab.',
    "updated_at" = now()
WHERE "slug" = 'claude-community-workshop'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'The September Claude Conversation explored how AI might affect careers, education, accessibility and everyday life. Those questions informed the challenges teams took on at the follow-on Impact Lab.',
    "updated_at" = now()
WHERE "slug" = 'claude-conversation-september'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM 'A small, focused evening for founders and builders around one question. The room picks a real problem worth solving — and the Impact Lab builds the answer.';

--> statement-breakpoint

UPDATE "events"
SET "description" = 'The meetup focused on how businesses were using Claude in everyday work, from automating repetitive tasks and researching information to supporting decisions and improving customer experience.',
    "updated_at" = now()
WHERE "slug" = 'claude-for-businesses'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'A hands-on workshop for college builders covered Claude and Claude Code, from exploring AI workflows to trying out ideas. Aviraj Khare demonstrated how an AI agent can automate tasks in a browser.',
    "updated_at" = now()
WHERE "slug" = 'claude-for-college-builders'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'At this Claude Community Bhopal meetup, working professionals shared how they use Claude in their day-to-day work. The discussion covered what context to include in a prompt, how to refine a first response and where Claude fell short.',
    "updated_at" = now()
WHERE "slug" = 'claude-for-working-professionals-26-november'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'Teams built Claude prototypes around problems discussed at the September Claude Conversation. The winning project, Digi संरक्षक AI, was designed to help people spot warning signs in suspicious messages, screenshots, apps or calls and decide what to do next.',
    "updated_at" = now()
WHERE "slug" = 'claude-impact-lab-september'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM 'Teams take the problem that came out of the Claude Conversation, prototype a solution with Claude, test it, and demo by evening.';

--> statement-breakpoint

UPDATE "events"
SET "description" = 'This meetup marked the launch of the Claude Community in Bhopal.',
    "updated_at" = now()
WHERE "slug" = 'claude-meetup'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'Claude Community Bhopal and Agrati Tech Labs co-hosted Claude at Work, a meetup about using Claude for everyday work. The open discussion covered research, planning and writing, with examples of prompts and workflows and what hadn’t worked.',
    "updated_at" = now()
WHERE "slug" = 'claude-meetup-18-november'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'The meetup at Paytm in Noida had a published agenda of practical ways to use Claude, including live Claude and Claude Code demonstrations and prompt engineering examples.',
    "updated_at" = now()
WHERE "slug" = 'claude-meetup-delhi'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'The meetup at Walkover launched the Claude Community in Indore. Aniket Sahu’s recap describes conversations about how people were experimenting with AI and using it in their work.',
    "updated_at" = now()
WHERE "slug" = 'claude-meetup-indore'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

UPDATE "events"
SET "description" = 'This introductory workshop covered Claude.ai, Claude Code, the Anthropic API and the Model Context Protocol (MCP). Live demonstrations showed how to build with Claude Code, and Aayushi Jain shared how she uses it to build products.',
    "updated_at" = now()
WHERE "slug" = 'getting-started-with-claude'
  AND "content_authority" = 'curated'
  AND "description" IS NOT DISTINCT FROM NULL;

--> statement-breakpoint

-- Stop when a target that exists still has no description: the guards skipped it
-- (an edited row does not count - it has copy of its own).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'agent-and-learn-workshop' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: agent-and-learn-workshop still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-build-day-fable' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-build-day-fable still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-for-builders' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-for-builders still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-impact-lab' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-impact-lab still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-impact-lab-october' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-impact-lab-october still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-meetup-workshop-3-november' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-meetup-workshop-3-november still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-workshop' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-workshop still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-workshop-14-november' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-workshop-14-november still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-workshop-19-november' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-workshop-19-november still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-workshop-october' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-workshop-october still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-workshop-part-two' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-workshop-part-two still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-code-workshop-september' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-code-workshop-september still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-community-conversation' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-community-conversation still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-community-workshop' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-community-workshop still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-conversation-september' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-conversation-september still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-for-businesses' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-for-businesses still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-for-college-builders' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-for-college-builders still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-for-working-professionals-26-november' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-for-working-professionals-26-november still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-impact-lab-september' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-impact-lab-september still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-meetup' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-meetup still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-meetup-18-november' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-meetup-18-november still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-meetup-delhi' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-meetup-delhi still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'claude-meetup-indore' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: claude-meetup-indore still has no description after the migration.';
  END IF;
  IF EXISTS (SELECT 1 FROM "events" WHERE "slug" = 'getting-started-with-claude' AND "description" IS NULL) THEN
    RAISE EXCEPTION '0021 stopped: getting-started-with-claude still has no description after the migration.';
  END IF;
END $$;
