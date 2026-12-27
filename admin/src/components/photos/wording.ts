/**
 * WHAT THE PHOTOS SCREEN SAYS, AND WHEN PUBLISH IS OFFERED.
 *
 * Every sentence about the site is here, so an editor is told one thing one way: a change is
 * "on the website" only after its next update, never "live" the moment it is saved. No DOM and no
 * fetch, so tests/admin-event-photos.test.ts can read it directly.
 */
import type { EventPhotos, Photo, Website } from '../../../../src/server/photos/types';
import { saidPublished } from '../../../../src/lib/website-update';

export const ALT_MAX = 300;

/** `2026-12-06` as `6 Dec 2026`. An event's date is a calendar day, so no time zone moves it. */
export function eventDate(date: string): string {
  return day(new Date(`${date}T00:00:00Z`), 'UTC');
}

/** The day a moment falls on in India, where the editors are. */
export function dayInIndia(iso: string): string {
  return day(new Date(iso), 'Asia/Kolkata');
}

function day(date: Date, timeZone: string): string {
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  });
}

export const photos = (n: number): string => (n === 1 ? '1 photo' : `${n} photos`);

export const STATE_LABEL: Record<Photo['state'], string> = {
  staged: 'Not published yet',
  waiting: 'Waiting for the site update',
  live: 'On the site',
};

/** The website is told, but no page of it shows this event. */
export const NO_PAGE =
  'The website does not show this event, so its photos stay off the website until it does.';

const NEXT_ONE =
  'no website update was started. It will show after the next one, by tomorrow morning at the latest.';

export function published(website: Website | null | undefined, hasPage: boolean): string {
  if (!hasPage) return `Published. ${NO_PAGE}`;
  if (!website || website.update === 'later') return `Published, but ${NEXT_ONE}`;
  return saidPublished(website.update);
}

/** Publish saved an edit and then had nothing to ask for: an update already covers it. */
export const alreadyCarried = (hasPage: boolean): string =>
  hasPage ? 'Saved. The website update already on its way will include it.' : `Saved. ${NO_PAGE}`;

export function restored(website: Website | null | undefined, hasPage: boolean): string {
  if (!website) return 'Restored. It is not on the website until you publish.';
  if (!hasPage) return `Restored. ${NO_PAGE}`;
  if (website.update === 'later') return `Restored, but ${NEXT_ONE}`;
  return saidPublished(website.update).replace('Published.', 'Restored.');
}

export function removeWarning(staged: boolean, hasPage: boolean): string {
  const what = staged
    ? 'It has not been published, so it is not on the website.'
    : hasPage
      ? 'It comes off the website with the next update, usually within a few minutes.'
      : 'The website does not show this event, so nobody sees the photo there now.';
  return `${what} You can restore it for 30 days.`;
}

/** `website` is null when nothing had to be asked: it was never public, or an update already covers it. */
export function removed(
  website: Website | null | undefined,
  wasStaged: boolean,
  hasPage: boolean,
): string {
  if (!hasPage) return 'Removed. The website does not show this event.';
  if (!website) {
    return wasStaged
      ? 'Removed. It was never on the website.'
      : 'Removed. The website has already been told to take it down.';
  }
  if (!website.started) return NOT_TOLD;
  return 'Removed. It stays on the website until the next update, usually within a few minutes.';
}

/** A takedown nothing is carrying: the photo is still public. */
export const NOT_TOLD =
  'Removed here, but the website could not be told to update, so the photo is still public. Try again under Removed. If it keeps failing, tell the owner.';

export interface PublishOffer {
  /** What the bar says is waiting. */
  summary: string;
  button: string;
  /** The photos Publish will name, in site order. */
  photoIds: string[];
  needsConsent: boolean;
  /** Why the button is off, or null when it is on. */
  blocked: string | null;
}

/**
 * What the publish bar shows. `altOf` is the text in each photo's box, saved or not: Publish saves
 * what was typed before it sends anything.
 */
export function publishOffer(
  doc: EventPhotos,
  altOf: (photo: Photo) => string,
  consent: boolean,
  unsaved: boolean,
): PublishOffer {
  const staged = doc.photos.filter((photo) => photo.state === 'staged');
  const photoIds = staged.map((photo) => photo.id);
  const missing = staged.filter((photo) => !altOf(photo).trim()).length;
  const edits = doc.unpublishedChanges || unsaved;

  if (staged.length > 0) {
    const needs = [
      missing > 0 && `alt text for ${photos(missing)}`,
      !consent && 'the box above ticked',
    ].filter(Boolean);
    return {
      summary: `${photos(staged.length)} not published yet${edits ? ', and other changes waiting' : ''}.`,
      button: `Publish ${photos(staged.length)}`,
      photoIds,
      needsConsent: true,
      blocked: needs.length > 0 ? `Publishing needs ${needs.join(' and ')}.` : null,
    };
  }
  if (edits) {
    return {
      summary: doc.removed.some((photo) => photo.stillPublic)
        ? 'A removed photo is still public, because the website was not told to update.'
        : 'Your changes are saved here, but the website does not show them yet.',
      button: 'Publish changes',
      photoIds,
      needsConsent: false,
      blocked: null,
    };
  }
  const waiting = doc.photos.some((photo) => photo.state === 'waiting');
  return {
    summary: !doc.event.page
      ? NO_PAGE
      : waiting
        ? 'Published. The website shows it after its next update.'
        : doc.photos.length > 0
          ? 'The website is up to date with this page.'
          : 'This event has no photos yet.',
    button: 'Publish changes',
    photoIds,
    needsConsent: false,
    blocked: 'Nothing to publish.',
  };
}

/** What a failed file is called, and what to do about it. */
export const HEIC =
  'This is an iPhone HEIC photo, which this browser cannot open. Save it as a JPEG and add that instead.';
export const isHeic = (file: { name: string; type: string }): boolean =>
  /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);

export function fileSize(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
