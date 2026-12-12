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
 *
 * One API answer is cached too: the city list (`CITY_LIST_CACHE_CONTROL`).
 */
import type { AstroGlobal } from 'astro';

export const PUBLIC_CDN_SECONDS = 30;
export const PUBLIC_STALE_SECONDS = 30;

export const PUBLIC_CACHE_CONTROL = `public, max-age=0, s-maxage=${PUBLIC_CDN_SECONDS}, stale-while-revalidate=${PUBLIC_STALE_SECONDS}`;
export const PRIVATE_CACHE_CONTROL = 'private, no-store';

/**
 * `/api/cities/`, the one API answer a shared cache may keep: the published
 * cities the account editors offer, the same for every caller, read with no
 * session. Vercel's CDN keeps it for an hour, then serves it stale for up to a
 * day while one request refreshes it, and serves the stale copy if the
 * database fails. So the database is read at most once an hour in each CDN
 * region that is asked, not once a call.
 *
 * A new deployment starts with an empty cache (Vercel keys it by
 * deployment), and every staff change to a city asks for one, so the list
 * normally changes with the city pages. When the limiter holds that rebuild
 * back, the list is at most an hour behind. The server still checks the city
 * a member picks against the database, so a city hidden within that hour is
 * refused with a field error, never saved.
 *
 * `vercel.json` leaves this route out of its `no-store` for `/api/*`.
 */
export const CITY_LIST_CDN_SECONDS = 3600;
export const CITY_LIST_STALE_SECONDS = 86_400;
export const CITY_LIST_CACHE_CONTROL = `public, max-age=0, s-maxage=${CITY_LIST_CDN_SECONDS}, stale-while-revalidate=${CITY_LIST_STALE_SECONDS}, stale-if-error=${CITY_LIST_STALE_SECONDS}`;

export function publicCache(astro: Pick<AstroGlobal, 'response'>): void {
  astro.response.headers.set('Cache-Control', PUBLIC_CACHE_CONTROL);
}

export function privateCache(astro: Pick<AstroGlobal, 'response'>, noindex = true): void {
  astro.response.headers.set('Cache-Control', PRIVATE_CACHE_CONTROL);
  if (noindex) astro.response.headers.set('X-Robots-Tag', 'noindex, nofollow');
}
