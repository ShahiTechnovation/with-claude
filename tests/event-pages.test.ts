/**
 * THE EVENT PAGES.
 *
 * Split out of `directory-release-fixes.test.ts` with its assertions unchanged; batch 006 added the
 * offer, host-line, missing-photo and photo-framing checks.
 */
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommunityEvent } from '../src/data/types';
import { tsRecordSet } from '../src/data/source-ts';
import { relativeDay } from '../src/lib/datetime';

describe('the event pages', () => {
  /**
   * The event page is built ahead of time. Its projects come from the
   * prebuild's snapshot, where a read that fails stops the build: so the page
   * has no "could not load" state, reads no request and sets no cache header.
   */
  it('is built ahead of time, one page per public event, with its projects from the snapshot', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8').replace(/\r\n/g, '\n');
    expect(page).not.toMatch(/export const prerender/);
    expect(page).toContain(
      'return publicPaths().events.map(({ slug }) => ({ params: { slug } }));',
    );
    // The page reads its projects, photos and write-ups from one helper (batch 037), which reads
    // the projects from the snapshot's directory.
    expect(page).toContain(
      'const { photos, projects: built, written } = eventContents(event, selectors);',
    );
    expect(readFileSync('src/server/public/event-contents.ts', 'utf8')).toContain(
      'const projects = directory().events[event.id] ?? { items: [], total: 0 };',
    );
    expect(page).not.toMatch(
      /projectsFailed|logReadFailure|privateCache|publicCache|Astro\.(request|response|rewrite)/,
    );
    // The snapshot holds the twelve the page may show, and the true count beside them.
    expect(readFileSync('db/snapshot.ts', 'utf8')).toMatch(
      /const EVENT_PAGE_PROJECTS = 12;[\s\S]*publicProjectsForEvent\(db, id, EVENT_PAGE_PROJECTS\),\s*publicProjectCountForEvent\(db, id\),/,
    );
  });

  it('the head and the homepage feature describe free entry the same way', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    const feature = readFileSync('src/components/EventFeature.astro', 'utf8');
    expect(feature).toContain("'free, with approval'");
    expect(page).toContain("event.free ? 'Free, with approval' : 'Ticketed'");
  });

  it('a room that is over drops the entry terms from its head and keeps only its venue', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    expect(page).toMatch(/const entry = isForthcoming\(event\)\s*\?/);
    expect(page).toMatch(/: venue\s*\?\s*`At \$\{venue\}\.`\s*:\s*'';/);
  });

  it('the joint after the projects cards is trimmed on both sides, so no empty band opens', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    expect(page).toMatch(
      /:global\(#projects:has\(\.pgrid\):has\(\+ #more\)\) \{\s*padding-bottom: calc\(var\(--section-y\) \* 0\.75\);/,
    );
    expect(page).toMatch(
      /:global\(#projects:has\(\.pgrid\) \+ #more\) \{\s*padding-top: calc\(var\(--section-y\) \* 0\.75\);/,
    );
  });

  /** Past, cancelled and registration-closed rooms declare no offer; a sold-out one is "SoldOut". */
  it('declares a ticket offer only while the room is ahead and taking registrations', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    expect(page).toMatch(
      /\.\.\.\(event\.registrationUrl && isForthcoming\(event\) && lifecycle !== 'registration-closed'\s*\?\s*\{\s*offers:/,
    );
    expect(page).toMatch(/lifecycle === 'sold-out'\s*\?\s*'https:\/\/schema\.org\/SoldOut'/);
  });

  it('names the host once: the "Hosted by" heading is not repeated in its sentence', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    expect(page).toContain('{[<a href={hostHref}>{ambassador.name}</a>, hostTail]}');
    expect(page).not.toContain("'Hosted by ',");
  });

  /** One photo row without its file (applied before the deploy, or a file since dropped) is not a 500. */
  // As on /gallery/: the alt text stays on the image for screen readers, and nothing is printed
  // under it (Vishal, 15 Dec 2026).
  it('shows the photos without captions', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    expect(page).toContain('alt={photo.alt}');
    expect(page).not.toContain('<figcaption');
  });

  it('leaves out a photo whose file is missing, and logs it, instead of failing the page', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    // Since batch 037 the guard lives in the helper the page reads its photos from.
    const helper = readFileSync('src/server/public/event-contents.ts', 'utf8');
    expect(page).not.toContain('requireAsset');
    expect(helper).not.toContain('requireAsset');
    expect(helper).toMatch(/const photos = \(event\.photos \?\? \[\]\)\.flatMap\(\(photo\) => \{/);
    expect(helper).toContain('const image = asset(photo.src);');
    expect(helper).toContain(
      '`[event ${event.slug}] photo ${photo.src} is in the database but not in src/assets; left out`',
    );
    // The template renders that list, never the raw rows.
    const template = page.slice(page.indexOf('\n---\n', 3));
    expect(template).not.toContain('event.photos');
    expect(template).toContain('{photos.map((photo, i) => (');
    expect(template).toContain('src={photo.image}');
  });

  /**
   * A portrait is clamped up to the 4:3 floor, where a centred crop would still cut heads off;
   * `galleryStyle` writes the inline `object-position` that keeps it high, and landscapes get
   * none. The exact returned template is asserted in `event-gallery.test.ts`.
   */
  it('frames an upright photo high, and leaves landscape photos centred', async () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    expect(page).toContain('const photoStyle = ({ width, height }: ImageMetadata, src: string) =>');
    expect(page).toContain('galleryStyle(width, height, src, framing);');
    expect(page).toContain('style={photoStyle(photo.image, photo.src)}');
    // Every framing key is an upright photo on the record, or it would never apply. An empty map is fine.
    const start = page.indexOf('const framing');
    expect(start, 'the framing map moved').toBeGreaterThan(-1);
    const keys = [...page.slice(start, page.indexOf('};', start)).matchAll(/'([^']+)':/g)].map(
      (m) => m[1]!,
    );
    const onRecord = new Set(
      tsRecordSet()
        .events.flatMap((event) => event.photos ?? [])
        .map((photo) => photo.src),
    );
    for (const key of keys) {
      expect(onRecord.has(key), `${key} is not a photo on the record`).toBe(true);
      const { width = 0, height = 0 } = await sharp(`src/assets/${key}`).metadata();
      expect(height, key).toBeGreaterThan(width);
    }
  });

  it('/events/ loads its next-event plate eagerly: it is the largest paint there', () => {
    const page = readFileSync('src/pages/events/index.astro', 'utf8');
    expect(page).toMatch(/<EventFeature [^>]*\bpriority \/>/);
  });

  it('the event archive sorts by date, not by the order its caller passed', () => {
    const archive = readFileSync('src/components/EventArchive.astro', 'utf8');
    const sort = /function sortEvents[\s\S]*?\n}/.exec(archive)?.[0] ?? '';
    expect(sort).not.toContain('.reverse()');
    expect(sort).toContain('b.date.localeCompare(a.date)');
    expect(sort).toContain('a.date.localeCompare(b.date)');
  });

  it('an event row with no plate draws no empty tile: the typographic kit plate fills it', () => {
    const record = readFileSync('src/components/EventRecord.astro', 'utf8');
    expect(record).not.toMatch(/<span class="erow-plate"/);
    expect(record).toMatch(
      /\{row\.plate \? \(\s*<Image\s+class="erow-plate"[\s\S]*?\) : \(\s*row\.kit && <KitPlate class="erow-plate" /,
    );
    expect(record).toContain('kit: plate ? undefined : kitPlateText(event,');
  });
});

