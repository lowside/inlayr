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

The exported 3MF then contains: `Source (with pockets)`, then one object per
group.

## Modes

- **Pocketed** (default) — source has pockets.
- **Raw** — current behaviour, source untouched. Needed because BambuStudio can
  use negative parts, and because a mistake in pocket depth should be
  recoverable without reopening the app.

## Acceptance criteria

- **AC1** — Given two groups on one flat face, pocketed export yields a source
  whose volume is smaller than the raw source by the sum of the inserts' volumes,
  within 1%.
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

## Seams touched

`src/core/geometry.ts` (`cutPockets`), `src/core/threemf.ts` (unchanged writer,
new body input), `src/app/export.ts` — `output()` lives there, is `async`, and
returns `{ bodies, name, summary }` rather than a bare body array.

## Risks

- Pocket depth greater than wall thickness punches through. AC5 reports it;
  the UI should warn before export once depth exceeds a fraction of the wall.
- Two groups whose pockets touch can merge into one cavity. Acceptable; note it.
