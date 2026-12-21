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

## Migration

`selected`/`groups`/`shared` become the active face's fields. The existing
single-face code path is the N=1 case, so the geometry functions do not change.
`ADR-0001` is superseded by this spec when implemented.

## Risks

- Pocket overlap between faces on thin geometry — reuse spec 0002 AC5 reporting.
- Body naming grows; keep it short and stable for slicer object lists.
