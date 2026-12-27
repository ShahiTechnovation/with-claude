/** PUT /api/photos/events/:eventId/order — `{ photoIds }`, every current photo in its new place. */
import { onlyAccepts, photoIdsIn, photoRoute } from '../../../../../server/photo-routes';
import { reorderPhotos } from '../../../../../server/photos';

export const prerender = false;

export const PUT = photoRoute(({ eventId, body, editor }) =>
  reorderPhotos(eventId, photoIdsIn(body), editor),
);

export const ALL = onlyAccepts('PUT');
