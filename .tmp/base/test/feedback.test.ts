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
  TURNSTILE_HOSTNAMES: 'inlayr3d.com',
  GITHUB_TOKEN: 'test-token',
};

/**
 * A siteverify response that passes every check: `success`, the expected
 * `action`, and an allowlisted `hostname`.
 */
const tsOk = { success: true, action: 'feedback', hostname: 'inlayr3d.com' };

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

function makeRequest(
  body: unknown,
  contentLength?: number,
  headers: Record<string, string> = {},
): Request {
  const json = JSON.stringify(body);
  return new Request('http://localhost/api/feedback', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(contentLength !== undefined ? { 'Content-Length': String(contentLength) } : {}),
      ...headers,
    },
    body: json,
  });
}

function mockFetch(
  responses: Array<{ ok: boolean; status?: number; body: unknown; headers?: Record<string, string> }>,
) {
  let call = 0;
  return vi.fn(async () => {
    const r = responses[call++] ?? responses.at(-1)!;
    return {
      ok: r.ok,
      status: r.status ?? (r.ok ? 200 : 400),
      headers: new Headers(r.headers ?? {}),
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
      { ok: true, body: tsOk },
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

  it.each([
    ['bug', 'bug'],
    ['idea', 'enhancement'],
    ['question', 'question'],
  ] as const)('labels the issue %s -> %s', async (category, expectedLabel) => {
    let sentBody = '';
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('siteverify')) {
        return { ok: true, status: 200, json: async () => tsOk, text: async () => '' } as unknown as Response;
      }
      sentBody = typeof init?.body === 'string' ? init.body : '';
      return {
        ok: true,
        status: 201,
        json: async () => ({ number: 5, html_url: 'u' }),
        text: async () => '',
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const res = await worker.fetch(makeRequest({ ...validBody, category }), makeEnv());
    expect(res.status).toBe(201);

    const parsed: unknown = JSON.parse(sentBody);
    const labels = parsed && typeof parsed === 'object' && 'labels' in parsed
      ? parsed.labels : undefined;
    expect(labels).toEqual([expectedLabel]);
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

  it('returns 403 when the siteverify hostname is not allowlisted', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, body: { ...tsOk, hostname: 'evil.example' } },
    ]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(403);
    // Rejected before the GitHub call: only siteverify was attempted.
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('returns 403 when the siteverify action does not match', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, body: { ...tsOk, action: 'login' } },
    ]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(403);
  });

  it('returns 403 when a response omits the action or hostname', async () => {
    globalThis.fetch = mockFetch([{ ok: true, body: { success: true } }]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(403);
  });

  it('accepts a non-default TURNSTILE_ACTION when it matches', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, body: { ...tsOk, action: 'beta' } },
      { ok: true, status: 201, body: { number: 7, html_url: 'u' } },
    ]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv({ TURNSTILE_ACTION: 'beta' }));
    expect(res.status).toBe(201);
  });

  it('fails closed when TURNSTILE_HOSTNAMES is unset and a secret is configured', async () => {
    const fetchSpy = mockFetch([
      { ok: true, body: tsOk },
      { ok: true, status: 201, body: { number: 1, html_url: 'x' } },
    ]);
    globalThis.fetch = fetchSpy;
    const env = makeEnv({ TURNSTILE_HOSTNAMES: undefined });
    const res = await worker.fetch(makeRequest(validBody), env);
    expect(res.status).toBe(403);
    // Fail closed means no siteverify round trip at all.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('allows a comma-separated hostname allowlist including dev hosts', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, body: { ...tsOk, hostname: 'localhost' } },
      { ok: true, status: 201, body: { number: 9, html_url: 'u' } },
    ]);
    const res = await worker.fetch(
      makeRequest(validBody),
      makeEnv({ TURNSTILE_HOSTNAMES: 'inlayr3d.com, localhost' }),
    );
    expect(res.status).toBe(201);
  });

  it('returns 403 (not 500) when siteverify throws', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('network down');
    }) as unknown as typeof fetch;
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(403);
  });

  it('returns 403 when siteverify times out', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    }) as unknown as typeof fetch;
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(403);
  });

  it('returns 403 when siteverify returns non-JSON', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
      text: async () => 'bad gateway',
    })) as unknown as typeof fetch;
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(403);
  });

  it('sends secret, response, remoteip and a timeout signal to siteverify', async () => {
    let sentUrl = '';
    let sentBody = '';
    let sentSignal: AbortSignal | null | undefined;
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('siteverify')) {
        sentUrl = url;
        sentBody = typeof init?.body === 'string' ? init.body : String(init?.body);
        sentSignal = init?.signal;
        return { ok: true, status: 200, json: async () => tsOk, text: async () => '' } as unknown as Response;
      }
      return { ok: true, status: 201, json: async () => ({ number: 1, html_url: 'u' }), text: async () => '' } as unknown as Response;
    }) as unknown as typeof fetch;

    const res = await worker.fetch(
      makeRequest(validBody, undefined, { 'CF-Connecting-IP': '203.0.113.7' }),
      makeEnv(),
    );
    expect(res.status).toBe(201);
    expect(sentUrl).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const params = new URLSearchParams(sentBody);
    expect(params.get('secret')).toBe('test-secret');
    expect(params.get('response')).toBe('valid-token');
    expect(params.get('remoteip')).toBe('203.0.113.7');
    expect(sentSignal).toBeInstanceOf(AbortSignal);
  });

  it('falls back to the first X-Forwarded-For address for remoteip', async () => {
    let sentBody = '';
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('siteverify')) {
        sentBody = typeof init?.body === 'string' ? init.body : String(init?.body);
        expect(init?.headers).toMatchObject({ 'Content-Type': 'application/x-www-form-urlencoded' });
        return { ok: true, status: 200, json: async () => tsOk, text: async () => '' } as unknown as Response;
      }
      return { ok: true, status: 201, json: async () => ({ number: 1, html_url: 'u' }), text: async () => '' } as unknown as Response;
    }) as unknown as typeof fetch;

    const res = await worker.fetch(
      makeRequest(validBody, undefined, { 'X-Forwarded-For': '198.51.100.4, 10.0.0.1' }),
      makeEnv(),
    );
    expect(res.status).toBe(201);
    expect(new URLSearchParams(sentBody).get('remoteip')).toBe('198.51.100.4');
  });

  it('returns 502 when GitHub API fails', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, body: tsOk },
      { ok: false, status: 422, body: { message: 'Validation Failed' } },
    ]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'Feedback is temporarily unavailable' });
  });

  it('sends a User-Agent to the GitHub API', async () => {
    // GitHub answers 403 "Request forbidden by administrative rules" to any
    // request without this header, so its absence fails every submission.
    let ghHeaders: HeadersInit | undefined;
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('siteverify')) {
        return { ok: true, status: 200, json: async () => tsOk, text: async () => '' } as unknown as Response;
      }
      ghHeaders = init?.headers;
      return {
        ok: true,
        status: 201,
        json: async () => ({ number: 1, html_url: 'u' }),
        text: async () => '',
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(201);
    const sent = new Headers(ghHeaders);
    expect(sent.get('User-Agent')).toContain('inlayr');
    expect(sent.get('Authorization')).toBe('Bearer test-token');
  });

  it.each([401, 403, 404])('returns 503 (not 502) when GitHub answers %i', async (status) => {
    globalThis.fetch = mockFetch([
      { ok: true, body: tsOk },
      { ok: false, status, body: { message: 'nope' } },
    ]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'Feedback is temporarily unavailable' });
  });

  it('keeps 403 rate-limit responses as 502, not a config error', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, body: tsOk },
      {
        ok: false,
        status: 403,
        body: { message: 'API rate limit exceeded' },
        headers: { 'x-ratelimit-remaining': '0' },
      },
    ]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv());
    expect(res.status).toBe(502);
  });

  it('returns 502 when the GitHub request itself throws', async () => {
    let call = 0;
    globalThis.fetch = vi.fn(async () => {
      if (call++ === 0) {
        return { ok: true, status: 200, json: async () => tsOk, text: async () => '' } as unknown as Response;
      }
      throw new TypeError('network down');
    }) as unknown as typeof fetch;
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
      return { ok: true, json: async () => tsOk, text: async () => '' } as unknown as Response;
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
    globalThis.fetch = mockFetch([{ ok: true, body: tsOk }]);
    const res = await worker.fetch(makeRequest(validBody), makeEnv({ GITHUB_TOKEN: undefined }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'Feedback is temporarily unavailable' });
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
