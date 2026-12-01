/**
 * Request middleware: refuse the Vercel adapter's path-override header, then
 * send projects.withclaude.in to the main site (see
 * `src/lib/directory-host.ts`).
 *
 * Runs for server-rendered routes. Prerendered pages are files on the CDN and
 * never reach this; on the directory host everything is redirected at the
 * edge by the matching rules in `vercel.json`, and this gives an on-demand
 * route the same answer. Every other host passes straight through, untouched.
 */
import { defineMiddleware } from 'astro:middleware';
import { routeDirectoryHost } from './lib/directory-host';

export const onRequest = defineMiddleware(async (context, next) => {
  // @astrojs/vercel <10.0.2 trusts this client header to pick the route (GHSA-mr6q-rp88-fx84).
  // From 10.0.2 the adapter ignores it unless it carries the per-build secret; this is the second line.
  // Prerendered pages have no request headers (reading them only warns), and never reach the function.
  if (!context.isPrerendered && context.request.headers.has('x-astro-path')) {
    return new Response(null, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  const route = routeDirectoryHost(context.url.hostname, context.url.pathname, context.url.search);
  if (route.kind === 'redirect') return context.redirect(route.to, 302);
  return next();
});
