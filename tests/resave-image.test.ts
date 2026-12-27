/**
 * THE BROWSER STEP BEFORE A PHOTO UPLOAD (`resaveImage`), and the member upload that uses it.
 *
 * Runs on a stand-in for the browser's canvas (tests/support/browser-canvas.ts). What it
 * writes is judged by the server's own check, because the two have to agree: a copy the server
 * refuses is a member who cannot upload.
 */
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('@vercel/blob/client', () => ({ upload: sent.upload }));

import { uploadImage, MAX_IMAGE_BYTES, UploadProblem } from '../src/components/react/upload-image';
import type { AccountApi } from '../src/components/react/account-context';
import { MAX_EDGE, resaveImage, UnreadableImageError } from '../src/lib/resave-image';
import { checkImage } from '../src/server/media/check-image';
import { stubBrowserCanvas } from './support/browser-canvas';
import { FORMATS, picture, type Format, type Picture } from './support/tagged-images';

const MAX = 5 * 1024 * 1024;

async function photo(format: Format, options: Picture = {}, name = 'photo'): Promise<File> {
  const bytes = new Uint8Array(await picture(format, options));
  return new File([bytes], `${name}.${format}`, { type: `image/${format}` });
}
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

async function pixel(blob: Blob, x: number, y: number): Promise<number[]> {
  const at = { left: x, top: y, width: 1, height: 1 };
  return [
    ...(await sharp(await bytesOf(blob))
      .ensureAlpha()
      .extract(at)
      .raw()
      .toBuffer()),
  ];
}
const isRed = ([r, g, b]: number[]) => r > 200 && g < 60 && b < 60;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sent.upload.mockReset();
});

describe.each([
  ['most browsers', false],
  ['Safari, which writes blocks of its own', true],
])('in %s', (_name, safari) => {
  beforeEach(() => stubBrowserCanvas({ safari }));

  it.each(FORMATS)('a tagged %s comes out as a copy the server accepts', async (format) => {
    const original = await photo(format, { exif: true, xmp: true });
    expect(checkImage(await bytesOf(original), MAX)).toEqual({ ok: false, reason: 'metadata' });
    const { blob } = await resaveImage(original, MAX);
    expect(blob.type).toBe('image/jpeg');
    expect(checkImage(await bytesOf(blob), MAX)).toEqual({ ok: true, type: 'image/jpeg' });
  });

  it.each(['png', 'webp'] as const)('a see-through %s stays see-through', async (format) => {
    const original = await photo(format, { transparent: true, exif: true });
    const { blob, width, height } = await resaveImage(original, MAX);
    expect(blob.type).toBe('image/png');
    expect(checkImage(await bytesOf(blob), MAX)).toEqual({ ok: true, type: 'image/png' });
    expect((await pixel(blob, width - 1, height - 1))[3], 'the background').toBe(0);
    expect(isRed(await pixel(blob, 2, 2)), 'the picture').toBe(true);
  });
});

