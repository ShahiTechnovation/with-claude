import type { CommunityEvent } from './types';

/**
 * The event record.
 *
 * Every entry below is a real Claude community event, carried over with its
 * registration link intact. It started as Bhopal's record and is no longer
 * only that: Aniket Sahu has since hosted in Indore, Delhi and Mumbai, which
 * is why `volume` is scoped to a city's own series rather than to the list.
 *
 * Two things are never authored here:
 *
 *  · STATUS. `lifecycleOf()` in `src/lib/status.ts` computes it from the
 *    clock. `statusOverride` exists only for door states the clock cannot know.
 *  · VERIFICATION. An event is an Ambassador-led Claude Community event
 *    because `host.ambassadorSlug` resolves to a published `Ambassador`, not
 *    because someone set a flag. Bhopal's Ambassador is Aniket Sahu, so the
 *    city's Claude Community events carry his slug; the organisations that
 *    host the room are listed alongside, not instead.
 */
const bhopalHost = {
  ambassadorSlug: 'aniket-sahu',
  organisations: ['The Origin Guild'],
};

/**
 * Outside Bhopal there is no local organising partner on the record, so the
 * host is the Ambassador alone. Listing The Origin Guild here would credit a
 * Bhopal organisation with rooms it did not run.
 */
const soloHost = { ambassadorSlug: 'aniket-sahu' };

