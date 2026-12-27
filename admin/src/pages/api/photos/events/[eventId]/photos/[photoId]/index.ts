/** PATCH /api/photos/events/:eventId/photos/:photoId — `{ alt }`. */
import { invalidRequest, onlyAccepts, photoRoute } from '../../../../../../../server/photo-routes';
import { setAltText } from '../../../../../../../server/photos';

export const prerender = false;

export const PATCH = photoRoute(async ({ eventId, photoId, body, editor }) => {
  if (typeof body.alt !== 'string') throw invalidRequest('`alt` must be text.');
  return setAltText(eventId, photoId, body.alt, editor);
});

export const ALL = onlyAccepts('PATCH');
