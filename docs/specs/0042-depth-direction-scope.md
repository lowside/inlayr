# 0042 — Scope, signed depth/layers, exclusion and shared naming

**Status:** **owner-approved 2026-12-25**; implemented (`src/app/main.ts`, `src/app/group-rows.ts`, `src/app/depth-entry.ts`,
`src/core/groups.ts`, `src/core/project.ts`, `src/core/workspace.ts`, `src/core/depth-form.ts`,
project version 12) · **Horizon:** Beta polish · **Depends on / amends:**
[0012](0012-sidebar-layout.md), [0016](0016-wall-thickness-warnings.md),
[0025](0025-underprint-layers.md), [0027](0027-extrusion-layer-form.md),
[0036](0036-physical-placement.md), ADR-0023.

## Story

As the maker, I want scope and group state to remain stable while I work; one signed
insert depth in both editors; visible hidden/excluded state; exact layer-based direction
entry; and the same accessible naming dialog on both group-creation paths.

## 1. Scope and card folds: preserve user state

The **All groups / Selected groups** radio pair (named "Active group" before spec
[0051](0051-selected-groups.md)) precedes all Placement fields. Every field
continues to show its scope tag. All-scope editing is intentional bulk editing, not an
error; Undo remains recovery.

**No scope transition folds, unfolds or scrolls any card.** Manual folds are preserved
in both directions, including for the active card. Selecting another active group, changing
faces, physical width/height edits, fit/centre, undo/redo and multi-open also preserve
fold state and the sidebar scroll position. If the active face changes, only that face's
card list is rendered and its own manual fold state is restored.

Fold buttons appear for both scope modes whenever there is more than one group
(`summaryOnly: face.groups.length > 1`). Active-group scope does **not** force every card
open. `src/app/main.ts` preserves `sidebarContent.scrollTop` around scope radio `onchange`.

Spec 0012 AC3 is amended: "In Active group scope no card is forcibly unfolded; fold
state from All-groups scope is retained."

## 2. Signed insert distance and signed insert layers

ADR-0023's signed millimetre value remains the geometry truth. The Direction dropdown is
removed. **Both Placement and group-card editors** present:

- **Distance form:** finite signed millimetres in `[−100, 100]`; negative inward, positive
  outward.
- **Insert-layer form:** signed **integer** layer count, height `> 0`, with
  `−floor(100/height) ≤ count ≤ floor(100/height)` and nonzero. The product is signed
  `count × height`; both fields and the resulting millimetres are visible. The count input
  carries `min="-N"` and `max="N"` where N = `maxCountFor(height)`.
- Negative counts are accepted **only for insert depth**, where they mean inward. Count 0,
  fractions, nonnumbers, invalid height and values over cap leave state and undo unchanged.
- Enter or leaving the field commits the whole value once. Escape cancels. Prefixes
  such as `0` in `-0.75` and `-50` in `-501` never edit groups or spend undo.
- Typing a count is an explicit snap to `count × height`. An existing off-grid distance
  displays its honest fractional signed count (`signedCountText`) and retains the explicit
  Snap action; switching forms or units never silently snaps. Millimetres remain visible
  in summaries, status and warnings.
- Height changes re-express the same signed millimetres; they do not change geometry.
  Imperial display converts height/millimetres but never the unitless signed count.
- Bulk All-groups edits apply the signed value to each **included, visible** target and
  update derived direction atomically. Excluded (depth = 0) and hidden (visible = false)
  groups are skipped and named in the result. Active-group edits never rewrite other groups.
- In All groups, the Placement panel shows the depth its included, visible groups share, or
  "Mixed" when they differ. Its value, mm/layers and layer-height controls all read and edit
  through the first of those groups, or the active group when there are none, so the panel
  never shows one group's layer height while writing another's.

`src/core/depth-form.ts` exports `signedCountText(mm, height)` for display.
`createDepthEntry` in `src/app/depth-entry.ts` accepts `options.allowNegativeCount`; the
underprint entry does **not** set it, keeping base counts positive-only.

Spec 0027's "count is a whole number ≥ 1; the sign is the Direction select's" is superseded:
the sign is now the count's own sign, and the Direction dropdown is removed.

## 3. Hidden, excluded, typed zero and exact restoration

**Hidden** (`visible=false`) means not previewed/exported and retains its depth.
**Excluded** means intentionally not exported because depth is zero; visibility is a
separate checkbox. The card exposes **Include in export** alongside the existing Visible
control.

| State | depth | visible | Badge |
|---|---|---|---|
| Included, visible | ≠ 0 | true | (none) |
| Hidden only | ≠ 0 | false | "Hidden" |
| Excluded, known depth | 0 | true | "Excluded · saved <depth>" |
| Excluded, no saved depth | 0 | true | "Excluded · no saved depth" |
| Hidden and excluded | 0 | false | "Hidden · excluded" plus saved depth or "no saved depth" |

- **Include off** or committing zero distance in either editor stores depth 0 and
  retains each group's signed `restoredDepth`, `restoredForm` and `restoredLayerHeight`.
  A new nonzero edit replaces any previous restoration.
- **Include on** restores that exact value, sign and layer/distance formulation. When
  `restoredDepth` is absent (a legacy zero or missing field), an inline "Enter the depth
  to include" field is shown; the app never substitutes a default.
- Undo/redo restores exclusion, visibility, exact prior depth and form as their original edits.
- Bulk operations skip excluded/hidden groups and preserve their restoration values.
- Intentional exclusion text is muted, not amber. Controls remain at full contrast.
- Folded cards retain their colour swatch and saved depth and form, even when hidden.

