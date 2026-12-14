import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Batch 038: the event lists keep what is coming apart from what has happened, and their month
 * headings sit one level under the heading that names the list.
 */
const read = (path: string) => readFileSync(path, 'utf8');

describe('event list sections', () => {
  it('a city or ambassador archive holding both kinds shows "Coming up" then "Past events" (h3, months h4)', () => {
    const archive = read('src/components/EventArchive.astro');
    expect(archive).toContain("{ id: 'events-ahead', title: 'Coming up', events: coming }");
    expect(archive).toContain("{ id: 'events-held', title: 'Past events', events: held }");
    expect(archive).toContain("const level = parts.length > 0 ? 'h4' : 'h3';");
    expect(archive).toMatch(/<h3 class="t-h3 archive-part-head" id=\{part\.id\}>/);
  });

  it('a cancelled event goes by its date in an archive, so a past call-off never sits under "Coming up"', () => {
    const archive = read('src/components/EventArchive.astro');
    expect(archive).toMatch(
      /lifecycle === 'cancelled' \? e\.date >= istDay\(now\) : lifecycle !== 'past'/,
    );
    expect(archive).toContain('const coming = rows.filter(ahead);');
    expect(archive).toContain('const held = rows.filter((e) => !ahead(e));');
  });

  it('a row link still names its month and year for a screen reader (the month heading sits outside it)', () => {
    const record = read('src/components/EventRecord.astro');
    expect(record).toContain('monthYear: `${monthShort} ${year}`,');
    expect(record).toMatch(
      /<time[\s\S]*?<span class="visually-hidden">\{row\.monthYear\}<\/span>[\s\S]*?<\/time>/,
    );
  });

  it('the city page lists upcoming first', () => {
    const city = read('src/pages/cities/[slug].astro');
    expect(city).not.toMatch(/<EventArchive[^>]*order="chronological"/);
  });

  it('home shows at most three more upcoming rows after the feature, never the feature again', () => {
    const home = read('src/pages/index.astro');
    expect(home).toMatch(
      /\.upcomingEvents\(now\)\s*\.filter\(\(event\) => event\.slug !== next\?\.slug\)\s*\.slice\(0, 3\)/,
    );
    expect(home.indexOf('<EventFeature')).toBeLessThan(home.indexOf('<EventRecord events={later}'));
  });

  it('/events/claude-community/ puts its month headings straight under the h1 (h2, no skipped level)', () => {
    const page = read('src/pages/events/claude-community.astro');
    expect(page).toMatch(/<PageIntro /);
    expect(page).toMatch(/<EventRecord \/>/);
    // With no `events` and no `when`, the record is a page's whole body: its months are h2.
    const record = read('src/components/EventRecord.astro');
    expect(record).toContain("const level = Astro.props.level ?? (events || when ? 'h3' : 'h2');");
  });
});
