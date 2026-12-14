/**
 * POST /api/feedback — creates a GitHub issue from the in-app feedback form.
 *
 * Verifies a Turnstile token, enforces body-size and honeypot, then creates a
 * GitHub issue in lowside/inlayr labelled "beta-feedback".
 *
 * Runtime secrets (Workers → Settings → Variables and Secrets, i.e. `wrangler
 * secret put`; never `VITE_*`, which would be inlined into the public bundle):
 *   TURNSTILE_SECRET   — Turnstile secret key (required in production)
 *   GITHUB_TOKEN       — Fine-grained PAT with Issues read/write on lowside/inlayr
 *
 * Status contract (kept from the Cloudflare Pages implementation):
 *   201 {ok, issue, url} · 400 {error} · 403 {error} · 502 {error} · 503 {error}
 */

import { API_SECURITY_HEADERS } from './security-headers';

export interface Env {
  TURNSTILE_SECRET?: string;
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
const MAX_MESSAGE = 4000;
const MAX_CONTACT = 200;
const MAX_DIAGNOSTICS = 4000;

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
    const verify = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        body: `secret=${encodeURIComponent(env.TURNSTILE_SECRET)}&response=${encodeURIComponent(body.turnstileToken)}`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      },
    );
    const rawVerify: unknown = await verify.json();
    const tsSuccess = rawVerify && typeof rawVerify === 'object' && 'success' in rawVerify
      && rawVerify.success === true;
    if (!tsSuccess) return json({ error: 'CAPTCHA verification failed' }, 403);
  }

  if (!env.GITHUB_TOKEN) {
    return json({ error: 'Feedback endpoint not configured' }, 503);
  }

  // Build issue title and body.
  const categoryLabel = body.category === 'bug' ? '🐛 Bug' : body.category === 'idea' ? '💡 Idea' : '❓ Question';
  const firstLine = message.split('\n')[0]!.slice(0, 100);
  const issueTitle = `[${categoryLabel}] ${firstLine}`;

  const contactBlock = contact ? `\n**Contact:** ${contact}\n` : '';
  const diagnosticsBlock = diagnostics
    ? `\n<details>\n<summary>Diagnostics</summary>\n\n\`\`\`\n${diagnostics}\n\`\`\`\n</details>\n`
    : '';
  const issueBody = `${message}\n${contactBlock}${diagnosticsBlock}\n---\n*Submitted via inlayr beta feedback form.*`;

  const ghRes = await fetch('https://api.github.com/repos/lowside/inlayr/issues', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${env.GITHUB_TOKEN}`,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify({
      title: issueTitle,
      body: issueBody,
      labels: ['beta-feedback'],
    }),
  });

  if (!ghRes.ok) {
    const err = await ghRes.text();
    console.error('GitHub issue creation failed:', ghRes.status, err);
    return json({ error: 'Failed to create issue' }, 502);
  }

  const rawIssue: unknown = await ghRes.json();
  const issueNum = rawIssue && typeof rawIssue === 'object' && 'number' in rawIssue
    && typeof rawIssue.number === 'number' ? rawIssue.number : 0;
  const issueUrl = rawIssue && typeof rawIssue === 'object' && 'html_url' in rawIssue
    && typeof rawIssue.html_url === 'string' ? rawIssue.html_url : '';
  return json({ ok: true, issue: issueNum, url: issueUrl }, 201);
}
