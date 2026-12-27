/**
 * The part of a browser that `resaveImage` uses, for tests: an `<img>` that opens a file and a
 * `<canvas>` that saves it, with sharp doing the decoding and the encoding.
 *
 * It copies what Chrome, Firefox and Safari were each seen to do:
 *
 *   · an image is drawn the right way up, and its natural size is the upright one
 *   · a canvas starts see-through, and a JPEG saved from it turns see-through parts black
 *   · a file the browser cannot open rejects in `decode()`
 *   · Safari puts EXIF and IPTC blocks of its own into what a canvas saves (`safari`)
 */
import { resolveObjectURL } from 'node:buffer';
import sharp from 'sharp';
import { vi } from 'vitest';
import { insertAt, iptcSegment } from './tagged-images';

type Pixels = { data: Uint8ClampedArray; width: number; height: number };

class FakeImage {
  src = '';
  naturalWidth = 0;
  naturalHeight = 0;
  pixels!: Pixels;

  async decode() {
    const file = resolveObjectURL(this.src);
    if (!file) throw new Error('The object URL was already revoked.');
    const { data, info } = await sharp(Buffer.from(await file.arrayBuffer()))
      .rotate()
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    this.naturalWidth = info.width;
    this.naturalHeight = info.height;
    this.pixels = {
      data: new Uint8ClampedArray(data),
      width: info.width,
      height: info.height,
    };
  }
}

/** Every second pixel of a half-size copy, and so on. Good enough to see where things ended up. */
function scaled(from: Pixels, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const row = Math.floor((y * from.height) / height) * from.width;
    for (let x = 0; x < width; x += 1) {
      const at = (row + Math.floor((x * from.width) / width)) * 4;
      out.set(from.data.subarray(at, at + 4), (y * width + x) * 4);
    }
  }
  return out;
}

function fakeCanvas(safari: boolean) {
  const canvas = {
    width: 300,
    height: 150,
    pixels: new Uint8ClampedArray(),
    getContext: () => ({
      imageSmoothingQuality: 'low',
      drawImage(image: FakeImage, _x: number, _y: number, width: number, height: number) {
        canvas.pixels = scaled(image.pixels, width, height);
      },
      getImageData: () => ({ data: canvas.pixels }),
    }),
    async toBlob(done: (blob: Blob | null) => void, type: string, quality: number) {
      const raw = { width: canvas.width, height: canvas.height, channels: 4 as const };
      let image = sharp(Buffer.from(canvas.pixels), { raw });
      if (safari) image = image.withExif({ IFD0: { Orientation: '1' } });
      let file =
        type === 'image/png'
          ? await image.png().toBuffer()
          : await image
              .flatten({ background: '#000000' })
              .jpeg({ quality: Math.round(quality * 100) })
              .toBuffer();
      if (safari && type === 'image/jpeg') file = insertAt(file, 2, iptcSegment());
      done(new Blob([new Uint8Array(file)], { type }));
    },
  };
  return canvas;
}

/** Undo with `vi.unstubAllGlobals()`. */
export function stubBrowserCanvas({ safari = false } = {}) {
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal('document', { createElement: () => fakeCanvas(safari) });
}
