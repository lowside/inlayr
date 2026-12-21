# 0018 — Example Loader

**Status:** implemented · **Horizon:** Beta polish

## Story

As a new user, I want to try the app immediately without having my own STL and
SVG ready, so I can see what inlayr does before preparing my own files.

## What it does

A "Load example" button lives in the first-run **Welcome** dialog and an inline
"▶ Load example" link in the **Help** dialog. The left control panel has no
example trigger — it is not an empty-state fixture of the sidebar, so a returning
user is not offered the demo beside their own model picker. Clicking either
trigger fetches a bundled slab model (`/examples/slab.stl`, ~60×25×6 mm) and the
inlayr logo lockup (`/examples/inlayr-lockup.svg`) from the same origin, then
routes them through the identical code path as a user upload:

1. `parseStl(buffer)` → `setSource(mesh, workspace)` to load the model.
2. `findTopFaceTri(source)` → `pickFace(tri)` to auto-select the topmost flat face.
3. `loadArtwork(face, svgText, 'inlayr-lockup.svg', 'fill')` to place the six
   artwork groups.
4. `fitExampleToFace(face)` to size the lockup's bounding box to the face
   (`importArtwork` fits the face's contour radius, which leaves a 2.9:1 lockup
   at about half the slab's width).

The artwork is the logo lockup grouped for the importer: one `<g>` per fill
colour, carrying the literal fill, so each colour arrives as one app group
(`cube-top`, `cube-left`, `cube-right`, `inlay-top`, `inlay-side`, `wordmark`).
The wordmark is one compound path with `fill-rule="evenodd"`, so the counter of
the "a" is a real hole, and it carries a literal `#18191C` fill rather than
the source lockup's CSS class: an imported file cannot answer a
`prefers-color-scheme` query, and `--inlayr-text` does not resolve outside the
app shell's own stylesheet. Dark reads better than the light-mode `#F6F6F5`
against the slab's `#aab5c4` preview surface.
The gray cube faces have cutouts for the lime accents, so their imported
colour bodies meet without overlapping while retaining the lockup's appearance.

The welcome dialog closes on click and hands off to the loader (`#welcomeExample`);
the Help dialog closes the same way (`#helpExample`). Both call the one
`loadExample()` function, so there is no second code path.

## Acceptance criteria

- **AC1** — The left panel contains no example trigger: no `#loadExample` button
  and no `.example-btn`/`.example-btn-inline` element inside `aside`. The **How to
  use** block has no example link either.
- **AC2** — After triggering the example, the status line contains "Example
  loaded", the `#modelLoaded` text shows the filename, and at least one face with
  at least one group exists (`window.inlayr.faces()[0].groups.length > 0`). The
  example's face has six groups, one per lockup fill:
  `['cube-top','cube-left','cube-right','inlay-top','inlay-side','wordmark']`.
- **AC3** — `window.inlayr.handles()` is non-null after loading (artwork is placed
  and the preview is showing).
- **AC4** — `harness.failures` is empty (no page errors or console errors).
- **AC5** — The Welcome dialog shows `#welcomeExample` on a fresh visit; clicking
  it closes the dialog and loads the example without writing the dismissal flag.
- **AC6** — The Help dialog contains the inline `#helpExample` trigger.
- **AC7** — Each group carries its own literal fill as the group's colour, and
  the wordmark is one object whose contours include the counter of the "a": the
  example file has no CSS class, no `<style>`, and no `var(--…)` fill.
- **AC8** — Every group imports at the default −0.5 mm depth and the artwork's
  bounding box covers most of the face, so the lockup reads at a glance on load.
- **AC9** — The lime accents do not overlap the gray cube faces after import;
  the visible footprint and colours match the original lockup.

- **AC10** — The Welcome and Help dialogs each contain a second labelled example trigger:
  `#welcomeIntro` and `#helpIntro`. Clicking either closes the dialog and loads
  `public/examples/intro.svg` onto the bundled slab via the same `loadIntro()` path.
- **AC11** — After loading the intro, the active face has exactly two groups:
  `['ring', 'disc']`. Each has the default −0.5 mm depth. The artwork is
  auto-fitted via `fitExampleToFace`; `window.inlayr.handles()` is non-null.
- **AC12** — `Generate bodies` on the intro produces exactly 2 bodies; `#export3mf`
  is then enabled. `harness.failures` is empty.
- **AC13** — Loading the intro while unsaved changes exist triggers the standard
  `replaceJob` discard prompt. Cancelling leaves the previous job intact;
  accepting replaces it with the intro.

## Non-goals

Loading onto an already-loaded model; re-loading clears state like any new model.
