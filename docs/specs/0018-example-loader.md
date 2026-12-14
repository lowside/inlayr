# 0018 — Example Loader

**Status:** implemented · **Horizon:** Beta polish

## Story

As a new user, I want to try the app immediately without having my own STL and
SVG ready, so I can see what inlayr does before preparing my own files.

## What it does

A "Load example" button is visible in the empty state (no model loaded). Clicking
it fetches a bundled slab model (`/examples/slab.stl`, ~60×25×6 mm) and a
two-colour SVG artwork (`/examples/artwork.svg`) from the same origin, then
routes them through the identical code path as a user upload:

1. `parseStl(buffer)` → `setSource(mesh, workspace)` to load the model.
2. `findTopFaceTri(source)` → `pickFace(tri)` to auto-select the topmost flat face.
3. `loadArtwork(face, svgText, 'artwork.svg', 'fill')` to place the two artwork groups.

The button is hidden once a model is loaded (via `syncOpenState()`). A secondary
inline link in the **How to use** details block and in the **Help** dialog also
triggers the same function.

## Acceptance criteria

- **AC1** — On page load the button `#loadExample` is visible (not hidden).
- **AC2** — After clicking, the status line contains "Example loaded", the
  `#modelLoaded` text shows the filename, and at least one face with at least one
  group exists (`window.inlayr.faces()[0].groups.length > 0`).
- **AC3** — `window.inlayr.handles()` is non-null after loading (artwork is placed
  and the preview is showing).
- **AC4** — `harness.failures` is empty (no page errors or console errors).
- **AC5** — The button is hidden (`#loadExample[hidden]`) after a model loads.
- **AC6** — The Help dialog contains an inline example trigger.

## Non-goals

Loading onto an already-loaded model; re-loading clears state like any new model.
