/**
 * THE EVENT PAGES' READING LINKS.
 *
 * Batch 032 added verified, event-scoped links to the "Written up" list. These
 * checks keep the three cards that predate the batch exactly as they were, and
 * hold the new entries to the same rules: one destination per page, truthful
 * recap/listing/resource labels, and no original listing turned into a
 * Register CTA.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  agendaHeadingFor,
  readingForEvent,
  readingKey,
  writtenForEvent,
} from '../src/lib/event-reading';

const page = () => readFileSync('src/pages/events/[slug].astro', 'utf8');

/** Every event the batch gives a reading link, so the label rules cover all of them. */
const READING_SLUGS = [
  'claude-code-for-builders',
  'claude-meetup',
  'claude-community-conversation',
  'getting-started-with-claude',
  'claude-code-workshop',
  'claude-code-workshop-part-two',
  'claude-meetup-indore',
  'claude-for-businesses',
  'claude-code-impact-lab',
  'claude-for-college-builders',
  'claude-meetup-delhi',
  'claude-conversation-september',
  'claude-impact-lab-september',
  'claude-code-build-day-fable',
  'agent-and-learn-workshop',
  'claude-for-everyone-bhopal',
  'claude-community-workshop',
  'claude-code-impact-lab-october',
  'claude-code-workshop-october',
  'claude-code-meetup-23-october',
  'claude-for-founders-meetup-25-october',
  'claude-code-workshop-1-november',
  'claude-code-meetup-workshop-3-november',
  'claude-code-workshop-7-november',
  'claude-code-workshop-14-november',
  'claude-meetup-18-november',
  'claude-code-workshop-19-november',
  'claude-build-day-22-november',
  'claude-for-working-professionals-26-november',
  'claude-code-workshop-for-government-officials-29-november',
  'claude-for-chartered-accountants-meetup-6-december',
  'bhopal-elevencreative-claude-build-workshop',
  'bhopal-claude-for-founders-meetup-and-workshop',
  'bhopal-claude-code-workshop-l5j0wisz',
  'bhopal-claude-code-build-day',
  'claude-ai-for-creators-and-filmmakers-bhopal-claude-workshop',
  'bhopal-claude-code-workshop-sezluyqa',
];

