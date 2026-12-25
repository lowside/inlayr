# 0019 — Help, Footer, and Feedback

**Status:** implemented; **footer section superseded by [0041](0041-action-bar-status-centre.md)
owner amendment 4 (2026-12-25)** — see the amendment below · **Horizon:** Beta polish

> **Amendment (spec 0041, owner-approved 2026-12-25):** the pinned sidebar footer is removed. Help,
> Feedback, Privacy, Licenses and the Source link live in the More drawer's Support group, which the
> Help dialog also cross-links, and the Beta badge and version string appear there and in Help. The
> phone keeps its own links at the end of the scrolling sidebar (`.compact-footer-links`).
> AC1 below therefore no longer describes the app once 0041's amendments land. Until then the footer
> section still matches staging.

## Story

As a beta user, I want quick access to help, feedback, and legal information
without leaving the app, so I can get oriented and report issues easily.

## Footer

A slim `<footer class="sidebar-footer">` is pinned to the bottom of the sidebar,
below the export section, always visible at 1280×900. Contains:

- **Beta** badge — dark text (`#111215`) on the lime accent (`--accent` =
  `--inlay-top` = `#B8F200`), pinned by `test/branding.test.ts`
- **Version string**: `v<package.version> (<git-short-sha>, <build-date>)`,
  injected at build time via Vite `define` (`__APP_VERSION__`, `__GIT_SHA__`,
  `__BUILD_DATE__`). The short SHA comes from the first of: `WORKERS_CI_COMMIT_SHA`,
  `CF_PAGES_COMMIT_SHA` (the Pages-era equivalent, kept for rollback builds),
  `git rev-parse --short HEAD`, then `'dev'` (`vite.define.ts`).
- **Links**: Help · Feedback · Privacy · Licenses (`/licenses/`)
- **SHOW_SOURCE_LINK**: driven by `VITE_SHOW_SOURCE_LINK` env (default `false`);
  when `true`, a "Source" link to `https://github.com/lowside/inlayr` appears for
  AGPL-3.0 § 13 network-use compliance.

## Help dialog

Native `<dialog id="help">` opened with `showModal()`. Keyboard Esc closes it
natively; the ✕ button also closes it; focus returns to the trigger button.

Content:
1. **Quick start** (5 steps): Load model → Pick face → Load artwork → Place and set depth → Generate + Export, ending with the result-view toggle ("← Edit placement")
2. **Saving your work**: what a `.inlayr` project holds and that Save/Open restore it
3. **Key concepts**: Faces, Colour groups, Depth inward/outward, Clearance, One body per group
4. **Supported inputs**: STL, 3MF, SVG (with notes on `<text>` limitation), bundled or local `.ttf`/`.otf` fonts
5. **Limitations**: unsupported SVG features (including a `slice` root viewBox, dash patterns and markers), nested-group ownership, raw-export overlap, vectorizer.ai Fill gaps warning
6. **Keyboard shortcuts** table — the authoritative list, including the ⇧/Alt drag modifiers, the picker's Esc/↑/↓/Enter, and "shortcuts are ignored while typing in a field"
7. Footer links to Feedback and Privacy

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
- **AC4** — Help dialog contains a 5-step list, the Saving section, and a
  shortcuts table.
- **AC5** — Feedback form validates: message required, category required.
  **Verified manually on 2026-12-14**; no automated spec drives the form.
- **AC6** — Copy report button copies a text block containing the message and
  diagnostics. **Verified manually on 2026-12-14**; the report *text* is unit
  tested, the clipboard write is not.
- **AC7** — Generate/Export buttons remain visible at 1280×900.

## Test mapping

AC1–AC4: `test/e2e/support.test.ts` (footer and buttons in the viewport, Help
opens modally, Esc returns focus, Help content). AC2/AC3's welcome hand-off also
runs in `test/e2e/welcome.test.ts`. AC5/AC6 have no browser spec; the feedback
route's status codes are unit tested in `test/feedback.test.ts`.
