# Merge plan for the five parallel feature branches

> **Historical, not maintained.** This was the checklist for merging five
> parallel feature branches in December 2026; that work is finished and recorded
> in [`docs/roadmap.md`](../roadmap.md). It is kept only as a record of how the
> merges were sequenced, and its commit hash and line counts are no longer
> verifiable against the tree.

Branched from `223264e`. Four features plus one review. This file is the checklist
for merging them, and for the refactor pass afterwards.

## Expected conflicts, and how to resolve them

### 1. Project file version

Three branches bump `PROJECT_VERSION` in `src/core/project.ts`:

- **0005 clearance** adds `clearance` per group.
- **0006 text** adds text parameters per face.
- **wall guard** should not need a field, but may add one.

Resolution: take the highest version, keep **one** migration chain
(v1 → v2 → v3 → …) with each step narrow, and add a test per hop. Never renumber an
existing step: a file saved by any shipped version must still open.

### 2. `Group` shape

**0005** adds `clearance`. Any other branch touching `createGroup`, `snapshot`,
`mergeGroups`, `moveObjects` or `restoreWorkspace` must carry the field through.
Search every `{ ...group }` spread and every hand-built group literal.

### 3. `main.ts` group row and placement panel

Both **0005** (clearance input) and **0006** (text section) add controls. Expect
conflicts in `renderGroups` and the sidebar markup. Resolve by keeping the row
builders as data lists rather than more inline `innerHTML`, if cheap.

### 4. `Artwork` production

**0006** introduces a second producer of `Artwork` (typed text) beside
`parseArtwork`. The two must converge on one shape. Check that text objects carry
`node`/`bounds` correctly and survive `centerArtwork`, `groupsFromSvg` replacement,
`snapshot` and project save/load.

### 5. Material-behind-face measurement

**wall guard** adds depth-vs-thickness measurement. **0005** offsets the region
before extrusion, which changes effective depth at the edges. They must not
disagree about what "depth" means. One helper, documented in `docs/decisions.md`.

### 6. Test helpers

Both wall guard and 0005 add geometry tests with their own fixtures (box, cylinder,
tapered solid). After merging, lift shared fixtures into `test/fixtures.ts` rather
than duplicating a tapered box three times.

## Measured before the merges (as of 2026-12-12, not current)

At the time, `src/app/main.ts` was around 1,100 lines with eight labelled
sections; two of them were already large enough to move once the merges settled
(faces UI, groups UI). `current()` (the active face) was called in roughly 21
places. Both numbers have moved several times since and are not a claim about the
current file; measure the tree if you need today's figure.

## Refactor pass, after the merges land

Look for, in this order:

1. **Duplicated geometry fixtures** across `test/*.test.ts` — extract once.
2. **`main.ts` growth.** It is already ~1000 lines with the face list, groups,
   placement, export and project wiring. If the merged result pushes past that,
   extract the group-row rendering and the export path into `src/app/` modules.
   Do not restructure before merging; the conflicts would be worse.
3. **Repeated "which face?" plumbing.** Several paths do
   `const face = current(); if (!face) return;`. If that pattern grows, a single
   `withActiveFace(fn)` helper is justified — but only if it removes real
   repetition, not as ceremony.
4. **Two ways to say the same thing** in the export status strings, once the wall
   warning and pocket notes coexist. Consolidate into one notes builder.

## Gates after every merge

`npm test` (unit), `npm run test:e2e` (browser), `npm run typecheck`,
`npm run build`. A merge is not done until all four are green on the merged tree,
not on the branch.
