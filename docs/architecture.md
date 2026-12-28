# WITH CLAUDE — architecture

The canonical developer reference. `docs/architecture-v2.md` is the older
proposal document and is kept for its reasoning; where the two disagree, this
file is what the code does.

> WITH CLAUDE is a living directory and community platform for people,
> projects and events around Claude in India.

Three public pillars — **builders**, **projects**, **events** — plus **cities**
as a discovery layer and **practice** as a secondary one.

---

## 1. The stack, and what is deliberately absent

| Concern              | Choice                                        |
| -------------------- | --------------------------------------------- |
| Public web           | Astro 7 + TypeScript, `output: 'static'`      |
| Interactive UI       | React, islands only                           |
| Database             | Neon PostgreSQL (`ap-southeast-1`, Singapore) |
| ORM / migrations     | Drizzle + `drizzle-kit`                       |
| Member identity      | Privy                                         |
| Admin staff identity | Better Auth, in `admin/`                      |
| Media                | Vercel Blob; Cloudflare R2 for event photos   |
| Email                | Resend                                        |
| Hosting              | Vercel, functions pinned to `sin1`            |
| Scheduled work       | Vercel Cron                                   |
| Event source         | Luma — public iCal feed                       |

There is no Redis, no Algolia, no Baserow, no Supabase, no second framework and
no custom session layer. Search is one ranking implementation
(`src/lib/search-core.ts`). Adding any of these is a decision to be argued for,
not a default.

### Static first, and still static

`output: 'static'` means every page is a file on a CDN unless it explicitly
opts out with `export const prerender = false`. The set of on-demand routes is
**enumerated in a test** — `tests/admin-isolation.test.ts` fails until a new
dynamic route is written down there. That is what stops the archive drifting
into an application one convenient route at a time.

