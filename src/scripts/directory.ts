/**
 * THE DIRECTORY'S FILTERS.
 *
 * /projects/ is one prebuilt page that carries every public card. This hides
 * the ones a filter rules out. Without this file every project is listed and
 * the toolbar is not shown.
 *
 *   · the URL is the state: `?q=…&event=…&category=…`, and the older `city`,
 *     `status` and `has`. It is read on load and on back/forward, and written
 *     when a control changes. `sort` and `page` are ignored;
 *   · picking an event or a type applies at once. Search applies after a short
 *     pause and replaces the history entry, so Back does not step through
 *     every keystroke. Arrow keys along the event pills do the same after the
 *     first one, so Back does not step through every pill either;
 *   · the toolbar says what the URL says. The search box is the one exception,
 *     and only while it is being typed in;
 *   · a card that does not match gets `hidden`, and so does a group with none
 *     left. While a filter is on, `[data-directory]` carries `data-filtering`
 *     and every "Show N more" is open, so no match sits behind one;
 *   · the pill and type counts, the active filters and the count line follow.
 *
 * The rules are `src/lib/directory-filter.ts`: the ones the server applied
 * when it did the filtering.
 */
import {
  cardFromDataset,
  directoryHref,
  facetCounts,
  isFiltered,
  matchesDirectory,
  normaliseDirectoryQuery,
  type DirectoryQuery,
} from '@/lib/directory-filter';
import { plural } from '@/lib/words';

type LabelGroup = 'events' | 'categories' | 'cities' | 'statuses' | 'has';
const LABEL_GROUPS: LabelGroup[] = ['events', 'categories', 'cities', 'statuses', 'has'];

const root = document.querySelector<HTMLElement>('[data-directory]');
const form = document.querySelector<HTMLFormElement>('#dir-form');

// After every constant above: `enhance` runs at once and reads them.
if (root && form) enhance(root, form);

