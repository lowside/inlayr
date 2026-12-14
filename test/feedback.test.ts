/**
 * Unit tests for functions/api/feedback.ts
 *
 * Uses a manual mock for fetch (injected via globalThis.fetch) so the test
 * suite needs no network access and no browser.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onRequestPost } from '../functions/api/feedback';

// --- helpers ----------------------------------------------------------

const env = {
  TURNSTILE_SECRET: 'test-secret',
  GITHUB_TOKEN: 'test-token',
};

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

describe('onRequestPost', () => {
  let origFetch: typeof globalThis.fetch;
  beforeEach(() => { origFetch = globalThis.fetch; });
  afterEach(() => { globalThis.fetch = origFetch; });

  it('creates a GitHub issue on success', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, body: { success: true } },
      { ok: true, status: 201, body: { number: 42, html_url: 'https://github.com/lowside/inlayr/issues/42' } },
    ]);
    const res = await onRequestPost({ request: makeRequest(validBody), env });
    expect(res.status).toBe(201);
    const rawData: unknown = await res.json();
    expect(rawData && typeof rawData === 'object' && 'ok' in rawData
      ? rawData.ok : undefined).toBe(true);
    expect(rawData && typeof rawData === 'object' && 'issue' in rawData
      ? rawData.issue : undefined).toBe(42);
  });

  it('returns 400 for invalid JSON', async () => {
    const req = new Request('http://localhost/api/feedback', { method: 'POST', body: 'not-json' });
    const res = await onRequestPost({ request: req, env });
    expect(res.status).toBe(400);
  });

  it('returns 400 when message is missing', async () => {
    const res = await onRequestPost({ request: makeRequest({ category: 'bug', turnstileToken: 'x' }), env });
    expect(res.status).toBe(400);
  });

  it('returns 400 for invalid category', async () => {
    const res = await onRequestPost({ request: makeRequest({ ...validBody, category: 'invalid' }), env });
    expect(res.status).toBe(400);
  });

  it('returns 403 when Turnstile fails', async () => {
    globalThis.fetch = mockFetch([{ ok: true, body: { success: false } }]);
    const res = await onRequestPost({ request: makeRequest(validBody), env });
    expect(res.status).toBe(403);
  });

  it('returns 502 when GitHub API fails', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, body: { success: true } },
      { ok: false, status: 422, body: { message: 'Validation Failed' } },
    ]);
    const res = await onRequestPost({ request: makeRequest(validBody), env });
    expect(res.status).toBe(502);
  });

  it('returns 400 for oversize body (content-length header)', async () => {
    const res = await onRequestPost({ request: makeRequest(validBody, 100_000), env });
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
    await onRequestPost({ request: makeRequest({ ...validBody, message: longMessage }), env });
    const parsed: unknown = JSON.parse(capturedBody);
    // The issue body should contain the truncated message (4000 chars + ellipsis)
    const issueBody = parsed && typeof parsed === 'object' && 'body' in parsed && typeof parsed.body === 'string'
      ? parsed.body : '';
    expect(issueBody.length).toBeLessThan(longMessage.length);
  });

  it('blocks honeypot requests', async () => {
    const res = await onRequestPost({ request: makeRequest({ ...validBody, website: 'spam' }), env });
    expect(res.status).toBe(400);
  });

  it('skips Turnstile when secret not configured', async () => {
    globalThis.fetch = mockFetch([
      { ok: true, status: 201, body: { number: 1, html_url: 'x' } },
    ]);
    const noSecret = { GITHUB_TOKEN: 'test-token' };
    const res = await onRequestPost({ request: makeRequest(validBody), env: noSecret });
    expect(res.status).toBe(201);
  });

  it('returns 503 when GitHub token not configured', async () => {
    // Turnstile passes, no GitHub token
    globalThis.fetch = mockFetch([{ ok: true, body: { success: true } }]);
    const noGh = { TURNSTILE_SECRET: 'secret' };
    const res = await onRequestPost({ request: makeRequest(validBody), env: noGh });
    expect(res.status).toBe(503);
  });
});
