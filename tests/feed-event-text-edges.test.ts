/**
 * EDGE CASES FOR A FEED EVENT'S TEXT: empty and blank summaries, a summary that is only the title
 * in another case or without its city, CRLF wrappers, and hand-written summaries that merely look
 * like the title. The first group falls back to the stand-in sentence; the second is kept as written.
 */
import { describe, expect, it } from 'vitest';
import type { CommunityEvent } from '../src/data/types';
import { eventAbout, eventSummary } from '../src/lib/event-display';

const BLOCK =
  'Get up-to-date information at: https://luma.com/x\n\nAddress:\nCheck event page for more details.\n\nHosted by A';
const SENTENCE = 'A Claude Community workshop in Bhopal.';

const make = (over: Partial<CommunityEvent>): CommunityEvent => ({
  id: 'x',
  slug: 's',
  status: 'published',
  title: 'Bhopal | Claude Code Workshop',
  host: { credits: [] },
  format: 'workshop',
  citySlug: 'bhopal',
  date: '2026-12-16',
  startTime: '17:00',
  venue: { name: 'v' },
  free: true,
  summary: '',
  ...over,
});

describe('summaries that carry no text of their own', () => {
  it.each([
    ['empty', { summary: '' }],
    ['blank', { summary: '   \n ' }],
    ['missing', { summary: undefined as unknown as string }],
    ['the title without its city', { summary: 'Claude Code Workshop' }],
    ['the title in lower case', { summary: 'claude code workshop' }],
    ['the whole block, CRLF', { summary: BLOCK.replace(/\n/g, '\r\n') }],
    ['a blank description over the block', { summary: BLOCK, description: '' }],
  ])('%s falls back to the sentence', (_n, over) => {
    const event = make(over);
    expect(eventSummary(event, 'Bhopal')).toBe(SENTENCE);
    expect(eventAbout(event, 'Bhopal')).toBe(SENTENCE);
  });

  it('drops the city when there is none', () => {
    expect(eventSummary(make({}), '')).toBe('A Claude Community workshop.');
  });
});

describe('hand-written summaries that only resemble the title', () => {
  it.each(['Claude Code Workshop for students', 'Claude Code Workshop in Bhopal'])(
    'keeps "%s" as written',
    (summary) => {
      expect(eventSummary(make({ summary }), 'Bhopal')).toBe(summary);
      expect(eventAbout(make({ summary }), 'Bhopal')).toBe(summary);
    },
  );

  it('a blank description does not hide a real summary', () => {
    const event = make({ summary: 'Hello there friend.', description: '  \n' });
    expect(eventAbout(event, 'Bhopal')).toBe('Hello there friend.');
  });
});