function enhance(root: HTMLElement, form: HTMLFormElement) {
  const results = root.querySelector<HTMLElement>('[data-dir-results]')!;
  const swap = root.querySelector<HTMLElement>('[data-dir-swap]')!;
  const count = root.querySelector<HTMLElement>('[data-dir-count]')!;
  const search = root.querySelector<HTMLInputElement>('[data-dir-q]')!;
  const type = root.querySelector<HTMLSelectElement>('[data-dir-category]')!;
  const radios = [...form.querySelectorAll<HTMLInputElement>('input[type="radio"][name="event"]')];
  const chipsTemplate = root.querySelector<HTMLTemplateElement>('template[data-dir-chips]');
  const emptyTemplate = root.querySelector<HTMLTemplateElement>('template[data-dir-empty]');
  /** What an active filter is called on its pill; an unknown value shows as itself. */
  const labels = JSON.parse(root.dataset.dirLabels ?? '{}') as Partial<
    Record<LabelGroup, Record<string, string>>
  >;
  // An own property only: `?event=constructor` is a valid slug, and a plain lookup would name
  // its pill after `Object.prototype.constructor`.
  const named = (group: LabelGroup, value: string) => {
    const names = labels[group];
    return names && Object.hasOwn(names, value) ? names[value]! : value;
  };

  const cards = [...root.querySelectorAll<HTMLElement>('[data-dir-card]')].map((el) => ({
    el,
    card: cardFromDataset(el.dataset),
  }));
  /** A group's meta line ends with its count ("… · 76 projects"); a filter shows its own. */
  const COUNT = /\d+ projects?$/;
  const groups = [...root.querySelectorAll<HTMLElement>('[data-dir-groups] > section')].map(
    (el) => {
      const meta = el.querySelector<HTMLElement>('.group-title .meta');
      return {
        el,
        cards: cards.filter((c) => el.contains(c.el)),
        more: el.querySelector<HTMLDetailsElement>('details'),
        /** Whether "Show N more" was open before a filter opened it. */
        wasOpen: false,
        meta,
        metaText: meta?.textContent ?? '',
      };
    },
  );

  /** The search box's debounce timer. */
  let typing: number | undefined;
  let filtering = false;
  /** The key that is about to change the event pill was an arrow. */
  let byArrow = false;
  /** Arrow keys are moving along the event pills: the first one pushed, the rest replace it. */
  let arrowing = false;

  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const read = () => normaliseDirectoryQuery(new URLSearchParams(location.search));
  /** The address of a view. `sort` and `page` are not written: this page has one order and one page. */
  const href = (query: DirectoryQuery) => directoryHref({ ...query, sort: 'event', page: 1 });

  /**
   * Make the page show what the query says: the cards, the toolbar, the pills and the counts.
   * `typed` is the search box's own change: the box is left alone then, because writing the
   * normalised text back would eat a space the visitor has just typed. Every other change
   * (Back and Forward, a pill that removes a filter, "Clear all") writes the box, wherever
   * the cursor is.
   */
  function apply(query: DirectoryQuery, typed = false) {
    const now = isFiltered(query);

    let total = 0;
    for (const { el, card } of cards) {
      const match = matchesDirectory(card, query);
      el.hidden = !match;
      if (match) total += 1;
    }
    for (const group of groups) {
      const visible = group.cards.filter((c) => !c.el.hidden).length;
      group.el.hidden = visible === 0;
      if (group.more) {
        if (now && !filtering) group.wasOpen = group.more.open;
        group.more.open = now ? true : filtering ? group.wasOpen : group.more.open;
      }
      if (group.meta) {
        group.meta.textContent = now
          ? group.metaText.replace(COUNT, plural(visible, 'project'))
          : group.metaText;
      }
    }
    filtering = now;
    root.toggleAttribute('data-filtering', now);

    // The toolbar says what the URL says.
    for (const radio of radios) {
      radio.checked = radio.value
        ? query.events.length === 1 && query.events[0] === radio.value
        : query.events.length === 0;
    }
    if (!typed) search.value = query.q ?? '';
    type.value = query.categories[0] ?? '';

    // Each count is what picking that option would give, with the other filters still on.
    const facets = facetCounts(
      cards.map((c) => c.card),
      query,
    );
    for (const el of root.querySelectorAll<HTMLElement>('[data-count^="events:"]')) {
      const key = el.dataset.count!.slice('events:'.length);
      const n =
        key === '*'
          ? Object.values(facets.events).reduce((sum, v) => sum + v, 0)
          : (facets.events[key] ?? 0);
      el.textContent = String(n);
    }
    for (const option of type.options) {
      if (!option.value) continue;
      const name = named('categories', option.value);
      option.textContent = `${name} (${facets.categories[option.value] ?? 0})`;
    }

    // The filters in play, each one a pill that removes itself.
    swap.querySelector('.dir-chips')?.remove();
    const chips = [
      ...(query.q ? [{ label: `“${query.q}”`, href: href({ ...query, q: undefined }) }] : []),
      ...LABEL_GROUPS.flatMap((group) =>
        (query[group] as string[]).map((value) => ({
          label: named(group, value),
          href: href({ ...query, [group]: (query[group] as string[]).filter((v) => v !== value) }),
        })),
      ),
    ];
    if (chips.length && chipsTemplate) {
      const list = chipsTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
      const model = list.querySelector<HTMLElement>('[data-dir-chip]')!;
      for (const chip of chips) {
        const item = model.cloneNode(true) as HTMLElement;
        item.querySelector('a')!.setAttribute('href', chip.href);
        item.querySelector('[data-dir-chip-label]')!.textContent = chip.label;
        model.before(item);
      }
      model.remove();
      swap.prepend(list);
    }

    swap.querySelector('.dir-empty')?.remove();
    if (now && total === 0 && emptyTemplate) {
      swap.append(emptyTemplate.content.firstElementChild!.cloneNode(true));
    }

    // Always has text, so focus lands on something said aloud; shown only while a filter is on.
    const line = `${plural(total, 'project')} ${total === 1 ? 'matches' : 'match'}.`;
    if (count.textContent !== line) count.textContent = line;
    count.classList.toggle('visually-hidden', !now || total === 0);
  }

  /**
   * The query the toolbar describes. The filters it has no control for (city, status, links) ride
   * along from the URL, so changing the event or the type keeps them.
   * ponytail: an old link with several events or types shows them as pills, but a radio and a
   * select hold one each; the next toolbar change keeps only the one chosen.
   */
  function fromForm(): DirectoryQuery {
    const current = read();
    const data = new FormData(form);
    const params = new URLSearchParams();
    for (const key of ['q', 'event', 'category']) {
      const value = String(data.get(key) ?? '').trim();
      if (value) params.set(key, value);
    }
    const next = normaliseDirectoryQuery(params);
    return { ...next, cities: current.cities, statuses: current.statuses, has: current.has };
  }

  /** Move to a view: write its address, then show it. `typed`: see `apply`. */
  function go(query: DirectoryQuery, mode: 'push' | 'replace', after?: () => void, typed = false) {
    // A search still waiting on its pause is out of date the moment anything else moves the
    // page. Left running, it would replace the history entry the visitor had just reached.
    window.clearTimeout(typing);
    // Any move ends a run of arrow keys; the pill handler below starts the next one.
    arrowing = false;
    const url = href(query);
    if (url !== location.pathname + location.search) {
      if (mode === 'push') history.pushState({ directory: true }, '', url);
      else history.replaceState({ directory: true }, '', url);
    }
    apply(read(), typed);
    after?.();
  }

  // From the sticky toolbar a shorter list can leave the page scrolled past it:
  // bring the results' top back into view. Focus stays on the control.
  const reveal = () => {
    if (results.getBoundingClientRect().top < 0)
      results.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
  };

  // ── changes ───────────────────────────────────────────────────────────
  // An event pill or the type select applies at once; the search box has its own pause below.
  form.addEventListener('change', (event) => {
    const t = event.target;
    if (t instanceof HTMLInputElement && t.type === 'radio') {
      // Arrowing along the pills on a phone: bring the whole pill into the sideways row.
      t.closest('label')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      // An arrow key checks each pill it passes. The first one is a new history entry, so Back
      // returns to where the visitor started; the ones after it replace that entry, or six
      // arrows would take six Backs.
      const run = byArrow;
      byArrow = false;
      go(fromForm(), run && arrowing ? 'replace' : 'push', reveal);
      arrowing = run;
    } else if (t instanceof HTMLSelectElement) go(fromForm(), 'push', reveal);
  });

  // Which pill changes came from an arrow key. The key comes first, then the change it causes.
  form.addEventListener('keydown', (event) => {
    const t = event.target;
    byArrow = t instanceof HTMLInputElement && t.type === 'radio' && event.key.startsWith('Arrow');
  });
  // A click or a tap on a pill is never part of a run, whatever key came before it.
  form.addEventListener('pointerdown', () => {
    byArrow = false;
    arrowing = false;
  });
  // The run ends when focus leaves the pills.
  form.addEventListener('focusout', (event) => {
    const to = event.relatedTarget;
    if (!(to instanceof HTMLInputElement && to.type === 'radio')) arrowing = false;
  });

  root.addEventListener('input', (event) => {
    const t = event.target;
    if (!(t instanceof HTMLInputElement) || !t.matches('[data-dir-q]')) return;
    window.clearTimeout(typing);
    typing = window.setTimeout(() => go(fromForm(), 'replace', undefined, true), 200);
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    go(fromForm(), 'push');
  });

  // The pills that remove a filter, "Clear all" and the empty state's "Show all" stay on the
  // page; project and event links do not.
  swap.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('.dir-chips a, .dir-empty a');
    if (
      !link ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || url.pathname !== '/projects/') return;
    event.preventDefault();
    go(normaliseDirectoryQuery(url.searchParams), 'push', () => {
      // The link is gone (its list was drawn again), so focus moves to the count, which says
      // what the visitor now sees. Where the count is only announced (no filter left), focus
      // goes to the checked event pill instead, so a sighted keyboard user sees it land.
      if (!document.contains(link)) {
        const target = count.classList.contains('visually-hidden')
          ? form.querySelector<HTMLInputElement>('input[name="event"]:checked')
          : count;
        target?.focus({ preventScroll: target === count });
      }
    });
  });

  // Back and forward show the address they land on, the search box included: neither moves
  // the cursor out of it.
  window.addEventListener('popstate', () => {
    window.clearTimeout(typing);
    arrowing = false;
    apply(read());
  });

  apply(read());

  // A link such as /projects/?event=… can check a pill that starts past the fade:
  // centre it in its row. Only the row scrolls, never the page.
  const checkedPill = form.querySelector('input[name="event"]:checked')?.closest('label');
  const pillRow = checkedPill?.parentElement;
  if (checkedPill && pillRow) {
    const pill = checkedPill.getBoundingClientRect();
    const row = pillRow.getBoundingClientRect();
    pillRow.scrollLeft += pill.left - row.left - (row.width - pill.width) / 2;
  }
}
