/** POST /api/photos/events/:eventId/photos/:photoId/remove — `{ reason }`, which is optional. */
import { invalidRequest, onlyAccepts, photoRoute } from '../../../../../../../server/photo-routes';
import { removePhoto } from '../../../../../../../server/photos';

export const prerender = false;

export const POST = photoRoute(async ({ eventId, photoId, body, editor }) => {
  const { reason = '' } = body;
  if (typeof reason !== 'string') throw invalidRequest('`reason` must be text.');
  return removePhoto(eventId, photoId, reason, editor);
});

export const ALL = onlyAccepts('POST');
