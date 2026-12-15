/**
 * THE SPEAKERS AND SPONSORS PAGES: their record, their links, and their wording.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { speakers } from '@/data/speakers';
import { events } from '@/data/events';
import { sponsorContact } from '@/data/site';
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
    }
  });

  it('points every photo key at a real file in src/assets', () => {
    for (const speaker of speakers.filter((s) => s.image)) {
      expect(asset(speaker.image), `${speaker.slug}: ${speaker.image}`).toBeDefined();
    }
  });
});

describe('the sponsors page', () => {
  const page = source('src/pages/sponsors.astro');

  it('leaves the reach-out link empty or pointing at https', () => {
    if (sponsorContact.url) expect(new URL(sponsorContact.url).protocol).toBe('https:');
  });

  /** `site.affiliation` says the community is not affiliated with or endorsed by Anthropic. */
  it('claims no official standing with Anthropic', () => {
    expect(page).not.toMatch(
      /official (sponsor|partner)|endorsed by Anthropic|partner of Anthropic/i,
    );
    expect(page).toContain('{site.affiliation}');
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
