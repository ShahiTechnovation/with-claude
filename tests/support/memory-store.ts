/**
 * A photo store that lives in the test. It keeps the promises the real one makes: a link takes one
 * file of the announced type and size, and stops working, and a key takes one file only.
 */
import type { PhotoStore, UploadLink } from '../../src/server/storage';

export function memoryStore() {
  const files = new Map<string, Uint8Array>();
  const links = new Map<string, { key: string; type: string; size: number; expiresAt: Date }>();
  /** Set to make every call fail, as when the store is down. */
  const state = { down: false, reads: 0 };
  const reach = () => {
    if (state.down) throw new Error('The store is down.');
  };

  const store: PhotoStore = {
    name: 'r2',
    async uploadLink(file, expiresAt) {
      reach();
      const url = `https://store.test/${file.key}?upload=${links.size}`;
      links.set(url, { ...file, expiresAt });
      const headers = { 'Content-Type': file.type };
      return { method: 'PUT', url, headers, expiresAt: expiresAt.toISOString() };
    },
    async viewLink(key, expiresAt) {
      reach();
      return `https://store.test/${key}?until=${expiresAt.getTime()}`;
    },
    async read(key) {
      reach();
      state.reads += 1;
      return files.get(key) ?? null;
    },
    async delete(keys) {
      reach();
      for (const key of keys) files.delete(key);
    },
  };

  /** What the browser does with an upload link. Answers with the store's status. */
  function send(link: UploadLink, bytes: Uint8Array, now = new Date()): number {
    const allowed = links.get(link.url);
    if (!allowed || now > allowed.expiresAt) return 403;
    if (link.headers['Content-Type'] !== allowed.type || bytes.length !== allowed.size) return 403;
    if (files.has(allowed.key)) return 412;
    files.set(allowed.key, bytes);
    return 200;
  }

  return { store, files, state, send };
}

export type MemoryStore = ReturnType<typeof memoryStore>;
