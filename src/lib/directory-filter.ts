/**
 * THE DIRECTORY'S QUERY AND FILTER RULES, WITH NO DATABASE BEHIND THEM.
 *
 * /projects/ is one prebuilt page that carries every public card, and the
 * browser filters it (`src/scripts/directory.ts`). These are the rules
 * `filterWhere()` in `src/server/public/projects.ts` applies in SQL, so a link
 * such as /projects/?event=…&category=…&q=… shows what it showed when the
 * server filtered:
 *
 *   OR within a group   event A or event B; category X or Y; city; status
 *   AND across groups   (events) AND (categories) AND (cities) AND …
 *   AND within `has`    each link switch is a requirement
 *   search              every word must appear in the title, summary,
 *                       description, tags, event name or a credited name
 *
 * `tests/directory-filter.test.ts` runs both over the same PGlite data.
 *
 * This file imports nothing. The browser bundle loads it, so a database module
 * imported here would be shipped to every visitor.
 */

/** `project_category` in db/schema.ts. The test above fails if the two lists differ. */
export const PROJECT_CATEGORIES = [
  'product',
  'agent',
  'developer-tool',
  'research',
  'creative',
  'campus',
  'experiment',
  'startup',
] as const;
export type ProjectCategory = (typeof PROJECT_CATEGORIES)[number];

/** `project_build_status` in db/schema.ts. */
export const BUILD_STATUSES = ['functional', 'partial', 'prototype'] as const;
export type BuildStatus = (typeof BUILD_STATUSES)[number];

/**
 * SORTS, DEFINED.
 *
 *   event     the date the event was HELD, newest first. Projects with no
 *             public event ("independent") come after every dated one. Within
 *             an event, title A–Z. This is the default: an archive is read by
 *             event, and importing old projects today must not make them look
 *             new.
 *   recent    `published_at` — when the project first went public on this
 *             site (for an imported archive entry, when it was imported).
 *   name      title A–Z, case-insensitively.
 *   featured  an editor's `featured` flag, then its order — offered only when
 *             at least one public project is actually featured.
 *
 * Every sort ends with the slug, which is unique, so pages never overlap.
 * /projects/ shows the default order only; `sort` is still parsed, for
 * `listPublicProjects()`.
 */
export type DirectorySort = 'event' | 'recent' | 'name' | 'featured';
export const DIRECTORY_SORTS: DirectorySort[] = ['event', 'recent', 'name', 'featured'];

export type LinkRequirement = 'live' | 'repo' | 'video';
export const LINK_REQUIREMENTS: LinkRequirement[] = ['live', 'repo', 'video'];

/** The "no event" option in the event filter. Not a valid event slug (events never use it). */
export const INDEPENDENT = 'independent';

export interface DirectoryQuery {
  q?: string;
  /** Event slugs (OR), or `independent`. Empty means all events. */
  events: string[];
  categories: ProjectCategory[];
  /** Event-city slugs (OR). */
  cities: string[];
  statuses: BuildStatus[];
  /** Each is a requirement (AND). */
  has: LinkRequirement[];
  sort: DirectorySort;
  page: number;
  pageSize?: number;
}

const CATEGORY_VALUES = new Set<string>(PROJECT_CATEGORIES);
const STATUS_VALUES = new Set<string>(BUILD_STATUSES);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const MAX_VALUES = 12;

function many(params: URLSearchParams, name: string, accept: (v: string) => boolean): string[] {
  const values = params
    .getAll(name)
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter((v) => v && accept(v));
  return [...new Set(values)].slice(0, MAX_VALUES);
}

/**
 * Normalise untrusted query-string input. Unknown values are dropped rather
 * than rejected, so a stale shared link degrades to a wider result instead of
 * an error page. Repeated keys (`?event=a&event=b`) and comma lists are both
 * accepted; links the site writes use repeated keys.
 */
