/**
 * WHAT THE ACCOUNT AREA MAY SAY ABOUT THE WEBSITE.
 *
 * The public pages are built ahead of time, so a change a member saves is in
 * the database at once and on the website after its next rebuild. The account
 * area used to say otherwise: "Saved edits appear there straight away",
 * "Published. It is on the projects archive now" with a link to a page that
 * did not exist yet, and, for someone archiving a project they posted by
 * mistake, "It is no longer on the website" while it still was.
 *
 * The rule: a record is "on the website" only when this deployment's snapshot
 * holds it in its current public state. These pin the snapshot readers that
 * answer that, the sentences, and what the two editors show for each answer.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_DIRECTORY, type PublicDirectory } from '../src/data/dataset';
import { AccountContextProvider, type AccountApi } from '../src/components/react/account-context';
import ProfileEditor from '../src/components/react/ProfileEditor';
import ProjectEditor from '../src/components/react/ProjectEditor';
import {
  afterChange,
  hasPage,
  HELD,
  HIDDEN_NOT_TOLD,
  HIDDEN_STAYS,
  isLive,
  mayStillShow,
  notPublicStays,
  pending,
  RELOAD,
  saidArchived,
  saidEdited,
  saidListing,
  saidPublished,
  STAYS,
  staysLine,
  UPDATING,
  type OnWebsite,
} from '../src/lib/website-update';
import { changedFields } from '../src/server/members/projects';
import { builderOnWebsite, projectOnWebsite } from '../src/server/public/pages';

const STATES: OnWebsite[] = ['current', 'older', 'absent', 'unknown'];

describe('what this deployment holds of a record', () => {
  const built = '2026-12-01T06:30:00.000Z';
  // As the snapshot keeps it: JSON, so every timestamp is a string.
  const dir = JSON.parse(
    JSON.stringify({
      ...EMPTY_DIRECTORY,
      projects: {
        strata: { project: { slug: 'strata', updatedAt: new Date(built) } },
        imported: { project: { slug: 'imported', updatedAt: null } },
      },
      builders: {
        asha: {
          builder: { slug: 'asha', updatedAt: new Date(built), profileVisibility: 'public' },
        },
        quiet: {
          builder: { slug: 'quiet', updatedAt: new Date(built), profileVisibility: 'unlisted' },
        },
        // No profile row: the snapshot drops an undefined `profileVisibility`.
        claimed: { builder: { slug: 'claimed', updatedAt: null } },
      },
    }),
  ) as PublicDirectory;

  it('a project is current only when its page was built from this version of the row', () => {
    const row = (slug: string, updatedAt: Date | null) =>
      projectOnWebsite({ slug, updatedAt }, dir);
    expect(row('strata', new Date(built))).toBe('current');
    // One edit later, to the millisecond.
    expect(row('strata', new Date(Date.parse(built) + 1))).toBe('older');
    expect(row('not-built-yet', new Date(built))).toBe('absent');
    // An imported row nobody has edited has no timestamp on either side.
    expect(row('imported', null)).toBe('current');
    expect(row('imported', new Date(built))).toBe('older');
    expect(row('strata', null)).toBe('older');
  });

  it('a profile is current only when its page and its place in the list both are', () => {
    const row = (slug: string, visibility: string, updatedAt: Date | null = new Date(built)) =>
      builderOnWebsite({ slug, updatedAt, visibility }, dir);
    expect(row('asha', 'public')).toBe('current');
    // Unlisted since the build: the page is there, and still in the builders list.
    expect(row('asha', 'unlisted')).toBe('older');
    expect(row('quiet', 'unlisted')).toBe('current');
    expect(row('quiet', 'public')).toBe('older');
    expect(row('asha', 'public', new Date(Date.parse(built) + 1))).toBe('older');
    expect(row('claimed', 'public', null)).toBe('current');
    expect(row('nobody', 'public')).toBe('absent');
  });

  it('answers "unknown" when the snapshot cannot be read, and the page still renders', () => {
    const broken = new Proxy({} as PublicDirectory, {
      get() {
        throw new Error('no dataset snapshot');
      },
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(projectOnWebsite({ slug: 'strata', updatedAt: new Date(built) }, broken)).toBe(
        'unknown',
      );
      expect(
        builderOnWebsite(
          { slug: 'asha', updatedAt: new Date(built), visibility: 'public' },
          broken,
        ),
      ).toBe('unknown');
      expect(errors).toHaveBeenCalledTimes(2);
    } finally {
      errors.mockRestore();
    }
  });

  it('every question a page asks has the cautious answer for "unknown"', () => {
    expect(STATES.filter(isLive)).toEqual(['current']);
    expect(STATES.filter(hasPage)).toEqual(['current', 'older']);
    // A record that was taken down may still be showing unless the snapshot says it is gone.
    expect(STATES.filter(mayStillShow)).toEqual(['current', 'older', 'unknown']);
    expect(STATES.map(afterChange)).toEqual(['older', 'older', 'absent', 'unknown']);
    // Where "Updating" is explained it also says the page shows what was true when it loaded.
    expect(STATES.map(pending)).toEqual([
      '',
      "The public page will show these changes after the website's next update. Reload this page to check.",
      'It will be on the website after its next update. Reload this page to check.',
      '',
    ]);
    expect(RELOAD).toBe('Reload this page to check.');
  });
});

describe('the sentences', () => {
  const cannotWait = saidArchived('later').slice(saidArchived('later').indexOf('If it cannot'));
  const listed = (update: Parameters<typeof saidListing>[0]) => saidListing(update, true);
  const unlisted = (update: Parameters<typeof saidListing>[0]) => saidListing(update, false);

  it('are the proposed ones when a rebuild is on its way', () => {
    expect(saidPublished('soon')).toBe(
      'Published. It will be on the website after its next update, usually within a few minutes.',
    );
    expect(saidEdited('soon')).toBe(
      "Saved. The public page will show these changes after the website's next update.",
    );
    expect(saidArchived('soon')).toBe(
      `Archived. It stays on the website until the next update, usually within a few minutes. ${cannotWait}`,
    );
    expect(UPDATING).toBe('Updating');
  });

  // A member who unlists to get out of view has to read that the profile is still in the list,
  // and what to do if that cannot wait.
  it('say which way the builders list will change, and that an unlisted profile is still in it', () => {
    expect(unlisted('soon')).toBe(
      `Saved. Your profile stays in the builders list until the website's next update. ${cannotWait}`,
    );
    expect(listed('soon')).toBe(
      "Saved. Your profile will be in the builders list after the website's next update.",
    );
    expect(unlisted('later')).toBe(unlisted('soon'));
    expect(listed('later')).toBe(listed('soon'));
  });

  it('say so when the limiter held the rebuild back', () => {
    const capped = 'The website has had many updates today, so this will show by tomorrow morning.';
    expect(saidPublished('capped')).toBe(`Published. ${capped}`);
    expect(saidEdited('capped')).toBe(`Saved. ${capped}`);
    expect(listed('capped')).toBe(`${listed('soon')} ${capped}`);
    // An unlisted profile leaves the list, not the website: it keeps this form of the line,
    // and what to do if tomorrow is too late comes last.
    expect(unlisted('capped')).toBe(
      `Saved. Your profile stays in the builders list until the website's next update. ${capped} ${cannotWait}`,
    );
  });

  // "This will show" reads as if something were being added. Someone who archived a page to
  // take it down needs to read when it will be gone, and what to do if that is too late.
  it('a removal held back says when it will be gone, in its own words', () => {
    expect(saidArchived('capped')).toBe(
      `Archived. ${STAYS} The website has had many updates today, so it will be off the website by tomorrow morning. ${cannotWait}`,
    );
  });

  it('every removal notice ends with what to do if it cannot wait', () => {
    expect(cannotWait).toBe(
      'If it cannot wait, use Report on the page and a moderator can take it down sooner.',
    );
    for (const update of ['soon', 'capped', 'later'] as const) {
      // An archive, and an unlisting: the two a member does to get something out of view.
      for (const removal of [saidArchived, unlisted]) {
        expect(removal(update).endsWith(` ${cannotWait}`), update).toBe(true);
        expect(removal(update).split(cannotWait)).toHaveLength(2);
      }
      // Nothing else is a removal: a publish, an edit and a listing do not send anyone to
      // Report. An edit may remove text, and the code cannot tell that from an addition.
      for (const said of [saidPublished, saidEdited, listed]) {
        expect(said(update)).not.toContain('Report');
      }
    }
  });

  // The notice is gone after a reload. Where the account area still says a record stays on the
  // website, its owner reads the same way out and how to check. A record moderators hold does
  // not: the takedown is theirs, and its rebuild is already asked for.
  it('the line that stays after a reload ends with the way out, unless moderators hold the record', () => {
    expect(staysLine(false)).toBe(`${STAYS} ${cannotWait} ${RELOAD}`);
    expect(staysLine(false)).toBe(
      'It stays on the website until the next update. If it cannot wait, use Report on the page and a moderator can take it down sooner. Reload this page to check.',
    );
    expect(staysLine(true)).toBe(STAYS);
  });

  it('promise no time when no rebuild was started for another reason', () => {
    expect(saidPublished('later')).toBe(
      'Published. It will be on the website after its next update.',
    );
    expect(saidArchived('later')).toBe(
      `Archived. It stays on the website until the next update. ${cannotWait}`,
    );
    for (const said of [saidPublished, saidEdited, saidArchived, listed, unlisted]) {
      expect(said('later')).not.toMatch(/minutes|tomorrow/);
    }
  });

  it('never say a change is live, there now, or off the website', () => {
    const all = (['soon', 'capped', 'later'] as const).flatMap((update) =>
      [saidPublished, saidEdited, saidArchived, listed, unlisted].map((said) => said(update)),
    );
    // One sentence says "off the website", and it is about tomorrow: pinned word for word in
    // the test above, and left out here by its exact text, not by a looser pattern.
    const tomorrow = saidArchived('capped');
    expect(all.filter((sentence) => sentence === tomorrow)).toHaveLength(1);
    const others = [STAYS, staysLine(false), notPublicStays('archived'), ...STATES.map(pending)];
    for (const sentence of [...all, ...others]) {
      if (sentence === tomorrow) continue;
      expect(sentence).not.toMatch(/\blive\b|\bnow\b|straight away|off the website|no longer/i);
    }
  });

  it('the moderator is told a hidden page is still up, and when nothing is on its way to take it down', () => {
    expect(HIDDEN_STAYS).toBe('Hidden. It stays on the website until the next update.');
    expect(HIDDEN_NOT_TOLD).toBe(
      'Hidden, but the website could not be told to update. Tell the owner.',
    );
    expect(HELD).toBe('Held by moderators');
  });

  // Nobody hid it: its owner archived it or returned it to a draft, and the page is still up.
  // The moderator reads that, and what takes it down sooner. This sentence was approved on 28 Nov.
  it('the moderator is told a page its owner took down is still up, and to use Hide', () => {
    expect(notPublicStays('archived')).toBe(
      'Not public any more (archived), but its page stays on the website until the next update. Use Hide to take it down sooner.',
    );
    expect(notPublicStays('draft')).toBe(
      'Not public any more (draft), but its page stays on the website until the next update. Use Hide to take it down sooner.',
    );
    for (const said of [notPublicStays('archived'), notPublicStays('draft'), HIDDEN_STAYS]) {
      expect(said).not.toMatch(/not visible/i);
    }
  });
});

describe('the editors, for each answer', () => {
  const account = {
    state: { status: 'signed-in' },
    signIn() {},
    signOut: async () => {},
    retry() {},
    fetch: async () => new Response('{}'),
    authHeaders: async () => ({}),
  } as AccountApi;
  const render = (element: ReturnType<typeof createElement>) =>
    renderToStaticMarkup(createElement(AccountContextProvider, { value: account }, element));
  // As read: tags out, React's entities back, and no space left before a full stop.
  const text = (html: string) =>
    html
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x27;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .replace(/ \./g, '.');
  const statusPanel = (html: string) => text(html.slice(0, html.indexOf('<h2>Basics</h2>')));

  const project = (onWebsite: OnWebsite, overrides: Record<string, unknown> = {}) =>
    render(
      createElement(ProjectEditor, {
        initialData: {
          id: 'p1',
          slug: 'strata',
          title: 'Strata',
          publicationStatus: 'published',
          moderationState: 'clean',
          role: 'owner',
          contentAuthority: 'member',
          onWebsite,
          ...overrides,
        },
      }),
    );

  it('a published project says "Live at" and links to its page only when the website shows it as it is', () => {
    const live = project('current');
    expect(statusPanel(live)).toContain(
      "Live at /projects/strata/. Saved edits appear there after the website's next update.",
    );
    expect(live).toContain('href="/projects/strata/"');
    expect(text(live)).toContain('View public page');

    const older = project('older');
    expect(statusPanel(older)).toContain(
      "Updating. The public page will show these changes after the website's next update.",
    );
    expect(statusPanel(older)).not.toContain('Live at');
    // The page is there, an edit behind: the link works.
    expect(text(older)).toContain('View public page');

    for (const state of ['absent', 'unknown'] as const) {
      const html = project(state);
      expect(statusPanel(html)).toContain('Updating.');
      expect(statusPanel(html)).not.toContain('Live at');
      // No page yet, or none known: nothing is offered as if it worked.
      expect(html).not.toContain('href="/projects/strata/"');
      expect(text(html)).not.toContain('View public page');
    }
    expect(statusPanel(project('absent'))).toContain(
      'Updating. It will be on the website after its next update.',
    );
  });

  it('an archived project says it is off the website only when its page is gone', () => {
    const archived = (state: OnWebsite) =>
      statusPanel(project(state, { publicationStatus: 'archived' }));
    for (const state of ['current', 'older', 'unknown'] as const) {
      // After a reload the notice is gone: the hint carries the way out and how to check.
      expect(archived(state)).toContain(
        'Archived. It stays on the website until the next update. If it cannot wait, use Report on the page and a moderator can take it down sooner. Reload this page to check. Restore to bring it back as a draft.',
      );
      expect(archived(state)).not.toContain('not on the website');
    }
    expect(archived('absent')).toContain('Archived projects are not on the website.');
    expect(archived('absent')).not.toContain('Report');
    // And never a link to it from the editor.
    expect(project('current', { publicationStatus: 'archived' })).not.toContain(
      'href="/projects/strata/"',
    );
  });

  // The largest words in the Status panel. They said "Archived — not public" over "It stays on
  // the website until the next update", while the page answered 200.
  it('the badge says "not public" only when the website has no page for the project', () => {
    const badge = (state: OnWebsite, publicationStatus: string) =>
      /<span class="status-badge[^"]*">([^<]*)<\/span>/.exec(
        project(state, { publicationStatus }),
      )?.[1];
    // Archived: the page may still be showing unless the snapshot says it is gone.
    for (const state of ['current', 'older', 'unknown'] as const) {
      expect(badge(state, 'archived'), state).toBe('Archived');
    }
    expect(badge('absent', 'archived')).toBe('Archived — not public');
    // A draft: only when a page from before is known to be there.
    for (const state of ['current', 'older'] as const) {
      expect(badge(state, 'draft'), state).toBe('Draft');
    }
    for (const state of ['absent', 'unknown'] as const) {
      expect(badge(state, 'draft'), state).toBe('Draft — not public');
    }
    // Published and held are as they were, whatever the website has.
    for (const state of STATES) {
      expect(badge(state, 'published'), state).toBe('Published');
      expect(
        /<span class="status-badge[^"]*">([^<]*)<\/span>/.exec(
          project(state, { moderationState: 'restricted' }),
        )?.[1],
        state,
      ).toBe('Held by moderators');
    }
  });

  it('a project moderators hid is "being taken off" until its page is gone, and is never "Live"', () => {
    const held = (state: OnWebsite) => text(project(state, { moderationState: 'restricted' }));
    expect(held('current')).toContain(
      'Moderators are taking this project off the website. It stays on the website until the next update. You can still edit it',
    );
    expect(held('absent')).toContain('Moderators have taken this project off the website. You can');
    for (const state of STATES) {
      expect(held(state)).not.toContain('Live at');
      expect(held(state)).not.toContain('View public page');
    }
    // Archived or a draft again, and held: "stays" stands alone. The takedown is the
    // moderators', so nothing sends the owner to Report or says to reload.
    for (const publicationStatus of ['published', 'archived', 'draft']) {
      for (const state of STATES) {
        const html = text(project(state, { moderationState: 'restricted', publicationStatus }));
        expect(html, `${publicationStatus} ${state}`).not.toMatch(/Report|cannot wait|Reload/);
      }
    }
    expect(
      statusPanel(
        project('older', { moderationState: 'restricted', publicationStatus: 'archived' }),
      ),
    ).toContain(
      'Archived. It stays on the website until the next update. Restore to bring it back as a draft.',
    );
    expect(
      statusPanel(project('older', { moderationState: 'restricted', publicationStatus: 'draft' })),
    ).toContain('It stays on the website until the next update. Moderators are taking');
  });

  it('a draft says nothing about the website, unless a page from before is still there', () => {
    const draft = (state: OnWebsite) => statusPanel(project(state, { publicationStatus: 'draft' }));
    expect(draft('absent')).toContain('Drafts are visible only to you and your collaborators.');
    // A new draft in a deployment whose snapshot cannot be read is not told it is public.
    expect(draft('unknown')).toContain('Drafts are visible only to you and your collaborators.');
    // As the archived hint: the way out and how to check, for the owner who comes back to look.
    expect(draft('older')).toContain(
      'It stays on the website until the next update. If it cannot wait, use Report on the page and a moderator can take it down sooner. Reload this page to check.',
    );
    expect(draft('older')).not.toContain('visible only to you');
    // No page from before: nothing to report, nothing to reload for.
    expect(draft('absent')).not.toMatch(/Report|Reload/);
  });

  const profile = (onWebsite: OnWebsite, overrides: Record<string, unknown> = {}) =>
    render(
      createElement(ProfileEditor, {
        uploadPrefix: 'avatars/m1/',
        profile: {
          username: 'asha',
          displayName: 'Asha',
          citySlug: 'bhopal',
          primaryRole: 'Developer',
          headline: null,
          bio: null,
          claudeSince: null,
          website: null,
          visibility: 'public',
          publishedAt: '2026-11-01T00:00:00.000Z',
          builderSlug: 'asha',
          onWebsite,
          ...overrides,
        },
      }),
    );
  const profilePanel = (html: string) => text(html.slice(0, html.indexOf('<h2>About you</h2>')));

  it('a published profile is "Live" only when the website shows it as it is, and "Updating" otherwise', () => {
    expect(profilePanel(profile('current'))).toContain('Live · listed');
    expect(profilePanel(profile('current', { visibility: 'unlisted' }))).toContain(
      'Live · unlisted',
    );
    for (const state of ['older', 'absent', 'unknown'] as const) {
      expect(profilePanel(profile(state))).toContain('Updating');
      expect(profilePanel(profile(state))).not.toContain('Live');
    }
    expect(profilePanel(profile('older'))).toContain(
      "Your page is /builders/asha/. The public page will show these changes after the website's next update.",
    );
    expect(profilePanel(profile('absent'))).toContain(
      'Your page is /builders/asha/. It will be on the website after its next update.',
    );
  });

  it('links to the public profile only when the page exists', () => {
    for (const state of STATES) {
      const html = profile(state);
      expect(html.includes('href="/builders/asha/"'), state).toBe(hasPage(state));
      expect(text(html).includes('View public profile'), state).toBe(hasPage(state));
    }
    // Not published: nothing public to say or link to, whatever the snapshot holds.
    const draft = profile('absent', { publishedAt: null, builderSlug: null });
    expect(profilePanel(draft)).toContain('Not public yet');
    expect(draft).not.toContain('href="/builders/');
  });
});

describe('a profile moderators hold', () => {
  const account = {
    state: { status: 'signed-in' },
    signIn() {},
    signOut: async () => {},
    retry() {},
    fetch: async () => new Response('{}'),
    authHeaders: async () => ({}),
  } as AccountApi;
  const held = (onWebsite: OnWebsite) => {
    const html = renderToStaticMarkup(
      createElement(
        AccountContextProvider,
        { value: account },
        createElement(ProfileEditor, {
          uploadPrefix: 'avatars/m1/',
          profile: {
            username: 'asha',
            displayName: 'Asha',
            citySlug: 'bhopal',
            primaryRole: 'Developer',
            headline: null,
            bio: null,
            claudeSince: null,
            website: null,
            visibility: 'public',
            publishedAt: '2026-11-01T00:00:00.000Z',
            builderSlug: 'asha',
            onWebsite,
            held: true,
          },
        }),
      ),
    );
    return {
      html,
      panel: html.slice(0, html.indexOf('<h2>About you</h2>')).replace(/<[^>]+>/g, ' '),
    };
  };

  // It has no page in the snapshot once the takedown's rebuild has landed, which reads as
  // "absent". No rebuild will bring it back, so it must not be told one will.
  it('is never told it will be on the website, and is offered no link', () => {
    for (const state of STATES) {
      const { html, panel } = held(state);
      // As the project editor says of a project. It read "Not public yet", the label of a
      // profile that was never published.
      expect(panel, state).toContain(HELD);
      expect(panel, state).not.toContain('Not public yet');
      expect(html, state).toContain('status-badge status-badge--held');
      expect(panel, state).not.toMatch(
        /Updating|Live|will be on the website|will show these changes/,
      );
      expect(html, state).not.toContain('href="/builders/asha/"');
    }
  });

  it('is told its page stays until the next update, while it may still be showing', () => {
    for (const state of STATES) {
      expect(held(state).panel.includes(STAYS), state).toBe(mayStillShow(state));
    }
  });

  it('the account pages ask whether the builder is public before saying anything about it', () => {
    const profile = readFileSync('src/server/members/profile.ts', 'utf8');
    expect(profile).toContain('isPublic: isPublicBuilder(row)');
    for (const page of ['src/pages/me/index.astro', 'src/pages/me/profile/index.astro']) {
      const source = readFileSync(page, 'utf8');
      expect(source, page).toMatch(/held = .*isPublic/);
      // The hold is asked first: nothing after it ("Live", "Updating") is said of a held profile.
      expect(source.replace(/\s+/g, ' '), page).toMatch(/held \? HELD : .{0,60}\? isLive\(site\)/);
      expect(source, page).toMatch(/!held && hasPage\(site\)/);
    }
    expect(readFileSync('src/pages/me/profile/edit.astro', 'utf8')).toContain(
      'held: Boolean(builder && guard.profile.publishedAt && !builder.isPublic),',
    );
  });

  it('neither notice of the profile editor promises a held profile anything', () => {
    const editor = readFileSync('src/components/react/ProfileEditor.tsx', 'utf8').replace(
      /\s+/g,
      ' ',
    );
    // A save, and a publish: both answer "Saved." and no more.
    expect(editor).toContain(
      "done.update ? saidListing(done.update, form.visibility !== 'unlisted') : held ? 'Saved.' : published ? 'Saved. Your public profile still shows",
    );
    expect(editor).toContain(
      "text: held ? 'Saved.' : saved.update ? saidListing(saved.update, listed) : update ? published ? saidEdited(update) : saidPublished(update) : 'Saved.'",
    );
  });

  // "Update public profile" saves, then publishes. A press that switched listed or unlisted
  // gets its answer from the save, and that is the sentence a member who unlists has to read:
  // the publish that follows may have nothing left to change.
  it('a publish press that switched the list says the listing sentence, not only "Saved."', () => {
    const editor = readFileSync('src/components/react/ProfileEditor.tsx', 'utf8').replace(
      /\s+/g,
      ' ',
    );
    const press = editor.slice(
      editor.indexOf('const onPublish'),
      editor.indexOf('const onPortrait'),
    );
    expect(press).toContain('const saved = await savePassport(); if (!saved) return;');
    expect(press).toContain("const listed = form.visibility !== 'unlisted';");
    expect(press.indexOf('saved.update ? saidListing(saved.update, listed)')).toBeGreaterThan(-1);
    // And a publish that changed nothing leaves the page as it is, not "Updating".
    expect(press).toContain('if (update) setSite(afterChange);');
  });

  // The project list's "On the projects archive now." stands over the Published group only when
  // it is true of every project in it. One that moderators hold is in that group and not on the
  // archive, whether its page has gone yet or not.
  it('a held project keeps "On the projects archive now." off the list it is in', () => {
    const list = readFileSync('src/pages/me/projects/index.astro', 'utf8').replace(/\s+/g, ' ');
    expect(list).toContain(
      "const unsure = items.some((p) => p.differs || (g.status === 'published' && !p.isPublic));",
    );
    expect(list).toContain('note: unsure ? g.unsure : g.note');
  });
});

describe('the account area no longer says what it cannot know', () => {
  const sources = (dir: string) =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(ts|tsx|astro)$/.test(file))
      .map((file) => join(dir, file).replace(/\\/g, '/'));
  const account = [
    ...sources('src/pages/me'),
    ...sources('src/pages/api/member'),
    ...sources('src/pages/api/projects'),
    'src/components/react/ProjectEditor.tsx',
    'src/components/react/ProfileEditor.tsx',
    // Claiming a profile: the sentence is printed on the public builder page.
    'src/components/ClaimProfile.astro',
    'src/scripts/claim.ts',
  ];
  // The code, without its comments: several of them name the old lines to explain the new ones.
  const read = (file: string) =>
    readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');

  it('the sentences that said a change was live at once are gone', () => {
    const retired = [
      'straight away',
      'shows these changes now',
      'It is on the projects archive now',
      'It is no longer on the website',
      'is live for anyone',
      'is live and listed',
      'is live on the builders directory',
      'detailLive',
      'listingLive',
      "visibility: 'live'",
      '>View it<',
    ];
    expect(account.length).toBeGreaterThan(15);
    for (const file of account) {
      for (const phrase of retired) expect(read(file), `${file}: ${phrase}`).not.toContain(phrase);
    }
  });

  // An approved claim is the member's at once, and the page changes at the next rebuild. The
  // sentence already said so before the pages were prebuilt, and still has to.
  it('an approved profile claim says its edits wait for a rebuild', () => {
    expect(readFileSync('src/pages/api/member/claim.ts', 'utf8')).toContain(
      "'Verified — this profile is now yours. Your edits appear when the site next rebuilds.'",
    );
    expect(readFileSync('src/pages/me/projects/claim.astro', 'utf8')).toContain(
      "'Claim sent. A moderator will review it; nothing changes on the project until then.'",
    );
  });

  it('"Live" is said only behind the check that the website shows the record as it is', () => {
    for (const file of account) {
      const source = read(file);
      for (const match of source.matchAll(/'Live · (?:un)?listed'|Live at </g)) {
        // The nearest condition above it is the snapshot's answer.
        const before = source.slice(Math.max(0, match.index - 400), match.index);
        expect(before, `${file}: ${match[0]}`).toMatch(/isLive\(site\)/);
      }
    }
    // The four places that say it.
    const says = account.filter((file) => /Live · listed|Live at </.test(read(file)));
    expect(says.sort()).toEqual([
      'src/components/react/ProfileEditor.tsx',
      'src/components/react/ProjectEditor.tsx',
      'src/pages/me/index.astro',
      'src/pages/me/profile/index.astro',
    ]);
  });

  // The three pages below are Astro pages behind the sign-in guard, which this suite does not
  // render: what they say is pinned as written, and was read in a browser.
  const page = (file: string) => read(file).replace(/\s+/g, ' ');

  it('the project list follows "stays" with the way out, unless moderators hold the project', () => {
    const list = page('src/pages/me/projects/index.astro');
    expect(list).toContain("lingers ? staysLine(held(p.moderationState)) : ''");
    // Said through the one function: the bare sentence is not imported here any more.
    expect(list).not.toMatch(/\bSTAYS\b/);
  });

  it('the dashboard says "Updating" of a project wherever the project list does', () => {
    const dash = page('src/pages/me/index.astro');
    expect(dash).toContain(
      'isPublicProject(p) && !isLive(projectOnWebsite(p)) ? UPDATING : (STATUS[p.publicationStatus] ?? p.publicationStatus);',
    );
    // The row prints that, never the status alone.
    expect(dash).toContain('{projectStatus(p)}');
    expect(dash).not.toContain('{STATUS[');
  });

  it('/me/profile/ keeps listed or unlisted beside "Updating", and explains it as the dashboard does', () => {
    const profile = page('src/pages/me/profile/index.astro');
    expect(profile).toContain(
      ": guard.profile.visibility === 'unlisted' ? `${UPDATING} · unlisted` : `${UPDATING} · listed`",
    );
    // No bare "Updating" in the Visibility row.
    expect(profile).not.toMatch(/: UPDATING\b/);
    // The sentence and "Reload this page to check.", for a published profile nobody holds.
    expect(profile).toContain(
      "const updatingNote = !held && isPublished && builderSlug ? pending(site) : '';",
    );
    expect(profile).toContain('{updatingNote && ( <> <br /> {updatingNote} </> )}');
    // The dashboard's form of the same: the sentence under an "Updating" badge.
    expect(page('src/pages/me/index.astro')).toContain(
      'pending(site) && <p class="panel-hint">{pending(site)}</p>',
    );
  });

  it('a link to a public page is offered only where the snapshot has the page', () => {
    for (const file of account) {
      const source = read(file);
      for (const match of source.matchAll(/View public (?:page|profile)|\n\s+Public page\n/g)) {
        const before = source.slice(Math.max(0, match.index - 260), match.index);
        expect(before, `${file}: ${match[0].trim()}`).toMatch(/hasPage\((?:p\.)?site\)/);
      }
    }
  });

  it('the member routes tell the editor when a change will show, and never that it has', () => {
    const answers = (file: string) => read(file).match(/websiteUpdate: [^\n]+/g) ?? [];
    expect(answers('src/pages/api/projects/[id]/publish.ts')).toEqual([
      "websiteUpdate: result.rebuild ? websiteUpdate(result.rebuild) : 'later',",
    ]);
    expect(answers('src/pages/api/member/profile.ts')).toEqual([
      'websiteUpdate: websiteUpdate(result.rebuild) } : {}),',
      // Left out when the publish changed nothing: there is nothing to wait for.
      "websiteUpdate: result.rebuild ? websiteUpdate(result.rebuild) : 'later' }),",
    ]);
    expect(read('src/pages/api/member/profile.ts').replace(/\s+/g, ' ')).toContain(
      "...(result.unchanged ? {} : { websiteUpdate: result.rebuild ? websiteUpdate(result.rebuild) : 'later' }),",
    );
    expect(answers('src/pages/api/projects/[id].ts')).toEqual([
      'websiteUpdate: websiteUpdate(rebuild) }, 200);',
    ]);
    for (const action of ['archive', 'restore']) {
      expect(answers(`src/pages/api/projects/[id]/${action}.ts`)).toEqual([
        'websiteUpdate: websiteUpdate(result.rebuild) } : {}),',
      ]);
    }
    // No route that writes reads the snapshot: a save must not fail on it.
    for (const file of account.filter((f) => f.startsWith('src/pages/api/'))) {
      expect(read(file), file).not.toMatch(/OnWebsite\(|directory\(\)/);
    }
  });
});

describe('a save that changes nothing', () => {
  const row = {
    title: 'Strata',
    summary: 'A complete tagline.',
    description: null,
    tags: ['maps', 'water'],
    imageId: null,
  };

  it('is told apart from one that changes a field, a list or a cleared value', () => {
    expect(changedFields(row, { ...row })).toEqual([]);
    expect(changedFields(row, { title: 'Strata', tags: ['maps', 'water'] })).toEqual([]);
    expect(changedFields(row, { title: 'Strata 2', summary: row.summary })).toEqual(['title']);
    // A list: one tag more, and the same tags in another order.
    expect(changedFields(row, { tags: ['maps', 'water', 'ai'] })).toEqual(['tags']);
    expect(changedFields(row, { tags: ['water', 'maps'] })).toEqual(['tags']);
    // Cleared, and filled.
    expect(changedFields(row, { summary: null })).toEqual(['summary']);
    expect(changedFields(row, { description: 'Now it has one.' })).toEqual(['description']);
    // An empty value and a missing one are both "nothing stored".
    expect(changedFields(row, { description: undefined, imageId: null })).toEqual([]);
  });

  it('counts as changed whenever it cannot tell', () => {
    expect(changedFields(undefined, { title: 'Strata' })).toEqual(['title']);
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(changedFields({ tags: loop }, { tags: loop })).toEqual(['tags']);
  });

  it('writes nothing and asks for nothing: the route returns before the transaction', () => {
    const route = readFileSync('src/pages/api/projects/[id].ts', 'utf8').replace(/\s+/g, ' ');
    const stop = route.indexOf('if (changed.length === 0) return json({ ok: true }, 200);');
    expect(stop).toBeGreaterThan(-1);
    expect(stop).toBeLessThan(route.indexOf('update.updatedAt = new Date();'));
    expect(stop).toBeLessThan(route.indexOf('db.transaction('));
    expect(stop).toBeLessThan(route.indexOf('requestRebuild('));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
