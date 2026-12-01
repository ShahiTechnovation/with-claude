/**
 * THE DIRECTORY LOOK: what `directory.css` may and may not do.
 *
 * The directory is set in the site's language (tokens.css): pills, the serif
 * and sans pair, 15px at the smallest, sentence case, no monospace.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const css = read('src/styles/directory.css');
/** The body of the first top-level rule for `selector`. */
const rule = (selector: string) =>
  css.match(new RegExp(`\\n${selector.replace(/[.[\]()*+?^$|]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ??
  '';

/**
 * The filtered view. The script only sets `hidden` and `data-filtering`; these are the rules
 * that make that show. Without the first one a filter hides nothing: a card sets a display of
 * its own, and "5 projects match" stood over 76 painted cards.
 */
describe('a filter in play', () => {
  const grid = read('src/components/ProjectGrid.astro');
  const group = read('src/components/ProjectGroup.astro');
  /** The CSS inside the first `@media (min-width: <px>px)` block of `source` that holds `selector`. */
  const from = (source: string, px: number, selector: string) => {
    for (const [, body] of source.matchAll(
      new RegExp(
        `@media \\(min-width: ${px}px\\) \\{([\\s\\S]*?)\\n  \\}\\n|@media \\(min-width: ${px}px\\) \\{([\\s\\S]*?)\\n\\}\\n`,
        'g',
      ),
    )) {
      if (body?.includes(selector)) return body;
    }
    return '';
  };

  it('a card the filter rules out is not painted, and a hidden group stays hidden', () => {
    expect(rule('[data-directory] .pcard[hidden]')).toMatch(/display: none;/);
    // The group becomes a grid while filtering: only a group that is on show. A bare `.group`
    // there would paint the hidden ones again.
    const grids = [...css.matchAll(/\n\s*([^\n{]*\.group[^\n{]*) \{\s*display: grid;/g)].map(
      ([, selector]) => selector!.trim(),
    );
    expect(grids).toEqual(['[data-directory][data-filtering] .group:not([hidden])']);
    expect(css).toContain('[data-directory][data-filtering] .more > summary {\n  display: none;');
  });

  // The filtered grid repeats ProjectGrid's and ProjectGroup's own lengths, which are literals
  // there too. If one side changes alone, a filtered grid stops lining up with the full one.
  it('repeats ProjectGrid’s gaps and columns and ProjectGroup’s head margin, exactly', () => {
    // One column, under 700px: the row gap.
    expect(grid).toMatch(
      /\.pgrid \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\);\s*gap: 14px;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 699\.98px\) \{\s*\[data-directory\]\[data-filtering\] \.more \{\s*margin-top: 14px;/,
    );

    // Two columns from 700px, with the wider gap.
    expect(from(grid, 700, '.pgrid {')).toMatch(
      /\.pgrid \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);\s*gap: 20px;/,
    );
    const filtered = css.slice(css.indexOf('@media (min-width: 700px) {\n  @supports'));
    expect(filtered).toMatch(
      /\.group:not\(\[hidden\]\) \{\s*display: grid;\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);\s*gap: 20px;/,
    );

    // Three from 1100px.
    expect(from(grid, 1100, '.pgrid {')).toMatch(
      /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/,
    );
    expect(css.slice(css.indexOf('@media (min-width: 1100px) {\n  @supports'))).toMatch(
      /\.group:not\(\[hidden\]\) \{\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/,
    );

    // The head keeps its 36px to the first card: its margin, less the row gap that now follows.
    expect(from(group, 700, '.group-head {')).toMatch(/margin-bottom: 36px;/);
    expect(css).toContain('margin-bottom: calc(36px - 20px);');
  });

  it('unboxes the disclosure only where the browser can, so nothing leaks out of @supports', () => {
    const outside = css.replace(/@supports selector\(::details-content\) \{[\s\S]*?\n  \}\n/g, '');
    expect(outside).not.toMatch(/::details-content|display: contents/);
    expect(css.match(/@supports selector\(::details-content\)/g)).toHaveLength(2);
  });
});

describe('the directory look', () => {
  it('the old row list is gone: projects render as cards everywhere', () => {
    expect(css).not.toMatch(/\.(prow|badge-event|meta-chip|dir-list|dir-clear)\b/);
  });

  it("colours and radii come from the site's tokens", () => {
    const tokens = read('src/styles/tokens.css');
    // No raw hex and no radius the site does not have.
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/border-radius:\s*(\d+px|999)/);
    // The DIRECTORY SURFACES aliases are gone (panel, dir, logo and radius), and the pill
    // radius exists.
    expect(tokens).not.toMatch(/DIRECTORY SURFACES|--panel|--dir-|--logo-|--radius-chip/);
    expect(tokens).toMatch(/--radius-pill: 999px;/);
    expect(css).not.toMatch(/var\(--(panel|logo-)/);
  });

  it('there is no monospace, no uppercase, no tracking and nothing under 15px', () => {
    const base = read('src/layouts/Base.astro');
    const tokens = read('src/styles/tokens.css');
    expect(base).not.toMatch(/ibm-plex-mono/i);
    expect(tokens).not.toMatch(/--font-mono/);

    expect(css).not.toMatch(
      /--font-mono|text-transform:\s*uppercase|letter-spacing:\s*0\.\d*[1-9]/,
    );
    expect(css).not.toMatch(/--t-micro|--t-meta|--dir-text|--track-meta/);
    // Literal sizes are rem or px at 15px and up; the rest are type tokens.
    for (const [, value] of css.matchAll(/font-size:\s*([^;]+);/g)) {
      expect(value, value).toMatch(/^var\(--t-[a-z0-9-]+\)$|^clamp\(/);
      // A clamp's floor is its smallest size.
      const floor = value.match(/^clamp\(\s*([\d.]+)(rem|px)/);
      if (value.startsWith('clamp(')) {
        expect(floor, value).not.toBeNull();
        expect(Number(floor![1]) * (floor![2] === 'rem' ? 16 : 1), value).toBeGreaterThanOrEqual(
          15,
        );
      }
    }
  });

  it('the display serif is left to headings: the directory sets no serif of its own', () => {
    expect(css).not.toMatch(/--font-display/);
  });

  it('the toolbar is sticky only from 1100px, on the header ground, and anchors land below both bars', () => {
    const wide = css.slice(css.indexOf('@media (min-width: 1100px)'));
    expect(rule('.dir-bar')).not.toMatch(/position:\s*sticky/);
    const bar = wide.match(/\.dir-bar \{([^}]*)\}/)?.[1] ?? '';
    expect(bar).toContain('position: sticky');
    expect(bar).toContain('top: var(--nav-h)');
    expect(bar).toContain('height: var(--dir-tools-h)');
    // The sweep raises --nav-bg's alpha for AA; the toolbar must follow the token.
    expect(bar).toContain('background: var(--nav-bg)');
    // The root's scroll-padding stays over the header only: stretched over the toolbar, a
    // focused search box or pill counts as hidden and Chrome scrolls the page to it. The bar's
    // controls sit inside the padding; what lies below (cards and anchors) clears the bar.
    expect(css).not.toMatch(/scroll-padding-top/);
    expect(wide).toMatch(/:root:has\(\[data-directory\]\) \{\s*--dir-stuck: var\(--dir-tools-h\);/);
    expect(wide).toMatch(/\.dir-bar \* \{\s*scroll-margin-top: -1rem;/);
    expect(wide).toMatch(
      /\.dir-bar ~ \*,\s*\.dir-bar ~ \* \* \{\s*scroll-margin-top: var\(--dir-stuck\);/,
    );
    expect(read('src/components/ProjectCard.astro')).toContain(
      'scroll-margin-top: calc(40px + var(--dir-stuck, 0px));',
    );
    expect(css).toMatch(/:root:has\(\[data-directory\]\) \{\s*--dir-tools-h: 74px;/);
  });

  it('the submit band’s title is the h2 token, the size SubmitPanel’s title has on /builders/', () => {
    // It was a clamp of its own (22 to 36px), smaller than the title of the same band on /builders/.
    expect(rule('.dir-submit-title')).toMatch(/font-size:\s*var\(--t-h2\);/);
    expect(read('src/components/SubmitPanel.astro')).toMatch(
      /\.submit-title \{\s*font-size: var\(--t-h2\);/,
    );
  });

  it('the event pills keep their focus ring inside the scroll box, and the hidden radio inside the pill', () => {
    const events = rule('.dir-events');
    expect(events).toContain('overflow-x: auto');
    expect(events).toMatch(/margin: -5px/);
    expect(events).toMatch(/padding: 5px/);
    expect(rule('.dir-pill')).toContain('position: relative');
    expect(rule('.dir-pill:has(input:focus-visible)')).toContain('outline: 2px solid var(--focus)');
  });

  it('the empty status line stays rendered, so its live region is in the tree before it speaks', () => {
    expect(rule('.dir-status:empty')).toMatch(/^\s*margin: 0;\s*$/);
    expect(css).not.toMatch(/\.dir-status[^{]*\{[^}]*display: none/);
  });

  it('prints every count, zero too, so an empty search keeps the chips and options even', () => {
    const page = read('src/pages/projects/index.astro');
    const script = read('src/scripts/directory.ts');
    expect(css).not.toContain('.dir-n:empty');
    expect(page).toContain('data-count="events:*" set:text={allCount} />');
    expect(page).toContain('data-count={`events:${f.value}`} set:text={f.count} />');
    expect(page).toContain('{`${categoryLabel(f.value)} (${f.count})`}');
    // The script writes the same two shapes when a filter changes them, zero included.
    expect(script).toContain('el.textContent = String(n);');
    expect(script).toContain(
      'option.textContent = `${name} (${facets.categories[option.value] ?? 0})`;',
    );
  });

  it('the page wires every hook directory.ts needs, and the toolbar shows only with JS', () => {
    const page = read('src/pages/projects/index.astro');
    const script = read('src/scripts/directory.ts');
    for (const hook of [
      'data-directory',
      'data-dir-results',
      'data-dir-swap',
      'data-dir-count',
      'data-dir-q',
      'data-dir-category',
      'data-dir-groups',
      'data-dir-chips',
      'data-dir-chip',
      'data-dir-chip-label',
      'data-dir-empty',
    ]) {
      expect(page, hook).toContain(hook);
      expect(script, hook).toContain(hook);
    }
    expect(page).toContain('id="dir-form"');
    expect(script).toContain("querySelector<HTMLFormElement>('#dir-form')");
    // The names on the filter pills: written as JSON in an attribute, so Astro escapes them.
    expect(page).toContain('data-dir-labels={JSON.stringify(labels)}');
    expect(script).toContain("JSON.parse(root.dataset.dirLabels ?? '{}')");
    // Each card carries `data-dir-card` and its filter fields: written and read by one module.
    const rules = read('src/lib/directory-filter.ts');
    expect(rules).toContain("'data-dir-card': '',");
    expect(script).toContain("querySelectorAll<HTMLElement>('[data-dir-card]')");
    expect(script).toContain('card: cardFromDataset(el.dataset),');
    // The filters need the script: no Apply button, and the whole toolbar is hidden without it.
    expect(page).not.toMatch(/type="submit"|no-js-only/);
    expect(page).toContain('<div class="dir-bar js-only">');
    expect(page).toContain('type="radio"');
    expect(page).toContain('name="event"');
    expect(page).toContain('name="category"');
    expect(page).toContain('placeholder="Search projects"');
  });

  /**
   * What the script leaves for `directory.css` to style, and nothing else:
   * `hidden` on a card or a group that a filter rules out, and
   * `data-filtering` on the page while any filter is on.
   */
  it('a filter marks the page with the two hooks the stylesheet reads', () => {
    const script = read('src/scripts/directory.ts');
    expect(script).toContain('el.hidden = !match;');
    expect(script).toContain('group.el.hidden = visible === 0;');
    expect(script).toContain("root.toggleAttribute('data-filtering', now);");
    // Every "Show N more" is open while a filter is on, and goes back to how it was after.
    expect(script).toContain(
      'group.more.open = now ? true : filtering ? group.wasOpen : group.more.open;',
    );
    expect(script).not.toMatch(/\.style\.|classList\.(add|remove)\(/);
  });
});
