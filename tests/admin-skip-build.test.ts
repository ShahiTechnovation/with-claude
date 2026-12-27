/**
 * Vercel skips the admin build only for a push that changes nothing the admin uses.
 *
 * `admin/skip-build.mjs` lists the paths that never reach the admin. The first test follows the
 * admin's real imports and fails when one leads into those paths, so a new shared file cannot
 * leave the live admin out of date. The others run the command from `admin/vercel.json`, inside
 * `admin/`, in small temporary repositories.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const COMMAND: string = JSON.parse(readFileSync('admin/vercel.json', 'utf8')).ignoreCommand;

// ── What the admin uses ─────────────────────────────────────────────────

/** Read by the build without an import. The root tsconfig applies to `db/` and `src/`. */
const BUILD_INPUTS = ['package.json', 'package-lock.json', 'tsconfig.json'];

/** The admin's import aliases, then the public site's: some shared files still use those. */
const ALIASES = ['admin', '.'].flatMap((app) => {
  const { paths } = JSON.parse(readFileSync(join(app, 'tsconfig.json'), 'utf8')).compilerOptions;
  return Object.entries<string[]>(paths).map(([alias, [to]]) => ({
    alias: alias.replace('*', ''),
    folder: join(app, to.replace('*', '')),
  }));
});

