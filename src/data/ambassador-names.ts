import type { IsoDate } from './types';

/**
 * Who is a Claude Community Ambassador in India, by name only.
 *
 * This is not the Ambassador record (`./ambassadors`). A name here is shown in
 * the "Ambassadors in India" list on /community/ and nowhere else: it does not
 * make a city Ambassador-led, it does not give an event its verified
 * treatment, it is not in the database, and it has no page of its own. Only
 * `src/pages/community.astro` imports this file.
 *
 * The record's rule still holds: nobody is listed on their own say-so or on a
 * third-party directory alone. Every name needs Anthropic's own ambassador page
 * or the person's own public profile or post stating the role, with the URL and
 * the date it was seen. Names with only third-party evidence stay out.
 */
export interface AmbassadorNameSource {
  url: `https://${string}`;
  /** `anthropic`: Anthropic's own page. `own`: the person's own profile or post. */
  kind: 'anthropic' | 'own';
  seen: IsoDate;
}

export interface ListedAmbassador {
  /** As the person publishes it. */
  name: string;
  city: string;
  sources: [AmbassadorNameSource, ...AmbassadorNameSource[]];
  /** The slug of their published Ambassador record, if they have one; that record supplies the link. */
  recordSlug?: string;
}

const ANTHROPIC_LIST = 'https://claude.com/community/ambassadors';

export const ambassadorNames: ListedAmbassador[] = [
  {
    name: 'Aniket Sahu',
    city: 'Bhopal',
    recordSlug: 'aniket-sahu',
    sources: [
      { url: ANTHROPIC_LIST, kind: 'anthropic', seen: '2026-12-14' },
      { url: 'https://luma.com/user/aniketsahu115', kind: 'own', seen: '2026-12-14' },
      { url: 'https://in.linkedin.com/in/aniketsahu115', kind: 'own', seen: '2026-12-14' },
    ],
  },
  {
    name: 'Shubhangi Gupta',
    city: 'Delhi',
    sources: [
      { url: ANTHROPIC_LIST, kind: 'anthropic', seen: '2026-12-14' },
      {
        url: 'https://www.linkedin.com/posts/knowshubhangi_claude-claudeambassador-claudecommunity-activity-7528176869872037888-fUxH',
        kind: 'own',
        seen: '2026-12-14',
      },
    ],
  },
  {
    name: 'Sumeet Doshi',
    city: 'Mumbai',
    sources: [
      { url: ANTHROPIC_LIST, kind: 'anthropic', seen: '2026-12-14' },
      { url: 'https://in.linkedin.com/in/sumeet-doshi', kind: 'own', seen: '2026-12-14' },
    ],
  },
];
