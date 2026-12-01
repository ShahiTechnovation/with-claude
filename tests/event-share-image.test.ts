/**
 * The picture a link unfurler gets for an event page.
 *
 * Eight of seventeen event pages advertised an `og:image` that returned 404,
 * for as long as the pages have existed. The page passed `event.coverImage` —
 * a data-layer KEY like `covers/cover-vol01.jpg`, resolved against
 * `src/assets/` — straight to the layout, which turned it into
 * `https://www.withclaude.in/covers/cover-vol01.jpg`. The site has never
 * served that path. The nine events with no cover fell back to the layout's
 * `/og-card.jpg`, a real file in `public/`, and worked. So the events WITH a
 * cover shared worse than the events without one.
 *
 * WHY THESE TESTS LOOK THE WAY THEY DO. A test asserting the string in the
 * meta tag would have passed happily the entire time the site was broken —
 * `image={event.coverImage}` puts a perfectly well-formed string in the tag.
 * That is how this shipped. So the check that matters here reads the URL the
 * BUILT page declares, fetches it over HTTP, and decodes the bytes that come
 * back. Nothing is asserted about a path that was not fetched.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { events } from '@/data/events';
import { site } from '@/data/site';

const PAGE = 'src/pages/events/[slug].astro';

/** `Base.astro`'s own default, and the one share image that always worked. */
const DEFAULT_SHARE_IMAGE = '/og-card.jpg';

/** What `twitter:card = summary_large_image` asks for. */
const CARD_WIDTH = 1200;
const CARD_HEIGHT = 630;

