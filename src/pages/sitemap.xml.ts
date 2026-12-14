/**
 * /sitemap.xml, written at build time.
 *
 * Every record URL here comes from `publicPaths()`, the list each page's
 * `getStaticPaths` reads, so the sitemap names exactly the pages the build
 * wrote. Two kinds of page are built and left out: an unlisted builder (direct
 * link only) and a city whose own page renders `noindex`.
 */
import type { APIRoute } from 'astro';
import { publicPaths } from '@/server/public/pages';

const ORIGIN = 'https://www.withclaude.in';

function escapeXml(unsafe: string) {
  return unsafe.replace(/[<>&'"]/g, function (c) {
    switch (c) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case "'":
        return '&apos;';
      case '"':
        return '&quot;';
      default:
        return c;
    }
  });
}

/**
 * Returns a safe ISO-8601 string, or undefined if the value is not a valid
 * date. A record's `updatedAt` is a calendar day; a project's or a builder's
 * is an instant, which the build snapshot holds as a string.
 */
function safeLastmod(v: Date | string | null | undefined): string | undefined {
  if (!v) return undefined;
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

/** A row with no slug is dropped rather than written as `…/builders//`. */
function entry(
  section: string,
  record: { slug: string | null | undefined; updatedAt?: Date | string | null },
): { url: string; lastmod?: string }[] {
  if (!record.slug?.trim()) return [];
  return [{ url: `${ORIGIN}/${section}/${record.slug}/`, lastmod: safeLastmod(record.updatedAt) }];
}

const STATIC_PATHS = [
  '/',
  '/builders/',
  '/projects/',
  '/events/',
  '/gallery/',
  '/speakers/',
  '/sponsors/',
  '/cities/',
  '/ambassadors/',
  '/record/',
  '/stories/',
  '/about/',
  '/community/',
  '/discover/',
];

export const GET: APIRoute = () => {
  // A failure here fails the build, and the deployment that is live stays live.
  const paths = publicPaths();

  const urls: { url: string; lastmod?: string }[] = [
    ...STATIC_PATHS.map((path) => ({ url: `${ORIGIN}${path}` })),
    // Only the cities whose own page is indexable.
    ...paths.cities
      .filter((city) => city.indexable)
      .flatMap((city) => entry('cities', { slug: city.slug })),
    // Unlisted is direct-link only, so it is never offered to a crawler.
    ...paths.builders.filter((b) => b.listed).flatMap((b) => entry('builders', b)),
    ...paths.projects.flatMap((p) => entry('projects', p)),
    ...paths.events.flatMap((e) => entry('events', e)),
    ...paths.ambassadors.flatMap((a) => entry('ambassadors', a)),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (item) => `  <url>
    <loc>${escapeXml(item.url)}</loc>${
      item.lastmod ? `\n    <lastmod>${escapeXml(item.lastmod)}</lastmod>` : ''
    }
  </url>`,
  )
  .join('\n')}
</urlset>`;

  return new Response(xml, { status: 200, headers: { 'Content-Type': 'application/xml' } });
};
