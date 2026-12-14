/**
 * Batch 035: from 700px the toolbar is two rows, search and type above the event pills. The
 * markup follows that order, so Tab goes search → type → events as the eye does.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the directory toolbar order', () => {
  it('puts the type select after the search box and before the event pills', () => {
    const page = readFileSync('src/pages/projects/index.astro', 'utf8');
    const search = page.indexOf('data-dir-q');
    const type = page.indexOf('data-dir-category');
    const events = page.indexOf('<fieldset class="dir-events">');
    expect(search).toBeGreaterThan(-1);
    expect(type).toBeGreaterThan(search);
    expect(events).toBeGreaterThan(type);
  });
});
