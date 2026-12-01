#!/usr/bin/env node
/**
 * CORE JOURNEYS, END TO END, OVER HTTP — against a dev server on an ISOLATED
 * database, using locally minted tokens (see scripts/dev/test-auth.mjs).
 *
 *   BASE=http://127.0.0.1:4321 DATABASE_URL=postgresql://…local… node scripts/dev/journey.mjs
 *
 * Refuses to run against anything but a loopback base URL and a loopback
 * database, because it creates members and writes content.
 *
 * The public pages are built ahead of time, so the server answers from the
 * snapshot it took when it started (`npm run dev` runs the prebuild first).
 * A record published during this run therefore has no public page yet. "Is it
 * on the site" is asked of `nextBuild()`: the snapshot a build started now
 * would take of this database. The account area, the API and the moderator's
 * view are rendered per request and are checked over HTTP.
 *
 * Exits non-zero on the first failed expectation and prints what it saw.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

const BASE = process.env.BASE ?? 'http://127.0.0.1:4321';
const DB = process.env.DATABASE_URL ?? '';
if (
  !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE) ||
  !/@(127\.0\.0\.1|localhost)[:/]/.test(DB)
) {
  console.error('journey.mjs only runs against a loopback app and a loopback database.');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: DB });
const run = Date.now().toString(36);
const token = (did) =>
  execFileSync('node', ['scripts/dev/test-auth.mjs', 'token', did], { encoding: 'utf8' });
let failures = 0;

function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  — ${detail}`}`);
  if (!ok) failures += 1;
}

/** The prebuild's snapshot of the database as it is now: what the next build would render. */
function nextBuild() {
  const dir = mkdtempSync(join(tmpdir(), 'wc-journey-'));
  try {
    execFileSync('npx', ['tsx', 'db/snapshot.ts'], {
      env: {
        ...process.env,
        DATA_SOURCE: 'db',
        DATABASE_URL: DB,
        DATABASE_URL_READONLY: '',
        SNAPSHOT_DIR: dir,
      },
      stdio: 'pipe',
    });
    return JSON.parse(readFileSync(join(dir, 'dataset.json'), 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function call(path, { method = 'GET', tok, body, origin = BASE, cookieOnly = false } = {}) {
  const headers = { Origin: origin };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (tok) {
    headers.Cookie = `privy-token=${tok}`;
    if (!cookieOnly) headers.Authorization = `Bearer ${tok}`;
  }
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, cache: res.headers.get('cache-control') ?? '' };
}

const alice = token(`did:privy:journey-alice-${run}`);
const bob = token(`did:privy:journey-bob-${run}`);
const mod = token(`did:privy:journey-mod-${run}`);

// ── signup / bootstrap ─────────────────────────────────────────────────
let r = await call('/api/member/bootstrap/', { method: 'POST', tok: alice, body: {} });
check(
  'fresh signup bootstraps a member (201)',
  r.status === 201,
  `${r.status} ${r.text.slice(0, 120)}`,
);
r = await call('/api/member/bootstrap/', { method: 'POST', tok: alice, body: {} });
check('repeat bootstrap is idempotent (200)', r.status === 200, String(r.status));
r = await call('/api/member/bootstrap/', {
  method: 'POST',
  tok: alice,
  body: {},
  origin: 'https://evil.example',
});
check('cross-origin bootstrap is refused (403)', r.status === 403, String(r.status));
r = await call('/api/member/bootstrap/', { method: 'POST', tok: 'not.a.token', body: {} });
check('a forged token is refused (401)', r.status === 401, String(r.status));
await call('/api/member/bootstrap/', { method: 'POST', tok: bob, body: {} });
await call('/api/member/bootstrap/', { method: 'POST', tok: mod, body: {} });

r = await call('/me/', { tok: alice, cookieOnly: true });
check(
  'direct /me/ entry with the cookie renders the dashboard',
  r.status === 200 && r.text.includes('Hello,'),
  String(r.status),
);
check(
  '/me/ is private, no-store',
  r.cache.includes('private') && r.cache.includes('no-store'),
  r.cache,
);
r = await call('/me/');
check(
  'anonymous /me/ shows the sign-in panel, privately',
  r.text.includes('join-cta-root') && r.cache.includes('no-store'),
  r.cache,
);

// ── profile: draft, clear, publish ─────────────────────────────────────
const username = `alice${run}`.slice(0, 24);
r = await call('/api/member/profile/', {
  method: 'PATCH',
  tok: alice,
  body: {
    username,
    displayName: 'Alice Journey',
    citySlug: 'bhopal',
    primaryRole: 'Developer',
    website: 'https://alice.example',
    bio: 'Builds things.',
  },
});
check('profile draft saves', r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);
r = await call('/api/member/profile/', {
  method: 'PATCH',
  tok: alice,
  body: { website: '', bio: '' },
});
check(
  'website and bio can be cleared',
  r.status === 200 && r.json?.profile?.website === null && r.json?.profile?.bio === null,
  r.text.slice(0, 160),
);
r = await call('/api/member/profile/', {
  method: 'PATCH',
  tok: alice,
  body: { website: 'http://insecure.example' },
});
check('an insecure website is still refused (422)', r.status === 422, String(r.status));
r = await call('/api/member/profile/', {
  method: 'PATCH',
  tok: alice,
  body: { ownerMemberId: 'x' },
});
check('a permission-bearing key is refused (422)', r.status === 422, String(r.status));
r = await call('/api/member/profile/', { method: 'POST', tok: alice, body: {} });
check(
  'profile publishes',
  r.status === 201 || r.status === 200,
  `${r.status} ${r.text.slice(0, 160)}`,
);
const builderSlug = r.json?.slug;
const listed = (build) =>
  build.records.builders.some(
    (b) => b.slug === builderSlug && b.status === 'published' && b.profileVisibility !== 'unlisted',
  );
let build = nextBuild();
check(
  'the next build has the builder page',
  build.directory.builders[builderSlug]?.builder.name === 'Alice Journey',
  'no page in the snapshot',
);
check('and lists the builder in the directory', listed(build), 'not in listing');
r = await call(`/builders/${builderSlug}/`);
check(
  'the site being served has no page for it yet: a publish shows after a rebuild',
  r.status === 404,
  String(r.status),
);

await call('/api/member/profile/', {
  method: 'PATCH',
  tok: alice,
  body: { visibility: 'unlisted' },
});
await call('/api/member/profile/', { method: 'POST', tok: alice, body: {} });
build = nextBuild();
check('unlisted builder leaves the directory', !listed(build), 'still listed');
check(
  'unlisted builder keeps its page, by direct link',
  build.directory.builders[builderSlug]?.builder.profileVisibility === 'unlisted',
  'no page, or not marked unlisted',
);
await call('/api/member/profile/', { method: 'PATCH', tok: alice, body: { visibility: 'public' } });
await call('/api/member/profile/', { method: 'POST', tok: alice, body: {} });

// ── projects: create, edit, publish, permissions ───────────────────────
const {
  rows: [city],
} = await pool.query(`select id from cities where slug = 'bhopal'`);
r = await call('/api/projects/', {
  method: 'POST',
  tok: alice,
  body: { title: `Journey Project ${run}` },
});
check(
  'project draft is created from a name alone (201)',
  r.status === 201,
  `${r.status} ${r.text.slice(0, 160)}`,
);
const projectId = r.json?.id;
const projectSlug = r.json?.slug;
r = await call(`/projects/${projectSlug}/`);
check('a draft is a real 404 publicly', r.status === 404, String(r.status));
r = await call(`/api/projects/${projectId}/publish/`, { method: 'POST', tok: alice, body: {} });
check(
  'publishing an incomplete project returns every blocker (422)',
  r.status === 422 && (r.json?.blockers?.length ?? 0) >= 3,
  r.text.slice(0, 160),
);
r = await call(`/api/projects/${projectId}/`, {
  method: 'PUT',
  tok: alice,
  body: { imagePath: 'https://evil.example/x.png' },
});
check('an arbitrary imagePath is refused (422)', r.status === 422, String(r.status));
r = await call(`/api/projects/${projectId}/`, {
  method: 'PUT',
  tok: alice,
  body: {
    summary: 'A tagline that is long enough.',
    description: 'What it does.',
    claudeUsage: 'Claude wrote the parser.',
    cityId: city.id,
    url: 'https://journey.example',
    tags: ['Claude Code', 'MCP'],
  },
});
check('project edits save', r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);
r = await call(`/api/projects/${projectId}/`, {
  method: 'PUT',
  tok: bob,
  body: { title: 'Hijacked' },
});
check("a stranger cannot edit someone else's project (404)", r.status === 404, String(r.status));

// Bob is credited as a contributor: may read, may not edit or archive.
const {
  rows: [bobRow],
} = await pool.query(`select id from members where privy_user_id = $1`, [
  `did:privy:journey-bob-${run}`,
]);
await pool.query(
  `insert into project_members (project_id, member_id, role) values ($1, $2, 'contributor')`,
  [projectId, bobRow.id],
);
r = await call(`/api/projects/${projectId}/`, {
  method: 'PUT',
  tok: bob,
  body: { title: 'Contributor edit' },
});
check('a contributor cannot edit (403)', r.status === 403, String(r.status));
r = await call(`/api/projects/${projectId}/publish/`, { method: 'POST', tok: bob, body: {} });
check('a contributor cannot publish (403)', r.status === 403, String(r.status));

r = await call(`/api/projects/${projectId}/publish/`, { method: 'POST', tok: alice, body: {} });
check('owner publishes', r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);
build = nextBuild();
const page = build.directory.projects[projectSlug];
check(
  'the next build has the project page',
  page?.project.isPublic === true,
  'no page in the snapshot',
);
check(
  'project credits its owner',
  page?.project.credits.some((c) => c.name === 'Alice Journey') === true,
  'owner not credited',
);
check(
  'the directory carries its card',
  build.directory.cards.some((c) => c.slug === projectSlug),
  'not in the directory',
);
check(
  'builder page lists the project',
  build.directory.builders[builderSlug]?.projects.some((c) => c.slug === projectSlug) === true,
  'not listed',
);
r = await call(`/projects/${projectSlug}/`);
check(
  'the site being served has no page for it yet: a publish shows after a rebuild',
  r.status === 404,
  String(r.status),
);
r = await call(`/api/projects/${projectId}/`, {
  method: 'PUT',
  tok: alice,
  body: { description: '' },
});
check(
  'a live project cannot be stripped of a required field (422)',
  r.status === 422,
  String(r.status),
);

// ── moderation ─────────────────────────────────────────────────────────
r = await call(`/api/moderation/projects/${projectId}/`, {
  method: 'PATCH',
  tok: alice,
  body: { action: 'hide' },
});
check('a non-moderator cannot moderate (403)', r.status === 403, String(r.status));
await pool.query(`update members set role = 'moderator' where privy_user_id = $1`, [
  `did:privy:journey-mod-${run}`,
]);
r = await call(`/api/moderation/projects/${projectId}/`, {
  method: 'PATCH',
  tok: mod,
  body: { action: 'hide' },
  origin: 'https://evil.example',
});
check('cross-origin moderation is refused (403)', r.status === 403, String(r.status));
r = await call(`/api/moderation/projects/${projectId}/`, {
  method: 'PATCH',
  tok: mod,
  body: { action: 'hide' },
});
check('moderator hides the project', r.status === 200, `${r.status} ${r.text.slice(0, 120)}`);
build = nextBuild();
check(
  'hidden project has no page in the next build',
  !build.directory.projects[projectSlug],
  'still has a page',
);
check(
  'hidden project leaves the directory',
  !build.directory.cards.some((c) => c.slug === projectSlug),
  'still listed',
);

// The moderator's view: on demand, private, and a 404 for everybody else.
const moderated = `/me/moderate/projects/${projectSlug}/`;
r = await call(moderated);
check(
  'signed out, the moderator view is a private 404',
  r.status === 404 && r.cache.includes('private') && r.cache.includes('no-store'),
  `${r.status} ${r.cache}`,
);
r = await call(moderated, { tok: alice, cookieOnly: true });
check(
  'a member who is not a moderator gets the same 404',
  r.status === 404 && r.cache.includes('no-store'),
  `${r.status} ${r.cache}`,
);
r = await call(moderated, { tok: mod, cookieOnly: true });
check(
  'moderator view of a hidden project is private, no-store',
  r.status === 200 && r.cache.includes('private') && r.cache.includes('no-store'),
  `${r.status} ${r.cache}`,
);
check(
  'and shows the banner and the controls',
  r.text.includes('Not visible to the public') && r.text.includes('Moderator Controls'),
  'banner or controls missing',
);
r = await call(`/me/moderate/projects/no-such-project-${run}/`, { tok: mod, cookieOnly: true });
check(
  'a slug that names nothing is the same private 404, for a moderator too',
  r.status === 404 && r.cache.includes('no-store'),
  `${r.status} ${r.cache}`,
);
r = await call(`/me/moderate/builders/${builderSlug}/`);
check(
  'signed out, the builder moderator view is a private 404',
  r.status === 404 && r.cache.includes('no-store'),
  `${r.status} ${r.cache}`,
);
r = await call(`/me/moderate/builders/${builderSlug}/`, { tok: mod, cookieOnly: true });
check(
  'moderator view of a builder has the controls, privately',
  r.status === 200 && r.cache.includes('no-store') && r.text.includes('Moderator Controls'),
  `${r.status} ${r.cache}`,
);
r = await call(`/api/projects/${projectId}/publish/`, { method: 'POST', tok: alice, body: {} });
check(
  'owner cannot republish their way out of moderation',
  r.status === 409 || r.status === 403,
  String(r.status),
);
r = await call(`/api/moderation/projects/${projectId}/`, {
  method: 'PATCH',
  tok: mod,
  body: { action: 'restore' },
});
check('moderator restores', r.status === 200, String(r.status));
check(
  'restored project is back in the next build, as it was',
  nextBuild().directory.projects[projectSlug]?.project.isPublic === true,
  'no page',
);
r = await call(moderated, { tok: mod, cookieOnly: true });
check(
  'moderator view of a public project has the controls and no banner',
  r.status === 200 &&
    r.cache.includes('no-store') &&
    r.text.includes('Moderator Controls') &&
    !r.text.includes('Not visible to the public'),
  `${r.status} ${r.cache}`,
);

// ── archive / restore ──────────────────────────────────────────────────
r = await call(`/api/projects/${projectId}/archive/`, { method: 'POST', tok: bob, body: {} });
check('a contributor cannot archive (403)', r.status === 403, String(r.status));
r = await call(`/api/projects/${projectId}/archive/`, { method: 'POST', tok: alice, body: {} });
check('owner archives', r.status === 200 && r.json?.status === 'archived', r.text.slice(0, 120));
check(
  'archived project has no page in the next build',
  !nextBuild().directory.projects[projectSlug],
  'still has a page',
);
r = await call(`/api/projects/${projectId}/restore/`, { method: 'POST', tok: alice, body: {} });
check(
  'restore returns it to draft, not published',
  r.status === 200 && r.json?.status === 'draft',
  r.text.slice(0, 120),
);
const {
  rows: [state],
} = await pool.query(`select publication_status, status from projects where id = $1`, [projectId]);
check(
  'legacy status follows publication status',
  state.publication_status === 'draft' && state.status === 'draft',
  JSON.stringify(state),
);

// ── health ─────────────────────────────────────────────────────────────
r = await call('/api/health/');
check(
  'a bare health ping answers ok, without a query',
  r.status === 200 && r.json?.ok === true && Object.keys(r.json).length === 1,
  r.text.slice(0, 120),
);

// ── account switch ─────────────────────────────────────────────────────
r = await call('/api/member/me/', { tok: bob });
check(
  'a second account sees only its own profile',
  r.status === 200 && r.json?.profile?.displayName !== 'Alice Journey',
  r.text.slice(0, 120),
);

await pool.end();
console.log(
  failures === 0 ? '\nAll journey checks passed.' : `\n${failures} journey check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
