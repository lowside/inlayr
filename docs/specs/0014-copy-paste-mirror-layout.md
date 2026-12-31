# 0014 — Copy / paste / mirror artwork layout across faces

**Status:** implemented (`src/core/groups.ts`, `src/app/main.ts`) · **Horizon:** P1.5 · **Owner need:** making a matched
knife-scale pair (left and right handle halves) today requires manually re-doing
SVG placement on the second face. The two faces carry the same artwork, so a
copy/paste shortcut followed by a mirror flip should produce the right face's
layout from the left face in two clicks.

## Story

As the maker, I want to copy the placement layout from one face and paste it —
optionally mirrored — onto another face, so a matched pair of knife scales
shares one positioning decision instead of two.

## Model

### What a "layout" contains

A snapshot of a face's authoring configuration, **not** its objects or SVG text:

```ts
export interface FaceLayout {
  shared: Placement;                // the face-wide transform
  groups: FaceLayoutGroup[];
}

export interface FaceLayoutGroup {
  name: string;                     // matched by name when pasting
  placement: Placement;             // per-group placement
  depth: number;                    // signed mm; sign is the direction
  clearance: number;                // mm
  visible: boolean;
  fillRule: 'evenodd' | 'nonzero';
}
```

The five placement fields (`x`, `y`, `rotation`, `scaleX`, `scaleY`), the depth
(which carries the direction), clearance, visibility and fill-rule are
everything that changes the exported geometry. Object identity and colour are
the target face's own business and are not overwritten.

### Copy

`copyFaceLayout(face: { groups: Group[]; shared: Placement }): FaceLayout` —
pure snapshot; no side-effects.

### Paste

`pasteFaceLayout(target: { groups: Group[]; shared: Placement }, layout: FaceLayout, mirror?: 'x' | 'y', match?): number`
returns how many target groups matched. `match(group)` picks the copied entry for
a group; by default it is the first with the same name.

1. `target.shared` ← `layout.shared` (direct copy), then mirror if requested.
2. For each group in `target.groups` whose name appears in `layout.groups`: copy
   `placement`, `depth`, `clearance`, `visible`, `fillRule`. If mirroring, negate the
   placement's own `rotation` (see Two-layer mirror accuracy).
3. Groups on the target that have no name match in the layout keep their current
   placement unchanged.
4. Groups in the layout not found on the target are silently ignored.

Name matching is case-sensitive and exact, because group names are user-
authored and changing case is a distinguishing edit.

### Faces with several SVGs