It did drift once. By November 2026 the homepage, events, cities,
ambassadors, builders, projects, search, the gallery and the sitemap were all
rendered on demand, each reading Neon per request behind a 30-second CDN
cache. Crawlers on those pages kept the database awake about 17 hours a day
and three free limits ran out. They are files again: the on-demand routes are
the API, the account area (`/me/`, the moderator's view inside it) and the
on-demand not-found page. `docs/caching.md` has what is served how, and how a
change reaches the site.

Two rules keep credentials away from the browser, both enforced by that suite:

- A **prerendered** route must never import `db/client`, `db/pool` or
  `db/schema`. A route declaring `prerender = false` may.
- No `.astro` page imports a database module at all. `src/server/http/page-guard.ts`
  opens the one connection and hands it down.

---

## 2. Data: Neon is the source of truth

`DATA_SOURCE` selects where the public record is read from:

- `ts` — the authored TypeScript in `src/data/*.ts`. The rollback path.
- `db` — PostgreSQL. **What production runs.**

The seam is deliberately low. A source's whole job is to produce one
`RecordSet` (`src/data/source.ts`) — eight record arrays in the shapes
`src/data/types.ts` already defines. All ~40 selectors in `src/data/index.ts`
sit above it and are written once, so "the two sources agree" is checked by
comparing one value rather than forty pairs of functions
(`tests/equivalence.test.ts`, `tests/equivalence-neon.test.ts`).

`db/snapshot.ts` runs in `prebuild` and reads the database **once**, before
`astro build`. The render path reads that snapshot, and `astro build` opens no
connection. The snapshot has two sections:

- `records` — the `RecordSet`, from `loadRecordSet()`.
- `directory` — what the project and builder pages render and the record set
  does not hold: the Project Directory's cards and counts, each project page
  (with its neighbours), each event's projects, and each public builder's row
  and projects. `loadDirectory()` fills it by calling the readers in
  `src/server/public/projects.ts` and `src/server/directory.ts`, the same
  functions that ran per request while those pages were on demand.

With `DATA_SOURCE=ts` there is no database, so `directory` is empty: /projects/
says no projects are published yet, and no project or builder page is written.
`npm run dev` takes the snapshot first as well (`predev`).

After the snapshot, the prebuild downloads the event photos that were uploaded
in the admin (section 5). One it cannot download is left out and logged. That
never stops the build, because a build is also how a photo is taken down.

A read that fails stops the prebuild, so the build fails and the deployment
that is live stays live. No public page has a "could not load" state.

---

## 3. Identity

```
browser → Privy → access token → server verification → member row in Neon
```

`src/server/auth/privy.ts` is the only file that turns a credential into an
identity. It returns the Privy DID and nothing else, so no caller can
accidentally trust a name, email or role that arrived inside a token.

### What verifies a token

`verifyAccessToken()` from `@privy-io/node`. Its `verification_key` is typed
`CryptoKey | JWTVerifyGetKey | string` — the key, or a mechanism to fetch it.
Both are supported:

- **`PRIVY_VERIFICATION_KEY` set** → static PEM, local ES256 check, no network.
  Preferred.
- **not set** → the app's published JWKS via `createRemoteJWKSet`, cached per
  app id at module scope.

The JWKS path is not a workaround. This app's JWKS publishes **two** ES256
signing keys and nothing outside the Privy dashboard says which is current, so
a pinned PEM is a coin flip; a JWKS resolver selects by the token's `kid` and
survives rotation. An **empty** `PRIVY_VERIFICATION_KEY` is treated as absent —
`vercel env pull` writes an unset variable as `KEY=""`, and treating that as
configured is what previously made every authenticated request answer 503.

`PUBLIC_PRIVY_APP_ID` is never read server-side. It is the browser's copy, and
a server-side security check must not depend on a value Astro inlines into a
bundle.

### Login UX

`PrivyRoot.tsx` is mounted **once** for the whole site, from `AccountNav.astro`
via `Masthead.astro`, and portals its UI into named DOM nodes. A second
`PrivyProvider` on a page is the hydration-loop bug this island exists to
avoid. Clicking **JOIN WITH CLAUDE** opens the Privy modal in place — there is
no `/join` navigation and no login page.

### `/me/*` when signed out

The account pages do **not** redirect. `guardPage()` returns one of five
reasons and `AuthRequired.astro` renders the matching state at the requested
URL, so login returns the visitor to the page they asked for:

| reason                           | shown                                     |
| -------------------------------- | ----------------------------------------- |
| `unauthenticated`                | "Sign in to continue" + Privy CTA         |
| `server-not-configured`          | "Sign-in temporarily unavailable", no CTA |
| `no-member` / `profile-required` | "Setting up your account"                 |
| `member-unavailable`             | "Account not available", no CTA           |

Keeping `server-not-configured` distinct matters: collapsing it into
`unauthenticated` is what showed a sign-in button to users who were already
signed in.

### Model

`members` (Privy DID, status) → `member_identities` (verified linked accounts,
`(provider, provider_subject)` unique) → `member_profiles` (what the member
edits). The **published** profile lives in `builders`, written by one
whitelisting projection — so editing a bio cannot reach `name`, `roles`, an
ambassador link or a historical event credit.

---

## 4. Projects

`draft → published → archived → deleted` in `publication_status`, and
`clean → reported → restricted → archived → removed` in `moderation_state`.
**Two columns, never one.** Publishing is an editorial act; restricting is a
moderation act; folding them together is what made the original enum lossy.

Public visibility requires `publication_status = 'published'` **and**
`moderation_state = 'clean'`.

Ownership is `projects.owner_member_id` and nothing else. `project_members`
carries collaborators only and its enum is `collaborator | contributor` with no
`owner` — an owner recorded twice is two records that can disagree.

**Publishing is instant.** No admin approval (§13). The gate is completeness,
not permission: `publishBlockers()` in `src/server/members/projects.ts` requires
a title, a summary and a city, because `Project.citySlug` is a required string
that prerendered pages dereference without a null check. Migration 0010 made
those columns nullable so a _draft_ can be saved — before it, every project
creation inserted `NULL` into a `NOT NULL` column and failed at the database.

`src/data/source-db.ts` filters incomplete published rows out as a backstop and
logs them, rather than throwing and failing the whole build for one bad row.

### Freshness — stated precisely

Every public page is **prerendered**: `/projects/[slug]`, `/projects/`, the
builder pages, the search index and `/sitemap.xml` included. A newly published
project is public in the database at once and shows on the site after the
next rebuild, which publishing asks for (`requestRebuild()` in
`src/server/rebuild.ts`). If the limiter holds that request back, it rides the
next rebuild of any kind, the nightly one at the latest.

`/projects/` carries every public card on one page and filters it in the
browser (`src/scripts/directory.ts`, with the rules in
`src/lib/directory-filter.ts`, the ones `listPublicProjects()` applies in
SQL). The URL is still the state: `?event=…&category=…&q=…`.

The account area's wording still says "live" in places. What it should say
now that publishing is not instant is an open copy decision.

---

## 5. Media

```
browser → resaveImage()                      → a copy that holds only the picture
browser → POST /api/media/upload (authorise) → short-lived token
browser → Vercel Blob (direct upload)        → the copy, without passing through us
Blob    → onUploadCompleted                  → stored file checked, row in `media`
browser → POST /api/media/confirm            → the same, if Blob was not first
```

A photo file also says where, when and with what it was taken (EXIF, XMP,
IPTC), and none of that is stored. The browser turns the photo upright, shrinks
it to at most 1,600 px and saves it as a new JPEG, or as a PNG when parts of it
are see-through (`src/lib/resave-image.ts`). When it cannot open the file,
nothing is uploaded and the member is asked for a JPEG.

The server does not rely on that. `acceptUpload()` is the only way to a row,
for the callback and for the confirm route. It reads the whole stored file and
accepts a JPEG, PNG or WebP of at most 5 MB that holds nothing but the picture
(`checkImage()`). Any other file is deleted and gets no row. If Blob cannot be
read, nothing is recorded and Blob sends its callback again.

Authorisation happens in `onBeforeGenerateToken` and **only** there. By the
time `onUploadCompleted` runs the bytes are already stored, so a check there
decides whether to _keep_ an upload, not whether to _permit_ it. The client
payload names a `projectId` and the route verifies with `memberCan()` that the
caller may add media to it.

Stored in `media`: `owner_member_id`, `project_id` (migration 0011),
`blob_url`, `pathname`, `mime_type` and `size_bytes` (from the stored file, not
from the client), `alt` (NOT NULL), `caption`, `status`. Uploads land
`staged`: an upload is not a publication. Stored types are an explicit list:
JPEG, PNG and WebP. A member can also pick a GIF or an AVIF, which the browser
saves as one of these (an animated GIF becomes a still picture).
`image/svg+xml` is excluded because an SVG is a scriptable document served to
browsers.

### Event photos uploaded in the admin

The first 141 event photos are files in this repository, which is public. New
ones are uploaded in the admin and kept in a **private** Cloudflare R2 bucket.

```
browser  → resaveImage()              → a copy that holds only the picture
browser  → POST …/uploads             → a row in `media`, and a link for that one file
browser  → R2 (direct upload)         → the copy, without passing through us
browser  → POST …/uploads/:id/confirm → stored file checked, photo on the event, staged
editor   → POST …/publish             → consent recorded, rebuild asked for
prebuild → R2                         → src/assets/stored/, then like any other photo
```

The routes are under `admin/src/pages/api/photos/events/[eventId]/`, and
`src/server/storage/` is the only code that talks to the store.

- **The file that was checked is the file that stays.** A link takes one file of
  the announced type and size, works for 5 minutes, and is refused once the key
  has a file. The check is `checkImage()` again, with a limit of 4 MB. A file
  that fails it is deleted.
- **Nobody can open the bucket.** The admin shows previews through links that
  stop working after 5 minutes. A visitor gets the resized copies a build makes,
  at `/_astro/` like every other picture.
- **`src/assets/stored/` holds the published photos and nothing else.** The site
  publishes every file under `src/assets`, whether a page shows it or not, so
  the prebuild deletes from that folder what the record no longer lists. It is
  not in git.
- **Removed is not deleted at once.** The photo leaves the site with the next
  build. Its file stays in the bucket for 30 days so that it can be restored.
  After that the nightly backup job deletes it, along with the files of uploads
  nobody finished within a week (`src/server/photos/purge.ts`).

**What a bucket needs.** Production has one, and previews and laptops share
another. Each has:

- no public address;
- an API token for that bucket alone, with Object Read & Write;
- a CORS policy with the address of the admin that uses it. Without one the
  browser refuses to send a file:

```json
[
  {
    "AllowedOrigins": ["https://admin.withclaude.in"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["content-type", "if-none-match"],
    "MaxAgeSeconds": 3600
  }
]
```

The four settings go on **both** Vercel projects: the admin uploads, and the
site's build and nightly job download and delete. With them on the admin alone,
a published photo would never reach the site.

---

## 6. Events and Luma

The largest ingested system, and the one where honesty about mode matters most.

### Mode: ICS. Not realtime.

We do **not** administer the Claude Community calendar and hold no API key or
webhook secret for it. What runs is a **scheduled fetch of a public iCal feed**:

```
https://api.lu.ma/ics/get?entity=calendar&id=cal-TOpA5LAFfuDeFpu
```

Two non-obvious facts about that URL:

1. The `id` must be the calendar's internal `api_id` (`cal-…`). The public slug
   returns **404**. The api_id is readable once from the calendar page's HTML.
2. The host must be `api.lu.ma`. `lu.ma/ics/get?…` returns **200 with HTML**,
   which a parser reads as a calendar of zero events — a failure that looks like
   success, and which would mark every event withdrawn. `LumaIcsSource` rejects
   a non-calendar body and an empty calendar for exactly this reason.

`GET /api/health`, called with the cron bearer, reports `events.mode` and
`events.realtime` (always `false`), derived from configuration rather than
written by hand.

### The abstraction

`EventSource` (`src/server/events/source.ts`) has one job: fetch, and return
`NormalizedEvent[]`. It does not classify, resolve cities, decide publishability
or touch the database — all of that is `sync.ts`, once, for every source.

- `LumaIcsSource` — the public feed. **Running.**
- `LumaApiSource` — `create()` returns `null` without `LUMA_API_KEY`. Inert.
  **Do not set `LUMA_API_KEY`** while `configuredEventSources()` adds the
  API source next to the ICS feed rather than instead of it: both would run
  and every event would be promoted twice.
- `ManualEventSource` — in-memory; also what the webhook and the tests use.

`FetchResult.complete` is the most dangerous field in the system. `sync.ts`
treats an event absent from a **complete** fetch as withdrawn, because for this
feed absence is the _only_ cancellation signal — it reports `STATUS:TENTATIVE`
on all 317 of its events. So a paginated fetch or a one-event webhook **must**
set `complete: false`, or it cancels everything it did not mention.

### Ingestion lands in a staging table

Ingested events do **not** go straight into `events`. That table is the curated
public record the whole `RecordSet` reads, and its `NOT NULL`s (`city_id`,
`venue_name`, `summary`, `format`) are why prerendered pages need no null
checks. A feed cannot honour them.

`event_source_records` holds every external event ever seen, normalised, with
its classification and state:

| state       | meaning                                                           |
| ----------- | ----------------------------------------------------------------- |
| `promoted`  | in India, city resolved — present in `events`                     |
| `review`    | cannot be confidently placed. **Not published.** Kept for a human |
| `rejected`  | confidently not in India                                          |
| `withdrawn` | vanished from the feed, or cancelled at source                    |

`(source_id, external_id)` is a unique index — **that** is the idempotency
guarantee, not the control flow. `raw_hash` is a SHA-256 of the fields that
would change what a visitor sees, excluding `DTSTAMP`/`SEQUENCE` which Luma
bumps on every export; an equal hash means the row is skipped entirely.

### The India filter

The Claude Community calendar is a **world** calendar: 317 events, 13 of them in
India. Signals, in order of trust:

1. an explicit country in `LOCATION` — conclusive (100)
2. `Asia/Kolkata` timezone — conclusive (95)
3. **coordinates within 75 km of a known Indian city centre** — conclusive (100)
4. an Indian state (40) or city name (35) — corroborating
5. coordinates merely inside the India bounding box (45) — corroborating only

Threshold to publish unreviewed: **80**.

Signal 3 exists because of a real failure. Eleven genuine Indian events —
including **three in Bhopal**, this community's own city — publish their address
as a bare Luma URL because the venue goes to registrants only. They carry no
country, no state and no city name; only `GEO`. Scored on the bounding box
alone they sat at 45 and went to review, which quietly emptied the most active
chapter out of the directory. Proximity to a known city centre is conclusive
where a box is not, because no non-Indian city is within 75 km of any of those
points — and it also _names_ the city for an event whose text never did.

A title is never used to decide location (§21): the two Indian events with real
addresses happen to be titled "Mumbai | …" and "Bangalore | …", but
`Hyderabad House, Washington` is a restaurant in the United States.

A confidently-Indian event whose city is **not** one of the curated fourteen is
`review`, not `rejected` — Puducherry is the live example. It is a real event
with nowhere to live yet, so it waits for a human.

### Deduplication against the curated archive

The curated events were authored from this same calendar, so some of them _are_
feed events — measured live, two: `claude-code-for-builders` and
`claude-impact-lab-september`. Matching is by registration URL reduced to
host + path (query discarded, because our own outgoing links carry UTM). A
match **links** the staging row to the authored event and writes nothing to it:
the authored version has a real venue, a real summary and an ambassador credit
that the feed lacks.

A curated event has `source_id IS NULL`, and every write in `promote()` and
`withdrawEvent()` is scoped by `source_id` — so a feed **cannot** rename,
reschedule or cancel an event a person wrote.

### Cancellation

`canceled_at` is set and `status` moves to `archived`; the row is never deleted,
because an event that happened still happened. `status_override = 'cancelled'`
feeds the existing `lifecycleOf()` / `isRegistrationOpen()` logic, so the page
stops advertising a door that will not open.

### Performance

The first implementation did one round trip per event: 317 sequential
statements, **35 seconds** measured — against a `maxDuration` of 15. It was
correct-looking and could never have finished in production. `syncSource()` is
now phased: classify in memory → one `UPDATE` for the unchanged majority →
chunked multi-row upserts for what changed → per-event writes for the ~12
promotions. Steady state is **2.3 s**.

The multi-row upsert sets from `excluded.*`. Writing literal values there would
apply the last row of a 50-row batch to every conflicting row in it.

### UTM

`registrationLink()` in `src/lib/attribution.ts` adds
`utm_source=withclaude.in&utm_medium=event&utm_campaign=india-community` — and
**never overwrites** a parameter the source already set, so an organiser
circulating their own `utm_source` keeps their attribution. Non-`http(s)`
schemes are refused, since this value originates in an external feed.

The canonical source value is the **domain**, exactly: `withclaude.in`. It was
`withclaude` until the unification pass, which is the kind of difference that
does not look like a bug and behaves like one — an organiser reading their Luma
referrer report saw two sources where there was one, and neither total was the
real number of people this site had sent them. `withclaude`, `WITHCLAUDE` and
`with_claude` are not accepted or aliased anywhere; `tests/utm-attribution.test.ts`
asserts the literal string rather than importing the constant, because a test
that reads the value it is checking cannot catch that bug.

Luma registration **embeds** never pass through a URL we build, so they carry
the same value through Luma's own mechanism: `lumaEmbedAttributes()` returns
`data-luma-utm-source` and friends, read from the same `UTM` constant. WITH
CLAUDE does not become the registration provider — the default path is a link
to Luma, and an embed is an enhancement on an event that supports one.

The JSON-LD `offers.url` stays **undecorated**: that field is a canonical
identifier, not a click.

---

## 6a. Ambassadors, host attribution and the activity index

### One graph, not a second one

An ambassador is an extension of the existing record, not a parallel system.
`ambassadors` already existed and already linked to `builders`; the
unification pass added an identity a source can be matched against and a
relationship that can carry a role.

```
Privy ─▶ members ─▶ member_profiles ─▶ builders ─┐
                                                  ├─▶ ambassadors ─▶ event_hosts ─▶ events ─▶ cities
                                     Luma ─▶ event_sources ─▶ event_source_records ─┘
```

`ambassadors.member_id` links to a claimed account, `ambassadors.builder_id` to
the public profile. Neither copies anything: the bio, city and projects on an
ambassador page are read through those joins, so there is no second profile to
keep in step.

### `event_hosts` is canonical; `events.ambassador_id` is a denormalisation

`events.ambassador_id` records one host and nothing about them — no role, no
provenance, no confidence. Enough for the verified treatment on an event page,
not enough for a credit. So attribution lives in `event_hosts`
`(event_id, ambassador_id, role, source, confidence)`, and the column stays as
a denormalisation of that table's single `primary_host` row, because
`RecordSet`, `cityState()` and the prerendered pages read it with no null
checks.

The invariant:

```
events.ambassador_id  ==  the ambassador_id of that event's single
                          primary_host row in event_hosts, or NULL
```

Two writes that must not diverge is the shape of bug that gets written when two
modules each do half of it, so **every** mutation in the system — the Luma
sync, the repository importer, the admin — goes through `setPrimaryHost()` /
`clearPrimaryHost()` in `src/server/events/hosts.ts`. Nothing else may write
that column. `attributionDrift()` is the same query in production that
`tests/event-hosts.test.ts` runs after every mutation, and a non-empty result
is a bug in that module by definition.

Two database constraints do the rest of the work: the primary key
`(event_id, ambassador_id, role)` makes double-counting one credit
unrepresentable, and a partial unique index allows only one `primary_host` per
event.

### Matching is exact against a configured mapping, never fuzzy

The Claude Community calendar is an ICS feed. Its entire statement about who
runs an event is `ORGANIZER;CN="Some Name"` plus a MAILTO that is the same
generic calendar address on all 317 events. There is no Luma user id and no
profile URL in the feed.

So the only available key is a name — and matching on `ambassadors.name` is
forbidden, because two people share a surname and nobody notices the wrong
attribution. Instead the match is against `ambassadors.luma_display_name`: a
column that is empty by default and holds the organiser string **an admin has
actually seen and assigned**. Exact, on the normalised value, with a unique
index on `lower(btrim(...))` so one organiser string cannot be configured
against two ambassadors and the matcher never has to break a tie.

Preference order, when a source ever offers more: `luma_external_id` (stable
provider id, unique, null today) → `luma_display_name` (configured mapping).
`luma_profile_url` is editorial only — a link on the profile, never a key.

What this costs is coverage. Measured on the live capture: 317 events in the
feed, 13 placed in India across 8 cities, and **zero attributed** until a
mapping is configured. Three of those 13 are hosted by "Aniket Sahu", the
ambassador already on the record — so configuring one string attributes three
real events. That trade is deliberate: an unattributed event is honest and
fixable, a wrongly attributed one moves a public leaderboard quietly.

Attribution runs as its own pass over every promoted record, **not** only over
records the feed changed. It was originally inside the promotion branch, which
meant an admin could configure a mapping, run the sync, and see nothing happen
— the events had not changed, so the code never looked at them. Attribution
depends on our configuration, not on the feed's revisions.

A sync will not overwrite an attribution it did not write. A `curated` row came
from a human authoring the archive; a `manual` row came from a moderator
correcting that event. A feed reasserting its guess hourly would undo the
correction every time and look like a haunting rather than a bug.

### The activity index

Two public numbers, per §19–§22: **events hosted** and a **community activity
score**, with the formula printed on the page rather than explained in a
tooltip. Weights are a frozen table in `src/lib/credits.ts`:

| role         | credit |
| ------------ | ------ |
| primary host | 1.0    |
| organiser    | 1.0    |
| co-host      | 0.5    |
| partner      | 0.25   |
| speaker      | 0      |

`speaker` is in the table at zero on purpose: leaving the role out would mean a
speaker credit fell through to a default, and a default is how a weight gets
assigned by accident.

An event counts **once per person**, at their credit worth the most
(`countedCredits()`). Somebody a moderator credits as organiser and the feed
then credits as host has one event worth 1.0, not two credits worth 2.0, and
their page counts it under "Events hosted" only.

Determinism is a requirement, so: no model, no "importance", no randomness;
`now` is a parameter rather than read from the clock inside a comparison; and
the sort is total — score, then events, then upcoming, then name, then slug,
which is unique. Without a final unique key, ties are left in engine-defined
order and "same state, same ranking" is false on most real inputs.

Not counted, because the sources do not publish them and inventing them would
be worse than omitting them: registrations, attendance, reach, followers,
engagement, growth. A cancelled event counts for nothing. An attribution below
full confidence is **shown and not scored** — visible on the page as awaiting
confirmation, which is what lets the system hold an uncertain claim without
either discarding it or letting it move a ranking.

Windows are all-time (the default), this year and this month, and a windowed
view never replaces the all-time figure — a page showing only the current year
would make a long-term organiser look inactive for eleven months of it.

The score is **derived on every build** and never stored, which is what makes
determinism provable: no cached total can disagree with the rows, because no
total is cached. The admin's "recalculate" is therefore honestly a public
rebuild, and it reuses `triggerDeploy()` rather than reading the deploy hook
itself — one deploy path, `requestRebuild()` in `src/server/rebuild.ts`,
enforced by `tests/admin-isolation.test.ts` and `tests/rebuild.test.ts`.

### Labelling

"WITH CLAUDE Community Activity", never "official Claude Ambassador ranking".
The pages say in plain words that the index is calculated by this website from
event records, is not an Anthropic ranking, and implies no endorsement.
`ambassadors.verified_via` is NOT NULL and is **rendered on the profile**: a
title with its source beside it is a claim a reader can check, and a title on
its own is one they have to take on trust. The admin refuses to create a record
without it.

### Routes and reads

`/ambassadors` and `/ambassadors/[slug]` are prerendered from the same
`RecordSet` the events and cities pages read, so no public page calls Luma and
an ambassador page costs no queries at render time. Ambassadors are reachable
from the footer's Discover column, city pages and event pages — deliberately
not the masthead, which stays at five links and a CTA.

Search indexes ambassadors into the **existing** index as `person` records with
one ranking model, and only for ambassadors who have no builder record —
otherwise the same human would appear twice under two URLs.

---

## 7. Moderation and audit

Admin is **not** a publishing gate. Members publish without review; moderators
act reactively — dismiss, restrict, restore, archive, soft-delete. Either way
the change is in the database at once and on the website after the rebuild it
asks for (`docs/caching.md`): a takedown's rebuild is never held back.

A moderator sees a record, hidden or not, at `/me/moderate/projects/<slug>/`
or `/me/moderate/builders/<slug>/`, with the controls. The public pages are
prebuilt, the same file for everybody, and carry none. `?moderate=1` on a
public address redirects there (`vercel.json`), and the admin's report page
links to it. Everyone else gets the same 404 for a real slug and a made-up one.

Every moderator mutation writes to `audit_log`, which is **append-only**: a
trigger from migration 0001 refuses every `UPDATE`. The ambassador and
attribution vocabulary: `ambassador.created`, `ambassador.updated`,
`ambassador.linked`, `ambassador.disabled`, `event.host.linked`,
`event.host.unlinked`, `leaderboard.recalculated`. `action` is free text
because this log outlives any particular vocabulary — an entry written today
must still read correctly after a status is renamed or retired. A consequence worth
knowing: a member who has ever acted cannot be hard-deleted, because nulling
`actor_member_id` is an `UPDATE` and the cascade fails. A member is retired by
setting `members.status = 'deleted'`. That is the database enforcing the rule
rather than everyone remembering it.

A scheduled sync writes audit rows with **both** actor columns null — a cron job
is not a person, and the table permits that deliberately.

---

## 8. Admin

Separate Astro app in `admin/`, deployed to `admin.withclaude.in`, Better Auth
over a `users` allowlist, pinned to `sin1`. Same-origin is checked against the
**served host**, never `BETTER_AUTH_URL`. Two identity systems, no bridge:
neither can mint or read the other's session.

`/ambassadors` is the register: add, edit, set the Luma identity, link a member
account by username, publish, disable. Created as a draft — being able to add
an ambassador does not imply that adding one should immediately alter a public
leaderboard. `verified_via` is required, and a database conflict on the
organiser-name index is translated into a sentence explaining that one
organiser string maps to one person.

`/attribution` is the working queue: source health with the freshness each mode
can actually deliver, the organiser names no ambassador claims (commonest
first, so the mapping worth configuring reads at the top), and the ingested
events with no host credit. Scoped to events that reached the site — an earlier
version listed every staged organiser and returned 134 names, almost all of
them people who have never run an event in India.

Both are open to `editor` and `admin`, not `admin` alone: §36 puts ambassador
management among a moderator's ordinary duties. A `reviewer` cannot — creating
a public profile is not reviewing one. Moderators gain no project-edit
permission from any of this.

Corrections never touch `event_source_records`: the staged row keeps saying
exactly what the feed said, forever, and the correction lives in `event_hosts`
beside it marked `manual`, which is what makes it survive the next sync.

---

## 9. Scheduled work

`vercel.json`, all five **daily** — Hobby runs cron daily only, and an hourly
expression there does not produce hourly runs:

| path                          | UTC     | observed      | why                                          |
| ----------------------------- | ------- | ------------- | -------------------------------------------- |
| `/api/cron/baserow-reconcile` | `15 21` | —             | full Baserow scan; a no-op while sync is off |
| `/api/cron/events-sync`       | `45 21` | about 21:47   | fetch and reconcile the feed                 |
| `/api/cron/rebuild`           | `30 22` | about 23:13   | deploy hook, so prerendered pages see it     |
| `/api/cron/db-backup`         | `45 22` | 22:56 (first) | encrypted backup, `docs/runbook-backups.md`  |
| `/api/cron/nightly-check`     | `0 1`   | —             | emails someone if the night went wrong       |

Hobby only promises the hour. In practice each job fires a fixed delay after
its schedule, the same every night: since at least 8 December 2026 the events
sync has run at about 21:47 UTC and the nightly rebuild at about 23:13 UTC,
judging by the deploy-hook builds each one starts. The backup's first run
arrived at 22:56.

Writing an event to Neon does not put a page on the CDN, so a sync that
changed a public record asks for a rebuild itself rather than counting on the
nightly one coming after it. The feed itself advertises
`REFRESH-INTERVAL:PT12H`, so daily is well within what it asks for.

Every rebuild goes through `requestRebuild()` (`src/server/rebuild.ts`), which
limits how often the deploy hook is called. `docs/caching.md` has the rules.

Every cron route requires `Authorization: Bearer $CRON_SECRET`. **No secret
configured is a 503, not a bypass** — an open endpoint that hammers a
third-party feed and writes to production is not something to leave open
because a variable was forgotten.

### How anyone hears about a bad night

`nightly-check` (`src/server/nightly.ts`) looks at the backup, the event sync
and the rebuild, and sends one email to `NIGHTLY_ALERT_EMAIL` if any of them is
wrong:

| job     | it worked when                                                           | read from                            |
| ------- | ------------------------------------------------------------------------ | ------------------------------------ |
| backup  | one was stored since 21:00 UTC                                           | `integration_state` `nightly.backup` |
| sync    | every enabled source synced since 21:00 UTC and did not fail             | `event_sources`                      |
| rebuild | the nightly call was made, and the site now answering was built after it | `nightly.rebuild` and the snapshot   |

The build decides the last one, not the deploy hook's answer, so a failed
build, a build Vercel is holding and a rollback all count as wrong. Nothing
here lists Vercel Blob, where each list counts against a small monthly limit.

**Two clocks.** A check only Vercel starts says nothing on the day Vercel's
crons stop, so `.github/workflows/nightly-check.yml` calls the same address
about two hours later. It holds no secret: `src/server/http/github-actions.ts`
accepts the token GitHub signs for that file on `main`, so it also gets in when
`CRON_SECRET` is what is missing. The address is under `/api/cron/` because the
firewall challenges scripts everywhere else. The email carries the night as its
Resend idempotency key, so the two calls send one email.

**What still goes unheard:** a bad night on which GitHub's run is missing too.
GitHub may start a scheduled run late or drop it, and it stops a public
repository's schedules after 60 days without activity. Vercel's clock alone
cannot report that Vercel's crons stopped, or that the email could not be sent.
Nor does anything here see an email bounce, so send a test one after changing
the address.

---

## 10. Environment

Required in production:

| variable                        | notes                                       |
| ------------------------------- | ------------------------------------------- |
| `DATABASE_URL`                  | Neon, pooled                                |
| `DATA_SOURCE`                   | `db`                                        |
| `SUBMISSION_IP_SALT`            | submission rate limiting                    |
| `CRON_SECRET`                   | the cron routes refuse without it           |
| `PUBLIC_PRIVY_APP_ID`           | browser; without it Privy cannot initialise |
| `PRIVY_APP_ID`                  | server; must be the same app                |
| `RESEND_API_KEY`, `RESEND_FROM` | transactional mail                          |
| `VERCEL_DEPLOY_HOOK_URL`        | every rebuild; set on both Vercel projects  |
| `NIGHTLY_ALERT_EMAIL`           | the one address told about a bad night      |

Optional: `PRIVY_VERIFICATION_KEY` (JWKS fallback otherwise),
`PRIVY_APP_SECRET` (no code reads it today), `LUMA_*` (all default to the
public feed), `BLOB_READ_WRITE_TOKEN` (member uploads answer 503 without it;
connecting the Blob store sets only `BLOB_STORE_ID`, so it is set by hand),
`R2_ENDPOINT` and the three `R2_MEDIA_*` (adding event photos in the admin is
switched off without all four).

`GET /api/health` reports every one of these as a **boolean** — never a value,
a prefix or a length. It also reports database reachability, latency, region,
per-source sync freshness, because a feed that stopped parsing three weeks ago
looks exactly like a quiet community until someone checks `lastSyncedAt`,
`backup`: the last one stored (time, size, tables, rows) and any failure since,
and `migrations`: the latest applied migration's tag and how many migrations
this deployment has that the database does not (`pending`) or the reverse
(`unknown`). These details need `Authorization: Bearer $CRON_SECRET`, and only
then does it query the database: `ok` is `false`, with a 503, when the
database cannot be reached.

Anyone else gets `{ "ok": true }` with a 200 and **no query at all**. Every
query keeps Neon awake for five more minutes, so a monitor pinging a
database-checking endpoint every few minutes would keep it awake all month,
which is how the free allowance ran out in November 2026. A bare ping says the
function answers, not that the database does.

---

## 11. Migrations

> **`drizzle-kit generate` is not safe in this repository.** The `meta/`
> snapshots stop at `0009` because every migration since has been hand-written,
> so a generated diff re-emits the tables from `0010`, `0011` and `0012`
> together and fails on any database that already has them. Write the SQL and
> add the journal entry by hand. Migration `0012` is a worked example: four
> nullable columns, two enums, one table, one backfill, nothing dropped.

`drizzle-kit generate` writes SQL into `db/migrations`, which is committed;
`npm run db:migrate` applies it. Nothing pushes a schema straight at a
database, so the schema can always be rebuilt from empty — and
`tests/db.test.ts` proves it, applying every committed migration to a fresh
PGlite (real PostgreSQL in WASM, so the CHECK constraints and triggers are the
real ones).

Migrations are **additive first**. 0010 and 0011 drop `NOT NULL` and add
nullable columns and new tables; nothing is dropped or rewritten, so no
existing row can be invalidated. Production carried 75 builders, 27 projects,
14 events and 39 audit rows through both with every count unchanged.

Existing community records are real data. They are not normalised, rewritten or
deleted to make a test pass.

Applying a migration to production, and checking which migrations production
has (`npm run db:status`, read-only), follow one procedure:
[`docs/runbook-database-changes.md`](runbook-database-changes.md). It covers
numbering, guards, rehearsal, data-only migrations, release packets and
rollback, given that Neon's migrator runs without a transaction.

---

## 12. Security

- Server-side authorisation for projects, media, profiles, claims, reports and
  moderation. `canEditProject()` is the single answer to "may this member touch
  this project"; four routes previously inlined four copies of it.
- `guardMutation()` runs six checks in a fixed order — method, same-origin,
  content type, body size, identity, schema — so a new route cannot skip step
  2, which is how CSRF bugs usually arrive. `/api/media/upload` cannot use it
  (Blob parses its own body) and therefore performs the origin and identity
  checks explicitly, with a comment naming what it is substituting for.
- Zod schemas are `.strict()`: sending `ownerMemberId` is a 422, not a
  silently-ignored field.
- Member-supplied URLs are scheme-checked. `z.string().url()` alone accepts
  `javascript:`, and these render as `href`s.
- "Not found" and "not yours" are the same 404, so ids cannot be enumerated.
- No token in a URL, ever — a URL reaches history, `Referer` and access logs.
- `verifyRequest()` logs nothing from a failure. Privy's errors can carry the
  token.
- `/api/health` and cron routes reveal no values.
- `.gitignore` covers `.env.*` with `!.env.example`. `.env.preview.local`, which
  `vercel env pull` writes, was previously untracked-but-committable with live
  credentials in it.

---

## 13. SEO

Public pages carry canonical URL, title, description, OG data and structured
data. `/me/*`, `/admin/*` and `/api/*` are `noindex`.

`/sitemap.xml` is written by the build, from `publicPaths()` in
`src/server/public/pages.ts`: the list every record page's `getStaticPaths`
reads, so it names exactly the pages the build wrote. Two kinds of page are
built and left out: an unlisted builder, and a city whose own page is
`noindex`. `public/robots.txt` keeps crawlers out of `/me/`, `/api/` and
`/_image`.

Ambassador pages are indexable public profiles: each carries a canonical URL,
title, description, OG data and `Person` + `ProfilePage` structured data whose
`sameAs` only ever lists links the page actually renders.

`isPrivatePath()` in `src/lib/indexable.ts` is a **prefix** rule covering `/me/`
and `/api/`. It is a prefix rather than a list because the six account pages
were not omitted from the old sitemap through carelessness — nothing connected
adding an account page to updating a sitemap rule, so a list of six would be
forgotten again by the seventh.

A city with nothing in it gets a real page (a visitor who clicks a dot should
land somewhere honest) but not a sitemap entry.

---

## 14. Performance

Public pages stay static. Functions are pinned to `sin1`, beside Neon in
Singapore. Account pages are SSR with `Cache-Control: private, no-store` — a
page naming its reader must never enter a shared cache.

Known N+1: `getProjectData()` in `src/server/directory.ts` loops a builder
lookup per row. It is bounded and on an SSR path, and it is the next thing to
fix there.
