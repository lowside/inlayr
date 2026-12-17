# 0032 — Object-scoped inlay: clip and pocket to the body owning the picked face

**Status:** proposed (documentation only, no implementation) · **Horizon:** P2.1 ·
**Source:** the 2026-12-17 read-only requirements report on object-scoped inlay,
which verified six Manifold-4.0.0 experiments against this repo's own dependency ·
**Depends on:** open questions 21–27 in `docs/open-questions.md`.

## Story

As the maker, I want artwork placed on one body of a multi-body model to clip and
pocket only against that body, so the other bodies keep their surfaces and the
part over a neighbouring body does not silently become a second inlay shell.

## Current state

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
  separate components (index concatenation, no weld); `parseStl` welds vertices by
  quantised position, so two STL bodies with exactly coincident vertices fuse into
  **one** component — a flood-filled face can then span both bodies (verified:
  the same touching pair filled 2-of-4 top triangles on the 3MF path and 4-of-4
  on the STL path). In this spec **"body" means connected shell**, not "3MF
  object"; on the STL path two touching bodies are one body.
- **The scope must be `face region ∩ component(picked triangle)`, never the whole
  face region**, for the same reason: the region itself can span welded bodies.
- **The pocket piece count is wrong today and any multi-body work makes it more
  visible** (open question 27; fix independently of this spec).

## Model

### Body identity is derived, not stored (Q1)

- Recommended: **derived connected components**, computed once at load by
  edge-adjacency (or `Manifold.decompose`), exposed as either a per-triangle index
  or a `bodies: {id, name, triangles}[]` side table built in `setSource`.
- Components are ordered deterministically — recommended: by minimum triangle
  index, which is cheap and independent of Manifold's internal ordering (verified:
  `decompose()` returned stable order regardless of union order).
- A `bodyId` written to a project file, if ever, must be that deterministic index
  and re-derives from the hash-checked model, exactly like today's
  `triangle = face.triangles[0]`.
- 3MF object names are kept for display only; they are not stable across a
  re-export, ids are. Until a decision preserves them (Q1), the status line uses
  positional labels (`Body 2 of 3`).
- Face picking stays exactly as it is: regions are still derived from the merged
  mesh (`planar-regions.ts`, `selectFace`); scope only narrows what each region
  clips against. No body-selection step is added before the click.

### The clip scope

- **Default (Q3, recommended on):** clip and pocket target
  `face region ∩ component(picked triangle)`.
- **Per-face opt-out** ("Clip to owning body"): one persisted per-face field,
  recommended `scope: 'owning-body' | 'whole-source'`, default `'owning-body'`.
  Unticking reproduces today's behaviour — spanning a gap is a legitimate (if
  accidental) output, and the escape hatch keeps it available deliberately.
- Project format: no field for body identity; the scope field is the only
  persisted addition, and it is its own version hop — **version 8 if this spec
  ships first, version 9 if spec 0034's artwork list does** (never renumber a
  hop — `docs/roadmap.md`, "Consolidation"). The migration default for old files
  (today's behaviour vs the new default) follows Q3.

### Behaviours that follow

- **Two faces of the same body** (top and bottom) still clip against that one
  body and still union into one pocket cut — "per-face" scoping must not turn
  "same body" into two cuts.
- **A pocket that spans bodies** subtracts per body; for disjoint bodies that is
  equivalent to today's global subtract and avoids the merged solid's
  coincident-face leniency.
- **Artwork partly off the owning body** drops the rest from preview and export
  and must *report* it by name in the existing `missing`/warning channel, never
  silently trim (today the off part becomes a second shell, ADR-0009's framing).
- **Wall warnings are scoped too.** `groupRisk` raycasts the whole mesh and
  `facePlaneRegion` filters by plane only, so stacked or coplanar neighbours can
  make a sample hit another body and report a wrong wall. Scoping the raycast to
  the owning body is part of this spec, not optional; `facePlaneRegion` does not
  filter by body on either loader path.
- **Pocket pieces are counted per body** (or "N bodies, M pieces"); otherwise
  every multi-body project gets the false split warning (verified today, see
  caveats, and open question 27).
- **Export names keep `Label: group`.** The face label is already the user's
  handle for the body; imported body names are unstable and the label is
  editable. Whether the pocketed export's `Source` object splits into one object
  per source body is open question 25, not decided here.
- **Undo, results, stale preview.** The scope toggle is authoring state, so it
  belongs in the snapshot (ADR-0013); body derivation does not. Changing scope
  calls `invalidate()` like any other edit so the result view cannot show bodies
  from the previous scope.

## Acceptance criteria (draft)

- **AC1** — Two disjoint boxes, one selected face on box 1, artwork overlapping
  both: the generated body's volume equals box 1's intersection only (unit test
  over `clipArtwork`/`cutPockets` with a two-solid fixture in `test/geometry.test.ts`
  or `test/workspace.test.ts`).
- **AC2** — The same project with "Clip to owning body" off reproduces today's
  2-shell, doubled-volume result.
- **AC3** — Pocketed export cuts only the owning body; the other body's volume is
  unchanged.
- **AC4** — A body is identified by its minimum triangle index and is stable
  across save/open of the same model bytes.
- **AC5** — Two faces of the same body still produce one merged pocket cut.
- **AC6** — `pieces` in the export summary is per body; the two-body one-pocket
  case does not claim a split.
- **AC7** — Artwork partly off the owning body is reported by name in the
  existing `missing`/warning channel rather than silently trimmed.
- **AC8** — The scope flag survives save/open with its own migration: an old
  project opens with the migration default chosen by Q3, and a version-8 file
  round-trips byte-identically.

## Open questions

1. **Q1 — where does body identity live?** Derived connected component
   (recommended) vs first-class bodies preserved from 3MF/STL. Accepted cost of
   the recommendation: `parseStl`'s position welding defines what a body is.
   Open-questions item 21.
2. **Q3 — is owning-body scoping the default for every face, with this opt-out?**
   Recommended yes; it also sets the migration default for old projects.
   Open-questions item 23.
3. **Q5 — one exported object per source body?** Recommended once this lands;
   it is a visible change to the current export contract (ADR-0003).
   Open-questions item 25.
4. **Q7 — per-body piece-count wording?** Recommended: fix independently of this
   spec, since it already misreports. Open-questions item 27.

## Non-goals

- First-class, editor-visible bodies with names the user can rename and stored
  identities (that is Q1's rejected branch unless the owner chooses it).
- Mesh editing or per-body artwork assignment beyond the picked face.
- Making face picking body-aware; the click already answers the body.
- Format hops beyond the one scope field.

## Seams touched (when implemented)

`src/core/mesh.ts` / `setSource` (derived body table), `src/core/geometry.ts`
(`clipArtwork`, `cutPockets` per-body scope, `facePlaneRegion`/`groupRisk`
raycast scoping), `src/core/workspace.ts` + `src/core/project.ts` (`scope` field,
migration), `src/app/export.ts` (piece-count wording), `src/app/main.ts` (face-row
toggle, status body labels, `invalidate()`).
