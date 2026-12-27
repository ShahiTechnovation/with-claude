/**
 * THE MASTHEAD: its links, its scripts and the account mount point.
 *
 * Split out of `homepage-routing.test.ts`, then moved to the dark shell's `<details>`
 * menu and theme toggle.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LF regardless of how the checkout was made (core.autocrlf on Windows).
const source = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
// Every script-bearing file under src, so a second binder anywhere is caught.
const srcFiles = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.(astro|ts|tsx)$/.test(file))
  .map((file) => `src/${file.replace(/\\/g, '/')}`)
  .sort();

describe('the masthead', () => {
  const masthead = source('src/components/Masthead.astro');

  it('links the logo home and Projects to the directory', () => {
    // `/` on every host that serves a page. projects.withclaude.in serves none
    // now (it only redirects to www), so `homeHref` answers `/` wherever this renders.
    expect(masthead).toContain('const home = homeHref(Astro.url.hostname);');
    expect(masthead).toMatch(/<a href=\{home\} class="brand"/);
    expect(masthead).toContain("{ href: '/projects/', label: 'Projects' }");
  });

  /**
   * Two scripts once bound the same menu button, so each tap opened the drawer
   * and shut it again. The phone menu is now a native `<details>`: it opens with
   * JS off and nothing binds a toggle button.
   */
  it('builds the phone menu as a <details> that no script binds', () => {
    expect(masthead).toMatch(/<details class="menu">\s*<summary/);
    const binders = srcFiles.filter((file) => source(file).includes('[data-nav-toggle]'));
    expect(binders).toEqual([]);
  });

  /** Two writers of the stored theme would race; the toggle is the only one. */
  it('lets only the masthead bind the theme toggle and write wc-theme', () => {
    expect(
      srcFiles.filter((file) =>
        /querySelector[^(]*\(\s*['"]\[data-theme-toggle\]['"]/.test(source(file)),
      ),
    ).toEqual(['src/components/Masthead.astro']);
    expect(
      srcFiles.filter((file) => /localStorage\.setItem\(\s*['"]wc-theme['"]/.test(source(file))),
    ).toEqual(['src/components/Masthead.astro']);
    // Hidden without JS: nothing could switch it.
    expect(masthead).toMatch(/<button[^>]*class="[^"]*\bjs-only\b[^"]*"[^>]*data-theme-toggle/);
  });

  /**
   * PrivyRoot portals into `#account-slot-root` by id and account-boot mounts
   * `#privy-root` by id, so a second AccountNav would duplicate both ids.
   */
  it('renders exactly one AccountNav', () => {
    expect(masthead.match(/<AccountNav\b/g)).toHaveLength(1);
  });

  /**
   * The eight links, Search, theme and Sign in need 1215px of page. At 1200px with a 15px
   * scrollbar they had 1185px, and Sign in stuck out of the bar.
   */
  it('switches to the menu before the full bar runs out of room, everywhere at one width', () => {
    const widths = ['src/components/Masthead.astro', 'src/components/AccountNav.astro']
      .flatMap((file) => [...source(file).matchAll(/\((max|min)-width: ([\d.]+)px\)/g)])
      .map((m) => (m[1] === 'max' ? Number(m[2]) + 0.02 : Number(m[2])));
    expect(widths.length).toBeGreaterThanOrEqual(4);
    expect(new Set(widths)).toEqual(new Set([1240]));
  });

  /** account-boot opens Privy from any `[data-account-signin]`; without JS the link still goes to sign-in. */
  it('gives the phone sheet a plain Sign in link that account-boot picks up', () => {
    expect(masthead).toMatch(
      /<a class="btn menu-signin" href=\{signInHref\(Astro\.url\.hostname\)\} data-account-signin\s*>Sign in<\/a\s*>/,
    );
  });

  /**
   * Under 900px the bar's account slot is hidden while signed out. Once Privy has booted,
   * account-boot no longer catches the sheet's link, so the masthead hands the tap to
   * PrivyRoot's live button (only its inner `.account-slot` matches) instead of following
   * the no-JS href, and resets the "Opening sign-in…" label once PrivyRoot renders.
   */
  it('hands the sheet Sign in to the live Privy button once Privy is running', () => {
    const script = masthead.slice(masthead.indexOf('<script>'));
    expect(script).toContain("signin?.addEventListener('click'");
    expect(script).toContain('if (e.defaultPrevented) return;');
    expect(script).toContain("slotRoot?.querySelector<HTMLElement>('.account-slot .account-join')");
    expect(script).toMatch(/e\.preventDefault\(\);[\s\S]*live\.click\(\);/);
    expect(script).toMatch(/new MutationObserver[\s\S]*signin\.removeAttribute\('aria-busy'\)/);
  });

  /**
   * While Privy loads, the slot holds a placeholder, not the live button. Preventing the tap first
   * left it doing nothing; it must follow the href to the /me/ gate. The handler runs here as written.
   */
  it('lets a sheet Sign in tap follow its href while Privy is still loading', () => {
    const script = masthead.slice(masthead.indexOf('<script>'));
    const body = /signin\?\.addEventListener\('click', \(e\) => \{\n([\s\S]*?)\n {2}\}\);/.exec(
      script,
    )?.[1];
    expect(body, 'the sheet Sign in handler moved').toBeDefined();
    const onTap = new Function('e', 'slotRoot', 'menu', body!.replace(/<HTMLElement>/g, '')) as (
      e: object,
      slotRoot: object,
      menu: object,
    ) => void;
    const tap = (slot: 'empty' | 'placeholder' | 'live') => {
      const e = { defaultPrevented: false, preventDefault: () => (e.defaultPrevented = true) };
      const menu = { open: true };
      let clicks = 0;
      const button = {
        matches: (selector: string) =>
          slot === 'placeholder' && selector === '.account-placeholder',
        click: () => (clicks += 1),
      };
      onTap(e, { querySelector: () => (slot === 'empty' ? null : button) }, menu);
      return { followsHref: !e.defaultPrevented, clicks, menuOpen: menu.open };
    };
    expect(tap('empty')).toEqual({ followsHref: true, clicks: 0, menuOpen: true });
    expect(tap('placeholder')).toEqual({ followsHref: true, clicks: 0, menuOpen: true });
    expect(tap('live')).toEqual({ followsHref: false, clicks: 1, menuOpen: false });
  });

  /** The open sheet locks the page behind it, for scrolling and for assistive tech. */
  it('makes the page behind the open menu inert and unscrollable', () => {
    expect(masthead).toMatch(/menu\.addEventListener\('toggle'[\s\S]*el\.inert = menu\.open;/);
    // Not <html>: that turns body (overflow-x: hidden) into the sticky bar's scroller.
    expect(masthead).toContain("document.body.style.overflow = menu.open ? 'hidden' : '';");
    expect(masthead).not.toContain('root.style.overflow');
  });

  /** With JS off nothing sets `inert`, so CSS hides the covered page from Tab. */
  it('hides the page under the open sheet without JS', () => {
    expect(masthead).toMatch(
      /:global\(body:has\(\.masthead \.menu\[open\]\) > :is\(\.skip-link, main, footer\)\) \{\s*visibility: hidden;/,
    );
  });

  /** A back/forward-cache restore or another tab skips the head script. */
  it('reads the saved theme again on a cache restore and on a change in another tab', () => {
    expect(masthead).toContain(
      "addEventListener('pageshow', (e) => e.persisted && rereadTheme());",
    );
    expect(masthead).toContain(
      "addEventListener('storage', (e) => e.key === 'wc-theme' && rereadTheme());",
    );
    expect(masthead).toMatch(
      /function rereadTheme\(\) \{\s*try \{\s*const t = localStorage\.getItem\('wc-theme'\);/,
    );
  });

  /** Tab past the sheet's last item lands on <body> (the page is inert): that closes it too. */
  it('closes the menu when Tab leaves it, but not on a click on the sheet', () => {
    expect(masthead).toContain("document.addEventListener('pointerdown', () => (tabbed = false));");
    expect(masthead).toContain("tabbed = e.key === 'Tab';");
    expect(masthead).toContain('(tabbed || now !== document.body) && !menu.contains(now)');
  });

  /** The menu button shows a cross while the sheet is open, from CSS, so it holds with JS off. */
  it('swaps the menu icon for a close icon while the menu is open', () => {
    expect(masthead).toMatch(
      /<summary class="icon-btn">[\s\S]*class="i-menu"[\s\S]*class="i-close"[\s\S]*<\/summary>/,
    );
    expect(masthead).toMatch(/\.menu \.i-close,\s*\.menu\[open\] \.i-menu \{\s*display: none;/);
    expect(masthead).toMatch(/\.menu\[open\] \.i-close \{\s*display: block;/);
  });

  /** The root's scroll-padding covers the sticky bar: a focused control in it must not scroll the page. */
  it('keeps focus in the bar from scrolling the page', () => {
    expect(masthead).toMatch(
      /\.masthead-inner :global\(:is\(a, button, summary\):not\(\.menu-sheet \*\)\) \{\s*scroll-margin-top: calc\(-1 \* \(var\(--nav-h\) \+ 1rem\)\);/,
    );
  });

  /** Colour alone does not mark the current page (WCAG 1.4.1). */
  it('underlines the current page in the phone sheet', () => {
    expect(masthead).toMatch(
      /\.menu-sheet a\[aria-current\] \{[^}]*text-decoration: underline 1px var\(--clay\);/,
    );
  });

  /** `active` is a slash-less prefix ('/events') and the nav hrefs end in '/', so a bare startsWith marked nothing. */
  it('marks the current section against the slashed nav hrefs', () => {
    const body = /const current = \(href: string\) => (.+);/.exec(masthead)?.[1] ?? 'false';
    const current = new Function('active', 'href', `return ${body};`) as (
      active: string,
      href: string,
    ) => boolean;
    expect(current('/events', '/events/')).toBe(true);
    expect(current('/discover', '/discover/')).toBe(true);
    expect(current('/', '/events/')).toBe(false);
    expect(current('/eventsx', '/events/')).toBe(false);
    expect(masthead.match(/aria-current=\{current\(/g)).toHaveLength(4);
  });

  /**
   * `#privy-root` sits inside the masthead's flex row. As a block it took a
   * flex gap of its own and pushed the account control ~20px off the column
   * edge on every page; the island it replaced was `display: contents`.
   */
  it('keeps the Privy mount point out of the masthead layout', () => {
    expect(source('src/components/AccountNav.astro')).toMatch(
      /#privy-root\s*\{\s*display:\s*contents;/,
    );
  });

  /**
   * "WITH" is clay, and clay on clear glass over a busy photo fell to 2:1 (batch 024). The capsule's
   * brand end frosts with the page colour as the bar turns readable, under the content; the solid
   * bars paint over it. The frost's strength is what measured 4.91:1 or better, so a change here
   * needs the wordmark measured again (check-motion.mjs glass).
   */
  it('frosts the brand end of the glass bar so "WITH" stays readable', () => {
    expect(masthead).toMatch(
      /\.masthead-inner \{[^}]*--brand-frost: calc\(0\.8 - 0\.6 \* var\(--bar-clear\)\);/,
    );
    expect(masthead).toMatch(
      /\.masthead-inner::after \{[^}]*content: '';[^}]*inset: 0;[^}]*z-index: -1;[^}]*background: linear-gradient\(\s*90deg,\s*color-mix\(in srgb, var\(--paper\) calc\(var\(--brand-frost\) \* 100%\), transparent\) 195px,\s*transparent 245px\s*\);/,
    );
    // Where glass cannot be read the bar is solid paper, which covers the frost beneath it.
    expect(masthead).toMatch(
      /@supports not \(backdrop-filter: blur\(1px\)\) \{\s*\.masthead \.masthead-inner \{\s*background: var\(--paper\);/,
    );
    expect(masthead).toMatch(
      /@media print, \(prefers-reduced-transparency: reduce\) \{\s*\.masthead \.masthead-inner \{\s*backdrop-filter: none;\s*background: var\(--paper\);/,
    );
  });

  /**
   * Firefox before 128 has backdrop-filter but not @property, so the registered default never
   * applies there: without a declared value every tint, blur and shadow on the bar drops out and
   * it turns see-through (batch 024). Before 121 it has no :has() either, so the open menu cannot
   * drop the glass and the blurred capsule boxes the sheet in; there the bar stays solid.
   */
  it('keeps the bar readable without @property or :has()', () => {
    expect(masthead).toMatch(/\n {2}\.masthead-inner \{[^}]*\n {4}--bar-clear: 0;\n/);
    expect(masthead).toMatch(
      /@supports not selector\(:has\(\*\)\) \{\s*\.masthead \.masthead-inner \{\s*backdrop-filter: none;\s*background: var\(--paper\);/,
    );
  });

  /** The theme switch cross-fades where the browser can, and never with reduced motion. */
  it('cross-fades the theme switch only with motion allowed', () => {
    expect(masthead).toMatch(
      /'startViewTransition' in document &&\s*!matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches\s*\)\s*document\.startViewTransition\(flipTheme\);\s*else flipTheme\(\);/,
    );
  });

  /**
   * Without the hero's scroll stage (reduced motion, no scroll timelines, a short screen) the bar is
   * clear over the sky only for the home page's first 40px; with the stage, Hero.astro's timeline
   * decides.
   */
  it('keeps the bar clear over the home sky only near the top', () => {
    expect(masthead).toMatch(
      /if \(document\.querySelector\('\.hero-top'\)\) \{\s*const mark = \(\) => document\.documentElement\.classList\.toggle\('bar-over-sky', scrollY < 40\);\s*addEventListener\('scroll', mark, \{ passive: true \}\);\s*mark\(\);/,
    );
    expect(masthead).toMatch(/:global\(html\.bar-over-sky\) \.masthead-inner \{\s*--bar-clear: 1;/);
  });
});
