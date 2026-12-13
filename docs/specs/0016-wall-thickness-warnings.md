# 0016 — Wall-thickness warnings

**Status:** implemented (`minWallUnderArt` / `groupRisk` in `src/core/geometry.ts`, `wallWarnings` / `withWarnings` in `src/app/main.ts`) · **Horizon:** P0 · **Owner need:** a pocket deeper than the material behind it ruins the print, and the export only reports the piece count *after* the fact.

## Story

As the maker, I want the app to tell me before I print that an inward group is deeper than the material behind it, so I fix the depth instead of discovering a hole in the part after printing.

## Model

**Measurement (`src/core/geometry.ts`, synchronous, no Manifold kernel).** For a
group's placed contours in the face-local 2-D frame, `minWallUnderArt` samples
points on and inside the artwork (up to 8 points per ring plus each ring's
centroid, plus the overall
  centroid), and for each sample casts a ray along the face normal into the mesh
  (Möller–Trumbore, double-sided, all hits sorted, first hit beyond a 1 µm
  epsilon, so the source face plane at t = 0 is not counted). The wall
  thickness at a point is the distance from the face plane to the far side of
  the material; no hit means `Infinity`.
`minWallUnderArt` returns the minimum over all samples. A raycast is used rather
than a bounding-box estimate so a tapered part reports the thin side, not the
thickest one.

**Judgement.** `groupRisk(source, frame, contours, depth, direction)` returns
`{ wall }` when an **inward** group's absolute depth reaches or exceeds the
measured wall (`depth >= wall`), and `null` for outward groups at any depth —
outward artwork cannot punch through.

**Reporting (`src/app/main.ts`).** `wallWarnings()` walks every face's exported
groups (`exportsGroup`: visible, non-zero depth), flattens each group with its
shared placement, and produces one warning per risky group:
`<face>: <group> is X mm deep but only Y mm of material`. `withWarnings(message)`
appends these to a status message with a `⚠` separator, or returns the message
unchanged when there are none. Warnings appear on the depth-related edits that
`withWarnings` wraps: the Generate status line, group-card depth and direction
changes, and the Placement-panel depth edit when it targets more than one group.

Generation itself is never blocked: the clip still runs, `prism ∩ solid` clamps
the insert to the actual material, and the export reports a piece count when
pockets split the source (spec 0002 AC5). The warning is advice, not a gate.

## Acceptance criteria

- **AC1** — A 10 mm thick box with a 3 mm inward group reports no risk
  (`test/wall.test.ts`).
- **AC2** — An 11 mm inward group on the same box reports the risk with the wall
  measured as 10 mm within 0.1 mm.
- **AC3** — On a tapered solid (one half 10 mm, the other 2 mm thick), a contour
  spanning both sides reports the **thin** side's thickness, and depth 3 is risky
  while depth 1 is not — a bounding-box estimate would pass both.
- **AC4** — An outward group is never reported, at any depth.
- **AC5** — A group deeper than the wall still generates: `clipArtwork` returns a
  mesh (clamped to the material), not an error.
- **AC6** — The warning text names the face and the group and gives both
  measurements, so the fix (lower the depth) is obvious without opening CAD.

## Non-goals

Sampling exact contour interiors beyond ring/centroid points (fine strokes are
covered by ring sampling at 8 points per ring); a persistent warning panel (the
messages ride the status line); blocking export (the piece-count report in spec
0002 remains the post-hoc check).

## Seams touched

`src/core/geometry.ts` (ray helpers, `minWallUnderArt`, `groupRisk`),
`src/app/main.ts` (`wallWarnings`, `withWarnings`), `src/app/group-rows.ts`
(displays `withWarnings` output), `test/wall.test.ts`.

## Risks

- The ray measures distance to the **far** surface along the normal; an
  under-cut (thinner just below the surface than at the far side) is not
  detected. Acceptable for the flat-ish parts this tool targets.
- Warnings are recomputed on each wrapped status message, so a stale generated
  result can carry warnings computed from the *current* authoring state — which
  is the state the user is looking at.
