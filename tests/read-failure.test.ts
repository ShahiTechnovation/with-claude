/**
 * WHAT HAPPENS WHEN A READ FAILS, NOW THAT THE PUBLIC PAGES ARE PREBUILT.
 *
 * Rendered on demand, a page that could not reach its data answered 503 with
 * a "could not load" state (`src/server/public/read-failure.ts`). The public
 * pages are built ahead of time now, so the read happens once, in the
 * prebuild: if it fails the build fails, and the deployment that is live
 * stays live. There is no failed state left to render, and that module is
 * gone.
 *
 * One bad record must still not stop a build. A photograph the database lists
 * and the bundle has no file for is left out and logged, on every page that
 * shows photographs.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { RecordSelectors } from '../src/data/selectors';
import { tsRecordSet } from '../src/data/source-ts';
import { galleryRooms } from '../src/server/public/pages';

// Whitespace-normalised, so a prettier wrap does not break the pins.
const source = (path: string) => readFileSync(path, 'utf8').replace(/\s+/g, ' ');

describe('a failed read', () => {
  it('fails the prebuild, so the build stops and the live deployment stays', () => {
    const prebuild = source('db/snapshot.ts');
    expect(prebuild).toMatch(
      /takeSnapshot\(\)\.catch\(\(error\) => \{ console\.error\('\[prebuild\] failed:'[^}]*process\.exit\(1\); \}\);/,
    );
    // Both sections are read before anything is written, so a failure leaves no half snapshot.
    expect(prebuild).toMatch(
      /const recordSet = await loadRecordSet\(db\); const directory = await loadDirectory\(db, recordSet\);[\s\S]*writeFileSync\(SNAPSHOT_PATH/,
    );
  });

  it('has no 503 state left on any public page, and no module that classified one', () => {
    expect(existsSync('src/server/public/read-failure.ts')).toBe(false);
    const pages = readdirSync('src/pages', { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(astro|ts)$/.test(file) && !/^(api|me)[\\/]/.test(file))
      .map((file) => join('src/pages', file));
    expect(pages.length).toBeGreaterThan(20);
    for (const page of pages) {
      expect(source(page), page).not.toMatch(
        /read-failure|logReadFailure|status = 503|Retry-After/,
      );
    }
  });
});

describe('the pages that meet a photograph with no file', () => {
  it('/gallery/ leaves the photo out, logs its path and event, and keeps the rest of the room', () => {
    const record = tsRecordSet();
    const photographed = record.events.find((event) => (event.photos?.length ?? 0) > 1)!;
    const missing = 'events/not-on-disk.jpg';
    const selectors = new RecordSelectors({
      ...record,
      events: record.events.map((event) =>
        event === photographed
          ? { ...event, photos: [{ src: missing, alt: 'A file nobody shipped' }, ...event.photos!] }
          : event,
      ),
    });

    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const rooms = galleryRooms(selectors);
      const room = rooms.find(({ event }) => event.slug === photographed.slug)!;
      expect(room.plates.map((plate) => plate.src)).toEqual(
        photographed.photos!.map((photo) => photo.src),
      );
      for (const plate of rooms.flatMap((r) => r.plates)) expect(plate.image).toBeTruthy();
      expect(errors).toHaveBeenCalledExactlyOnceWith(
        `[gallery] photo ${missing} from ${photographed.slug} is in the database but not in src/assets; left out`,
      );
    } finally {
      errors.mockRestore();
    }
  });

  it('/gallery/ drops a room whose every photo is missing, instead of an empty heading', () => {
    const record = tsRecordSet();
    const photographed = record.events.find((event) => event.photos?.length)!;
    const selectors = new RecordSelectors({
      ...record,
      events: record.events.map((event) =>
        event === photographed
          ? { ...event, photos: [{ src: 'events/gone.jpg', alt: 'Gone' }] }
          : event,
      ),
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(galleryRooms(selectors).map(({ event }) => event.slug)).not.toContain(
        photographed.slug,
      );
    } finally {
      errors.mockRestore();
    }
  });

  it('/gallery/ resolves its photos there, never with the lookup that throws', () => {
    expect(source('src/pages/gallery.astro')).toContain('const rooms = galleryRooms();');
    expect(source('src/pages/gallery.astro')).not.toContain('requireAsset');
    expect(source('src/server/public/pages.ts')).not.toContain('requireAsset');
  });

  // The story strip is on /builders/ and /stories/. It used the lookup that throws, so one such
  // row failed the build, and with it every later change and takedown.
  it.each([
    'src/components/home/PhotoStrip.astro',
    'src/pages/index.astro',
    'src/components/StoryStrip.astro',
  ])('%s leaves the photo out and logs its path and event', (file) => {
    expect(source(file)).toMatch(
      /console\.error\( ?`\[(home|story strip)\] photo \$\{p\.src\} from \$\{(p\.)?event\.slug\} is in the database but not in src\/assets;/,
    );
  });

  it('no page or component can resolve a photo with a lookup that throws: there is none', () => {
    const sources = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(astro|ts|tsx)$/.test(file))
      .map((file) => join('src', file));
    expect(sources.length).toBeGreaterThan(100);
    expect(sources.filter((file) => readFileSync(file, 'utf8').includes('requireAsset'))).toEqual(
      [],
    );
  });
});
