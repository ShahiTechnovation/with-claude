/**
 * POST /api/photos/events/:eventId/publish — `{ photoIds, consentConfirmed }`.
 *
 * Publishes exactly the staged photos it names, so the consent tick covers the photos the editor
 * saw. An empty list sends saved alt text and order to the site.
 */
import { onlyAccepts, photoIdsIn, photoRoute } from '../../../../../server/photo-routes';
import { publishPhotos } from '../../../../../server/photos';

export const prerender = false;

export const POST = photoRoute(({ eventId, body, editor }) =>
  publishPhotos(eventId, photoIdsIn(body), body.consentConfirmed === true, editor),
);

export const ALL = onlyAccepts('POST');