/**
 * A prebuilt page says "Upcoming, in 3 days" as of its build. `event-clock.ts`
 * corrects the label, the day count and the Register button from the
 * visitor's clock, with the functions the build used. It runs here against a
 * small stand-in for the two pieces of markup that carry the hooks.
 */
describe('the event clock', () => {
  type Hook = 'label' | 'when' | 'chip' | 'register';
  const SELECTOR: Record<string, Hook> = {
    '[data-clock-label]': 'label',
    '[data-clock-when]': 'when',
    '[data-clock-chip]': 'chip',
    '[data-clock-register]': 'register',
  };

  /** One `[data-event-clock]` root: the event page's head (`pip`) or the home feature (`chip`). */
  function root(dataset: Record<string, string>, hooks: Hook[], pip = false) {
    const removed: Hook[] = [];
    const elements = Object.fromEntries(
      hooks.map((hook) => [
        hook,
        {
          textContent: 'as built',
          className: pip && hook === 'label' ? 'pip pip-next' : '',
          classList: { contains: (name: string) => pip && hook === 'label' && name === 'pip' },
          remove: () => removed.push(hook),
        },
      ]),
    );
    return {
      dataset,
      elements,
      removed,
      querySelector: (selector: string) => elements[SELECTOR[selector]!] ?? null,
    };
  }

  async function run(now: string, roots: ReturnType<typeof root>[]) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    vi.stubGlobal('document', { querySelectorAll: () => roots });
    vi.resetModules();
    await import('../src/scripts/event-clock');
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // 6 December 2026, 10:00 to 17:00 IST.
  const event = { date: '2026-12-06', start: '10:00', end: '17:00' };
  const date = event.date as CommunityEvent['date'];

  it("counts the days from the visitor's clock, not from the build", async () => {
    const page = root(event, ['label', 'when', 'register'], true);
    const feature = root(event, ['chip', 'register']);
    await run('2026-12-03T12:00:00+05:30', [page, feature]);

    expect(page.elements.label!.textContent).toBe('Upcoming');
    expect(page.elements.label!.className).toBe('pip pip-next');
    expect(page.elements.when!.textContent).toBe('in 3 days');
    expect(feature.elements.chip!.textContent).toBe('In 3 days');
    expect([...page.removed, ...feature.removed]).toEqual([]);
    expect(page.elements.when!.textContent).toBe(
      relativeDay(date, new Date('2026-12-03T12:00:00+05:30')),
    );
  });

  it('says "Happening now" during the event and keeps Register', async () => {
    const page = root(event, ['label', 'when', 'register'], true);
    const feature = root(event, ['chip', 'register']);
    await run('2026-12-06T12:00:00+05:30', [page, feature]);

    expect(page.elements.label!.textContent).toBe('Happening now');
    expect(page.elements.label!.className).toBe('pip pip-live');
    // The page read "Happening now today": the label already says which day it is.
    expect(page.removed).toEqual(['when']);
    expect(feature.elements.chip!.textContent).toBe('Happening now');
    expect(feature.removed).toEqual([]);
  });

  it('says "Today" on the morning of the event, once', async () => {
    const page = root(event, ['label', 'when', 'register'], true);
    const feature = root(event, ['chip', 'register']);
    await run('2026-12-06T08:00:00+05:30', [page, feature]);

    expect(page.elements.label!.textContent).toBe('Today');
    expect(page.removed).toEqual(['when']);
    expect(feature.elements.chip!.textContent).toBe('Today');
    expect(feature.removed).toEqual([]);

    // The build does the same: a page built on the day prints no relative day.
    expect(readFileSync('src/pages/events/[slug].astro', 'utf8')).toContain(
      "{lifecycle !== 'cancelled' && !labelSaysToday(lifecycle) && (",
    );
  });

  it('says "Past" after the event and takes Register away, on its page and on the home feature', async () => {
    const page = root(event, ['label', 'when', 'register'], true);
    const feature = root(event, ['chip', 'register']);
    await run('2026-12-06T17:00:00+05:30', [page, feature]);

    expect(page.elements.label!.textContent).toBe('Past');
    expect(page.elements.label!.className).toBe('pip pip-archive');
    expect(page.removed.sort()).toEqual(['register', 'when']);
    expect(feature.elements.chip!.textContent).toBe('Past');
    expect(feature.removed).toEqual(['register']);
  });

  it('gives an event with no end time two hours, as the build does', async () => {
    const open = root({ date: event.date, start: event.start }, ['label'], true);
    await run('2026-12-06T11:59:00+05:30', [open]);
    expect(open.elements.label!.textContent).toBe('Happening now');

    const over = root({ date: event.date, start: event.start }, ['label'], true);
    await run('2026-12-06T12:00:00+05:30', [over]);
    expect(over.elements.label!.textContent).toBe('Past');
  });

  it('never turns a cancelled event into "Past", and takes Register away from a sold-out one', async () => {
    const cancelled = root({ ...event, override: 'cancelled' }, ['label', 'register'], true);
    const soldOut = root({ ...event, override: 'sold-out' }, ['chip', 'register']);
    await run('2026-12-09T12:00:00+05:30', [cancelled]);
    expect(cancelled.elements.label!.textContent).toBe('Cancelled');
    expect(cancelled.elements.label!.className).toBe('pip pip-closed');

    await run('2026-12-03T12:00:00+05:30', [soldOut]);
    expect(soldOut.elements.chip!.textContent).toBe('Sold out');
    expect(soldOut.removed).toEqual(['register']);
  });

  it('takes Register away from a sold-out or closed event while it is running', async () => {
    for (const override of ['sold-out', 'registration-closed']) {
      const page = root({ ...event, override }, ['label', 'register'], true);
      const feature = root({ ...event, override }, ['chip', 'register']);
      await run('2026-12-06T12:00:00+05:30', [page, feature]);
      expect(page.elements.label!.textContent, override).toBe('Happening now');
      expect(page.removed, override).toEqual(['register']);
      expect(feature.removed, override).toEqual(['register']);
    }
  });

  it('is wired to both places an event shows its state, with the hooks it reads', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    const feature = readFileSync('src/components/EventFeature.astro', 'utf8');
    for (const file of [page, feature]) {
      expect(file).toMatch(
        /data-event-clock\s+data-date=\{event\.date\}\s+data-start=\{event\.startTime\}\s+data-end=\{event\.endTime\}\s+data-override=\{event\.statusOverride\}/,
      );
      expect(file).toMatch(/<script>\s*import '@\/scripts\/event-clock';\s*<\/script>/);
      expect(file).toContain('data-clock-register');
    }
    expect(page).toContain('data-clock-label');
    expect(page).toContain('data-clock-when');
    expect(feature.match(/<span data-clock-chip>\{chip\}<\/span>/g)).toHaveLength(2);
    // One script, and it asks the build's own functions rather than a copy of their rules.
    const script = readFileSync('src/scripts/event-clock.ts', 'utf8');
    expect(script).toMatch(
      /import \{\s*isTakingRegistrations,\s*labelSaysToday,\s*lifecycleLabel,\s*lifecycleOf,\s*lifecycleTone,\s*\} from '@\/lib\/status';/,
    );
    expect(script).toContain("import { relativeDay } from '@/lib/datetime';");
    expect(page).not.toContain('data-event-end');
  });
});

