/**
 * The browser step before a photo is uploaded: turn it the right way up, shrink it, and save
 * it again. The copy holds the picture and nothing else. What the original says about where,
 * when and with what it was taken stays on the member's device.
 *
 * Browser only. It knows nothing about React, the store or who is uploading, and it uses
 * relative imports only, so any screen of either app can call it.
 */
import { readImageBlocks } from './image-blocks';

/** The longest side of a saved copy, in pixels. */
export const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.85;
/** How far a copy that is still too heavy is shrunk before the next try, and when to stop. */
const SHRINK = 0.75;
const MIN_EDGE = 200;

/** The browser could not open the file, or could not save the copy. */
export class UnreadableImageError extends Error {}

export interface ResavedImage {
  /** A JPEG, or a PNG when parts of the picture are see-through. `blob.type` says which. */
  blob: Blob;
  /** Of the copy, the right way up. */
  width: number;
  height: number;
}

/** Throws `UnreadableImageError` when there is no copy of at most `maxBytes` to give. */
export async function resaveImage(file: Blob, maxBytes: number): Promise<ResavedImage> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    for (let edge = MAX_EDGE; edge >= MIN_EDGE; edge = Math.round(edge * SHRINK)) {
      const copy = await saveCopy(image, edge);
      if (copy.blob.size <= maxBytes) return copy;
    }
    throw new Error(`No copy fits in ${maxBytes} bytes.`);
  } catch (cause) {
    throw new UnreadableImageError('The browser could not re-save this image.', { cause });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function saveCopy(image: HTMLImageElement, edge: number): Promise<ResavedImage> {
  // The natural size is the size the right way up: the browser applies the photo's rotation.
  const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);

  // JPEG has no transparency: see-through parts would come out black.
  const type = isOpaque(context.getImageData(0, 0, width, height).data)
    ? 'image/jpeg'
    : 'image/png';
  const saved = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, type, JPEG_QUALITY),
  );
  if (!saved) throw new Error('Nothing was saved.');

  // Safari adds EXIF and IPTC blocks of its own to what a canvas saves, and Firefox a private
  // PNG chunk. The server refuses those, so only the blocks the picture needs are kept.
  const bytes = new Uint8Array(await saved.arrayBuffer());
  const copy = readImageBlocks(bytes);
  if (!copy) throw new Error('The saved copy is not an image.');
  const picture = copy.blocks
    .filter((block) => !block.extra)
    .map((block) => bytes.subarray(block.start, block.end));
  return { blob: new Blob(picture, { type: copy.type }), width, height };
}

function isOpaque(rgba: Uint8ClampedArray): boolean {
  for (let alpha = 3; alpha < rgba.length; alpha += 4) if (rgba[alpha] < 255) return false;
  return true;
}
