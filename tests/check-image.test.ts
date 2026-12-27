/**
 * WHAT MAY BE STORED: the server's check on an uploaded photo (`checkImage`).
 *
 * The browser re-saves a photo before it uploads it, but a browser can be told to do anything.
 * This check reads the stored bytes, and refuses a file that is not a JPEG, PNG or WebP, is
 * too big, or carries anything besides the picture.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { checkImage } from '../src/server/media/check-image';
import {
  FORMATS,
  insertAt,
  iptcSegment,
  jpegSegment,
  picture,
  pngChunk,
  type Format,
} from './support/tagged-images';

const MAX = 5 * 1024 * 1024;
const refused = (reason: string) => ({ ok: false, reason });

describe.each(FORMATS)('a %s', (format) => {
  const type = `image/${format}`;
  let clean: Buffer;
  beforeAll(async () => {
    clean = await picture(format);
  });

  it('passes when it holds the picture and nothing else', () => {
    expect(checkImage(clean, MAX)).toEqual({ ok: true, type });
  });

  it('passes with a colour profile', async () => {
    const wide = await sharp(clean).withIccProfile('p3')[format]().toBuffer();
    expect((await sharp(wide).metadata()).icc, 'the fixture has a profile').toBeDefined();
    expect(checkImage(wide, MAX)).toEqual({ ok: true, type });
  });

  it('is refused with an EXIF block', async () => {
    const tagged = await picture(format, { exif: true });
    expect((await sharp(tagged).metadata()).exif, 'the fixture has EXIF').toBeDefined();
    expect(checkImage(tagged, MAX)).toEqual(refused('metadata'));
  });

  it('is refused with an XMP block', async () => {
    const tagged = await picture(format, { xmp: true });
    expect((await sharp(tagged).metadata()).xmp, 'the fixture has XMP').toBeDefined();
    expect(checkImage(tagged, MAX)).toEqual(refused('metadata'));
  });

  it('is refused when another file is stuck to its end', async () => {
    const second = await picture('jpeg', { exif: true });
    expect(checkImage(Buffer.concat([clean, second]), MAX)).toEqual(refused('metadata'));
    expect(checkImage(Buffer.concat([clean, Buffer.from([0])]), MAX)).toEqual(refused('metadata'));
  });

  it('is refused wherever it is cut short', () => {
    for (let length = 0; length < clean.length; length += 1) {
      expect(checkImage(clean.subarray(0, length), MAX), `${length} bytes`).toEqual(
        refused('type'),
      );
    }
  });

  it('is refused above the size cap, and not at it', () => {
    expect(checkImage(clean, clean.length)).toEqual({ ok: true, type });
    expect(checkImage(clean, clean.length - 1)).toEqual(refused('size'));
  });
});

describe('metadata that is not at the start of the file', () => {
  it('is found in a WebP, which keeps it after the picture', async () => {
    const tagged = await picture('webp', { width: 900, height: 700, noisy: true, exif: true });
    expect(tagged.lastIndexOf('EXIF'), 'past the first 64 KB').toBeGreaterThan(64 * 1024);
    expect(checkImage(tagged, MAX)).toEqual(refused('metadata'));
  });

  it('is found in a PNG after the picture', async () => {
    const clean = await picture('png');
    const end = clean.lastIndexOf('IEND') - 4;
    for (const chunk of ['eXIf', 'iTXt', 'zTXt', 'tEXt', 'tIME']) {
      const tagged = insertAt(clean, end, pngChunk(chunk, Buffer.from('Location\0Bhopal')));
      expect(checkImage(tagged, MAX), chunk).toEqual(refused('metadata'));
    }
  });

  it('is found in a JPEG between two scans', async () => {
    const clean = await sharp(await picture('jpeg'))
      .jpeg({ progressive: true })
      .toBuffer();
    expect(checkImage(clean, MAX)).toEqual({ ok: true, type: 'image/jpeg' });
    const scans = [...clean.keys()].filter((i) => clean[i] === 0xff && clean[i + 1] === 0xda);
    expect(scans.length, 'the fixture has several scans').toBeGreaterThan(2);
    const exif = jpegSegment(0xe1, Buffer.from('Exif\0\0MM\0*'));
    expect(checkImage(insertAt(clean, scans[2], exif), MAX)).toEqual(refused('metadata'));
  });
});

describe('the other places a JPEG keeps details', () => {
  const cases: [string, Buffer][] = [
    ['IPTC', iptcSegment()],
    ['a comment', jpegSegment(0xfe, Buffer.from('Bhopal'))],
    ['a table of further pictures', jpegSegment(0xe2, Buffer.from('MPF\0'))],
    ['a content credential', jpegSegment(0xeb, Buffer.from('JP'))],
    ['a thumbnail', jpegSegment(0xe0, Buffer.from('JFXX\0'))],
  ];
  it.each(cases)('is refused with %s', async (_name, segment) => {
    const clean = await picture('jpeg');
    expect(checkImage(insertAt(clean, 2, segment), MAX)).toEqual(refused('metadata'));
  });
});

describe('a file of another kind', () => {
  it('is refused, whatever it is called', async () => {
    const still = sharp(await picture('png'));
    const frames = { width: 8, height: 16, channels: 3 as const, pageHeight: 8 };
    const animated = await sharp(Buffer.alloc(8 * 16 * 3, 90).fill(200, 0, 192), { raw: frames })
      .webp({ loop: 0, delay: [100, 100] })
      .toBuffer();
    expect(animated.includes('ANMF'), 'the fixture is animated').toBe(true);
    const files: Record<string, Uint8Array> = {
      gif: await still.clone().gif().toBuffer(),
      avif: await still.clone().avif().toBuffer(),
      'an animated WebP': animated,
      svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'),
      html: Buffer.from('<!doctype html><script>1</script>'),
      nothing: new Uint8Array(),
      'a JPEG with no picture in it': Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    };
    for (const [name, bytes] of Object.entries(files)) {
      expect(checkImage(bytes, MAX), name).toEqual(refused('type'));
    }
  });

  it('is not trusted by its first bytes', async () => {
    const start: Record<Format, number> = { jpeg: 3, png: 8, webp: 12 };
    for (const format of FORMATS) {
      const head = (await picture(format)).subarray(0, start[format]);
      const page = Buffer.concat([head, Buffer.from('<script>1</script>'.repeat(20))]);
      expect(checkImage(page, MAX), format).toEqual(refused('type'));
    }
  });
});
