/**
 * ADDING PHOTOS: a list of files, sent one after another.
 *
 * Each is re-saved in the browser first (`resaveImage`), which shrinks it and leaves its location
 * and camera data behind, then goes straight to storage. A file that fails stays in the list with
 * its reason and a Retry button, and the ones after it carry on.
 */
import type { EventPhotos } from '../../../../src/server/photos/types';
import { ApiProblem, type PhotosApi } from './api';
import { HEIC, fileSize, isHeic } from './wording';
import { resaveImage } from '../../../../src/lib/resave-image';

interface Options {
  api: PhotosApi;
  uploads: EventPhotos['uploads'];
  /** The newest document, and how many of this batch were added once the list has run out. */
  added: (next: EventPhotos, finished: number) => void;
}

const HOPELESS = ['unreadable', 'wrong_type', 'upload_invalid', 'file_rejected'];

interface Item {
  file: File;
  row: HTMLElement;
  state: 'queued' | 'working' | 'failed';
  /** The file itself is the problem, so sending it again would fail the same way. */
  hopeless?: boolean;
  resaved?: Awaited<ReturnType<typeof resaveImage>>;
}

/** Returns whether files are still on their way. */
export function mountUploads(root: HTMLElement, { api, uploads, added }: Options): () => boolean {
  const el = <T extends HTMLElement>(name: string, within: ParentNode = root) =>
    within.querySelector<T>(`[data-el="${name}"]`)!;

  el('uploads-off').hidden = uploads.ready;
  el('drop').hidden = !uploads.ready;
  if (!uploads.ready) return () => false;

  const input = el<HTMLInputElement>('files');
  const drop = el('drop');
  const items: Item[] = [];
  let running = false;
  let finished = 0;

  function show(item: Item, text: string, progress: number | null): void {
    el('file-note', item.row).textContent = text;
    el('file-note', item.row).classList.toggle('is-error', item.state === 'failed');
    const bar = el<HTMLProgressElement>('file-progress', item.row);
    bar.hidden = item.state !== 'working';
    if (progress === null) bar.removeAttribute('value');
    else bar.value = progress;
    el('file-retry', item.row).hidden = item.state !== 'failed' || Boolean(item.hopeless);
    el('file-dismiss', item.row).hidden = item.state === 'working';
  }

  function drop_(item: Item): void {
    const img = el<HTMLImageElement>('file-img', item.row);
    if (img.src) URL.revokeObjectURL(img.src);
    item.row.remove();
    items.splice(items.indexOf(item), 1);
    el('queue').hidden = items.length === 0;
  }

  function add(files: Iterable<File>): void {
    for (const file of files) {
      const row = (
        el<HTMLTemplateElement>('file-row').content.firstElementChild as HTMLElement
      ).cloneNode(true) as HTMLElement;
      const item: Item = { file, row, state: 'queued' };
      el('file-name', row).textContent = file.name;
      el('file-retry-for', row).textContent = ` ${file.name}`;
      el('file-dismiss-for', row).textContent = ` ${file.name}`;
      el('file-retry', row).addEventListener('click', () => {
        item.state = 'queued';
        show(item, 'Waiting', null);
        void run();
      });
      el('file-dismiss', row).addEventListener('click', () => {
        drop_(item);
        input.focus();
      });
      items.push(item);
      el('queue').append(row);
      el('queue').hidden = false;
      show(item, 'Waiting', null);
    }
    void run();
  }

  async function run(): Promise<void> {
    if (running) return;
    running = true;
    let latest: EventPhotos | undefined;
    for (let item; (item = items.find((one) => one.state === 'queued'));) {
      item.state = 'working';
      try {
        latest = await send(item);
        finished += 1;
        drop_(item);
        added(latest, 0);
      } catch (error) {
        item.state = 'failed';
        item.hopeless = error instanceof ApiProblem && HOPELESS.includes(error.code);
        show(
          item,
          error instanceof ApiProblem ? error.message : 'This file could not be added. Try again.',
          null,
        );
      }
    }
    running = false;
    if (latest) added(latest, finished);
    finished = 0;
  }

  async function send(item: Item): Promise<EventPhotos> {
    if (!item.resaved) {
      show(item, 'Preparing', null);
      item.resaved = await resaveImage(item.file, uploads.maxBytes).catch(() => {
        throw new ApiProblem(
          isHeic(item.file)
            ? HEIC
            : 'This browser could not open the file. Add a JPEG, PNG or WebP photo.',
          'unreadable',
        );
      });
      el<HTMLImageElement>('file-img', item.row).src = URL.createObjectURL(item.resaved.blob);
    }
    const { blob, width, height } = item.resaved;
    const sizes = `${fileSize(item.file.size)}, now ${fileSize(blob.size)}`;
    if (!uploads.types.includes(blob.type)) {
      throw new ApiProblem(
        'This picture has see-through areas, which event photos cannot have. Save it as a JPEG and add that instead.',
        'wrong_type',
      );
    }
    show(item, `Uploading (${sizes})`, 0);
    const { photoId, upload } = await api.startUpload({
      type: blob.type,
      size: blob.size,
      width,
      height,
    });
    await put(upload, blob, (part) => show(item, `Uploading (${sizes})`, part));
    show(item, 'Checking', null);
    return api.confirmUpload(photoId);
  }

  function put(
    to: { method: string; url: string; headers: Record<string, string> },
    blob: Blob,
    progress: (part: number) => void,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const lost = () =>
        reject(new ApiProblem('The upload was cut off. Check your connection and retry.', 'cut'));
      const request = new XMLHttpRequest();
      request.open(to.method, to.url);
      for (const [name, value] of Object.entries(to.headers)) request.setRequestHeader(name, value);
      request.upload.onprogress = (event) =>
        event.lengthComputable && progress(event.loaded / event.total);
      request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : lost());
      request.onerror = lost;
      request.ontimeout = lost;
      request.timeout = 5 * 60_000;
      request.send(blob);
    });
  }

  input.addEventListener('change', () => {
    add([...(input.files ?? [])]);
    input.value = '';
  });
  for (const type of ['dragover', 'dragleave', 'drop'] as const) {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.classList.toggle('is-over', type === 'dragover');
      if (type === 'drop') add([...((event as DragEvent).dataTransfer?.files ?? [])]);
    });
  }

  return () => running;
}
