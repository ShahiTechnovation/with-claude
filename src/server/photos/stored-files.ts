/**
 * THE UPLOADED PHOTOS A BUILD SHOWS, DOWNLOADED BEFORE IT STARTS.
 *
 * The prebuild calls this with the record it has just read. Afterwards `src/assets/stored/` holds
 * the uploaded photos of that record and nothing else, and the pages use them like any committed
 * photo. The folder is not in git.
 *
 * "Nothing else" matters: the site publishes every file under `src/assets`, whether a page shows
 * it or not, so a file left over from an earlier build would keep a removed photo public.
 *
 * A photo that cannot be downloaded is logged and left out, and the pages show the others. It
 * never stops the build, because a build is also how a removed photo leaves the site.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RecordSet } from '../../data/source';
import { STORED_PHOTOS } from '../../data/source-db';
import { checkImage } from '../media/check-image';
import { photoStore, type PhotoStore } from '../storage';

const AT_ONCE = 8;
/** A store that hangs must not hold up a build that takes a photo off the site. */
const GIVE_UP_AFTER_MS = 2 * 60_000;

export interface StoredFiles {
  /** Downloaded now, or already here from an earlier run on this machine. */
  ready: number;
  /** The paths of the photos this build has to leave out. */
  missing: string[];
}

export async function fetchStoredPhotos(
  records: Pick<RecordSet, 'events'>,
  store: PhotoStore | null = photoStore(),
  assets = 'src/assets',
): Promise<StoredFiles> {
  const paths = [
    ...new Set(records.events.flatMap((event) => (event.photos ?? []).map(({ src }) => src))),
  ].filter((path) => path.startsWith(STORED_PHOTOS));

  const folder = join(assets, STORED_PHOTOS);
  const wanted = new Set(paths.map((path) => join(assets, path)));
  if (existsSync(folder)) {
    for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
      const file = join(entry.parentPath, entry.name);
      if (entry.isFile() && !wanted.has(file)) rmSync(file);
    }
  }

  const missing: string[] = [];
  const giveUpAt = Date.now() + GIVE_UP_AFTER_MS;
  const fetchOne = async (path: string) => {
    const file = join(assets, path);
    if (existsSync(file)) return;
    try {
      if (!store) throw new Error('the storage settings are missing');
      if (Date.now() > giveUpAt) throw new Error('the store took too long');
      const key = path.slice(STORED_PHOTOS.length);
      // Once more before a page loses a photo to one dropped connection.
      const bytes = await store.read(key).catch(() => store.read(key));
      if (!bytes) throw new Error('the store has no such file');
      // A file cut short in transit would stop the build where the pages resize it.
      if (!checkImage(bytes, Infinity).ok) throw new Error('it is not a complete, clean picture');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.part`, bytes);
      renameSync(`${file}.part`, file);
    } catch (error) {
      missing.push(path);
      const reason = error instanceof Error ? error.message : String(error);
      console.error(`[prebuild] photo ${path} is left out of this build: ${reason}`);
    }
  };
  for (let i = 0; i < paths.length; i += AT_ONCE) {
    await Promise.all(paths.slice(i, i + AT_ONCE).map(fetchOne));
  }
  return { ready: paths.length - missing.length, missing };
}
