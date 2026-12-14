import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { ambassadorNames } from '../src/data/ambassador-names';
import { ambassadors } from '../src/data/ambassadors';

/**
 * The names-only list on /community/ keeps the record's rule (every name says
 * how it was confirmed) without becoming the record.
 */
describe('the India ambassador names list', () => {
  it('confirms every name from Anthropic or the person, with a URL and a date', () => {
    expect(ambassadorNames.length).toBeGreaterThan(0);
    for (const listed of ambassadorNames) {
      expect(listed.name.trim()).toBe(listed.name);
      expect(listed.sources.length).toBeGreaterThan(0);
      for (const source of listed.sources) {
        expect(new URL(source.url).protocol).toBe('https:');
        expect(['anthropic', 'own']).toContain(source.kind);
        expect(source.seen).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(Number.isNaN(Date.parse(source.seen))).toBe(false);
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

  it('is read by the community page alone, never by the record, the import or the filters', () => {
    const importers = execFileSync('git', ['grep', '-l', 'ambassador-names', '--', 'src', 'db', 'scripts', 'admin'], {
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
      .filter((path) => path !== 'src/data/ambassador-names.ts');
    expect(importers).toEqual(['src/pages/community.astro']);
  });
});
