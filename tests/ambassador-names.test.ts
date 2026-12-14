import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ambassadorNames } from '../src/data/ambassador-names';
import { publicAmbassadors } from '../src/data';
import { ambassadors } from '../src/data/ambassadors';

/**
 * The names-only list on /community/ keeps the record's rule (every name says
 * how it was confirmed) without becoming the record.
 */
const sourceFiles = ['src', 'db', 'scripts', 'admin'].flatMap((root) =>
  (readdirSync(root, { recursive: true }) as string[])
    .filter((f) => !f.split(/[\\/]/).includes('node_modules'))
    .filter((f) => /\.(astro|ts|tsx|js|mjs|cjs)$/.test(f))
    .map((f) => join(root, f))
    .filter((f) => statSync(f).isFile()),
);

describe('the India ambassador names list', () => {
  it('confirms every name from Anthropic or the person, with a URL and a date', () => {
    expect(ambassadorNames.length).toBeGreaterThan(0);
    for (const listed of ambassadorNames) {
      expect(listed.name.trim()).toBe(listed.name);
      expect(listed.sources.length).toBeGreaterThan(0);
      for (const source of listed.sources) {
        expect(new URL(source.url).protocol).toBe('https:');
        expect(['anthropic', 'own']).toContain(source.kind);
        expect(new Date(source.seen).toISOString().slice(0, 10)).toBe(source.seen);
      }
    }
  });

  it('lists each person once', () => {
    const names = ambassadorNames.map((listed) => listed.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it('links only to Ambassador records that exist', () => {
    const recordSlugs = new Set(ambassadors.map((ambassador) => ambassador.slug));
    for (const listed of ambassadorNames) {
      if (listed.recordSlug) expect(recordSlugs).toContain(listed.recordSlug);
    }
  });

  it('does not turn a listed name into an Ambassador record', () => {
    const recordNames = new Set(ambassadors.map((ambassador) => ambassador.name.toLowerCase()));
    const listedOnly = ambassadorNames.filter((listed) => !listed.recordSlug);
    for (const listed of listedOnly) expect(recordNames).not.toContain(listed.name.toLowerCase());
    const publicSlugs = publicAmbassadors.map((ambassador) => ambassador.slug);
    for (const listed of ambassadorNames) {
      if (listed.recordSlug) expect(publicSlugs).toContain(listed.recordSlug);
    }
  });

  it('is read by the community page alone, never by the record, the import or the filters', () => {
    const importers = sourceFiles.filter((f) =>
      /from\s+['"](@\/data|\.{1,2}(\/[\w.-]+)*)\/ambassador-names['"]/.test(
        readFileSync(f, 'utf8'),
      ),
    );
    expect(importers).toEqual([join('src', 'pages', 'community.astro')]);
  });

  it('never renders the sources, which stay provenance', () => {
    const page = readFileSync('src/pages/community.astro', 'utf8');
    const read = new Set([...page.matchAll(/\blisted\.(\w+)/g)].map((match) => match[1]));
    expect([...read].sort()).toEqual(['name', 'recordSlug']);
    expect(page.match(/\bambassadorNames\b/g)?.length).toBe(3);
  });
});
