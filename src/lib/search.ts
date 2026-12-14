/**
 * SEARCH THE COMMUNITY — the data-bound half.
 *
 * One flat index over the whole graph — people, projects, events, cities, use
 * cases, stories, guides — built at compile time from the same selectors every
 * page reads. There is no second copy of the record here and no search-only
 * content: if something is not published, it is not in the index.
 *
 * ── Why there is no model in this file ──────────────────────────────────
 *
 * The obvious version of this feature ships an LLM and calls the result
 * "AI search". For a few hundred records that is slower, less predictable and
 * less honest than matching strings, and it fails in the one way a directory
 * must not: by inventing a plausible answer.
 *
 * So the work is split in two, and the seam is the interesting part:
 *
 *   parseQuery(text, vocab)  →  SearchIntent     what is being asked for
 *   runSearch(index, intent) →  SearchResult[]   what the record contains
 *
 * `runSearch` only ever reads real records, so it cannot return something that
 * is not there. `parseQuery` is today a deterministic parser that reads city
 * names, entity words and Claude surfaces straight out of the data. When a
 * natural-language layer is worth adding, it replaces `parseQuery` alone — it
 * produces a `SearchIntent`, and everything downstream is unchanged. A model
 * would get to interpret the question; it would never get to answer it.
 *
 * The matcher itself is in `search-core.ts`, which imports no data so the
 * browser island can run the identical scoring as you type.
 */

import type { CitySignal, RecordSelectors } from '@/data/selectors';
import { eventSummary } from '@/lib/event-display';
import { formatName, lifecycleOf } from '@/lib/status';
import { ownSummary } from '@/lib/project-display';
import { SEARCH_KINDS, parseQuery, runSearch } from '@/lib/search-core';
import type { SearchRecord, SearchResult, SearchVocabulary } from '@/lib/search-core';

export * from '@/lib/search-core';

// =========================================================================
// BUILDING THE INDEX
// =========================================================================

const lower = (parts: (string | undefined)[]): string =>
  parts.filter(Boolean).join(' ').toLowerCase();

function personRecords(selectors: RecordSelectors): SearchRecord[] {
  return selectors.publicBuilders.map((builder) => {
    /**
     * Ambassador status is not a role a builder carries.
     *
     * It is granted by Anthropic, recorded in `ambassadors` with its
     * provenance, and rendered from there — both places that print role chips
     * already filter this exact value out for that reason, and the database
     * refuses to store it at all (a CHECK on `builders.roles`). Filtering here
     * too makes the index say the same thing as the page, and makes it say the
     * same thing whichever source the build read.
     */
    const roles = builder.roles.filter((role) => role !== 'ambassador');

    return {
      id: `person:${builder.slug}`,
      kind: 'person' as const,
      title: builder.name,
      subtitle: [selectors.cityName(builder.citySlug), builder.role].filter(Boolean).join(' · '),
      // Not the role: the meta line beside the summary already prints it.
      summary: builder.building || builder.bio || '',
      href: `/builders/${builder.slug}/`,
      facets: {
        city: builder.citySlug,
        category: roles[0],
        surfaces: (builder.claudeTools ?? []).map((t) => t.toLowerCase()),
      },
      terms: lower([
        builder.name,
        builder.role,
        builder.building,
        builder.bio,
        selectors.cityName(builder.citySlug),
        roles.join(' '),
        (builder.claudeTools ?? []).join(' '),
      ]),
      weight: builder.status === 'featured' ? 2 : 1,
    };
  });
}

/**
 * AMBASSADORS IN THE ONE INDEX. §39.
 *
 * §39 is explicit that there must be no separate ambassador search index and
 * one ranking model, so these are `SearchRecord`s of kind `person` in the same
 * list as the builders, scored by the same `runSearch()`. There is no second
 * index, no second ranker, and no ambassador-only query path.
 *
 * ── THE DUPLICATE THIS AVOIDS ────────────────────────────────────────────
 *
 * Most ambassadors also have a builder record — `ambassadors.builder_id` is
 * exactly that link — and `personRecords()` already indexes every public
 * builder. Indexing both would put the same human in the results twice, under
 * two URLs, which is precisely what §50's "one canonical ambassador appears
 * consistently" forbids.
 *
 * So an ambassador is indexed here ONLY when they have no builder record to be
 * found under. When they do have one, the builder entry is the canonical
 * search result and their ambassador page is reachable from it — the builder
 * profile renders the ambassador chip, and `ambassadorForBuilder()` is what
 * puts it there.
 *
 * The weight is 2 for the same reason a featured builder gets 2: a verified
 * ambassador is a strong match for a query about a place or the community, and
 * this is the one ranking signal the index has to express that.
 */
