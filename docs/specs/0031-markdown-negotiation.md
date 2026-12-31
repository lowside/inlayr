# 0031 — Markdown content negotiation for agents

**Status:** implemented · **Horizon:** Beta polish

## Problem

inlayr3d.com answers every request for `/` with the SPA document. An agent
(or any `text/markdown` consumer) that fetches the page receives a shell
whose body is one empty `#app` div — the document's meaning lives in its
`head` metadata and the client bundle, so the Markdown-representation
expectation of the Markdown-for-Agents ecosystem is unmet. Cloudflare ships
this as the paid Workers Markdown for Agents / `content_converter` setting;
the owner's brief is to provide the same negotiation app-side without that
paid service.

## Decision

The Worker negotiates the representation itself on `/` — no Cloudflare
premium setting is enabled anywhere in this change.

**Routing.** `wrangler.jsonc` adds `"/"` to `assets.run_worker_first`. Only
`/` (plus the existing `/api`) invokes the Worker; every other path stays on
the free asset router. A Worker-routed request is billed as a Worker
invocation, which is the entire ongoing cost of this feature; asset-router
requests remain free and unlimited.

**Negotiation** (`src/worker/negotiate.ts`, RFC 9110 §12.5.1 semantics,
scoped to the two representations the app serves):

- A range that names `text/markdown` elects the Markdown variant, with
  quality values deciding between named types and an equal-q tie between
  the two resolving to Markdown — an agent that named Markdown wants it.
- `text/html`, wildcards (`*/*`, `text/*`), absent or unrelated Accept
  headers all serve HTML: HTML is the default representation a wildcard
  stands for, so no request that did not name Markdown ever receives it.
- `q=0` on a named type excludes it; when every offered type is excluded
  (`text/html;q=0,text/markdown;q=0`) the Worker answers `406` with a JSON
  body. An Accept header naming nothing offered (e.g. `image/png`) serves
  the default HTML rather than 406, so pre-existing clients see no change.
- No Accept header serves HTML (§12.5.1: absent means "any acceptable").

**Markdown body** (`src/worker/markdown.ts` + `src/worker/site-text.ts`): the
Worker fetches the document from the `ASSETS` binding and renders two parts.

1. *Page metadata* — og title (falling back to `<title>`), `meta description`,
   canonical URL, og image, og description. This is deliberately *not* an
   HTML scraper of arbitrary markup: it reads named metadata fields and
   asserts them against the served document in tests, so an HTML restructure
   changes the output visibly.
2. *Site text* — the product/help content an agent actually needs (About,
   Quick start, Key concepts, Supported inputs, Limitations, Saving your
   work, Privacy). The rendered app is client-side, so this copy cannot be
   extracted from the served HTML; it is curated from the app's own
   user-facing copy — the Welcome, Help and Privacy dialogs in
   `src/app/template.ts` — in `site-text.ts`, never invented and never from
   developer docs. A sync test pins every section heading and a substantive
   anchor phrase per section against `template.ts` (the same contract
   `.agents/play-probes.sh` enforces for README phrases), and a vocabulary
   test rejects internal terms (specs, ADRs, tooling) from the site text, so
   the Markdown cannot drift from the app copy or leak internals.

A DOM conversion of the SPA body (turndown or similar) was rejected because
the body is an empty mount point — the conversion would produce an empty
page. The HTML parser is `@mixmark-io/domino` (Mozilla's domino,
BSD-2-Clause/MIT), a pure-JS DOM with no Node APIs, verified running under
the deployed Workers runtime via `wrangler dev`.

**Headers.** The Markdown response carries
`Content-Type: text/markdown; charset=utf-8`, the base security headers, and
`Cache-Control: no-store` (the body is derived per request; there is no ETag
to validate it with). Both variants carry `Vary: Accept` so every cache
between client and origin keys on the Accept header (RFC 9111 §7.1);
`withSecurityHeaders` adds it to pass-through responses too, so a cache
never sees one URL with and without it. Pass-through responses keep the
security headers the Worker re-applies, and `_headers` continues to apply to
`env.ASSETS.fetch` responses in the deployed runtime (verified against
`wrangler dev`: CSP and ETag survive the pass-through).

**API, assets, non-document paths**: untouched. `/api/*` answers JSON as
before; `/assets/*` and `public/` files never invoke the Worker. Conversion
is attempted only for the `/` document and only when the asset response is
`text/html`; anything else falls through to the asset response unchanged.

**`x-markdown-tokens`**: not emitted. The header is only useful if the token
count is real, and an in-Worker approximation would be neither accurate to
any consumer's tokenizer nor testable against one. Omission is the honest
option; adding it later is one header line once a tokenizer exists.

## Acceptance criteria

- **AC1** — `GET /` with a browser Accept (`text/html,…`) returns the HTML
  document unchanged with `Vary: Accept` and the security headers
  (`test/markdown-negotiation.test.ts`).
- **AC2** — `GET /` with `text/markdown` in the Accept (named, and not
  `q=0`) returns `200`, `Content-Type: text/markdown; charset=utf-8`,
  `Vary: Accept`, and a body whose metadata part is rendered from the served
  document: the og title/`<title>`, the meta description, the canonical URL —
  asserted against the built `dist/index.html` (or the source with Vite's
  `%VITE_SITE_URL%` substitution applied), not a fixture.
- **AC2b** — the Markdown body carries meaningful product content, not
  metadata alone: the site-text sections (About inlayr, Quick start, Key
  concepts, Supported inputs, Limitations, Saving your work, Privacy) appear
  in the output, after the metadata. `test/markdown-negotiation.test.ts`
  pins each section's heading and an anchor phrase against
  `src/app/template.ts`, and rejects developer-internal vocabulary from the
  site text.
- **AC3** — q-values are honored: higher-q named types win; an equal-q tie
  between `text/html` and `text/markdown` resolves to Markdown; wildcards
  elect HTML only; malformed Accept parts are ignored, not fatal.
- **AC4** — `q=0` on every offered type answers `406` with a JSON error
  body; `q=0` on Markdown alone with HTML acceptable serves HTML.
- **AC5** — `/api/*`, `/assets/*` and unknown non-document paths never
  return Markdown, and `/api/*` responses keep their JSON 404/405 behaviour
  with no `Vary` change relative to today's headers.
- **AC6** — If the asset document does not convert (not `text/html`, or a
  document with neither title nor description), the Worker falls back to the
  HTML asset response rather than erroring.
- **AC7** — The Workers runtime serves both variants correctly end to end:
  verified against `wrangler dev` with the built `dist/` — browser Accept
  → HTML with CSP/ETag intact and `Vary: Accept`; agent Accept →
  `text/markdown; charset=utf-8` body.
- **AC8** — No Cloudflare paid Markdown setting (`content_converter` or
  otherwise) appears in `wrangler.jsonc` or the deploy configuration.

## Non-goals

- Markdown for routes other than `/` — the app is a single page; the SPA
  fallback for unmatched paths is not a document an agent fetches.
- `x-markdown-tokens` (see Decision).
- Server-side rendering of the app itself; the variant is metadata-derived
  by design, and a rendered-HTML converter would be the brittle scraper
  this spec avoids.
