/**
 * THE KIT PLATE. A Luma feed event has no cover and no hand-made plate, so it drew no poster at
 * all (12 Dec 2026 and the rest of December in Bhopal). eventPlate() now falls back to a kit
 * plate for the event's city and kind (src/assets/plate-kit/), and with none of those the page
 * draws a typographic plate from kitPlateText(). These pin the order and the "never another
 * city's or kind's plate" rule.
 */
import { describe, expect, it } from 'vitest';
import { events } from '../src/data/events';
import { isPublic } from '../src/data/selectors';
import { eventKind, kindLabel, kindNoun } from '../src/lib/event-display';
import { eventPlate, kitPlateText } from '../src/lib/event-plate';
import { asset } from '../src/lib/images';

const feed = (citySlug: string, format: string, title: string, slug = `feed-${citySlug}`) => ({
  slug,
  coverImage: null,
  citySlug,
  format,
  title,
});

describe('eventPlate: the order', () => {
  it('gives every public curated event exactly the asset it had before the kit existed', () => {
    const changed = events
      .filter(isPublic)
      .filter(
        (e) =>
          eventPlate(e) !== (asset(e.coverImage ?? undefined) ?? asset(`plates/${e.slug}.jpg`)),
      )
      .map((e) => e.slug);
    expect(changed).toEqual([]);
    const fromKit = events
      .filter(isPublic)
      .filter((e) => !(asset(e.coverImage ?? undefined) ?? asset(`plates/${e.slug}.jpg`)))
      .map((e) => e.slug);
    expect(fromKit).toEqual([]);
  });

  it('prefers the event’s own cover to the kit plate', () => {
    const plate = eventPlate({
      ...feed('bhopal', 'workshop', 'Claude Code Workshop'),
      coverImage: 'covers/cover-vol01.jpg',
    });
    expect(plate).toBeDefined();
    expect(plate).toBe(asset('covers/cover-vol01.jpg'));
    expect(plate).not.toBe(asset('plate-kit/bhopal-workshop.jpg'));
  });

  it('prefers the event’s own plate to the kit plate', () => {
    const plate = eventPlate(feed('bhopal', 'meetup', 'Claude Meetup', 'claude-meetup-indore'));
    expect(plate).toBeDefined();
    expect(plate).toBe(asset('plates/claude-meetup-indore.jpg'));
  });

  it('keeps the projects page call shape working: slug and cover only, no kit', () => {
    expect(eventPlate({ slug: 'claude-community-workshop', coverImage: null })).toBe(
      asset('plates/claude-community-workshop.jpg'),
    );
    expect(eventPlate({ slug: 'feed-bhopal', coverImage: null })).toBeUndefined();
  });
});

describe('eventPlate: the kit, by city and kind', () => {
  it('gives a Bhopal feed event its city’s plate for its kind', () => {
    expect(eventPlate(feed('bhopal', 'workshop', 'Bhopal | Claude Code Workshop'))).toBe(
      asset('plate-kit/bhopal-workshop.jpg'),
    );
    expect(eventPlate(feed('bhopal', 'meetup', 'Claude Community Bhopal - Year End Meetup'))).toBe(
      asset('plate-kit/bhopal-meetup.jpg'),
    );
    expect(eventPlate(feed('bhopal', 'impact-lab', 'Claude Impact Lab'))).toBe(
      asset('plate-kit/bhopal-impact-lab.jpg'),
    );
    expect(eventPlate(feed('bhopal', 'conversation', 'Claude Conversation'))).toBe(
      asset('plate-kit/bhopal-conversation.jpg'),
    );
    expect(eventPlate(feed('delhi', 'meetup', 'Claude Meetup'))).toBe(
      asset('plate-kit/delhi-meetup.jpg'),
    );
    expect(eventPlate(feed('indore', 'meetup', 'Claude Meetup'))).toBe(
      asset('plate-kit/indore-meetup.jpg'),
    );
  });

  it('reads a build day from the title, whatever the format says', () => {
    expect(
      eventPlate(feed('bhopal', 'workshop', 'Bhopal | Claude Code Build Day - Fable 5.1')),
    ).toBe(asset('plate-kit/bhopal-build-day.jpg'));
    expect(eventKind({ format: 'meetup', title: 'Claude BUILD-DAY' })).toBe('build-day');
    expect(eventKind({ format: 'meetup', title: 'Claude Builders Day' })).toBe('meetup');
  });

  it('never borrows another kind’s plate: an Indore workshop gets no raster', () => {
    expect(asset('plate-kit/indore-meetup.jpg')).toBeDefined();
    expect(eventPlate(feed('indore', 'workshop', 'Indore | Claude Code Workshop'))).toBeUndefined();
    expect(eventPlate(feed('bhopal', 'hackathon', 'Claude Hackathon'))).toBeUndefined();
    expect(eventPlate(feed('bhopal', 'other', 'Claude Evening'))).toBeUndefined();
  });

  it('uses a city plate with no type line for any kind in that city (Mumbai)', () => {
    for (const format of ['workshop', 'meetup', 'impact-lab', 'conversation', 'other']) {
      expect(eventPlate(feed('mumbai', format, 'Claude Something'))).toBe(
        asset('plate-kit/mumbai.jpg'),
      );
    }
    expect(eventPlate(feed('mumbai', 'meetup', 'Claude Build Day'))).toBe(
      asset('plate-kit/mumbai.jpg'),
    );
  });

  it('never borrows another city’s plate: an unknown city gets none', () => {
    expect(eventPlate(feed('pune', 'meetup', 'Pune | Claude Meetup'))).toBeUndefined();
    expect(eventPlate(feed('atlantis', 'workshop', 'Claude Workshop'))).toBeUndefined();
  });
});

describe('kitPlateText: the typographic plate', () => {
  it('prints the city and the kind', () => {
    expect(
      kitPlateText({ format: 'workshop', title: 'Indore | Claude Code Workshop' }, 'Indore'),
    ).toEqual({
      city: 'Indore',
      label: 'Workshop',
    });
    expect(kitPlateText({ format: 'meetup', title: 'Pune | Claude Meetup' }, 'Pune')).toEqual({
      city: 'Pune',
      label: 'Meetup',
    });
    expect(kitPlateText({ format: 'impact-lab', title: 'Claude Impact Lab' }, 'Pune').label).toBe(
      'Impact Lab',
    );
    expect(kitPlateText({ format: 'meetup', title: 'Claude Build Day' }, 'Pune').label).toBe(
      'Build Day',
    );
  });

  it('prints no type line for an event of kind other', () => {
    const text = kitPlateText({ format: 'other', title: 'Claude Evening' }, 'Thiruvananthapuram');
    expect(text).toEqual({ city: 'Thiruvananthapuram' });
    expect('label' in text).toBe(false);
  });

  it('has a label and a noun for every format', () => {
    for (const format of [
      'conversation',
      'workshop',
      'impact-lab',
      'campus',
      'hackathon',
      'demo',
      'meetup',
    ]) {
      expect(kindLabel(format), format).toBeTruthy();
      expect(kindNoun(format), format).not.toBe('event');
    }
    expect(kindLabel('other')).toBeUndefined();
    expect(kindNoun('other')).toBe('event');
    expect(kindLabel('toString')).toBeUndefined();
  });
});
