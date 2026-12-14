# 0019 — Help, Footer, and Feedback

**Status:** implemented · **Horizon:** Beta polish

## Story

As a beta user, I want quick access to help, feedback, and legal information
without leaving the app, so I can get oriented and report issues easily.

## Footer

A slim `<footer class="sidebar-footer">` is pinned to the bottom of the sidebar,
below the export section, always visible at 1280×900. Contains:

- **Beta** badge (yellow on lime)
- **Version string**: `v<package.version> (<git-short-sha>, <build-date>)`,
  injected at build time via Vite `define` (`__APP_VERSION__`, `__GIT_SHA__`,
  `__BUILD_DATE__`). Git SHA falls back to `WORKERS_CI_COMMIT_SHA` env then `'dev'`.
- **Links**: Help · Feedback · Privacy · Licenses (`/licenses/`)
- **SHOW_SOURCE_LINK**: driven by `VITE_SHOW_SOURCE_LINK` env (default `false`);
  when `true`, a "Source" link to `https://github.com/lowside/inlayr` appears for
  AGPL-3.0 § 13 network-use compliance.

## Help dialog

Native `<dialog id="help">` opened with `showModal()`. Keyboard Esc closes it
natively; the ✕ button also closes it; focus returns to the trigger button.

Content:
1. **Quick start** (5 steps): Load model → Pick face → Load artwork → Place and set depth → Generate + Export
2. **Key concepts**: Faces, Colour groups, Depth inward/outward, Clearance, One body per group
3. **Supported inputs**: STL, 3MF, SVG (with notes on `<text>` limitation)
4. **Limitations**: SVG features not supported, vectorizer.ai Fill gaps warning
5. **Keyboard shortcuts** table (all shortcuts from the codebase)
6. Footer links to Feedback and Privacy

Also contains a "▶ Load example" inline button.

## Feedback form

`<dialog id="feedback">` with:
- Message `<textarea>` (required, max 4000 chars with live counter)
- Category radio: Bug · Idea · Question
- Contact field (optional)
- **Include diagnostics** checkbox (ON by default): captures version, commit, build
  date, user agent, viewport, WebGL2/WASM flags, model/artwork names and group
  count — never file contents
- Honeypot `<input>` (hidden, `aria-hidden`, `tabindex="-1"`)
- Cloudflare Turnstile widget (loaded from `challenges.cloudflare.com` only when
  `VITE_TURNSTILE_SITE_KEY` is set; skipped in dev)
- **Send feedback** submits POST `/api/feedback`, served by the Worker in
  `src/worker/feedback.ts` (Turnstile + honeypot + 32 KB cap → GitHub issue)
- The issue is labelled from the selected category, using labels that already
  exist on the repo: Bug → `bug`, Idea → `enhancement`, Question → `question`.
  The emoji category prefix stays in the issue title (`[🐛 Bug] …`); no label
  creation call and no fallback label are involved
- The widget is rendered with `action: 'feedback'`; server-side validation
  requires `success`, that matching `action`, and a `hostname` in the
  `TURNSTILE_HOSTNAMES` allowlist (empty allowlist fails closed)
- **Copy report** copies the full report to clipboard (fallback when endpoint unavailable)

## Acceptance criteria

- **AC1** — Footer is visible at 1280×900 without scrolling.
- **AC2** — Help button opens the `#help` dialog in modal mode.
- **AC3** — Esc closes the help dialog; focus returns to the button.
- **AC4** — Help dialog contains a 5-step list and a shortcuts table.
- **AC5** — Feedback form validates: message required, category required.
- **AC6** — Copy report button copies a text block containing the message and diagnostics.
- **AC7** — Generate/Export buttons remain visible at 1280×900 (existing e2e asserts this).
