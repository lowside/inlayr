# 0034 — Multiple SVGs in one project: multi-file import (C1) and per-face artwork list (C2)

**Status:** implemented (C1 and C2) · **Horizon:** P2.1 ·
**Source:** the 2026-12-17 read-only requirements report on object-scoped inlay ·
**Depends on:** scope migration for C2; question 24 in `docs/open-questions.md` is answered.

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
| **C2 — several artworks on one face** | `ProjectFace.artworks` is an ordered list; `strokeMode` moves from per-face to per-artwork; `objectIndexes` still index the concatenated face objects | **Yes** — version 9 |

C1 is a flow, not a format change. C2 uses version 9 after the owning-body
scope migration. Both workflows are available in the same editor.

## C1 — multi-file import, one file per chosen face (no format change)

- Selecting one SVG adds it to the active face (C2). Selecting multiple
  files opens an editable assignment dialog before any artwork changes.
- Files are ordered by filename and assigned by default starting at the active
  face, wrapping through the face list. Every destination must be distinct.
- **Too few faces:** when the number of selected files exceeds the number of
  faces, the dialog opens with a status message
  `{N} files need {N} faces; you have {M}. Cancel, add face(s), then select
  the files again.` and the Import button is disabled. The file-to-face
  selects are still visible. Amended by spec 0044.
- The dialog identifies existing SVGs that will be replaced (per-face, in the
  select option text). The hint "Only the first SVG on each assigned face will
  be replaced." is shown only when at least one face already carries an artwork.
- Cancel, invalid destinations or any failed import leave all faces unchanged.
  Confirming a valid assignment imports all files as one undoable edit.
- Each file replaces the first artwork of its chosen face or adds the first
  entry. Other entries and typed text survive. Export names use face and group;
  the download stem is the open project name, otherwise the model name.

**AC1** — Selecting two SVG files assigns one to each of two faces in
filename order; a mis-assignment is fixable before any state change.

## C2 — several artworks on one face (project version hop)

- The artwork section becomes a list per face: name, object count, stroke mode,
  remove, **Add SVG**. Imports are **additive**, not replacing.
- Each artwork carries its own `strokeMode` and its own object-index range;
  objects concatenate in artwork order (SVG objects first, then glyphs), and
  `groups[].objectIndexes` stay indices into `face.objects`.
- Removal drops only the removed SVG's members, including in mixed groups.
  Groups retaining other artwork or glyphs keep their settings and re-index.
  Stroke changes rebind the affected entry only; ambiguous changes in object
  count are refused. Apply artwork (0033) copies the entire list.
- Version 8 → 9 lifts the previous `artwork` into a zero- or one-element list
  and moves `strokeMode` into that entry. Version 10 then assigns print slots.

**Acceptance criteria**
- **AC2** — Two artworks on one face: objects concatenate, group
  `objectIndexes` stay valid, export produces one body per group with no index
  drift.
- **AC3** — Removing an artwork deletes only its groups and re-indexes
  survivors.
- **AC4** — A version 8 face with artwork opens as a one-artwork face with
  unchanged groups (version 10 adds only the print assignments).
- **AC5** — Saving twice is byte-identical (0003 AC5 holds).
- **AC6** — Per-artwork stroke mode round-trips independently.

## Size of each SVG

Each SVG keeps its own scale. Every added or replacing file is sized by the
same rule as the first one on a face (its visible artwork fits the face),
whether it arrives through **Add SVG**, a drop or multi-file import. SVG
drawing units never carry over from one file to another.

- The face's sole SVG sets the shared placement. Any other stores the
  difference in its groups' own scale; no format change.
- Position and rotation still follow the shared placement. Artwork already on
  the face keeps its size and place.
- A stroke-mode change, saved projects and recovery drafts keep stored scales,
  including the inherited ones written before this rule.
- **By fill colour**, **One per object**, **From selection** and moving objects to
  a **New group…** keep each scale. Moving them to an existing group applies that
  group's scale.
  A group has one scale, so objects at two scales make two groups. Scales a
  project file stores as the same number (six decimals) count as one.
- **All groups** Width, Height and **Fit to face** measure the placed, exported
  groups, as the canvas frame does. Fit changes only the shared placement, so
  relative sizes and layout hold, and centres the result.
- The **own scale** of an SVG or typed text is the group scale it was added at, relative to the
  shared placement and including any mirroring that cancels a mirrored layout.
  Resizing or fitting **All groups** and switching the stroke mode leave it as is.
- **Reset placement** on a group returns it to the shared position and rotation
  at its artwork's own scale, so it never resizes or mirrors an untouched group. A
  group without one own scale (artwork of different sizes) keeps its scale.
- **Reset placement** on **All groups** centres the shared placement and every
  group, unturned and unmirrored, and returns every SVG to the size **Add SVG**
  gives it on this face and typed text to the size it was typed. Nothing is fitted
  to the face or to the box around the groups.
  - **Invariant:** after it, every group's outline is the one it had when its SVG
    or text was first added to the face, whatever moved, turned, mirrored or
    resized it since, on All groups or on the group. Pressing it again changes
    nothing, and it gives the same result after a reopen.
  - Switching the stroke mode changes what the artwork covers, so Reset then gives
    the size **Add SVG** gives it in that mode.
  - The exception is a group merged from drawings of different added sizes: it
    has no one added size, so it keeps the size it has and is only centred and
    straightened.
- An object whose group was deleted comes back at its own scale with **By fill
  colour** or **One per object**; typed text comes back at the size it was typed.
- **Paste layout** never applies one SVG's scale to another: see
  [0014](0014-copy-paste-mirror-layout.md#faces-with-several-svgs).
- The shared scale is in the first SVG's units, so the first SVG's own scale is
  always 1. Removing or replacing the first of several SVGs restates the shared
  scale without moving or resizing anything.
- The project file does not record own scales. After a reopen, the first SVG's is
  1 and any other's is the scale its groups share. If they differ, a group still
  at the scale the SVG would be added at decides; otherwise Reset on a group keeps
  its scale. So a later SVG whose groups were all resized before saving resets to
  that saved size on a group, and to its added size on **All groups**.

**AC7** — A small and a large SVG added to one face, in either order, each fit
the face; a saved project reopens with the scales it was saved with.

## Owner decision

- **Q4:** Support several SVGs on one face. C2 follows the scope migration and
  C1 integration and checks; it is not part of the C1 format-preserving change.

## Non-goals

- Linked artwork shared between faces (ADR-0040 chooses independent copies).
- Non-SVG artwork formats.
- Automatic merging of overlapping artworks into one group set.
- Any of C1's assignment UI changing the format.

## Seams touched

C1: `src/app/main.ts` (`#svg` multiple), `src/core/workspace.ts` (assignment
loop over existing `importArtwork`).
C2: `src/core/workspace.ts` (`FaceWork` artwork list), `src/core/project.ts`
(version hop + migration), `src/app/main.ts` / group rows (artwork list UI,
removal re-indexing), export unchanged (`objectIndexes` remain `face.objects`
indices).
