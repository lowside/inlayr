# 0032 — Object-scoped inlay: clip and pocket to the body owning the picked face

**Status:** implemented · **Horizon:** P2.1 ·
**Source:** the 2026-12-17 read-only requirements report on object-scoped inlay,
which verified six Manifold-4.0.0 experiments against this repo's own dependency ·
**Decision:** ADR-0039 · **Project version:** 8

## Story

As the maker, I want artwork placed on one body of a multi-body model to clip and
pocket only against that body, so the other bodies keep their surfaces and the
part over a neighbouring body does not silently become a second inlay shell.

## Before this change

Verified by code reading and the report's six Manifold experiments (no app run):

| Fact | Where |
|---|---|
| **No body identity exists.** The app holds one merged `MeshData` (`vertProperties` + `triVerts`); 3MF body names and colours are discarded at import. There is no face→body relation in code or in the project format | `src/app/main.ts`, `src/core/mesh.ts`, `mergeMeshes`, `src/core/threemf.ts` |
| Import flattens to one mesh by design | `mergeMeshes(parse3mf(bytes).map(b => b.mesh))`, `parseStl` for STL |
| **Artwork already crosses between bodies by default.** Two disjoint 10 mm boxes 10 mm apart under one prism: the intersect has the full 200 mm³ volume and 2 components. Today there is no object scope at all — this is unconditional | verified experiment 1 |
| Clip and pocket target the whole source: `prism ∩ solid` with `solid` the merged mesh, and every face's inward inserts are unioned into one subtraction from it | `clipArtwork`, `cutPockets`, `src/core/geometry.ts` |
| **The pocket piece-count warning is already wrong for multi-body sources.** Two disjoint bodies with one 2 mm pocket: `decompose().length = 2`, so the export summary claims *"The pockets split the model into 2 pieces"* although nothing was split | verified experiment 2; `src/app/export.ts` |

## The caveats this spec must carry

- **STL welding makes "the body owning this face" ambiguous.** 3MF bodies stay
  separate shells (index concatenation, no weld); `parseStl` welds vertices by
  quantised position, so two STL bodies with exactly coincident vertices fuse into
  **one** component — a flood-filled face can then span both bodies (verified:
  the same touching pair filled 2-of-4 top triangles on the 3MF path and 4-of-4
  on the STL path). In this spec **"body" means connected shell plus the walls
  of its sealed cavities**, not "3MF object"; on the STL path two touching
  bodies are one body.
- **The scope must be `face region ∩ component(picked triangle)`, never the whole
  face region**, for the same reason: the region itself can span welded bodies.
- **Count pieces per original body**, not across the model. A pair of bodies
  should not look like a split caused by pocketing.

## Model

### Body identity is derived, not stored (ADR-0039)

- **Derived connected components**, computed once at load by edge-adjacency:
  `sourceBodies` maps each triangle to its body and supplies that body's mesh.
- **A sealed cavity is part of the body around it.** A closed shell that faces
  inward joins the smallest outward-facing shell enclosing it, so a hollow model
  is one body and stays hollow. Artwork deeper than the wall stops at the cavity.
  A separate solid inside a cavity faces outward and remains its own body, even
  when it rests on the wall, fills the cavity or crosses it: a shell encloses a
  cavity only if it holds the material behind the whole wall. An inward shell
  that nothing encloses, or that is not closed, also stays separate.
- Components are ordered deterministically by minimum triangle index, independent
  of Manifold's internal ordering.
- Only `triangle = face.triangles[0]` identifies the body: a face connects over shared edges, so it is on
  the body that was clicked. Its index
  in the component table re-derives from the hash-checked model on open.
- Imported body names and identities are not preserved in this initial scope;
  the status line uses positional labels (`Body 2 of 3`). Preserving first-class
  imported identities is a separate future roadmap enhancement.
- Face picking stays exactly as it is: regions are still derived from the merged
  mesh (`flat-faces.ts`, `selectFace`); scope only narrows what each region
  clips against. No body-selection step is added before the click.

