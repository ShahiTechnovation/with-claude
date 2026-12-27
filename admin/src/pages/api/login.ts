/**
 * POST /api/login
 *
 * The Sign in button on `/login/confirm`. Uses the emailed link up, starts the session, and goes
 * on to the page the person asked for. POST only, like signing out: both change state.
 */
import type { APIRoute } from 'astro';
import { assertSameOrigin } from '@/server/session';
// Relative: the root test suite imports this route, and there `@/` is the public site's `src`.
import { safeNext, signInWithLink } from '../../server/login';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  if (!assertSameOrigin(request)) {
    return new Response('Cross-origin request refused.', { status: 403 });
  }

  const form = await request.formData();
  const next = safeNext(String(form.get('next') ?? ''));
  const cookies = await signInWithLink(String(form.get('token') ?? ''), request.headers);

  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (cookies) {
    headers.set('Location', next);
    for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  } else {
    headers.set('Location', `/login?${new URLSearchParams({ next, reason: 'link' })}`);
  }
  return new Response(null, { status: 303, headers });
};

/** Anything else is refused rather than quietly doing nothing. */
export const ALL: APIRoute = () =>
  new Response('This endpoint only accepts POST.', { status: 405, headers: { Allow: 'POST' } });
