/**
 * WHAT THE ACCOUNT AREA SAYS ABOUT THE WEBSITE.
 *
 * The public pages are built ahead of time. A change a member saves is in the
 * database at once and on the website after its next update (a rebuild), so
 * no line in the account area may say "live", "now", "straight away" or "off
 * the website" for something the pages do not show yet, and no link is
 * offered to a page that has not been built.
 *
 * Every sentence about that is in this file, so it is said one way and can be
 * reviewed in one place. The wording was proposed in the batch that prebuilt
 * the pages and is waiting for the owner's approval.
 *
 * This file imports nothing: the editors load it in the browser.
 */

/**
 * What this deployment's pages hold of one record. The account pages run in
 * the same deployment as the public pages, so the snapshot they read is the
 * one those pages were built from (`onWebsite` in `src/server/public/pages.ts`).
 *
 *   current   the page is there, built from the record as it is now
 *   older     the page is there, built from an earlier version
 *   absent    there is no page
 *   unknown   the snapshot could not be read. Every answer below is then the
 *             cautious one: not live, no link, and a removed record may still
 *             be showing
 */
export type OnWebsite = 'current' | 'older' | 'absent' | 'unknown';

/** "Live" may be said. */
export const isLive = (on: OnWebsite): boolean => on === 'current';
/** A link to the public page works. */
export const hasPage = (on: OnWebsite): boolean => on === 'current' || on === 'older';
/** A record that is no longer public may still be showing. */
export const mayStillShow = (on: OnWebsite): boolean => on !== 'absent';

/**
 * When a change just saved will reach the website (`websiteUpdate` in
 * `src/server/rebuild.ts` reads it off the rebuild's outcome).
 *
 *   soon     a rebuild was started, or one started in the last few seconds
 *            will carry it
 *   capped   the day's rebuilds, or this member's share of them, are used up:
 *            it waits for the nightly one
 *   later    no rebuild was started for another reason; it rides the next one
 */
export type WebsiteUpdate = 'soon' | 'capped' | 'later';

const SOON = ', usually within a few minutes';
const CAPPED = 'The website has had many updates today, so this will show by tomorrow morning.';
/** The same for a removal: "this will show" reads as if something were being added. */
const CAPPED_REMOVAL =
  'The website has had many updates today, so it will be off the website by tomorrow morning.';
/**
 * How a removal ends, in its notice (an archive, an unlisting) and after
 * `STAYS` (`staysLine`): what someone who cannot wait can do. A moderator's
 * hide asks for a rebuild that is never held back, and any signed-in member
 * may report a page, their own included.
 */
const CANNOT_WAIT =
  'If it cannot wait, use Report on the page and a moderator can take it down sooner.';

/** In place of "Live", for a published record the website does not show as it is now. */
export const UPDATING = 'Updating';
/** After the status, for a published record with no page yet. */
export const WILL_APPEAR = 'It will be on the website after its next update.';
/** After the status, for a published record whose page shows an earlier version. */
export const WILL_CHANGE =
  "The public page will show these changes after the website's next update.";
/** For a record that is no longer public and whose page has not been rebuilt away yet. */
export const STAYS = 'It stays on the website until the next update.';
/** Where "Updating" is explained: the page says what was true when it loaded. */
export const RELOAD = 'Reload this page to check.';
/**
 * `STAYS` wherever the account area still says it after the notice has gone: in
 * the project list and under the editor's status. Taken down by its owner
 * (archived, or back to a draft), it is followed by what to do if that cannot
 * wait and how to check. Held by moderators it stands alone: the takedown is
 * theirs, and its rebuild is already asked for.
 */
export const staysLine = (heldByModerators: boolean): string =>
  heldByModerators ? STAYS : `${STAYS} ${CANNOT_WAIT} ${RELOAD}`;
/** A profile moderators hold. The project editor and list have said this of a project. */
export const HELD = 'Held by moderators';
/** The moderator's view of a record just hidden, while its public page is still served. */
export const HIDDEN_STAYS = `Hidden. ${STAYS}`;
/**
 * The moderator's view of a project nobody hid, while its public page is still
 * served: its owner archived it or returned it to a draft. `status` is the
 * publication status. Nothing takes the page down before the next update unless
 * the moderator hides it, which is what its owner was told to ask for
 * (`CANNOT_WAIT`). Unlike the rest of this file's wording, this sentence is
 * approved (28 November).
 */
export const notPublicStays = (status: string): string =>
  `Not public any more (${status}), but its page stays on the website until the next update. Use Hide to take it down sooner.`;
/**
 * A takedown whose rebuild could not be started: the record is hidden in the
 * database and nothing is on its way to take the page down. Said to the
 * moderator, on the site's controls and on the admin's report page.
 */
export const HIDDEN_NOT_TOLD =
  'Hidden, but the website could not be told to update. Tell the owner.';

/** A change was just saved: a page that was current is now an older one. */
export const afterChange = (on: OnWebsite): OnWebsite => (on === 'current' ? 'older' : on);

/**
 * What follows "Updating" for a public record the website does not show as it
 * is now, and that the answer is the one from when the page loaded.
 */
export function pending(on: OnWebsite): string {
  const what = on === 'older' ? WILL_CHANGE : on === 'absent' ? WILL_APPEAR : '';
  return what && `${what} ${RELOAD}`;
}

/** A record's first publication. */
export function saidPublished(update: WebsiteUpdate): string {
  if (update === 'capped') return `Published. ${CAPPED}`;
  return `Published. It will be on the website after its next update${update === 'soon' ? SOON : ''}.`;
}

/** An edit of a record that is already public. */
export function saidEdited(update: WebsiteUpdate): string {
  return update === 'capped' ? `Saved. ${CAPPED}` : `Saved. ${WILL_CHANGE}`;
}

/**
 * A record its owner has taken down. The line that matters most: the page is
 * still there. It ends with what to do if that cannot wait.
 */
export function saidArchived(update: WebsiteUpdate): string {
  if (update === 'capped') return `Archived. ${STAYS} ${CAPPED_REMOVAL} ${CANNOT_WAIT}`;
  return `Archived. It stays on the website until the next update${update === 'soon' ? SOON : ''}. ${CANNOT_WAIT}`;
}

/**
 * A profile switched between listed and unlisted. `listed` is what it was
 * switched to. Unlisting is the one a member may do to get out of view, so it
 * says the profile is still in the list until then, and ends as an archive
 * does, with what to do if that cannot wait.
 *
 * Held back by a cap, both keep the publish form of that line: an unlisted
 * profile leaves the list, not the website, so "off the website" would be false.
 */
export function saidListing(update: WebsiteUpdate, listed: boolean): string {
  const base = listed
    ? "Saved. Your profile will be in the builders list after the website's next update."
    : "Saved. Your profile stays in the builders list until the website's next update.";
  const said = update === 'capped' ? `${base} ${CAPPED}` : base;
  return listed ? said : `${said} ${CANNOT_WAIT}`;
}
