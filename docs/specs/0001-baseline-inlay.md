# 0001 — Baseline inlay behaviour (regression lock)

**Status:** implemented · **Horizon:** P0 · **Owner need:** "the intersect booleans
between each object and the knife scale body" must keep working.

## Story

As the maker, I want the existing inlay geometry to be pinned by tests, so the
P0 work on export and persistence cannot silently change the one thing that
already saves me CAD work.

## What already works (must not regress)

1. Artwork is extruded in the face's flat plane, then intersected with the solid
   for inward and subtracted for outward.
2. Where artwork overlaps a curved/chamfered edge, the insert follows the true
   surface curve with a **constant depth from the surface plane**.
3. Holes in artwork are preserved; overlapping paths in one group union.
4. Bodies with no geometry on the face are omitted and do not break export.

## Acceptance criteria

- **AC1** — Given a box with a 5 mm radius cylinder fused to one edge, an insert
  whose contour overlaps that cylinder: the resulting body is watertight
  (`edgeCounts(...).nonManifold === 0`) and its volume is less than the
  full prism's, proving it was clipped to the curve.
- **AC2** — For the same insert, the minimum Z of the body equals
  `depth` below the face plane within 1e-3 mm, at every point across the
  chamfer. (Depth is measured from the plane, not from the curved surface.)
- **AC3** — Given a ring path (square with a square hole), the body volume equals
  `(outer - inner) * depth` within 0.1 mm³.
- **AC4** — Given two overlapping rectangles in one group, the exported body
  volume equals the union, not the sum.
- **AC5** — Given a group entirely off the face, no body is produced and a 3MF
  containing only the source still parses.

## Test mapping

AC1–AC2 extend `test/geometry.test.ts` ("trims outward extrusion against a curved
wall"). AC3 is "preserves a hole". AC4 is "unions overlapping drawable paths".
AC5 is "omits an object entirely outside the selected face".

## Non-goals

Not testing rendering, drag, or the UI. This spec exists so the geometry contract
is explicit before export changes land.
