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
import { SITE_SECTIONS } from '../src/worker/site-text';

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

  it('carries the site text after the metadata', () => {
    const md = markdownFor(indexHtml)!;
    expect(md).toContain('## About inlayr');
    expect(md).toContain('## Quick start');
    expect(md).toContain('## Key concepts');
    // Metadata first, then content: an agent reading top-down gets the page
    // identity and then the product copy.
    expect(md.indexOf('## About inlayr')).toBeGreaterThan(md.indexOf('# inlayr'));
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

// --- site text sync ----------------------------------------------------

describe('site text stays in sync with the app copy', () => {
  const templateTs = readFileSync(join(root, 'src', 'app', 'template.ts'), 'utf8');

  it('every site-text section heading exists in the app copy', () => {
    // Headings are the Help/Privacy dialog section names, with one
    // exception: 'About inlayr' is the curated name for the Welcome
    // dialog's one-line introduction (its anchor is pinned below).
    const curated = new Set(['About inlayr']);
    for (const { heading } of SITE_SECTIONS) {
      if (curated.has(heading)) continue;
      expect(templateTs, `Section heading "${heading}" not found in src/app/template.ts`).toContain(heading);
    }
  });

  it('every substantive site-text sentence is anchored in src/app/template.ts', () => {
    // Each content line must contain at least one phrase that appears
    // verbatim in the app's own user-facing copy. If a pinned phrase
    // disappears from template.ts, the site text must be re-curated in the same
    // PR — the same contract .agents/play-probes.sh enforces for the README.
    const anchors: Record<string, string> = {
      'About inlayr': 'inlayr cuts SVG artwork into the flat face of a 3D model and exports separate, coloured inlay bodies ready to slice',
      'Quick start': 'Click a flat face',
      'Key concepts': 'Each face holds its own artwork, groups, and placement',
      'Supported inputs': 'STL (binary and ASCII, assumed millimetres), 3MF (uses the file\'s own unit)',
      'Limitations': 'horizontal left-to-right only; one font per text block',
      'Saving your work': 'depths and clearances',
      'Privacy': 'never uploaded to any server',
    };
    for (const section of SITE_SECTIONS) {
      const anchor = anchors[section.heading];
      expect(anchor, `No anchor phrase recorded for site-text section "${section.heading}" — add one so the section cannot drift`).toBeDefined();
      if (!anchor) continue;
      expect(templateTs, `Site-text section "${section.heading}" is anchored to a phrase that no longer exists in src/app/template.ts`).toContain(anchor);
      const rendered = section.lines.join('\n');
      expect(
        rendered,
        `Site-text section "${section.heading}" no longer contains its anchor phrase — the Worker Markdown and the app copy have drifted`,
      ).toContain(anchor);
    }
  });

  it('site text contains no developer-internal vocabulary', () => {
    const rendered = SITE_SECTIONS.map((s) => s.lines.join('\n')).join('\n').toLowerCase();
    for (const forbidden of ['spec 00', 'adr-0', 'roadmap', 'worktree', 'vitest', 'playwright', 'run_worker_first']) {
      expect(rendered.includes(forbidden), `Site text leaks internal vocabulary: "${forbidden}"`).toBe(false);
    }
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
    // Meaningful product content, not metadata alone: the agent gets the app's
    // own quick-start and concepts copy alongside the page metadata.
    expect(body).toContain('## Quick start');
    expect(body).toContain('Load a model (STL or 3MF) or the bundled example.');
    expect(body).toContain('## Key concepts');
    expect(body).toContain('Each face holds its own artwork, groups, and placement.');
    expect(body).toContain('## Privacy');
    expect(body).toContain('never uploaded to any server');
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