function ambassadorRecords(selectors: RecordSelectors): SearchRecord[] {
  return selectors.publicAmbassadors
    .filter((ambassador) => !selectors.builderForAmbassador(ambassador))
    .map((ambassador) => ({
      id: `ambassador:${ambassador.slug}`,
      kind: 'person' as const,
      title: ambassador.name,
      subtitle: [selectors.cityName(ambassador.citySlug), ambassador.title]
        .filter(Boolean)
        .join(' · '),
      summary:
        ambassador.bio ?? `${ambassador.title} in ${selectors.cityName(ambassador.citySlug)}.`,
      href: `/ambassadors/${ambassador.slug}/`,
      facets: {
        city: ambassador.citySlug,
        category: 'ambassador',
        surfaces: [],
      },
      terms: lower([
        ambassador.name,
        ambassador.title,
        ambassador.bio,
        selectors.cityName(ambassador.citySlug),
        'ambassador host organiser',
      ]),
      weight: 2,
    }));
}

function projectRecords(selectors: RecordSelectors): SearchRecord[] {
  return selectors.publicProjects.map((project) => ({
    id: `project:${project.slug}`,
    kind: 'project' as const,
    title: project.title,
    subtitle: [selectors.cityName(project.citySlug), formatName(project.category)].join(' · '),
    summary: ownSummary(project.summary) ?? '',
    href: `/projects/${project.slug}/`,
    facets: {
      city: project.citySlug,
      category: project.category,
      surfaces: (project.tags ?? []).map((t) => t.toLowerCase()),
    },
    terms: lower([
      project.title,
      project.summary,
      project.description,
      project.claudeUsage,
      selectors.cityName(project.citySlug),
      project.category,
      (project.tags ?? []).join(' '),
      selectors
        .buildersOf(project)
        .map((b) => b.name)
        .concat(selectors.builderNamesOf(project).map((b) => b.name))
        .join(' '),
    ]),
    weight: project.status === 'featured' ? 2 : 1,
    date: project.createdAt,
  }));
}

function eventRecords(selectors: RecordSelectors, now: Date): SearchRecord[] {
  return selectors.eventsChronological.map((event) => {
    const lifecycle = lifecycleOf(event, now);
    const ahead = lifecycle !== 'past' && lifecycle !== 'cancelled';
    return {
      id: `event:${event.slug}`,
      kind: 'event' as const,
      title: event.title,
      subtitle: [selectors.cityName(event.citySlug), formatName(event.format)].join(' · '),
      summary: eventSummary(event, selectors.cityName(event.citySlug)),
      href: `/events/${event.slug}/`,
      facets: { city: event.citySlug, format: event.format },
      terms: lower([
        event.title,
        event.summary,
        event.description,
        selectors.cityName(event.citySlug),
        event.format,
        event.venue.name,
        (event.host.organisations ?? []).join(' '),
      ]),
      // Anything still ahead outranks the archive: a search is usually a
      // question about what you can still turn up to.
      weight: ahead ? 3 : 1,
      date: event.date,
    };
  });
}

function cityRecords(signals: CitySignal[]): SearchRecord[] {
  return signals.map(({ city, state, eventCount, builderCount }) => ({
    id: `city:${city.slug}`,
    kind: 'city' as const,
    title: city.name,
    // Delhi is in Delhi: a state that repeats the name says nothing.
    subtitle: city.state === city.name ? '' : city.state,
    summary: '',
    href: `/cities/${city.slug}/`,
    facets: { city: city.slug, category: state },
    terms: lower([city.name, city.state, city.blurb, state.replace(/-/g, ' ')]),
    // Ranked by what is actually there, so searching a state name surfaces the
    // cities where something is happening first.
    weight:
      (state === 'ambassador-led' ? 4 : state === 'event-activity' ? 3 : 1) +
      Math.min(eventCount + builderCount, 4) / 10,
  }));
}

