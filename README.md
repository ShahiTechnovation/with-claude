# WITH CLAUDE

The community directory and event record for people building with Claude in India.

- Site: <https://www.withclaude.in>
- Project directory: <https://www.withclaude.in/projects/> (`projects.withclaude.in` redirects
  there)
- Admin, staff only: <https://admin.withclaude.in>

WITH CLAUDE is an independent, volunteer-run community project. It isn't an Anthropic property,
programme or endorsement. See [Relationship to Anthropic](#relationship-to-anthropic).

## Contents

- [Overview](#overview)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Testing](#testing)
- [Continuous integration](#continuous-integration)
- [Deployment](#deployment)
- [Architecture](#architecture)
- [Governance and data integrity](#governance-and-data-integrity)
- [Data operations](#data-operations)
- [Design, accessibility and search](#design-accessibility-and-search)
- [Contributing](#contributing)
- [Security](#security)
- [Relationship to Anthropic](#relationship-to-anthropic)
- [Credits](#credits)

## Overview

The site answers practical questions about the Claude community in India: what's happening and
where, who is building, what they made, and how to take part.

- **Events** sync nightly from the community's Luma calendar. Each one gets a page with its venue,
  hosts, photographs and the projects built there.
- **Cities** are plotted on an atlas by their real coordinates. A city's community state is derived
  from verified records and can't be set by hand.
- **Builders and Ambassadors** have public profiles. Members can claim and edit their own.
- **The project directory** (`/projects/`) lists projects with filters, member submissions, claims
  and moderation.
- **Practice archives** hold stories, use cases and guides, each held to a published standard.
- **Search** at `/discover` covers the whole record.
- **Member accounts** live under `/me/`, with sign-in through Privy.
- **The admin app** is where staff review submissions, moderate content, manage attribution and
  run integrations.

Three rules apply across the codebase:

1. **Nothing is invented.** Events, dates, venues, photographs and credits come from the real
   community record. An empty archive shows a designed empty state, never filler.
2. **Derived state has one owner.** Event lifecycle lives in `src/lib/status.ts` and city state in
   `src/lib/city.ts`. Pages read the selectors in `src/data/index.ts` and never decide these
   things themselves.
3. **Public pages work without JavaScript.** Motion, the atlas readout, filters and forms are
   enhancements. With scripts blocked, every public page still renders and navigates.

## Tech stack

| Area               | Choice                                                                   |
| ------------------ | ------------------------------------------------------------------------ |
| Framework          | Astro 7 and TypeScript. `output: 'static'`: public pages are prebuilt    |
| Interactive UI     | React 19 islands, plus small vanilla TypeScript islands                  |
| Database           | Neon PostgreSQL with Drizzle ORM; migrations through `drizzle-kit`       |
| Member sign-in     | Privy                                                                    |
| Staff sign-in      | Better Auth magic links, in the admin app only                           |
| Media              | Blob for member uploads, R2 for event photographs, sharp for resizing    |
| Email              | Resend                                                                   |
| Validation         | Zod                                                                      |
| Hosting            | Vercel, functions in `sin1`, Vercel Cron and Vercel Analytics            |
| Event source       | The Luma public iCal feed                                                |
| Content operations | Baserow, optional and off by default                                     |
| Tests              | Vitest. Database tests run on PGlite, PostgreSQL compiled to WebAssembly |
| Tooling            | Prettier, and Playwright for screenshots and smoke checks                |

## Repository layout

```
src/                 the public site
  pages/             routes; HTTP endpoints under pages/api/
  components/        UI components (Astro, plus a few React islands)
  data/              the typed record, its selectors, and the database reader (source-db.ts)
  lib/               pure logic: event lifecycle, city state, search, SEO, dates, map projection
  server/            server-only code: auth, members, projects, media, events, integrations
  scripts/           browser islands
  styles/            design tokens, fonts and global CSS
  middleware.ts      request middleware, including the projects.withclaude.in redirect
admin/               the staff app: a separate Astro app and Vercel project
db/                  shared by both apps: schema, migrations, importer, snapshot, DB clients
scripts/             operational CLIs (backfill, import, baserow, media) and dev tools (dev/)
tests/               Vitest suites
docs/                architecture notes, runbooks, Baserow setup, organiser guide
config/              Baserow config template and icon map
public/              static files served as-is
```

## Getting started

### Prerequisites

- Node.js 24. Vercel runs 24.x on both projects, and CI runs Node 24.
- npm. The repo is an npm workspace, with `admin/` as its second package.
- Optional: a local PostgreSQL, if you're working on the database or the admin.

### Run the public site

```bash
npm install
npm run dev          # http://localhost:4321
```

Every public page is built ahead of time. With the default `DATA_SOURCE=ts` they render from the
TypeScript record in `src/data/` with no configuration; that record has no project directory, so
`/projects/` is empty and there are no project or builder pages. With `DATA_SOURCE=db`,
`npm run dev` first takes a snapshot of the database (`predev`, the same step as `prebuild`) and
the pages render from it: a change in the database shows after a restart. The member area
(`/me/`) and the API read the database on every request, so they need `DATABASE_URL`.

### Set up a local database

Copy `.env.example` to `.env`, then point `DATABASE_URL` at a local PostgreSQL. The driver is
picked from the hostname: Neon's serverless driver for `*.neon.tech`, node-postgres for anything
else.

```bash
createdb withclaude_dev
# DATABASE_URL="postgresql://postgres@127.0.0.1:5432/withclaude_dev"
npm run db:migrate   # apply the committed migrations
npm run db:import    # seed from src/data; idempotent
```

`db:import` is for local and staging databases. It rewrites events, projects and builders from the
TypeScript record, so running it against production would undo edits made through the admin,
Baserow or member accounts. An event's photographs are the exception: it adds them to an event that
has none, and otherwise leaves them alone.

**The Neon `staging` branch.** Preview deployments, `vercel dev` and `vercel env pull` use `staging`,
a branch of production, not production itself. It is reset from production after each production
database change and otherwise weekly, so anything written there, `db:import` included, is undone by
the next reset. It shares production's password, so treat the URL `vercel env pull` writes as a
production credential. `docs/runbook-database-changes.md` has the details.

### Run the admin app

```bash
cp admin/.env.example admin/.env
npm run db:create-user -- --email you@example.com --name "Your Name" --role admin
npm run dev:admin    # http://localhost:4322
```

`BETTER_AUTH_URL` has to match how you reach the admin (`http://localhost:4322` locally). Magic
links are built from it, and every state-changing request is checked against it. Without
`RESEND_API_KEY` in development, the sign-in link is printed to the terminal instead of emailed.

|             | Local                   | Production                    |
| ----------- | ----------------------- | ----------------------------- |
| Public site | `http://localhost:4321` | `https://www.withclaude.in`   |
| Admin       | `http://localhost:4322` | `https://admin.withclaude.in` |

## Configuration

All variables are documented in `.env.example` and `admin/.env.example`. The main groups for the
public site:

| Variable                                               | Purpose                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------- |
| `DATABASE_URL`                                         | Neon or local PostgreSQL. Needed by the member area, API and CLIs   |
| `DATABASE_URL_READONLY`                                | A SELECT-only role for the build snapshot (`db/readonly-role.sql`)  |
| `DATA_SOURCE`                                          | `ts` (default, the rollback path) or `db` (what production runs)    |
| `SUBMISSION_IP_SALT`                                   | Salt for hashing submitter IPs. Rotating it resets rate limits      |
| `RESEND_API_KEY`, `RESEND_FROM`, `RESEND_REPLY_TO`     | The submission acknowledgement email                                |
| `PUBLIC_PRIVY_APP_ID`, `PRIVY_APP_ID`                  | Member sign-in                                                      |
| `PRIVY_APP_SECRET`                                     | Optional. No code reads it today                                    |
| `PRIVY_VERIFICATION_KEY`, `PUBLIC_PRIVY_LOGIN_METHODS` | Optional Privy settings                                             |
| `BLOB_READ_WRITE_TOKEN`                                | Vercel Blob, for member uploads. Set by hand, not by the store link |
| `R2_ENDPOINT`, `R2_MEDIA_*`                            | Cloudflare R2, for event photographs. The admin needs them too      |
| `LUMA_CALENDAR_ID`, `LUMA_ICS_URL`                     | Optional overrides for the event feed                               |
| `LUMA_API_KEY`                                         | Leave unset: it would run beside the feed and promote events twice  |
| `LUMA_WEBHOOK_SECRET`                                  | Only for a calendar this account administers                        |
| `CRON_SECRET`, `VERCEL_DEPLOY_HOOK_URL`                | Scheduled jobs, and rebuilds when content changes                   |
| `NIGHTLY_ALERT_EMAIL`                                  | The one address emailed when a nightly job fails                    |
| `BASEROW_*`                                            | Content operations. See `docs/baserow/setup.md`                     |

Never prefix a secret with `PUBLIC_`. Astro inlines `PUBLIC_*` variables into the browser bundle.
The only `PUBLIC_` variables are non-secret settings: the two `PUBLIC_PRIVY_*` values here, and the
admin's optional `PUBLIC_SITE_URL`. `db/env.ts` refuses to start if a known secret is exposed with
that prefix, and `tests/security.test.ts` searches the built bundle for connection strings.

## Scripts

| Command                           | What it does                                                      |
| --------------------------------- | ----------------------------------------------------------------- |
| `npm run dev`                     | Public site dev server on port 4321                               |
| `npm run build`                   | Type-check with `astro check`, then build                         |
| `npm run preview`                 | Serve the built site                                              |
| `npm test`                        | Run the Vitest suite                                              |
| `npm run format` / `format:check` | Prettier                                                          |
| `npm run dev:admin`               | Admin dev server on port 4322                                     |
| `npm run build:admin`             | Build the admin                                                   |
| `npm run db:generate`             | Generate SQL in `db/migrations/` after a change to `db/schema.ts` |
| `npm run db:migrate`              | Apply migrations to `DATABASE_URL`                                |
| `npm run db:status`               | List applied, pending and unknown migrations. Read-only           |
| `npm run db:import`               | Copy `src/data` into the database. Local and staging only         |
| `npm run db:create-user`          | Create, update or deactivate an admin or editor account           |
| `npm run db:studio`               | Browse the database with Drizzle Studio                           |
| `npm run backfill:photos`         | Add committed event photographs to a database                     |
| `npm run import`                  | The event-archive importer: inspect, plan, apply, rollback        |
| `npm run baserow:check-schema`    | Check a Baserow workspace against the spec. Read-only             |
| `npm run baserow:discover`        | Build `BASEROW_CONFIG` from a workspace's live fields             |

npm runs `prebuild` (`db/snapshot.ts`) before every build, and `predev` before `npm run dev`. With
`DATA_SOURCE=db` it reads the database once and writes `.astro/dataset.json`: the record set and
the project and builder pages' data. With `ts` it does nothing. `astro build` itself opens no
database connection.

## Testing

```bash
npm test                                      # the whole suite
npx vitest run tests/<file>.test.ts           # one file
```

Database tests run against PGlite in-process, so they need no server, credentials or Docker.

- **Build-dependent suites.** `tests/security.test.ts` and `tests/admin-isolation.test.ts` inspect
  the build output. Run `npm run build` first or they fail.
- **The Neon suite.** `tests/equivalence-neon.test.ts` needs a live Neon credential. It's excluded
  unless you name it: `npx vitest run tests/equivalence-neon.test.ts`.
- **Memory.** Each database suite starts its own PGlite. CI limits Vitest to two workers. If you
  run several test processes on one machine, add `--no-file-parallelism`.
- **Windows.** The Vercel adapter's last build step creates symlinks and fails with `EPERM`
  without symlink rights. The build output is already written by then, so the tests still run.

## Continuous integration

`CI` (`.github/workflows/ci.yml`) runs on every pull request and every push to `main`:

1. `npm ci`
2. `npm run build`, which type-checks the public app first. It builds from the TypeScript record, so
   it needs no database and no secrets.
3. `npm run build:admin`, which type-checks and builds the separate admin app.
4. `npx vitest run --maxWorkers=2`

Making `main` require the `CI / check` status is planned. `main` has no branch protection yet, so a
failing check does not block a merge.

`Preview smoke` (`.github/workflows/preview-smoke.yml`) runs when Vercel reports a deployment of the
`with-claude` project through `repository_dispatch` (`vercel.deployment.success` and
`vercel.deployment.ready`). Chromium opens `/`, `/events/`, `/cities/`, `/projects/` and `/about/`
at three widths and fails on any of these:

- a non-200 status
- a page that ends on another origin, such as Vercel's login
- horizontal overflow
- a missing or repeated `<main>` or `<h1>`
- an uncaught script error

Console noise alone doesn't fail it. The result is posted to the deployment's commit as
`Vercel - with-claude: smoke`, and the screenshots are attached as the `preview-screenshots`
artifact. GitHub reads `repository_dispatch` workflows from `main` only, so a pull request can't
change what this check runs.

One-time setup for maintainers:

1. **Vercel, both projects:** under Settings → Git, keep `repository_dispatch` events on for
   `with-claude`, and turn `deployment_status` events off for both projects. GitHub runs a
   `deployment_status` workflow from the deployed commit, so a fork's preview could otherwise run
   its own workflow with this repository's secrets.
2. **Deployment protection:** both projects use Standard Protection, which keeps every deployment
   behind Vercel Authentication except the production domains, generated production
   `*.vercel.app` addresses included. Create a Protection Bypass for Automation secret in Vercel
   and store it in GitHub Actions as `VERCEL_AUTOMATION_BYPASS_SECRET`. The check sends it to the
   preview's own origin only, never along a redirect.
3. **First run:** open the run's `payload` job and confirm it prints `environment: preview` and
   `project.name: with-claude`. The smoke job filters on those values and skips silently if they
   differ.
4. **Production gate:** under Vercel Settings → Build and Deployment → Deployment Checks, both
   projects import `check`, so a production build goes live only after `check` passes on its
   commit. `smoke` is not imported: it reports on a deployment but does not hold it. A
   `vercel --prod` deploy from a laptop skips the gate on both projects, so production deploys go
   through `main` only.

The same script runs locally against any URL:

```bash
BASE=http://localhost:4321 PAGES=/,/events/,/projects/ STRICT=1 node scripts/dev/visual-review.mjs
```

`scripts/dev/share-cards-audit.mjs` checks the event share cards of a running site. It's run by
hand, against a local server or a preview. The live site's firewall challenges scripts, so checks
after a deploy are done in a browser.

```bash
BASE=http://localhost:4321 node scripts/dev/share-cards-audit.mjs
```

## Deployment

The repository deploys to two Vercel projects:

| Project             | Root      | Serves                                                        |
| ------------------- | --------- | ------------------------------------------------------------- |
| `with-claude`       | repo root | `www.withclaude.in`; `projects.withclaude.in` redirects to it |
| `with-claude-admin` | `admin`   | `admin.withclaude.in`                                         |

The admin project needs **Include files outside the root directory** turned on, because it imports
`../db`. Its build command is `npm run build`, run inside `admin`.

A push that changes nothing the admin uses does not build it. `ignoreCommand` in `admin/vercel.json`
runs `admin/skip-build.mjs`, which lists the paths that never reach the admin; a change anywhere else
builds. A skipped build still counts toward Vercel's 100 deployments a day.

To build it anyway, redeploy the newest commit with "Use project's Ignore Build Step" unticked. One
case needs that: a merge changed the admin but failed `check` on `main`, and the fix touched only
skipped paths.

The public site is static first. Pages are files on the CDN unless a route sets
`export const prerender = false`. Every page a visitor or a crawler reads is a file; the on-demand
routes are the API, the member area and the moderator's view inside it. The list is enumerated in
`tests/admin-isolation.test.ts`, which fails when a new one isn't recorded there.

A change in the database reaches the site through a rebuild. `src/server/rebuild.ts` asks for one
when content changes and limits how often: `docs/caching.md` has the rules and what a takedown
takes.

### Scheduled jobs

Defined in `vercel.json`. Times are UTC, with IST in brackets.

| Path                          | Schedule      | Job                                                   |
| ----------------------------- | ------------- | ----------------------------------------------------- |
| `/api/cron/baserow-reconcile` | 21:15 (02:45) | Reconcile Baserow content into Neon, when enabled     |
| `/api/cron/events-sync`       | 21:45 (03:15) | Sync events from the Luma feed                        |
| `/api/cron/rebuild`           | 22:30 (04:00) | Trigger a production build through a deploy hook      |
| `/api/cron/db-backup`         | 22:45 (04:15) | Encrypted database backup (`docs/runbook-backups.md`) |
| `/api/cron/nightly-check`     | 01:00 (06:30) | Email someone if the night's jobs went wrong          |

The nightly rebuild exists because event lifecycle is computed from the clock, so prerendered pages
go stale without a commit; it is also the build that carries any change the rebuild limiter held
back during the day. Create a deploy hook under Project Settings → Git → Deploy Hooks and set
`VERCEL_DEPLOY_HOOK_URL` on both Vercel projects (the admin asks for rebuilds too). Vercel sets
`CRON_SECRET`, and the routes refuse to run without it. Hobby crons run once a day and only promise
the hour. In practice each fires a fixed delay after its schedule, the same every night: the events
sync at about 21:47 UTC and the nightly rebuild at about 23:13 UTC. A sync that changes a public
record still asks for its own rebuild instead of relying on the order.

**When a night goes wrong**, `NIGHTLY_ALERT_EMAIL` gets one email in the morning that says which of
the backup, the event sync and the rebuild failed or did not run, and what to do. A good night sends
nothing. Two clocks run the check, so it still works on the day Vercel's crons stop: the Vercel cron
above, and the GitHub workflow `nightly-check.yml` about two hours later. If the site cannot be
reached, or cannot send its email, the workflow fails and GitHub emails whoever set its schedule.

To see that an email arrives: GitHub → Actions → Nightly check → Run workflow, with "Only send a test
email" ticked.

### Database changes

Migrations are committed SQL in `db/migrations/`, and they're the only way the production schema
changes. A maintainer applies them with `npm run db:migrate`. `npm run db:status` shows which
migrations a database has applied, which are pending and which it has that the checkout doesn't. It
only reads, and prints the host but never the connection string.

Every production database change, schema or data, follows
[`docs/runbook-database-changes.md`](docs/runbook-database-changes.md): claim a migration number,
guard the SQL, rehearse, check with `db:status`, apply, check again, then ship the code that
depends on it.

**Apply a migration before deploying code that reads its columns.** A whole-row Drizzle select
names every column in `db/schema.ts`, so new code fails on a database that doesn't have the column
yet. Additive migrations are safe to run first, because the code already deployed never names the
new column.

### Admin environment

Every secret here is server-side. `PUBLIC_SITE_URL` is the only `PUBLIC_` setting, and it isn't a
secret:

| Variable                 | Notes                                                                        |
| ------------------------ | ---------------------------------------------------------------------------- |
| `DATABASE_URL`           | The same database as the public site. One schema, one database               |
| `BETTER_AUTH_SECRET`     | 32 random bytes. Rotating it signs everybody out                             |
| `BETTER_AUTH_URL`        | `https://admin.withclaude.in`, no trailing slash. Must match exactly         |
| `RESEND_API_KEY`         | Required in production, where sign-in fails without it                       |
| `RESEND_FROM`            | An address on a domain verified in Resend                                    |
| `RESEND_REPLY_TO`        | Optional                                                                     |
| `PUBLIC_SITE_URL`        | Optional. The public site's origin; defaults to the production URL           |
| `VERCEL_DEPLOY_HOOK_URL` | The public site's deploy hook. Publishing and takedowns ask for rebuilds     |
| `BASEROW_SYNC_ENABLED`   | Same as the public site. The Content sync page and its actions read it       |
| `BASEROW_API_URL`        | Same as the public site                                                      |
| `BASEROW_READ_TOKEN`     | Same as the public site. Set it here before the sync is turned on            |
| `BASEROW_WEBHOOK_SECRET` | Same as the public site. Without it, an enabled sync counts as misconfigured |
| `BASEROW_CONFIG`         | Same as the public site                                                      |

`BASEROW_IMPORT_TOKEN` belongs to the importer on a maintainer's machine. Never set it on either
Vercel project.

Create the first account from a machine with the production `DATABASE_URL`:

```bash
npm run db:create-user -- --email you@example.com --name "Your Name" --role admin
```

There's no sign-up and no web form for creating accounts. That's deliberate: admin access is the
project's main security boundary.

If the domain changes, update `site` in `astro.config.mjs`. Canonical URLs, Open Graph tags and the
sitemap read from it. After a brand change, regenerate the share card with `node scripts/og.mjs`.

## Architecture

`docs/architecture.md` has the detailed notes. In short:

**Data.** `DATA_SOURCE` selects where the public record comes from: `ts` reads the authored
TypeScript in `src/data/`, and `db` reads Neon, which is what production runs. Both produce the
same `RecordSet` (`src/data/source.ts`), and every selector sits above that seam, so the two
sources are checked by comparing one value (`tests/equivalence.test.ts`). With `db`, every public
page reads a snapshot that `db/snapshot.ts` takes once before the build: the record set, and a
`directory` section for the project and builder pages. `records()` in `src/data/dataset.ts`
currently limits event listings to events credited to the Bhopal Ambassador
(`src/data/host-filter.ts`).

**Identity.** Members sign in with Privy. `src/server/auth/privy.ts` is the only code that turns a
token into an identity, and it returns the Privy DID and nothing else. Staff use Better Auth in
the separate admin app, where role and active status are re-read from the database on every
request.

**Content authority.** Every field has exactly one writer: the Luma feed, Baserow, members, or
editors in the admin. `docs/content-authority.md` has the full table, and the projection code
enforces it.

**Media.** Member uploads go to Vercel Blob. `media.consent` records that the person shown allowed
publication here, and `media.consent_basis` records how: `self_upload` or `registration_terms`. An
event photograph is public only with both. A taken-down image (`status = 'deleted'` or a set
`deleted_at`) is excluded from every public read. Event photographs added in the admin are kept in a
private Cloudflare R2 bucket, and each build downloads the published ones (`docs/architecture.md`,
section 5).

**Isolation.** The admin is a separate application with its own build. It shares `db/` with the
public site and nothing else: no cookie, no bundle. `tests/admin-isolation.test.ts` checks the
built public bundle for auth code, sessions, credentials and admin routes.

## Governance and data integrity

The data model keeps three kinds of participation apart:

| Kind                      | Who                          | How it's granted              | How it appears                         |
| ------------------------- | ---------------------------- | ----------------------------- | -------------------------------------- |
| Ambassador-led activity   | Claude Community Ambassadors | Appointed by Anthropic        | The only filled chip on the site       |
| Builders and contributors | Anyone building with Claude  | Self-submitted, then reviewed | An outline chip in the builder index   |
| City interest             | People who live there        | Registered by anyone          | A signal on the atlas, never a chapter |

These rules are enforced in code and in the schema, not by convention:

- **Ambassador status comes from a verified record.** An event is Ambassador-led because its host
  resolves to a published ambassador, and every ambassador row needs a non-empty `verified_via`.
  There's no flag to set, and `builders.roles` can't contain `ambassador`.
- **Cities have no status column.** `cityState()` derives one of four states (`ambassador-led`,
  `event-activity`, `community-interest`, `discovery`) from verified records.
- **Nothing self-publishes.** Submissions arrive as inbox items with status `pending`. Public reads
  return only published rows that moderation hasn't held or removed.
- **Review is recorded.** Every submission status change goes through `transitionSubmission()` in
  `admin/src/server/transitions.ts`, which writes the change and its audit entry in one
  transaction. `audit_log` is append-only: database triggers reject UPDATE, DELETE and TRUNCATE.
- **Moderation is reversible.** Restrict, restore, archive and delete map to one table in
  `admin/src/server/moderation.ts`. A restore clears the deletion tombstone as well as the state.

There's deliberately no "start a chapter" flow. Hosting Claude Community events means becoming a
Claude Community Ambassador, which is Anthropic's programme.

`tests/data.test.ts` enforces the honesty rules on the record. A city can't be Ambassador-led
without a real Ambassador record. Every Ambassador must say how the status was verified, every
record must carry a moderation status, and community-written pieces need an author with a
credential.

## Data operations

Production reads Neon, so most content arrives through the running system:

- events through the Luma sync
- projects and profiles from members
- curated changes through the admin or Baserow

The TypeScript record in `src/data/` is the seed and the rollback path. A change there reaches
production only through a reviewed import or backfill, and only maintainers run those against
production.

### Backfilling event photographs

New photographs are added in the admin, with no commit. This is for the ones in the repository.

Committing a photograph to `src/assets/events/` and listing it on its event in `src/data/events.ts`
puts it in the repository, not in the database. `backfill:photos` adds those photographs without
running the full importer:

```bash
npm run backfill:photos -- rehearse     # dry run against PGlite seeded to the 81fe1e7 baseline
npm run backfill:photos -- plan         # dry run against DATABASE_URL; writes nothing
npm run backfill:photos -- apply --yes  # write, after printing the delta; saves a receipt in imports/
npm run backfill:photos -- rollback --receipt imports/<file>.json --yes
```

- It's insert-only by default. `--with-dimensions` also updates width and height on existing rows.
- A non-local `DATABASE_URL` needs `--allow-remote-db`.
- `apply` refuses when the dry run flags a position clash or a path the asset registry wouldn't
  resolve.
- New rows record `consent = true` with `consent_basis = 'registration_terms'`.
- It adds nothing to an event whose photographs were changed in the admin, and lists what it
  skipped.
- Undo with `rollback --receipt`. It reports what it kept and why, and it never deletes a media row
  that something else has adopted since, such as a cover, logo or avatar.

Read the `plan` output before passing `--yes`.

### Importing an event archive

`npm run import` takes a spreadsheet export through `inspect`, `plan`, `apply` and `rollback`.
Nothing reaches the database before `apply --yes`. Past runs are documented in `docs/imports/`.

## Design, accessibility and search

**Design system.** `src/styles/tokens.css` holds the colours, sizes and durations. Components keep
raw values only for one-off recipes, chiefly the glass of the hero button and the masthead bar in
`Hero.astro` and `Masthead.astro`, whose tints were tuned against contrast floors. Token names
describe roles, not colours: `--paper` is the page ground and `--ink` the strongest text in either
theme. Shared classes (containers, the heading pair, buttons, chips, fields) live in
`src/styles/primitives.css`, and components don't redefine them. Read the tokens before changing
any UI.

**Themes.** Dark is the default on every page. The server renders `data-theme="dark"`, so
with JavaScript off the site is dark and complete and the theme toggle is hidden. Cream is the
visitor's choice: the toggle in the masthead switches the theme and saves it as `wc-theme` in
`localStorage`, and an inline script in the `<head>` of `src/layouts/Base.astro` applies the saved
choice before first paint. The site doesn't follow the device's colour scheme. Print is always
light. Every colour token has a literal value in the dark, light and print blocks;
`tests/theme.test.ts` checks that, along with the head script.

**Shape and type.** Buttons, chips, fields and icon buttons are pills. The primary button is clay
with a glow and dark text, and the rest are outlined. The hero's primary is clear glass over the
glow instead, and turns clay where glass can't be read (no `backdrop-filter`, or reduced
transparency); the controls inside the masthead's glass bar drop their outlines. Clay text uses
`--clay-deep`, the text-safe clay, and text on a clay fill uses `--btn-ink`. Headings are Anthropic
Serif Display Light, and a section opens with a serif heading over one sentence of grey sans.
Titles and controls use Anthropic Sans Display Semibold, and body text is Inter. The serif never
goes below 21px, and no text goes below 15px (`--t-small`, checked by `tests/theme.test.ts`).
Fraunces sets the wordmark and nothing else. There's no monospace anywhere. The fonts are defined
in `src/styles/fonts.css`.

**Motion.** Most animation either plays once on load or follows the scroll. Three things keep
moving, and only with motion allowed. The film grain over the page shimmers in a stepped 1s loop
(`body::after`, the one `infinite` that `tests/theme.test.ts` allows in `src`). The WebGL mist over
the sun (`src/scripts/hero-mist.ts`) eases in on load, then drifts slowly while the hero is on
screen, and the scroll moves it further. The photo strips on the home page, `/builders/` and
`/stories/` glide on, one photo every 3.5s, pause on hover or focus, and stop for good once the
visitor scrolls them or presses a key in them. The hero's sunrise and headline play once on load,
and the headline only rises and sharpens, so it is never below full opacity. The live dot, the
next-event pulse and the lead city's ring on the map run twice and stop. Reveals, and the map's pins
and routes, run on CSS scroll timelines inside both `prefers-reduced-motion: no-preference` and
`@supports (animation-timeline: view())`. Sections arrive once as they come into view, through CSS
scroll triggers (`src/styles/motion.css`) nested inside the same two gates and their own
`@supports`, so only Chrome and Edge play them. Pages cross-fade into each other, and so does the
theme switch; the page opt-in sits inline at the top of `Base.astro`'s `<head>`. A pressed control
dims, and its box never moves. The exception is the hero's glass button, which leans and stretches
toward a nearby pointer and squashes on press, from a `requestAnimationFrame` loop in
`src/scripts/liquid-glass.ts`; in Chromium the same script draws the lens that bends the glass at
its rim. The static state is the finished state, so reduced-motion visitors and browsers without
scroll timelines or triggers get the complete page. With reduced motion the grain is static, the
mist is one still frame, the strips stay put and the glass button stays still, each by its own
check, and every other animation and transition is cut to near zero.

**The India map** (`src/components/CityAtlas.astro`) is drawn from DataMeet's state boundaries,
which follow the official Survey of India outline, simplified and reprojected by
`scripts/map/build.sh` into `src/data/india-map.ts`. `tests/india-map.test.ts` checks the official
boundary: Gilgit, Aksai Chin and the Shaksgam valley must fall inside it and Lahore outside, and the
small islands must survive simplification. The credit for DataMeet and the Creative Commons
Attribution 2.5 India licence is on /about/, with both links. City dots are placed
from each city's latitude and longitude in three kinds: the lead city glows, cities that have held
an event are lit, and every other city is a quiet dot. Colours come only from the `--map-*` tokens,
so the map works in both themes.

**Accessibility.** Semantic landmarks, a skip link, visible focus rings in both themes, comfortable
touch targets, and `prefers-reduced-motion` honoured throughout. The map is a named picture
(`role="img"` with an `aria-label`), so nothing in it is focusable; the city links sit beside it.
`node scripts/audit.mjs` checks heading order, landmarks, alt text, link names, overflow, focus,
touch targets, the map's name across the routes and its credit on /about/.

**Search.** `/discover` uses one index over the whole record, built from the same selectors the
pages read. There's no model in it. `parseQuery()` reads cities, event formats and Claude surfaces
out of the data deterministically, and `runSearch()` only returns records that exist. The matcher
in `src/lib/search-core.ts` runs both on the server and in the browser, so there's one scoring
implementation.

**SEO.** `src/lib/seo.ts` emits structured data that matches the visible page. Authors are omitted
rather than invented. `src/lib/indexable.ts` decides what deserves indexing: a city with no
events, builders, projects or stories is `noindex` and left out of the sitemap.

## Contributing

- Branch from an up-to-date `main` and open a pull request. Don't push to `main` directly, and don't
  force-push shared branches.
- A pull request needs a green `CI / check`. Run `npm run build` and the tests you touched locally
  first.
- Add or update tests with behaviour changes. Prefer tests that exercise behaviour against PGlite
  over tests that match source text.
- Format the files you change with Prettier (`npx prettier --write <files>`).
- Follow the design tokens and primitives for any UI change.
- Never write to the production database from a branch. Migrations, backfills and imports against
  production are run by a maintainer, from reviewed code, after a dry run. Writes from a preview or
  `vercel dev` go to the Neon `staging` branch, and the next reset discards them.

## Security

- Secrets stay server-side, as described in [Configuration](#configuration).
- Admin access is granted only by `npm run db:create-user`. Sign-in never reveals whether an
  address has an account.
- State-changing admin requests are checked against the admin's own origin.
- Submitter IP addresses are salted and hashed before storage. A submitter's email address never
  appears on the public site, and the admin queue doesn't fetch it.

Please report security issues privately to the maintainers, not in a public issue.

## Relationship to Anthropic

This is an independent, non-commercial, volunteer-run community. It isn't an Anthropic property,
programme or endorsement. The affiliation statement lives in `site.affiliation` in
`src/data/site.ts` and renders in the footer and on `/about` and `/community`. The structured data
has no `parentOrganization`, `sponsor` or `memberOf` pointing at Anthropic.

## Credits

Community events in Bhopal are organised by [The Origin Guild](https://t.me/tog_guild). Event
photography and the event record come from that community. City photography carries its original
Wikimedia Commons and Unsplash attribution; see `src/assets/city/`.
