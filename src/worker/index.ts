/**
 * Worker entry point for inlayr.
 *
 * The app is a static Vite bundle served by the Workers static-assets router.
 * `wrangler.jsonc` routes `/api` and `/*` document requests to this script
 * (`assets.run_worker_first`); everything else is served by the asset router
 * without invoking it. Two things happen here:
 *
 *   - `POST /api/feedback` becomes a GitHub issue; other `/api/*` paths answer
 *     JSON 404/405.
 *   - `/` negotiates between the HTML document and a Markdown representation
 *     (see `markdown.ts` and `negotiate.ts`): agents that accept
 *     `text/markdown` receive a Markdown rendering of the page's own metadata
 *     instead of the client bundle's mount point, standing in for Cloudflare's
 *     paid Markdown for Agents service. Browser requests pass through to
 *     `env.ASSETS` unchanged.
 *
 * Two header mechanisms exist in this deployment, and Cloudflare documents that
 * they do not overlap
 * (https://developers.cloudflare.com/workers/static-assets/headers/):
 *
 *   - Asset responses get their headers from `dist/_headers`, generated at build
 *     time by `vite.config.ts` from `src/worker/security-headers.ts`.
 *   - Responses built here get theirs from `API_SECURITY_HEADERS` in the same
 *     module. `_headers` is never applied to Worker-generated responses, so
 *     pass-through responses get the security headers re-applied below.
 */

import { API_SECURITY_HEADERS, BASE_SECURITY_HEADERS, IMMUTABLE_CACHE } from './security-headers';
import { handleFeedbackPost, type Env as FeedbackEnv } from './feedback';
import { negotiateDocument } from './negotiate';
import { markdownFor } from './markdown';

/** Structural type for the static-assets binding (`assets.binding` in wrangler.jsonc). */
export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface Env extends FeedbackEnv {
  ASSETS: AssetsFetcher;
}

const FEEDBACK_PATH = '/api/feedback';

/**
 * Adds headers to a response the Worker did not author itself (asset
 * pass-through, 404s). `_headers` already covers the asset router, so this is
 * only reached when routing sends a request through this script.
 *
 * A `Vary: Accept` is added: the negotiated document variants share one URL,
 * so every cache between client and origin must key on the Accept header to
 * serve the variant the request negotiated (RFC 9111 §7.1). Asset responses
 * carry it too — it keeps the header identical on every path this Worker
 * touches, so a cache never sees the same URL with and without it.
 */
function withSecurityHeaders(response: Response, pathname: string): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(BASE_SECURITY_HEADERS)) headers.set(name, value);
  const vary = headers.get('Vary');
  headers.set('Vary', vary ? `${vary}, Accept` : 'Accept');
  if (pathname.startsWith('/assets/')) headers.set('Cache-Control', IMMUTABLE_CACHE);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === FEEDBACK_PATH) {
      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
          status: 405,
          headers: { ...API_SECURITY_HEADERS, 'Allow': 'POST', 'Content-Type': 'application/json' },
        });
      }
      return handleFeedbackPost(request, env);
    }

    // Any other /api/* path is an API request, not a page: answer in JSON rather
    // than letting `not_found_handling` return index.html.
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { ...API_SECURITY_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // The app is a single page: the only document is `/` itself. Negotiate the
    // representation there; all other paths are assets (or the SPA fallback for
    // unknown paths, which no agent fetches as Markdown) and pass through.
    if (pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
      const { variant } = negotiateDocument(request.headers.get('Accept'));
      if (variant === 'markdown') {
        const html = await env.ASSETS.fetch(new Request(request.url, { method: 'GET' }));
        if (html.ok && (html.headers.get('Content-Type') ?? '').includes('text/html')) {
          const markdown = markdownFor(await html.text());
          if (markdown !== null) {
            return new Response(markdown, {
              status: 200,
              headers: {
                ...BASE_SECURITY_HEADERS,
                // Both variants share this URL; caches must key on Accept.
                'Vary': 'Accept',
                'Content-Type': 'text/markdown; charset=utf-8',
                'Cache-Control': 'no-store',
              },
            });
          }
        }
        // The document did not convert (not HTML, not fetchable, nothing in
        // it): fall through to the asset response below rather than fail.
      } else if (variant === 'none') {
        // Every offered type was explicitly excluded with q=0.
        return new Response(
          JSON.stringify({ error: 'Not acceptable' }),
          { status: 406, headers: { ...API_SECURITY_HEADERS, 'Content-Type': 'application/json', 'Allow': 'GET' } },
        );
      }
    }

    const response = await env.ASSETS.fetch(request);
    return withSecurityHeaders(response, pathname);
  },
};