function useCaseRecords(selectors: RecordSelectors): SearchRecord[] {
  return selectors.useCasesChronological().map((useCase) => ({
    id: `use-case:${useCase.slug}`,
    kind: 'use-case' as const,
    title: useCase.title,
    subtitle: [
      useCase.citySlug ? selectors.cityName(useCase.citySlug) : undefined,
      formatName(useCase.category),
    ]
      .filter(Boolean)
      .join(' · '),
    summary: useCase.summary,
    href: `/use-cases/${useCase.slug}/`,
    facets: {
      city: useCase.citySlug,
      category: useCase.category,
      surfaces: useCase.tools.map((t) => t.toLowerCase()),
    },
    terms: lower([
      useCase.title,
      useCase.summary,
      useCase.problem,
      useCase.context,
      useCase.result,
      useCase.tools.join(' '),
      useCase.category,
      useCase.citySlug ? selectors.cityName(useCase.citySlug) : undefined,
      useCase.author.name,
    ]),
    weight: useCase.status === 'featured' ? 2 : 1,
    date: useCase.date,
  }));
}

function storyRecords(selectors: RecordSelectors): SearchRecord[] {
  return selectors.publicStories.map((story) => ({
    id: `story:${story.slug}`,
    kind: 'story' as const,
    title: story.title,
    subtitle: [
      story.citySlug ? selectors.cityName(story.citySlug) : undefined,
      formatName(story.kind),
    ]
      .filter(Boolean)
      .join(' · '),
    summary: story.standfirst,
    href: `/stories/${story.slug}/`,
    facets: { city: story.citySlug, category: story.kind },
    terms: lower([
      story.title,
      story.standfirst,
      (story.body ?? []).join(' '),
      story.author,
      story.citySlug ? selectors.cityName(story.citySlug) : undefined,
      story.kind,
    ]),
    weight: story.status === 'featured' ? 2 : 1,
    date: story.date,
  }));
}

function guideRecords(selectors: RecordSelectors): SearchRecord[] {
  return selectors.guidesChronological().map((guide) => ({
    id: `guide:${guide.slug}`,
    kind: 'guide' as const,
    title: guide.title,
    subtitle: 'Guide',
    summary: guide.standfirst,
    href: `/guides/${guide.slug}/`,
    facets: {},
    terms: lower([
      guide.title,
      guide.question,
      guide.standfirst,
      (guide.body ?? []).flatMap((block) => [block.heading, ...block.paragraphs]).join(' '),
      guide.author.name,
    ]),
    weight: guide.status === 'featured' ? 2 : 1,
    date: guide.modified ?? guide.published,
  }));
}

/**
 * The whole searchable record, ordered by kind and then by weight.
 *
 * Called once per build. The order it returns is the order `/discover`
 * renders, which is what makes the page useful with scripts blocked: it is a
 * complete, ranked, browsable index before anything is typed.
 */
export function buildSearchIndex(
  selectors: RecordSelectors,
  now: Date = new Date(),
): SearchRecord[] {
  const signals = selectors.citySignalsRanked(now);
  const all = [
    ...personRecords(selectors),
    ...ambassadorRecords(selectors),
    ...projectRecords(selectors),
    ...eventRecords(selectors, now),
    ...cityRecords(signals),
    ...useCaseRecords(selectors),
    ...storyRecords(selectors),
    ...guideRecords(selectors),
  ];

  return all.sort(
    (a, b) =>
      SEARCH_KINDS.indexOf(a.kind) - SEARCH_KINDS.indexOf(b.kind) ||
      b.weight - a.weight ||
      a.title.localeCompare(b.title),
  );
}

// =========================================================================
// VOCABULARY — what the parser is allowed to recognise
// =========================================================================

/**
 * The city names and Claude surfaces the parser may read out of a query.
 *
 * Serialised into `/discover` so the browser island parses queries exactly as
 * the server does. It is a few hundred bytes and it is derived, so it can
 * never name a city the atlas does not plot.
 */
export function searchVocabulary(selectors: RecordSelectors): SearchVocabulary {
  return {
    cities: selectors.publicCities.map((city) => ({ slug: city.slug, name: city.name })),
    surfaces: selectors.claudeSurfaces(),
    // Only formats that actually occur. The parser should not understand a
    // format nobody has run.
    formats: [...new Set(selectors.eventsChronological.map((event) => event.format))].sort(),
  };
}

/** Parse against the real record. The convenience wrapper for server callers. */
export function parse(selectors: RecordSelectors, input: string) {
  return parseQuery(input, searchVocabulary(selectors));
}

/** The whole round trip, for callers that only have a string. */
export function search(
  index: SearchRecord[],
  selectors: RecordSelectors,
  input: string,
): SearchResult[] {
  return runSearch(index, parse(selectors, input));
}
