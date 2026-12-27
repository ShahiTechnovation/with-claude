/**
 * About text for events the Luma sync owns, keyed by the slug the sync gave each.
 *
 * The feed carries no description and the sync stores none, so these events would
 * read only "A Claude Community workshop in Bhopal." Each text is limited to what
 * the organisers' own posts say about the room after it ran. It is used only while
 * the record has no description or summary of its own (see `eventSummary`).
 */
export const feedEventAbout: Readonly<Record<string, string>> = {
  // Aniket Sahu on LinkedIn, 14 December 2026.
  'bhopal-elevencreative-claude-build-workshop':
    'Run as “Story to Screen”, the workshop used Claude for brainstorming, scripts and landing pages, ElevenLabs for narration and HeyGen for video. Creators, designers, developers and builders took part.',
  // The Origin Guild on LinkedIn, 15 December 2026.
  'bhopal-claude-for-founders-meetup-and-workshop':
    'Founders and builders spent an evening talking about how they use Claude to build, ship and scale their startups.',
  // The Origin Guild on LinkedIn, 17 December 2026.
  'bhopal-claude-code-workshop-l5j0wisz':
    'The workshop opened with a walkthrough of how Claude Code works and how to get the best out of it. It then moved to hands-on work, with people helping each other.',
  // Claude Community Bhopal on LinkedIn, 19 December 2026.
  'bhopal-claude-code-build-day':
    'Claude Dive, a voice assistant for controlling a Mac by speaking, won the Build Day. AEOgo also stood out.',
  // The Origin Guild and Claude Community Bhopal on LinkedIn, 20 December 2026.
  'claude-ai-for-creators-and-filmmakers-bhopal-claude-workshop':
    'A workshop for creators and filmmakers at Peoples Auditorium, held at the invitation of the PIFFI film festival team, on using Claude to take a film from idea to audience. Aniket Sahu and Arun Pratap Singh Chandel hosted it.',
  // The Origin Guild on LinkedIn, 26 December 2026.
  'bhopal-claude-code-workshop-sezluyqa':
    'Run as an open-ended “Build & Showcase” session with no fixed agenda or project. Developers, students and makers brought a laptop and an idea.',
};
