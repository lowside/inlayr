# 0017 — 3MF model import

**Status:** implemented (`parse3mf` / `mergeMeshes` in `src/core/threemf.ts`, wired in `src/app/main.ts`) · **Horizon:** P0 · **Owner need:** knife scales arrive as 3MF from other tools almost as often as STL; refusing them meant a conversion step before the tool could even start.

## Story

As the maker, I want to load a 3MF model like an STL, chosen or dropped on the page (spec 0012 AC9), so I can start inlaying whatever file the part came in.

## Model

**Reading (`parse3mf(buffer): ImportedBody[]`).** Unzips the package with
fflate (a non-zip is refused with the underlying message), finds the 3D model
part through `_rels/.rels` (falling back to `3D/3dmodel.model`), and parses it
with the local XML helper. Bambu Studio and OrcaSlicer keep no meshes in that
root part: its objects point into further `.model` files with the production
extension's `p:path` attribute on a `<component>` (also honoured on a build
`<item>`). Those parts are read on demand, and object ids, material ids and the
`unit` are scoped to the file that declares them. Then:

- **Units** — a model part's `unit` attribute (micron … meter, inch = 25.4) scales
  its vertices and transform translations to millimetres; an unknown unit is
  refused by name.
- **Objects** — each `<object>` is read as one indexed mesh; an object without a
  mesh is an empty body and is dropped later.
- **Components** — an object holding `<components>` resolves its referenced
  objects recursively, applying each component's row-major 3×4 affine transform
  to the child mesh (`transformMesh`), and merges the results. A **component
  cycle** is refused by object id; a dangling `objectid` (in a component or a
  build item) and a `p:path` to a file that is not in the package are refused by
  name.
- **Mirrors** — a component or build transform with a negative determinant
  mirrors the solid, so its triangle winding is reversed to keep it facing
  outward. Two mirrors cancel.
- **Part roles** — `Metadata/model_settings.config` (Bambu Studio, OrcaSlicer)
  marks each component's `subtype`. Modifiers and support blockers/enforcers are
  print settings and are left out. A `negative_part` is refused: merging it would
  add the material it should remove, and the reader does no boolean work.
- **Colours** — one table per material resource: `basematerials` colours from
  `displaycolor`, `colorgroup` colours from `color`; an item resolves its body
  colour via the object's `pid`/`pindex`, defaulting to white. A component's
  colour is its first non-white child's colour.
- **Build** — every `<item>` in `<build>` becomes one `ImportedBody` with the
  item's transform applied; the object's `name` (or `object <id>`) carries over.
  A file with **no build items** falls back to exporting every object that has
  triangles, so hand-authored files without a build section still import.

**Merging (`mergeMeshes`).** Concatenates meshes into one buffer, offsetting
triangle indices per mesh; empty meshes are skipped. It is a vertex/index
concatenation only — shared-position welding is left to the boolean kernel.

**Wiring (`src/app/main.ts`).** Both model paths use the same rule: a `.stl`
file name parses with `parseStl`, anything else goes through
`mergeMeshes(parse3mf(bytes).map((body) => body.mesh))`. The two paths are the
Model picker's `change` handler and a project file's embedded model
(`parseProject` → `restoreWorkspace`). A merged mesh with no triangles is
refused ("No model triangles found"). Per-body colours are **not** preserved on
import: the source becomes one neutral mesh, because the app treats the model as
the material to cut pockets into, not as a coloured print.

## Acceptance criteria

- **AC1** — A 3MF written by this app's `write3mf` round-trips: `parse3mf`
  returns one body per written body with the same names and colours
  (`test/geometry.test.ts`, `test/group-export.test.ts`).
- **AC2** — Nested components resolve with cumulative transforms: a cube
  component translated 2 then its parent translated 1 re-imports with max X at
  13 mm (10 mm cube + 3 mm) (`test/geometry.test.ts`).
- **AC3** — A component cycle is refused with `3MF component cycle at object
  <id>`; a missing referenced object is refused by id; an unreadable zip is
  refused with `Not a valid 3MF (zip) file`.
- **AC4** — A file declaring `unit="inch"` imports with vertices scaled ×25.4
  (`test/geometry.test.ts`).
- **AC5** — The Model picker serves both extensions through one `#model` change
  handler: a file ending `.stl` goes to `parseStl`, anything else to
  `mergeMeshes(parse3mf(...))`, then the same load path (fresh history, faces
  cleared, "Click a flat face to add it"). The e2e suite covers the handler
  with `.stl`; the 3MF branch is covered by the `parse3mf`/`mergeMeshes` unit
  tests.
- **AC6** — Opening a project whose embedded model is a 3MF rebuilds faces and
  groups against the merged mesh through the same
  `parseProject` → `mergeMeshes(parse3mf(...))` → `restoreWorkspace` path
  (`main.ts` project-open handler; covered end to end with an embedded STL in
  `test/e2e/persistence.test.ts`, with the 3MF branch asserted at the unit
  level).
- **AC7** — Components pointing into other model files load with their position
  and volume, in both slicers' layouts, and the same object id in two files
  stays two objects. A missing file, missing object or cross-file cycle is
  refused by name (`test/geometry.test.ts`, `test/e2e/load-controls.test.ts`).
- **AC8** — Mirrored build items and components have positive volume, a double
  mirror is unchanged, and a pocket in a mirrored box removes the expected
  volume (`test/geometry.test.ts`).
- **AC9** — Modifier and support parts are left out of the model; a negative
  part is refused (`test/geometry.test.ts`).

## Non-goals

Preserving imported per-body colour or material assignments; 3MF extensions
other than the production `p:path` reference (per-triangle colours are not
preserved); applying a slicer's negative parts; writing multi-object structure on
import (the import is one source mesh).

## Seams touched

`src/core/threemf.ts` (`parse3mf`, `mergeMeshes`, `transformMesh`, colour
tables), `src/app/main.ts` (`#model` change handler, project open),
`test/geometry.test.ts`, `test/e2e/persistence.test.ts`.

## Slicer-authored input evidence

Synthetic writer round-trips do not establish compatibility with a slicer's
native project. The separate slicer-authored input procedure and observed
workflow are in [slicer compatibility](../slicer-compatibility.md).
Import merges meshes and does not preserve slicer settings or colours.

## Risks

- Multi-body 3MF files (slicer plates with several parts) import as one fused
  source mesh; overlapping parts are not unioned by the reader, and the boolean
  kernel treats coincident faces leniently. Acceptable: the tool expects one
  part per file.
- Files relying on production extensions (beam lattices, gradients) lose
  anything the core `<mesh>` does not carry.
