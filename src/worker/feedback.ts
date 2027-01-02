/**
 * POST /api/feedback — creates a GitHub issue from the in-app feedback form.
 *
 * Verifies a Turnstile token, enforces body-size and honeypot, then creates a
 * GitHub issue in lowside/inlayr labelled by category — `bug` for Bug,
 * `enhancement` for Idea, `question` for Question (those labels pre-exist on
 * the repo; nothing here creates them).
 *
 * Runtime secrets (Workers → Settings → Variables and Secrets, i.e. `wrangler
 * secret put`; never `VITE_*`, which would be inlined into the public bundle):
 *   TURNSTILE_SECRET     — Turnstile secret key (required in production)
 *   TURNSTILE_ACTION     — expected widget action (default "feedback")
 *   TURNSTILE_HOSTNAMES  — comma-separated allowlist of hostnames the widget may
 *                          be solved on (required whenever the secret is set)
 *   GITHUB_TOKEN         — Fine-grained PAT with Issues read/write on lowside/inlayr
 *
 * Status contract (kept from the Cloudflare Pages implementation):
 *   201 {ok, issue, url} · 400 {error} · 403 {error} · 502 {error} · 503 {error}
 *
 * 502 means GitHub itself failed; 503 means this endpoint is misconfigured or
 * the token is not accepted. `GITHUB_TOKEN` unset, or GitHub answering 401/403/
 * 404, both land on 503 so the UI shows the same "Copy report" advice.
 *
 * Turnstile verification follows Cloudflare's canonical pattern
 * (https://developers.cloudflare.com/turnstile/get-started/server-side-validation/):
 * a siteverify response is only accepted when `success` is true, the `action`
 * matches this form, and the `hostname` is in the allowlist. Tokens solved on
 * another site (or through another widget action) are therefore useless here.
 * A secret without an allowlist fails closed: misconfiguration must not open the
 * endpoint.
 */

import { API_SECURITY_HEADERS } from './security-headers';

export interface Env {
  TURNSTILE_SECRET?: string;
  /** Expected Turnstile widget action. Defaults to {@link DEFAULT_TURNSTILE_ACTION}. */
  TURNSTILE_ACTION?: string;
  /** Comma-separated allowlist of hostnames the token may have been solved on. */
  TURNSTILE_HOSTNAMES?: string;
  GITHUB_TOKEN?: string;
}

interface FeedbackBody {
  message: string;
  category: 'bug' | 'idea' | 'question';
  contact?: string;
  diagnostics?: string;
  turnstileToken?: string;
  /** Honeypot — must be absent or empty */
  website?: string;
}

const MAX_BODY_BYTES = 32_768; // 32 KB hard limit
const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const GITHUB_ISSUES_URL = 'https://api.github.com/repos/lowside/inlayr/issues';
/**
 * GitHub's REST API rejects any request without a `User-Agent` with
 * `403 Request forbidden by administrative rules`, whatever the credentials.
 * The Workers runtime does not add one to outbound requests, so it is set here
 * explicitly; leaving it off made every submission fail with a 502.
 */
const GITHUB_USER_AGENT = 'inlayr-feedback (+https://github.com/lowside/inlayr)';
const GITHUB_TIMEOUT_MS = 10_000;
const SITEVERIFY_TIMEOUT_MS = 10_000;
const MAX_MESSAGE = 4000;
const MAX_CONTACT = 200;
const MAX_DIAGNOSTICS = 4000;

/** GitHub label applied per category. These three labels already exist on the repo. */
const CATEGORY_LABELS: Record<FeedbackBody['category'], string> = {
  bug: 'bug',
  idea: 'enhancement',
  question: 'question',
};

/** Action rendered into the widget by the client (src/app/feedback-form.ts). */
export const DEFAULT_TURNSTILE_ACTION = 'feedback';

function truncate(s: string | undefined, max: number): string {
  if (!s) return '';
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...API_SECURITY_HEADERS, 'Content-Type': 'application/json' },
  });
}

/** Parses `TURNSTILE_HOSTNAMES`; empty entries dropped, names lowercased. */
function allowlist(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** Client address for siteverify's `remoteip`. */
function clientIp(request: Request): string | undefined {
  const cf = request.headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf;
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || undefined;
}

/**
 * Calls siteverify and applies the three checks. Any transport failure, timeout,
 * or malformed response is a verification failure (403), never a 5xx.
 */
async function verifyTurnstile(
  request: Request,
  env: Env,
  token: string,
): Promise<boolean> {
  const expectedAction = env.TURNSTILE_ACTION?.trim() || DEFAULT_TURNSTILE_ACTION;
  const hostnames = allowlist(env.TURNSTILE_HOSTNAMES);
  // Fail closed: a secret with no allowlist cannot validate anything.
  if (hostnames.size === 0) {
    console.error('TURNSTILE_HOSTNAMES is unset; rejecting all Turnstile tokens');
    return false;
  }

  const form = new URLSearchParams({
    secret: env.TURNSTILE_SECRET!,
    response: token,
  });
  const ip = clientIp(request);
  if (ip) form.set('remoteip', ip);

  let raw: unknown;
  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      body: form,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
    raw = await res.json();
  } catch (err) {
    console.error('Turnstile siteverify request failed:', err instanceof Error ? err.message : err);
    return false;
  }

  if (!raw || typeof raw !== 'object') return false;
  const result = raw as { success?: unknown; action?: unknown; hostname?: unknown };
  if (result.success !== true) return false;
  // A token solved with another action (or on another hostname) is not ours.
  if (result.action !== expectedAction) return false;
  const hostname = typeof result.hostname === 'string' ? result.hostname.toLowerCase() : '';
  return hostnames.has(hostname);
}