/**
 * Batch 037: a held room's head says what it has to show ("26 photos · 61 projects · 2 write-ups"),
 * each count a link to its section, and the counts come from the same lists the sections draw.
 */
describe("an event's contents, and the line that counts them", () => {
  const template = () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8').replace(/\r\n/g, '\n');
    return page.slice(page.indexOf('\n---\n', 3), page.indexOf('<style>'));
  };

  afterEach(async () => {
    const { __setDirectory } = await import('../src/data/dataset');
    __setDirectory(undefined);
    vi.restoreAllMocks();
  });

  it('counts the photos with a file, the directory total and the deduplicated write-ups', async () => {
    const { getStatic } = await import('../src/data');
    const { __setDirectory, EMPTY_DIRECTORY } = await import('../src/data/dataset');
    const { eventContents } = await import('../src/server/public/event-contents');
    const { eventProjects } = await import('../src/server/public/pages');
    const { writtenForEvent } = await import('../src/lib/event-reading');
    const event = getStatic().events.find((e) => e.slug === 'claude-code-impact-lab-october')!;
    __setDirectory({ ...EMPTY_DIRECTORY, events: { [event.id]: { items: [], total: 61 } } });

    const contents = eventContents(event);
    expect(contents.photos.map((p) => p.src)).toEqual((event.photos ?? []).map((p) => p.src));
    expect(contents.photos.length).toBeGreaterThan(0);
    expect(contents.photos.every((p) => Boolean(p.image))).toBe(true);
    // The same entry the page and its directory filter read, so the count and the cards agree.
    expect(contents.projects).toEqual(eventProjects(event.id));
    expect(contents.projects.total).toBe(61);
    // "Written up" is the reading list plus stories, use cases and guides, one per destination.
    expect(contents.written.length).toBeGreaterThan(0);
    expect(contents.written.slice(0, writtenForEvent(event.slug).length)).toEqual(
      writtenForEvent(event.slug),
    );
    expect(new Set(contents.written.map((w) => w.href)).size).toBe(contents.written.length);
  });

  it('leaves a photo without a file out of the list and the count, and logs it', async () => {
    const { getStatic } = await import('../src/data');
    const { eventContents } = await import('../src/server/public/event-contents');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const event = getStatic().events.find((e) => e.slug === 'claude-code-impact-lab-october')!;
    const kept = (event.photos ?? []).length;
    const withGap = {
      ...event,
      photos: [...(event.photos ?? []), { src: 'events/no-such-file.jpg', alt: 'Gone' }],
    } as CommunityEvent;

    expect(eventContents(withGap).photos).toHaveLength(kept);
    expect(error).toHaveBeenCalledWith(
      '[event claude-code-impact-lab-october] photo events/no-such-file.jpg is in the database but not in src/assets; left out',
    );
  });

  it('an event with nothing to show has empty lists, and no directory entry means no projects', async () => {
    const { getStatic } = await import('../src/data');
    const { eventContents } = await import('../src/server/public/event-contents');
    const event = getStatic().events.find((e) => !(e.photos ?? []).length)!;
    const contents = eventContents({ ...event, slug: 'no-such-event' } as CommunityEvent);
    expect(contents.photos).toEqual([]);
    expect(contents.projects).toEqual({ items: [], total: 0 });
    expect(contents.written).toEqual([]);
  });

  it('the page reads its lists from that helper, never from the raw rows', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    expect(page).toContain("import { eventContents } from '@/server/public/event-contents';");
    expect(page).toContain(
      'const { photos, projects: built, written } = eventContents(event, selectors);',
    );
    expect(page).not.toMatch(/writtenForEvent\(|storiesForEvent|useCasesForEvent|guidesForEvent/);
    expect(template()).not.toContain('event.photos');
  });

  it('counts only for a held room, in page order, skipping zeros, each count linking to its section', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8').replace(/\r\n/g, '\n');
    const counts = /const contents = isPast\s*\?\s*\[([\s\S]*?)\]\s*\.filter[\s\S]*?:\s*\[\];/.exec(
      page,
    );
    expect(counts, 'the count line is built only when the room is past').not.toBeNull();
    const items = [
      ...counts![1]!.matchAll(
        /(\S+) > 0 && \{ href: '(#\w+)', label: plural\(\1, '([\w-]+)'\) \}/g,
      ),
    ].map((m) => [m[1], m[2], m[3]]);
    expect(items).toEqual([
      ['photos.length', '#photos', 'photo'],
      ['built.total', '#projects', 'project'],
      ['written.length', '#written', 'write-up'],
    ]);
    // Each target is a section the page renders.
    for (const id of ['photos', 'projects', 'written']) expect(template()).toContain(`id="${id}"`);
  });

  it('draws the count line under the lead, as plain links in a labelled nav, before Register', () => {
    const t = template();
    const nav = t.indexOf('<nav class="event-contents" aria-label="In this event">');
    expect(nav).toBeGreaterThan(-1);
    expect(t).toMatch(/contents\.length > 0 && \(\s*<nav class="event-contents"/);
    expect(t.slice(nav, t.indexOf('</nav>', nav))).toMatch(
      /<a href=\{item\.href\}>\{item\.label\}<\/a>/,
    );
    expect(nav).toBeLessThan(t.indexOf('data-clock-register'));
    expect(nav).toBeLessThan(t.indexOf('<Section id="details">'));
  });

  it('orders the page: About, Written up, Build something here?, Hosted by; then Projects built here; then Photos; then Before/After', () => {
    const t = template();
    const at = (marker: string) => {
      const i = t.indexOf(marker);
      expect(i, marker).toBeGreaterThan(-1);
      return i;
    };
    const order = [
      at('<Section id="details">'),
      at('<section id="about"'),
      at('<section id="written"'),
      at('<section id="projects" class="part"'), // "Build something here?" when none yet, last in the main column
      at('<section id="hosts"'),
      at('<Section id="projects" tone="sunk"'), // Projects built here
      at('<section id="photos"'),
      at('<div id="around"'),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Written up and Hosted by sit in the details band, ahead of the projects band.
    const detailsEnd = t.indexOf('</Section>', at('<Section id="details">'));
    expect(at('<section id="written"')).toBeLessThan(detailsEnd);
    expect(at('<section id="hosts"')).toBeLessThan(detailsEnd);
    expect(t.match(/id="written"/g)).toHaveLength(1);
  });
});