export const events: CommunityEvent[] = [
  {
    id: 'evt-bhopal-01',
    slug: 'claude-code-for-builders',
    status: 'published',
    title: 'Claude Code for Builders',
    format: 'meetup',
    volume: 1,
    citySlug: 'bhopal',
    host: { ...bhopalHost, builderSlugs: ['vishal-kumar'] },
    date: '2026-03-01',
    startTime: '16:00',
    endTime: '19:00',
    venue: { name: 'Bhopal', private: true },
    summary: 'Where it all started — demos and a Q&A with an Anthropic team member.',
    description:
      'Aniket Sahu’s recap lists Anthropic’s approach to AI, developer productivity use cases, agent-based workflows and live prompt-design demos, plus an interactive Q&A.',
    registrationUrl: 'https://luma.com/hphplrbx',
    free: true,
    coverImage: 'covers/cover-vol01.jpg',
    photos: [
      {
        src: 'events/vol01-1.jpg',
        alt: 'Attendees of Claude Code for Builders standing behind the classroom desks for a group photo, with the Claude Bhopal banner at the right',
      },
      {
        src: 'events/vol01-2.jpg',
        alt: 'A speaker in a striped shirt presenting in front of the projected speaker card for Claude Code for Builders',
      },
    ],
  },
  {
    id: 'evt-bhopal-02',
    slug: 'claude-meetup',
    status: 'published',
    title: 'Claude Meetup',
    format: 'meetup',
    volume: 2,
    citySlug: 'bhopal',
    host: { ambassadorSlug: 'aniket-sahu', organisations: ['The Origin Guild', 'Builder Base'] },
    date: '2026-07-12',
    startTime: '16:30',
    endTime: '19:00',
    venue: { name: 'Aanarchy', address: 'Bhopal' },
    summary: 'Developers and AI enthusiasts showing each other what they had built.',
    description: 'This meetup marked the launch of the Claude Community in Bhopal.',
    registrationUrl: 'https://luma.com/claude-18gk',
    free: true,
    coverImage: 'covers/cover-vol02.jpg',
    photos: [
      {
        src: 'events/vol02-1.jpg',
        alt: 'Attendees of the Claude Meetup posing for a group photo in a lounge venue in Bhopal, with the orange Claude standee behind them',
      },
      {
        src: 'events/vol02-2.jpg',
        alt: 'Six organisers and volunteers standing beside the orange Claude Bhopal roll-up standee at the Claude Meetup',
      },
      {
        src: 'events/vol02-3.jpg',
        alt: 'A speaker in a plaid shirt addressing the room at the Claude Meetup',
      },
      {
        src: 'events/vol02-4.jpg',
        alt: 'The lounge venue of the Claude Meetup seen from the balcony, attendees at tables facing the host beside the Claude Bhopal banner and the screen',
      },
    ],
  },
  {
    id: 'evt-bhopal-03',
    slug: 'claude-community-conversation',
    status: 'published',
    title: 'Claude Community Conversation',
    format: 'conversation',
    volume: 3,
    citySlug: 'bhopal',
    host: bhopalHost,
    date: '2026-07-26',
    startTime: '18:00',
    endTime: '20:00',
    venue: { name: 'Sheryians HQ', address: 'Bhopal' },
    summary: 'Small-group talks on building with AI in 2026.',
    description:
      'The group discussed how AI was changing work, learning and creative practice, and the opportunities and challenges facing people building with AI in 2026.',
    registrationUrl: 'https://luma.com/claude-w1nu',
    free: true,
    coverImage: 'covers/cover-vol03.jpg',
    outcomes: ['168 people signed up'],
    photos: [
      {
        src: 'events/vol03-1.jpg',
        alt: 'Attendees of the Claude Community Conversation posing on a staircase beside the orange Claude Bhopal banner',
      },
      {
        src: 'events/vol03-2.jpg',
        alt: 'Attendees seated across a coworking room with a colourful mural wall, facing the front',
      },
      {
        src: 'events/vol03-3.jpg',
        alt: 'A speaker with a microphone beside the Claude Bhopal title slide, attendees at desks in the foreground',
      },
    ],
  },
  {
    id: 'evt-bhopal-04',
    slug: 'getting-started-with-claude',
    status: 'published',
    title: 'Getting Started with Claude & Claude Code',
    format: 'workshop',
    volume: 4,
    citySlug: 'bhopal',
    host: {
      ambassadorSlug: 'aniket-sahu',
      builderSlugs: ['vishal-kumar'],
      organisations: ['The Origin Guild', 'Builder Base'],
    },
    date: '2026-08-02',
    startTime: '17:00',
    endTime: '20:30',
    venue: { name: 'BIBA', address: 'Bhopal' },
    summary: 'Hands-on intro to Claude.ai, Claude Code, the API and MCP.',
    description:
      'This introductory workshop covered Claude.ai, Claude Code, the Anthropic API and the Model Context Protocol (MCP). Live demonstrations showed how to build with Claude Code, and Aayushi Jain shared how she uses it to build products.',
    registrationUrl: 'https://luma.com/claude-9g93',
    free: true,
    coverImage: 'covers/cover-vol04.jpg',
    photos: [
      {
        src: 'events/vol04-1.jpg',
        alt: 'Workshop participants gathered for a group photo at the front of a lab classroom, under two Thank You slides',
      },
      {
        src: 'events/vol04-2.jpg',
        alt: 'A speaker standing between two screens showing the Claude Bhopal title slide while the room follows along on laptops',
      },
      {
        src: 'events/vol04-3.jpg',
        alt: 'Rows of participants working on laptops in the lab classroom, with slides and code on the two screens at the front',
      },
    ],
  },
  {
    id: 'evt-bhopal-05',
    slug: 'claude-code-workshop',
    status: 'published',
    title: 'Claude Code Workshop',
    format: 'workshop',
    volume: 5,
    citySlug: 'bhopal',
    host: { ...bhopalHost, builderSlugs: ['vishal-kumar'] },
    date: '2026-08-05',
    startTime: '17:00',
    endTime: '20:30',
    venue: { name: 'RICR — Raj Institute of Coding & Robotics', address: 'Bhopal' },
    summary: 'A deeper Claude Code session, run by Aniket Sahu and Vishal Kumar.',
    description:
      'Aniket Sahu and Vishal Kumar ran this workshop on building and debugging applications with Claude Code. Aviraj Khare demonstrated how to take a lightweight AI agent from a plan to a working prototype.',
    registrationUrl: 'https://luma.com/claude-7myk',
    free: true,
    coverImage: 'covers/cover-vol05.jpg',
    speakerSlugs: ['aniket-sahu', 'vishal-kumar'],
    photos: [
      {
        src: 'events/vol05-1.jpg',
        alt: 'Claude Code Workshop participants posing at the front of the classroom, with the Claude Bhopal banner on the left',
      },
      {
        src: 'events/vol05-2.jpg',
        alt: 'Participants at laptops while a speaker presents a slide at the front of the classroom, between two Claude Bhopal banners',
      },
      {
        src: 'events/vol05-3.jpg',
        alt: 'A full classroom of builders working on laptops, seen from the front corner',
      },
    ],
  },
  {
    id: 'evt-bhopal-06',
    slug: 'claude-code-workshop-part-two',
    status: 'published',
    title: 'Claude Code Workshop, part two',
    format: 'workshop',
    volume: 6,
    citySlug: 'bhopal',
    host: bhopalHost,
    date: '2026-08-09',
    startTime: '17:30',
    endTime: '19:30',
    venue: { name: 'BIBA', address: 'Bhopal' },
    summary: 'Advanced workflows, larger codebases, live coding.',
    description:
      'This follow-up workshop was planned around advanced Claude Code workflows, including working with larger codebases and live coding. The organizer’s recap highlights project demos that showed how people were using Claude and Claude Code in their development work.',
    registrationUrl: 'https://luma.com/claude-jy40',
    free: true,
    coverImage: 'covers/cover-vol06.jpg',
    photos: [
      {
        src: 'events/vol06-1.jpg',
        alt: 'Four participants pitching their project beside the Claude Community standee at the Claude Code Workshop, with the audience at laptops',
      },
      {
        src: 'events/vol06-2.jpg',
        alt: 'Speaker walking the room through a live Claude Code terminal session projected on the screen at the Claude Code Workshop',
      },
      {
        src: 'events/vol06-3.jpg',
        alt: 'Group photo of around sixty Claude Code Workshop participants standing among the desks of the classroom venue',
      },
      {
        src: 'events/vol06-4.jpg',
        alt: 'Participants working on laptops along the rows of desks in the lab classroom',
      },
    ],
  },
  {
    id: 'evt-indore-01',
    slug: 'claude-meetup-indore',
    status: 'published',
    title: 'Claude Meetup',
    format: 'meetup',
    volume: 1,
    citySlug: 'indore',
    host: soloHost,
    date: '2026-08-15',
    startTime: '17:30',
    endTime: '20:00',
    venue: { name: 'Walkover', address: 'Indore' },
    summary: 'The first Claude community room in Indore.',
    description:
      'The meetup at Walkover launched the Claude Community in Indore. Aniket Sahu’s recap describes conversations about how people were experimenting with AI and using it in their work.',
    registrationUrl: 'https://luma.com/claude-t91n',
    free: true,
  },
  {
    id: 'evt-bhopal-businesses',
    slug: 'claude-for-businesses',
    status: 'published',
    title: 'Claude for Businesses',
    format: 'meetup',
    citySlug: 'bhopal',
    host: bhopalHost,
    date: '2026-08-16',
    startTime: '17:30',
    endTime: '20:30',
    venue: { name: 'Farzi Cafe', address: 'Bhopal' },
    summary: 'An evening on what Claude changes for people running a business.',
    description:
      'The meetup focused on how businesses were using Claude in everyday work, from automating repetitive tasks and researching information to supporting decisions and improving customer experience.',
    registrationUrl: 'https://luma.com/claude-ssrl',
    free: true,
    photos: [
      {
        src: 'events/claude-for-businesses-1.jpg',
        alt: 'Attendees of Claude for Businesses posing in a glass-walled lounge beside the Claude Community Welcome easel',
      },
      {
        src: 'events/claude-for-businesses-2.jpg',
        alt: 'A host speaking in front of a Claude for Business slide, Claude Community banners on either side and attendees listening',
      },
      {
        src: 'events/claude-for-businesses-3.jpg',
        alt: 'A speaker addressing attendees at lounge tables, with city lights through the glass wall behind them',
      },
    ],
  },
  {
    id: 'evt-bhopal-07',
    slug: 'claude-code-impact-lab',
    status: 'published',
    title: 'Claude Code Impact Lab',
    format: 'impact-lab',
    volume: 7,
    citySlug: 'bhopal',
    host: { ambassadorSlug: 'aniket-sahu', organisations: ['The Origin Guild', 'Builder Base'] },
    date: '2026-08-23',
    startTime: '09:00',
    endTime: '18:00',
    venue: { name: 'PaPaPet head office', address: 'Bhopal' },
    summary: 'The first full-day build day: how could AI make Bhopal better?',
    description:
      'The August Impact Lab asked how AI could help solve problems in Bhopal. Teams used Claude and Claude Code to prototype ideas for waterlogging, mobility and public services. BhojNav, the winning prototype, detected flooded stretches from roadside camera footage and used those hazards to suggest detours.',
    registrationUrl: 'https://luma.com/claude-af61',
    statusOverride: 'sold-out',
    free: true,
    coverImage: 'covers/cover-vol07.jpg',
    outcomes: [
      'Sold out',
      '$100 in Claude API credits for every attendee',
      'The winning team took home Claude Max 20x for up to 5 members',
    ],
    photos: [
      {
        src: 'events/vol07-1.jpg',
        alt: 'Impact Lab participants in orange lanyards crowding together for a group photo in the hackathon workspace',
      },
      {
        src: 'events/vol07-2.jpg',
        alt: 'The winning team posing with the Winner cheque beside the Claude Community Bhopal Impact Lab board',
      },
      {
        src: 'events/vol07-3.jpg',
        alt: 'A speaker with a microphone addressing participants on beanbags and the floor of the hackathon workspace',
      },
      {
        src: 'events/vol07-4.jpg',
        alt: 'Teams building at iMacs and laptops under the orange hexagon ceiling of the workspace',
      },
    ],
    projectSlugs: [
      'navdisha',
      'carbon-miles',
      'jal-drishti',
      'civic-navigator',
      'drivecheck-bhopal',
      'crowd-sense-ai',
      'shaksham-sathi',
      'headline-threads',
      'civic-bhopal',
      'swachh-bhopal',
      'mycitybhopal',
      'bhopal-metro-passenger-assistance',
      'bhopal-metro-website',
      'eryss',
      'bhojnav',
      'plugnet-ai',
      'smart-city',
      'ledgerflow',
      'smart-bhopal',
      'smart-farm',
      'bhopal-blogs',
      'vaani-ai',
      'mp-civic-connect',
      'meetup-buddy',
      'queueless',
      'bhopal-tourism',
    ],
  },
  {
    id: 'evt-bhopal-08',
    slug: 'claude-for-college-builders',
    status: 'published',
    title: 'Claude for College Builders',
    format: 'campus',
    volume: 8,
    citySlug: 'bhopal',
    host: bhopalHost,
    date: '2026-08-27',
    // Luma's structured time reads 02:30–05:40; its description says 1:10–4:20 PM.
    startTime: '13:10',
    endTime: '16:20',
    venue: { name: 'Bhopal', private: true },
    summary: 'Idea to prototype with Claude, for college builders.',
    description:
      'A hands-on workshop for college builders covered Claude and Claude Code, from exploring AI workflows to trying out ideas. Aviraj Khare demonstrated how an AI agent can automate tasks in a browser.',
    registrationUrl: 'https://luma.com/claude-j2dr',
    free: true,
    coverImage: 'covers/cover-vol08.jpg',
    outcomes: ['$50 in Claude credits and swag for participants'],
    photos: [
      {
        src: 'events/vol08-1.jpg',
        alt: 'Students gathered for a group photo at the front of a college auditorium, under the Claude Community Bhopal workshop slide',
      },
      {
        src: 'events/vol08-2.jpg',
        alt: 'A packed auditorium of students on laptops facing a Meet Claude slide, with a speaker between two Claude Bhopal banners',
      },
    ],
  },
  {
    id: 'evt-bhopal-09',
    slug: 'claude-code-workshop-september',
    status: 'published',
    title: 'Claude Code Workshop',
    format: 'workshop',
    volume: 9,
    citySlug: 'bhopal',
    host: {
      ambassadorSlug: 'aniket-sahu',
      organisations: ['The Origin Guild', 'AIC-RNTU Foundation'],
    },
    date: '2026-09-02',
    startTime: '16:00',
    endTime: '18:00',
    venue: {
      name: 'AIC-RNTU Foundation (Start-up Incubation Centre)',
      address: 'Kothri Kalan',
    },
    summary: 'A tour of the Claude ecosystem, then a guided build with Claude Code.',
    description:
      'The announced agenda introduced Claude.ai, Claude Code, the Anthropic API and the Model Context Protocol (MCP). It also listed best practices for AI-assisted development, a guided build of a small project with Claude Code, and a Q&A.',
    registrationUrl: 'https://luma.com/claude-hj87',
    free: true,
    agenda: [
      { title: 'The Claude ecosystem', detail: 'Claude.ai, Claude Code, the API and MCP' },
      { title: 'Guided build', detail: 'A small project, built live with Claude Code' },
    ],
  },
  {
    id: 'evt-delhi-01',
    slug: 'claude-meetup-delhi',
    status: 'published',
    title: 'Claude Meetup',
    format: 'meetup',
    volume: 1,
    citySlug: 'delhi',
    host: soloHost,
    date: '2026-09-05',
    startTime: '11:00',
    endTime: '15:00',
    venue: { name: 'Paytm', address: 'Noida' },
    summary: 'The first Claude community room in Delhi.',
    description:
      'The meetup at Paytm in Noida had a published agenda of practical ways to use Claude, including live Claude and Claude Code demonstrations and prompt engineering examples.',
    registrationUrl: 'https://luma.com/claude-44tv',
    free: true,
  },
  {
    id: 'evt-bhopal-10',
    slug: 'claude-conversation-september',
    status: 'featured',
    title: 'Claude Conversation',
    format: 'conversation',
    volume: 10,
    citySlug: 'bhopal',
    host: bhopalHost,
    date: '2026-09-12',
    startTime: '17:00',
    endTime: '20:30',
    venue: { name: 'Bhopal', private: true },
    summary: 'One question, no demos: what does AI mean for the future of building startups?',
    description:
      'The September Claude Conversation explored how AI might affect careers, education, accessibility and everyday life. Those questions informed the challenges teams took on at the follow-on Impact Lab.',
    registrationUrl: 'https://luma.com/claude-6khk',
    free: true,
    photos: [
      {
        src: 'events/vol10-1.jpg',
        alt: 'Attendees of the Claude Conversation posing for a group photo in a banquet hall under a chandelier',
      },
      {
        src: 'events/vol10-2.jpg',
        alt: 'The host speaking with a microphone between the Claude Community Welcome banner and the Bhopal Conversation board, seen from behind the audience',
      },
      {
        src: 'events/vol10-3.jpg',
        alt: 'The host walking among round tables of attendees in the banquet hall',
      },
    ],
  },
  {
    id: 'evt-bhopal-11',
    slug: 'claude-impact-lab-september',
    status: 'published',
    title: 'Claude Code Impact Lab 2',
    format: 'impact-lab',
    volume: 11,
    citySlug: 'bhopal',
    host: bhopalHost,
    // Announced for 13 September and postponed: ONE event, held on the 15th.
    // The slug stays (it carries no date). Times are the event's own Luma
    // record (evt-mLFu3IoSUvVP1FA), 09:00–18:00 IST. Migration 0016 applies
    // the same correction to the database row, keeping its UUID.
    date: '2026-09-15',
    rescheduledFrom: '2026-09-13',
    startTime: '09:00',
    endTime: '18:00',
    venue: { name: 'Bhopal', private: true },
    summary: 'A full day building on the problem Saturday’s Conversation picks.',
    description:
      'Teams built Claude prototypes around problems discussed at the September Claude Conversation. The winning project, Digi संरक्षक AI, was designed to help people spot warning signs in suspicious messages, screenshots, apps or calls and decide what to do next.',
    registrationUrl: 'https://luma.com/claude-r61u',
    free: true,
    photos: [
      {
        src: 'events/vol11-1.jpg',
        alt: 'Impact Lab participants in orange lanyards posing for a group photo, the front rows sitting on the floor',
      },
      {
        src: 'events/vol11-2.jpg',
        alt: 'The host presenting in front of the Claude Community Claude Impact Lab Bhopal slide to a room of participants',
      },
      {
        src: 'events/vol11-3.jpg',
        alt: 'Two builders in orange lanyards concentrating on their laptops',
      },
    ],
    projectSlugs: [
      'bhasha-hire',
      'civictrace',
      'crowd-sense',
      'digi-ai',
      'disha',
      'jobg',
      'pathpilot',
      'safai-sensex',
      'sakshampath',
      'scam-security-assistant',
      'scamshield',
      'sortx',
      'trustx',
      'vidhyapaath',
      'what-should-i-learn-next',
      'workob-in',
    ],
  },
  {
    id: 'evt-bhopal-12',
    slug: 'claude-code-build-day-fable',
    status: 'published',
    title: 'Claude Code Build Day - Fable 5.1',
    format: 'impact-lab',
    volume: 12,
    citySlug: 'bhopal',
    host: bhopalHost,
    date: '2026-09-20',
    startTime: '09:00',
    endTime: '18:30',
    venue: { name: 'Bhopal', private: true },
    summary: 'A full day building with Claude Code and Fable 5.1.',
    description:
      'Participants built projects in a day at Bhopal’s September Claude Code Build Day with Fable 5.1. The Origin Guild’s recap describes builders debugging their projects minutes before the deadline.',
    registrationUrl: 'https://luma.com/claude-z01j',
    free: true,
    photos: [
      {
        src: 'events/vol12-1.jpg',
        alt: 'Hundreds of Build Day participants filling the front of an auditorium for a group photo, under the Claude Community title screen',
      },
      {
        src: 'events/vol12-2.jpg',
        alt: 'A speaker on stage beside a slide headed We went Viral on Twitter, showing a news item on Anthropic’s Fable 5.1 Buildathons with a Bhopal spotlight',
      },
      {
        src: 'events/vol12-3.jpg',
        alt: 'Teams working on laptops at tables in the open hall of the venue',
      },
      {
        src: 'events/vol12-4.jpg',
        alt: 'Two builders coding side by side, one laptop covered in stickers including a Claude sticker',
      },
      {
        src: 'events/vol12-5.jpg',
        alt: 'A builder demoing RoadWatch MP, a pothole-reporting app, on the auditorium screen',
      },
      {
        src: 'events/vol12-6.jpg',
        alt: 'Winners and participants cheering on stage with the prize cheques, under the Claude Community globe',
      },
      {
        src: 'events/vol12-7.jpg',
        alt: 'A pile of Claude stickers on a table',
      },
    ],
    projectSlugs: [
      'nyaya',
      'fly-invaders',
      'synapse-os',
      'strata',
      'suchakai',
      'dark-soul',
      'aftershock',
      'aidebugger',
      'anuvaa',
      'asai',
      'bharat-darshan',
      'bharatvrsh',
      'bundle',
      'chikitsa-setu',
      'clonex',
      'codelantern',
      'compute-atlas',
      'contextual-alarms',
      'coursestudio',
      'dating-chat-assistant',
      'didi',
      'distribution',
      'dont-touch-twice',
      'drone-simulation',
      'ek-rasta',
      'existential-crisis-debugger',
      'fact-knowledge-layer',
      'founder-arena',
      'fourbysix',
      'headroom-mp',
      'hisaab',
      'incidentos',
      'jarvis',
      'jev-feed',
      'kaksha',
      'launchjury',
      'luma-event-keys-dispenser',
      'marketing-co-pilot',
      'minivoxsetu',
      'minivt',
      'mp-tourism',
      'petbot',
      'pokix',
      'predraider',
      'rakfile',
      'ration-setu',
      'reasoning-arena',
      'roadwatch-mp',
      'rote-learning',
      'safe-not-sorry',
      'safesphere',
      'simpleexplain-ai',
      'skill-to-opportunity-graph',
      'spiderweb',
      'suvidha',
      'the-machine-archive',
      'the-mirror',
      'tracex-vasp',
      'watchread',
      'whats-the-cost',
    ],
  },
  {
    id: 'evt-bhopal-13',
    slug: 'agent-and-learn-workshop',
    status: 'published',
    title: 'Agent and Learn Workshop',
    format: 'workshop',
    volume: 13,
    citySlug: 'bhopal',
    host: bhopalHost,
    date: '2026-09-30',
    startTime: '14:00',
    endTime: '17:00',
    venue: { name: 'Bhopal', private: true },
    summary: 'Workshop on building and learning with AI agents.',
    description:
      'The workshop explored how AI agents use tools and memory. In a live build-along, Laksh Sadhwani demonstrated AI Launch Scout, a Claude Managed Agent that checks primary sources for new AI launches and writes a short brief. The slides and example code are linked below.',
    registrationUrl: 'https://luma.com/claude-8le5',
    free: true,
  },
  {
    id: 'evt-bhopal-everyone',
    slug: 'claude-for-everyone-bhopal',
    status: 'published',
    title: 'Claude for Everyone',
    format: 'meetup',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-10-06',
    startTime: '17:30',
    endTime: '19:30',
    venue: { name: 'Bhopal', private: true },
    summary:
      'A community meetup for anyone curious about Claude, AI and how these technologies are shaping the way we learn, work and create.',
    registrationUrl: 'https://luma.com/claude-lulm',
    free: true,
  },
  {
    // Day 1 of the two-day programme; the Impact Lab below is Day 2.
    id: 'evt-bhopal-community-workshop',
    slug: 'claude-community-workshop',
    status: 'published',
    title: 'Claude Community Workshop',
    format: 'workshop',
    citySlug: 'bhopal',
    host: {
      ambassadorSlug: 'aniket-sahu',
      builderSlugs: ['vishal-kumar'],
      organisations: ['Builder Base'],
    },
    date: '2026-10-10',
    startTime: '16:00',
    endTime: '19:00',
    venue: { name: 'Bhopal', private: true },
    summary: 'Hands-on integration workshop, expert session and Impact Lab orientation.',
    description:
      'This workshop was the first day of Bhopal’s two-day Claude Community programme. The published agenda covered adding the partner platform’s inference API to applications built with Claude and Claude Code, an expert Q&A, and an orientation for the next day’s Impact Lab.',
    registrationUrl: 'https://luma.com/claude-pmjo',
    free: true,
    photos: [
      {
        src: 'events/claude-community-workshop-1.jpg',
        alt: 'Attendees checking their phones around a table spread with stickers, beside a Claude Community Bhopal Impact Lab banner',
      },
      {
        src: 'events/claude-community-workshop-2.jpg',
        alt: 'An attendee speaking into a microphone from the lecture hall seats, the people around him listening',
      },
      {
        src: 'events/claude-community-workshop-3.jpg',
        alt: 'Two presenters at a lectern, one speaking into a microphone behind a sticker-covered laptop',
      },
      {
        src: 'events/claude-community-workshop-5.jpg',
        alt: 'A speaker in a black T-shirt talking outdoors in front of Claude Community Bhopal Impact Lab banners',
      },
      {
        src: 'events/claude-community-workshop-6.jpg',
        alt: 'A speaker in a green sweater talking into a microphone in front of orange Claude Community Bhopal banners',
      },
      {
        src: 'events/claude-community-workshop-7.jpg',
        alt: 'An attendee in a red top speaking into a microphone from among the seated audience',
      },
      // Last on purpose: /gallery/ widens the last plate of a 7-plate room at three columns to
      // 21:9, and this one keeps every face in that crop.
      {
        src: 'events/claude-community-workshop-4.jpg',
        alt: 'Two presenters in the open-air theatre courtyard, one speaking, beside a Claude Community Bhopal Impact Lab sign',
      },
    ],
  },
  {
    // Luma lists one two-day programme (10 Oct 16:00 to 11 Oct 19:30). This
    // row is Day 2, the Impact Lab; Day 1 is the workshop above (claude-pmjo).
    id: 'evt-bhopal-14',
    slug: 'claude-code-impact-lab-october',
    status: 'published',
    title: 'Claude Impact Lab',
    format: 'impact-lab',
    volume: 14,
    citySlug: 'bhopal',
    host: bhopalHost,
    date: '2026-10-11',
    startTime: '09:00',
    endTime: '19:30',
    venue: { name: 'Bhopal', private: true },
    summary: 'The October edition of the Claude Code Impact Lab.',
    description:
      'Claude Impact Lab was the build day of Bhopal’s two-day Claude Community programme. Its two tracks asked teams to build tools for looking up Madhya Pradesh building rules and using past water tests to flag risks before idol immersion in Bhopal.',
    registrationUrl: 'https://luma.com/claude-ozni',
    free: true,
    photos: [
      {
        src: 'events/vol14-1.jpg',
        alt: 'A large group of Impact Lab participants posing for a group photo in front of the stage',
      },
      {
        src: 'events/vol14-2.jpg',
        alt: 'Participants queuing along a red carpet to the registration desk on arrival',
      },
      {
        src: 'events/vol14-3.jpg',
        alt: 'The registration team in orange lanyards giving a thumbs up at the desk, under a Claude Bhopal banner',
      },
      {
        src: 'events/vol14-4.jpg',
        alt: 'The auditorium filling up under the Claude Impact Lab Bhopal slide, participants at laptops in the front rows',
      },
      {
        src: 'events/vol14-5.jpg',
        alt: 'A speaker in a red and white jersey on stage beside the Today’s agenda slide, from check-in and breakfast to the final presentations, winners and closing',
      },
      {
        src: 'events/vol14-6.jpg',
        alt: 'Three people talking in white armchairs, one gesturing over a laptop covered in stickers',
      },
      {
        src: 'events/vol14-7.jpg',
        alt: 'A builder presenting Visarjan Ghat Watch, a site about water tests at Bhopal’s immersion ghats, on the auditorium screen',
      },
      {
        src: 'events/vol14-8.jpg',
        alt: 'Participants on stage around a Winner cheque, giving a thumbs up',
      },
      {
        src: 'events/vol14-9.jpg',
        alt: 'Participants at the registration desk, the table covered in stickers and orange lanyards',
      },
      {
        src: 'events/vol14-10.jpg',
        alt: 'Volunteers in orange lanyards smiling at the registration desk',
      },
      {
        src: 'events/vol14-11.jpg',
        alt: 'A participant in an orange lanyard posing in the Claude Community Bhopal Impact Lab photo frame, which reads Oct 11, 9 AM to 7 PM',
      },
      {
        src: 'events/vol14-12.jpg',
        alt: 'Three participants giving a thumbs up inside the Claude Community Bhopal photo frame',
      },
      {
        src: 'events/vol14-13.jpg',
        alt: 'A speaker in a red and white jersey at the lectern in the darkened auditorium',
      },
      {
        src: 'events/vol14-14.jpg',
        alt: 'A speaker in a number 23 jersey, seen from behind, facing rows of participants in the auditorium',
      },
      {
        src: 'events/vol14-15.jpg',
        alt: 'A speaker in a red and white jersey talking into a microphone beside an Impact Lab slide, a co-presenter at the lectern',
      },
      {
        src: 'events/vol14-16.jpg',
        alt: 'A line of people standing on stage under the Wrap up, Thank you, Bhopal slide',
      },
      {
        src: 'events/vol14-17.jpg',
        alt: 'Three people giving a thumbs up in front of the stage curtain',
      },
      {
        src: 'events/vol14-18.jpg',
        alt: 'Two people in conversation by the stage, in front of the Claude Community Bhopal Impact Lab banners',
      },
      {
        src: 'events/vol14-19.jpg',
        alt: 'Participants in orange lanyards holding plates of snacks and cups, giving a thumbs up',
      },
      {
        src: 'events/vol14-20.jpg',
        alt: 'Five people standing in front of the Impact Lab, Ideas to Reality slide',
      },
      {
        src: 'events/vol14-21.jpg',
        alt: 'Two people talking beside the stage, a Claude Community Bhopal Impact Lab banner behind them',
      },
      {
        src: 'events/vol14-26.jpg',
        alt: 'Participants posing for a group photo on stage under the October 11, 2026 Claude Impact Lab Bhopal slide',
      },
      {
        src: 'events/vol14-23.jpg',
        alt: 'A speaker in a zigzag-patterned blouse talking into a microphone in front of the Claude Community globe on the screen',
      },
      {
        src: 'events/vol14-24.jpg',
        alt: 'A speaker in a number 23 jersey greeting a participant in an orange lanyard on stage',
      },
      {
        src: 'events/vol14-25.jpg',
        alt: 'A speaker with a microphone on stage, the globe from the title slide on the screen behind her',
      },
      // Last on purpose: it closes wide (2:1 on the event page while the count is even, 21:9 on
      // /gallery/ at two columns), and this 4:3 group keeps every face at 3:2, 2:1 and 21:9.
      {
        src: 'events/vol14-22.jpg',
        alt: 'Participants in orange lanyards posing for a group photo on stage under the Claude Impact Lab slide',
      },
    ],
  },
  {
    id: 'evt-bhopal-workshop-october',
    slug: 'claude-code-workshop-october',
    status: 'published',
    title: 'Claude Code Workshop',
    format: 'workshop',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-10-15',
    startTime: '13:30',
    endTime: '16:30',
    venue: { name: 'BIBA', address: 'Bhopal' },
    summary:
      'A hands-on workshop introducing the Claude ecosystem and how developers can build with Claude Code.',
    description:
      'This hands-on workshop introduced Claude, Claude Code, the Anthropic API and the Model Context Protocol (MCP). The session included a live demonstration of building a small project with Claude Code.',
    registrationUrl: 'https://luma.com/claude-3brg',
    free: true,
  },
  {
    id: 'evt-bhopal-2026-10-23',
    slug: 'claude-code-meetup-23-october',
    status: 'published',
    title: 'Claude Code Meetup',
    format: 'meetup',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-10-23',
    startTime: '17:30',
    endTime: '20:30',
    venue: { name: 'The Public House Restaurant', address: 'Bhopal' },
    summary:
      'Claude Code Meetup, an evening for developers, AI engineers and builders in Bhopal who are using Claude to ship real things.',
    registrationUrl: 'https://luma.com/claude-qax4',
    free: true,
    photos: [
      {
        src: 'events/claude-code-meetup-23-october-1.jpg',
        alt: 'A restaurant room full of attendees at wooden tables under an orange slatted ceiling, a Claude Bhopal banner behind them',
      },
      {
        src: 'events/claude-code-meetup-23-october-2.jpg',
        alt: 'A speaker in a checked shirt addressing attendees at wooden tables with open laptops, a blank projection screen behind them',
      },
      {
        src: 'events/claude-code-meetup-23-october-3.jpg',
        alt: 'Four people giving a thumbs up beside a Claude Community Welcome banner',
      },
      {
        src: 'events/claude-code-meetup-23-october-4.jpg',
        alt: 'Two people at a laptop with Claude and Anthropic stickers, one in a white bucket hat and one in a black cap',
      },
      {
        src: 'events/claude-code-meetup-23-october-5.jpg',
        alt: 'A person on a bench seat raising a hand in front of a wall of mirrored panels, the people alongside smiling',
      },
      {
        src: 'events/claude-code-meetup-23-october-6.jpg',
        alt: 'Attendees talking at the tables in front of a Claude Community banner hung on a projection screen',
      },
      {
        src: 'events/claude-code-meetup-23-october-7.jpg',
        alt: 'A wide view of the room, several attendees raising their hands, a person in a checked shirt standing beside a Claude Community banner',
      },
      // Last on purpose: it closes wide (16:5 on /gallery/ at three columns, 21:9 at two, 2:1 on
      // the event page), and this row of standing people keeps every face in all three crops.
      {
        src: 'events/claude-code-meetup-23-october-8.jpg',
        alt: 'Seven people standing in a row against a brick wall hung with framed posters, several giving a thumbs up',
      },
    ],
  },
  {
    id: 'evt-bhopal-2026-10-25',
    slug: 'claude-for-founders-meetup-25-october',
    status: 'published',
    title: 'Claude for Founders Meetup',
    format: 'meetup',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-10-25',
    startTime: '17:30',
    endTime: '20:00',
    venue: { name: 'Hotel Varshish Inn', address: 'Bhopal' },
    summary:
      'Real stories from founders and builders using Claude in their day-to-day work, from product and code to marketing, ops and fundraising.',
    registrationUrl: 'https://luma.com/claude-s0yt',
    free: true,
    photos: [
      {
        src: 'events/claude-for-founders-meetup-25-october-1.jpg',
        alt: 'A large group posing for a photo in a banquet hall between Claude Community Welcome and Claude Community Bhopal signs on easels',
      },
      {
        src: 'events/claude-for-founders-meetup-25-october-2.jpg',
        alt: 'A speaker in a black cap and a red and white jersey walking the floor with a microphone, attendees at round tables',
      },
      {
        src: 'events/claude-for-founders-meetup-25-october-3.jpg',
        alt: 'A speaker in a white shirt holding a microphone in front of an Autonomous Agents Framework slide, between Claude Bhopal and Claude Community banners',
      },
      {
        src: 'events/claude-for-founders-meetup-25-october-4.jpg',
        alt: 'A person in a white shirt speaking into a microphone beside attendees seated around a table with a helmet on it',
      },
      {
        src: 'events/claude-for-founders-meetup-25-october-5.jpg',
        alt: 'A speaker in a lilac hoodie and a red cap beside a screen showing The security command center dashboard, attendees seen from behind',
      },
      {
        src: 'events/claude-for-founders-meetup-25-october-6.jpg',
        alt: 'Three people seated at a round table with paper cups, more rows of attendees behind them',
      },
      {
        src: 'events/claude-for-founders-meetup-25-october-7.jpg',
        alt: 'Five attendees around a round table, one typing on a laptop and the others looking at their phones',
      },
      // Last on purpose: it closes wide (16:5 on /gallery/ at three columns, 21:9 at two, 2:1 on
      // the event page), and this table keeps every face in all three crops.
      {
        src: 'events/claude-for-founders-meetup-25-october-8.jpg',
        alt: 'Five attendees around a round table with a brown helmet on it, one holding out a phone to the others',
      },
    ],
  },
  {
    id: 'evt-bhopal-2026-11-01',
    slug: 'claude-code-workshop-1-november',
    status: 'published',
    title: 'Claude Code Workshop',
    format: 'workshop',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-11-01',
    rescheduledFrom: '2026-10-31',
    startTime: '16:00',
    endTime: '19:00',
    venue: { name: 'BIBA', address: 'Bhopal' },
    summary:
      'A hands-on Claude Code Workshop in Bhopal, a session for developers, students and builders who want to go from “I’ve heard of Claude Code” to “I just shipped something with it.”',
    registrationUrl: 'https://luma.com/claude-8ej2',
    free: true,
    photos: [
      {
        src: 'events/claude-code-workshop-1-november-1.jpg',
        alt: 'A large group posing for a photo among the classroom desks, Thank You slides on the two screens behind them',
      },
      {
        src: 'events/claude-code-workshop-1-november-2.jpg',
        alt: 'Three people at the front beside a Claude Community Bhopal sign, one speaking into a microphone, while attendees at laptops raise their hands',
      },
      {
        src: 'events/claude-code-workshop-1-november-3.jpg',
        alt: 'Rows of attendees at laptops, seen from behind, facing a presenter at a laptop between two projection screens',
      },
      {
        src: 'events/claude-code-workshop-1-november-4.jpg',
        alt: 'A person at a laptop in the foreground, the rows of attendees ahead facing a presenter in blue beside a projected slide',
      },
      {
        src: 'events/claude-code-workshop-1-november-5.jpg',
        alt: 'A presenter in a black polo with a headset microphone gesturing beside a projected web page, attendees at laptops in front',
      },
      {
        src: 'events/claude-code-workshop-1-november-6.jpg',
        alt: 'Two people holding a small white box between them in front of a Claude banner',
      },
      // Last on purpose: /gallery/ widens the last plate of a 7-plate room at three columns to
      // 21:9, and these rows keep every face in that crop.
      {
        src: 'events/claude-code-workshop-1-november-7.jpg',
        alt: 'Rows of attendees at long desks with laptops, many laughing and holding up their phones',
      },
    ],
  },
  {
    id: 'evt-mumbai-2026-11-03',
    slug: 'claude-code-meetup-workshop-3-november',
    status: 'published',
    title: 'Claude Code Meetup & Workshop',
    format: 'workshop',
    citySlug: 'mumbai',
    // Credited to Aniket Sahu alone (user, 12 Nov).
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-11-03',
    startTime: '15:30',
    endTime: '18:30',
    venue: { name: 'BKC DIVE', address: 'Mumbai' },
    summary:
      'A special Claude Community Meetup in Mumbai during Devcon week, when the Ethereum ecosystem’s annual flagship conference brings developers, founders and builders from around the world to the city.',
    description:
      'During Devcon week in Mumbai, the meetup brought people together to share what they were building with Claude. The organizer’s recap describes two project demos.',
    registrationUrl: 'https://luma.com/claude-0yz1',
    free: true,
    // A public bar, so the captions say "people", not "attendees".
    photos: [
      {
        src: 'events/claude-code-meetup-workshop-3-november-1.jpg',
        alt: 'People at tables holding up their phones, more people standing at the back',
      },
      {
        src: 'events/claude-code-meetup-workshop-3-november-2.jpg',
        alt: 'A sticker-covered laptop showing an Event formats we’ll run slide, a person in a white cap and the bar behind it',
      },
      {
        src: 'events/claude-code-meetup-workshop-3-november-3.jpg',
        alt: 'Orange pixel-style figure keyrings piled on a table over Anthropic and Claude stickers',
      },
      // Last on purpose: with the portrait second, the last plate closes at 16:5 on /gallery/ at
      // three columns (3:2 at two) and 2:1 on the event page (an even count). The stickers fill
      // the frame edge to edge, so nothing is lost in those crops; the keyrings lose the top one.
      {
        src: 'events/claude-code-meetup-workshop-3-november-4.jpg',
        alt: 'A pile of stickers on a table reading Claude, Anthropic, AI, Engineer and Developer',
      },
    ],
  },
  {
    id: 'evt-bhopal-2026-11-07',
    slug: 'claude-code-workshop-7-november',
    status: 'published',
    title: 'Claude Code Workshop',
    format: 'workshop',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-11-07',
    startTime: '18:00',
    endTime: '20:30',
    venue: { name: 'Bhopal', private: true },
    summary:
      'For builders who’ve moved past “hello world” and want to use Claude Code the way experienced developers do: on real projects, with real workflows, at real speed.',
    registrationUrl: 'https://luma.com/claude-4nyy',
    free: true,
    photos: [
      {
        src: 'events/claude-code-workshop-7-november-1.jpg',
        alt: 'A large group posing for a photo in a banquet hall between two Claude Community banners',
      },
      {
        src: 'events/claude-code-workshop-7-november-2.jpg',
        alt: 'Attendees with laptops at round tables, many raising their hands',
      },
      {
        src: 'events/claude-code-workshop-7-november-3.jpg',
        alt: 'A speaker in a green jacket talking into a microphone in front of a Build Day slide, Claude Community banners at each side',
      },
      {
        src: 'events/claude-code-workshop-7-november-4.jpg',
        alt: 'A speaker in a black hoodie talking into a microphone in front of a Claude Community Bhopal banner',
      },
      {
        src: 'events/claude-code-workshop-7-november-5.jpg',
        alt: 'Four people leaning over two laptops on a table scattered with stickers, one screen showing a Meet Claude slide',
      },
      {
        src: 'events/claude-code-workshop-7-november-6.jpg',
        alt: 'Two people standing by a table where another sits at a laptop showing the Build Day Session Starts Now slide',
      },
      {
        src: 'events/claude-code-workshop-7-november-7.jpg',
        alt: 'A presenter in a maroon shirt pointing at a projected Accident Hotspot dashboard with a map of India, beside a Claude Community Bhopal banner',
      },
      // Last on purpose: it closes wide (16:5 on /gallery/ at three columns, 21:9 at two, 2:1 on
      // the event page), and this table keeps every face in all three crops.
      {
        src: 'events/claude-code-workshop-7-november-8.jpg',
        alt: 'Attendees with laptops and phones around a round table, more tables of attendees behind them',
      },
    ],
  },
  {
    id: 'evt-bhopal-2026-11-14',
    slug: 'claude-code-workshop-14-november',
    status: 'published',
    title: 'Claude Code Workshop',
    format: 'workshop',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-11-14',
    startTime: '17:30',
    endTime: '20:00',
    venue: { name: 'Bhopal', private: true },
    summary:
      'Ship It, a hands-on Claude Code workshop by Claude Community Bhopal for developers, students and makers who are tired of half-finished projects.',
    description:
      'Claude Community Bhopal planned Ship It as a hands-on build sprint. Host Aniket Sahu said he changed the format when builders wanted to talk about their projects, where they were getting stuck and how they used Claude Code.',
    registrationUrl: 'https://luma.com/claude-vtm6',
    free: true,
    photos: [
      {
        src: 'events/claude-code-workshop-14-november-1.jpg',
        alt: 'A café full of people at tables with laptops, facing the camera, a projector on the table in front of them',
      },
      {
        src: 'events/claude-code-workshop-14-november-2.jpg',
        alt: 'Two people giving a thumbs up on either side of a Claude Community Welcome sign on an easel, shelves of bottles and tumblers behind them',
      },
      {
        src: 'events/claude-code-workshop-14-november-3.jpg',
        alt: 'People at round tables and laptops, seen from behind, facing a speaker with a microphone between Claude Community and Claude Bhopal banners',
      },
      {
        src: 'events/claude-code-workshop-14-november-4.jpg',
        alt: 'A speaker in glasses and a striped shirt holding a microphone beside a projected Claude Community globe, people at a long table listening',
      },
      {
        src: 'events/claude-code-workshop-14-november-5.jpg',
        alt: 'Two people with microphones smiling at each other in front of a projected Claude Community logo',
      },
      // Last on purpose: it closes at 21:9 on /gallery/ at three columns and at 2:1 on the event
      // page, and keeps every face in both.
      {
        src: 'events/claude-code-workshop-14-november-6.jpg',
        alt: 'A wide view of the café, people at tables and laptops filling the room, a speaker at the front between Claude Community and Claude Bhopal banners',
      },
    ],
  },
  {
    id: 'evt-bhopal-2026-11-18',
    slug: 'claude-meetup-18-november',
    status: 'published',
    title: 'Claude Community x Agrati Tech Meetup',
    format: 'meetup',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone as host; its About says co-hosted with Agrati Tech Labs.
    host: { ambassadorSlug: 'aniket-sahu', organisations: ['Agrati Tech Labs'] },
    date: '2026-11-18',
    startTime: '17:30',
    endTime: '19:30',
    venue: { name: 'Poppin’ Deli', address: 'Bhopal' },
    summary:
      'Claude at Work, a midweek meetup by Claude Community Bhopal, co-hosted with Agrati Tech Labs, about the everyday side of Claude: how students, developers, founders, marketers, teachers and professionals in our city use it to write, research, plan, analyze and get real work done.',
    description:
      'Claude Community Bhopal and Agrati Tech Labs co-hosted Claude at Work, a meetup about using Claude for everyday work. The open discussion covered research, planning and writing, with examples of prompts and workflows and what hadn’t worked.',
    registrationUrl: 'https://luma.com/claude-a33d',
    free: true,
    photos: [
      {
        src: 'events/claude-meetup-18-november-1.jpg',
        alt: 'A large group posing for a photo in a restaurant, many giving a thumbs up, speckled tables in the foreground and two orange banners behind',
      },
      {
        src: 'events/claude-meetup-18-november-2.jpg',
        alt: 'A speaker in a dark suit holding a microphone in front of an Agrati Labs slide, between Claude Community Welcome and Claude Community Bhopal banners',
      },
      {
        src: 'events/claude-meetup-18-november-3.jpg',
        alt: 'Four people standing in front of a Claude Community Welcome banner, two of them giving a thumbs up',
      },
      // Last on purpose: it closes at 21:9 on /gallery/ and at 2:1 on the event page, and keeps every
      // face in both.
      {
        src: 'events/claude-meetup-18-november-4.jpg',
        alt: 'People at a speckled table holding up their phones towards the front, a Claude Community banner behind them',
      },
    ],
  },
  {
    id: 'evt-bhopal-2026-11-19',
    slug: 'claude-code-workshop-19-november',
    status: 'published',
    title: 'Claude Code Workshop',
    format: 'workshop',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-11-19',
    startTime: '13:00',
    endTime: '16:00',
    venue: { name: 'Bhopal', private: true },
    summary:
      'Claude Code for Student Builders, an afternoon workshop by Claude Community Bhopal for college students who want to learn the AI coding skills the industry is starting to expect.',
    description:
      'Claude Community Bhopal’s Claude Code for Student Builders was a hands-on workshop for college students. It covered setup, prompts and context, and using Claude Code to read and debug code. The workshop then walked through building a small project step by step.',
    registrationUrl: 'https://luma.com/claude-b4mc',
    free: true,
    photos: [
      {
        src: 'events/claude-code-workshop-19-november-1.jpg',
        alt: 'A large group posing for a photo behind a long table, many giving a thumbs up, microphones and bags on the table in front',
      },
      {
        src: 'events/claude-code-workshop-19-november-2.jpg',
        alt: 'People at desks listening, two with a hand to the chin, a laptop, a steel bottle and a black bag in the foreground',
      },
      {
        src: 'events/claude-code-workshop-19-november-3.jpg',
        alt: 'People at laptops along a row of desks, a Claude Community banner behind them',
      },
      {
        src: 'events/claude-code-workshop-19-november-4.jpg',
        alt: 'Seen from the back, people at desks facing a projected screen, a person at the right pointing to a Claude Community sign',
      },
      {
        src: 'events/claude-code-workshop-19-november-5.jpg',
        alt: 'Two people holding a black cap with a small orange emblem between them, one in a grey sweatshirt and one in a varsity jacket',
      },
      // Last on purpose: the event page shows it at 2:1, which keeps every face, the speaker at the
      // right included. The cap photo there would lose the tops of both heads.
      {
        src: 'events/claude-code-workshop-19-november-6.jpg',
        alt: 'Three people at laptops smiling at the camera, one making a peace sign, more rows of people at desks behind them',
      },
    ],
  },
  {
    id: 'evt-bhopal-2026-11-22',
    slug: 'claude-build-day-22-november',
    status: 'published',
    title: 'Claude Code Build Day - Fable 5.2',
    format: 'hackathon',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-11-22',
    startTime: '14:00',
    endTime: '19:00',
    venue: { name: 'Bhopal', private: true },
    summary:
      'The Claude Build Day, a hands-on evening by Claude Community Bhopal for developers, builders, students and AI enthusiasts.',
    registrationUrl: 'https://luma.com/claude-89py',
    free: true,
  },
  {
    id: 'evt-bhopal-2026-11-26',
    slug: 'claude-for-working-professionals-26-november',
    status: 'published',
    title: 'Claude for Working Professionals',
    format: 'meetup',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-11-26',
    startTime: '17:00',
    endTime: '20:00',
    // Named in Luma's public About; Luma's own location stays guests-only.
    venue: { name: 'Starbucks, DB Mall', address: 'Bhopal' },
    summary:
      'A small curated Claude Community Bhopal meetup over coffee, for working professionals who are curious about AI and want to see how Claude can make a real difference in their day-to-day work.',
    description:
      'At this Claude Community Bhopal meetup, working professionals shared how they use Claude in their day-to-day work. The discussion covered what context to include in a prompt, how to refine a first response and where Claude fell short.',
    registrationUrl: 'https://luma.com/claude-r38s',
    free: true,
    // From the organisers’ original files: Aniket Sahu’s Drive folder, shared on 27 November 2026.
    photos: [
      {
        src: 'events/claude-for-working-professionals-26-november-1.jpg',
        alt: 'Attendees seated around café tables in a loose circle, a wall of wooden slats and framed prints behind them',
      },
      {
        src: 'events/claude-for-working-professionals-26-november-2.jpg',
        alt: 'Attendees talking at a long café table by the window, a Claude Community banner behind them',
      },
      {
        src: 'events/claude-for-working-professionals-26-november-3.jpg',
        alt: 'A person standing in the middle of a seated circle speaks to attendees in the café',
      },
      {
        src: 'events/claude-for-working-professionals-26-november-4.jpg',
        alt: 'A speaker stands among the tables, attendees listening from their seats, a Claude Community banner at the right',
      },
      {
        src: 'events/claude-for-working-professionals-26-november-5.jpg',
        alt: 'A wide view of the café, attendees seated in rows facing the front, a Claude Community banner at the right',
      },
      {
        src: 'events/claude-for-working-professionals-26-november-6.jpg',
        alt: 'Attendees seated at café tables, a speaker standing beside a Claude Community banner at the far end',
      },
    ],
  },
  {
    id: 'evt-bhopal-2026-11-29',
    slug: 'claude-code-workshop-for-government-officials-29-november',
    status: 'published',
    title: 'Claude Code Workshop for Government Officials',
    format: 'workshop',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-11-29',
    startTime: '17:00',
    endTime: '19:30',
    venue: { name: 'Bhopal', private: true },
    summary:
      'Claude for Government, a hands-on Claude Code workshop and meetup for government officials and public-sector tech teams in Bhopal and Madhya Pradesh.',
    registrationUrl: 'https://luma.com/claude-4xxl',
    free: true,
  },
  {
    id: 'evt-bhopal-2026-12-06',
    slug: 'claude-for-chartered-accountants-meetup-6-december',
    status: 'published',
    title: 'Claude for Chartered Accountants Meetup',
    format: 'meetup',
    citySlug: 'bhopal',
    // Luma lists Aniket Sahu alone.
    host: { ambassadorSlug: 'aniket-sahu' },
    date: '2026-12-06',
    startTime: '17:30',
    endTime: '19:30',
    venue: { name: 'Bhopal', private: true },
    summary:
      'Claude for Chartered Accountants, a meetup for Chartered Accountants, CA students, auditors, tax consultants and finance professionals in Bhopal.',
    registrationUrl: 'https://luma.com/claude-m3ex',
    free: true,
    // From the organisers’ original files: Aniket Sahu’s Drive folder, shared on 7 December 2026.
    photos: [
      {
        src: 'events/claude-for-chartered-accountants-meetup-6-december-1.jpg',
        alt: 'A group posing for a photo beside a Claude Community Bhopal banner, a projector on a table in front',
      },
      {
        src: 'events/claude-for-chartered-accountants-meetup-6-december-2.jpg',
        alt: 'A few participants seated at a round table, one smiling at the camera',
      },
      {
        src: 'events/claude-for-chartered-accountants-meetup-6-december-3.jpg',
        alt: 'Participants seated around a round table with a sticker-covered laptop',
      },
      {
        src: 'events/claude-for-chartered-accountants-meetup-6-december-4.jpg',
        alt: 'Participants at a round table with phones and laptops, one holding up a phone to take a photo',
      },
      {
        src: 'events/claude-for-chartered-accountants-meetup-6-december-5.jpg',
        alt: 'A speaker with a microphone stands beside a Claude Community Bhopal banner',
      },
    ],
  },
];
