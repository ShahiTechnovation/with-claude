/**
 * A PROFILE MODERATORS HOLD, ON THE TWO ACCOUNT PAGES THAT NAME ITS STATUS.
 *
 * A published profile that moderators hold reads "Not public yet". Until the
 * takedown's rebuild is promoted, its public page is still being served, so a
 * page that says "Not public yet" must also say the page stays on the website
 * until the next update, and only while it may still be showing. The dashboard
 * and the profile editor do (`tests/account-website.test.ts` pins the editor).
 *
 * Seen on a dev server whose snapshot still held the page: `/me/profile/` said
 * "Visibility: Not public yet" and nothing more, while `/builders/<slug>/`
 * answered 200 from the same deployment.
 *
 * These read the page sources, as the other account-page pins do: an Astro
 * page behind the sign-in guard is not rendered in this suite.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The page without its comments, so a sentence about the rule is not taken for the rule. */
const source = (file: string) =>
  readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
const uses = (text: string, name: string) =>
  text.match(new RegExp(`\\b${name}\\b`, 'g'))?.length ?? 0;

describe('a held profile whose page may still be showing', () => {
  it.each(['src/pages/me/index.astro', 'src/pages/me/profile/index.astro'])(
    '%s says the page stays on the website until the next update',
    (page) => {
      const text = source(page);
      expect(text, page).toContain("'Not public yet'");
      // Imported and used: the sentence, and the question of whether the page may still be there.
      expect(uses(text, 'STAYS'), `${page} shows STAYS`).toBeGreaterThanOrEqual(2);
      expect(uses(text, 'mayStillShow'), `${page} asks mayStillShow`).toBeGreaterThanOrEqual(2);
    },
  );
});
