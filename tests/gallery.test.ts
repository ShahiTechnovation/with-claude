import { readdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importRecords, repositoryRecords } from '../db/import';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import { RecordSelectors, isPublic } from '../src/data/selectors';
import { tsRecordSet } from '../src/data/source-ts';
import type { RecordSet } from '../src/data/source';
import type { CommunityEvent, EventPhoto } from '../src/data/types';
import { loadLiveRecords } from '../src/server/directory';
import { galleryRooms } from '../src/server/public/pages';
import { feedEventPhotos } from '../src/data/feed-event-photos';
import { eventSlug } from '../src/server/events/sync';

const record = tsRecordSet();
/** Every photograph in the repository: the record's, then the synced events'. */
const everyPhoto = [
  ...record.events.flatMap((event) => event.photos ?? []),
  ...feedEventPhotos.flatMap((event) => event.photos),
];

// Photos on every event and one event withdrawn, so order and exclusion are tested whatever photos are published.
const everyEventPhotographed: RecordSet = {
  ...record,
  events: record.events.map((event, i) => ({
    ...event,
    status: i === 0 ? 'pending' : event.status,
    photos: [1, 2].map((n) => ({
      src: `events/${event.slug}-${n}.jpg`,
      alt: `${event.title}, frame ${n}`,
    })),
  })),
};

const photo = ({ src, alt }: EventPhoto): EventPhoto => ({ src, alt });
const bySrc = (a: EventPhoto, b: EventPhoto) => a.src.localeCompare(b.src);

describe.each<[string, RecordSet]>([
  ['the record', record],
  ['a record with every event photographed', everyEventPhotographed],
])('the gallery, over %s', (_, rs) => {
  const rooms = new RecordSelectors(rs).photoRecordByEvent();

  it('lists every event photo exactly once, with its alt text', () => {
    const listed = rooms.flatMap((room) => room.plates.map(photo));
    const published = rs.events.filter(isPublic).flatMap((event) => event.photos ?? []);
    expect(listed.sort(bySrc)).toEqual(published.sort(bySrc));
    for (const { src, alt } of listed) expect(alt.trim(), src).not.toBe('');
  });

  it('groups the photos by event, newest event first', () => {
    for (const { event, plates } of rooms) {
      expect(plates.map(photo), event.slug).toEqual(event.photos);
    }
    const slugs = rooms.map(({ event }) => event.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    const dates = rooms.map(({ event }) => event.date);
    expect(dates).toEqual([...dates].sort().reverse());
  });
});

describe('the photograph files', () => {
  it('has the 10 and 11 October, 23 October to 7 November, 14 to 26 November and 6 December rooms photographed', () => {
    for (const slug of [
      'claude-community-workshop',
      'claude-code-impact-lab-october',
      'claude-code-meetup-23-october',
      'claude-for-founders-meetup-25-october',
      'claude-code-workshop-1-november',
      'claude-code-meetup-workshop-3-november',
      'claude-code-workshop-7-november',
      'claude-code-workshop-14-november',
      'claude-meetup-18-november',
      'claude-code-workshop-19-november',
      'claude-for-working-professionals-26-november',
      'claude-for-chartered-accountants-meetup-6-december',
    ])
      expect(
        record.events.find((event) => event.slug === slug)?.photos?.length,
        slug,
      ).toBeGreaterThan(0);
  });

  // In both October rooms the last plate is the one shown widest: 21:9 on /gallery/ (10 Oct's 7
  // plates at three columns, 11 Oct's 26 at two) and full width on the 11 Oct event page (an even
  // count). That plate now shows at its own ratio clamped to [4/3, 2] instead of a fixed 2:1,
  // which only widens the frame; each still keeps every face, so a reorder would bring the cut
  // faces back.
  it('closes the October rooms with the plates whose faces survive the wide tile', () => {
    const last = (slug: string) =>
      record.events.find((event) => event.slug === slug)?.photos?.at(-1)?.src;
    expect(last('claude-community-workshop')).toBe('events/claude-community-workshop-4.jpg');
    expect(last('claude-code-impact-lab-october')).toBe('events/vol14-22.jpg');
  });

  // The 6 December host asked for no CA wording: no Chartered Accountants attended. The title and
  // About are a separate decision; the captions must not repeat it.
  it('captions the 6 December photos without Chartered Accountants or CA wording', () => {
    const photos =
      record.events.find(
        (event) => event.slug === 'claude-for-chartered-accountants-meetup-6-december',
      )?.photos ?? [];
    expect(photos.length).toBeGreaterThan(0);
    for (const { src, alt } of photos) expect(alt, src).not.toMatch(/chartered|\bCAs?\b/i);
  });

  it('keeps every event photo on disk, at most 1600px, with its EXIF and GPS stripped', async () => {
    for (const { src } of everyPhoto) {
      const meta = await sharp(`src/assets/${src}`).metadata();
      expect(Math.max(meta.width!, meta.height!), src).toBeLessThanOrEqual(1600);
      expect(meta.exif, src).toBeUndefined();
      // The phone and camera sources carry XMP as well, which can hold GPS too.
      expect(meta.xmp, src).toBeUndefined();
      // IPTC can carry a by-line, a contact and a location.
      expect(meta.iptc, src).toBeUndefined();
    }
  });

  // The other direction: a photo dropped from the record must take its file with it, or it stays
  // in the public repository and the asset registry with no event showing it.
  it('ships no file the record does not show, and shows no file twice', () => {
    const srcs = everyPhoto.map((photo) => photo.src);
    expect(new Set(srcs).size, 'a photo is listed twice').toBe(srcs.length);
    for (const file of readdirSync('src/assets/events').filter((name) => !name.startsWith('.')))
      expect(srcs, `src/assets/events/${file} is on disk but on no event`).toContain(
        `events/${file}`,
      );
  });
});

describe('the photographs of synced events', () => {
  // Their rows belong to the Luma sync. Listing one in the record as well would make it a
  // hand-added event with a second owner.
  it('names only events the record does not hold', () => {
    const curated = new Set(record.events.map((event) => event.slug));
    for (const { slug } of feedEventPhotos) expect(curated.has(slug), slug).toBe(false);
  });

  // The backfill joins by slug, so the slug has to be the one the sync gives the Luma title.
  it('keys the 12 December workshop by the slug the sync derives from its Luma title', () => {
    expect(
      eventSlug(
        {
          externalId: 'evt-luma',
          title: 'Bhopal | ElevenCreative × Claude Build Workshop',
          startsAt: new Date('2026-12-12T09:30:00Z'),
        },
        new Set(),
      ),
    ).toBe('bhopal-elevencreative-claude-build-workshop');
    expect(feedEventPhotos.map((event) => event.slug)).toContain(
      'bhopal-elevencreative-claude-build-workshop',
    );
  });
});

describe('the gallery the page renders, from a database through the record', () => {
  let db: TestDatabase;

  // A photographed room the host filter drops (see hostedByAniketSahu): it must be left out.
  // `records()` applies that filter to the build's snapshot; `loadLiveRecords()` applies the same
  // predicate to a database read, which is how this reaches it.
  const unhosted: CommunityEvent = {
    ...repositoryRecords.events[0]!,
    id: 'evt-unhosted',
    slug: 'unhosted-room',
    title: 'A room nobody hosted',
    host: {},
    date: '2026-09-25',
    photos: [{ src: 'covers/cover-vol01.jpg', alt: 'A room with no Ambassador on the record' }],
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    await importRecords(db as never, {
      ...repositoryRecords,
      events: [...repositoryRecords.events, unhosted],
    });
  }, 180_000);

  afterAll(async () => {
    await db?.$close();
  });

  it('shows every photograph on the record, and none from a room the host filter leaves out', async () => {
    const ts = new RecordSelectors(record);
    const expected = ts.photoRecordByEvent().map(({ event, plates }) => ({
      slug: event.slug,
      city: ts.cityName(event.citySlug),
      plates: plates.map(({ src, alt, plate }) => ({ src, alt, plate })),
    }));

    const live = galleryRooms(new RecordSelectors(await loadLiveRecords(db as never)));

    expect(
      live.map(({ event, city, plates }) => ({
        slug: event.slug,
        city,
        plates: plates.map(({ src, alt, plate }) => ({ src, alt, plate })),
      })),
    ).toEqual(expected);
    for (const plate of live.flatMap((room) => room.plates)) {
      expect(plate.image, plate.src).toBeTruthy();
    }
  });
});