The app copies with `captureLayout(face)` and pastes with
`pasteLayout(face, layout, mirror?)` (`src/core/workspace.ts`), which add each
SVG's and text's own scale ([0034](0034-multi-svg-workflow.md#size-of-each-svg))
to the layout and wrap the steps above. A scale only means something in its own
SVG's units, and plain SVGs all call their group "Ungrouped", so:

- Among copied groups with the same name, a group takes the settings of the one
  from the same SVG, in order when there are several. With none from the same SVG
  it takes the first unused one of that name.
- Settings from another SVG apply the resize made there, measured from that SVG's
  own scale, to the group's own scale.
- If an SVG is on both faces, sizes on the pasted face equal those on the copied
  face, whatever the order of the SVGs, and unmatched groups keep their size
  relative to it.
- If no SVG is on both faces, `shared` is copied as it is: the faces are taken to
  use the same drawing units.

### Mirror

`mirrorPlacement(p: Placement, axis: 'x' | 'y'): Placement` — pure function.

Mirror-X (reflect about the face's Y axis, flipping left↔right as seen from
outside the face):
```
x     → −x
y     → y
rotation → −rotation
scaleX → −scaleX
scaleY → scaleY
```

Mirror-Y (reflect about the face's X axis, flipping top↔bottom):
```
x     → x
y     → −y
rotation → −rotation
scaleX → scaleX
scaleY → −scaleY
```

**Derivation.** `placeContour` maps SVG point `(px, py)` to face-plane `(u, v)`:
```
u = x + scaleX·px·cos(r) − scaleY·py·sin(r)
v = y + scaleX·px·sin(r) + scaleY·py·cos(r)
```
Applying Mx = (u,v) → (−u, v) gives `(x', rotation', scaleX', scaleY') = (−x, −r, −scaleX, scaleY)`.
Applying My = (u,v) → (u, −v) gives `(y', rotation', scaleX', scaleY') = (−y, −r, scaleX, −scaleY)`.

**Negative scaleX / scaleY** are intentional and geometrically correct: they tell
`placeContour` to flip the artwork on that axis before rotating. The placement
numeric inputs' `positive: true` guard only prevents *typing* a negative value;
it does not reject programmatic writes. The display shows the raw signed value,
which makes it visible that the face is mirrored. Entering a positive percentage
changes the magnitude, as do corner, edge and wheel resizes. Each axis keeps its
sign down to the minimum magnitude of 0.1%, including a text group's compensating
scale when its face is mirrored.

**Two-layer mirror accuracy.** The copy/paste operation preserves the
source's two-layer structure (shared + per-group placement). `effectivePlacement`
runs a group's position through the shared placement and multiplies the scales, so
mirroring the shared layer already flips both. It adds the two rotations, so a
group's own rotation is negated as well (`placementUnderMirror`); its own position
and scales are copied unchanged. The pasted artwork is then the exact mirror image
of the source, whatever the group's own angle and size. Applying artwork to another
face mirrored ([0033](0033-apply-artwork-to-face.md)) uses the same rule.

**Depth and direction** are copied as-is. An inward pocket on the source face
stays inward on the target face; the face geometry determines where "inward"
points, not the layout. The user adjusts direction manually if the face normals
disagree with their intent.

## Paste target

**Same project only.** The clipboard is a session variable in `main.ts`; it is
not written to the OS clipboard and not persisted in the project file. A clipboard
icon in the face list says whether anything is held.

Cross-project paste (opening another `.inlayr` file and importing its layout)
is deferred: it requires embedding a layout record in the file format or a
bespoke import step, neither of which is needed for the knife-scale use case
where both faces are in one project.

## UI affordances

**Face-row buttons.** Each face card in the Faces section grows two new
buttons beside the existing Activate/Delete pair:

| Button | Condition |
|---|---|
| **Copy layout** | enabled when a face has at least one group |
| **Paste layout** | enabled when the clipboard is non-empty |
| **Paste + Mirror X** | enabled when the clipboard is non-empty |
| **Paste + Mirror Y** | enabled when the clipboard is non-empty |

"Copy layout" is always visible, and disabled only when the active face has no
groups (there is nothing to copy). "Paste" buttons are greyed when the clipboard
is empty, with a `title` saying "Copy a layout first."

Placing the buttons on the face row (not in a toolbar above the group list)
lets the user copy from one face and paste onto another in a single scan of the
same list, without switching the active face.

**Keyboard shortcuts.** Operate on the **active face** only (consistent with
how `R`, the arrow nudge and the 1–9/0 group toggles work):

| Shortcut | Action |
|---|---|
| Ctrl/⌘ + Shift + C | Copy layout from the active face |
| Ctrl/⌘ + Shift + V | Paste layout onto the active face |
| Ctrl/⌘ + Shift + M | Paste + Mirror X onto the active face |

Face-row layout actions are behind a disclosure to keep multiple faces compact.
Mirror Y is available there; the existing mirror shortcut continues to use X.

These do not conflict with existing shortcuts: Ctrl+C/V/Z are native text-
field shortcuts and are only blocked when the target is an editable field
(`inField` guard); Ctrl+Shift shortcuts are unused today.

**Status messages:**
- Copy: `"Copied layout from Face 1 (3 groups)."`
- Paste: `"Pasted layout onto Face 2: 2 of 3 groups matched by name."` The
  denominator is the copied layout's group count — the groups held in the
  clipboard — not the target face's group count, so "2 of 3" means 2 of the 3
  copied groups matched.
  (unmatched groups are named: `"Skin not found on Face 2."`)
- Paste + Mirror X: same as Paste with `" Layout mirrored on X."` appended.
- Error (paste onto a face with no groups): `"Face 2 has no groups to paste onto."`

## Acceptance criteria

- **AC1** — Copying Face 1's layout (shared `{x: 1, rotation: 30}`, group "Skin"
  `depth: −0.8`) then pasting onto Face 2 leaves Face 2's shared `{x: 1,
  rotation: 30}` and "Skin" `depth: −0.8`; `color` on Face 2's groups is
  unchanged.
- **AC2** — Paste + Mirror X leaves Face 2's shared `{x: −1, rotation: −30,
  scaleX: −source.scaleX}` and "Skin" `depth: −0.8` (depth is not mirrored).
- **AC3** — A group on Face 2 with a name not in the clipboard keeps its
  pre-paste placement and depth.
- **AC4** — Copy and paste produce one undo step each; the step count before and
  after a copy is the same (copy is non-destructive).
- **AC5** — After paste, the Paste buttons on the face row remain enabled (the
  clipboard is not consumed).
- **AC6** — Keyboard shortcut Ctrl+Shift+C on the active face copies its layout;
  Ctrl+Shift+V pastes it; Ctrl+Shift+M pastes + mirrors. All three update the
  status line.
- **AC7** — Paste onto a face with no groups shows an error status and makes no
  change to the face.
- **AC8** — The clipboard survives an undo and redo: it holds the layout that was
  copied, not whatever the face looks like after the subsequent undo.
- **AC9** — The Copy layout button on a face with no groups is disabled.
- **AC10** — A group with its own angle, position and uneven, signed scales, pasted
  with Mirror X or Mirror Y, lands as the mirror image of the source on a face layout
  that is plain, turned and mirrored, or stretched one way. Applying artwork to
  another face mirrored gives the same result.

## Test mapping

AC1–AC3 and AC10 are unit tests in `test/copy-paste.test.ts`, exercising `copyFaceLayout`,
`pasteFaceLayout` and `mirrorPlacement` directly. Faces with several SVGs are
covered in `test/workspace.test.ts` and `test/e2e/copy-paste.test.ts`; the
former also holds AC10's case for applying artwork to another face.
AC4, AC5, AC6, AC7 and AC8 are e2e tests in `test/e2e/copy-paste.test.ts`,
driven through the page buttons and keyboard shortcuts via `window.inlayr`.

## Non-goals

- Cross-project paste (opens another `.inlayr` file or the OS clipboard).
- Paste onto the **same** face (a "duplicate" or "snapshot" operation for
  undoable A/B experiments).
- Mirroring SVG artwork itself (flipping the actual polygon vertices); the
  mirror is on the placement transform, so the artwork's handedness changes at
  the placed result, not in the source file.
- Automatically detecting which axis a face pair is symmetric about; the user
  chooses Mirror X or Mirror Y.
- Animated transition between source and target placement on paste.
- Persisting the clipboard in the project file; it is session-only.

## Seams touched

`src/core/groups.ts` (`mirrorPlacement`, `FaceLayout`, `FaceLayoutGroup`,
`copyFaceLayout`, `pasteFaceLayout`), `src/core/workspace.ts` (`captureLayout`,
`pasteLayout`), `src/app/main.ts` (`layoutClipboard`
state, face-row buttons, keyboard shortcuts, `window.inlayr.layoutClipboard`
test hook), `src/app/style.css` (layout clipboard button styles, disabled state).