describe('every event declares a share image that resolves', () => {
  it('has events to check, so the per-event suites below are not empty', () => {
    expect(events.length).toBeGreaterThan(0);
  });

  /**
   * A source assertion, and the only kind available for this one line.
   *
   * `.astro` is not transformable in this vitest setup, so the `image=`
   * expression cannot be rendered here. The last suite in this file reads the
   * rendered tag out of a build, and `scripts/dev/share-cards-audit.mjs` out
   * of a running site. What this can do with neither is refuse the shape of
   * the bug: a data-layer key reaching the layout without passing through
   * `asset()`.
   */
  it('never passes a raw data-layer key to the layout', () => {
    // Comments stripped first: this file and the page both have to NAME the
    // broken expression in order to explain it, and prose is not code.
    const page = readFileSync(PAGE, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
      .replace(/^\s*\/\/.*$/gm, '');

    // The exact line that was wrong, and the near-misses. `coverImage` is a
    // key for `asset()`, not a URL, and the layout cannot tell the difference.
    expect(page).not.toMatch(/image=\{\s*event\.coverImage/);
    expect(page).not.toMatch(/image=\{\s*`[^`]*\$\{event\.coverImage\}/);

    // Whatever `image=` is given must be a local const, and that const must be
    // derived from `asset(...)`. This is what stops the fix being undone by
    // routing the raw key through a differently-named variable.
    const bound = page.match(/^\s*image=\{([A-Za-z0-9_?.]+)\}\s*$/m);
    expect(bound, 'Base is not given an `image=` at all').toBeTruthy();
    const name = bound![1].replace(/\?\..*$/, '');
    const declaration = page.match(new RegExp(`const ${name}\\s*=\\s*([^;]+);`));
    expect(declaration, `\`${name}\` is passed to image= but never declared here`).toBeTruthy();
    expect(declaration![1]).toMatch(/asset\(|\.src/);

    // And `coverImage` must never be read except through the resolver.
    for (const use of page.matchAll(/event\.coverImage/g)) {
      const before = page.slice(Math.max(0, use.index - 24), use.index);
      expect(before, 'event.coverImage read without asset()').toMatch(/asset\($/);
    }
  });
});

describe('the share images are real pictures of a usable size', () => {
  const coverFiles = events
    .map((e) => e.coverImage)
    .filter((key): key is string => Boolean(key))
    .map((key) => join('src/assets', key));

  it('has a cover on disk for every event that claims one', () => {
    expect(coverFiles.length).toBeGreaterThan(0);
    for (const file of coverFiles) {
      expect(statSync(file).isFile(), `${file} is missing`).toBe(true);
    }
  });

  it.each([...new Set(coverFiles)])('decodes %s and is no smaller than today', async (file) => {
    const { width, height } = await sharp(file).metadata();
    // A floor, not an equality: replacing a cover with a BIGGER picture is the
    // fix we want, and replacing one with something smaller is a regression.
    // This fails the day a 400px cover is swapped for a 200px one.
    expect(width).toBeGreaterThanOrEqual(400);
    expect(height).toBeGreaterThanOrEqual(400);
  });

  it('has a fallback card that is genuinely card-sized', async () => {
    // The nine events with no cover depend on this file entirely.
    const { width, height } = await sharp(join('public', DEFAULT_SHARE_IMAGE)).metadata();
    expect(width).toBe(CARD_WIDTH);
    expect(height).toBe(CARD_HEIGHT);
  });

  /**
   * An event with no cover of its own shows, and shares, its Claude Community plate. One helper
   * decides (`eventPlate`: the cover, else the plate), and the page takes both the head image and
   * the share image from it, so the page and its card never disagree.
   */
  it('falls back to the event’s plate, and every plate is a usable picture of a real event', async () => {
    expect(readFileSync('src/lib/event-plate.ts', 'utf8')).toContain(
      'asset(event.coverImage ?? undefined) ?? asset(`plates/${event.slug}.jpg`)',
    );
    const page = readFileSync(PAGE, 'utf8');
    expect(page).toMatch(/const plate = eventPlate\(event\);/);
    expect(page).toMatch(/const shareImage = plate\?\.src;/);
    expect(page).toMatch(/<Image[\s\S]{0,80}src=\{plate\}/);
    const slugs = new Set(events.map((e) => e.slug));
    for (const file of readdirSync('src/assets/plates')) {
      expect(slugs.has(file.replace(/\.jpg$/, '')), `${file} names no event`).toBe(true);
      const { width, height } = await sharp(join('src/assets/plates', file)).metadata();
      expect(Math.min(width!, height!), file).toBeGreaterThanOrEqual(400);
    }
  });
});

/**
 * The real check: read what the built page declares, then fetch it.
 *
 * The event pages are built ahead of time, so the `og:image` each one declares
 * is in the build's HTML. This reads that tag, asks the built static output
 * for the path over HTTP, and decodes what comes back. CI builds from the
 * record in `src/data/events.ts`, so every event below has a page there and a
 * missing one fails. A local build made from other data may lack one, which is
 * said rather than failed. `scripts/dev/share-cards-audit.mjs` makes the same
 * check against a running site.
 *
 * It used to resolve each cover through the `asset()` in the server function's
 * `images_*.mjs` chunk. The event page is no longer in that function, so the
 * chunk is not something a build has to contain.
 */
describe('the built output serves every share image it declares', () => {
  const STATIC = '.vercel/output/static';

  let origin = '';
  let server: ReturnType<typeof createServer> | undefined;

  beforeAll(async () => {
    if (!existsSync(STATIC)) return;
    // Serve the built static directory so these are real HTTP requests with
    // real status codes, rather than an `existsSync` wearing a costume.
    server = createServer((req, res) => {
      const path = join(process.cwd(), STATIC, decodeURIComponent((req.url ?? '/').split('?')[0]));
      if (!path.startsWith(join(process.cwd(), STATIC)) || !existsSync(path)) {
        res.statusCode = 404;
        res.end('not found');
        return;
      }
      res.statusCode = 200;
      res.end(readFileSync(path));
    });
    await new Promise<void>((done) => server!.listen(0, done));
    const address = server.address();
    origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });

  afterAll(() => server?.close());

  it.each(events.map((e) => e.slug))('serves the share image declared by %s', async (slug) => {
    const page = join(STATIC, 'events', slug, 'index.html');
    if (!existsSync(page)) {
      // CI builds before it runs the tests (.github/workflows/ci.yml): there, no page is a failure.
      expect(process.env.CI, `no ${page}, but CI builds before the tests`).toBeFalsy();
      // Say so rather than pass quietly. A check that stops running without
      // anyone noticing is how the original defect survived this long.
      console.warn(`no ${page} — run \`npm run build\` first (skipped ${slug})`);
      return;
    }

    const declared = /<meta property="og:image" content="([^"]*)"/.exec(
      readFileSync(page, 'utf8'),
    )?.[1];
    expect(declared, `${page} declares no og:image`).toBeTruthy();
    // Absolute is a hard requirement for every unfurler: `new URL` throws on a
    // relative one, and the picture has to be on the site's own address.
    const url = new URL(declared!);
    expect(url.origin, `${slug} declares ${declared}`).toBe(site.url);

    const response = await fetch(origin + url.pathname);
    expect(response.status, `${slug} declares ${declared}`).toBe(200);

    // Decode the response body, not the file on disk: this is what an
    // unfurler receives, and a 200 serving a broken byte range is still
    // a card with no picture.
    const { width, height } = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    expect(width, `${slug} → ${declared}`).toBeGreaterThanOrEqual(400);
    expect(height, `${slug} → ${declared}`).toBeGreaterThanOrEqual(400);
  });
});
