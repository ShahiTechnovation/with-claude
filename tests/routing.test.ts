/**
 * ROUTING: the sign-in return address and the deployment rules.
 *
 * Split out of `homepage-routing.test.ts`; the assertions are unchanged except /join, which now
 * redirects to /me/.
 */
import { existsSync, readFileSync } from 'node:fs';
import { getTransformedRoutes } from '@vercel/routing-utils';
import { describe, expect, it } from 'vitest';

// LF regardless of how the checkout was made (core.autocrlf on Windows).
const source = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

describe('signing in returns to the page that asked', () => {
  /**
   * The project page sends a signed-out visitor to `/me/projects/claim/?project=…`.
   * The gate's return address was the bare pathname, so after signing in the
   * claim page no longer knew which project it was for.
   */
  it('keeps the claim page query through sign-in', () => {
    expect(source('src/pages/projects/[slug].astro')).toContain(
      '/me/projects/claim/?project=${project.slug}',
    );
    expect(source('src/pages/me/projects/claim.astro')).toContain(
      '<AuthRequired reason={guard.reason} next={Astro.url.pathname + Astro.url.search} />',
    );
  });

  it('defaults every other gate to the server pathname, never a client-supplied URL', () => {
    expect(source('src/components/AuthRequired.astro')).toContain(
      'next = Astro.url.pathname } = Astro.props',
    );
  });
});

describe('deployment routing', () => {
  it('has no rewrites or redirects that could capture a public route', () => {
    const vercel = JSON.parse(source('vercel.json')) as Record<string, unknown>;
    expect(vercel.trailingSlash).toBe(true);
    // Four redirects, and each is scoped so that a plain visit to a public
    // page on www.withclaude.in or the apex matches none of them:
    //   · two on the Project Directory's old host (projects.withclaude.in),
    //     which serves nothing and sends everything to www;
    //   · two that apply only with a `moderate` query key, to the moderator's
    //     on-demand view (the public page is a file and cannot show controls).
    // There are no rewrites.
    type Redirect = {
      source: string;
      destination: string;
      permanent: boolean;
      has?: { type: string; key?: string; value?: string }[];
    };
    const redirects = (vercel.redirects ?? []) as Redirect[];
    const host = [{ type: 'host', value: 'projects.withclaude.in' }];
    const moderate = [{ type: 'query', key: 'moderate' }];
    expect(redirects).toEqual([
      {
        source: '/',
        has: host,
        destination: 'https://www.withclaude.in/projects/',
        permanent: false,
      },
      {
        source: '/:path(.+)',
        has: host,
        destination: 'https://www.withclaude.in/:path',
        permanent: false,
      },
      {
        source: '/projects/:slug/',
        has: moderate,
        destination: '/me/moderate/projects/:slug/',
        permanent: false,
      },
      {
        source: '/builders/:slug/',
        has: moderate,
        destination: '/me/moderate/builders/:slug/',
        permanent: false,
      },
    ]);
    for (const r of redirects) expect(r.has, r.source).toHaveLength(1);
    expect(vercel.rewrites).toBeUndefined();
    expect(vercel.routes).toBeUndefined();
    expect(source('astro.config.mjs')).not.toMatch(/\bredirects\s*:/);
  });

  it('sends ?moderate on a project or builder page to the route that exists for it, and nothing else', () => {
    const vercel = JSON.parse(source('vercel.json')) as { redirects: object[] };
    const { routes, error } = getTransformedRoutes({ redirects: vercel.redirects as never });
    expect(error).toBeNull();
    type Rule = { src: string; headers?: { Location?: string }; has?: { type: string }[] };
    const rules = (routes ?? [])
      .filter((r): r is typeof r & Rule => 'src' in r)
      .filter((r) => r.has?.some((h) => h.type === 'query'));
    expect(rules).toHaveLength(2);
    const target = (path: string) => {
      for (const rule of rules) {
        const match = new RegExp(rule.src).exec(path);
        if (match)
          return rule.headers!.Location!.replace(/\$(\d)/g, (_, n) => match[Number(n)] ?? '');
      }
      return undefined;
    };
    expect(target('/projects/disha/')).toBe('/me/moderate/projects/disha/');
    expect(target('/builders/a_b-c/')).toBe('/me/moderate/builders/a_b-c/');
    // The lists and anything deeper are not a record page.
    for (const path of ['/projects/', '/builders/', '/projects/a/b/', '/events/x/', '/']) {
      expect(target(path), path).toBeUndefined();
    }
    // Each destination is a route that exists, rendered on demand.
    for (const kind of ['projects', 'builders']) {
      expect(source(`src/pages/me/moderate/${kind}/[slug].astro`)).toContain(
        'export const prerender = false;',
      );
    }
  });

  it('keeps the legacy paths as their documented redirects, none to the homepage directory', () => {
    expect(source('src/pages/submit.astro')).toContain("Astro.redirect('/me/projects/new/', 308)");
    expect(source('src/pages/city.astro')).toContain("Astro.redirect('/me/profile/edit/', 308)");
    expect(source('src/pages/join.astro')).toContain("Astro.redirect('/me/', 308)");
  });

  // `trailingSlash` is on in both Astro and Vercel, so `/api/cron/rebuild` answers 308 to
  // `/api/cron/rebuild/` (F062 saw it on production). The audit read Vercel's docs as saying a cron
  // does not follow a redirect, so a slash-less path never reached its route. After a deploy, the
  // cron log is the proof; this pins what can be checked here: a slashed path to a route that exists.
  it('names each cron by the slashed path of a route that exists, so the cron call is not redirected', () => {
    const vercel = JSON.parse(source('vercel.json')) as {
      trailingSlash?: boolean;
      crons?: { path: string }[];
    };
    expect(vercel.trailingSlash).toBe(true);
    expect(source('astro.config.mjs')).toMatch(/trailingSlash:\s*'always'/);

    const crons = vercel.crons ?? [];
    expect(crons.length).toBeGreaterThan(0);
    for (const { path } of crons) {
      expect(path, path).toMatch(/^\/api\/cron\/[\w-]+\/$/);
      // The route Astro serves at that path: `rebuild.ts` or `rebuild/index.ts`.
      const route = `src/pages${path.slice(0, -1)}`;
      expect(existsSync(`${route}.ts`) || existsSync(`${route}/index.ts`), path).toBe(true);
    }
  });

  it('links content straight to the targets, not through the legacy redirects', () => {
    for (const file of [
      'src/components/CityIndex.astro',
      'src/components/Participation.astro',
      'src/components/SubmitPanel.astro',
      'src/pages/events/[slug].astro',
    ]) {
      expect(source(file), file).not.toMatch(/['"]\/(city|submit)\/['"]/);
    }
  });
});