describe('the /gallery/ page', () => {
  const page = readFileSync('src/pages/gallery.astro', 'utf8');

  it('renders that gallery from the build snapshot, with each photo’s alt text', () => {
    expect(page).not.toMatch(/export const prerender/);
    expect(page).toContain('const rooms = galleryRooms();');
    expect(page).toContain('alt={plate.alt}');
    // Resolved in `galleryRooms`, where a missing file is left out and logged (tests/read-failure.test.ts).
    expect(page).not.toContain('requireAsset');
  });

  it('has no failed state: a read that fails stops the build, as on the homepage', () => {
    expect(page).not.toMatch(/logReadFailure|status = 503|Retry-After|privateCache|publicCache/);
    expect(page).not.toContain('could not be loaded');
  });

  it('heads each event with its name, date and place, and shows photos without captions', () => {
    expect(page).toContain('<h2 class="t-h3 room-title"');
    expect(page).toContain('formatDateCompact(event.date)');
    expect(page).toContain('href={`/events/${event.slug}/`}');
    // The alt text stays on the image for screen readers; nothing is printed under it.
    expect(page).toContain('alt={plate.alt}');
    expect(page).not.toContain('<figcaption');
    // Only the first photo of the first event loads eagerly.
    expect(page).toContain("loading={r === 0 && i === 0 ? 'eager' : 'lazy'}");
  });

  it('never leaves a hole or a part-empty row, and never fills a screen with one photo', () => {
    // The frontmatter packs each room as the dense grid does and widens a photo to close a gap.
    expect(page).toContain('grid-auto-flow: dense;');
    expect(page).toContain('if (fills(base, cols)) return base;');
    // One photo fills the row; two share two equal columns.
    expect(page).toContain('.room-plates > :only-child {');
    expect(page).toContain('.room-plates:has(> li:nth-child(2):last-child) {');
    // A photo widened across the room is a wide banner, not a 3:2 frame the width of the screen.
    expect(page).toMatch(/\.w3-3:not\(\.is-lead\) \.frame \{\s*aspect-ratio: 21 \/ 9;/);
    expect(page).toMatch(/\.w2-2:not\(\.is-lead\) \.frame \{\s*aspect-ratio: 21 \/ 9;/);
    // Sizes follow the spans, so a half-width photo never downloads the full-width file.
    expect(page).toContain("w3 === 3 ? '100vw' : w3 === 2 ? '860px' : '420px'");
    // The 2x2 lead stretches to its two rows like every spanning tile: no 6.6 px step under it
    // at three columns.
    expect(page).toMatch(/:is\(\.h3-2, \.w3-2\) \{\s*align-self: stretch;/);
    expect(page).toMatch(/:is\(\.h3-2, \.w3-2\) :is\(figure, \.frame\) \{\s*height: 100%;/);
  });

  it('gives a portrait a tall tile instead of bars at its sides', () => {
    expect(page).toContain('p.image.height > p.image.width');
    expect(page).toMatch(/\.is-tall \.frame \{\s*aspect-ratio: 3 \/ 4;/);
    expect(page).not.toContain('object-fit: contain');
    // A portrait forced wide takes the banner ratio, not a 3:2 frame.
    expect(page).toContain('.is-tall:not(.h2-2, .w2-2) .frame {');
    expect(page).toContain('.is-tall:not(.h3-2, .w3-2, .w3-3) .frame {');
  });

  it('rests photos in black and white, blooming to colour on hover or focus', () => {
    expect(page).toContain('filter: grayscale(1) brightness(0.92);');
  });

  it('keeps motion inside prefers-reduced-motion and @supports guards', () => {
    expect(page).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*no-preference\)[\s\S]*@supports\s*\(animation-timeline:\s*view\(\)\)/,
    );
    expect(page).toContain('animation-timeline: view()');
    expect(page).toMatch(/transform:\s*translateY\(24px\)/);
    expect(page).toContain('transform: scale(1.04)');
  });
});

// The page's own packer, lifted out of the frontmatter and run over every portrait pattern.
describe('the gallery grid packer', async () => {
  const ts = await import('typescript');
  const page = readFileSync('src/pages/gallery.astro', 'utf8');
  const code = page.slice(page.indexOf('type Span'), page.indexOf('const layout ='));
  const js = ts.transpileModule(`${code}\nexport { fills, pack };`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  type Span = [number, number];
  const { fills, pack } = (await import(`data:text/javascript,${encodeURIComponent(js)}`)) as {
    fills: (spans: Span[], cols: number) => boolean;
    pack: (tall: boolean[], cols: number) => Span[];
  };

  it('closes every room of 3 to 9 photos at two and three columns', () => {
    for (let n = 3; n <= 9; n++) {
      for (let m = 0; m < 1 << n; m += 2) {
        const tall = Array.from({ length: n }, (_, i) => Boolean((m >> i) & 1));
        for (const cols of [2, 3]) {
          const spans = pack(tall, cols);
          expect(fills(spans, cols), `${n} ${m} ${cols}`).toBe(true);
          // A portrait never widens, unless every photo after the lead is one.
          if (!tall.slice(1).every(Boolean))
            tall.forEach((t, i) => t && expect(spans[i][0], `${n} ${m} ${cols} ${i}`).toBe(1));
        }
      }
    }
  });

  it('keeps a lone portrait tall and widens a landscape photo beside it', () => {
    expect(pack([false, false, true, false], 3)).toEqual([
      [2, 2],
      [1, 1],
      [1, 2],
      [2, 1],
    ]);
    expect(pack([false, false, true, false], 2)).toEqual([
      [2, 1],
      [1, 1],
      [1, 2],
      [1, 1],
    ]);
    // A seventh photo alone after the lead block becomes the full-width banner.
    expect(pack(Array(7).fill(false), 3).at(-1)).toEqual([3, 1]);
  });

  // The sweep above stops at nine photos; the record already holds a 26-plate room. layout()
  // packs a room of three or more, with a tall tile for each portrait after the lead.
  it('closes every room on the record at two and three columns', async () => {
    for (const { event, plates } of new RecordSelectors(record).photoRecordByEvent()) {
      if (plates.length < 3) continue;
      const tall = await Promise.all(
        plates.map(async ({ src }, i) => {
          const { width, height } = await sharp(`src/assets/${src}`).metadata();
          return i > 0 && height! > width!;
        }),
      );
      for (const cols of [2, 3])
        expect(fills(pack(tall, cols), cols), `${event.slug} at ${cols} columns`).toBe(true);
    }
  });
});