export function normaliseDirectoryQuery(params: URLSearchParams): DirectoryQuery {
  // Control characters are dropped: PostgreSQL refuses a NUL in text, and
  // none belongs in a search anyway (`?q=%00` used to fail the whole page).
  const q = (params.get('q') ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  const rawSort = params.get('sort') ?? '';
  // `newest` was the previous name of `recent`; old links keep working.
  const sort: DirectorySort =
    rawSort === 'newest'
      ? 'recent'
      : (DIRECTORY_SORTS as string[]).includes(rawSort)
        ? (rawSort as DirectorySort)
        : 'event';
  const page = Math.max(1, Math.min(500, Number.parseInt(params.get('page') ?? '1', 10) || 1));
  return {
    ...(q ? { q } : {}),
    events: many(params, 'event', (v) => SLUG_RE.test(v)),
    categories: many(params, 'category', (v) => CATEGORY_VALUES.has(v)) as ProjectCategory[],
    cities: many(params, 'city', (v) => SLUG_RE.test(v)),
    statuses: many(params, 'status', (v) => STATUS_VALUES.has(v)) as BuildStatus[],
    has: many(params, 'has', (v) =>
      (LINK_REQUIREMENTS as string[]).includes(v),
    ) as LinkRequirement[],
    sort,
    page,
  };
}

/** The canonical URL for a directory view. `page` 1 and the default sort are omitted. */
export function directoryHref(query: Partial<DirectoryQuery>, base = '/projects/'): string {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  for (const v of query.events ?? []) params.append('event', v);
  for (const v of query.categories ?? []) params.append('category', v);
  for (const v of query.cities ?? []) params.append('city', v);
  for (const v of query.statuses ?? []) params.append('status', v);
  for (const v of query.has ?? []) params.append('has', v);
  if (query.sort && query.sort !== 'event') params.set('sort', query.sort);
  if (query.page && query.page > 1) params.set('page', String(query.page));
  const qs = params.toString();
  return `${base}${qs ? `?${qs}` : ''}`;
}

// ── filtering in the browser ─────────────────────────────────────────────

/** A filter group. `sort` and `page` are not filters. */
export type FilterGroup = 'q' | 'events' | 'categories' | 'cities' | 'statuses' | 'has';

/** What the filter reads from one project: the columns `filterWhere()` reads, and no more. */
export interface FilterCard {
  /** Slug of the public event it was built at; null for an independent project. */
  event: string | null;
  category: string;
  /** The EVENT's city (the directory's "city"), not the project's own. */
  city: string | null;
  status: string | null;
  has: LinkRequirement[];
  /** `searchWords()`. */
  search: string;
}

/** The fields of a directory card (`PublicProjectCard`) the filter is built from. */
export interface FilterSource {
  title: string;
  summary: string | null;
  description: string | null;
  tags: string[];
  category: string;
  buildStatus: string | null;
  event: { slug: string; title: string; label: string; city: { slug: string } | null } | null;
  team: string | null;
  credits: { name: string }[];
  links: { live: string | null; repo: string | null; video: string | null };
}

/**
 * Everything a search reads, as unique lower-cased words.
 *
 * `filterWhere()` looks for each search word in the title, summary,
 * description, tags, event title, event short title and every credited name.
 * A search word holds no whitespace (`normaliseDirectoryQuery` splits on it),
 * so it can only ever sit inside one word of that text: keeping each word once
 * finds exactly what the full text would, in less HTML. `event.label` is the
 * short title where there is one.
 *
 * ponytail: a card names one team. A project with two "Team" credits is found
 * by the first only; carry every credit name on the card if that ever happens.
 */
export function searchWords(p: FilterSource): string {
  const text = [
    p.title,
    p.summary,
    p.description,
    p.tags.join(' '),
    p.event?.title,
    p.event?.label,
    p.team,
    ...p.credits.map((c) => c.name),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return [...new Set(text.split(/\s+/).filter(Boolean))].join(' ');
}

export function filterCard(p: FilterSource): FilterCard {
  return {
    event: p.event?.slug ?? null,
    category: p.category,
    city: p.event?.city?.slug ?? null,
    status: p.buildStatus,
    // `IS NOT NULL` in SQL: an empty string still counts as a link there.
    has: LINK_REQUIREMENTS.filter((h) => p.links[h] !== null && p.links[h] !== undefined),
    search: searchWords(p),
  };
}

/**
 * Does this card pass the query? `except` drops one group: that is how a pill
 * counts "what you would get if you picked this option instead", while every
 * other active group still applies.
 */
export function matchesDirectory(
  card: FilterCard,
  query: DirectoryQuery,
  except?: FilterGroup,
): boolean {
  if (except !== 'events' && query.events.length) {
    const hit = query.events.some((e) =>
      e === INDEPENDENT ? card.event === null : card.event === e,
    );
    if (!hit) return false;
  }
  if (except !== 'categories' && query.categories.length) {
    if (!(query.categories as string[]).includes(card.category)) return false;
  }
  if (except !== 'cities' && query.cities.length) {
    if (card.city === null || !query.cities.includes(card.city)) return false;
  }
  if (except !== 'statuses' && query.statuses.length) {
    if (card.status === null || !(query.statuses as string[]).includes(card.status)) return false;
  }
  if (except !== 'has' && !query.has.every((h) => card.has.includes(h))) return false;
  if (except !== 'q' && query.q) {
    const words = query.q.toLowerCase().split(' ').filter(Boolean).slice(0, 6);
    if (!words.every((word) => card.search.includes(word))) return false;
  }
  return true;
}

/** True when the query narrows anything. `sort` and `page` do not. */
export function isFiltered(query: DirectoryQuery): boolean {
  return Boolean(
    query.q ||
    query.events.length +
      query.categories.length +
      query.cities.length +
      query.statuses.length +
      query.has.length,
  );
}

/**
 * The numbers on the event pills and the type options, as `directoryFacets()`
 * counts them: each group with every active filter except its own. An
 * independent project counts under `INDEPENDENT`.
 */
export function facetCounts(
  cards: FilterCard[],
  query: DirectoryQuery,
): { events: Record<string, number>; categories: Record<string, number> } {
  const events: Record<string, number> = {};
  const categories: Record<string, number> = {};
  for (const card of cards) {
    if (matchesDirectory(card, query, 'events')) {
      const key = card.event ?? INDEPENDENT;
      events[key] = (events[key] ?? 0) + 1;
    }
    if (matchesDirectory(card, query, 'categories')) {
      categories[card.category] = (categories[card.category] ?? 0) + 1;
    }
  }
  return { events, categories };
}

// ── the card's attributes ────────────────────────────────────────────────

/** What the page writes on each card, and `cardFromDataset()` reads back. */
export function cardAttributes(card: FilterCard): Record<`data-${string}`, string> {
  return {
    'data-dir-card': '',
    'data-event': card.event ?? '',
    'data-category': card.category,
    'data-city': card.city ?? '',
    'data-status': card.status ?? '',
    'data-has': card.has.join(' '),
    'data-search': card.search,
  };
}

export function cardFromDataset(data: Record<string, string | undefined>): FilterCard {
  return {
    event: data.event || null,
    category: data.category ?? '',
    city: data.city || null,
    status: data.status || null,
    has: (data.has ?? '').split(' ').filter(Boolean) as LinkRequirement[],
    search: data.search ?? '',
  };
}
