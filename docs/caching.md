# Caching, rebuilds and how a change reaches the site

Every page a visitor or a crawler reads is built ahead of time and served as a file from the CDN.
A request for one costs no database time and no function time. That is the point: in November
2026 those pages were rendered on demand, crawlers kept the database awake about 17 hours a day,
and three free limits ran out (Neon compute, Neon transfer, Vercel function CPU).

## What is served how

| Response                                                                                                                                                            | How                          | Cache-Control                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------- |
| Public pages: home, events, an event, cities, a city, ambassadors, an ambassador, builders, a builder, projects, a project, discover, gallery, and the static pages | A file, written by the build | Vercel's default for static files                                                      |
| `/sitemap.xml`                                                                                                                                                      | A file, written by the build | Vercel's default for static files                                                      |
| `/_astro/*` assets, resized images included                                                                                                                         | Files, content-hashed        | immutable, 1 year                                                                      |
| An address with no file (an unknown slug, a hidden or unpublished record)                                                                                           | `404.html`, status 404       | Vercel's default                                                                       |
| `/me/*`, sign-in gates                                                                                                                                              | Function, per request        | `private, no-store` + `X-Robots-Tag: noindex`                                          |
| Moderator view, `/me/moderate/projects/<slug>/` and `/me/moderate/builders/<slug>/`                                                                                 | Function, per request        | `private, no-store` + `X-Robots-Tag: noindex`, on the 404 as well                      |
| `/not-found/` (what an on-demand route rewrites to)                                                                                                                 | Function                     | `public, max-age=0, s-maxage=30, stale-while-revalidate=30`                            |
| `/api/cities/`, the account editors' city list                                                                                                                      | Function                     | `public, max-age=0, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=86400` |
| Other API routes                                                                                                                                                    | Function                     | `private, no-store` (route) / `no-store` (vercel.json)                                 |

The cache headers for the on-demand responses are defined in `src/server/http/cache.ts`. The list
of on-demand routes is closed: `tests/admin-isolation.test.ts` fails when a route joins it.

`/api/cities/` is the one API answer the CDN keeps. It is the same list of published cities for
every caller, read with no session, and it used to read the database on every call, so anyone could
keep Neon awake with it. Now the database is read at most once an hour in each CDN region that is
asked. A new deployment starts with an empty cache, and every staff change to a city asks for a
rebuild, so the list normally changes with the city pages; when the limiter holds that rebuild back
it is at most an hour behind, and the server still checks the city a member picks. `vercel.json`
leaves the route out of the `no-store` it puts on every other `/api/*` address. Vercel's CDN does
not store an answer to a request with an `Authorization` header, so the editors fetch it with a
plain `fetch`, not `account.fetch` (`tests/api-cities.test.ts`).

The build reads the database once, in the prebuild (`db/snapshot.ts`), and writes
`.astro/dataset.json`. `astro build` opens no connection. If a read fails, the prebuild exits
non-zero, the build fails, and the deployment that is live stays live.

## How a change reaches the site

Through a rebuild. Nothing is purged and nothing is revalidated: a change is written to Neon, a
rebuild is requested, and the change shows when that build is promoted.

`requestRebuild()` in `src/server/rebuild.ts` is the only code that calls the deploy hook
(`VERCEL_DEPLOY_HOOK_URL`). It limits how often the hook is called, because every build reads the
whole record from the database:

| Request | When                                                                                                                                                                                                                                                             | Rule                                                                                                                                                                                                                                                                                                 |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| urgent  | a staff takedown: hide or remove on the site, restrict / archive / delete in the admin, a published record leaving `published`, disabling an ambassador, removing an event's photo                                                                               | always calls the hook                                                                                                                                                                                                                                                                                |
| nightly | the 22:30 UTC cron                                                                                                                                                                                                                                               | always calls the hook                                                                                                                                                                                                                                                                                |
| normal  | everything else that changes a public record: an admin publish or restore, an event's photos published or restored, ambassador and host edits, an approved claim, a member's publish / edit / visibility / archive, a Baserow or Luma sync that changed a record | skipped inside 30 seconds of any call, inside 10 minutes of an urgent call, after 20 normal calls in the IST day, and after 5 that one member's own changes started that day; and, inside a cron or webhook run, when the claim and the hook's 20 seconds no longer fit in the run's 35 (`deadline`) |

