/**
 * THE BROWSER'S FILTER AND THE SERVER'S FILTER, OVER THE SAME DATA.
 *
 * /projects/ used to be filtered by `listPublicProjects()` in SQL, per
 * request. It is one prebuilt page now and `src/lib/directory-filter.ts`
 * filters it in the browser, so a link such as /projects/?event=…&q=… has to
 * show what it showed before. This runs both over one PGlite database and
 * asks for the same slugs, the same total and the same pill counts: by event,
 * type, city, status, links, a search, and combinations of them.
 *
 * The card goes through the attributes the page writes and the script reads
 * (`cardAttributes` → `cardFromDataset`), so the comparison covers that step.
 *
 * Synthetic data only.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../db/testing';
import * as schema from '../db/schema';
import {
  BUILD_STATUSES,
  cardAttributes,
  cardFromDataset,
  directoryHref,
  facetCounts,
  filterCard,
  INDEPENDENT,
  isFiltered,
  matchesDirectory,
  normaliseDirectoryQuery,
  PROJECT_CATEGORIES,
  searchWords,
  type FilterCard,
} from '../src/lib/directory-filter';
import {
  allPublicProjectCards,
  listPublicProjects,
  type PublicProjectCard,
} from '../src/server/public/projects';

let db: TestDatabase;
let cards: PublicProjectCard[];
/** Each card as the browser reads it back off the page. */
let onPage: { slug: string; card: FilterCard }[];

/** `data-dir-card` → `dirCard`, as `HTMLElement.dataset` names it. */
const asDataset = (attributes: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(attributes).map(([name, value]) => [
      name.replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()),
      value,
    ]),
  );

beforeAll(async () => {
  db = await createTestDatabase();
  const [bhopal, indore] = await db
    .insert(schema.cities)
    .values(
      ['Bhopal', 'Indore'].map((name) => ({
        slug: name.toLowerCase(),
        name,
        region: 'Madhya Pradesh',
        lat: 23,
        lon: 77,
        blurb: name,
        status: 'published' as const,
      })),
    )
    .returning({ id: schema.cities.id });

  const event = (o: Partial<typeof schema.events.$inferInsert> & { slug: string; date: string }) =>
    db
      .insert(schema.events)
      .values({
        title: o.slug,
        format: 'hackathon',
        cityId: bhopal!.id,
        startTime: '10:00',
        venueName: 'Hall',
        summary: 'A day.',
        status: 'published',
        ...o,
      })
      .returning({ id: schema.events.id })
      .then((rows) => rows[0]!.id);

  const fable = await event({
    slug: 'df-fable-day',
    title: 'Bhopal | Claude Code Build Day - Fable 5.1',
    shortTitle: 'Fable Build Day',
    date: '2026-09-20',
  });
  const lab = await event({
    slug: 'df-impact-lab',
    title: 'Claude Impact Lab',
    date: '2026-09-15',
  });
  const indoreDay = await event({
    slug: 'df-indore-day',
    title: 'Indore Build Day',
    date: '2026-08-01',
    cityId: indore!.id,
  });
  const hidden = await event({ slug: 'df-hidden-day', date: '2026-09-25', status: 'draft' });

  const ids: Record<string, string> = {};
  const mk = async (key: string, o: Partial<typeof schema.projects.$inferInsert> = {}) => {
    const [row] = await db
      .insert(schema.projects)
      .values({
        slug: `df-${key}`,
        title: key,
        category: 'product',
        publicationStatus: 'published',
        status: 'published',
        moderationState: 'clean',
        contentAuthority: 'baserow',
        ...o,
      })
      .returning({ id: schema.projects.id });
    ids[key] = row!.id;
  };

  await mk('alpha', {
    title: 'Alpha Traffic Signals',
    summary: 'Counts cars at a junction.',
    description: 'Reads the camera feed and times the lights.\n\nBuilt for Bhopal roads.',
    builtAtEventId: fable,
    category: 'agent',
    buildStatus: 'functional',
    tags: ['vision', 'civic-tech'],
    url: 'https://a.example',
    repoUrl: 'https://github.com/x/a',
    videoUrl: 'https://youtu.be/a',
  });
  await mk('beta', {
    title: 'Beta Kisan Helper',
    summary: 'Crop advice in Hindi.',
    builtAtEventId: fable,
    buildStatus: 'prototype',
    repoUrl: 'https://github.com/x/b',
    videoUrl: 'https://youtu.be/b',
  });
  await mk('gamma', {
    title: 'Gamma',
    description: 'A traffic dashboard for the control room.',
    builtAtEventId: lab,
    category: 'developer-tool',
    buildStatus: 'partial',
    repoUrl: 'https://github.com/x/g',
  });
  await mk('delta', {
    title: 'Delta 100%_done',
    builtAtEventId: indoreDay,
    category: 'agent',
    buildStatus: 'functional',
    url: 'https://d.example',
  });
  await mk('epsilon', {
    title: 'Epsilon',
    summary: 'No event at all.',
    category: 'research',
    // An empty string is still a link to SQL (`IS NOT NULL`).
    url: '',
  });
  await mk('zeta', { title: 'Zeta', builtAtEventId: hidden, url: 'https://z.example' });
  await mk('eta', {
    title: 'Eta',
    builtAtEventId: lab,
    category: 'agent',
    buildStatus: 'functional',
    url: 'https://e.example',
    repoUrl: 'https://github.com/x/e',
  });
  // Never public: no filter may count or show them.
  await mk('draft', { builtAtEventId: fable, publicationStatus: 'draft', status: 'draft' });
  await mk('held', { builtAtEventId: fable, moderationState: 'restricted' });
  await mk('gone', { builtAtEventId: fable, deletedAt: new Date() });

  await db.insert(schema.projectCredits).values([
    { projectId: ids.beta!, displayName: 'Team Kisan Mitra', role: 'Team', position: 0 },
    { projectId: ids.beta!, displayName: 'Meera Joshi', role: 'Design', position: 1 },
    { projectId: ids.gamma!, displayName: 'Arjun Rao', position: 0 },
  ]);
  const [credited, archived] = await db
    .insert(schema.builders)
    .values([
      {
        slug: 'df-farah',
        name: 'Farah Khan',
        cityId: bhopal!.id,
        role: 'Builder',
        status: 'published',
      },
      // A takedown: not credited, so not found by name either.
      {
        slug: 'df-zubin',
        name: 'Zubin Mistry',
        cityId: bhopal!.id,
        role: 'Builder',
        status: 'archived',
      },
    ])
    .returning({ id: schema.builders.id });
  await db.insert(schema.projectBuilders).values([
    { projectId: ids.eta!, builderId: credited!.id, position: 0 },
    { projectId: ids.eta!, builderId: archived!.id, position: 1 },
  ]);

  cards = await allPublicProjectCards(db);
  onPage = cards.map((card) => ({
    slug: card.slug,
    card: cardFromDataset(asDataset(cardAttributes(filterCard(card)))),
  }));
}, 60_000);

