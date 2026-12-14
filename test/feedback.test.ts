/**
 * Unit tests for the feedback route in src/worker/index.ts.
 *
 * The Worker's own `fetch` handler is exercised end to end — routing included —
 * with a stub `ASSETS` binding. `globalThis.fetch` is mocked so the suite needs
 * no network access and no browser.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import worker, { type Env } from '../src/worker/index';

// --- helpers ----------------------------------------------------------

const secrets = {
  TURNSTILE_SECRET: 'test-secret',
  GITHUB_TOKEN: 'test-token',
};

/** Stub `ASSETS` binding; records the requests the Worker passed through. */
function makeEnv(overrides: Partial<Env> = {}): Env & { passedThrough: Request[] } {
  const passedThrough: Request[] = [];
  const env = {
    ...secrets,
    ASSETS: {
      fetch: async (request: Request) => {
        passedThrough.push(request);
        return new Response('asset:' + new URL(request.url).pathname, {
          headers: { 'Content-Type': 'text/html' },
        });
      },
    },
    ...overrides,
    passedThrough,
  };
  return env as Env & { passedThrough: Request[] };
}

function makeRequest(body: unknown, contentLength?: number): Request {
  const json = JSON.stringify(body);
  return new Request('http://localhost/api/feedback', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(contentLength !== undefined ? { 'Content-Length': String(contentLength) } : {}),
    },
    body: json,
  });
}

function mockFetch(responses: Array<{ ok: boolean; status?: number; body: unknown }>) {
  let call = 0;
  return vi.fn(async () => {
    const r = responses[call++] ?? responses.at(-1)!;
    return {
      ok: r.ok,
      status: r.status ?? (r.ok ? 200 : 400),
      json: async () => r.body,
      text: async () => JSON.stringify(r.body),
    } as unknown as Response;
  });
}

const validBody = {
  message: 'Test feedback message',
  category: 'bug',
  turnstileToken: 'valid-token',
};

// --- tests ----------------------------------------------------------

describe('POST /api/feedback', () => {
  let origFetch: typeof globalThis.fetch;
  beforeEach(() => { origFetch = globalThis.fetch; });
  afterEach(() => { globalThis.fetch = origFetch; });

  it('creates a GitHub issue on success', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, body: { success: true } },
      { ok: true, status: 201, body: { number: 42, html_url: 'https://github.com/lowside/inlayr/issues/42' } },
    ]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(201);
    const rawData: unknown = await res.json();
    expect(rawData && typeof rawData === 'object' && 'ok' in rawData
      ? rawData.ok : undefined).toBe(true);
    expect(rawData && typeof rawData === 'object' && 'issue' in rawData
      ? rawData.issue : undefined).toBe(42);
  });

  it('returns 400 for invalid JSON', async () => {
    const req = new Request('http://localhost/api/feedback', { method: 'POST', body: 'not-json' });
    const res = await worker.fetch(req, makeEnv());
    expect(res.status).toBe(400);
  });

  it('returns 400 when message is missing', async () => {
    const res = await worker.fetch(makeRequest({ category: 'bug', turnstileToken: 'x' }), makeEnv());
    expect(res.status).toBe(400);
  });

  it('returns 400 for invalid category', async () => {
    const res = await worker.fetch(makeRequest({ ...validBody, category: 'invalid' }), makeEnv());
    expect(res.status).toBe(400);
  });

  it('returns 403 when Turnstile fails', async () => {
    globalThis.fetch = mockFetch([{ ok: true, body: { success: false } }]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(403);
  });

  it('returns 502 when GitHub API fails', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, body: { success: true } },
      { ok: false, status: 422, body: { message: 'Validation Failed' } },
    ]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(502);
  });

  it('returns 400 for oversize body (content-length header)', async () => {
    const res = await worker.fetch(makeRequest(validBody, 100_000), makeEnv());
    expect(res.status).toBe(400);
  });

  it('truncates long message to 4000 chars', async () => {
    const longMessage = 'a'.repeat(5000);
    let capturedBody = '';
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (typeof url === 'string' && url.includes('github')) {
        capturedBody = typeof init?.body === 'string' ? init.body : '';
        return { ok: true, status: 201, json: async () => ({ number: 1, html_url: 'x' }), text: async () => '' } as unknown as Response;
      }
      return { ok: true, json: async () => ({ success: true }), text: async () => '' } as unknown as Response;
    }) as typeof fetch;
    await worker.fetch(makeRequest({ ...validBody, message: longMessage }), makeEnv());
    const parsed: unknown = JSON.parse(capturedBody);
    // The issue body should contain the truncated message (4000 chars + ellipsis)
    const issueBody = parsed && typeof parsed === 'object' && 'body' in parsed && typeof parsed.body === 'string'
      ? parsed.body : '';
    expect(issueBody.length).toBeLessThan(longMessage.length);
  });

  it('blocks honeypot requests', async () => {
    const res = await worker.fetch(makeRequest({ ...validBody, website: 'spam' }), makeEnv());
    expect(res.status).toBe(400);
  });

  it('skips Turnstile when secret not configured', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, status: 201, body: { number: 1, html_url: 'x' } },
    ]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv({ TURNSTILE_SECRET: undefined }));
    expect(res.status).toBe(201);
  });

  it('returns 503 when GitHub token not configured', async () => {
    // Turnstile passes, no GitHub token
    globalThis.fetch = mockFetch([{ ok: true, body: { success: true } }]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv({ GITHUB_TOKEN: undefined }));
    expect(res.status).toBe(503);
  });

  it('answers non-POST with 405 and never creates an issue', async () => {
    globalThis.fetch = mockFetch([{ ok: true, body: { number: 1, html_url: 'x' } }]);
    const env = makeEnv();
    const res = await worker.fetch(new Request('http://localhost/api/feedback'), env);
    expect(res.status).toBe(405);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    // The feedback path is owned by the Worker: it must not fall through to assets.
    expect(env.passedThrough).toHaveLength(0);
  });

  it('sets the API security headers on its own responses', async () => {
    globalThis.fetch = mockFetch([{ ok: false, status: 500, body: {} }]);
    const env = makeEnv({ GITHUB_TOKEN: undefined, TURNSTILE_SECRET: undefined });
    const res = await worker.fetch(makeRequest(validBody), env);
    expect(res.status).toBe(503);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Content-Type')).toBe('application/json');
  });
});

describe('static-asset pass-through', () => {
  it('answers unknown /api paths with JSON 404 instead of the SPA shell', async () => {
    const env = makeEnv();
    const res = await worker.fetch(new Request('http://localhost/api/other'), env);
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type')).toBe('application/json');
    expect(env.passedThrough).toHaveLength(0);
  });

  it('passes /api-adjacent page paths through to assets', async () => {
    const env = makeEnv();
    await worker.fetch(new Request('http://localhost/apixyz'), env);
    expect(env.passedThrough).toHaveLength(1);
  });

  it('serves non-API requests from the ASSETS binding', async () => {
    const env = makeEnv();
    const res = await worker.fetch(new Request('http://localhost/some/deep/route'), env);
    expect(await res.text()).toBe('asset:/some/deep/route');
    expect(env.passedThrough).toHaveLength(1);
  });

  it('keeps the base headers on asset responses but leaves HTML uncached', async () => {
    const res = await worker.fetch(new Request('http://localhost/'), makeEnv());
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('Cache-Control')).toBeNull();
  });

  it('applies immutable caching to hashed asset paths', async () => {
    const res = await worker.fetch(new Request('http://localhost/assets/index-abc123.js'), makeEnv());
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
  });
});
