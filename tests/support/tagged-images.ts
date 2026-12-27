/**
 * Small pictures for the upload tests, with and without the blocks a camera or an editor adds.
 *
 * sharp writes the EXIF and XMP, so the fixtures do not come from the code under test. IPTC,
 * which sharp does not write, is laid out by hand.
 */
import sharp from 'sharp';

export const FORMATS = ['jpeg', 'png', 'webp'] as const;
export type Format = (typeof FORMATS)[number];

const EXIF = {
  IFD0: { Make: 'TestPhone', Model: 'TestPhone 1' },
  IFD3: {
    GPSLatitudeRef: 'N',
    GPSLatitude: '23/1 15/1 0/1',
    GPSLongitudeRef: 'E',
    GPSLongitude: '77/1 24/1 0/1',
  },
};
const XMP =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="23,15.0N"/></rdf:RDF></x:xmpmeta>';

export interface Picture {
  width?: number;
  height?: number;
  /** See-through except for a red block in the top-left corner. */
  transparent?: boolean;
  /** Fine noise, which compresses badly: for a file of a realistic weight. */
  noisy?: boolean;
  exif?: boolean;
  xmp?: boolean;
  /** The EXIF rotation. The pixels are stored turned, so the picture is upright once applied. */
  orientation?: 6;
}

/** Red in the top-left corner of the upright picture, so a wrong turn shows. */
export async function picture(format: Format, options: Picture = {}): Promise<Buffer> {
  const { width = 80, height = 60 } = options;
  const corner = { width: Math.ceil(width / 4), height: Math.ceil(height / 4) };
  const red = await sharp({ create: { ...corner, channels: 4, background: '#ff0000' } })
    .png()
    .toBuffer();
  const base = options.noisy
    ? { channels: 3 as const, noise: { type: 'gaussian' as const, mean: 128, sigma: 40 } }
    : { channels: 4 as const, background: options.transparent ? '#00000000' : '#3355aa' };
  const upright = await sharp({ create: { width, height, ...base } as sharp.Create })
    .composite([{ input: red, left: 0, top: 0 }])
    .png()
    .toBuffer();

  // Orientation 6 tells the viewer to turn the stored pixels a quarter clockwise.
  let image = sharp(options.orientation ? await sharp(upright).rotate(-90).toBuffer() : upright);
  if (options.exif) image = image.withExif(EXIF);
  if (options.orientation) image = image.withMetadata({ orientation: options.orientation });
  if (options.xmp) image = image.withXmp(XMP);
  if (format === 'jpeg') return image.jpeg({ quality: 95 }).toBuffer();
  if (format === 'png') return image.png().toBuffer();
  return image.webp({ quality: 95 }).toBuffer();
}

/** A JPEG segment: its marker, its length and its content. */
export function jpegSegment(marker: number, content: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(content.length + 2, 2);
  return Buffer.concat([head, content]);
}

/** Photoshop's block, holding one IPTC record: the city. */
export function iptcSegment(city = 'Bhopal'): Buffer {
  const record = Buffer.concat([Buffer.from([0x1c, 2, 90, 0, city.length]), Buffer.from(city)]);
  const head = Buffer.from('Photoshop 3.0\0' + '8BIM' + '\x04\x04' + '\0\0', 'latin1');
  const size = Buffer.alloc(4);
  size.writeUInt32BE(record.length);
  return jpegSegment(0xed, Buffer.concat([head, size, record, Buffer.alloc(record.length % 2)]));
}

/** A PNG chunk. The checksum is left empty: nothing here reads it. */
export function pngChunk(name: string, content: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(content.length);
  return Buffer.concat([length, Buffer.from(name, 'latin1'), content, Buffer.alloc(4)]);
}

/** `file` with `extra` put in at `offset`. */
export function insertAt(file: Buffer, offset: number, extra: Buffer): Buffer {
  return Buffer.concat([file.subarray(0, offset), extra, file.subarray(offset)]);
}
