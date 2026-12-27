/**
 * WHAT EACH ROOM PRODUCED IN WRITING.
 *
 * The event page's "Written up" list carried three organiser recaps in an
 * inline map, with no way to tell a recap from an original listing and no
 * guard against one destination appearing twice. The archive refresh verified
 * event-scoped links for more past rooms, so they live here as one typed list:
 *
 * - `recap`     the organiser's own account of the room, after it happened;
 * - `follow-up` a later post that returns to the room without recapping it;
 * - `listing`   the original event page, kept as a source — never a CTA;
 * - `resource`  material the room produced or used, such as slides or code.
 *
 * Only links verified against a retained public source are listed. Photo
 * permissions, project associations and About copy keep their own authority;
 * this module holds reading links only.
 *
 * One post can be a legitimate reading on two rooms: The Origin Guild's 24
 * August follow-up looks back at the July Conversation and forward to the
 * August Impact Lab. It is listed on both pages under the label that is true
 * for each, and deduplication is per page, never across events.
 */
export type EventReadingKind = 'recap' | 'follow-up' | 'listing' | 'resource';

export interface EventReading {
  readonly href: string;
  readonly title: string;
  readonly sub?: string;
  readonly kind: EventReadingKind;
}

/**
 * Event slug → its reading links, in event order, then in the order the page
 * prints them.
 *
 * The three November entries with a 25–30 November byline predate batch 032
 * and are unchanged: same destination, title and credit the event page already
 * carried.
 */
