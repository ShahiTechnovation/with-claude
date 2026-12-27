/**
 * The blocks an image file is made of, and which of them the picture needs.
 *
 * JPEG, PNG and WebP are each a signature followed by labelled blocks. A few hold the
 * picture and its colours. The rest (EXIF, XMP, IPTC, comments, maker notes) describe it,
 * and can say where, when and with what it was taken. The lists below name what a still
 * picture needs, and everything else is `extra`, so a kind of block nobody listed is
 * caught too.
 *
 * `resave-image.ts` drops the extra blocks in the browser, and
 * `src/server/media/check-image.ts` refuses a file that still has one. Both read this
 * file, so the server accepts what the browser step writes.
 *
 * Imports nothing: it runs in the browser, on the server and in the admin.
 */

export type SavedImageType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ImageBlock {
  start: number;
  end: number;
  /** Not needed to draw the picture. */
  extra: boolean;
}

export interface ImageFile {
  type: SavedImageType;
  /** In file order, covering every byte. */
  blocks: ImageBlock[];
}

/** Reads a whole file. `null` when it is not a complete, still JPEG, PNG or WebP. */
export function readImageBlocks(bytes: Uint8Array): ImageFile | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return file('image/jpeg', jpegBlocks(bytes));
  if (ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return file('image/png', pngBlocks(bytes));
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return file('image/webp', webpBlocks(bytes));
  }
  return null;
}

const file = (type: SavedImageType, blocks: ImageBlock[] | null): ImageFile | null =>
  blocks && { type, blocks };

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function jpegBlocks(bytes: Uint8Array): ImageBlock[] | null {
  const blocks: ImageBlock[] = [{ start: 0, end: 2, extra: false }];
  let picture = false;
  let at = 2;
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      // A marker may be padded with any number of 0xff bytes.
      blocks.push({ start: at, end: at + 1, extra: false });
      at += 1;
      continue;
    }
    if (marker === 0xd9) {
      blocks.push({ start: at, end: at + 2, extra: false });
      return picture ? withTail(blocks, at + 2, bytes.length) : null;
    }
    // From here every marker is followed by its length. The ones without one are restart
    // markers, which belong inside a scan, and a second start of image.
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8)) return null;
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    let end = at + 2 + length;
    if (!(length >= 2) || end > bytes.length) return null;
    if (marker === 0xda) {
      picture = true;
      while (end < bytes.length && !startsMarker(bytes, end)) end += 1;
    }
    blocks.push({ start: at, end, extra: marker >= 0xe0 && !isJpegColour(bytes, at) });
    at = end;
  }
  return null;
}

/** In a scan, 0xff followed by 0x00 or a restart marker is still picture data. */
function startsMarker(bytes: Uint8Array, at: number): boolean {
  const next = bytes[at + 1];
  return bytes[at] === 0xff && next !== 0x00 && !(next >= 0xd0 && next <= 0xd7);
}

/** The JFIF header, a colour profile, or Adobe's note on how the colours are stored. */
function isJpegColour(bytes: Uint8Array, at: number): boolean {
  const label = ascii(bytes, at + 4, 12);
  return (
    (bytes[at + 1] === 0xe0 && label.startsWith('JFIF\0')) ||
    (bytes[at + 1] === 0xe2 && label === 'ICC_PROFILE\0') ||
    (bytes[at + 1] === 0xee && label.startsWith('Adobe'))
  );
}

const PNG_PICTURE = new Set('IHDR PLTE tRNS IDAT IEND gAMA cHRM sRGB iCCP cICP pHYs'.split(' '));

function pngBlocks(bytes: Uint8Array): ImageBlock[] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const blocks: ImageBlock[] = [{ start: 0, end: 8, extra: false }];
  let picture = false;
  let at = 8;
  // Each chunk is a length, a name, the data and a 4-byte checksum.
  while (at + 12 <= bytes.length) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) return null;
    const name = ascii(bytes, at + 4, 4);
    blocks.push({ start: at, end, extra: !PNG_PICTURE.has(name) });
    if (name === 'IDAT') picture = true;
    if (name === 'IEND') return picture ? withTail(blocks, end, bytes.length) : null;
    at = end;
  }
  return null;
}

/** An animated WebP keeps its frames in other chunks, so it has no picture here. */
const WEBP_PICTURE = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ICCP']);

function webpBlocks(bytes: Uint8Array): ImageBlock[] | null {
  if (bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = view.getUint32(4, true) + 8;
  if (length > bytes.length) return null;
  const blocks: ImageBlock[] = [{ start: 0, end: 12, extra: false }];
  let picture = false;
  let at = 12;
  // Each chunk is a name, a length and the data, padded to an even number of bytes.
  while (at < length) {
    if (at + 8 > length) return null;
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (end > length) return null;
    const name = ascii(bytes, at, 4);
    blocks.push({ start: at, end, extra: !WEBP_PICTURE.has(name) });
    if (name === 'VP8 ' || name === 'VP8L') picture = true;
    at = end;
  }
  return picture ? withTail(blocks, length, bytes.length) : null;
}

/** Bytes after the end of the picture: another image, a video or anything else. */
function withTail(blocks: ImageBlock[], end: number, length: number): ImageBlock[] {
  return end < length ? [...blocks, { start: end, end: length, extra: true }] : blocks;
}
