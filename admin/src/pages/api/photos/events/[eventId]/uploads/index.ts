/** POST /api/photos/events/:eventId/uploads — `{ type, size, width, height }` of one file. */
import { startUpload } from '../../../../../../server/photo-uploads';
import { invalidRequest, onlyAccepts, photoRoute } from '../../../../../../server/photo-routes';

export const prerender = false;

export const POST = photoRoute(({ eventId, body }) => {
  const { type, size, width, height } = body;
  if (
    typeof type !== 'string' ||
    typeof size !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number'
  ) {
    throw invalidRequest('Send the `type`, `size`, `width` and `height` of the file.');
  }
  return startUpload(eventId, { type, size, width, height });
}, 201);

export const ALL = onlyAccepts('POST');
