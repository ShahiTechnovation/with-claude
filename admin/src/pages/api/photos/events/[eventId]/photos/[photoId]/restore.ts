/** POST /api/photos/events/:eventId/photos/:photoId/restore — back in its old place. */
import { onlyAccepts, photoRoute } from '../../../../../../../server/photo-routes';
import { restorePhoto } from '../../../../../../../server/photos';

export const prerender = false;

export const POST = photoRoute(({ eventId, photoId, editor }) =>
  restorePhoto(eventId, photoId, editor),
);

export const ALL = onlyAccepts('POST');