Drafts, reports, submissions, claim requests and sign-in request nothing. Neither does a save that
changes nothing: the project editor sends every field each time, and an unchanged save writes
nothing. The alt text and order of an event's photos are saved at once and wait for Publish, so an
editing session costs one rebuild.

A skipped request is not queued. It rides the next rebuild of any kind, at the latest the nightly
one. Vercel's documented behaviour is to cancel the build in flight when the hook fires again for
the same commit, so a burst of calls should end in one build. On 1 Dec 2026 a second hook call 90
seconds after the first did not cancel it: both builds finished and both were promoted. The state
is one row in `integration_state` (key `site.rebuild`).

**A member's share.** A member's own change (a save, a publish, an archive, listed or unlisted, a
claim) names the member, and each member's changes may start 5 of the day's 20
(`MEMBER_DAILY_CAP`). Without it one account saving twenty times would spend the day for everyone,
and another member's archive would wait until the nightly build. Staff actions and syncs name no
member. The counts sit in the same row and start again with the IST day.

**What the member is told.** The account area never says a change is "live" or "off the website"
before this deployment's pages show it. Every sentence is in `src/lib/website-update.ts`: a change
shows "after the website's next update", a removal "stays on the website until the next update",
and a request the cap held back "will show by tomorrow morning". Whether a page is already there is
read from the build snapshot (`projectOnWebsite` and `builderOnWebsite` in
`src/server/public/pages.ts`), which the account pages share with the public ones.

**The hook call.** It is given 20 seconds (`HOOK_TIMEOUT_MS`). The hook answers in about 10 seconds,
and a member's publish and a moderator's hide wait that long for it. It starts the build even when
the caller has stopped listening, so a shorter limit reports a rebuild that started as one that did
not. Both apps' `maxDuration` is 40 seconds. A cron or webhook run (the event sync, the Baserow
webhook and reconcile, the nightly cron) shares one 35-second deadline between the feed or Baserow
and the hook (`src/server/deadline.ts`). A normal request it makes with less than 22 seconds left is
skipped as `deadline` and rides the next build, at the latest the nightly one; the nightly call is
always made, its wait cut to what the run has left; a takedown is never cut. A call that fails gives
back the 30 seconds and the 10 minutes it claimed; a takedown that fails gives back only its own 10
minutes, and an earlier takedown's stay. The hook's address is a secret and is removed from
everything `requestRebuild()` logs or returns.

Measured on 1 Dec 2026, the first day `requestRebuild()` had a real hook to call, on two rebuilds
started by hand. The nightly cron, run once by hand: about 2 minutes from the hook call to the new
deployment holding the domain. The same hook called with `curl`: `201` after 9.14 seconds. Both
were rebuilds of a commit that had already passed its checks, and both were promoted without
waiting for a new run. These are one day's figures. A hook slower than 20 seconds is still
reported as unreachable, and the function log then has `[rebuild] …: unreachable`.

## Takedowns

A takedown is no longer bounded at 60 seconds. It disappears from the public pages after **one
rebuild**: the urgent request starts a build at once, the build reads the database (where the
record is already hidden) and writes no file for it, and the new deployment is promoted. The
`check` Deployment Check gates the first build of a commit; `smoke` is not imported as a
Deployment Check, so it gates nothing. On 1 Dec 2026 a rebuild of a commit whose checks had
already passed was promoted when its build finished, without a new run, and held the domain
about 2 minutes after the hook call ("The hook call" above has the measurement). That is one day's
observation, on rebuilds started by hand: no takedown was timed.

A failed build blocks every update, takedowns included, until it is fixed. The old deployment
stays up. So does anything else that stops a build: the database locked or out of quota, or the
deploy hook deleted. A failing `check` stops the first build of a commit from going live; the
rebuilds of 1 Dec 2026, of a commit that had already passed, did not wait for it again.

One of those the moderator is told at once. When a takedown's call to the hook is refused, cannot
be reached, or there is no hook, the record is still hidden in the database, and the moderator's
controls on the site and the admin's report page say "Hidden, but the website could not be told to
update. Tell the owner." Nothing retries: the page stays up until a rebuild is started by hand or
by the next change. A build that starts and then fails is not seen there; only Vercel shows it.

### What stays of an event photograph

A takedown removes an event photograph and its resized copies from every page. For a photograph
that is a file in this repository, the original stays public: every build puts it at a `/_astro/`
address that no page links to, and the repository itself is public. If the file has to go, delete it
from `src/assets/events/` too, with its entry in `src/data/events.ts`. It stays in the git history.

