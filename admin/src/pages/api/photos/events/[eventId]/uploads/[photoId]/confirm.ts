/** POST /api/photos/events/:eventId/uploads/:photoId/confirm — the file has been sent. */
import { confirmUpload } from '../../../../../../../server/photo-uploads';
import { onlyAccepts, photoRoute } from '../../../../../../../server/photo-routes';

export const prerender = false;

export const POST = photoRoute(({ eventId, photoId, editor }) =>
  confirmUpload(eventId, photoId, editor),
);

export const ALL = onlyAccepts('POST');
