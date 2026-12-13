# 0008 — Transform handles

**Status:** implemented (`src/app/viewport.ts`, ADR-0022) · **Horizon:** P1.5 · **Owner request:** "Rotation/resizing
handles need improvement as well".

## Current state

`src/app/viewport.ts` draws, per active group:

- four corner squares and four edge squares (`PlaneGeometry`, scaled to
  `HANDLE_PIXELS = 9` px), all mapping to `scale`
- a centre dot (`CIRCLE_PIXELS = 8`) mapping to `move`
- a rotation ring at `radius * 1.15` mapping to `rotate`

`hitHandle` uses one `HIT_PIXELS = 11` tolerance for all three. Problems this
creates, all observed while testing:

1. **Corners, edges, centre and ring share one grab radius.** Near a small group
   the ring, the corner and the centre are all within a few pixels, so the wrong
   operation starts. Worse, the old hit test checked corners *before* the ring and
   the ring sat only 15 % beyond the artwork, so grabbing the ring diagonally
   started a **scale** — reported by the owner and now fixed: the nearest control
   within its tolerance wins, and the ring clears the corners by a pixel gap.
2. **Nothing shows which control you are over.** The cursor is always the same, and
   there is no hover state.
3. **Every handle does the same thing.** Edge squares scale exactly like corners,
   so there is nothing to distinguish them from corners except position — which
   adds grab targets without adding capability.
4. **The rotate anchor is invisible.** Rotation is about the group's centre, but
   only a tiny dot marks it, so the pivot is guesswork.
5. **No live readout.** The numeric fields update, but they are across the window
   from the pointer; during a drag there is no local feedback.

## Story

As the maker, I want handles big enough to hit, that say what they will do, and
that behave the way the shape suggests — so I stop mis-grabbing and guessing the
pivot.

## Design

- **Bigger, separated targets.** Corner and edge squares 12 px, hit radius 14 px.
  The ring's radius must be the corner reach **plus a fixed pixel gap**
  (`RING_GAP_PIXELS`), never a percentage of the artwork: a proportional ring
  collapses onto the corners for small artwork.
  The centre dot 10 px with a 12 px radius. Ring hit band ±10 px. Enforce a minimum
  *separation*: if the group is small on screen, drop the edge squares and then the
  ring's hit band rather than let targets overlap.
- **Distinct cursors.** `grab` over the centre, `nwse-resize`/`nesw-resize` over
  corners, `ns-resize`/`ew-resize` over edges (mapped to the face plane's screen
  orientation), `crosshair` or a custom rotate glyph over the ring. Set on
  pointer-move when not dragging.
- **Uniform scale everywhere, by default.** Corners and edges both scale the group
  uniformly, keeping its aspect ratio; without `Alt` an edge handle is a
  corner in reach, not a stretch.
- **Non-uniform scale is opt-in, not default.** Holding a modifier (`Alt`) on an
  edge handle stretches along that one axis. `Placement` now carries
  `scaleX`/`scaleY` (project version 6; version 5 was taken by signed depths),
  and older files migrate with `scaleX = scaleY = scale`.
- **Visible pivot.** Draw a small circle with crosshair at the rotation centre and
  keep it visible while rotating; draw a dashed line from the pivot to the pointer.
- **Live readout.** During a drag show a small floating label near the pointer with
  the value being changed (`120%`, `45°`, `x 12.4 mm`).
- **Modifier behaviour**, stated in the tooltip: `Shift` constrains a move to the
  dominant axis; `Shift` snaps rotation to 15°.

## Scope, and what is deliberately deferred

The owner's words were "rotation/resizing handles need improvement", and on the
one open question said: **uniform scaling by default**.

So the whole first pass needs no model change at all: bigger separated targets,
distinct cursors, a visible pivot and a live readout, with every handle scaling
uniformly. That is one coherent job.

Per-axis stretch was later built exactly as written below: `Alt` on an edge handle,
`Placement.scaleX`/`scaleY`, project version 6. The first pass shipped without it,
then the mechanical model change landed on its own with a green suite before the
Alt drag depended on it.

## Acceptance criteria

- **AC1** — With a 12 px handle, a click 10 px from its centre starts a scale; 16 px
  away does not.
- **AC2** — On a group whose handles would overlap (a few pixels wide on screen),
  edge handles are omitted and the ring's hit band is dropped; corners and centre
  never overlap.
- **AC3** — Hovering each control sets a distinct cursor, asserted in e2e via
  `document.elementFromPoint` plus a cursor probe helper.
- **AC4** — A corner *and* an edge handle both keep the group's aspect ratio: the
  width/height ratio after the drag equals the ratio before, within 1 %.
- **AC4b** — Holding `Alt` on an edge handle stretches that one axis only: the other
  scale field is unchanged, and the whole drag is one undo step.
- **AC5** — While rotating, the pivot marker is drawn at the group centre and the
  angle in the readout matches the field's value.
- **AC6** — `Shift` on a move constrains to the dominant axis; `Shift` on rotate
  snaps to 15° steps; both are covered by e2e.
- **AC7** — All existing e2e placement specs still pass unchanged (drag distance in
  mm, corner scale, nudge staying on the face).

## Model change (shipped, version 6)

Only the opt-in per-axis stretch needs it: `Placement.scale: number` became
`scaleX`/`scaleY`, touching `effectivePlacement`, `placeContour`, `flattenGroups`,
project files (version 6), text `relativePlacement` and every `toLayerUnits`
caller. The mechanical change landed with `scaleX === scaleY` and a green suite
before the Alt drag depended on it, in its own commit.

## Non-goals

Rotate about an arbitrary pivot picked by clicking; shear; constraining to a grid;
a full CAD transform gizmo with axis arrows in 3D.

## Risks

Corner/edge screen orientation must be derived from the face plane, not assumed
axis-aligned, or a rotated face gives the wrong resize cursor. Compute the screen
direction of the u and v axes and pick the cursor from that.
