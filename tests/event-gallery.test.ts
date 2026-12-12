/**
 * THE EVENT GALLERY'S BOXES.
 *
 * The gallery used fixed 3:2 and 2:1 boxes with `object-fit: cover`, so a 4:3
 * group photo was cropped to 2:1 and read as squeezed. Each picture now carries
 * its own ratio, clamped to [4/3, 2]; the page's fixed ratios must not come back
 * to fight the inline value.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { galleryAspect, galleryStyle } from '../src/lib/images';

describe('the event gallery ratio', () => {
  it('shows a picture at its own ratio between 4:3 and 2:1', () => {
    expect(galleryAspect(1600, 1200)).toBe(4 / 3); // the 4:3 group photo
    expect(galleryAspect(1600, 900)).toBeCloseTo(16 / 9, 10);
    expect(galleryAspect(1200, 800)).toBe(1.5);
  });

  it('clamps exactly to [4/3, 2]', () => {
    expect(galleryAspect(900, 1600)).toBe(4 / 3); // portrait
    expect(galleryAspect(4000, 1000)).toBe(2); // panorama
    expect(galleryAspect(1, 1000)).toBe(4 / 3);
    expect(galleryAspect(4000, 1)).toBe(2);
  });

  it('writes the ratio and only the upright position into the inline style', () => {
    expect(galleryStyle(900, 1600, 'events/vol02-3.jpg', {})).toBe(
      'aspect-ratio: 1.3333333333333333; object-position: 50% 30%',
    );
    expect(galleryStyle(900, 1600, 'events/vol14-2.jpg', { 'events/vol14-2.jpg': '50% 75%' })).toBe(
      'aspect-ratio: 1.3333333333333333; object-position: 50% 75%',
    );
    expect(galleryStyle(1600, 900, 'events/wide.jpg', { 'events/wide.jpg': '50% 75%' })).toBe(
      'aspect-ratio: 1.7777777777777777;',
    );
  });

  it('leaves the page free of a fixed gallery ratio', () => {
    const page = readFileSync('src/pages/events/[slug].astro', 'utf8');
    expect(page).toContain('galleryStyle(width, height, src, framing);');
    expect(page).toContain('align-items: start;');
    expect(page).not.toMatch(/aspect-ratio:\s*3\s*\/\s*2\s*;/);
    expect(page).not.toMatch(/aspect-ratio:\s*2\s*\/\s*1\s*;/);
  });
});
