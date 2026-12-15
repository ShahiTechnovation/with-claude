/**
 * THE NIGHT BHOPAL TRENDED: the story linked from /community/ and its Build Day.
 */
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

  it('uses a photo that exists', () => {
    expect(asset(bhopalTrend.image)).toBeDefined();
  });
});
