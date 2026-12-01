import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, type TestContext } from 'vitest';

/**
 * A PREBUILT PAGE NEVER ASKS THE FUNCTION FOR A PICTURE.
 *
 * Every public page is a file, and its pictures are resized during the build and written to
 * `/_astro/`. A page that still points at `/_image` sends each reader, and each crawler, through
 * the function for every picture: the Fluid CPU that ran out in November 2026. Nothing else in
 * the suite reads the built pages for this, and one `<img src={…}>` built from a runtime image
 * URL is enough to bring it back.
 */

/** Whichever build output is on disk (the lookup in tests/admin-isolation.test.ts). */
function publicClientDir(): string | undefined {
  for (const dir of ['dist/client', '.vercel/output/static', 'dist']) {
    try {
      if (statSync(dir).isDirectory()) {
        if (dir === 'dist' && existsSync('dist/client')) continue;
        return dir;
      }
    } catch {
      /* not built */
    }
  }
  return undefined;
}

function htmlUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return htmlUnder(path);
    return entry.name.endsWith('.html') ? [path] : [];
  });
}

/** The build's client folder. Without one it skips here, and fails in CI, which builds first. */
function built(ctx: TestContext): string {
  const dir = publicClientDir();
  if (dir) return dir;
  expect(process.env.CI, 'no build output, but CI builds before the tests').toBeFalsy();
  return ctx.skip('no build output — run `npm run build` first');
}

it('writes no page that asks the function to resize a picture', (ctx) => {
  const pages = htmlUnder(built(ctx));
  // The home page at least: a scan that found no page could not fail.
  expect(pages.length).toBeGreaterThan(0);
  const asking = pages.filter((file) => readFileSync(file, 'utf8').includes('/_image'));
  expect(asking).toEqual([]);
});
