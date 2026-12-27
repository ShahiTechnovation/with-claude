/**
 * Decides whether a push needs an admin build. Vercel runs this from `admin/`, before it installs
 * anything (`ignoreCommand` in vercel.json), so it uses nothing but Node and git.
 *
 *   exit 0   skip: every changed file is in `IGNORED`
 *   exit 1   build: anything else, a crash included
 *
 * A build skipped by mistake leaves the live admin out of date, so any doubt builds.
 *
 * One case it cannot see: a build that changed the admin but is held back because `check` failed.
 * Vercel may count it as the last successful deployment, and then a push that changes only ignored
 * paths is skipped while the old admin is still live. Redeploy the newest commit then, with "Use
 * project's Ignore Build Step" unticked.
 */
import { execFileSync } from 'node:child_process';

/**
 * Paths no admin build reads, from the repository root. A folder ends with a slash.
 *
 * Everything else builds, a new top-level path included. Left out on purpose: `db/` (the admin's
 * type check covers all of it), `src/assets/` (the admin shows the event photos in it), `src/data/`,
 * `src/lib/` and `src/server/` (the admin uses some of each), and the root configs and lockfile.
 * tests/admin-skip-build.test.ts follows the admin's imports and fails when one leads into this
 * list: take that path out then.
 */
const IGNORED = [
  '.github/',
  'README.md',
  'docs/',
  'tests/',
  // Command-line tools.
  'scripts/',
  // The public site. The admin has its own pages, styles and public/.
  'public/',
  'src/components/',
  'src/layouts/',
  'src/pages/',
  'src/scripts/',
  'src/styles/',
];

const isIgnored = (file) =>
  IGNORED.some((path) => (path.endsWith('/') ? file.startsWith(path) : file === path));

function canSkip() {
  // The commit of the last successful deployment, however many commits and skipped builds ago.
  const previous = process.env.VERCEL_GIT_PREVIOUS_SHA;
  if (!previous) {
    console.log('Building the admin: no earlier deployment (VERCEL_GIT_PREVIOUS_SHA is empty).');
    return false;
  }

  let changed;
  try {
    // Without renames, a file moved into an ignored folder is also listed where it was.
    const args = ['diff', '--name-only', '--no-renames', '-z', previous, 'HEAD'];
    changed = execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean);
  } catch {
    // Vercel clones only the last ten commits.
    console.log(`Building the admin: ${previous} cannot be compared with this commit.`);
    return false;
  }

  if (changed.length === 0) {
    // Somebody redeployed the live commit, after changing an environment variable for example.
    console.log(`Building the admin: no file changed since ${previous}, so this is a redeploy.`);
    return false;
  }

  const needed = changed.filter((file) => !isIgnored(file));
  if (needed.length > 0) {
    console.log(['Building the admin: these changed files may reach it.', ...needed].join('\n'));
    return false;
  }

  console.log(
    [`Skipping the admin: it uses no file changed since ${previous}.`, ...changed].join('\n'),
  );
  return true;
}

process.exitCode = canSkip() ? 0 : 1;
