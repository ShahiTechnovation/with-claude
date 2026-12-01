#!/usr/bin/env node
/**
 * BROWSER JOURNEY through the account editors, against a loopback dev server
 * on an isolated database, signed in with a locally minted token cookie.
 *
 * What it proves: the editors mount beneath the single provider, save drafts,
 * clear fields and publish, and that they say what is true of the website
 * afterwards. The public pages are built ahead of time, so the server answers
 * from the snapshot it took when it started: a record published during this
 * run has no page yet, the editor says "Updating" and offers no link, and its
 * address answers 404. "Is it on the site" is asked of `nextBuild()`: the
 * snapshot a build started now would take of the database (set DATABASE_URL
 * to the same loopback database the server uses; without it those checks are
 * skipped and said so).
 * What it does NOT prove: Privy's real login UI and production cookies. Start
 * the server with the test app id for the client too, so the provider runs in
 * its degraded mode and requests carry the cookie only. With the real
 * PUBLIC_PRIVY_APP_ID from .env the SDK loads signed out and Save stays disabled.
 *
 *   PRIVY_APP_ID=wc-local-test PUBLIC_PRIVY_APP_ID=wc-local-test \
 *     PRIVY_VERIFICATION_KEY="$(cat .dev-auth/public.pem)" npx astro dev --port 4322 --host 127.0.0.1
 *   BASE=http://127.0.0.1:4322 DATABASE_URL=postgresql://…local… CHROME_PATH=… \
 *     node scripts/dev/browser-journey.mjs
 */
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.BASE ?? 'http://127.0.0.1:4321';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error('browser-journey.mjs only runs against a loopback app.');
  process.exit(1);
}
const OUT = process.env.OUT ?? 'shots/journey';
await mkdir(OUT, { recursive: true });
// Only a loopback database is ever read here, and only by the prebuild's own SELECTs.
const DB = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '')
  ? process.env.DATABASE_URL
  : '';

/** The prebuild's snapshot of the database as it is now: what the next build would render. */
function nextBuild() {
  const dir = mkdtempSync(join(tmpdir(), 'wc-browser-journey-'));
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

const run = Date.now().toString(36);
const token = execFileSync(
  'node',
  ['scripts/dev/test-auth.mjs', 'token', `did:privy:browser-${run}`],
  { encoding: 'utf8' },
);
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
);
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.addCookies([
  { name: 'privy-token', value: token, domain: new URL(BASE).hostname, path: '/' },
]);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  — ${detail}`}`);
  if (!ok) failures += 1;
};

