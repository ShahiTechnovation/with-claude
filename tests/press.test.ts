/**
 * THE NIGHT BHOPAL TRENDED: the story linked from /community/ and its Build Day.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bhopalTrend } from '@/data/press';
import { events } from '@/data/events';
import { asset } from '@/lib/images';

describe('the Bhopal trend story', () => {
  it('links out over https', () => {
    expect(new URL(bhopalTrend.url).protocol).toBe('https:');
  });

  it('points at a published event', () => {
    const event = events.find((e) => e.slug === bhopalTrend.eventSlug);
    expect(event?.status).toBe('published');
  });

  /** The page is built from the published record: a link to a withdrawn event would be a 404. */
  it('links the Build Day only while its page is public', () => {
    const page = readFileSync('src/pages/community.astro', 'utf8');
    expect(page).toContain('publicEvents.some((event) => event.slug === bhopalTrend.eventSlug)');
    expect(page).toMatch(/trendEventIsPublic && \(\s*<a class="trend-event"/);
  });

  it('uses a photo that exists', () => {
    expect(asset(bhopalTrend.image)).toBeDefined();
  });
});