### The clip scope

- **Clip to owning body** is on for new faces. The picked triangle determines
  the material for exact preview, generation, wall warnings and pockets. Raised
  artwork stays within the selected region on that body, even after clearance.
  Inward artwork follows the actual solid, including curved material beyond
  the flat support. Draft preview remains deliberately unclipped.
- Unchecking it restores whole-source behaviour, including inward artwork
  spanning a gap as two shells of one insert.
- Version 8 adds only `scope: 'owning-body' | 'whole-source'` per face. Existing
  faces from versions 1–7 open as `whole-source` to preserve the print.

### Behaviours that follow

- **Two faces of the same body** (top and bottom) still clip against that one
  body and still union into one pocket cut — "per-face" scoping must not turn
  "same body" into two cuts.
- **A pocket that spans bodies** subtracts per body; for disjoint bodies that is
  equivalent to today's global subtract and avoids the merged solid's
  coincident-face leniency.
- **Artwork partly off the owning body** is trimmed and named in the Generate
  status and warning list. Wholly missing bands are named separately.
- **Wall warnings** filter planar samples and raycast against the same target,
  so stacked or coplanar neighbours cannot supply another body's wall.
- **Pocketed export** writes `Model` for a single body, or `Model 1`,
  `Model 2`, … in component order. Each source body remains one object even
  if a cut splits it. Only actual splits are reported, by body. Raw export
  writes the uncut model as one `Model`. The body was named `Source` until
  spec 0045 (owner, 2026-12-25).
- **Insert names keep `Label: group`**. The editable face label, not a discarded
  import name, identifies the face in the slicer.
- **Undo, results, stale preview.** The scope toggle is authoring state, so it
  belongs in the snapshot (ADR-0013); body derivation does not. Changing scope
  calls `invalidate()` like any other edit so the result view cannot show bodies
  from the previous scope.

## Acceptance criteria

- **AC1** — Two disjoint boxes, one selected face on box 1, artwork overlapping
  both: the generated body's volume equals box 1's intersection only (unit test
  over exact preview, `generateBodies` and `cutPockets` in `test/owning-body.test.ts`).
- **AC2** — The same project with "Clip to owning body" off reproduces today's
  2-shell, doubled-volume result.
- **AC3** — Pocketed export cuts only the owning body; the other body's volume is
  unchanged.
- **AC4** — Bodies are ordered by minimum triangle index, and their derived
  identities are stable across save/open of the same model bytes.
- **AC5** — Two faces of the same body still produce one merged pocket cut.
- **AC6** — `pieces` in the export summary is per body; the two-body one-pocket
  case does not claim a split.
- **AC7** — Artwork partly off the owning body is reported by name in the
  existing `missing`/warning channel rather than silently trimmed.
- **AC8** — The scope flag survives save/open with its own migration: an old
  project opens with existing faces set to whole-source, version 8 preserves
  explicit scope, and a current file round-trips byte-identically.
- **AC9** — A box with a sealed cavity is one body: pocketed export writes one
  hollow `Model`, artwork deeper than the wall ends at the cavity, and a hollow
  project saved by v0.1.3 exports the volumes v0.1.3 did. A separate solid in
  the cavity is its own body, uncut, whether it floats, touches the wall, fills
  the cavity or crosses it.

## Policy

Questions 23, 25 and 27 are answered in `docs/open-questions.md`; AC6 governs
the per-body piece count.

## Non-goals

- First-class identities preserved from import, including editor-visible bodies
  and renameable names; these are a separate future roadmap enhancement.
- Mesh editing or per-body artwork assignment beyond the picked face.
- Making face picking body-aware; the click already answers the body.
- Format hops beyond the one scope field.

## Seams touched

`src/core/mesh.ts` (component table), `src/core/geometry.ts` (clips, wall
footprint and per-body cuts), `src/core/workspace.ts` and `src/core/project.ts`
(face target and persistence), `src/app/export.ts` (source objects and split
reporting), `src/app/main.ts` (per-face control, preview and warnings).
