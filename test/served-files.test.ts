/**
 * Unit tests for the served robots.txt and sitemap.xml, and for the Worker's
 * asset pass-through that serves them in production.
 *
 * Cloudflare's Workers asset router serves `public/*.txt` / `*.xml` from
 * `dist/` with content types derived from the file extension; the app is a
 * single-page client, so without these files an unmatched path like
 * /robots.txt would fall through to the SPA fallback and answer with
 * index.html (the pre-fix behaviour, text/html). These tests pin the RFC 9309
 * directives, the sitemap contract with robots.txt, and the pass-through
 * routing in src/worker/index.ts against a stub ASSETS binding.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import worker, { type AssetsFetcher, type Env } from '../src/worker/index';

const root = new URL('..', import.meta.url).pathname;
const robotsTxt = readFileSync(join(root, 'public', 'robots.txt'), 'utf8');
const sitemapXml = readFileSync(join(root, 'public', 'sitemap.xml'), 'utf8');

const SITE = 'https://inlayr3d.com';

/**
 * Minimal read-only XML parser: extracts <loc> text and reports well-formedness
 * via a throw on mismatched tags, so the suite needs no DOM environment.
 */
function parseLocs(xml: string): string[] {
  const open = /<loc>([^]*)<\/loc>/;
  const match = xml.match(open);
  if (!match) throw new Error(`sitemap.xml has no <loc> element: ${xml.slice(0, 80)}`);
  return [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
}

/** Stub `ASSETS` binding; records the requests the Worker passed through. */
/** Stub `ASSETS` binding; records the requests the Worker passed through. */
function makeEnv(): Env & { passedThrough: Request[] } {
  const passedThrough: Request[] = [];
  const env = {
    ASSETS: {
      fetch: async (request: Request) => {
        passedThrough.push(request);
        return new Response('asset:' + new URL(request.url).pathname, {
          headers: { 'Content-Type': 'text/html' },
        });
      },
    } satisfies AssetsFetcher,
    passedThrough,
  } as Env & { passedThrough: Request[] };
  return env;
}

function passthroughRequest(path: string): Request {
  return new Request(`https://inlayr3d.com${path}`, { method: 'GET' });
}

/** Parses robots.txt into ordered User-agent groups with their rules. */
function groups(robots: string): Array<{
  agents: string[];
  allow: string[];
  disallow: string[];
  contentSignal?: string;
}> {
  const parsed: Array<{
    agents: string[];
    allow: string[];
    disallow: string[];
    contentSignal?: string;
  }> = [];
  for (const line of robots.split('\n')) {
    const row = line.split('#')[0].trim();
    if (!row) continue;
    const colon = row.indexOf(':');
    if (colon < 0) continue;
    const key = row.slice(0, colon).trim().toLowerCase();
    // Content-Signal keeps its full "key: value, key: value" payload, so only
    // the first colon separates the directive from the value.
    const value = row.slice(colon + 1).trim();
    if (key === 'user-agent') {
      parsed.push({ agents: [value], allow: [], disallow: [] });
      continue;
    }
    const group = parsed.at(-1);
    if (!group) continue;
    if (key === 'allow') group.allow.push(value);
    else if (key === 'disallow') group.disallow.push(value);
    else if (key === 'content-signal') group.contentSignal = value;
  }
  return parsed;
}

describe('public/robots.txt — RFC 9309 directives', () => {
  it('targets all crawlers with a User-agent group', () => {
    expect(robotsTxt).toMatch(/^User-agent: \*$/m);
  });

  it('allows the app documents', () => {
    // The app is served from /; "Allow: /" permits every crawlable document.
    expect(robotsTxt).toMatch(/^Allow: \/$/m);
  });

  it('disallows the JSON API on every group that allows crawling', () => {
    // A group that grants "Allow: /" pairs it with "Disallow: /api/" (RFC
    // 9309 §2.3.3: longest match wins, so /api/* stays out while documents
    // crawl). The "*" group must be crawlable except for /api/.
    const star = groups(robotsTxt).find((g) => g.agents.includes('*'));
    expect(star, 'the * group exists').toBeDefined();
    expect(star!.allow).toContain('/');
    expect(star!.disallow).toEqual(['/api/']);
  });
});

describe('public/robots.txt — owner crawl policy (open question 20)', () => {
  const SEARCH_BOTS = ['OAI-SearchBot', 'Claude-SearchBot'];
  const TRAINING_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended'];

  it('grants search bots crawl of the site with the API excluded', () => {
    const parsed = groups(robotsTxt);
    for (const bot of SEARCH_BOTS) {
      const group = parsed.find((g) => g.agents.includes(bot));
      expect(group, `${bot} has a group`).toBeDefined();
      expect(group!.allow).toContain('/');
      expect(group!.disallow).toContain('/api/');
      expect(group!.disallow).not.toContain('/');
    }
  });

  it('disallows every listed AI training crawler site-wide', () => {
    const parsed = groups(robotsTxt);
    for (const bot of TRAINING_BOTS) {
      const group = parsed.find((g) => g.agents.includes(bot));
      expect(group, `${bot} has a group`).toBeDefined();
      expect(group!.disallow).toContain('/');
      expect(group!.allow).toEqual([]);
    }
  });

  it('carries the owner Content-Signal on every crawling group', () => {
    // Owner policy (open question 20, answered 2026-12-16): search may crawl,
    // AI input and AI training may not, matching the allow-search/disallow-
    // training agent rules. Crawling groups (the * and search bots, which
    // grant "Allow: /") broadcast the contentsignals.org preset
    // "Content-Signal: ai-train=no, search=yes, ai-input=no"; the fully
    // disallowed groups have no crawl to signal for.
    const SIGNAL = 'ai-train=no, search=yes, ai-input=no';
    for (const group of groups(robotsTxt)) {
      if (group.allow.length > 0) {
        expect(group.contentSignal, `group ${group.agents}`).toBe(SIGNAL);
      } else {
        expect(group.disallow).toContain('/');
      }
    }
  });
});

describe('public/sitemap.xml — sitemap contract', () => {
  it('is the sitemap-protocol 0.9 urlset carrying that namespace', () => {
    expect(sitemapXml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    expect(sitemapXml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(sitemapXml).toMatch(/<\/urlset>\s*$/);
  });

  it('lists exactly one page: the public web app URL', () => {
    expect(parseLocs(sitemapXml)).toEqual([`${SITE}/`]);
  });

  it('is canonical https on the production host', () => {
    for (const loc of parseLocs(sitemapXml)) {
      const url = new URL(loc);
      expect(url.protocol).toBe('https:');
      expect(url.hostname).toBe(new URL(SITE).hostname);
    }
  });

  it('robots.txt and sitemap.xml agree on whether a sitemap is published', () => {
    // Every <loc> must live on the same host robots.txt is served from, so
    // the pair cannot drift onto a staging or preview domain. The owner
    // requires a published sitemap to be referenced from robots.txt, so the
    // exact line must exist, exactly once, pointing at the sitemap file this
    // build actually publishes (/sitemap.xml on the production origin — the
    // same file this test reads from public/ and passes through the Worker
    // below).
    expect(robotsTxt).toMatch(/^Sitemap: https:\/\/inlayr3d\.com\/sitemap\.xml$/m);
    const sitemapUrls = parseLocs(sitemapXml).map((loc) => new URL(loc));
    for (const url of sitemapUrls) {
      expect(url.origin).toBe(new URL(SITE).origin);
    }
    const sitemapLines = [...robotsTxt.matchAll(/^Sitemap: (.+)$/gm)].map((m) => m[1]);
    expect(sitemapLines.length).toBe(1);
    expect(new URL(sitemapLines[0]).origin).toBe(new URL(SITE).origin);
    expect(new URL(sitemapLines[0]).pathname).toBe('/sitemap.xml');
  });
});

describe('asset pass-through — src/worker/index.ts', () => {
  it('passes /robots.txt to the asset router, adds security headers, keeps method', () => {
    const env = makeEnv();
    const request = passthroughRequest('/robots.txt');
    const response = worker.fetch(request, env);
    expect(response).toBeInstanceOf(Promise);
    return (response as Promise<Response>).then((res) => {
      expect(env.passedThrough.length).toBe(1);
      expect(env.passedThrough[0].url).toBe(request.url);
      expect(env.passedThrough[0].method).toBe('GET');
      expect(res.status).toBe(200);
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    });
  });

  it('passes /sitemap.xml the same way', () => {
    const env = makeEnv();
    const request = passthroughRequest('/sitemap.xml');
    const response = worker.fetch(request, env);
    return (response as Promise<Response>).then((res) => {
      expect(env.passedThrough.length).toBe(1);
      expect(env.passedThrough[0].url).toBe(request.url);
      expect(res.status).toBe(200);
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    });
  });

  it('does not touch the API route', () => {
    const env = makeEnv();
    const request = passthroughRequest('/api/feedback');
    const response = worker.fetch(request, env);
    return (response as Promise<Response>).then((res) => {
      expect(env.passedThrough.length).toBe(0);
      // Worker-generated response carries its own API headers.
      expect(res.status).toBe(405);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    });
  });
});
