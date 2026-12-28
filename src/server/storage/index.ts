/**
 * WHERE THE EVENT PHOTOS UPLOADED IN THE ADMIN ARE KEPT.
 *
 * A private store, so a photo that is staged or removed cannot be opened by anyone: a file is
 * reached only through a link made here, and each link stops working after a few minutes. The
 * site build downloads the published ones and serves its own copies.
 *
 * The admin, the site build and the nightly job all go through this file, and nothing else reads
 * the store's settings. Relative imports only: the admin imports it, and there `@/` is its own.
 */
import { r2Store } from './r2';

/** Where to send one file, and how. */
export interface UploadLink {
  method: 'PUT';
  url: string;
  /** To be sent exactly as they are: the link is only good with them. */
  headers: Record<string, string>;
  /** ISO 8601. */
  expiresAt: string;
}

export interface PhotoStore {
  /** What `media.storage` records. */
  name: 'blob' | 'r2';
  /** A link that takes one file of this type and size. A key that has a file takes no other. */
  uploadLink(
    file: { key: string; type: string; size: number },
    expiresAt: Date,
  ): Promise<UploadLink>;
  /** A link that shows the file. */
  viewLink(key: string, expiresAt: Date): Promise<string>;
  /** The whole file, or null when there is none. */
  read(key: string): Promise<Uint8Array | null>;
  /** A key without a file is no error, so a delete can be repeated. */
  delete(keys: string[]): Promise<void>;
}

/** The store, or null when one of its settings is missing: uploads are then switched off. */
export function photoStore(): PhotoStore | null {
  const {
    R2_ENDPOINT: endpoint,
    R2_MEDIA_BUCKET: bucket,
    R2_MEDIA_ACCESS_KEY_ID: accessKeyId,
    R2_MEDIA_SECRET_ACCESS_KEY: secretAccessKey,
  } = process.env;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return r2Store({ endpoint, bucket, accessKeyId, secretAccessKey });
}
