# 0016 — Wall-thickness warnings

**Status:** implemented; feedback location updated to status centre (`src/app/status-centre.ts`, `src/app/main.ts`) — see amendment below · **Horizon:** P0 · **Owner need:** a pocket deeper than the material behind it ruins the print, and the export only reports the piece count *after* the fact.

## Story

As the maker, I want the app to tell me before I print that an inward group is deeper than the material behind it, so I fix the depth instead of discovering a hole in the part after printing.

## Model

**Measurement (`src/core/geometry.ts`, synchronous).** The face's scope selects
the material for both the planar sample filter and the raycast. A non-zero
clearance offsets the footprint before sampling (spec 0032). For a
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

**Judgement.** `groupRisk(source, frame, contours, depth, direction, minFloor)` returns
`{ wall }` when an **inward** group's absolute depth reaches or exceeds the
measured wall (`depth >= wall`), `{ wall, floor }` when less than `minFloor` is
left under it ([0037](0037-printability-hints.md) Part A), and `null` otherwise and
for outward groups at any depth —
outward artwork cannot punch through. Mesh coordinates are 32-bit floats, so a
10.1 mm part can measure 10.1000001 mm. The comparison therefore treats a
difference within 1 µm, the raycast's own epsilon, as equal.

**Reporting (`src/app/main.ts`).** `wallWarnings()` walks every face's exported
groups (`exportsGroup`: visible, non-zero depth), flattens each group with its
shared placement, and produces one warning per risky group:
`<face>: <group> cuts through the part: X mm deep, Y mm of material at its thinnest.` The canvas feedback list
rechecks the current geometry after edits, including nudges, scope, visibility and
undo. Each group resolves independently. **Go to group** reveals the sidebar,
opens the owning face, section and folded card, and focuses the visible distance
or layer-count field without editing values, scope, selection or history.

Errors come first, then wall warnings, thin-floor hints, other geometry risks, Latest export,
progress or a temporary update, and finally the subdued stale notice. Trim and
watertightness reports say **Previous generate** when stale and are replaced on
successful generation. Progress lasts until completion; updates last six seconds
(paused by hover or focus); errors last until dismissed, a matching successful
retry or job change. Only new messages are announced.

The list shows the first two non-stale items plus stale. **Show all** reveals
remaining notices and Escape collapses it. Both states scroll within 40% of
the canvas height, up to 192 px. If handles would be covered, feedback reduces
to a summary; expanding uses a free edge. Empty space passes input to the canvas.

Generation itself is never blocked: the clip still runs, `prism ∩ solid` clamps
the insert to the actual material, and the export reports a piece count when
pockets split the source (spec 0002 AC5). The warning is advice, not a gate.

## Acceptance criteria

- **AC1** — A 10 mm thick box with a 3 mm inward group reports no risk
  (`test/wall.test.ts`).
- **AC2** — An 11 mm inward group on the same box reports the risk with the wall
  measured as 10 mm within 0.1 mm. A 10.1 mm group on a 10.1 mm box whose
  coordinates are not exact in float32 reports it too; 10.09 mm does not.
- **AC3** — On a tapered solid (one half 10 mm, the other 2 mm thick), a contour
  spanning both sides reports the **thin** side's thickness, and depth 3 is risky
  while depth 1 is not — a bounding-box estimate would pass both.
- **AC4** — An outward group is never reported, at any depth.
- **AC5** — A group deeper than the wall still generates: `clipArtwork` returns a
  mesh (clamped to the material), not an error.
- **AC6** — The warning text names the face and the group and gives both
  measurements, so the fix (lower the depth) is obvious without opening CAD.

## Change from specs 0025 and 0027

`groupRisk` measures one depth per group. Spec
[0025](0025-underprint-layers.md) adds base layers past that depth, so the test
now runs on the total (`|depth| + Σ thickness`) and the message states the
breakdown (`0.5 mm insert + 2 × 0.4 mm underprint`); see `stackDepth` in
`src/core/groups.ts` and `wallWarning` in `src/app/group-rows.ts`.
The judgement rule, the reporting paths, the warning list and "advice, not a gate"
do not change; AC2–AC5 keep their meaning with `total` substituted for `depth`.

Spec [0027](0027-extrusion-layer-form.md) adds a display formulation: in layer
form the warning's message also names the count (`6.5 × 0.2 mm`), beside the same
millimetres. Both numbers come from the same measured wall, which is **never**
snapped to a layer grid — a wall is the part's thickness, not a printed stack.

## Non-goals

Sampling exact contour interiors beyond ring/centroid points (fine strokes are
covered by ring sampling at 8 points per ring); blocking export (the piece-count
report in spec 0002 remains the post-hoc check). A persistent warning panel was
a non-goal in the original design; R2 shipped one, described under "Model".

## Seams touched

`src/core/geometry.ts` (ray helpers, `minWallUnderArt`, `groupRisk`),
`src/app/main.ts` (`wallWarnings`), `src/app/status-centre.ts`,
`src/app/group-rows.ts`, `test/wall.test.ts`, `test/e2e/status.test.ts`.

## Risks

- The ray measures distance to the **far** surface along the normal; an
  under-cut (thinner just below the surface than at the far side) is not
  detected. Acceptable for the flat-ish parts this tool targets.
- Walls describe current placement, not a past result. Only Generate can confirm
  which bodies will actually be trimmed.
