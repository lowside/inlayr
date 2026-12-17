# 0033 — Apply artwork and layout to another face, with explicit mirror X / Y

**Status:** proposed (documentation only, no implementation) · **Horizon:** P2.1 ·
**Extends:** spec [0014](0014-copy-paste-mirror-layout.md) (implemented) ·
**Decision:** ADR-0040 ·
**Owner need:** the copy/paste work of 0014 copies *layout only*; making a matched
knife-scale pair still requires re-importing and re-grouping the same SVG on the
second face by hand. One action should carry the artwork *and* its placement.

## Story

As the maker, I want to apply the active face's artwork and layout to another
face — optionally mirrored on X or Y — so a matched pair is produced from one
face's work in one action per target face.

## Current state

| Fact | Where |
|---|---|
| Layout copy/paste with Mirror X is implemented; it deliberately copies no artwork | spec 0014, `src/core/groups.ts`, `src/app/main.ts` |
| A second face needs the SVG imported separately today, and `importArtwork` **replaces** `face.objects` and all non-text groups and re-fits `shared` | `importArtwork`, `src/core/workspace.ts` |
| Mirror Y exists in the model (`applyLayout(faceId, 'y')`, `mirrorPlacement`/`pasteFaceLayout`) but no button or shortcut reaches it — roadmap R9 | `src/core/groups.ts`, `docs/roadmap.md` Deferred R9 |
| A mirrored placement persists in the existing format as `scaleX < 0`; no new project fields | `Placement`, `src/core/project.ts` |
| Mirrored winding survives the boolean (verified experiment: `scaleX = -1` keeps holes for both `evenOdd` and `nonZero`) | verify Manifold-4.0.0 experiment in the report |

## Model

### One action: copy artwork + layout, paste onto a target face

- Copies the active face's artwork (`svgText`, `svgName`, `strokeMode`) **plus**
  its `FaceLayout` (0014's snapshot: `shared`, per-group `placement`, `depth`,
  `clearance`, `visible`, `fillRule`) onto a chosen face.
- **Copy, not link** (ADR-0040): source and destination remain independently
  editable after applying. Later edits to either face do not change the other.
  Linked instances would require a separate design; do not pre-build them.
- **Zero new persisted fields:** mirrored faces are already representable by the
  signed `scaleX` at the current project version; mirror stays persisted
  implicitly, which matches 0014's stance.
- **Order matters and is the point of one action:** import → paste (mirrored).
  `importArtwork` overwrites `face.shared` with a freshly fitted scale, so paste-
  after-application is required; paste-then-import would destroy the pasted
  layout. As a side benefit, with the same SVG on both faces the pasted group
  names match by construction — 0014's weakest point (name-matched groups)
  disappears in this flow.
- Colours stay the target face's own, as in 0014 (its AC1 preserved).
- One undo step per apply; the source face is untouched.

### Mirror axes: both, chosen explicitly (Q6)

- Offer **Apply + Mirror X** and **Apply + Mirror Y** — or one button plus an axis
  choice — with no auto-detection of which axis a face pair is symmetric about
  (0014 non-goal kept). This closes R9: `mirrorPlacement`/`pasteFaceLayout`
  already support `'y'`; only the wiring is missing.
- The mirror transform is 0014's (`mirrorPlacement`, pure): Mirror X negates
  `x`, `rotation`, `scaleX`; Mirror Y negates `y`, `rotation`, `scaleY`.

### Target face

- The target must already exist as a face; if the pair's second scale has no face
  picked yet, the flow is: pick face → apply.
- Applying to a face with no groups is refused with a message and no state change
  (0014 AC7's rule, carried over).

## Acceptance criteria (draft)

- **AC1** — Applying Face 1's artwork to Face 2 sets Face 2's `svgText`,
  `svgName` and `strokeMode`, replaces its non-text groups (as any import does)
  with the source's group set, and copies the layout; Face 2's colours stay its
  own.
- **AC2** — Apply + Mirror X leaves `scaleX` negated on `shared`; the export
  volume and hole topology match the unmirrored body (winding verified
  constructible above).
- **AC3** — Apply + Mirror Y is reachable by a button and a shortcut (closes R9).
- **AC4** — One undo step per apply; the source face is untouched.
- **AC5** — Applying to a face with no groups is refused with a message and no
  state change.
- **AC6** — A project saved after a mirror reopens with the same signed `scaleX`
  (round-trip at the current project version; no new field).
- **AC7** — The status line follows 0014's grammar: `Applied artwork to Face 2: 3
  groups, layout mirrored on X.`
- **AC8** — With the same SVG on both faces, every pasted group name matches (no
  unmatched-group message in this flow).
- **AC9** — After applying, edits to the source artwork or layout leave the
  destination unchanged, and edits to the destination leave the source unchanged.

## Open questions

1. **Q6 — which mirror axis, and is it chosen per pair?** Recommended: expose both
   X and Y, chosen explicitly; no auto-detection. Open-questions item 26.

## Non-goals

- Linked instances (edit once, update everywhere) — a third spec if wanted.
- Mirroring the SVG's own polygon data (0014's non-goal kept: the mirror is on
  the placement transform).
- Cross-project apply (0014's non-goal kept).
- Applying to the same face; duplicating a face remains out of scope.
- Automatic axis detection.

## Seams touched (when implemented)

`src/core/workspace.ts` (`importArtwork` reuse, no re-fit on apply),
`src/core/groups.ts` (`copyFaceLayout`, `pasteFaceLayout`, `mirrorPlacement` —
existing), `src/app/main.ts` (face-row *Apply artwork to…*, target selector,
Apply + Mirror X / Y buttons, status, undo checkpoint), plus the R9 wiring for
Mirror Y in the same row.