const READINGS: Readonly<Record<string, readonly EventReading[]>> = {
  'claude-code-for-builders': [
    {
      href: 'https://x.com/aniketsahu_115/status/2028506712970600550',
      title: 'Prompt design and practical Claude workflows',
      sub: 'Aniket Sahu’s recap on X · 2 March 2026',
      kind: 'recap',
    },
  ],
  'claude-meetup': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_just-wrapped-up-the-official-launch-of-the-activity-7483573010973650944-D4nT',
      title: 'Launching the Claude Community in Bhopal',
      sub: 'Aniket Sahu’s recap on LinkedIn · 16 July 2026',
      kind: 'recap',
    },
  ],
  'claude-community-conversation': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_last-month-we-gathered-in-bhopal-for-a-claude-activity-7497584645547601920-ba82',
      title: 'From the July Claude Conversation to Impact Lab',
      sub: 'The Origin Guild’s follow-up on LinkedIn · 24 August 2026',
      kind: 'follow-up',
    },
  ],
  'getting-started-with-claude': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_claudebhopal-activity-7490383296548384768-em09',
      title: 'Getting started with Claude Code: workshop recap',
      sub: 'Aniket Sahu’s recap on LinkedIn · 4 August 2026',
      kind: 'recap',
    },
  ],
  'claude-code-workshop': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_claudebhopal-activity-7491059430109634560-RXqP',
      title: 'Claude Code in practice: building and debugging',
      sub: 'Aniket Sahu’s recap on LinkedIn · 6 August 2026',
      kind: 'recap',
    },
  ],
  'claude-code-workshop-part-two': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_claudebhopal-activity-7492314770201837568-wT0z',
      title: 'Project demos from the Claude Code workshop',
      sub: 'Aniket Sahu’s recap on LinkedIn · 9 August 2026',
      kind: 'recap',
    },
  ],
  'claude-meetup-indore': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_some-meetups-surprise-you-this-one-reminded-activity-7494830753164312576-wd-r',
      title: 'Indore’s first Claude meetup',
      sub: 'Aniket Sahu’s recap on LinkedIn · 16 August 2026',
      kind: 'recap',
    },
    {
      href: 'https://www.linkedin.com/posts/harshhsahu_claude-mcp-aiagents-activity-7494759089995137024-2Vn7',
      title: 'MCP and GTWY AI at the Indore meetup',
      sub: 'Harsh Sahu’s speaker notes on LinkedIn · 16 August 2026',
      kind: 'follow-up',
    },
  ],
  'claude-for-businesses': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_ai-adoption-looks-very-different-when-you-activity-7495213755023302656-kGdm',
      title: 'How businesses were using Claude in Bhopal',
      sub: 'The Origin Guild’s recap on LinkedIn · 17 August 2026',
      kind: 'recap',
    },
  ],
  'claude-code-impact-lab': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_last-month-we-gathered-in-bhopal-for-a-claude-activity-7497584645547601920-ba82',
      title: 'What teams built at the August Impact Lab',
      sub: 'The Origin Guild’s recap on LinkedIn · 24 August 2026',
      kind: 'recap',
    },
  ],
  'claude-for-college-builders': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_a-room-full-of-students-builders-and-people-activity-7499364101882556416-Ngft',
      title: 'From Claude Code to a browser automation demo',
      sub: 'The Origin Guild’s recap on LinkedIn · 29 August 2026',
      kind: 'recap',
    },
  ],
  'claude-meetup-delhi': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_claudedelhi-activity-7503159229550342144-0zkh',
      title: 'Building with Claude in Delhi NCR',
      sub: 'Aniket Sahu’s recap on LinkedIn · 8 September 2026',
      kind: 'recap',
    },
    {
      href: 'https://www.linkedin.com/posts/paramjitjaggi_claude-claudecommunity-autonomousenterprise-activity-7502358380540313600-o5aJ',
      title: 'The Autonomous Enterprise',
      sub: 'Paramjiit Jaggii’s speaker notes on LinkedIn · 6 September 2026',
      kind: 'follow-up',
    },
    {
      href: 'https://www.linkedin.com/posts/kashvi15_claudecommunity-womenintech-activity-7504869291809341441-tFZf',
      title: 'Lead generation with Claude and personal branding',
      sub: 'Kashvi Arora’s speaker notes on LinkedIn · 13 September 2026',
      kind: 'follow-up',
    },
  ],
  'claude-conversation-september': [
    {
      href: 'https://www.linkedin.com/feed/update/urn:li:activity:7505275954886385664',
      title: 'September Claude Conversation in Bhopal',
      sub: 'Abhishek Pratap Singh’s co-host recap on LinkedIn · 14 September 2026',
      kind: 'recap',
    },
  ],
  'claude-impact-lab-september': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_we-started-with-a-conversation-about-ai-and-activity-7506339768876818432-KdwV',
      title: 'How teams built on the September Claude Conversation',
      sub: 'Aniket Sahu’s recap on LinkedIn · 17 September 2026',
      kind: 'recap',
    },
  ],
  'claude-code-build-day-fable': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_47k-posts-bhopal-trending-on-x-and-then-activity-7508921300871188480-rCeh',
      title: 'What Bhopal built with Fable 5.1',
      sub: 'The Origin Guild’s recap on LinkedIn · 24 September 2026',
      kind: 'recap',
    },
  ],
  'agent-and-learn-workshop': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_claudebhopal-activity-7511502325786640385-qjFi',
      title: 'Inside the Agent & Learn workshop',
      sub: 'Aniket Sahu’s recap on LinkedIn · 1 October 2026',
      kind: 'recap',
    },
    {
      href: 'https://docs.google.com/presentation/d/1jeisjglENLuvTRHSXQVdWIpAo2J-SBcAbdL3uUdi3aw/edit?usp=sharing',
      title: 'AI Launch Scout: workshop slides',
      sub: 'Laksh Sadhwani’s Claude Managed Agents build-along · Google Slides',
      kind: 'resource',
    },
    {
      href: 'https://github.com/Laaaaksh/scout-ladder',
      title: 'AI Launch Scout: workshop code',
      sub: 'Laksh Sadhwani’s Scout Ladder repository · GitHub · An API key with credits is required to run it.',
      kind: 'resource',
    },
  ],
  'claude-for-everyone-bhopal': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_claudebhopal-activity-7513482657062764544-V75E',
      title: 'Claude for Everyone: the Bhopal meetup',
      sub: 'The Origin Guild’s recap on LinkedIn · 7 October 2026',
      kind: 'recap',
    },
  ],
  'claude-community-workshop': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_claudebhopal-activity-7515455671799300096-9SzV',
      title: "Inside the programme's day-one workshop",
      sub: 'The Origin Guild’s recap on LinkedIn · 12 October 2026',
      kind: 'recap',
    },
  ],
  'claude-code-impact-lab-october': [
    {
      href: 'https://www.instagram.com/p/DeZo1fDE-he/',
      title: 'In photos: Day 2 of Claude Impact Lab',
      sub: 'The Origin Guild’s recap on Instagram · 12 October 2026',
      kind: 'recap',
    },
    {
      href: 'https://github.com/Laaaaksh/bhopal-impact-lab-2026#readme-ov-file',
      title: 'Read the two Impact Lab challenge briefs',
      sub: 'Day 2 participant guide on GitHub · 11 October 2026',
      kind: 'resource',
    },
  ],
  'claude-code-workshop-october': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_claudebhopal-claudecode-activity-7516913915004596224-9EHt',
      title: 'What the October Claude Code workshop covered',
      sub: 'The Origin Guild’s recap on LinkedIn · 16 October 2026',
      kind: 'recap',
    },
  ],
  'claude-code-meetup-23-october': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_claudebhopal-claudecode-activity-7519735843721416704-1wPe',
      title: 'Claude Code workflows and Q&A in Bhopal',
      sub: 'The Origin Guild’s recap on LinkedIn · 24 October 2026',
      kind: 'recap',
    },
  ],
  'claude-for-founders-meetup-25-october': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_claudebhopal-claudeforfounders-startups-activity-7520481634031255552-P5Tg',
      title: 'Claude for Founders: workflow demos in Bhopal',
      sub: 'The Origin Guild’s recap on LinkedIn · 26 October 2026',
      kind: 'recap',
    },
  ],
  'claude-code-workshop-1-november': [
    {
      href: 'https://www.linkedin.com/posts/claude-community-bhopal_activity-7523380517451370496-s2bo',
      title: 'Building with Claude Code in Bhopal',
      sub: 'The Origin Guild’s recap, shared by Claude Community Bhopal on LinkedIn · 3 November 2026',
      kind: 'recap',
    },
  ],
  'claude-code-meetup-workshop-3-november': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_mumbai-showed-up-during-devcon-week-activity-7523819364664590336-FFKJ',
      title: 'Mumbai meetup recap: two project demos',
      sub: 'Aniket Sahu’s recap on LinkedIn · 4 November 2026',
      kind: 'recap',
    },
  ],
  'claude-code-workshop-7-november': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_most-developers-stop-at-claude-develop-activity-7526298537668775936-WHLG',
      title: 'Level Up: Claude Code on real projects',
      sub: 'Aniket Sahu’s recap on LinkedIn · 11 November 2026',
      kind: 'recap',
    },
  ],
  'claude-code-workshop-14-november': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_we-planned-a-workshop-at-the-last-minute-activity-7529016220768194560-rhXF',
      title: 'Why Ship It became an open meetup',
      sub: 'Aniket Sahu’s recap on LinkedIn · 19 November 2026',
      kind: 'recap',
    },
  ],
  'claude-meetup-18-november': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_everyone-talks-about-ai-few-people-show-activity-7530008355520614401-P5Wl',
      title: 'Claude at Work with Agrati Tech Labs',
      sub: 'Aniket Sahu’s recap on LinkedIn · 21 November 2026',
      kind: 'recap',
    },
  ],
  'claude-code-workshop-19-november': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_the-day-after-our-meetup-we-were-back-for-activity-7530011926899351552-Bwts',
      title: 'From Claude Code setup to a mini project',
      sub: 'Aniket Sahu’s recap on LinkedIn · 21 November 2026',
      kind: 'recap',
    },
  ],
  'claude-build-day-22-november': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_claudecommunitybhopal-activity-7531423048319627264-EvX_',
      title: 'Inside the Fable 5.2 Build Day',
      sub: 'Aniket Sahu’s recap on LinkedIn · 25 November 2026',
      kind: 'recap',
    },
    // The room is past, so the page renders no Register CTA and the listing
    // is otherwise unlinked. It stays a plain source line: no embed, no cover.
    {
      href: 'https://luma.com/claude-89py',
      title: 'Original event listing on Luma',
      kind: 'listing',
    },
  ],
  'claude-for-working-professionals-26-november': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_watching-someone-else-use-claude-at-work-activity-7532017602802425856-99sE',
      title: 'How Bhopal’s working professionals use Claude',
      sub: 'Aniket Sahu’s recap on LinkedIn · 27 November 2026',
      kind: 'recap',
    },
  ],
  'claude-code-workshop-for-government-officials-29-november': [
    {
      href: 'https://www.linkedin.com/feed/update/urn:li:activity:7533258344631894017/',
      title: 'Claude Code for public-sector work',
      sub: 'The Origin Guild’s recap on LinkedIn · 30 November 2026',
      kind: 'recap',
    },
  ],
  'claude-for-chartered-accountants-meetup-6-december': [
    {
      href: 'https://www.linkedin.com/posts/claude-community-bhopal_an-evening-of-curious-minds-live-demos-and-activity-7535777258158952448-jP2Z',
      title: 'Live demos and practical Claude workflows',
      sub: 'Claude Community Bhopal’s recap on LinkedIn · 7 December 2026',
      kind: 'recap',
    },
  ],
  'bhopal-elevencreative-claude-build-workshop': [
    {
      href: 'https://www.linkedin.com/posts/aniketsahu115_claudecommunitybhopal-activity-7538250030864994304-Vzvz',
      title: 'Story to Screen: Claude, ElevenLabs and HeyGen',
      sub: 'Aniket Sahu’s recap on LinkedIn · 14 December 2026',
      kind: 'recap',
    },
  ],
  'bhopal-claude-for-founders-meetup-and-workshop': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_what-happens-when-founders-skip-the-pitch-activity-7538607560099078144-AzIc',
      title: 'Founders on building with Claude in Bhopal',
      sub: 'The Origin Guild’s recap on LinkedIn · 15 December 2026',
      kind: 'recap',
    },
  ],
  'bhopal-claude-code-workshop-l5j0wisz': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_what-happens-when-a-room-full-of-developers-activity-7539277495590813696-thIm',
      title: 'Hands-on with Claude Code in Bhopal',
      sub: 'The Origin Guild’s recap on LinkedIn · 17 December 2026',
      kind: 'recap',
    },
  ],
  'bhopal-claude-code-build-day': [
    {
      href: 'https://www.linkedin.com/posts/claude-community-bhopal_%F0%9D%97%96%F0%9D%97%9F%F0%9D%97%94%F0%9D%97%A8%F0%9D%97%97%F0%9D%97%98-%F0%9D%97%96%F0%9D%97%A2%F0%9D%97%97%F0%9D%97%98-%F0%9D%97%95%F0%9D%97%A8%F0%9D%97%9C%F0%9D%97%9F%F0%9D%97%97-%F0%9D%97%97%F0%9D%97%94%F0%9D%97%AC-activity-7540071770733654016-RCUE',
      title: 'A voice assistant for Mac wins the Build Day',
      sub: 'Claude Community Bhopal’s recap on LinkedIn · 19 December 2026',
      kind: 'recap',
    },
  ],
  'claude-ai-for-creators-and-filmmakers-bhopal-claude-workshop': [
    {
      href: 'https://www.linkedin.com/posts/claude-community-bhopal_claude-ai-for-creators-and-filmmakers-bhopal-activity-7540386806802886656-hQal',
      title: 'Claude for filmmakers, from idea to audience',
      sub: 'Claude Community Bhopal’s recap on LinkedIn · 20 December 2026',
      kind: 'recap',
    },
  ],
  'bhopal-claude-code-workshop-sezluyqa': [
    {
      href: 'https://www.linkedin.com/posts/theoriginguild_claude-community-build-showcase-bhopal-activity-7542536984678838272-0wqm',
      title: 'An open-ended build and showcase session',
      sub: 'The Origin Guild’s recap on LinkedIn · 26 December 2026',
      kind: 'recap',
    },
  ],
};

