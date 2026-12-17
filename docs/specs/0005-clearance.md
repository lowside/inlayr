# 0005 — Clearance offset

**Status:** implemented (`src/core/groups.ts`, project version 4) · **Horizon:** P1 · **Owner need:** not needed by the owner;
makes the tool usable for wood, acrylic and other tight-tolerance inlays.

## Story

As a maker inlaying into wood, I want to grow or shrink each insert by a
clearance in mm, so the piece seats without sanding.

## Model

Per group: `clearance: number` mm, default 0, signed.

- Positive = insert grows, pocket grows with it (loose fit).
- Implemented on the 2D region before extrusion: `section.offset(delta, 'Round',
  2.0, 16)` in manifold. `joinType` is **Round for every edge**, a deliberate
  choice: rounded corners offset without the spikes and self-intersections a
  miter join produces at sharp convex corners, which is the safer print
  behaviour. Straight edges gain the same constant `delta` either way; only
  corners round off (a 0.2 mm clearance turns a sharp corner into a 0.2 mm
  radius quarter-circle, `test/clearance.test.ts` AC6).
- Applied to the *insert*, not to the artwork's stored contours, so toggling it is
  reversible and the SVG stays authoritative.

## Acceptance criteria

- **AC1** — Given a 10×10 mm square group with `clearance: 0.2`, the exported
  insert's footprint area is `(10 + 0.4)²` within 0.05 mm².
- **AC2** — Clearance 0 produces byte-identical geometry to today's export.
- **AC3** — A negative clearance larger than half the smallest feature produces a
  reported error, not a degenerate or self-intersecting body.
- **AC4** — Clearance applies per group and survives save/open.
- **AC5** — Curved edges keep constant clearance (measured as the Hausdorff
  distance between original and offset contour at ≤ 0.02 mm error).

## Pending change (specs 0025 and 0026)

The offset call above becomes the app's single definition of "a constant width
along an edge": spec [0026](0026-group-outline.md)'s border is built from the same
`offset(w, 'Round', 2.0, 16)`, applied after clearance, so a bordered group keeps
its clearance and the border widths match on curves. Because clearance is applied
before the cluster is found, it also decides which groups touch (ADR-0027): two
sections a hair apart become one shape under a positive clearance. Spec
[0025](0025-underprint-layers.md)'s base layers inherit the section clearance
produces. AC2 (clearance 0 is byte-identical) is unchanged and remains the guard
rail for both.

## Non-goals

Different clearance per direction (X vs Y), tapered clearance, or per-object
clearance inside a group.

## Seams touched

`src/core/groups.ts` (`Group.clearance`), `src/core/geometry.ts` (offset before
extrude), preview to show the offset region.