/** Handles the feedback POST. The caller has already matched the path and method. */
export async function handleFeedbackPost(request: Request, env: Env): Promise<Response> {
  // Body-size cap: reject before parsing to avoid memory abuse.
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return json({ error: 'Request too large' }, 400);
  }

  let body: FeedbackBody;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json({ error: 'Request too large' }, 400);
    body = JSON.parse(text) as FeedbackBody;
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  // Honeypot: bots fill in the hidden "website" field.
  if (body.website) return json({ error: 'Invalid request' }, 400);

  // Validate required fields.
  const message = truncate(body.message, MAX_MESSAGE).trim();
  if (!message) return json({ error: 'message is required' }, 400);
  if (!['bug', 'idea', 'question'].includes(body.category)) {
    return json({ error: 'Invalid category' }, 400);
  }

  const contact = truncate(body.contact, MAX_CONTACT);
  const diagnostics = truncate(body.diagnostics, MAX_DIAGNOSTICS);

  // Turnstile verification (skip if secret not configured, e.g. dev mode).
  if (env.TURNSTILE_SECRET) {
    if (!body.turnstileToken) return json({ error: 'Missing CAPTCHA token' }, 400);
    if (!(await verifyTurnstile(request, env, body.turnstileToken))) {
      return json({ error: 'CAPTCHA verification failed' }, 403);
    }
  }

  if (!env.GITHUB_TOKEN) {
    console.error('Feedback endpoint not configured: GITHUB_TOKEN is unset');
    return json({ error: 'Feedback is temporarily unavailable' }, 503);
  }

  // Build issue title and body.
  const categoryLabel = body.category === 'bug' ? '🐛 Bug' : body.category === 'idea' ? '💡 Idea' : '❓ Question';
  const issueLabel = CATEGORY_LABELS[body.category];
  const firstLine = message.split('\n')[0]!.slice(0, 100);
  const issueTitle = `[${categoryLabel}] ${firstLine}`;

  const contactBlock = contact ? `\n**Contact:** ${contact}\n` : '';
  const diagnosticsBlock = diagnostics
    ? `\n<details>\n<summary>Diagnostics</summary>\n\n\`\`\`\n${diagnostics}\n\`\`\`\n</details>\n`
    : '';
  const issueBody = `${message}\n${contactBlock}${diagnosticsBlock}\n---\n*Submitted via inlayr beta feedback form.*`;

  let ghRes: Response;
  try {
    ghRes = await fetch(GITHUB_ISSUES_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${env.GITHUB_TOKEN}`,
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': GITHUB_USER_AGENT,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({
        title: issueTitle,
        body: issueBody,
        labels: [issueLabel],
      }),
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
  } catch (err) {
    console.error('GitHub issue request failed:', err instanceof Error ? err.message : err);
    return json({ error: 'Feedback is temporarily unavailable' }, 502);
  }

  if (!ghRes.ok) {
    let err = '';
    try {
      err = await ghRes.text();
    } catch {
      err = '(unreadable body)';
    }
    console.error('GitHub issue creation failed:', ghRes.status, err);
    // Credential and repository-access faults are the operator's to fix (expired
    // token, missing Issues permission, wrong repo), so they answer 503 like an
    // unset token and the UI shows its "Copy report" advice. Everything else is
    // a transient upstream failure: 502. GitHub overloads 403 for both, so a
    // spent rate-limit budget stays a 502 rather than posing as misconfiguration.
    const rateLimited = ghRes.status === 429
      || ghRes.headers.get('x-ratelimit-remaining') === '0'
      || /rate limit/i.test(err);
    if (!rateLimited && (ghRes.status === 401 || ghRes.status === 403 || ghRes.status === 404)) {
      return json({ error: 'Feedback is temporarily unavailable' }, 503);
    }
    return json({ error: 'Feedback is temporarily unavailable' }, 502);
  }

  const rawIssue: unknown = await ghRes.json();
  const issueNum = rawIssue && typeof rawIssue === 'object' && 'number' in rawIssue
    && typeof rawIssue.number === 'number' ? rawIssue.number : 0;
  const issueUrl = rawIssue && typeof rawIssue === 'object' && 'html_url' in rawIssue
    && typeof rawIssue.html_url === 'string' ? rawIssue.html_url : '';
  return json({ ok: true, issue: issueNum, url: issueUrl }, 201);
}
