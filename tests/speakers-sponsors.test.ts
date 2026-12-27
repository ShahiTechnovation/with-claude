/**
 * THE SPEAKERS AND SPONSORS PAGES: their record, their links, and their wording.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { speakers } from '@/data/speakers';
import { events } from '@/data/events';
import { participationPaths, sponsorContact } from '@/data/site';
import { asset } from '@/lib/images';

const source = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

describe('the speakers record', () => {
  const published = new Set(events.filter((e) => e.status === 'published').map((e) => e.slug));

  it('has unique slugs', () => {
    const slugs = speakers.map((s) => s.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('names only published events', () => {
    for (const speaker of speakers) {
      for (const slug of speaker.eventSlugs) {
        expect(published.has(slug), `${speaker.slug} → ${slug}`).toBe(true);
      }
    }
  });

  it('links only to LinkedIn profiles over https', () => {
    for (const speaker of speakers.filter((s) => s.linkedin)) {
      const url = new URL(speaker.linkedin!);
      expect(url.protocol, speaker.slug).toBe('https:');
      expect(url.hostname, speaker.slug).toMatch(/(^|\.)linkedin\.com$/);
    }
  });

  it('links only to X profiles over https', () => {
    for (const speaker of speakers.filter((s) => s.x)) {
      const url = new URL(speaker.x!);
      expect(url.protocol, speaker.slug).toBe('https:');
      expect(url.hostname, speaker.slug).toMatch(/^(www\.)?(x|twitter)\.com$/);
      // A handle, not the X home page.
      expect(url.pathname, speaker.slug).toMatch(/^\/[A-Za-z0-9_]{1,15}\/?$/);
    }
  });

  it('points every photo key at a real file in src/assets', () => {
    for (const speaker of speakers.filter((s) => s.image)) {
      expect(asset(speaker.image), `${speaker.slug}: ${speaker.image}`).toBeDefined();
    }
  });
});

describe('the speakers page', () => {
  const page = source('src/pages/speakers.astro');

  /**
   * It threw when a speaker's event was not public, which stopped the whole build, and with it
   * the takedown that unpublished the event. The test above keeps the slugs right instead.
   */
  it('builds whether or not a speaker’s event is still public', () => {
    const frontmatter = page.slice(0, page.indexOf('\n---\n', 3));
    expect(frontmatter).not.toMatch(/\bthrow\b|publicEvents|eventSlugs/);
  });

  it('sends "Apply to be a speaker" to the talk form', () => {
    expect(page).toContain("participationPaths.find((path) => path.id === 'speak')!.url!");
    expect(page).toMatch(/hero-cta" href=\{speakerForm\}/);
    expect(participationPaths.find((path) => path.id === 'speak')?.url).toMatch(/^https:/);
  });
});

describe('the sponsors page', () => {
  const page = source('src/pages/sponsors.astro');

  it('leaves the reach-out link empty or pointing at https', () => {
    if (sponsorContact.url) expect(new URL(sponsorContact.url).protocol).toBe('https:');
  });

  it('offers the Partner form, not a promise of one', () => {
    const partner = participationPaths.find((path) => path.id === 'partner');
    expect(partner?.url).toMatch(/^https:\/\/tally\.so\/r\//);
    expect(sponsorContact.url).toBe(partner!.url);
    expect(page).toContain('href={sponsorContact.url}');
    expect(page).not.toMatch(/coming soon/i);
  });

  /**
   * `site.affiliation` (in the footer) says the community is not affiliated with or
   * endorsed by Anthropic, so the sponsor pitch stays about the community itself.
   */
  it('makes no claim about Anthropic', () => {
    const copy = page.slice(page.indexOf('---', 3));
    expect(copy).not.toMatch(/Anthropic|official (sponsor|partner)/i);
  });

  /** The numbers come from the record; none is typed into the page. */
  it('counts its numbers from the record', () => {
    expect(page).toContain('getStatic().nationalSignal()');
    expect(page).toContain('.filter((stat) => stat.value > 0)');
  });
});

describe('the header and footer', () => {
  it('link both pages', () => {
    for (const file of ['src/components/Masthead.astro', 'src/components/SiteFooter.astro']) {
      const text = source(file);
      expect(text).toMatch(/href: '\/speakers\/'/);
      expect(text).toMatch(/href: '\/sponsors\/'/);
    }
  });
});