One that was uploaded in the admin leaves nothing behind: the next build does not have its file.
The file stays in private storage for 30 days, so that the photograph can be restored, and is then
deleted.

### What a firewall rule hides, and what it does not

For something that cannot wait for a build, the owner can deny a path in the Vercel Firewall. That
hides **the record's own page** and nothing else. A project's title and summary are also on its
card on `/projects/`, where every word of its description sits in the card's `data-search`
attribute. It is on `/discover/`, its city's page, `/record/`, the "related" cards of the projects
from the same event, and in `sitemap.xml`. In the build of 27 November each project's address was
in 5 to 16 other files. A rule per path does not reach those, and the Hobby plan has two free
rules.

So a firewall rule is enough when the problem is only on the record's own page. When a title, a
summary or a description has to go, only a build removes it. Which emergency path to use when no
build can run is the owner's decision and is not settled here.

### Rollbacks and old deployments

- **Never roll back past a takedown or a member's removal.** A deployment is a frozen copy of the
  record as it was when it was built. Instant Rollback to an older deployment puts back whatever
  left the site since: a record a moderator hid, a project its owner archived, a profile its owner
  unlisted, text an edit took out. The member was told "It stays on the website until the next
  update", not "until someone rolls back". Before rolling back, check the audit log for rows
  since that deployment was built: `project.moderation.hide`, `project.moderation.remove` and the
  same for `builder` (the site's moderators), `content.restricted`, `content.archived`,
  `content.removed`, `content.deleted` and `photo.removed` (the admin), and `project.archived` (a
  member's own).
  Listed and unlisted switches write no audit row, so check `member_profiles.updated_at` too.
- **After an Instant Rollback, new builds may not go live on their own.** Vercel is understood to
  stop promoting new production builds automatically once a rollback is in place, until the
  rollback is undone or a deployment is promoted by hand. If that is so, every rebuild after a
  rollback builds and never goes live, takedowns included, and the site gives no sign of it.
  Nobody has confirmed this for this project: it is an owner check. Until it is checked, treat a
  rollback as stopping every update, and promote the next good build by hand.
- **Old deployments stay readable.** Every past deployment keeps its own `*.vercel.app` address and
  goes on serving the pages it was built with, a taken-down record included. When the pages were
  rendered on demand, those addresses read the database and a takedown reached them. They no
  longer do. Both projects use Standard Protection, which keeps every generated `*.vercel.app`
  address, production ones included, behind Vercel Authentication; only the production domains
  are public. That is a Vercel setting, checked on 2026-12-12; this repository cannot check it.
- The function bundle of each deployment holds the build snapshot (`.astro/dataset.json`), which
  includes builders' `ownerMemberId` values. It is not served. Build Logs and Source Protection
  keeps it from being downloaded with the deployment's source.

## Labels that depend on the clock

"Upcoming", "in 3 days" and the Register button are computed at build time and refreshed by the
nightly rebuild. In between, `src/scripts/event-clock.ts` corrects them in the browser from the
event's start and end times. Which list an event sits in (upcoming or past) changes at the
nightly rebuild.

## How this was verified

- `tests/rebuild.test.ts` pins the limiter's rules, each member's share, who may ask for an
  urgent rebuild, that a hook failure leaves the write in place, and that the hook's address is in
  nothing it logs or returns.
- `tests/account-website.test.ts` pins what the account area may say, and that the sentences it
  used to say ("live", "now", "straight away") are gone.
- `tests/admin-isolation.test.ts` pins the list of on-demand routes and that no prebuilt page
  reads the request.
- `tests/run-deadline.test.ts` runs the cron routes and the Baserow sync against slow and hung
  services on a fake clock, and checks that each answers inside the run's 35 seconds and leaves
  what did not fit for a later run or build. `tests/api-cities.test.ts` pins the city list's cache
  header, its shape, and the `vercel.json` rule that leaves it out of `no-store`.
- `tests/directory-filter.test.ts` runs the browser's filter and the SQL filter over the same
  data.
- `scripts/dev/journey.mjs`, against a local dev server and an isolated database, checks that a
  published record is in the next snapshot and a hidden one is not, that the moderator's routes
  answer 404 to everyone else, and that every answer from them is `private, no-store`.
- After a deploy, check in a browser. The firewall challenges scripts, so there is no scripted
  check of the live site and no image warm-up: the resized images are files written by the build.