**Decided: persist the previous nonzero signed depth and input formulation.** Project
version 12 stores the authored `depthForm` and exact ruler, including the effective
default for layer edits. A separate saved ruler survives edits while excluded.
Migration is additive: v11 explicit rulers survive; missing or malformed restoration
data means "no saved depth". Recovery drafts use the same project bytes.

**Unknown prior depth always requires explicit re-entry.** A zero-depth group with no
known prior value shows "Excluded · no saved depth". Turning Include on opens an inline,
focused signed-depth field in the current form and units. Enter or Include confirms
a valid nonzero value. Cancel or Escape discards it and refocuses Include. The app
never substitutes −0.5 mm or any other default.

## 4. Scope breakdown and status text

The depth scope tag reads `"N of M · K excluded, J hidden"` where:
- N = eligible included visible groups (depth ≠ 0 and visible = true)
- M = total groups
- K = excluded groups (depth = 0, regardless of visibility)
- J = hidden groups (visible = false and depth ≠ 0)

A group that is both excluded and hidden is never counted twice as an editing target
(it appears in K, not J). The same breakdown appears in bulk-depth status messages.

X/Y/rotation/scale scope tags read `"all M"`, and are empty when the face has one group.

## 5. One shared naming dialog

"Move objects to… → New group…" and Merge "From selection" use the same in-app
`<dialog>` component, heading **New group**, labelled name input, **Cancel** and
**Create group**.

- Create performs exactly one undoable move/merge; focus moves to the destination group's
  card name field via `requestAnimationFrame` after the list rebuilds.
- Cancel/Escape changes no groups, selection, destination or undo history; focus returns
  to the invoking select (move-to) or Merge button.
- Neither path invokes `window.prompt` or any native JavaScript dialog.

## Acceptance criteria

### Scope/folds
- **AC1** — Scope precedes all Placement fields. Switching scope in either direction
  preserves every manual fold (including active and multiple open cards), scrollTop and
  focused control.
- **AC2** — Active-group changes, face changes, width/height, fit/centre and undo/redo
  preserve fold state and scroll; 0036 dimensions and scope behaviour are unchanged.

### Depth/layers/bulk
- **AC3** — In both editors, insert count `−5` at `0.2 mm` stores `−1 mm`; `+5` stores
  `+1 mm`; summary/status/warnings show signed count and millimetres. Base count `−1`,
  insert count `0`, fractional/nonfinite values, invalid heights and over-cap values are
  refused without undo.
- **AC4** — Off-grid `0.5 mm` displays `2.5 × 0.2 mm` as a signed fraction until explicit
  Snap; ten form/unit/height switches leave signed millimetres and mesh bytes unchanged.
  Imperial converts dimensions only.
- **AC5** — With two included visible, one excluded and one hidden group, an All-groups
  bulk edit changes exactly the first two, reports `"2 of 4 groups"` (eligible / total)
  and preserves the skipped groups' depths/restoration values. Active-group edit changes
  only its group.
- **AC6** — Both paths generate the same geometry and current wall warning; underprint
  stays positive-only and follows insert direction without a second control.

### Exclusion/restoration
- **AC7** — Typed zero, Include off, Visible off and their combinations render distinct
  correct states. Undo/redo restores exact signed depth/form and independent visibility.
- **AC8** — The additive migration preserves the exact signed depth/count, mm/layers input
  mode and layer height through save/reopen, recovery, undo/redo and Include restoration.
  Round trips are deterministic and existing pre-migration projects still open. A legacy
  zero or missing restoration data shows "no saved depth"; Include focuses an empty "Enter
  the depth to include" field, Include applies the typed value as one undo step, and
  Cancel/Escape keeps it excluded with focus back on the Include checkbox. No default is
  ever filled in.
- **AC9** — Excluded/hidden groups are skipped by bulk edits and accurately excluded from
  scope counts, Generate and export.

### Naming
- **AC10** — Both paths render the same dialog. Create is one undoable move/merge and
  focus lands on the destination group's card name field, including when the source group
  (and its select) was removed; Cancel and Escape are atomic no-ops and focus returns to
  the invoking select/Merge button; no native `dialog` event fires.

## Test mapping

| AC | Tests |
|---|---|
| AC1 | `test/e2e/group-cards.test.ts` scope decoupling suite |
| AC2 | `test/e2e/group-cards.test.ts` fold suite |
| AC3–AC4 | `test/e2e/depth-form.test.ts`, `test/depth-form.test.ts` |
| AC5 | `test/e2e/generate.test.ts` bulk scope; `test/e2e/group-cards.test.ts` scope tags |
| AC6 | `test/e2e/depth-form.test.ts` generated model XML and wall warnings; `test/wall.test.ts` |
| AC7 | `test/e2e/depth-form.test.ts` Include tests |
| AC8 | `test/project.test.ts` migration suite; `test/e2e/depth-form.test.ts` Save/Open and legacy Include; `test/e2e/recovery.test.ts` |
| AC9 | `test/e2e/generate.test.ts` bulk skip and 3MF objects; `test/group-export.test.ts` |
| AC10 | `test/e2e/group-cards.test.ts` naming dialog suite |

## Amended specs

- **0012 AC3**: "In Active group scope no card is forcibly unfolded; fold state from
  All-groups scope is retained." (replaces "no card is folded")
- **0027 §design**: The count field carries the sign; Direction dropdown removed. Positive
  = outward, negative = inward. Underprint counts remain `≥ 1`.
- **0025**: Underprint layer counts are positive-only (`≥ 1`); base direction follows the
  insert's sign; no second direction control is introduced.

## Non-goals

No per-object depth, confirm-on-bulk dialogs, automatic depth guesses, slicer layer
profiles, deferred 0037–0039, new printability checks or geometry-rule changes.
