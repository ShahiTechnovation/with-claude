/**
 * THE PHOTOS PANEL OF ONE EVENT (admin/src/pages/events/[id].astro).
 *
 * The page sends the first document and the markup as <template>s; this fills them in. Every
 * write answers with the whole document, so `apply()` is the only way new state arrives, and
 * `render()` updates the cards in place: a rebuilt card would lose the focus and the half-typed
 * alt text of whoever is working in it.
 *
 * Alt text saves when its box is left, order as soon as a photo is moved. Neither reaches the
 * website until Publish.
 */
import type { EventPhotos, Photo, RemovedPhoto } from '../../../../src/server/photos/types';
import { ApiProblem, photosApi } from './api';
import {
  ALT_MAX,
  STATE_LABEL,
  alreadyCarried,
  dayInIndia,
  photos as countOf,
  publishOffer,
  published,
  removeWarning,
  removed as removedMessage,
  restored,
} from './wording';
import { mountUploads } from './uploads';

/** A photo reads as on the site three minutes after the rebuild was asked for (`state`). */
const SETTLES_MS = 3 * 60_000 + 10_000;

const tidy = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ').trim();
const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

export function mountPhotos(root: HTMLElement): void {
  const el = <T extends HTMLElement>(name: string, within: ParentNode = root) =>
    within.querySelector<T>(`[data-el="${name}"]`)!;
  const clone = (name: string) =>
    (el<HTMLTemplateElement>(name).content.firstElementChild as HTMLElement).cloneNode(
      true,
    ) as HTMLElement;

  let doc = JSON.parse(root.dataset.initial!) as EventPhotos;
  const api = photosApi(doc.event.id);

  /** An order the server has not confirmed yet. */
  let order: string[] | null = null;
  let orderQueued = false;
  /** Alt text the server has not confirmed yet, by photo. */
  const typed = new Map<string, string>();
  const altNotes = new Map<string, { text: string; failed: boolean; retrying?: boolean }>();
  const cards = new Map<string, HTMLElement>();
  const removedCards = new Map<string, HTMLElement>();
  let publishing = false;

  const consent = el<HTMLInputElement>('consent');
  const publishButton = el<HTMLButtonElement>('publish');
  const dialog = el<HTMLDialogElement>('remove-dialog');

  // ── What the editor is told ──────────────────────────────────────────

  function say(text: string, tone: 'ok' | 'info' | 'error' = 'ok'): void {
    const status = el('status');
    const alert = el('alert');
    status.textContent = tone === 'error' ? '' : text;
    status.className = `notice notice-${tone === 'error' ? 'info' : tone}`;
    alert.textContent = tone === 'error' ? text : '';
    status.hidden = !status.textContent;
    alert.hidden = !alert.textContent;
  }

  async function failed(error: unknown, what: string): Promise<void> {
    const problem =
      error instanceof ApiProblem ? error : new ApiProblem('Something went wrong.', 'unknown');
    if (problem.code !== 'photos_changed') return say(`${what} ${problem.message}`, 'error');
    await reload();
    say(
      `${what} These photos were changed somewhere else, so the list has been refreshed. Check it and try again.`,
      'error',
    );
  }

  // ── State ────────────────────────────────────────────────────────────

  const shown = (): Photo[] => {
    if (!order) return doc.photos;
    const byId = new Map(doc.photos.map((photo) => [photo.id, photo]));
    return order.map((id) => byId.get(id)!);
  };
  const altOf = (photo: Photo) => typed.get(photo.id) ?? photo.alt;
  const stagedIds = () => doc.photos.filter((p) => p.state === 'staged').map((p) => p.id);

  function apply(next: EventPhotos): void {
    const before = stagedIds();
    doc = next;
    const ids = doc.photos.map((photo) => photo.id);
    if (order && !sameIds(order, ids)) order = null;
    for (const id of typed.keys()) if (!ids.includes(id)) typed.delete(id);
    // The tick covers the photos that were on the screen when it was made.
    if (!sameIds(before, stagedIds())) consent.checked = false;
    render();
  }

  async function reload(): Promise<void> {
    try {
      apply(await api.load());
    } catch {
      // What is on the screen stays; the next action reports the problem.
    }
  }

  let settle: ReturnType<typeof setTimeout> | undefined;
  /** Once the update should have finished, ask again so the labels stop saying "waiting". */
  function reloadWhenSettled(): void {
    clearTimeout(settle);
    if (doc.event.page) settle = setTimeout(reload, SETTLES_MS);
  }

  // ── Rendering ────────────────────────────────────────────────────────

  function picture(card: HTMLElement, photo: Photo | RemovedPhoto): void {
    const img = el<HTMLImageElement>('img', card);
    // A stored photo's link is signed afresh in every answer. The one already loaded is kept.
    if (img.src || !photo.previewUrl) return;
    img.addEventListener(
      'error',
      () => {
        const expired = doc.previewsExpireAt && Date.parse(doc.previewsExpireAt) < Date.now();
        img.removeAttribute('src');
        if (expired) void reload();
        else img.hidden = true;
      },
      { once: true },
    );
    img.src = photo.previewUrl;
  }

  function makeCard(id: string): HTMLElement {
    const card = clone('photo-card');
    const alt = el<HTMLTextAreaElement>('alt', card);
    alt.id = `alt-${id}`;
    el<HTMLLabelElement>('alt-label', card).htmlFor = alt.id;
    alt.setAttribute('aria-describedby', `alt-note-${id}`);
    el('alt-note', card).id = `alt-note-${id}`;
    alt.addEventListener('input', () => {
      // Back to the saved text. While a save is running, that is still a change to send after it.
      const back = alt.value === doc.photos.find((photo) => photo.id === id)?.alt;
      if (back && !saving.has(id)) typed.delete(id);
      else typed.set(id, alt.value);
      newChange();
      altNotes.delete(id);
      renderCard(id);
      renderBar();
    });
    // The browser scrolls only the caret into view, which can leave the box partly under the bar.
    alt.addEventListener('focus', () => alt.scrollIntoView({ block: 'nearest' }));
    // Not `change`: the browser skips it when the text is back to what it was when the box was entered.
    alt.addEventListener('blur', () => void saveAlt(id));
    // Alt text is one line, so Enter saves it.
    alt.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      void saveAlt(id);
    });
    el('alt-retry', card).addEventListener('click', () => void saveAlt(id));
    el('up', card).addEventListener('click', () => move(id, at(id) - 1, 'up'));
    el('down', card).addEventListener('click', () => move(id, at(id) + 1, 'down'));
    const position = el<HTMLSelectElement>('position', card);
    position.addEventListener('change', () => move(id, Number(position.value), 'position'));
    el('remove', card).addEventListener('click', () => askRemove(id));
    return card;
  }

  const at = (id: string) => shown().findIndex((photo) => photo.id === id);

  function renderCard(id: string): void {
    const list = shown();
    const i = at(id);
    const photo = list[i];
    const card = cards.get(id);
    if (!photo || !card) return;
    const name = `photo ${i + 1}`;

    picture(card, photo);
    el('number', card).textContent = `${i + 1} of ${list.length}`;
    el('lead', card).hidden = i !== 0;
    const state = el('state', card);
    state.textContent = STATE_LABEL[photo.state];
    state.dataset.photo = photo.state;

    const alt = el<HTMLTextAreaElement>('alt', card);
    if (alt.value !== altOf(photo)) alt.value = altOf(photo);
    el('alt-for', card).textContent = ` for ${name}`;
    const note = altNotes.get(id);
    const noteEl = el('alt-note', card);
    noteEl.textContent = note?.text ?? `${alt.value.length} of ${ALT_MAX} characters`;
    noteEl.classList.toggle('is-error', note?.failed ?? false);
    alt.setAttribute('aria-invalid', String(note?.failed ?? false));
    el('alt-retry', card).hidden = !((note?.failed || note?.retrying) && tidy(alt.value));

    // aria-disabled, not disabled: a photo that reaches an end keeps the focus on its button.
    el('up', card).setAttribute('aria-disabled', String(i === 0));
    el('down', card).setAttribute('aria-disabled', String(i === list.length - 1));
    const position = el<HTMLSelectElement>('position', card);
    if (position.options.length !== list.length) {
      position.replaceChildren(...list.map((_, n) => new Option(String(n + 1), String(n))));
    }
    position.value = String(i);
    for (const what of ['up', 'down', 'position', 'remove']) {
      el(`${what}-for`, card).textContent = ` ${name}`;
    }
  }

  /** Put `items` in the list in order, touching only what is out of place. */
  function arrange(
    list: HTMLElement,
    known: Map<string, HTMLElement>,
    ids: string[],
    make: (id: string) => HTMLElement,
  ): void {
    for (const [id, card] of known) {
      if (ids.includes(id)) continue;
      card.remove();
      known.delete(id);
    }
    ids.forEach((id, i) => {
      if (!known.has(id)) known.set(id, make(id));
      const card = known.get(id)!;
      if (list.children[i] !== card) list.insertBefore(card, list.children[i] ?? null);
    });
  }

  function renderRemoved(): void {
    el('removed-section').hidden = doc.removed.length === 0;
    el('removed-count').textContent = ` (${doc.removed.length})`;
    arrange(
      el('removed-list'),
      removedCards,
      doc.removed.map((photo) => photo.id),
      (id) => {
        const card = clone('removed-card');
        el('restore', card).addEventListener('click', () => void restore(id));
        el('tell-again', card).addEventListener('click', () => void remove(id, false));
        return card;
      },
    );
    for (const photo of doc.removed) {
      const card = removedCards.get(photo.id)!;
      picture(card, photo);
      el('removed-alt', card).textContent = photo.alt || 'No alt text';
      el('restore-for', card).textContent = ` ${photo.alt || 'photo without alt text'}`;
      const when = photo.removedAt ? ` ${dayInIndia(photo.removedAt)}` : '';
      const who = photo.removedBy ? ` by ${photo.removedBy}` : '';
      el('removed-when', card).textContent = `Removed${when}${who}. ${
        photo.restoreUntil
          ? `You can restore it until ${dayInIndia(photo.restoreUntil)}.`
          : 'A moderator took it down from a report, so it can only be restored there.'
      }`;
      el('still-public', card).hidden = !photo.stillPublic;
      el('restore', card).hidden = !photo.restoreUntil;
      el('tell-again', card).hidden = !photo.stillPublic;
    }
  }

  function renderBar(): void {
    const offer = publishOffer(doc, altOf, consent.checked, typed.size > 0 || order !== null);
    el('summary').textContent = offer.summary;
    el('consent-row').hidden = !offer.needsConsent;
    el('blocked').textContent = offer.needsConsent ? (offer.blocked ?? '') : '';
    publishButton.textContent = publishing ? 'Publishing…' : offer.button;
    publishButton.disabled = publishing || offer.blocked !== null;
  }

  function render(): void {
    const ids = shown().map((photo) => photo.id);
    el('count').textContent = ids.length > 0 ? ` (${ids.length})` : '';
    el('empty').hidden = ids.length > 0;
    el('order-hint').hidden = ids.length === 0;
    arrange(el('photos'), cards, ids, makeCard);
    ids.forEach(renderCard);
    renderRemoved();
    renderBar();
  }

  // ── Actions ──────────────────────────────────────────────────────────

  const saving = new Map<string, { text: string; done: Promise<boolean> }>();
  /**
   * False when the text could not be saved; what was typed stays in the box. Pressing Publish
   * leaves the box, which saves, and then saves whatever is unsaved: the same text is sent once.
   */
  function saveAlt(id: string): Promise<boolean> {
    const text = typed.get(id);
    const current = saving.get(id);
    if (text === undefined) return Promise.resolve(true);
    if (current?.text === text) return current.done;
    const done = sendAlt(id).finally(() => {
      if (saving.get(id)?.done === done) saving.delete(id);
    });
    saving.set(id, { text, done });
    return done;
  }

  async function sendAlt(id: string): Promise<boolean> {
    const text = typed.get(id);
    const photo = doc.photos.find((p) => p.id === id);
    if (text === undefined || !photo) return true;
    if (!tidy(text)) {
      if (!photo.alt) {
        typed.delete(id);
        renderCard(id);
        return true;
      }
      altNotes.set(id, { text: 'Alt text cannot be empty. Nothing was saved.', failed: true });
      renderCard(id);
      return false;
    }
    if (tidy(text) === photo.alt && !saving.has(id)) {
      typed.delete(id);
      altNotes.delete(id);
      renderCard(id);
      renderBar();
      return true;
    }
    // Try again stays while it works, or the focus on it would be lost.
    altNotes.set(id, { text: 'Saving…', failed: false, retrying: altNotes.get(id)?.failed });
    renderCard(id);
    let sent = text;
    try {
      const next = await api.saveAlt(id, () => tidy((sent = typed.get(id) ?? text)));
      if (typed.get(id) === sent) typed.delete(id);
      altNotes.set(id, {
        text: next.unpublishedChanges ? 'Saved. Publish to send it to the website.' : 'Saved.',
        failed: false,
      });
      apply(next);
      return true;
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'photos_changed') {
        await failed(error, 'The alt text was not saved.');
      } else {
        const why = error instanceof ApiProblem ? error.message : 'Something went wrong.';
        altNotes.set(id, { text: `Not saved. ${why}`, failed: true });
        el('announce').textContent = `Alt text for photo ${at(id) + 1} was not saved. ${why}`;
        renderCard(id);
      }
      return false;
    }
  }

  /** What the bar last said is about what came before this change. */
  function newChange(): void {
    if (!publishing) say('');
  }

  function move(id: string, to: number, control: 'up' | 'down' | 'position'): void {
    const ids = shown().map((photo) => photo.id);
    const from = ids.indexOf(id);
    if (to < 0 || to >= ids.length || to === from) return;
    newChange();
    ids.splice(to, 0, ...ids.splice(from, 1));
    order = ids;
    render();
    const card = cards.get(id)!;
    el(control, card).focus({ preventScroll: true });
    card.scrollIntoView({ block: 'nearest' });
    el('announce').textContent = `Moved to position ${to + 1} of ${ids.length}.`;
    if (!orderQueued) orderSaves = Promise.all([orderSaves, saveOrder()]);
  }

  /** Every order save so far, so Publish can wait for them and see whether one failed. */
  let orderSaves: Promise<unknown> = Promise.resolve();
  let orderFailures = 0;
  async function saveOrder(): Promise<void> {
    orderQueued = true;
    let sent: string[] = [];
    try {
      const next = await api.saveOrder(() => {
        orderQueued = false;
        return (sent = order ?? doc.photos.map((photo) => photo.id));
      });
      if (order?.join() === sent.join()) order = null;
      apply(next);
    } catch (error) {
      orderFailures += 1;
      order = null;
      render();
      await failed(error, 'The new order was not saved, so the photos are back as they were.');
    }
  }

  let removing = '';
  function askRemove(id: string): void {
    const photo = doc.photos.find((p) => p.id === id)!;
    removing = id;
    el('remove-title').textContent = `Remove photo ${at(id) + 1}?`;
    el('remove-alt').textContent = altOf(photo);
    el('remove-text').textContent = removeWarning(
      photo.state === 'staged',
      Boolean(doc.event.page),
    );
    dialog.returnValue = '';
    dialog.showModal();
  }
  dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'remove') return;
    const wasStaged = doc.photos.find((p) => p.id === removing)?.state === 'staged';
    void remove(removing, wasStaged);
  });

  async function remove(id: string, wasStaged: boolean): Promise<void> {
    const index = at(id);
    say(
      wasStaged ? 'Removing…' : 'Removing, and telling the website. This can take 20 seconds.',
      'info',
    );
    try {
      const next = await api.remove(id);
      const hasPage = Boolean(next.event.page);
      const told = !hasPage || next.website?.started !== false;
      typed.delete(id);
      apply(next);
      say(removedMessage(next.website, wasStaged, hasPage), told ? 'ok' : 'error');
      if (index >= 0) {
        const after = shown()[Math.min(index, shown().length - 1)];
        (after ? cards.get(after.id)! : el('heading')).focus();
      } else if (told) {
        const restoreButton = el('restore', removedCards.get(id)!);
        (restoreButton.hidden ? el('heading') : restoreButton).focus();
      }
      if (next.website?.update === 'soon') reloadWhenSettled();
    } catch (error) {
      await failed(error, 'The photo was not removed.');
    }
  }

  async function restore(id: string): Promise<void> {
    say('Restoring…', 'info');
    try {
      const next = await api.restore(id);
      apply(next);
      say(restored(next.website, Boolean(next.event.page)));
      cards.get(id)?.focus();
      if (next.website?.update === 'soon') reloadWhenSettled();
    } catch (error) {
      await failed(error, 'The photo was not restored.');
    }
  }

  async function publish(): Promise<void> {
    const { photoIds, blocked } = publishOffer(
      doc,
      altOf,
      consent.checked,
      typed.size > 0 || order !== null,
    );
    if (publishing || blocked) return;
    const consented = consent.checked;
    const failures = orderFailures;
    const edited = order !== null || doc.photos.some((photo) => tidy(altOf(photo)) !== photo.alt);
    publishing = true;
    renderBar();
    say('Publishing, and telling the website. This can take 20 seconds.', 'info');
    try {
      // Sent before the order's answer is known, Publish would cover up that it was not saved.
      await orderSaves;
      if (orderFailures > failures) return;
      const saves = await Promise.all([...typed.keys()].map(saveAlt));
      if (saves.includes(false)) {
        say(
          'Nothing was published: some alt text could not be saved. It is marked in the list.',
          'error',
        );
        return;
      }
      if (photoIds.length === 0 && !doc.unpublishedChanges) {
        if (edited) say(alreadyCarried(Boolean(doc.event.page)));
        else say('Nothing had changed, so nothing was published.', 'info');
        return;
      }
      const next = await api.publish(photoIds, photoIds.length > 0 && consented);
      altNotes.clear();
      apply(next);
      say(published(next.website, Boolean(next.event.page)));
      if (next.website?.update === 'soon') reloadWhenSettled();
    } catch (error) {
      await failed(error, 'Nothing was published.');
    } finally {
      publishing = false;
      renderBar();
    }
  }

  consent.addEventListener('change', renderBar);
  publishButton.addEventListener('click', () => void publish());

  const uploading = mountUploads(root, {
    api,
    uploads: doc.uploads,
    added: apply,
    finished: (count) =>
      say(
        `${countOf(count)} added at the end, not published yet. Write the alt text, then publish.`,
      ),
  });

  addEventListener('beforeunload', (event) => {
    if (typed.size > 0 || order || publishing || uploading()) event.preventDefault();
  });

  render();

  // Whatever the bar is saying, tabbing to a control scrolls it clear of the bar.
  const bar = el('bar');
  new ResizeObserver(() => {
    document.documentElement.style.scrollPaddingBottom = `${bar.offsetHeight + 16}px`;
  }).observe(bar);
}
