# 0033 — Apply artwork and layout to another face, with explicit mirror X / Y

**Status:** implemented · **Horizon:** P2.1 ·
**Extends:** spec [0014](0014-copy-paste-mirror-layout.md) (implemented) ·
**Decision:** ADR-0040 ·
**Owner need:** the copy/paste work of 0014 copies *layout only*; making a matched
knife-scale pair still requires re-importing and re-grouping the same SVG on the
second face by hand. One action should carry the artwork *and* its placement.

## Story

As the maker, I want to apply the active face's artwork and layout to another
face — optionally mirrored on X or Y — so a matched pair is produced from one
face's work in one action per target face.

## Using the action

Open **Layout actions** on the active face and choose another face under
**Apply artwork to**. Choose **Apply as-is**, **Apply + Mirror X** or
**Apply + Mirror Y**. Ctrl/⌘+Shift+Y invokes the last of these only with the
sidebar visible, controls open, a destination selected and focus outside fields
and dialogs.
The source stays active. Applying artwork neither reads nor replaces the
layout-only clipboard.

## Model

### One action: copy artwork + layout, paste onto a target face

- Copies the active face's entire ordered `artworks` list (name, SVG text and
  stroke mode per entry) **plus**
  its `FaceLayout` (0014's snapshot: `shared`, per-group `placement`, `depth`,
  `clearance`, `visible`, `fillRule`) onto a chosen face.
- **Copy, not link** (ADR-0040): source and destination remain independently
  editable after applying. Later edits to either face do not change the other.
  Linked instances would require a separate design; do not pre-build them.
- **Zero new persisted fields:** mirrored faces are already representable by the
  signed `scaleX` or `scaleY` at the current project version; mirror stays persisted
  implicitly, which matches 0014's stance.
- Import before copying the layout. Import fits the artwork; the final shared
  transform replaces that fit, with no subsequent refit. Copy group order,
  names and SVG membership by object index, including renamed, split and merged
  groups. The result is put in drawing order ([0009](0009-material-mapping.md), Body
  order). Unlike clipboard paste, duplicate names do not conflate placements.
- Keep target colours and slot assignments by exact group name, then use remaining
  target SVG groups in order. Extra groups, with no target group left, keep the source group's
  colour and print slot.
- Typed text is not copied. Target text retains its face-plane placement,
  including glyphs previously grouped with SVG objects.
- One undo step per apply; the source face is untouched.

### Mirror axes: both, chosen explicitly (Q6)

- The maker chooses plain copy, Mirror X or Mirror Y for each application
  (question 26, ADR-0040). There is no automatic symmetry detection.
- The mirror transform is 0014's (`mirrorPlacement`, pure): Mirror X negates
  `x`, `rotation`, `scaleX`; Mirror Y negates `y`, `rotation`, `scaleY`.

### Target face

- The target must already exist as a face; if the pair's second scale has no face
  picked yet, the flow is: pick face → add artwork or text → apply.
- Applying to a face with no groups is refused with a message and no state change
  (0014 AC7's rule, carried over).

## Acceptance criteria

- **AC1** — Applying Face 1's artwork to Face 2 copies every SVG, name and
  stroke mode in order, replaces its non-text groups
  with the source's group set, and copies the layout; Face 2's colours stay its
  own, and groups beyond its count keep Face 1's.
- **AC2** — Apply + Mirror X leaves `scaleX` negated on `shared`; the export
  volume and hole topology match the unmirrored body for both winding rules.
- **AC3** — Apply + Mirror Y is reachable by a button and a shortcut.
- **AC4** — One undo step per apply; the source face is untouched.
- **AC5** — Applying to a face with no groups is refused with a message and no
  state change.
- **AC6** — A project saved after a mirror reopens with the same signed `scaleX`
  (round-trip at the current project version; no new field).
- **AC7** — The status line names the replaced artwork, any recoloured groups, and
  Undo: `Replaced wolf.svg on Face 2 with two-groups.svg, layout mirrored on X.
  "red" keeps Face 2's colour. Undo to restore.` Amended by spec 0044.
  When the target had no prior artwork, fall back to the original grammar:
  `Applied artwork to Face 2: 3 groups, layout mirrored on X. Undo to restore.`
- **AC8** — With the same SVG on both faces, every pasted group name matches (no
  unmatched-group message in this flow).
- **AC9** — After applying, edits to the source artwork or layout leave the
  destination unchanged, and edits to the destination leave the source unchanged.

## Non-goals

- Linked instances (edit once, update everywhere) — a third spec if wanted.
- Mirroring the SVG's own polygon data (0014's non-goal kept: the mirror is on
  the placement transform).
- Cross-project apply (0014's non-goal kept).
- Applying to the same face; duplicating a face remains out of scope.
- Automatic axis detection.

## Test mapping

`test/workspace.test.ts`, `test/text.test.ts` and `test/copy-paste.test.ts`
cover membership, independence, colours, text, refusals, saved transforms and
mirrored exports. `test/e2e/copy-paste.test.ts` covers the disclosure, shortcut,
status, draft refresh, clipboard and undo.