afterAll(async () => {
  await db?.$close();
});

/** Every page of the server's answer: it returns 60 at a time. */
async function server(search: string) {
  const query = normaliseDirectoryQuery(new URLSearchParams(search));
  const first = await listPublicProjects(db, query);
  const slugs = first.items.map((p) => p.slug);
  for (let page = 2; page <= first.pageCount; page += 1) {
    slugs.push(...(await listPublicProjects(db, { ...query, page })).items.map((p) => p.slug));
  }
  return { result: first, slugs: slugs.sort() };
}

function browser(search: string) {
  const query = normaliseDirectoryQuery(new URLSearchParams(search));
  const slugs = onPage.filter(({ card }) => matchesDirectory(card, query)).map(({ slug }) => slug);
  return {
    slugs: slugs.sort(),
    counts: facetCounts(
      onPage.map(({ card }) => card),
      query,
    ),
  };
}

describe('the lists the two filters share', () => {
  it('names every project category and build status the database has', () => {
    expect([...PROJECT_CATEGORIES]).toEqual(schema.projectCategory.enumValues);
    expect([...BUILD_STATUSES]).toEqual(schema.projectBuildStatus.enumValues);
  });

  it('imports nothing, so no database module follows it into the browser', () => {
    const source = readFileSync('src/lib/directory-filter.ts', 'utf8');
    expect(source).not.toMatch(/^import /m);
    const script = readFileSync('src/scripts/directory.ts', 'utf8');
    const imports = [...script.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['@/lib/directory-filter', '@/lib/words']);
  });
});

