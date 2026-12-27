/**
 * MAY THIS FILE BE STORED?
 *
 * Decided from the bytes, never from what the uploader says about them, so it holds for an
 * upload that did not come through our pages. The browser step (`src/lib/resave-image.ts`)
 * writes files that pass.
 *
 * Give it the whole file. WebP keeps EXIF and XMP after the picture, and PNG may, so the
 * start of a file proves nothing about the rest.
 *
 * Pure, with relative imports only, so the admin can use it too.
 */
import { readImageBlocks, type SavedImageType } from '../../lib/image-blocks';

export type ImageCheck =
  | { ok: true; type: SavedImageType }
  /**
   * `size`      over `maxBytes`
   * `type`      not a complete, still JPEG, PNG or WebP
   * `metadata`  carries more than the picture: EXIF, XMP, IPTC, a comment, a second file
   */
  | { ok: false; reason: 'size' | 'type' | 'metadata' };

export function checkImage(bytes: Uint8Array, maxBytes: number): ImageCheck {
  if (bytes.length > maxBytes) return { ok: false, reason: 'size' };
  const image = readImageBlocks(bytes);
  if (!image) return { ok: false, reason: 'type' };
  if (image.blocks.some((block) => block.extra)) return { ok: false, reason: 'metadata' };
  return { ok: true, type: image.type };
}
