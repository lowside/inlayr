# 0034 — Multiple SVGs in one project: multi-file import (C1) and per-face artwork list (C2)

**Status:** proposed (documentation only, no implementation) · **Horizon:** P2.1 ·
**Source:** the 2026-12-17 read-only requirements report on object-scoped inlay ·
**Depends on:** open questions 24 in `docs/open-questions.md`.

## Story

As the maker with a knife-scale pair (C1) or a face that wants several distinct
artworks (C2), I want to get more than one SVG into the project without
uploading, switching face, uploading again — and, for C2, without losing an
artwork when I add another one to the same face.

## Two separately shippable parts

**The reason they are separate is the data model, not the UI:**

| Part | Unit of state | Format change? |
|---|---|---|
| **C1 — multi-file import to different faces** | a *flow* over the existing one-SVG-per-face model | **No** — no format hop |
| **C2 — several artworks on one face** | `ProjectFace.artwork` goes from one object to an ordered list; `strokeMode` moves from per-face to per-artwork; `objectIndexes` become meaningful only relative to a named artwork | **Yes** — version hop |

Merging them into one spec or one ship would force C2's version bump onto C1,
which needs none and unblocks the stated "assign each SVG to a face" job today.
Ship C1 first; C2 only if the owner really needs several SVGs on one face (Q4).

## C1 — multi-file import, one file per chosen face (no format change)

- `#svg` accepts `multiple`; each selected file is assigned in order to a chosen
  face, or a small assignment list appears when the count exceeds 1 and no
  explicit target is set.
- Deterministic default: files land on the active face in filename order; the
  user reassigns before confirming.
- Each file goes through the existing one-SVG-per-face import; no re-architecting
  of `FaceWork`.

**AC (draft)** — Selecting two SVG files assigns one to each of two faces in
filename order; a mis-assignment is fixable before any state change.

## C2 — several artworks on one face (project version hop)

- The artwork section becomes a list per face: name, object count, stroke mode,
  remove, **Add SVG**. Imports are **additive**, not replacing.
- Each artwork carries its own `strokeMode` and its own object-index range;
  objects concatenate in artwork order (SVG objects first, then glyphs), and
  `groups[].objectIndexes` stay indices into `face.objects`.
- **Removing an artwork deletes only its groups and re-indexes survivors** —
  this is the part that makes C2 a real spec rather than a file-picker change.
- Format: `face.artworks: {name, text, strokeMode}[]` (ordered), with
  `migrateV7`-style migration lifting the single `artwork` into a one-element
  list. A file saved by the previous version must open with exactly today's
  groups; a v7 file opened by a v8 reader produces identical groups.
- Determinism from spec 0003 AC5 (byte-identical second save) must hold across
  the new field ordering.
- **Project version impact:** whichever of spec 0032's scope field or this C2
  list ships first takes the next version; the other takes the one after (never
  renumber a hop).

**ACs (draft)**
- **AC2** — Two artworks on one face: objects concatenate, group
  `objectIndexes` stay valid, export produces one body per group with no index
  drift.
- **AC3** — Removing an artwork deletes only its groups and re-indexes
  survivors.
- **AC4** — A previous-version project opens as a one-artwork face with
  byte-identical groups.
- **AC5** — Saving twice is byte-identical (0003 AC5 holds).
- **AC6** — Per-artwork stroke mode round-trips independently.

## Open question

- **Q4 — should C ship as C1 only for now?** Recommended: C1 first (no format
  change, unblocks the stated flow); C2 only if the owner needs several SVGs on
  one face. Open-questions item 24.

## Non-goals

- A linked/instantiated artwork shared between faces (that is spec 0033's open
  Q2 territory; do not pre-build it here).
- Non-SVG artwork formats.
- Automatic merging of overlapping artworks into one group set.
- Any of C1's assignment UI changing the format.

## Seams touched (when implemented)

C1: `src/app/main.ts` (`#svg` multiple), `src/core/workspace.ts` (assignment
loop over existing `importArtwork`).
C2: `src/core/workspace.ts` (`FaceWork` artwork list), `src/core/project.ts`
(version hop + migration), `src/app/main.ts` / group rows (artwork list UI,
removal re-indexing), export unchanged (`objectIndexes` remain `face.objects`
indices).