describe('the browser shows what the server showed', () => {
  it('has the same public projects to begin with', async () => {
    const { result, slugs } = await server('');
    expect(result.total).toBe(7);
    expect(browser('').slugs).toEqual(slugs);
    expect(slugs).not.toEqual(expect.arrayContaining(['df-draft', 'df-held', 'df-gone']));
  });

  const QUERIES: [string, string][] = [
    ['one event', 'event=df-fable-day'],
    ['two events (OR)', 'event=df-fable-day&event=df-indore-day'],
    ['independent projects, which includes one on a hidden event', `event=${INDEPENDENT}`],
    ['an event or none', `event=df-impact-lab&event=${INDEPENDENT}`],
    ['an event that does not exist', 'event=df-no-such-day'],
    ['one type', 'category=agent'],
    ['two types (OR), as a comma list', 'category=agent,research'],
    ['an event city', 'city=bhopal'],
    ['the other event city', 'city=indore'],
    ['a status', 'status=functional'],
    ['two statuses (OR)', 'status=prototype&status=partial'],
    ['a live link', 'has=live'],
    ['a repository and a video (AND)', 'has=repo&has=video'],
    ['all three links', 'has=live&has=repo&has=video'],
    ['one word, in a title', 'q=kisan'],
    ['one word, in a description only', 'q=dashboard'],
    ['a two-word search: both words, anywhere', 'q=traffic+bhopal'],
    ['a two-word search across title and credit', 'q=gamma+arjun'],
    ['a word in upper case', 'q=TRAFFIC'],
    ['a tag', 'q=civic-tech'],
    ['an event title', 'q=impact'],
    ['an event short title', 'q=fable'],
    ['a team label', 'q=mitra'],
    ['an organiser credit', 'q=meera'],
    ['a credited builder', 'q=farah'],
    ['an archived builder, who is not credited', 'q=zubin'],
    ['a word that is nowhere', 'q=nothinghere'],
    ['a percent sign and an underscore, taken literally', 'q=100%25_done'],
    ['an underscore is not a wildcard', 'q=alph_'],
    ['event and type', 'event=df-impact-lab&category=agent'],
    ['search, links and city together', 'q=traffic&has=repo&city=bhopal'],
    ['type, status and a link', 'category=agent&status=functional&has=live'],
    [
      'everything at once',
      'event=df-fable-day&category=agent&city=bhopal&status=functional&has=video&q=camera',
    ],
    ['a filter that leaves nothing', 'category=campus'],
    ['an unknown type is dropped, not refused', 'category=nonsense'],
    ['sort and page change nothing here', 'category=agent&sort=name'],
  ];

  it.each(QUERIES)('%s (?%s): the same slugs and the same count', async (_name, search) => {
    const { result, slugs } = await server(search);
    const here = browser(search);
    expect(here.slugs).toEqual(slugs);
    expect(here.slugs).toHaveLength(result.total);
  });

  it.each(QUERIES)(
    '%s (?%s): the same numbers on the pills and the type options',
    async (_name, search) => {
      const { result } = await server(search);
      const { counts } = browser(search);
      // Every option the server lists, zero included; and the browser counts nothing else.
      for (const facet of result.facets.events) {
        expect(counts.events[facet.value] ?? 0, `event ${facet.value}`).toBe(facet.count);
      }
      for (const facet of result.facets.categories) {
        expect(counts.categories[facet.value] ?? 0, `type ${facet.value}`).toBe(facet.count);
      }
      const sum = (o: Record<string, number>) => Object.values(o).reduce((n, v) => n + v, 0);
      expect(sum(counts.events)).toBe(result.facets.events.reduce((n, f) => n + f.count, 0));
      expect(sum(counts.categories)).toBe(
        result.facets.categories.reduce((n, f) => n + f.count, 0),
      );
    },
  );

  it('is not vacuous: the queries above pick different projects', () => {
    const distinct = new Set(QUERIES.map(([, search]) => browser(search).slugs.join(',')));
    expect(distinct.size).toBeGreaterThan(15);
    expect(browser('q=traffic+bhopal').slugs).toEqual(['df-alpha']);
    expect(browser('has=repo&has=video').slugs).toEqual(['df-alpha', 'df-beta']);
    expect(browser(`event=${INDEPENDENT}`).slugs).toEqual(['df-epsilon', 'df-zeta']);
  });
});

describe('what a card carries', () => {
  it('each search word once, lower-cased, from every field the server searches', () => {
    const beta = cards.find((card) => card.slug === 'df-beta')!;
    const words = searchWords(beta).split(' ');
    expect(new Set(words).size).toBe(words.length);
    expect(words).toEqual(
      expect.arrayContaining([
        'beta',
        'kisan',
        'hindi.',
        'fable',
        'team',
        'mitra',
        'meera',
        'joshi',
      ]),
    );
    expect(words.join(' ')).toBe(words.join(' ').toLowerCase());
  });

  it('survives the trip through the page: attributes out, dataset back', () => {
    for (const card of cards) {
      const before = filterCard(card);
      expect(cardFromDataset(asDataset(cardAttributes(before))), card.slug).toEqual(before);
    }
    // A link column holding an empty string still counts, as `IS NOT NULL` does.
    expect(filterCard(cards.find((card) => card.slug === 'df-epsilon')!).has).toEqual(['live']);
  });

  it('knows a filtered view from the whole list, whatever sort or page the link carries', () => {
    const q = (search: string) => normaliseDirectoryQuery(new URLSearchParams(search));
    expect(isFiltered(q(''))).toBe(false);
    expect(isFiltered(q('sort=name&page=3'))).toBe(false);
    for (const search of [
      'q=a',
      'event=x',
      'category=agent',
      'city=x',
      'status=partial',
      'has=live',
    ]) {
      expect(isFiltered(q(search)), search).toBe(true);
    }
    // The address the script writes drops them.
    expect(directoryHref({ ...q('category=agent&sort=name&page=3'), sort: 'event', page: 1 })).toBe(
      '/projects/?category=agent',
    );
  });
});