// Provision the member the way the client would after login.
await page.goto(`${BASE}/`);
const boot = await page.evaluate(
  async () =>
    (
      await fetch('/api/member/bootstrap/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).status,
);
check('bootstrap from the browser', boot === 201 || boot === 200, String(boot));

// ── profile ────────────────────────────────────────────────────────────
await page.goto(`${BASE}/me/profile/edit/`);
await page.waitForSelector('#pe-displayName', { timeout: 20_000 });
check('profile editor mounts', true);
await page.fill('#pe-displayName', 'Browser Builder');
await page.fill('#pe-username', `browser${run}`.slice(0, 24));
await page.waitForFunction(() => document.querySelectorAll('#pe-city option').length > 2);
await page.selectOption('#pe-city', 'bhopal');
await page.selectOption('#pe-role', { index: 1 });
await page.fill('#pe-website', 'https://browser.example');
await page.fill('#pe-bio', 'Written in a real browser.');
await page.click('button[type=submit]');
await page.waitForSelector('.notice--success', { timeout: 15_000 });
check(
  'save draft shows success',
  (await page.textContent('.notice--success'))?.includes('draft') ?? false,
);
await page.screenshot({ path: `${OUT}/profile-saved.png`, fullPage: true });

await page.reload();
await page.waitForSelector('#pe-website');
check(
  'saved values survive a reload',
  (await page.inputValue('#pe-website')) === 'https://browser.example',
);
await page.fill('#pe-website', '');
await page.click('button[type=submit]');
await page.waitForSelector('.notice--success');
await page.reload();
await page.waitForSelector('#pe-website');
check('the website field can be cleared', (await page.inputValue('#pe-website')) === '');

await page.click('button.button--primary:has-text("Publish profile")');
await page.waitForSelector('.notice--success:has-text("Published")', { timeout: 15_000 });
check('publish shows success', true);
const slug = `browser${run}`.slice(0, 24);
// Published in the database, and on the website after its next update: the editor says so,
// and offers no link to a page this server was not built with.
const profileNotice = (await page.textContent('.notice--success')) ?? '';
check(
  'the notice says the profile will be on the website after its next update',
  profileNotice.includes('It will be on the website after its next update'),
  profileNotice,
);
const profileStatus = (await page.textContent('.profile-editor .panel')) ?? '';
check(
  'the status reads "Updating", not "Live"',
  profileStatus.includes('Updating') && !profileStatus.includes('Live'),
  profileStatus.slice(0, 160),
);
check(
  'no link to the public profile is offered yet',
  (await page.locator(`.profile-editor a[href="/builders/${slug}/"]`).count()) === 0,
);
await page.screenshot({ path: `${OUT}/profile-published.png`, fullPage: true });
const pub = await page.goto(`${BASE}/builders/${slug}/`);
check(
  'the page is not on this server yet: a publish shows after a rebuild (404)',
  pub?.status() === 404,
  String(pub?.status()),
);
if (DB) {
  const built = nextBuild().directory.builders[slug];
  check('the next build has the builder page', Boolean(built), 'no page in the snapshot');
  check(
    'and it shows the bio',
    built?.builder.bio === 'Written in a real browser.',
    String(built?.builder.bio),
  );
} else {
  console.log('SKIP  the next build has the builder page (set DATABASE_URL to check)');
}

// ── project ────────────────────────────────────────────────────────────
await page.goto(`${BASE}/me/projects/new/`);
await page.waitForSelector('#pj-title', { timeout: 20_000 });
await page.fill('#pj-title', `Browser Project ${run}`);
await page.click('button[type=submit]');
await page.waitForURL(/\/me\/projects\/[0-9a-f-]+\/edit\/$/, { timeout: 15_000 });
check('draft created and URL becomes the edit page', true);
await page.click('button.button--primary:has-text("Publish")');
await page.waitForSelector('.field-error', { timeout: 15_000 });
const blockerCount = await page.locator('.field-error').count();
check('publish blockers are shown beside their fields', blockerCount >= 3, String(blockerCount));
await page.screenshot({ path: `${OUT}/project-blockers.png`, fullPage: true });

await page.fill('#pj-summary', 'Made in a real browser session.');
await page.waitForFunction(() => document.querySelectorAll('#pj-cityId option').length > 2);
await page.selectOption('#pj-cityId', { label: 'Bhopal' });
await page.fill('#pj-description', 'It checks that the editor works.');
await page.fill('#pj-claudeUsage', 'Claude helped write the checks.');
await page.fill('#pj-tags', 'Playwright, Claude Code');
await page.click('button.button--primary:has-text("Publish")');
await page.waitForSelector('.notice--success:has-text("Published")', { timeout: 15_000 });
check('project publishes from the editor', true);
// The same as the profile: a sentence about the next update, "Updating", and no link.
const projectNotice = (await page.textContent('.notice--success')) ?? '';
check(
  'the notice says the project will be on the website after its next update',
  projectNotice.includes('It will be on the website after its next update'),
  projectNotice,
);
check(
  'the notice offers no link: the page does not exist yet',
  (await page.locator('.notice--success a').count()) === 0,
);
const projectStatus = (await page.textContent('.project-editor .panel')) ?? '';
check(
  'the status reads "Updating", not "Live at"',
  projectStatus.includes('Updating') && !projectStatus.includes('Live at'),
  projectStatus.slice(0, 160),
);
check(
  'no "View public page" is offered yet',
  (await page.locator('.project-editor a:has-text("View public page")').count()) === 0,
);
await page.screenshot({ path: `${OUT}/project-published.png`, fullPage: true });
if (DB) {
  const build = nextBuild();
  const built = Object.values(build.directory.projects).find(
    (entry) => entry.project.title === `Browser Project ${run}`,
  )?.project;
  check('the next build has the project page', built?.isPublic === true, 'no page in the snapshot');
  const there = await page.goto(`${BASE}/projects/${built?.slug}/`);
  check('and this server does not, yet (404)', there?.status() === 404, String(there?.status()));
  check(
    'the project credits the builder',
    built?.credits.some((credit) => credit.name === 'Browser Builder') === true,
    JSON.stringify(built?.credits),
  );
  check('the project has no cover art', !built?.image, String(built?.image));
  check(
    'the project shows the tagline',
    built?.summary === 'Made in a real browser session.',
    String(built?.summary),
  );
} else {
  console.log('SKIP  the next build has the project page (set DATABASE_URL to check)');
}

check('no uncaught page errors', errors.length === 0, errors.join(' | ').slice(0, 300));
await browser.close();
console.log(
  failures === 0 ? '\nBrowser journey passed.' : `\n${failures} browser check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