describe('the event pages’ reading links', () => {
  it('keeps the three organiser recaps that predate the batch, word for word', () => {
    expect(readingForEvent('claude-build-day-22-november')[0]).toEqual({
      href: 'https://www.linkedin.com/posts/aniketsahu115_claudecommunitybhopal-activity-7531423048319627264-EvX_',
      title: 'Inside the Fable 5.2 Build Day',
      sub: 'Aniket Sahu’s recap on LinkedIn · 25 November 2026',
      kind: 'recap',
    });
    expect(readingForEvent('claude-for-working-professionals-26-november')).toEqual([
      {
        href: 'https://www.linkedin.com/posts/aniketsahu115_watching-someone-else-use-claude-at-work-activity-7532017602802425856-99sE',
        title: 'How Bhopal’s working professionals use Claude',
        sub: 'Aniket Sahu’s recap on LinkedIn · 27 November 2026',
        kind: 'recap',
      },
    ]);
    expect(readingForEvent('claude-code-workshop-for-government-officials-29-november')).toEqual([
      {
        href: 'https://www.linkedin.com/feed/update/urn:li:activity:7533258344631894017/',
        title: 'Claude Code for public-sector work',
        sub: 'The Origin Guild’s recap on LinkedIn · 30 November 2026',
        kind: 'recap',
      },
    ]);
  });

  it('adds the verified late-November recaps with their own byline and post date', () => {
    const accepted = [
      [
        'claude-code-workshop-1-november',
        'https://www.linkedin.com/posts/claude-community-bhopal_activity-7523380517451370496-s2bo',
        'Building with Claude Code in Bhopal',
        'The Origin Guild’s recap, shared by Claude Community Bhopal on LinkedIn · 3 November 2026',
      ],
      [
        'claude-code-workshop-7-november',
        'https://www.linkedin.com/posts/aniketsahu115_most-developers-stop-at-claude-develop-activity-7526298537668775936-WHLG',
        'Level Up: Claude Code on real projects',
        'Aniket Sahu’s recap on LinkedIn · 11 November 2026',
      ],
      [
        'claude-code-workshop-14-november',
        'https://www.linkedin.com/posts/aniketsahu115_we-planned-a-workshop-at-the-last-minute-activity-7529016220768194560-rhXF',
        'Why Ship It became an open meetup',
        'Aniket Sahu’s recap on LinkedIn · 19 November 2026',
      ],
      [
        'claude-meetup-18-november',
        'https://www.linkedin.com/posts/aniketsahu115_everyone-talks-about-ai-few-people-show-activity-7530008355520614401-P5Wl',
        'Claude at Work with Agrati Tech Labs',
        'Aniket Sahu’s recap on LinkedIn · 21 November 2026',
      ],
      [
        'claude-code-workshop-19-november',
        'https://www.linkedin.com/posts/aniketsahu115_the-day-after-our-meetup-we-were-back-for-activity-7530011926899351552-Bwts',
        'From Claude Code setup to a mini project',
        'Aniket Sahu’s recap on LinkedIn · 21 November 2026',
      ],
    ] as const;

    for (const [slug, href, title, sub] of accepted) {
      expect(readingForEvent(slug)).toContainEqual({ href, title, sub, kind: 'recap' });
      expect(readingForEvent(slug).filter((entry) => entry.href === href)).toHaveLength(1);
    }
  });

  it('adds the verified March–August recaps and speaker notes', () => {
    const accepted = [
      [
        'claude-code-for-builders',
        'https://x.com/aniketsahu_115/status/2028506712970600550',
        'Prompt design and practical Claude workflows',
        'Aniket Sahu’s recap on X · 2 March 2026',
        'recap',
      ],
      [
        'claude-meetup',
        'https://www.linkedin.com/posts/aniketsahu115_just-wrapped-up-the-official-launch-of-the-activity-7483573010973650944-D4nT',
        'Launching the Claude Community in Bhopal',
        'Aniket Sahu’s recap on LinkedIn · 16 July 2026',
        'recap',
      ],
      [
        'claude-community-conversation',
        'https://www.linkedin.com/posts/theoriginguild_last-month-we-gathered-in-bhopal-for-a-claude-activity-7497584645547601920-ba82',
        'From the July Claude Conversation to Impact Lab',
        'The Origin Guild’s follow-up on LinkedIn · 24 August 2026',
        'follow-up',
      ],
      [
        'getting-started-with-claude',
        'https://www.linkedin.com/posts/aniketsahu115_claudebhopal-activity-7490383296548384768-em09',
        'Getting started with Claude Code: workshop recap',
        'Aniket Sahu’s recap on LinkedIn · 4 August 2026',
        'recap',
      ],
      [
        'claude-code-workshop',
        'https://www.linkedin.com/posts/aniketsahu115_claudebhopal-activity-7491059430109634560-RXqP',
        'Claude Code in practice: building and debugging',
        'Aniket Sahu’s recap on LinkedIn · 6 August 2026',
        'recap',
      ],
      [
        'claude-code-workshop-part-two',
        'https://www.linkedin.com/posts/aniketsahu115_claudebhopal-activity-7492314770201837568-wT0z',
        'Project demos from the Claude Code workshop',
        'Aniket Sahu’s recap on LinkedIn · 9 August 2026',
        'recap',
      ],
      [
        'claude-meetup-indore',
        'https://www.linkedin.com/posts/aniketsahu115_some-meetups-surprise-you-this-one-reminded-activity-7494830753164312576-wd-r',
        'Indore’s first Claude meetup',
        'Aniket Sahu’s recap on LinkedIn · 16 August 2026',
        'recap',
      ],
      [
        'claude-meetup-indore',
        'https://www.linkedin.com/posts/harshhsahu_claude-mcp-aiagents-activity-7494759089995137024-2Vn7',
        'MCP and GTWY AI at the Indore meetup',
        'Harsh Sahu’s speaker notes on LinkedIn · 16 August 2026',
        'follow-up',
      ],
      [
        'claude-for-businesses',
        'https://www.linkedin.com/posts/theoriginguild_ai-adoption-looks-very-different-when-you-activity-7495213755023302656-kGdm',
        'How businesses were using Claude in Bhopal',
        'The Origin Guild’s recap on LinkedIn · 17 August 2026',
        'recap',
      ],
      [
        'claude-meetup-delhi',
        'https://www.linkedin.com/posts/aniketsahu115_claudedelhi-activity-7503159229550342144-0zkh',
        'Building with Claude in Delhi NCR',
        'Aniket Sahu’s recap on LinkedIn · 8 September 2026',
        'recap',
      ],
      [
        'claude-meetup-delhi',
        'https://www.linkedin.com/posts/paramjitjaggi_claude-claudecommunity-autonomousenterprise-activity-7502358380540313600-o5aJ',
        'The Autonomous Enterprise',
        'Paramjiit Jaggii’s speaker notes on LinkedIn · 6 September 2026',
        'follow-up',
      ],
      [
        'claude-meetup-delhi',
        'https://www.linkedin.com/posts/kashvi15_claudecommunity-womenintech-activity-7504869291809341441-tFZf',
        'Lead generation with Claude and personal branding',
        'Kashvi Arora’s speaker notes on LinkedIn · 13 September 2026',
        'follow-up',
      ],
      [
        'claude-code-meetup-workshop-3-november',
        'https://www.linkedin.com/posts/aniketsahu115_mumbai-showed-up-during-devcon-week-activity-7523819364664590336-FFKJ',
        'Mumbai meetup recap: two project demos',
        'Aniket Sahu’s recap on LinkedIn · 4 November 2026',
        'recap',
      ],
    ] as const;

    for (const [slug, href, title, sub, kind] of accepted) {
      expect(readingForEvent(slug)).toContainEqual({ href, title, sub, kind });
      expect(readingForEvent(slug).filter((entry) => entry.href === href)).toHaveLength(1);
    }
  });

  it('adds the verified August–October recaps with their own credit', () => {
    const accepted = [
      [
        'claude-code-impact-lab',
        'https://www.linkedin.com/posts/theoriginguild_last-month-we-gathered-in-bhopal-for-a-claude-activity-7497584645547601920-ba82',
        'What teams built at the August Impact Lab',
        'The Origin Guild’s recap on LinkedIn · 24 August 2026',
      ],
      [
        'claude-for-college-builders',
        'https://www.linkedin.com/posts/theoriginguild_a-room-full-of-students-builders-and-people-activity-7499364101882556416-Ngft',
        'From Claude Code to a browser automation demo',
        'The Origin Guild’s recap on LinkedIn · 29 August 2026',
      ],
      [
        'claude-conversation-september',
        'https://www.linkedin.com/feed/update/urn:li:activity:7505275954886385664',
        'September Claude Conversation in Bhopal',
        'Abhishek Pratap Singh’s co-host recap on LinkedIn · 14 September 2026',
      ],
      [
        'claude-impact-lab-september',
        'https://www.linkedin.com/posts/aniketsahu115_we-started-with-a-conversation-about-ai-and-activity-7506339768876818432-KdwV',
        'How teams built on the September Claude Conversation',
        'Aniket Sahu’s recap on LinkedIn · 17 September 2026',
      ],
      [
        'claude-code-build-day-fable',
        'https://www.linkedin.com/posts/theoriginguild_47k-posts-bhopal-trending-on-x-and-then-activity-7508921300871188480-rCeh',
        'What Bhopal built with Fable 5.1',
        'The Origin Guild’s recap on LinkedIn · 24 September 2026',
      ],
      [
        'agent-and-learn-workshop',
        'https://www.linkedin.com/posts/aniketsahu115_claudebhopal-activity-7511502325786640385-qjFi',
        'Inside the Agent & Learn workshop',
        'Aniket Sahu’s recap on LinkedIn · 1 October 2026',
      ],
      [
        'claude-for-everyone-bhopal',
        'https://www.linkedin.com/posts/theoriginguild_claudebhopal-activity-7513482657062764544-V75E',
        'Claude for Everyone: the Bhopal meetup',
        'The Origin Guild’s recap on LinkedIn · 7 October 2026',
      ],
      [
        'claude-community-workshop',
        'https://www.linkedin.com/posts/theoriginguild_claudebhopal-activity-7515455671799300096-9SzV',
        "Inside the programme's day-one workshop",
        'The Origin Guild’s recap on LinkedIn · 12 October 2026',
      ],
      [
        'claude-code-impact-lab-october',
        'https://www.instagram.com/p/DeZo1fDE-he/',
        'In photos: Day 2 of Claude Impact Lab',
        'The Origin Guild’s recap on Instagram · 12 October 2026',
      ],
      [
        'claude-code-workshop-october',
        'https://www.linkedin.com/posts/theoriginguild_claudebhopal-claudecode-activity-7516913915004596224-9EHt',
        'What the October Claude Code workshop covered',
        'The Origin Guild’s recap on LinkedIn · 16 October 2026',
      ],
      [
        'claude-code-meetup-23-october',
        'https://www.linkedin.com/posts/theoriginguild_claudebhopal-claudecode-activity-7519735843721416704-1wPe',
        'Claude Code workflows and Q&A in Bhopal',
        'The Origin Guild’s recap on LinkedIn · 24 October 2026',
      ],
      [
        'claude-for-founders-meetup-25-october',
        'https://www.linkedin.com/posts/theoriginguild_claudebhopal-claudeforfounders-startups-activity-7520481634031255552-P5Tg',
        'Claude for Founders: workflow demos in Bhopal',
        'The Origin Guild’s recap on LinkedIn · 26 October 2026',
      ],
    ] as const;

    for (const [slug, href, title, sub] of accepted) {
      expect(readingForEvent(slug)).toContainEqual({ href, title, sub, kind: 'recap' });
      expect(readingForEvent(slug).filter((entry) => entry.href === href)).toHaveLength(1);
    }
  });

  it('keeps the Agent & Learn slides and code, with their run warning', () => {
    const resources = readingForEvent('agent-and-learn-workshop').filter(
      (entry) => entry.kind === 'resource',
    );
    expect(resources).toEqual([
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
    ]);
  });

  it('lists the Nov 22 original listing as a source, and keeps the recap beside it', () => {
    const nov22 = readingForEvent('claude-build-day-22-november');
    expect(nov22.map((entry) => entry.kind)).toEqual(['recap', 'listing']);
    expect(nov22.filter((entry) => entry.kind === 'listing')).toEqual([
      {
        href: 'https://luma.com/claude-89py',
        title: 'Original event listing on Luma',
        kind: 'listing',
      },
    ]);
  });

  it('labels every kind truthfully and never dresses a source as a registration CTA', () => {
    for (const slug of READING_SLUGS) {
      const readings = readingForEvent(slug);
      expect(readings.length).toBeGreaterThan(0);
      for (const reading of readings) {
        expect(`${reading.title} ${reading.sub ?? ''}`).not.toMatch(/\bRegister\b/i);
        if (reading.kind === 'recap') expect(reading.sub).toMatch(/recap/);
        if (reading.kind === 'follow-up') {
          expect(`${reading.title} ${reading.sub}`).toMatch(/speaker notes|follow-up/);
        }
        if (reading.kind === 'listing') expect(reading.sub).toBeUndefined();
        if (reading.kind === 'resource') {
          expect(`${reading.title} ${reading.sub}`).toMatch(/Google Slides|GitHub/);
        }
      }
    }

    const source = page();
    const written = source.slice(
      source.indexOf('<section id="written"'),
      source.indexOf('{(previous || upNext) && ('),
    );
    expect(written).toContain('<a class="event-item" href={item.href}>');
    expect(written).not.toMatch(/btn|target="_blank"|Register/);
  });

  it('lets one post sit on two rooms, labelled for each', () => {
    const href =
      'https://www.linkedin.com/posts/theoriginguild_last-month-we-gathered-in-bhopal-for-a-claude-activity-7497584645547601920-ba82';

    expect(readingForEvent('claude-community-conversation')).toContainEqual({
      href,
      title: 'From the July Claude Conversation to Impact Lab',
      sub: 'The Origin Guild’s follow-up on LinkedIn · 24 August 2026',
      kind: 'follow-up',
    });
    expect(readingForEvent('claude-code-impact-lab')).toContainEqual({
      href,
      title: 'What teams built at the August Impact Lab',
      sub: 'The Origin Guild’s recap on LinkedIn · 24 August 2026',
      kind: 'recap',
    });
  });

  it('lists one destination once, even under another spelling', () => {
    expect(readingKey('https://www.linkedin.com/posts/room/')).toBe(
      readingKey('https://linkedin.com/posts/room'),
    );

    const written = writtenForEvent('claude-code-workshop-1-november', [
      {
        href: 'https://www.linkedin.com/posts/claude-community-bhopal_activity-7523380517451370496-s2bo/',
        title: 'the same post, respelled',
      },
      { href: 'https://example.test/beside', title: 'A story beside it' },
    ]);

    expect(written.map((entry) => entry.title)).toEqual([
      'Building with Claude Code in Bhopal',
      'A story beside it',
    ]);
  });

  it('keeps the event’s own readings ahead of the stories beside them', () => {
    const written = writtenForEvent('claude-build-day-22-november', [
      { href: '/stories/build-day/', title: 'A story', sub: 'Its standfirst' },
    ]);

    expect(written.map((entry) => entry.title)).toEqual([
      'Inside the Fable 5.2 Build Day',
      'Original event listing on Luma',
      'A story',
    ]);
  });

  it('scopes links to their own event', () => {
    const nov1 = readingForEvent('claude-code-workshop-1-november');
    expect(nov1.some((entry) => entry.href.includes('aniketsahu115_most-developers'))).toBe(false);
    expect(readingForEvent('no-such-event')).toEqual([]);
  });

  it('treats an inherited object key as an event with no readings', () => {
    for (const slug of ['constructor', 'toString', 'valueOf', '__proto__']) {
      expect(readingForEvent(slug)).toEqual([]);
    }
  });

  it('adds the December organiser recaps, one for each event that has one', () => {
    const accepted = [
      [
        'claude-for-chartered-accountants-meetup-6-december',
        'https://www.linkedin.com/posts/claude-community-bhopal_an-evening-of-curious-minds-live-demos-and-activity-7535777258158952448-jP2Z',
        'Live demos and practical Claude workflows',
        'Claude Community Bhopal’s recap on LinkedIn · 7 December 2026',
      ],
      [
        'bhopal-elevencreative-claude-build-workshop',
        'https://www.linkedin.com/posts/aniketsahu115_claudecommunitybhopal-activity-7538250030864994304-Vzvz',
        'Story to Screen: Claude, ElevenLabs and HeyGen',
        'Aniket Sahu’s recap on LinkedIn · 14 December 2026',
      ],
      [
        'bhopal-claude-for-founders-meetup-and-workshop',
        'https://www.linkedin.com/posts/theoriginguild_what-happens-when-founders-skip-the-pitch-activity-7538607560099078144-AzIc',
        'Founders on building with Claude in Bhopal',
        'The Origin Guild’s recap on LinkedIn · 15 December 2026',
      ],
      [
        'bhopal-claude-code-workshop-l5j0wisz',
        'https://www.linkedin.com/posts/theoriginguild_what-happens-when-a-room-full-of-developers-activity-7539277495590813696-thIm',
        'Hands-on with Claude Code in Bhopal',
        'The Origin Guild’s recap on LinkedIn · 17 December 2026',
      ],
      [
        'bhopal-claude-code-build-day',
        'https://www.linkedin.com/posts/claude-community-bhopal_%F0%9D%97%96%F0%9D%97%9F%F0%9D%97%94%F0%9D%97%A8%F0%9D%97%97%F0%9D%97%98-%F0%9D%97%96%F0%9D%97%A2%F0%9D%97%97%F0%9D%97%98-%F0%9D%97%95%F0%9D%97%A8%F0%9D%97%9C%F0%9D%97%9F%F0%9D%97%97-%F0%9D%97%97%F0%9D%97%94%F0%9D%97%AC-activity-7540071770733654016-RCUE',
        'A voice assistant for Mac wins the Build Day',
        'Claude Community Bhopal’s recap on LinkedIn · 19 December 2026',
      ],
      [
        'claude-ai-for-creators-and-filmmakers-bhopal-claude-workshop',
        'https://www.linkedin.com/posts/claude-community-bhopal_claude-ai-for-creators-and-filmmakers-bhopal-activity-7540386806802886656-hQal',
        'Claude for filmmakers, from idea to audience',
        'Claude Community Bhopal’s recap on LinkedIn · 20 December 2026',
      ],
      [
        'bhopal-claude-code-workshop-sezluyqa',
        'https://www.linkedin.com/posts/theoriginguild_claude-community-build-showcase-bhopal-activity-7542536984678838272-0wqm',
        'An open-ended build and showcase session',
        'The Origin Guild’s recap on LinkedIn · 26 December 2026',
      ],
    ] as const;

    for (const [slug, href, title, sub] of accepted) {
      expect(readingForEvent(slug)).toEqual([{ href, title, sub, kind: 'recap' }]);
    }
    expect(readingForEvent('bhopal-claude-code-for-developers-workshop')).toEqual([]);
  });

  it('claims no chartered accountants for Dec 6 and leaves the Nov 22 About alone', () => {
    const dec6 = readingForEvent('claude-for-chartered-accountants-meetup-6-december');
    expect(dec6).toHaveLength(1);
    expect(`${dec6[0].title} ${dec6[0].sub}`).not.toMatch(/accountant|\bCAs?\b/i);

    const source = page();
    expect(source).toContain('<h2 id="about-heading" class="event-h2">About</h2>');
    expect(source).toContain('{eventAbout(event, city)}');
  });

  it('labels the September agenda as announced, keeping its items and other headings', () => {
    expect(agendaHeadingFor('claude-code-workshop-september')).toBe('Announced agenda');
    expect(agendaHeadingFor('claude-build-day-22-november')).toBe('What happens');

    const source = page();
    expect(source).toContain('<h3 class="event-h3">{agendaHeading}</h3>');
    expect(source).toContain('{event.agenda.map((item) => (');
    expect(source).toContain('<h3 class="event-h3">What happened</h3>');
  });

  it('reads the Written up list through the typed source, not an inline map', () => {
    const source = page();
    // Since batch 037 the page takes the list from `eventContents`, which builds it here.
    const helper = readFileSync('src/server/public/event-contents.ts', 'utf8');
    expect(source).toContain("import { agendaHeadingFor } from '@/lib/event-reading';");
    expect(source).toContain(
      'const { photos, projects: built, written } = eventContents(event, selectors);',
    );
    expect(helper).toContain(
      "import { writtenForEvent, type WrittenEntry } from '../../lib/event-reading';",
    );
    expect(helper).toContain('const written: WrittenEntry[] = writtenForEvent(event.slug, [');
    expect(source).not.toContain('organiserRecaps');
    expect(helper).not.toContain('organiserRecaps');
    expect(source).toContain('Written up');
  });
});
