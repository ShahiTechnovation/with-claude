/**
 * CONFIRM AN UPLOAD — turn a finished Blob upload into a media row.
 *
 * Blob's completion callback cannot reach `localhost`, and in production a
 * callback can simply be dropped. So after `upload()` resolves the editor
 * calls this with the URL it got back, and the server:
 *
 *   1. checks the caller may upload for that purpose (owner/collaborator of
 *      the project, or their own portrait)
 *   2. checks the URL is a Blob object under the prefix that authorisation
 *      covers — `projects/<id>/` or `avatars/<memberId>/`
 *   3. reads the stored file and checks it: a JPEG, PNG or WebP, within the size
 *      cap, carrying nothing but the picture (no EXIF, XMP or IPTC). A file that
 *      fails is deleted. The size and type recorded are the file's own, never
 *      what the browser said
 *   4. records the media row
 *
 * 2 to 4 are `acceptUpload()`, shared with the callback. When the callback got
 * there first, the row exists and nothing is read again.
 *
 * The response is the media id the editor then sends as `coverMediaId` or
 * `avatarMediaId`. Nothing becomes public here.
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { pooledDb } from '../../../../db/pool';
import { guardMutation, json } from '@/server/http/guard';
import { memberCan } from '@/server/projects/lifecycle';
import { acceptUpload } from '@/server/media/accept-upload';

export const prerender = false;

const ConfirmSchema = z.union([
  z
    .object({
      purpose: z.literal('cover'),
      projectId: z.string().uuid(),
      url: z.string().url().max(500),
      alt: z.string().trim().min(1).max(300),
    })
    .strict(),
  z
    .object({
      purpose: z.literal('avatar'),
      url: z.string().url().max(500),
      alt: z.string().trim().min(1).max(300),
    })
    .strict(),
]);

export const POST: APIRoute = async ({ request }) => {
  const db = pooledDb();
  const guard = await guardMutation(request, db, { schema: ConfirmSchema });
  if (!guard.ok) return guard.response;
  const { member, body } = guard;

  const projectId = body.purpose === 'cover' ? body.projectId : null;
  if (projectId && !(await memberCan(member.id, projectId, 'upload_media', db))) {
    return json({ error: 'Project not found.' }, 404);
  }

  const result = await acceptUpload(db, {
    memberId: member.id,
    projectId,
    alt: body.alt,
    url: body.url,
  });
  if (!result.ok) return json({ error: result.error }, result.status);
  return json({ mediaId: result.mediaId, url: result.url }, 200);
};

export const ALL: APIRoute = () => json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