/**
 * The September workshop's retained listing supplies a pre-event programme,
 * so its agenda rows are labelled as announced rather than promised as what
 * happened. Every other room keeps the forward-looking heading.
 */
const ANNOUNCED_AGENDA_EVENTS = new Set(['claude-code-workshop-september']);

/**
 * A destination key that treats `www.` and a trailing slash as the same page,
 * so the archive cannot list one source twice under two spellings. A string
 * that is not a URL falls back to itself, trimmed.
 */
export function readingKey(href: string): string {
  try {
    const url = new URL(href);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    return `${host}${path}${url.search}`;
  } catch {
    return href.trim().replace(/\/+$/, '');
  }
}

/** Keep the first entry for each destination; later equivalents are dropped. */
export function dedupeByDestination<T extends { href: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = readingKey(item.href);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A printed line in the "Written up" list: a link, a title and an optional byline. */
export interface WrittenEntry {
  readonly href: string;
  readonly title: string;
  readonly sub?: string;
}

/**
 * The page's "Written up" list: this event's own readings first, then the
 * stories, use cases and guides the data selectors add beside them. One
 * destination appears once, and the event's readings keep their order.
 */
export function writtenForEvent(
  slug: string,
  beside: readonly WrittenEntry[] = [],
): WrittenEntry[] {
  return dedupeByDestination([...readingForEvent(slug), ...beside]);
}

/** The reading links for one event, in page order, one per destination. */
export function readingForEvent(slug: string): EventReading[] {
  return dedupeByDestination(Object.hasOwn(READINGS, slug) ? READINGS[slug] : []);
}

/** The agenda label for one event: announced for the retained past listing. */
export function agendaHeadingFor(slug: string): string {
  return ANNOUNCED_AGENDA_EVENTS.has(slug) ? 'Announced agenda' : 'What happens';
}
