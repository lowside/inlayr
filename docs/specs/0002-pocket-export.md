# 0002 — Pocket export

**Status:** implemented · **Horizon:** P0
**Owner need:** remove the last CAD step — the 3MF should be printable as-is.

## Story

As the maker, when I export I want the source part to already have a pocket for
each insert, so I can slice the file without subtracting anything in CAD.

## Model

For each exported group (`exportsGroup`: visible and a non-zero depth — negative
carves a pocket inward, positive stands proud, zero is skipped):

- **Insert body** — today's `clipArtwork` result: the prism intersected with the
  solid (inward) or subtracted from it (outward). Unchanged.
- **Pockets** — `union` of every insert's footprint, extruded from the surface
  into the material to `pocketDepth`, intersected with the solid, then
  **subtracted from the source**.

`pocketDepth = insertDepth`; **no seat allowance**. A multicolour print fuses the
insert to the pocket, so the two share a surface exactly. Because the insert is
already `prism ∩ solid`, subtracting it from the source removes precisely the
volume the insert fills.

Pocketed 3MF contains one source object per connected body (`Model` for a
single body, otherwise `Model 1`, `Model 2`, …), then the artwork. All faces
targeting the same body contribute to one cut. A split warning counts pieces of
that body, not the number of bodies present at import (spec 0032).

## Modes

- **Pocketed** (default) — source has pockets.
- **Raw** — current behaviour, source untouched. Needed because BambuStudio can
  use negative parts, and because a mistake in pocket depth should be
  recoverable without reopening the app.

## Acceptance criteria

- **AC1** — Given two inward groups on one flat face, pocketed export yields a
  source whose volume is smaller than the raw source by the volume of the
  **union** of the inserts, within 1%. For non-overlapping groups this is the
  sum of their volumes. A shared region is cut only once.
- **AC2** — Given a group overlapping a chamfer, the pocket follows the curve
  (its volume is less than a straight prism through the same footprint) and the
  source remains watertight.
- **AC3** — Pocketed and raw exports contain the same number of non-source
  bodies, with identical names and colours.
- **AC4** — A group hidden or at zero depth contributes no pocket and no body.
- **AC5** — If the union of pockets would disconnect the source into pieces, the
  export still completes and reports the piece count rather than throwing.
- **AC6** — Pockets are cut from the source only; the SVG source data is not
  modified, so toggling modes re-exports from the same state.
- **AC7** — In either mode, when two artwork bodies share more than 1e-6 mm³,
  Generate and the export status name every conflicting pair, the body that
  prints on top first ("B prints over A"), and ask the maker to check the shared
  areas in the slicer. They name at most five pairs, then count the rest. Neither
  Generate nor the download is blocked. A shared surface
  alone, including a pocket wall or the boundary between layers, is not an
  overlap. The uncut source in raw mode intentionally contains the inserts.

## Overlap and mesh checks

Watertight means each mesh is closed, not that separate bodies occupy different
space. Check the clipped artwork bodies across all faces, including base layers
and outlines, at Generate and at export (one check per generated result). Check
real 3D intersections, not just overlapping bounds or paths. Report every pair,
in export order, naming the first five and counting the rest. If the check
fails, say so without failing the download. Never change
paint order, trim one colour against another or infer which colour should win. Bodies are
written in drawing order ([0009](0009-material-mapping.md), Body order), so a slicer that prints
the later body shows the shape drawn on top. The warning names the later body of each pair as the one
that prints over the other, so it reports the file order; it does not choose one.
The advisory compares artwork with artwork, not with `Model`.

The check never delays Generate: it starts once Generate shows as done, runs in
slices, and an edit drops its result. The warning is its own canvas notice, never
folded away ([0041](0041-action-bar-status-centre.md)); Latest export keeps its
own overlap sentence.

The regression checks read the written 3MF back. For the flush example slab,
each mesh must have zero free or non-manifold edges and positive signed volume.
Every pair **including the pocketed source** must have intersection volume at
most 1e-6 mm³ (specs 0025 AC3 and 0026 AC3). The pocketed source plus inserts
must recover the original slab volume within 1e-3 mm³ and within 1% of the
removed volume. The 1e-3 mm³ absolute budget also applies to the analytical
box fixtures after coordinate rounding. These are measurement tolerances, not
gaps built into the print.

## Seams touched

`src/core/geometry.ts` (`cutPockets`), `src/core/threemf.ts` (unchanged writer,
new body input), `src/app/export.ts` — `output()` lives there, is `async`, and
returns `{ bodies, name, summary }` rather than a bare body array.
`src/core/overlap.ts` checks the artwork when Generate finishes.

## Change from specs 0025 and 0026

`pocketDepth = insertDepth` stops meaning "one prism per group". Spec
[0025](0025-underprint-layers.md) adds base layers past the group's depth (built)
and spec [0026](0026-group-outline.md) adds a border body at the same depth —
**one per cluster of touching groups**, not one per group (ADR-0027); both join the
union `cutPockets` already takes, so the pocket is as deep as the deepest body the
group exports. AC1 includes all those bodies in the union, and AC3's names
gain `… base 1` and `… outline`. No seat allowance is
introduced anywhere (ADR-0011, ADR-0026, ADR-0027).

## Risks

- Pocket depth greater than wall thickness punches through. AC5 reports it;
  the UI should warn before export once depth exceeds a fraction of the wall.
- Two groups whose pockets touch can merge into one cavity. Acceptable; note it.
