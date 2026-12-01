/**
 * Release fixes after review: the directory host, email local parts, IPv6
 * forms that wrap private IPv4, regional LinkedIn hosts, YouTube identity,
 * NUL bytes in search, and "How Claude was used" fragments.
 */
import { readFileSync } from 'node:fs';
import { getTransformedRoutes } from '@vercel/routing-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  routeDirectoryHost,
  DIRECTORY_HOST,
  homeHref,
  signInHref,
} from '../src/lib/directory-host';
import { isPrivateHost } from '../src/lib/url-safety';
import {
  classifyUrl,
  comparableUrl,
  extractUrlTokens,
  linksInCell,
} from '../scripts/import/lib/links';
import {
  normaliseDirectoryQuery,
  MAX_PAGE_SIZE,
  DEFAULT_PAGE_SIZE,
} from '../src/server/public/projects';
import {
  claudeUsageFrom,
  splitSentences,
} from '../scripts/import/sources/event-archive-2026-09/index';

/**
 * The subdomain used to serve the directory at its own root. The public pages
 * are built ahead of time now, and a file on the CDN is the same for every
 * host: `/` there would have been the homepage. So the subdomain only
 * redirects.
 */
describe('projects.withclaude.in', () => {
  it('sends its root to the directory on www, keeping the query string', () => {
    expect(routeDirectoryHost(DIRECTORY_HOST, '/', '')).toEqual({
      kind: 'redirect',
      to: 'https://www.withclaude.in/projects/',
    });
    expect(routeDirectoryHost(DIRECTORY_HOST, '/', '?event=a&category=agent')).toEqual({
      kind: 'redirect',
      to: 'https://www.withclaude.in/projects/?event=a&category=agent',
    });
  });

  it('serves nothing itself: project pages, assets and the report endpoint go to www too', () => {
    for (const p of [
      '/projects/',
      '/projects/disha/',
      '/_astro/x.js',
      '/_image/',
      '/_server-islands/x/',
      '/api/reports/',
      '/favicon.svg',
      '/robots.txt',
    ]) {
      expect(routeDirectoryHost(DIRECTORY_HOST, p, ''), p).toEqual({
        kind: 'redirect',
        to: `https://www.withclaude.in${p}`,
      });
    }
  });

  it('sends everything else to the same path on www', () => {
    expect(routeDirectoryHost(DIRECTORY_HOST, '/events/claude-impact-lab-september/', '')).toEqual({
      kind: 'redirect',
      to: 'https://www.withclaude.in/events/claude-impact-lab-september/',
    });
    expect(routeDirectoryHost('PROJECTS.withclaude.in', '/me/projects/new/', '?x=1')).toEqual({
      kind: 'redirect',
      to: 'https://www.withclaude.in/me/projects/new/?x=1',
    });
    // Not a prefix trick: "/projectsX" is not the directory.
    expect(routeDirectoryHost(DIRECTORY_HOST, '/projectsx/', '').kind).toBe('redirect');
  });

  it('points home and sign-in at the main site from the directory host only', () => {
    expect(homeHref(DIRECTORY_HOST)).toBe('https://www.withclaude.in/');
    expect(signInHref('Projects.WithClaude.in')).toBe('https://www.withclaude.in/me/');
    for (const h of ['www.withclaude.in', 'withclaude.in', 'with-claude.vercel.app', 'localhost']) {
      expect(homeHref(h), h).toBe('/');
      expect(signInHref(h), h).toBe('/me/');
    }
  });

  it('never loads sign-in on the directory host (its account calls would be redirected cross-origin)', () => {
    const nav = readFileSync('src/components/AccountNav.astro', 'utf8');
    expect(nav).toContain('const appId = onDirectoryHost ? undefined :');
    expect(nav).toContain('href={signInHref(Astro.url.hostname)} data-account-signin');
    expect(readFileSync('src/components/Breadcrumbs.astro', 'utf8')).toContain(
      "crumb.href === '/' ? homeHref(Astro.url.hostname)",
    );
    expect(readFileSync('src/components/NotFound.astro', 'utf8')).toContain(
      'href={homeHref(Astro.url.hostname)}',
    );
  });

  it('emits BreadcrumbList JSON-LD only where the trail is visible (from three crumbs)', () => {
    expect(readFileSync('src/components/Breadcrumbs.astro', 'utf8')).toContain(
      'crumbs.length > 2 && (',
    );
    expect(readFileSync('src/layouts/Base.astro', 'utf8')).toContain(
      '...(breadcrumbs.length > 2 ? [breadcrumbSchema(breadcrumbs)] : []),',
    );
  });

  it('the edge rules in vercel.json and the middleware agree on every path', () => {
    // Prerendered pages never reach the middleware, so the edge rules alone
    // route them: both must send every path to the same place.
    const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
    const { routes, error } = getTransformedRoutes({ redirects: vercel.redirects });
    expect(error).toBeNull();
    type HostRule = {
      src: string;
      status?: number;
      headers?: { Location?: string };
      has?: { type: string; value?: unknown }[];
    };
    const rules = (routes ?? [])
      .filter((r): r is typeof r & HostRule => 'src' in r)
      .filter((r) => r.has?.some((h) => h.type === 'host' && h.value === DIRECTORY_HOST));
    expect(rules).toHaveLength(2);
    /** Where the edge sends a path on the directory host: the first rule that matches, as Vercel applies them. */
    const edge = (path: string): string | undefined => {
      for (const rule of rules) {
        const match = new RegExp(rule.src).exec(path);
        if (match)
          return rule.headers!.Location!.replace(/\$(\d)/g, (_, n) => match[Number(n)] ?? '');
      }
      return undefined;
    };
    for (const rule of rules) expect(rule.status).toBe(307);
    const paths = [
      '/projects/',
      '/projects/disha/',
      '/_astro/x.js',
      '/_image/',
      '/_image',
      '/_server-islands/x/',
      '/api/reports/',
      '/favicon.svg',
      '/apple-touch-icon.png',
      '/robots.txt',
      '/site.webmanifest',
      '/fonts/a.woff2',
      '/_vercel/insights/script.js',
      '/_vercel/insights/view',
      '/events/claude-impact-lab-september/',
      '/me/',
      '/join/',
      '/api/member/bootstrap/',
      '/builders/',
      '/projectsx/',
    ];
    for (const p of ['/', ...paths]) {
      const route = routeDirectoryHost(DIRECTORY_HOST, p, '');
      expect(route.kind, p).toBe('redirect');
      expect(edge(p), p).toBe(route.kind === 'redirect' ? route.to : undefined);
    }
    // `/` is the directory's old address: it goes to the directory, not to the homepage.
    expect(edge('/')).toBe('https://www.withclaude.in/projects/');
  });

  it('the middleware has nothing left to rewrite to: it only redirects', () => {
    const middleware = readFileSync('src/middleware.ts', 'utf8');
    expect(middleware).not.toContain('rewrite');
    expect(middleware).toContain(
      "if (route.kind === 'redirect') return context.redirect(route.to, 302);",
    );
  });

  // The project page is one file for every host now, so it has one Report control.
  it('a project page no longer changes with the host', () => {
    const page = readFileSync('src/pages/projects/[slug].astro', 'utf8');
    expect(page).not.toMatch(/isDirectoryHost|MAIN_ORIGIN|Astro\.url/);
    expect(page).toMatch(/<div class="js-only">\s*<ReportModal/);
  });

  it('leaves every other host alone', () => {
    for (const h of [
      'www.withclaude.in',
      'withclaude.in',
      'with-claude.vercel.app',
      'localhost',
      'projects.withclaude.in.evil.com',
    ]) {
      expect(routeDirectoryHost(h, '/', '').kind, h).toBe('pass');
      expect(routeDirectoryHost(h, '/events/x/', '').kind, h).toBe('pass');
    }
  });
});

