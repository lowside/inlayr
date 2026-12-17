# 0030 — Robots and sitemap

**Status:** implemented · **Horizon:** Beta polish

## Problem

`/robots.txt` and `/sitemap.xml` do not exist in the deploy, so both requests
fall through `assets.not_found_handling: "single-page-application"` and return
`index.html` with `200 text/html` (observed on production,
2026-12-16). Crawlers read HTML where the protocol requires plain text
(RFC 9309) and XML (Sitemaps 0.9); there is no crawl policy and no sitemap.

## Decision

Two static files ship from `public/` and are served as-is by the Workers
asset router — no Worker code, no routing change:

| File | Content |
|---|---|
| `public/robots.txt` | The neutral `User-agent: *` group: `Content-Signal: ai-train=no, search=yes, ai-input=no` (Cloudflare's mechanism, https://contentsignals.org/), `Allow: /`, `Disallow: /api/`. Per-agent groups decide the AI policy (owner, open question 20): search crawlers `OAI-SearchBot` and `Claude-SearchBot` get the same signals and rules as `*`; training crawlers `GPTBot`, `ClaudeBot` and `Google-Extended` get `Disallow: /` site-wide. `Sitemap: https://inlayr3d.com/sitemap.xml` references the published sitemap (see below). |
| `public/sitemap.xml` | Sitemaps 0.9 `urlset` with one `<url>`: the canonical app URL `https://inlayr3d.com/`. |

The app is a single page (`src/app/main.ts` registers no client-side routing;
the only documents are `/` itself), so public-page exclusions reduce to the
JSON API:

- `/api/feedback` and any other `/api/*` path answer JSON, never a crawlable
  document — the Worker answers 405/404 JSON for anything but a valid POST.
- Nothing else needs disallowing: `/assets/*`, `/licenses/` and `public/`
  files are the app's own content.

`robots.txt` references the published sitemap with
`Sitemap: https://inlayr3d.com/sitemap.xml` (owner requirement, 2026-12-16:
a sitemap is referenced from robots.txt whenever one exists — even with one
entry the declaration tells crawlers which host's file to trust). The pair is
kept in step by mirror comments in both files — adding a page means adding a
`<url>` entry to `public/sitemap.xml` in the same change.

RFC 9309 §2.4 permits UTF-8 comment lines; the policy statements
(`User-agent`, `Allow`, `Disallowed`) use only ASCII to stay on the safe side
of strict parsers.

The AI-crawler policy is the owner's (open question 20, answered
2026-12-16): **search bots may crawl; training bots may not**. That is why
`OAI-SearchBot` and `Claude-SearchBot` mirror the `*` group while `GPTBot`,
`ClaudeBot` and `Google-Extended` are `Disallow: /`. Current canonical agent
names are used; no legacy alias (e.g. `Claude-Web`) is listed because a
site-wide block is already expressed by its successor's group.

`Content-Signal` completes that policy (owner answered the same day): every
crawling group broadcasts `ai-train=no, search=yes, ai-input=no`, the
contentsignals.org "Allow Search Only" preset, so the signals and the
per-agent rules say the same thing. `test/served-files.test.ts` asserts the
exact triple on every group so it cannot drift.

## Acceptance criteria

- **AC1** — `public/robots.txt` served as `text/plain` at `/robots.txt`; unit
  tests pin `User-agent: *`, `Allow: /` and exactly one `Disallow: /api/`
  (`test/served-files.test.ts`).
- **AC1b** — AI policy as the owner decided (open question 20): search bots
  `OAI-SearchBot`/`Claude-SearchBot` get crawl with `/api/` excluded; training
  bots `GPTBot`/`ClaudeBot`/`Google-Extended` are `Disallow: /`.
- **AC1c** — Content-Signal as the owner decided (open question 20): every
  crawling group broadcasts exactly
  `Content-Signal: ai-train=no, search=yes, ai-input=no`.
- **AC2** — `public/sitemap.xml` served at `/sitemap.xml`; unit tests pin the
  0.9 namespace and its exact `<loc>` list (today: only
  `https://inlayr3d.com/`).
- **AC3** — `robots.txt` must carry exactly
  `Sitemap: https://inlayr3d.com/sitemap.xml`, pointing at the sitemap file
  the build actually publishes (`/sitemap.xml` on the production origin);
  the pair cannot drift apart in silence (`test/served-files.test.ts`).
- **AC4** — Both paths pass through `src/worker/index.ts` to the asset router
  unchanged (stub-ASSETS tests), so production serving with
  `run_worker_first: ["/api", "/api/*"]` needs no Worker change.
