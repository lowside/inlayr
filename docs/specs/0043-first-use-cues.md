# 0043 — First-use cues

**Status:** owner-approved and implemented, 2026-12-25 ·
**Horizon:** Beta polish ·
**Depends on / amends:** [0041](0041-action-bar-status-centre.md),
[0042](0042-depth-direction-scope.md)

> Implements roadmap item 0043 (planner findings 2, 8, 15, 20).

## Problem

A fresh page shows a green Generate button and "Project ready" on an empty app.
Both signal that the state is complete, but neither a model nor artwork is loaded.
The example messages say "Set depths, then Generate bodies" when the depths are
already pre-set. And the signed-depth convention (negative = inward) is explained
only inside the group cards, not beside the shared Placement Depth control.

## Changes (owner-approved 2026-12-25)

### 1. State line wording

The thin state line under the action row replaces its neutral fallback:

| Condition | Old text | New text |
|-----------|----------|----------|
| No model loaded | "Project ready" | **No model loaded** |
| Model loaded, clean job | "Project ready" | **No unsaved changes** |
| Stale result (generated then edited) | _(absent)_ | **Changed — generate again to export** |

The existing `Unsaved`, `Recovery off` and `Draft available` segments are
unchanged. The stale segment comes right after `Unsaved` and before the others
(e.g. `Unsaved · Changed — generate again to export · Recovery off`). The row
clips its end when a font makes the line too wide, so the cue stays readable; the
title and the text for screen readers hold the whole line. It is cleared by a
successful Generate or by a job replacement.

The stale segment states the condition; it does not repeat the status centre's
existing longer notice.

### 2. Action accent

The `.action-primary` lime accent follows the next required step:

| State | Generate accent | Export accent | Source accent |
|-------|----------------|---------------|---------------|
| No model | — | — | Load model (`.source-action.empty`) |
| Active face has no artwork, no fresh result | — | — | Add SVG (`.source-action.empty`) |
| Active face has artwork, no fresh result | ✓ | — | — |
| Fresh result, whichever face is active | — | ✓ | — |

**Generate stays enabled** at all times so the keyboard skip route (AC16 of 0041)
remains functional. Only the accent changes.

### 3. Example messages

Both bundled examples (Logo inlay and Simple intro) pre-set depths. Their success
messages now reflect this:

- Logo inlay: `"Example loaded. Depths are already set. Generate bodies, or change them under Placement."`
- Simple intro: `"Intro example loaded. Depths are already set. Generate bodies, or change them under Placement."`

### 4. Placement Depth sign helper

A short form of the group-card hint, "Negative depth cuts inward; positive raises
the artwork.", is shown as a `<p class="hint">` immediately below the
`placementDepthRow` in the Placement section of the sidebar. This is the only
change to the Placement markup.

### 5. Help dialog footer

The Help dialog gains the same footer that the More drawer's Support group
already shows:

- **Licenses** link (`/licenses/`)
- **Source** link (behind `VITE_SHOW_SOURCE_LINK`, same gate as in More)
- **Beta** badge (`<span class="beta-badge">`)
- Version string (`<span class="footer-version">`)

These use the existing `.dialog-support-meta` and `.dialog-footer-links` markup
patterns. The links look like the buttons beside them.

## Owned files

`src/app/main.ts` — state line, action accents, example messages, Placement
markup, Help dialog footer.

No geometry, project format or worker changes.

## Acceptance criteria

- **AC1** — On a fresh page `#stateLine` reads **No model loaded**; neither
  `#generate` nor `#export3mf` has `action-primary`; `#replaceModelBtn` has
  class `empty`.
- **AC2** — After loading a model, before any face: the state line reads
  **No unsaved changes**. Clicking a face is an edit, so it then reads
  **Unsaved**. After saving: **No unsaved changes**. After a later edit:
  **Unsaved**.
- **AC3** — With a face and no artwork: `#addSvgBtn` has class `empty`
  (accent); `#generate` does not have `action-primary`. Deleting the last group
  returns to this state. Before a face exists, Add SVG is disabled and has no
  accent.
- **AC4** — After artwork is loaded (groups exist): `#generate` has
  `action-primary` (result is stale); `#addSvgBtn` does not have `empty`.
- **AC5** — After Generate: `#export3mf` has `action-primary`; `#generate`
  does not. After a nudge: `#generate` has `action-primary`; `#stateLine`
  contains **Changed — generate again to export**.
- **AC6** — After another Generate: **Changed — generate again to export** is
  gone from the state line; `#export3mf` has `action-primary`.
- **AC7** — Loading either example shows the new message text ending
  "Depths are already set. Generate bodies, or change them under Placement."
- **AC8** — The Placement section contains a `.hint` paragraph immediately
  below the depth row that reads "Negative depth cuts inward; positive raises
  the artwork."
- **AC9** — The Help dialog contains a `.beta-badge`, a `.footer-version`
  element, a Licenses link and (when `VITE_SHOW_SOURCE_LINK` is set) a Source
  link.
- **AC10** — At 1280×720 and 390×844 the stale cue is never cut and the line keeps
  one row, so the action buttons do not move. Later segments may be cut.
  `Recovery off` is also explained under the line, and `Draft available` in the
  More drawer.

## Non-goals

No change to Generate's enabled/disabled state; no new modal; no change to
the status centre's stale notice text; no sidebar section heading or legend
changes (Batch 7).
