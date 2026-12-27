/**
 * WHAT EVERY PHOTO ROUTE DOES AROUND ITS ONE CALL.
 *
 * Who is asking, whether the request came from this admin, the ids and the body, and one shape of
 * answer. The middleware has already turned a signed-out caller away; this checks again, because
 * a route that trusts a gate it cannot see is one refactor away from being open.
 *
 * Relative imports only, for the same reason as `photos.ts`.
 */
import type { APIRoute } from 'astro';
import type { PhotoFailure } from '../../../src/server/photos/types';
import type { AdminUser } from './auth';
import { UUID } from './moderation';
import { PhotoError } from './photos';
import { assertSameOrigin } from './session';

export interface PhotoCall {
  eventId: string;
  /** Empty on a route whose path has none. */
  photoId: string;
  editor: AdminUser;
  /** The JSON body, or an empty object when there is none. */
  body: Record<string, unknown>;
}

function answer(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

const refuse = (status: number, failure: PhotoFailure) => answer(status, failure);

export const invalidRequest = (message: string) => new PhotoError(400, 'invalid_request', message);

async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw invalidRequest('The request body is not JSON.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalidRequest('The request body must be a JSON object.');
  }
  return body as Record<string, unknown>;
}

/** `body.photoIds`, checked. Postgres writes ids in lower case, so they are compared that way. */
export function photoIdsIn(body: PhotoCall['body']): string[] {
  const ids = body.photoIds;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && UUID.test(id))) {
    throw invalidRequest('`photoIds` must be a list of photo ids.');
  }
  return ids.map((id: string) => id.toLowerCase());
}

/** `status` is what a call that went well answers with. */
export function photoRoute(run: (call: PhotoCall) => Promise<unknown>, status = 200): APIRoute {
  return async ({ request, params, locals }) => {
    const editor = locals.user;
    if (!editor || (editor.role !== 'admin' && editor.role !== 'editor')) {
      return refuse(401, { code: 'not_signed_in', error: 'You are signed out. Sign in again.' });
    }
    const reading = request.method === 'GET';
    if (!reading && !assertSameOrigin(request)) {
      return refuse(403, { code: 'cross_origin', error: 'Cross-origin request refused.' });
    }
    try {
      const { eventId = '', photoId } = params;
      if (!UUID.test(eventId) || (photoId !== undefined && !UUID.test(photoId))) {
        throw invalidRequest('Event and photo ids must be UUIDs.');
      }
      return answer(
        status,
        await run({
          eventId: eventId.toLowerCase(),
          photoId: photoId?.toLowerCase() ?? '',
          editor,
          body: reading ? {} : await jsonBody(request),
        }),
      );
    } catch (error) {
      if (error instanceof PhotoError) {
        return refuse(error.status, {
          code: error.code,
          error: error.message,
          ...(error.photoIds && { photoIds: error.photoIds }),
        });
      }
      // The reason goes to the log. The editor gets something to act on.
      console.error(`[photos] ${request.method} ${new URL(request.url).pathname} failed`, error);
      return refuse(500, {
        code: 'save_failed',
        error: reading
          ? 'The photos could not be loaded. Try again.'
          : 'Nothing was saved. Try again.',
      });
    }
  };
}

/** Every other method on a photo route. */
export const onlyAccepts =
  (method: string): APIRoute =>
  () =>
    answer(405, { error: `This endpoint only accepts ${method}.` }, { Allow: method });
