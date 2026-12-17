/**
 * Unit tests for Accept-header Markdown content negotiation on `/`
 * (src/worker/index.ts, src/worker/negotiate.ts, src/worker/markdown.ts).
 *
 * The Worker's own `fetch` handler is exercised end to end — routing included —
 * against a stub `ASSETS` binding that serves the repo's real `index.html`
 * (the document the deployed asset router serves at `/`), so the Markdown
 * output is asserted against the page agents actually receive, not a fixture
 * copy that can rot.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import worker, { type AssetsFetcher, type Env } from '../src/worker/index';
import { negotiateDocument } from '../src/worker/negotiate';
import { markdownFor } from '../src/worker/markdown';

const root = new URL('..', import.meta.url).pathname;
// Vite substitutes %VITE_SITE_URL% from .env at build time (envPrefix default),
// so the deployed document carries the site URL where the source carries the
// token. Read the built dist/index.html when a build is present and apply the
// same substitution otherwise, so the Markdown output is asserted against what
// production actually serves.
const siteUrl = process.env['VITE_SITE_URL'] ?? 'https://inlayr3d.com';
const rawIndexHtml = readFileSync(
  existsSync(join(root, 'dist', 'index.html')) ? join(root, 'dist', 'index.html') : join(root, 'index.html'),
  'utf8',
);
const indexHtml = rawIndexHtml.replaceAll('%VITE_SITE_URL%', siteUrl);

/** Stub `ASSETS` binding: serves the real index.html for document requests. */
function makeEnv(): Env {
  const assets: AssetsFetcher = {
    fetch: async (request: Request) => {
      const pathname = new URL(request.url).pathname;
      if (pathname === '/') {
        return new Response(indexHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    },
  };
  return { ASSETS: assets } as Env;
}

function get(path: string, accept?: string): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accept !== undefined) headers['Accept'] = accept;
  return worker.fetch(new Request(`https://inlayr3d.com${path}`, { headers }), makeEnv());
}

const HTML_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
const MARKDOWN_ACCEPT = 'text/markdown,text/html;q=0.9,*/*;q=0.8';

// --- negotiation -------------------------------------------------------

describe('negotiateDocument', () => {
  it('prefers text/markdown when it is named and highest-q', () => {
    expect(negotiateDocument('text/markdown,text/html;q=0.5')).toEqual({ variant: 'markdown' });
    expect(negotiateDocument('text/html;q=0.5,text/markdown')).toEqual({ variant: 'markdown' });
  });

  it('resolves an equal-q tie between the two named types to markdown', () => {
    expect(negotiateDocument('text/html,text/markdown')).toEqual({ variant: 'markdown' });
  });

  it('honours quality values between the named types', () => {
    expect(negotiateDocument('text/markdown;q=0.3,text/html;q=0.8')).toEqual({ variant: 'html' });
  });

  it('serves HTML to browsers and wildcard-only requests', () => {
    expect(negotiateDocument(HTML_ACCEPT)).toEqual({ variant: 'html' });
    expect(negotiateDocument('*/*')).toEqual({ variant: 'html' });
    expect(negotiateDocument('text/*')).toEqual({ variant: 'html' });
    expect(negotiateDocument('image/png')).toEqual({ variant: 'html' }); // nothing offered named
    expect(negotiateDocument('')).toEqual({ variant: 'html' });
    expect(negotiateDocument(null)).toEqual({ variant: 'html' });
  });

  it('names beats wildcard at equal q: markdown named wins over */*', () => {
    expect(negotiateDocument('text/markdown,*/*;q=0.5')).toEqual({ variant: 'markdown' });
    expect(negotiateDocument('text/html,text/*')).toEqual({ variant: 'html' });
  });

  it('a wildcard can never elect markdown', () => {
    expect(negotiateDocument('*/*,text/*;q=0.1')).toEqual({ variant: 'html' });
  });

  it('q=0 excludes a named type', () => {
    // Browser-style header that explicitly refuses markdown.
    expect(negotiateDocument('text/html,text/markdown;q=0')).toEqual({ variant: 'html' });
    // Everything offered excluded: 406.
    expect(negotiateDocument('text/html;q=0,text/markdown;q=0')).toEqual({ variant: 'none' });
    expect(negotiateDocument('text/html;q=0')).toEqual({ variant: 'none' });
  });

  it('ignores malformed entries rather than failing the header', () => {
    expect(negotiateDocument('garbage, text/markdown')).toEqual({ variant: 'markdown' });
    expect(negotiateDocument('text/markdown;q=bogus')).toEqual({ variant: 'markdown' });
  });
});

