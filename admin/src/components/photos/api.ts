/** The photo routes, called one at a time (docs: event-photos-api.md in the project drive). */
import type { EventPhotos } from '../../../../src/server/photos/types';

export class ApiProblem extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

export function photosApi(eventId: string) {
  const base = `/api/photos/events/${eventId}`;
  let last: Promise<unknown> = Promise.resolve();

  async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(base + path, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiProblem(
        'The admin could not be reached. Check your connection and try again.',
        'offline',
      );
    }
    if (response.status === 401) {
      throw new ApiProblem(
        'You have been signed out. Sign in again in another tab, then try again here.',
        'not_signed_in',
      );
    }
    const answer = (await response.json().catch(() => null)) as
      (T & { error?: string; code?: string }) | null;
    if (!response.ok || !answer) {
      throw new ApiProblem(
        answer?.error ?? 'Something went wrong and nothing was saved. Try again.',
        answer?.code ?? 'save_failed',
      );
    }
    return answer;
  }

  /**
   * Every answer is the whole document, so two calls in flight could land out of order and put an
   * older one on the screen. Each waits for the one before it.
   */
  function call<T = EventPhotos>(method: string, path: string, body?: () => unknown): Promise<T> {
    const next = last.then(() => send<T>(method, path, body?.()));
    last = next.catch(() => undefined);
    return next;
  }

  return {
    load: () => call('GET', ''),
    saveAlt: (id: string, alt: () => string) =>
      call('PATCH', `/photos/${id}`, () => ({ alt: alt() })),
    saveOrder: (ids: () => string[]) => call('PUT', '/order', () => ({ photoIds: ids() })),
    publish: (photoIds: string[], consentConfirmed: boolean) =>
      call('POST', '/publish', () => ({ photoIds, consentConfirmed })),
    remove: (id: string) => call('POST', `/photos/${id}/remove`, () => ({})),
    restore: (id: string) => call('POST', `/photos/${id}/restore`),
    startUpload: (file: { type: string; size: number; width: number; height: number }) =>
      call<{
        photoId: string;
        upload: { method: string; url: string; headers: Record<string, string> };
      }>('POST', '/uploads', () => file),
    confirmUpload: (id: string) => call('POST', `/uploads/${id}/confirm`),
  };
}

export type PhotosApi = ReturnType<typeof photosApi>;