/** Every module, script and stylesheet a file names, in code and in CSS. */
const NAMES = [
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*|\bsrc=)['"]([^'"\n]+)['"]/g,
  /(?:@import\s+(?:url\(\s*)?|\burl\(\s*)['"]?([^'")\s;]+)/g,
];

/** Imports by pattern, such as the event photos the admin shows. */
const PATTERNS = /import\.meta\.glob(?:<\w+>)?\(\s*['"]([^'"\n]+)['"]/g;

/** An import that works its path out as it runs can reach any file. */
const COMPUTED = /\bimport\(\s*[^'"\s]/;

/** The file in this repository that `name` means inside `file`, or undefined for a package. */
function fileNamed(name: string, file: string): string | undefined {
  const paths = name.startsWith('.')
    ? [join(dirname(file), name)]
    : ALIASES.filter(({ alias }) => name.startsWith(alias)).map(({ alias, folder }) =>
        join(folder, name.slice(alias.length)),
      );
  if (paths.length === 0) return undefined;
  const found = paths
    .flatMap((path) => ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts'].map((end) => path + end))
    .find((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
  if (!found) throw new Error(`${file} names ${name}, and there is no such file`);
  return found;
}

/** The files under a folder, without dotfiles, packages and build output. */
function filesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .filter(({ name }) => !/^\.|^(node_modules|dist)$/.test(name))
    .flatMap((entry) => {
      const path = join(folder, entry.name);
      return entry.isDirectory() ? filesUnder(path) : [path];
    });
}

/**
 * All of `admin/` and `db/`, because the build type-checks both (`admin/tsconfig.json`), and
 * every file they import, however far down.
 */
function filesTheAdminUses(): string[] {
  const used = new Set([...BUILD_INPUTS, ...filesUnder('admin'), ...filesUnder('db')]);
  for (const file of used) {
    if (!/\.(astro|css|jsx?|mjs|tsx?)$/.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    const patterns = [...text.matchAll(PATTERNS)];
    if (COMPUTED.test(text) || patterns.length !== text.split('import.meta.glob').length - 1) {
      throw new Error(`${file} has an import this walk cannot follow`);
    }
    for (const [, pattern] of patterns) {
      const targets = globSync(join(dirname(file), pattern));
      if (targets.length === 0) {
        throw new Error(`${file} imports ${pattern}, and there is no such file`);
      }
      for (const target of targets) used.add(target);
    }
    for (const [, name] of NAMES.flatMap((names) => [...text.matchAll(names)])) {
      const target = fileNamed(name.replace(/\?.*/, ''), file);
      if (target) used.add(target);
    }
  }
  return [...used].map((file) => file.replace(/\\/g, '/'));
}

// ── A push, and what Vercel would do ────────────────────────────────────

/** Git as on a clean machine. Inside a git hook, the GIT_ variables point at this repository. */
const ENV: NodeJS.ProcessEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: '1',
};

let folder: string;
let repo: string;
/** The commit of the last successful deployment. */
let deployed: string;

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: repo, env: ENV, encoding: 'utf8' }).trim();

/** Adds one commit, with a change to each of `files`. */
function commit(...files: string[]): void {
  for (const file of files) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    appendFileSync(join(repo, file), '\n');
  }
  git('add', '-A');
  git('commit', '-qm', 'test');
}

/** Runs the configured command as Vercel does. Exit code 0 skips the build, 1 builds. */
const vercel = ({ previous = deployed, clone = repo, env = ENV } = {}) =>
  spawnSync(COMMAND, {
    cwd: join(clone, 'admin'),
    env: { ...env, VERCEL_GIT_PREVIOUS_SHA: previous },
    shell: true,
    encoding: 'utf8',
  });

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'admin-skip-build-'));
  repo = join(folder, 'repo');
  mkdirSync(join(repo, 'admin'), { recursive: true });
  copyFileSync('admin/skip-build.mjs', join(repo, 'admin/skip-build.mjs'));
  git('init', '-q');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test');
  commit('src/server/rebuild.ts');
  deployed = git('rev-parse', 'HEAD');
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe('the admin build', { timeout: 30_000 }, () => {
  it('runs for every file the admin uses', () => {
    const used = filesTheAdminUses();
    expect(used).toContain('src/server/rebuild.ts');

    commit(...used);
    const { status, stdout } = vercel();
    expect(status).toBe(1);
    const builtFor = stdout.split('\n');
    expect(
      used.filter((file) => !builtFor.includes(file)),
      'the admin uses these: take their path off IGNORED in admin/skip-build.mjs',
    ).toEqual([]);
  });

  it('is skipped when only ignored paths changed', () => {
    commit('docs/caching.md', 'README.md');
    commit('src/pages/index.astro', 'tests/theme.test.ts');
    expect(vercel().status).toBe(0);
  });

  it.each([
    ['a shared src/ file the admin uses', 'src/server/rebuild.ts'],
    ['a db/ file', 'db/schema.ts'],
    ['an admin/ file', 'admin/src/middleware.ts'],
    ['the lockfile', 'package-lock.json'],
    ['a new top-level path', 'packages/ui/button.ts'],
    ['a path that only starts like an ignored one', 'docs-site/index.md'],
  ])('runs for %s', (_, file) => {
    commit('docs/caching.md', file);
    expect(vercel().status).toBe(1);
  });

  it('runs when only the first commit of a push touches the admin', () => {
    commit('admin/src/middleware.ts');
    commit('docs/caching.md');
    commit('tests/theme.test.ts');
    expect(vercel().status).toBe(1);
  });

  it('runs when a file moves from a used path to an ignored one', () => {
    mkdirSync(join(repo, 'docs'));
    renameSync(join(repo, 'src/server/rebuild.ts'), join(repo, 'docs/rebuild.ts'));
    commit();
    expect(vercel().status).toBe(1);
  });

  it("runs on a branch's first deployment", () => {
    commit('docs/caching.md');
    expect(vercel({ previous: '' }).status).toBe(1);
  });

  it('runs when the deployed commit is not in the clone', () => {
    commit('docs/caching.md');
    const clone = join(folder, 'clone');
    git('clone', '-q', '--depth=1', pathToFileURL(repo).href, clone);
    expect(vercel({ clone }).status).toBe(1);
  });

  it('runs when nothing changed, because somebody redeployed the live commit', () => {
    expect(vercel().status).toBe(1);
  });

  it('runs, with exit code 1 and no other, when the script cannot start', () => {
    commit('docs/caching.md');
    expect(vercel({ env: { PATH: '' } }).status).toBe(1);
  });
});