// --- markdown output ---------------------------------------------------

describe('markdownFor', () => {
  it('renders the served document: heading from the og:title/title, description, canonical', () => {
    const md = markdownFor(indexHtml)!;
    const doc = new JSDOM(indexHtml).window.document;
    const title = doc.querySelector('title')!.textContent!.trim();
    const description = doc.querySelector('meta[name="description"]')!.getAttribute('content')!;
    const canonical = doc.querySelector('link[rel="canonical"]')!.getAttribute('href')!;
    expect(md).toContain(`# ${title}`);
    expect(md).toContain(description);
    expect(md).toContain(`- Canonical page: ${canonical}`);
    expect(md.endsWith('\n')).toBe(true);
  });

  it('tells the agent the page is client-rendered, so the Markdown carries metadata', () => {
    const md = markdownFor(indexHtml)!;
    expect(md).toMatch(/browser application/i);
    expect(md).toMatch(/rendered by JavaScript/i);
  });

  it('omits absent fields instead of faking them, and returns null with neither title nor description', () => {
    const bare = markdownFor('<!doctype html><html><head></head><body><div id="app"></div></body></html>');
    expect(bare).toBeNull();
    const titled = markdownFor('<title>Only a title</title>')!;
    expect(titled).toContain('# Only a title');
    expect(titled).not.toContain('Canonical page');
    expect(titled).not.toContain('Preview image');
  });
});

// --- end to end through the Worker --------------------------------------

describe('GET / content negotiation', () => {
  it('returns HTML with Vary: Accept for a browser Accept', async () => {
    const response = await get('/', HTML_ACCEPT);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    expect(response.headers.get('Vary')).toBe('Accept');
    const body = await response.text();
    expect(body).toBe(indexHtml);
    // Security headers the Worker itself must add survive the pass-through
    // (`_headers` does apply to env.ASSETS responses in the deployed runtime —
    // verified against wrangler dev — but this stub serves no CSP, so the
    // assertion covers exactly what the Worker adds).
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });

  it('returns text/markdown with the right headers for an agent Accept', async () => {
    const response = await get('/', MARKDOWN_ACCEPT);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
    expect(response.headers.get('Vary')).toBe('Accept');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const body = await response.text();
    expect(body.startsWith('# ')).toBe(true);
    // Truthful against the real document, not a fixture.
    expect(body).toContain('Project SVG artwork onto a flat face of an STL or 3MF model');
    expect(body).toContain('https://inlayr3d.com/');
  });

  it('answers 406 when every offered type is excluded with q=0', async () => {
    const response = await get('/', 'text/html;q=0,text/markdown;q=0');
    expect(response.status).toBe(406);
    expect(response.headers.get('Content-Type')).toContain('application/json');
    expect(JSON.parse(await response.text())).toEqual({ error: 'Not acceptable' });
  });

  it('never converts non-document paths or API routes', async () => {
    const asset = await get('/assets/index.js', MARKDOWN_ACCEPT);
    expect(asset.headers.get('Content-Type')).toContain('text/plain'); // stub 404, not markdown
    const api = await get('/api/nope', MARKDOWN_ACCEPT);
    expect(api.status).toBe(404);
    expect(api.headers.get('Content-Type')).toContain('application/json');
  });

  it('falls back to the HTML asset when the document does not convert', async () => {
    const env = makeEnv();
    const empty: Env = {
      ...env,
      ASSETS: {
        fetch: async () => new Response('<html><body><div id="app"></div></body></html>', {
          headers: { 'Content-Type': 'text/html' },
        }),
      },
    };
    const response = await worker.fetch(
      new Request('https://inlayr3d.com/', { headers: { Accept: MARKDOWN_ACCEPT } }),
      empty,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
  });
});
