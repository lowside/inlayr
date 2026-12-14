/**
 * Worker entry point for inlayr.
 *
 * The app is a static Vite bundle served by the Workers static-assets router;
 * this script only exists for `POST /api/feedback`. `wrangler.jsonc` sets
 * `assets.run_worker_first: ["/api/*"]`, so the asset router serves documents
 * and files without invoking this script, and every other request that does
 * reach it is passed straight through to `env.ASSETS`.
 *
 * Two header mechanisms exist in this deployment, and Cloudflare documents that
 * they do not overlap
 * (https://developers.cloudflare.com/workers/static-assets/headers/):
 *
 *   - Asset responses get their headers from `dist/_headers`, generated at build
 *     time by `vite.config.ts` from `src/worker/security-headers.ts`.
 *   - Responses built here get theirs from `API_SECURITY_HEADERS` in the same
 *     module. `_headers` is never applied to Worker-generated responses.
 */

import { API_SECURITY_HEADERS, BASE_SECURITY_HEADERS, IMMUTABLE_CACHE } from './security-headers';
import { handleFeedbackPost, type Env as FeedbackEnv } from './feedback';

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
 */
function withSecurityHeaders(response: Response, pathname: string): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(BASE_SECURITY_HEADERS)) headers.set(name, value);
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

    const response = await env.ASSETS.fetch(request);
    return withSecurityHeaders(response, pathname);
  },
};
