/**
 * THE PROJECT PAGES: /projects/ and /projects/[slug]/.
 *
 * Split out of `homepage-routing.test.ts`, then moved to the Cinematic dark layout
 * (plan 4.1 and 4.2): event groups of cards on /projects/, the icon-tile head on a project.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LF regardless of how the checkout was made (core.autocrlf on Windows).
const source = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

describe('the project directory at /projects/', () => {
  const index = source('src/pages/projects/index.astro');
  const detail = source('src/pages/projects/[slug].astro');
  const builder = source('src/pages/builders/[slug].astro');

  it('is its own page, built ahead of time, never a redirect', () => {
    expect(index).not.toMatch(/export const prerender/);
    expect(index).not.toMatch(/Astro\.(redirect|url|request|response)/);
    expect(index).toContain('const { totalPublic, atEvents, facets } = projectArchive();');
  });

  it('counts projects for its lead the way the homepage does: those built at a public event', () => {
    expect(index).toContain(
      "`${plural(atEvents, 'project')} built at ${plural(eventCount, 'event')}",
    );
    const home = source('src/components/home/MadeWith.astro');
    expect(home).toMatch(
      /p\.builtAtEventSlug && selectors\.eventBySlug\.has\(p\.builtAtEventSlug\)/,
    );
  });

  it('lists in its ItemList every card the page carries', () => {
    expect(index).toContain('const listed = groups.flatMap((g) => g.items);');
    expect(index).toMatch(/itemListSchema\(\s*listed\.map\(/);
  });

  it("keeps the line breaks in a team's own 'Built with' answer", () => {
    expect(detail).toContain('<dd class="pd-built-with">{project.builtWith}</dd>');
    expect(detail).toMatch(/\.pd-built-with \{\s*white-space: pre-line;/);
  });

  // A project that is not public has no file, so its address is the site's 404.html (status 404).
  it('writes a page for public projects only, so a missing or hidden one is the 404', () => {
    expect(detail).not.toMatch(/Astro\.(redirect|rewrite)\(/);
    expect(detail).toMatch(
      /export function getStaticPaths\(\) \{\s*return publicPaths\(\)\.projects\.map\(\(\{ slug \}\) => \(\{\s*params: \{ slug \},\s*props: projectPage\(slug\)!,/,
    );
    expect(builder).toMatch(
      /export function getStaticPaths\(\) \{\s*return publicPaths\(\)\.builders\.map\(\(\{ slug \}\) => \(\{\s*params: \{ slug \},\s*props: builderPage\(slug\)!,/,
    );
  });

  /**
   * The two pages are files on the CDN: the same for everyone. They read
   * nothing from the request, so a moderator's controls can never be built
   * into the public copy; the moderator's routes render the same files with
   * the live record and `isModerator`.
   */
  it('a project or builder page takes everything from its props, and the controls only from the moderator route', () => {
    for (const page of [detail, builder]) {
      expect(page).not.toMatch(/Astro\.(url|request|response|params)|isRequestModerator|Cache/);
      expect(page).toContain('isModerator = false } = Astro.props;');
      expect(page).toContain('isModerator={isModerator}');
    }
    const moderated = [
      ['projects', 'moderatorProject', 'ProjectPage'],
      ['builders', 'moderatorBuilder', 'BuilderPage'],
    ] as const;
    for (const [kind, reader, component] of moderated) {
      const route = source(`src/pages/me/moderate/${kind}/[slug].astro`);
      expect(route).toContain('export const prerender = false;');
      expect(route).toContain(`import ${component} from '../../../${kind}/[slug].astro';`);
      // Private before anything is read, and on the 404 too.
      expect(route).toMatch(
        new RegExp(
          `privateCache\\(Astro\\);\\s*const page = await ${reader}\\(Astro\\.request, Astro\\.params\\.slug \\?\\? ''\\);\\s*if \\(!page\\) Astro\\.response\\.status = 404;`,
        ),
      );
      // With what this deployment still serves of the record, read after the moderator check:
      // straight after a hide the public page is still up, and the banner has to say so.
      expect(route).toContain(`<${component} {...page} isModerator onWebsite={onWebsite} />`);
      expect(route).toMatch(/const onWebsite = page\s*\?\s*(projectOnWebsite|builderOnWebsite)\(/);
      expect(route.indexOf('const onWebsite = page')).toBeGreaterThan(
        route.indexOf(`const page = await ${reader}(`),
      );
      expect(route).not.toMatch(/Astro\.rewrite|publicCache/);
    }
    // The prebuilt pages are never given it: only the two routes above name the readers, and
    // the banner asks for it before it says the page is still up.
    for (const page of [detail, builder]) {
      expect(page).not.toMatch(/projectOnWebsite|builderOnWebsite/);
      expect(page).toContain('const { onWebsite } = Astro.props;');
      expect(page).toMatch(/onWebsite !== undefined &&\s*mayStillShow\(onWebsite\)/);
      expect(page).toContain('HIDDEN_STAYS');
    }
    expect(detail).toContain(
      "['restricted', 'removed', 'archived'].includes(project.moderationState)",
    );
    // A project nobody hid can be served too: its owner archived it or returned it to a draft,
    // and the rebuild has not landed. The banner says the page stays and to use Hide. "Not
    // visible to the public" is left for a project with no page.
    const banner = detail.replace(/\s+/g, ' ');
    expect(banner).toContain('const served = onWebsite !== undefined && mayStillShow(onWebsite);');
    expect(banner).toContain(
      "const hiddenButServed = served && ['restricted', 'removed', 'archived'].includes(project.moderationState);",
    );
    expect(banner).toContain(
      [
        '{hiddenButServed ? ( <>{HIDDEN_STAYS} You are seeing it because you are a moderator.</> )',
        ': served ? ( <> {notPublicStays(project.publicationStatus)} You are seeing it because you are a moderator. </> )',
        ': ( <> Not visible to the public — {project.publicationStatus} · {project.moderationState}. You are seeing it because you are a moderator. </> )}',
      ].join(' '),
    );
    // The lines for a record whose page is gone are as they were.
    expect(detail.replace(/\s+/g, ' ')).toContain(
      'Not visible to the public — {project.publicationStatus} · {project.moderationState}. You are seeing it because you are a moderator.',
    );
    expect(builder).toContain("'RESTRICTED / REMOVED — not visible to the public.'");
    // The moderator is checked before any read.
    const readers = source('src/server/public/pages.ts');
    for (const [, reader] of moderated) {
      const body = readers.slice(readers.indexOf(`export async function ${reader}(`));
      expect(
        body.indexOf('if (!(await isRequestModerator(request))) return null;'),
      ).toBeGreaterThan(-1);
      expect(body.indexOf('if (!(await isRequestModerator(request))) return null;')).toBeLessThan(
        body.indexOf('pooledDb()'),
      );
    }
  });

  /** Directory styles load on the routes that use them, never site-wide. */
  it('keeps directory.css off the shared layout and the homepage', () => {
    expect(source('src/layouts/Base.astro')).not.toContain('directory.css');
    const css = source('src/styles/directory.css').replace(/\/\*[\s\S]*?\*\//g, '');
    // No bare element or shared-primitive selector, at the top level or inside a media query.
    const selectors = [...css.matchAll(/(?:^|[{}])\s*([^{}@;]+?)\s*\{/g)].flatMap((m) =>
      m[1]!.split(',').map((s) => s.trim()),
    );
    expect(selectors.length).toBeGreaterThan(60);
    for (const selector of selectors) {
      expect(selector, selector).not.toMatch(
        /^(html|body|main|header|footer|section|a|h[1-6]|p|ul|ol|button|input)\b/,
      );
      expect(selector, selector).not.toMatch(
        /^\.(btn|section|section-head|container|container-wide|eyebrow|prose|plate|label|link-arrow)\b/,
      );
    }
  });

  it('the page is one group per event with every card; a filter hides cards, it does not change the page', () => {
    expect(index).toContain('<PageIntro title="Made with Claude." size="lg">');
    expect(index).toContain('const groups = projectGroups();');
    expect(index).toContain('<ProjectGroup');
    expect(index).toContain('plate={eventPlate(g.event)}');
    // Each card carries what the filter reads; the script only hides.
    expect(index).toContain(
      'const card = (p: PublicProjectCard) => cardProps(p, { data: cardAttributes(filterCard(p)) });',
    );
    expect(index.match(/items=\{g\.items\.map\(card\)\}/g)).toHaveLength(2);
    expect(source('src/components/ProjectCard.astro')).toContain(
      "<article class:list={['pcard', `is-${size}`]} {...data}>",
    );
    // No flat grid and no pager: the filtered view is this same page.
    expect(index).not.toMatch(/<ProjectGrid|dir-pager|pageHref/);
    // The states the script copies in while a filter is on.
    expect(index).toMatch(
      /<template data-dir-chips>\s*<ul class="dir-chips" aria-label="Active filters">/,
    );
    expect(index).toMatch(/<template data-dir-empty>\s*<div class="dir-empty">/);
    expect(index).toContain('Nothing matches that yet.');
    expect(index).toContain('Built something with Claude?');
    expect(index).toContain('href="/me/projects/new/"');
    // A filtered address is this file: its canonical is the bare path, so no noindex is needed.
    expect(index).not.toContain('noindex');
  });

  it('without JavaScript every project is listed and the toolbar is not shown', () => {
    expect(index).toContain('<div class="dir-bar js-only">');
    expect(index).not.toContain('no-js-only');
    expect(source('src/styles/base.css')).toMatch(
      /html:not\(\.js\) \.js-only \{\s*display: none !important;/,
    );
  });

  it('"Show N more" stays one line on a phone; the accessible name keeps the event', () => {
    const group = source('src/components/ProjectGroup.astro');
    const grid = source('src/components/ProjectGrid.astro');
    expect(group).toContain('more={`Show ${items.length - visible} more`}');
    expect(group).toContain('moreTail={` from ${title}`}');
    // The tail is visually hidden under 700px, never display: none, so it stays in the name.
    expect(grid).toContain('{moreTail && <span class="more-tail">{moreTail}</span>}');
    const narrow = grid.slice(grid.indexOf('@media (max-width: 699.98px)'));
    expect(narrow).toMatch(/\.more-tail \{[^}]*clip-path: inset\(50%\);/);
    expect(narrow.match(/\.more-tail \{([^}]*)\}/)?.[1]).not.toMatch(/display:\s*none/);
  });

  it('no list rows, badges, logos or cover art on either page', () => {
    for (const page of [index, detail]) {
      expect(page).not.toMatch(/\b(ProjectRow|EventBadge|ProjectLogo|ProjectCover)\b|<Image\b/);
    }
    expect(detail).toContain('projectIcon(project.slug)');
    // The member's image is the share image only.
    expect(detail).toContain('image={shareImage}');
  });

  it('a project page says where it was built in one sentence, linked to the event', () => {
    expect(detail).toContain('From <a href={eventHref}>{eventName}</a>');
    expect(detail).toMatch(
      /name: project\.event\.label, href: `\/events\/\$\{project\.event\.slug\}\/`/,
    );
    expect(detail).toContain("All {plural(eventTotal, 'project')} from {project.event.label}");
  });

  it('the Report button renders only when JS can open its dialog, on both pages', () => {
    // Without the js-only wrapper a visitor with scripts off would see a Report button that does nothing.
    expect(detail).toMatch(
      /<div class="js-only">\s*<ReportModal\s+client:visible=\{\{ rootMargin: '600px' \}\}\s+entityType="project"/,
    );
    expect(builder).toMatch(
      /<div class="js-only">\s*<ReportModal\s+client:visible=\{\{ rootMargin: '600px' \}\}\s+entityType="builder"/,
    );
  });

  it('on the builder foot the wrapper is a flex item, so Report shares a baseline with "All builders"', () => {
    // As a block its line box is 3px taller than the link beside it, which drops the text 1.5px.
    // base.css still hides it without JS (display: none !important), so this does not show it there.
    expect(builder).toMatch(/\.foot \.js-only \{\s*display: flex;/);
  });

  it('both pages hydrate the Report button the same way: a screen before it shows', () => {
    const directive = /<ReportModal\s+client:visible=\{\{ rootMargin: '600px' \}\}\s+entityType=/;
    expect(builder).toMatch(directive);
    expect(detail).toMatch(directive);
    // `client:load` would ship React on every builder view; a bare `client:visible` waits for the
    // button to be on screen, so the first Enter on it is lost.
    expect(builder + detail).not.toMatch(/<ReportModal[^>]*client:load/);
    expect(source('src/components/react/ReportModal.tsx')).toContain(
      "`client:visible={{ rootMargin: '600px' }}`",
    );
  });

  it('a <button class="link"> sits flush because .link has no side padding', () => {
    // Without it the browser's own 6px of button padding puts the text 6px in from its column.
    const link = source('src/styles/primitives.css').match(/\n\.link \{([^}]*)\}/)?.[1] ?? '';
    expect(link).toMatch(/padding:\s*0 0 3px;/);
  });

  it('keeps a 44px tap target on .link under a coarse pointer, so the 25px Report link stays easy to tap', () => {
    // On a phone the link's invisible ::before is the hit area, positioned against .link itself.
    const css = source('src/styles/primitives.css');
    const coarse = [...css.matchAll(/@media \(pointer: coarse\) \{([\s\S]*?)\n\}/g)]
      .map((m) => m[1]!.replace(/\/\*[\s\S]*?\*\//g, ''))
      .join('\n');
    expect(coarse, 'a @media (pointer: coarse) block').not.toBe('');
    // The body of the rule whose selector list names `selector` exactly, wherever it sits in the list.
    const rule = (selector: string) =>
      [...coarse.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, list]) =>
        list!.split(',').some((s) => s.trim() === selector),
      )?.[2] ?? '';
    expect(rule('.link')).toMatch(/position:\s*relative;/);
    expect(rule('.link::before')).toMatch(/position:\s*absolute;/);
    expect(rule('.link::before')).toMatch(/height:\s*44px;/);
  });
});

describe('the home page project rail in print', () => {
  const rail = source('src/components/ProjectRail.astro');
  const print = rail.slice(rail.indexOf('@media print'));

  it('prints every card in a two-column grid instead of a scrolling row', () => {
    expect(print).toMatch(/\.rail \{[^}]*grid-auto-flow: row;/);
    expect(print).toMatch(/\.rail \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
    expect(print).toMatch(/\.rail \{[^}]*overflow: visible;/);
    expect(print).toMatch(/\.rail \{[^}]*margin-inline: 0;[^}]*padding-inline: 0;/);
    // Three rows can straddle a page; a card moves whole instead of being sliced.
    expect(print).toMatch(/\.rail > :global\(\.pcard\) \{\s*break-inside: avoid;/);
  });

  it('drops the scroll arrows, with the specificity of the rule that shows them', () => {
    expect(rail).toMatch(/:global\(\.js\) \.rail-arrows \{\s*display: flex;/);
    expect(print).toMatch(/:global\(\.js\) \.rail-arrows \{\s*display: none;/);
    // Later in the file than the 700px rule that shows them, so it wins.
    expect(rail.lastIndexOf('display: none;')).toBeGreaterThan(rail.lastIndexOf('display: flex;'));
  });
});
