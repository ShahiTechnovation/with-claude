/**
 * CACHE POLICY FOR THE PAGES RENDERED ON DEMAND. One place, two answers.
 *
 * The public pages are not here: they are built ahead of time and served as
 * files (docs/caching.md). What is still rendered per request is the account
 * area, the moderator's view and the on-demand not-found page.
 *
 * PUBLIC — the same bytes for every visitor: the not-found page that an
 * on-demand route rewrites to. Cached at Vercel's CDN for 30 s, then served
 * stale for at most 30 s more while one request revalidates. Browsers do not
 * cache (`max-age=0`).
 *
 * PRIVATE — anything that depends on who is asking: a moderator's view with
 * controls or a banner, a non-public record shown to its moderator, and the
 * 404 the same route gives everyone else. Never stored by a shared cache. The
 * CDN does not vary on cookies, so a response that differs by viewer MUST be
 * private or the first viewer's version is served to everyone.
 *
 * See docs/caching.md for how a change reaches the public pages.
 */
import type { AstroGlobal } from 'astro';

export const PUBLIC_CDN_SECONDS = 30;
export const PUBLIC_STALE_SECONDS = 30;

export const PUBLIC_CACHE_CONTROL = `public, max-age=0, s-maxage=${PUBLIC_CDN_SECONDS}, stale-while-revalidate=${PUBLIC_STALE_SECONDS}`;
export const PRIVATE_CACHE_CONTROL = 'private, no-store';

export function publicCache(astro: Pick<AstroGlobal, 'response'>): void {
  astro.response.headers.set('Cache-Control', PUBLIC_CACHE_CONTROL);
}

export function privateCache(astro: Pick<AstroGlobal, 'response'>, noindex = true): void {
  astro.response.headers.set('Cache-Control', PRIVATE_CACHE_CONTROL);
  if (noindex) astro.response.headers.set('X-Robots-Tag', 'noindex, nofollow');
}