describe('the copy', () => {
  beforeEach(() => stubBrowserCanvas());

  it.each(FORMATS)('of a %s is the right way up', async (format) => {
    const sideways = await photo(format, { width: 60, height: 80, orientation: 6 });
    const stored = await sharp(await bytesOf(sideways)).metadata();
    expect([stored.width, stored.height], 'the fixture is stored turned').toEqual([80, 60]);
    const { blob, width, height } = await resaveImage(sideways, MAX);
    expect([width, height]).toEqual([60, 80]);
    const saved = await sharp(await bytesOf(blob)).metadata();
    expect([saved.width, saved.height]).toEqual([60, 80]);
    expect(isRed(await pixel(blob, 2, 2))).toBe(true);
  });

  it('is at most MAX_EDGE on its longer side, and a small picture keeps its size', async () => {
    expect(MAX_EDGE).toBe(1600);
    const size = async (width: number, height: number) => {
      const copy = await resaveImage(await photo('jpeg', { width, height }), MAX);
      return [copy.width, copy.height];
    };
    expect(await size(3200, 2400)).toEqual([1600, 1200]);
    expect(await size(1000, 4000)).toEqual([400, 1600]);
    expect(await size(300, 200)).toEqual([300, 200]);
    expect(await size(4000, 1)).toEqual([1600, 1]);
  });

  it('is shrunk further when it is still over the caller’s cap', async () => {
    const original = await photo('png', { width: 1600, height: 1200, noisy: true });
    const full = await resaveImage(original, MAX);
    expect([full.width, full.height]).toEqual([1600, 1200]);
    const cap = Math.round(full.blob.size / 2);
    const smaller = await resaveImage(original, cap);
    expect(smaller.blob.size).toBeLessThanOrEqual(cap);
    expect(smaller.width).toBeLessThan(1600);
    expect(smaller.width / smaller.height).toBeCloseTo(4 / 3, 1);
    await expect(resaveImage(original, 100)).rejects.toBeInstanceOf(UnreadableImageError);
  });

  it('is not made from a file the browser cannot open', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const file = new File(['not a picture'], 'x.heic', { type: 'image/heic' });
    await expect(resaveImage(file, MAX)).rejects.toBeInstanceOf(UnreadableImageError);
    expect(revoke, 'the file is let go of').toHaveBeenCalledOnce();
  });
});

describe('uploadImage', () => {
  const confirm = vi.fn(async () => Response.json({ mediaId: 'media-1' }));
  const account = { fetch: confirm, authHeaders: async () => ({}) } as unknown as AccountApi;
  const target = { purpose: 'avatar', prefix: 'avatars/me/', alt: 'Me' } as const;
  beforeEach(() => {
    stubBrowserCanvas({ safari: true });
    confirm.mockClear();
    sent.upload.mockResolvedValue({ url: 'https://store.example/avatars/me/x.jpg' });
  });

  it.each(FORMATS)('sends the copy of a %s, never the file that was picked', async (format) => {
    const original = await photo(format, { exif: true, xmp: true }, 'IMG 0042');
    expect((await uploadImage(account, original, target)).mediaId).toBe('media-1');
    expect(sent.upload).toHaveBeenCalledOnce();
    const [path, body, options] = sent.upload.mock.calls[0];
    expect(path).toBe('avatars/me/img-0042.jpg');
    expect(options.contentType).toBe('image/jpeg');
    expect(body).not.toBe(original);
    expect(checkImage(await bytesOf(body), MAX)).toEqual({ ok: true, type: 'image/jpeg' });
  });

  it('names a see-through copy as the PNG it is', async () => {
    await uploadImage(account, await photo('webp', { transparent: true }, 'logo.v2'), target);
    const [path, , options] = sent.upload.mock.calls[0];
    expect([path, options.contentType]).toEqual(['avatars/me/logo.v2.png', 'image/png']);
  });

  it('asks for a JPEG when the browser cannot open the picture', async () => {
    const files = [
      // Browsers that do not know HEIC may give it no type at all.
      new File(['x'], 'IMG_0001.HEIC', { type: '' }),
      new File(['x'], 'IMG_0001.heic', { type: 'image/heic' }),
      new File(['x'], 'broken.jpg', { type: 'image/jpeg' }),
    ];
    for (const file of files) {
      const failed = await uploadImage(account, file, target).catch((error) => error);
      expect(failed, file.name).toBeInstanceOf(UploadProblem);
      expect(failed.message).toBe(
        'This browser could not open that image. Save it as a JPEG and try again.',
      );
    }
    expect(sent.upload).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('still refuses other kinds of file, and files over the cap, before opening them', async () => {
    const svg = new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' });
    await expect(uploadImage(account, svg, target)).rejects.toThrow('Choose a JPEG, PNG');
    const heavy = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'x.jpg', { type: 'image/jpeg' });
    await expect(uploadImage(account, heavy, target)).rejects.toThrow('larger than 5 MB');
    expect(sent.upload).not.toHaveBeenCalled();
  });
});
