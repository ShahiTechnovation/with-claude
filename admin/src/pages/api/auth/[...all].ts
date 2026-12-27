/**
 * better-auth's own endpoints.
 *
 * This is the one place the library is allowed to handle a request directly:
 * it owns `/api/auth/get-session` and `/api/auth/sign-out`. Its handler does
 * its own Origin checking and rate limiting, which is why `/api/auth` is in the
 * middleware's public list.
 *
 * Note what is NOT delegated: `/api/auth/sign-in/*` would happily send a magic
 * link to any address on earth, because the plugin only checks the allowlist
 * when the link is used. So it answers 404 here. Links are asked for at
 * `/login`, which checks `users` first and sends nothing to an address that is
 * not on it, and used at `/api/login`. Both go through `auth().api`, not over
 * HTTP, and `/api/auth/magic-link/verify` answers 404 too (`disabledPaths` in
 * `server/auth.ts`).
 */
import type { APIRoute } from 'astro';
import { auth } from '@/server/auth';

export const prerender = false;

const handler: APIRoute = ({ request }) =>
  new URL(request.url).pathname.startsWith('/api/auth/sign-in/')
    ? new Response('Not found.', { status: 404 })
    : auth().handler(request);

export const GET = handler;
export const POST = handler;
