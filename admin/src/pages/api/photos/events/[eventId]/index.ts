/** GET /api/photos/events/:eventId — the event's photos as they are now. */
import { onlyAccepts, photoRoute } from '../../../../../server/photo-routes';
import { eventPhotos, PhotoError } from '../../../../../server/photos';

export const prerender = false;

export const GET = photoRoute(async ({ eventId }) => {
  const photos = await eventPhotos(eventId);
  if (!photos) throw new PhotoError(404, 'event_not_found', 'There is no such event.');
  return photos;
});

export const ALL = onlyAccepts('GET');
