# 0004 — Multi-face with different artwork per face

**Status:** implemented (`src/core/workspace.ts`, project version 2) · **Horizon:** P1 · **Owner need:** "different"
faces; a knife pair's two sides often both need art.

## Story

As the maker, I want to select several faces and give each its own artwork, so a
paired set of scales is one project.

## Model

Replace `selected: FaceSelection | null` with a face list. The block below is the
**original design sketch**, not the shipped interface: the real `FaceWork` (in
`src/core/workspace.ts`) also carries `label`, `contours`, `objects`, `groups`,
`shared`, `scope`, `artworks` (including stroke mode per SVG), `texts` and
`selectedGroupIds`.

```ts
interface FaceWork {          // design sketch, 2026-12-12
  id: string;                 // stable, for persistence
  triangles: number[];        // chosen coplanar group
  frame: Frame;               // derived from triangles
  artwork: ArtworkState;      // objects, groups, shared placement, stroke mode
}
```

`state.faces: FaceWork[]`, `state.activeFaceId`. Everything that currently reads
`selected`/`groups` reads the active face; export iterates faces.

## Acceptance criteria

- **AC1** — Two faces can hold different SVGs; switching faces swaps the preview
  and the group list without losing either.
- **AC2** — Each face keeps its own shared placement, so fitting one does not
  move the other.
- **AC3** — Pocketed export cuts every face's inward inserts out of the affected
  source bodies (one union and cut per body, spec 0032), plus one uniquely-named
  body per exported group, prefixed by its face label (e.g. `Left: Skin`). See
  ADR-0012 and `output()` in `src/app/export.ts`.
- **AC4** — Selecting a third face does not disturb the first two.
- **AC5** — A project file round-trips every face and the active face.
- **AC6** — Deleting a face removes its bodies and pockets from export.
- **AC7** — Clicking or hovering anywhere on one flat face gives the same triangles and the same
  frame, including on a triangle too thin to have a reliable direction.
- **AC8** — A bevel, slope or fold next to the face is not joined to it.
- **AC9** — A face saved before project version 16 reopens with the triangles it was saved with.
- **AC10** — Undo of adding or removing the active face puts the view back to where it was before that
  step, and Redo to where the step left it. Removing the last face does not move the view, so undo and
  redo of that, as of any other edit, leave the view alone.

## What one flat face is

`src/core/flat-faces.ts`, shared by clicks and hover. A face grows from its largest, thickest triangle over
shared edges. A triangle joins when its corners are within 1e-5 of the model's largest coordinate from the
plane (1 µm on a 100 mm part) and either:

- it faces the same way within 0.08°, or
- it is so thin that rounding explains its direction: its corners need to move no more than two steps of the
  file's coordinates to lie flat. The step is that of float32, or of the last decimal when every coordinate in
  the file has three decimals, four decimals or six digits.

A triangle without area joins its neighbours but is not selected. Surfaces that are not quite flat have no single
answer: where two faces grown on a very gentle curve overlap, a click gives the first.

Before version 16 a face grew from the clicked triangle and used its direction. A sliver's direction is mostly
rounding, so clicking one selected a patch, and a row of slivers split a flat face into halves (issue 150).
Faces saved that way keep that rule (`picker: 1`, spec [0003](0003-project-file.md)). To get the whole
face, delete the face and click it again.

## Migration

`selected`/`groups`/`shared` become the active face's fields. The existing
single-face code path is the N=1 case, so the geometry functions do not change.
`ADR-0001` is superseded by this spec when implemented.

## Risks

- Pocket overlap between faces on thin geometry — reuse spec 0002 AC5 reporting.
- Body naming grows; keep it short and stable for slicer object lists.
