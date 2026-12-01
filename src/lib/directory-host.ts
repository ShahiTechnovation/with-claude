/**
 * projects.withclaude.in — the Project Directory's old address.
 *
 * The directory lives at www.withclaude.in/projects/. The subdomain is the
 * same deployment and only redirects there:
 *
 *   /                 → https://www.withclaude.in/projects/ (query string kept,
 *                       so a filtered link still lands on its filter)
 *   anything else     → the same path on www
 *
 * It used to serve the directory at its own root. That needed a page whose
 * content depended on the host, and the public pages are built ahead of time
 * now: a file on the CDN is the same for every host, and `/` there would have
 * been the homepage. `vercel.json` carries the two redirects at the edge;
 * `routeDirectoryHost()` gives the on-demand routes the same answer, so the
 * two cannot disagree (`tests/directory-release-fixes.test.ts`).
 *
 * Canonical URLs are always www (`Base.astro` builds them from `site.url`).
 * `homeHref()` and `signInHref()` answer for a page that is never served on
 * the subdomain any more, so they return the www-relative address everywhere
 * a page is actually rendered.
 */

export const DIRECTORY_HOST = 'projects.withclaude.in';
export const MAIN_ORIGIN = 'https://www.withclaude.in';

export const isDirectoryHost = (hostname: string) => hostname.toLowerCase() === DIRECTORY_HOST;

/**
 * Where "home" (the logo, the first breadcrumb, a 404's way out) points: the
 * main site's homepage, by its full address from the directory host.
 */
export const homeHref = (hostname: string) => (isDirectoryHost(hostname) ? `${MAIN_ORIGIN}/` : '/');

/**
 * Where "Sign in" points without JS (with JS, account-boot opens sign-in in
 * place): the account page, which shows the sign-in gate to a visitor. Auth
 * lives on the main site only (Privy's allowed origins, the session cookie,
 * /api/member/*), so on the directory host that is the main site's /me/.
 */
export const signInHref = (hostname: string) =>
  isDirectoryHost(hostname) ? `${MAIN_ORIGIN}/me/` : '/me/';

export type DirectoryHostRoute = { kind: 'pass' } | { kind: 'redirect'; to: string };

/** What the directory host does with one request. Pure, so it is tested directly. */
export function routeDirectoryHost(
  hostname: string,
  pathname: string,
  search: string,
): DirectoryHostRoute {
  if (!isDirectoryHost(hostname)) return { kind: 'pass' };
  if (pathname === '/' || pathname === '') {
    return { kind: 'redirect', to: `${MAIN_ORIGIN}/projects/${search}` };
  }
  return { kind: 'redirect', to: `${MAIN_ORIGIN}${pathname}${search}` };
}
