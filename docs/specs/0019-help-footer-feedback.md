# 0019 — Help, Footer, and Feedback

**Status:** implemented; **footer section superseded by [0041](0041-action-bar-status-centre.md)
owner amendment 4 (2026-12-25)** — see the amendment below · **Horizon:** Beta polish

> **Amendment (spec 0041, owner-approved 2026-12-25):** the pinned sidebar footer is removed. Help,
> Feedback, Privacy, Licenses and the Source link live in the More drawer's Support group, which the
> Help dialog also cross-links, and the Beta badge and version string appear there and in Help. The
> phone keeps its own links at the end of the scrolling sidebar (`.compact-footer-links`).

## Story

As a beta user, I want quick access to help, feedback, and legal information
without leaving the app, so I can get oriented and report issues easily.

## Footer (amended — finding 23)

The permanent sidebar footer row has been removed from the desktop layout.
Help, Feedback, Privacy, Licenses, the BETA badge and the version string all
live in the **More drawer** (Support section). The phone layout keeps its own
`<nav class="compact-footer-links">` inside `#sidebarContent` (visible at
≤599 px) for the same links.

**Before:** `<footer class="sidebar-footer">` pinned to the bottom of the
sidebar on all sizes; this created visual duplication with the More drawer.

**After:** No `.sidebar-footer` element. Desktop users open **More** to access
Support links. Phone users scroll to the compact links at the bottom of the
sidebar.

The BETA badge (`<span class="beta-badge">`) and version string
(`<span class="footer-version">`) in the More drawer are wrapped in
`<div class="drawer-support-meta">` with `display:flex` so they render as a
compact inline row rather than stretching full-width inside the drawer grid.

- **Beta** badge — dark text (`#111215`) on the lime accent (`--accent` =
  `--inlay-top` = `#B8F200`), pinned by `test/branding.test.ts`
- **Version string**: `v<package.version> (<git-short-sha>, <build-date>)`,
  injected at build time via Vite `define` (`__APP_VERSION__`, `__GIT_SHA__`,
  `__BUILD_DATE__`). The short SHA comes from the first of: `WORKERS_CI_COMMIT_SHA`,
  `CF_PAGES_COMMIT_SHA` (the Pages-era equivalent, kept for rollback builds),
  `git rev-parse --short HEAD`, then `'dev'` (`vite.define.ts`).
- **SHOW_SOURCE_LINK**: driven by `VITE_SHOW_SOURCE_LINK` env (default `false`);
  when `true`, a "Source" link to `https://github.com/lowside/inlayr` appears in
  the More drawer's Support section, on desktop and phone, for AGPL-3.0 § 13
  network-use compliance.

## Sidebar header Help button

A `<button id="sidebarHelp" class="sidebar-help-btn" aria-label="Help" title="Help (?)">?</button>`
lives in the `.sidebar-header` flex row alongside the inlayr logo, in the top-right
corner of the sidebar. It is visible at all viewport sizes (desktop and phone), so
Help is always one click from the sidebar without opening the More drawer.

Requirements: `aria-label="Help"` for screen readers; `title="Help (?)"` tooltip;
visible `:focus-visible` outline (`2px solid var(--accent)`); `min-width/height:44px`
touch target; `border-radius:50%` circular button. Focus returns to `#sidebarHelp`
when the dialog closes. The More drawer `#moreHelp` and phone `#openHelpCompact` buttons
remain available as secondary triggers.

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

- **AC1** — ~~Footer is visible at 1280×900 without scrolling.~~ **Amended (finding 23):**
  The desktop sidebar footer row is removed. Help, Feedback, Privacy and
  Licenses are reachable from the More drawer (Support section) on desktop.
  Phone users scroll to the compact links in `#sidebarContent`. The BETA badge
  and version are a compact inline row inside the More drawer.
- **AC2** — Help button opens the `#help` dialog in modal mode. The sidebar "?" button
  (`#sidebarHelp`) opens it without first opening the More drawer.
- **AC3** — Esc closes the help dialog; focus returns to the trigger button: `#sidebarHelp`
  when opened from the sidebar header, `#moreHelp` when opened from the More drawer.
  When Help was opened from the welcome dialog, that button is gone, so focus goes to **More**.
- **AC9** — `#sidebarHelp` has `aria-label="Help"`, `title="Help (?)"`, a visible
  `:focus-visible` outline, and a `min-width/height` of at least `44px` for touch targets.
- **AC4** — Help dialog contains a 5-step list, the Saving section, and a
  shortcuts table.
- **AC5** — Feedback form validates: message required, category required.
  **Verified manually on 2026-12-14**; no automated spec drives the form.
- **AC6** — Copy report button copies a text block containing the message and
  diagnostics. **Verified manually on 2026-12-14**; the report *text* is unit
  tested, the clipboard write is not.
- **AC7** — Generate/Export buttons remain visible at 1280×900.
- **AC8** — A build with `VITE_SHOW_SOURCE_LINK=true` shows a reachable "Source"
  link in the More drawer at desktop and phone sizes; a build without it shows none.

## Test mapping

AC1–AC4, AC9: `test/e2e/support.test.ts` (desktop footer absent, More drawer has
links and compact BETA badge; Help opens modally from `#sidebarHelp` and `#moreHelp`,
Esc returns focus to each trigger, Help content). AC2/AC3's welcome hand-off also
runs in `test/e2e/welcome.test.ts`. AC8: `test/e2e/support.test.ts`, which starts
the app with the flag on and off. AC5/AC6 have no browser spec; the feedback route's
status codes are unit tested in `test/feedback.test.ts`.
The sidebar example-button invariant is in `test/e2e/example.test.ts`.