/**
 * The script used to fetch each filtered view from the server and swap it in.
 * The page is prebuilt now and carries every card, so the script filters it
 * where it stands: there is no request to race, abort or fail. What it still
 * has to get right is the history and the focus.
 */
describe('the directory script after review', () => {
  const script = readFileSync('src/scripts/directory.ts', 'utf8');

  // `enhance` runs as the module loads and reads the constants beside it. Called above one of
  // them, it threw before drawing the pills or the count (a `const` cannot be read early).
  it('starts only once every module-level constant exists', () => {
    const start = script.indexOf('if (root && form) enhance(root, form);');
    expect(start).toBeGreaterThan(-1);
    const after = script.slice(start, script.indexOf('function enhance('));
    expect(after).not.toMatch(/^(const|let) /m);
  });

  it('filters the page it is on: it makes no request, so nothing can arrive late or fail', () => {
    expect(script).not.toMatch(/\bfetch\(|AbortController|DOMParser|aria-busy/);
    expect(script).toContain('const match = matchesDirectory(card, query);');
  });

  // The server used to escape the search text and the event names. The script writes them now
  // (the chips, the count line), so it sets text and clones the page's own templates.
  it('writes the search text and the labels as text, never as markup', () => {
    for (const source of [script, readFileSync('src/scripts/event-clock.ts', 'utf8')]) {
      expect(source).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment/);
    }
    expect(script).toContain(
      "item.querySelector('[data-dir-chip-label]')!.textContent = chip.label;",
    );
  });

  it('back/forward shows the address it lands on, and the toolbar follows', () => {
    expect(script).toMatch(
      /window\.addEventListener\('popstate', \(\) => \{\s*window\.clearTimeout\(typing\);\s*arrowing = false;\s*apply\(read\(\)\);\s*\}\);/,
    );
    // `apply` sets the pills, the search box and the type from the query it was given.
    expect(script).toMatch(
      /radio\.checked = radio\.value\s*\? query\.events\.length === 1 && query\.events\[0\] === radio\.value\s*: query\.events\.length === 0;/,
    );
    // The box is written on every path but its own typing. It used to be skipped whenever the
    // cursor was in it, and Back does not move the cursor: the box kept words the page no
    // longer applied. The suite below runs it.
    expect(script).toContain("if (!typed) search.value = query.q ?? '';");
    expect(script).not.toContain('activeElement');
    expect(script).toContain("type.value = query.categories[0] ?? '';");
  });

  it('any move cancels a pending search pause, so it cannot overwrite the entry a Back just reached', () => {
    // Declared before go(), and cleared before go() does anything else.
    expect(script).toMatch(
      /let typing: number \| undefined;[\s\S]*function go\([^{]*\{\s*(?:\/\/[^\n]*\s*)*window\.clearTimeout\(typing\);/,
    );
    // And it is that same timer the search box sets: a handler keeping its
    // pause in another variable would pass the line above and miss the fix.
    expect(script).toMatch(
      /matches\('\[data-dir-q\]'\)\) return;[\s\S]{0,120}typing = window\.setTimeout\(/,
    );
  });

  it('typing replaces the history entry; a pill, the type and Enter add one', () => {
    expect(script).toContain(
      "typing = window.setTimeout(() => go(fromForm(), 'replace', undefined, true), 200);",
    );
    // The type and Enter. A pill adds one too, unless an arrow key is moving along them.
    expect(script.match(/go\(fromForm\(\), 'push'/g)).toHaveLength(2);
    expect(script).toContain("go(fromForm(), run && arrowing ? 'replace' : 'push', reveal);");
    // The same address is never pushed twice.
    expect(script).toContain('if (url !== location.pathname + location.search) {');
  });

  it('removing a filter moves focus off the pill that is gone', () => {
    expect(script).toContain('if (!document.contains(link)) {');
    // The focus call sits inside that guard, so a link that is still there is never moved.
    expect(script).toMatch(/if \(!document\.contains\(link\)\) \{[\s\S]{0,400}target\?\.focus\(/);
  });

  it('focus after that lands somewhere visible: the checked pill when the count is hidden', () => {
    expect(script).toMatch(
      /count\.classList\.contains\('visually-hidden'\)\s*\? form\.querySelector<HTMLInputElement>\('input\[name="event"\]:checked'\)\s*: count;/,
    );
  });

  it('a pill or type change from the sticky toolbar brings the results back into view', () => {
    // Both the radio and the select branch.
    expect(script.match(/go\(fromForm\(\), [^)]*'push', reveal\)/g)).toHaveLength(2);
    expect(script).toMatch(
      /results\.getBoundingClientRect\(\)\.top < 0\)\s*results\.scrollIntoView\(/,
    );
  });

  it('only the links that change the filter stay on the page; a project or event link navigates', () => {
    expect(script).toContain("closest<HTMLAnchorElement>('.dir-chips a, .dir-empty a');");
    expect(script).toContain(
      "if (url.origin !== location.origin || url.pathname !== '/projects/') return;",
    );
  });
});

/**
 * The script itself, run. There is no DOM in this suite, so it gets a stand-in with just the
 * controls it reads: the search box, three event pills, the type menu, two cards, and a
 * history that Back can walk. What a real browser adds (which key fires which event, where
 * focus goes) is checked in Chrome by the tester's `history.mjs`.
 */
describe('the directory script, run', () => {
  class Input {
    checked = false;
    constructor(
      public type: string,
      public value = '',
    ) {}
    closest() {
      return null;
    }
    matches(selector: string) {
      return selector === '[data-dir-q]' && this.type === 'search';
    }
    scrollIntoView() {}
  }
  class Select {
    value = '';
    options = [];
  }
  type Listener = (event: Record<string, unknown>) => void;

  async function open(address: string, labels: Record<string, Record<string, string>> = {}) {
    const listeners: Record<string, Listener> = {};
    const on = (name: string) => (type: string, fn: Listener) => {
      listeners[`${name}:${type}`] = fn;
    };
    const search = new Input('search');
    const type = new Select();
    const radios = [new Input('radio', ''), new Input('radio', 'a'), new Input('radio', 'b')];
    const cards = [
      {
        dataset: { dirCard: '', event: 'a', category: 'agent', search: 'ai helper' },
        hidden: false,
      },
      { dataset: { dirCard: '', event: 'b', category: 'agent', search: 'weather' }, hidden: false },
    ];
    const chips: string[] = [];
    const pill = () => {
      const label = {
        set textContent(text: string) {
          chips.push(text);
        },
      };
      const item = {
        querySelector: (selector: string) => (selector === 'a' ? { setAttribute() {} } : label),
        cloneNode: () => pill(),
        before() {},
        remove() {},
      };
      return item;
    };
    const part: Record<string, unknown> = {
      '[data-dir-results]': { getBoundingClientRect: () => ({ top: 0 }), scrollIntoView() {} },
      '[data-dir-swap]': {
        querySelector: () => null,
        prepend() {},
        append() {},
        addEventListener: on('swap'),
      },
      '[data-dir-count]': {
        textContent: '',
        classList: { toggle() {}, contains: () => false },
        focus() {},
      },
      '[data-dir-q]': search,
      '[data-dir-category]': type,
      'template[data-dir-chips]': {
        content: { firstElementChild: { cloneNode: () => ({ querySelector: () => pill() }) } },
      },
    };
    const root = {
      dataset: { dirLabels: JSON.stringify(labels) },
      querySelector: (selector: string) => part[selector] ?? null,
      querySelectorAll: (selector: string) => (selector === '[data-dir-card]' ? cards : []),
      toggleAttribute() {},
      addEventListener: on('root'),
    };
    const form = {
      querySelectorAll: () => radios,
      querySelector: () => radios.find((radio) => radio.checked) ?? null,
      addEventListener: on('form'),
    };

    // A history Back can walk: `entries[at]` is the address in the bar.
    const entries = [address];
    let at = 0;
    const calls: string[] = [];
    const location = {
      origin: 'https://www.withclaude.in',
      pathname: '/projects/',
      get search() {
        return entries[at]!.replace(/^[^?]*/, '');
      },
      get href() {
        return this.origin + entries[at]!;
      },
    };
    const write = (mode: string) => (_state: unknown, _title: string, url: string) => {
      calls.push(`${mode} ${url}`);
      if (mode === 'push') entries.splice(++at, Infinity, url);
      else entries[at] = url;
    };

    vi.useFakeTimers();
    vi.stubGlobal('HTMLInputElement', Input);
    vi.stubGlobal('HTMLSelectElement', Select);
    vi.stubGlobal(
      'FormData',
      class {
        get(key: string) {
          if (key === 'q') return search.value;
          if (key === 'category') return type.value;
          return radios.find((radio) => radio.checked)?.value ?? '';
        }
      },
    );
    vi.stubGlobal('location', location);
    vi.stubGlobal('history', { pushState: write('push'), replaceState: write('replace') });
    vi.stubGlobal('window', {
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
      matchMedia: () => ({ matches: true }),
      addEventListener: on('window'),
    });
    vi.stubGlobal('document', {
      // The cursor is in the search box throughout: neither Back nor a click on a link moves it
      // in every browser.
      activeElement: search,
      contains: () => true,
      querySelector: (selector: string) =>
        selector === '[data-directory]' ? root : selector === '#dir-form' ? form : null,
    });
    vi.resetModules();
    await import('../src/scripts/directory');

    const fire = (target: string, event: Record<string, unknown> = {}) =>
      listeners[target]!({ preventDefault() {}, ...event });
    return {
      search,
      radios,
      cards,
      chips,
      calls,
      address: () => entries[at]!,
      /** Type in the box and wait out its pause. */
      typeIn(text: string) {
        search.value = text;
        fire('root:input', { target: search });
        vi.advanceTimersByTime(200);
      },
      /** Check a pill: by a click, or by an arrow key from the pill before it. */
      pick(radio: Input, by: 'click' | 'arrow') {
        if (by === 'arrow') fire('form:keydown', { target: radio, key: 'ArrowRight' });
        else fire('form:pointerdown');
        for (const each of radios) each.checked = each === radio;
        fire('form:change', { target: radio });
      },
      back() {
        at -= 1;
        fire('window:popstate');
      },
      /** A click on a link in the results: the pill that removes a filter, or "Clear all". */
      follow(href: string) {
        fire('swap:click', { target: { closest: () => ({ href }) }, button: 0 });
      },
    };
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows what the address says when the page opens', async () => {
    const page = await open('/projects/?event=a&q=ai');
    expect(page.search.value).toBe('ai');
    expect(page.radios.map((radio) => radio.checked)).toEqual([false, true, false]);
    expect(page.cards.map((card) => card.hidden)).toEqual([false, true]);
    expect(page.calls).toEqual([]);
  });

  // The tester's steps: pick an event, type a word, press Back. The cursor never leaves the box.
  it('after Back the search box says what the address says, cursor in it or not', async () => {
    const page = await open('/projects/');
    page.pick(page.radios[1]!, 'click');
    page.typeIn('ai');
    expect(page.address()).toBe('/projects/?q=ai&event=a');

    page.back();
    expect(page.address()).toBe('/projects/');
    expect(page.search.value).toBe('');
    expect(page.cards.map((card) => card.hidden)).toEqual([false, false]);

    // The next pill filters on the pill alone, not on the old words as well.
    page.pick(page.radios[2]!, 'click');
    expect(page.address()).toBe('/projects/?event=b');
  });

  it('leaves the box alone while it is typed in, so a trailing space is not eaten', async () => {
    const page = await open('/projects/');
    page.typeIn('ai ');
    expect(page.search.value).toBe('ai ');
    expect(page.address()).toBe('/projects/?q=ai');
    expect(page.cards.map((card) => card.hidden)).toEqual([false, true]);
  });

  it('empties the box when its filter is removed by a link', async () => {
    const page = await open('/projects/?q=ai');
    page.follow('https://www.withclaude.in/projects/');
    expect(page.address()).toBe('/projects/');
    expect(page.search.value).toBe('');
  });

  it('typing replaces its entry; a clicked pill adds one each time', async () => {
    const page = await open('/projects/');
    page.typeIn('a');
    page.typeIn('ai');
    page.pick(page.radios[1]!, 'click');
    page.pick(page.radios[2]!, 'click');
    expect(page.calls).toEqual([
      'replace /projects/?q=a',
      'replace /projects/?q=ai',
      'push /projects/?q=ai&event=a',
      'push /projects/?q=ai&event=b',
    ]);
  });

  it('arrow keys along the pills add one entry, not one a pill, so one Back returns to the start', async () => {
    const page = await open('/projects/');
    page.pick(page.radios[1]!, 'arrow');
    page.pick(page.radios[2]!, 'arrow');
    page.pick(page.radios[1]!, 'arrow');
    expect(page.calls).toEqual([
      'push /projects/?event=a',
      'replace /projects/?event=b',
      'replace /projects/?event=a',
    ]);
    page.back();
    expect(page.address()).toBe('/projects/');

    // Back ended that run: the next arrow is a new entry, and so is a click after it.
    page.pick(page.radios[1]!, 'arrow');
    page.pick(page.radios[2]!, 'click');
    expect(page.calls.slice(3)).toEqual(['push /projects/?event=a', 'push /projects/?event=b']);
  });

  it('names a pill from the labels the page gave it, and never from Object.prototype', async () => {
    const known = await open('/projects/?event=a', { events: { a: 'Build Day' } });
    expect(known.chips).toEqual(['Build Day']);
    const hostile = await open('/projects/?event=constructor&q=x', { events: { a: 'Build Day' } });
    expect(hostile.chips).toEqual(['“x”', 'constructor']);
  });
});

describe('the directory page size', () => {
  it('is the largest bounded page', () => {
    expect(DEFAULT_PAGE_SIZE).toBe(60);
    expect(MAX_PAGE_SIZE).toBe(60);
  });
});

describe('search input', () => {
  it('drops control characters (a NUL used to fail the whole page)', () => {
    expect(normaliseDirectoryQuery(new URLSearchParams('q=%00')).q).toBeUndefined();
    expect(normaliseDirectoryQuery(new URLSearchParams('q=traffic%00%01ai')).q).toBe('traffic ai');
  });
});

describe('emails are never links', () => {
  it('no part of an address is extracted, whatever its local part looks like', () => {
    for (const email of [
      'first.dev@example.com',
      'contact: priya.in@example.org',
      'a.co.in@x.com',
      'first+tag.dev@x.com',
      'a.in_b@example.org',
      'x.app%y@z.io',
    ]) {
      expect(linksInCell(email, 'live').links, email).toEqual([]);
      expect(extractUrlTokens(email).tokens, email).toEqual([]);
    }
  });

  it('real links next to or after an @ still work', () => {
    expect(linksInCell('https://medium.com/@user/post', 'live').links.map((l) => l.url)).toEqual([
      'https://medium.com/@user/post',
    ]);
    expect(linksInCell('pothole.akshat.fun', 'live').links.map((l) => l.url)).toEqual([
      'https://pothole.akshat.fun/',
    ]);
    expect(
      linksInCell('demo: vandanai.in — mail me@x.com', 'live').links.map((l) => l.url),
    ).toEqual(['https://vandanai.in/']);
  });
});

describe('IPv6 forms that wrap a private address', () => {
  it('only ordinary global unicast is public', () => {
    for (const h of [
      '::1',
      '::',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::127.0.0.1',
      '64:ff9b::7f00:1',
      '2002:7f00:1::1',
      '2001:0:5ef5:79fd::1',
      '2001:db8::1',
      'fe80::1',
      'fec0::1',
      'fc00::1',
      'ff02::1',
      '[::1]',
      'nonsense::zz',
    ]) {
      expect(isPrivateHost(h), h).toBe(true);
    }
    for (const h of [
      '2606:4700:4700::1111',
      '2a00:1450:4001:82a::200e',
      '[2606:4700::6810:84e5]',
    ]) {
      expect(isPrivateHost(h), h).toBe(false);
    }
  });

  it('a trailing dot does not make a local name public', () => {
    for (const url of [
      'http://localhost./',
      'http://localhost../',
      'http://app.localhost./',
      'http://printer.local./',
      'http://metadata.google.internal./',
    ]) {
      expect(isPrivateHost(new URL(url).hostname), url).toBe(true);
      expect(classifyUrl(url, 'live'), url).toBe('private-host');
    }
    expect(isPrivateHost('example.com.')).toBe(false);
  });

  it('URL hosts in those forms are refused by the classifier', () => {
    expect(classifyUrl('http://[::ffff:127.0.0.1]/', 'live')).toBe('private-host');
    expect(classifyUrl('http://[64:ff9b::a9fe:a9fe]/latest', 'live')).toBe('private-host');
    expect(classifyUrl('http://2130706433/', 'live')).toBe('private-host'); // decimal 127.0.0.1
  });
});

describe('link typing details', () => {
  it('regional LinkedIn hosts are social, not a live demo', () => {
    expect(classifyUrl('https://in.linkedin.com/posts/someone_x', 'showcase')).toMatchObject({
      kind: 'post',
    });
    expect(classifyUrl('https://uk.linkedin.com/in/someone', 'live')).toMatchObject({
      kind: 'profile',
    });
  });

  it('a YouTube video is its id: two different videos never compare equal', () => {
    expect(comparableUrl('https://www.youtube.com/watch?v=AAA&si=1')).toBe(
      comparableUrl('https://youtu.be/AAA'),
    );
    expect(comparableUrl('https://youtube.com/watch?v=AAA')).not.toBe(
      comparableUrl('https://youtube.com/watch?v=BBB'),
    );
  });
});

describe('"How Claude was used" keeps whole sentences only', () => {
  it('does not split inside parentheses', () => {
    expect(
      splitSentences(
        'It reads the text (does the income match? does it add up?) and decides. Next.',
      ),
    ).toEqual(['It reads the text (does the income match? does it add up?) and decides.', 'Next.']);
  });

  it('drops list lead-ins and bracket fragments', () => {
    const solution =
      'Claude Opus reads the document — typography, OCR text, and cross-field logic (does the declared income match the bank statement? does the arithmetic hold?). Claude investigates the incident using simulated tools, including:\n* Log analysis';
    expect(claudeUsageFrom(solution)).toBe(
      'Claude Opus reads the document — typography, OCR text, and cross-field logic (does the declared income match the bank statement? does the arithmetic hold?).',
    );
  });
});
