# 0011 — Hover preview and selection highlight

**Status:** implemented (`src/core/groups.ts` `groupsAt`, `src/app/group-picker.ts`, ADR-0020; the three-rank language in ADR-0037) · **Horizon:** P2 · **Owner need:** with several groups
overlapping, it is unclear what a press on the artwork will move, and the only
way to choose a group is its row in the list.

**Amended by [0051](0051-selected-groups.md):** the Placement choice "Active group" is now named
**Selected groups**. Where this spec says "Active group scope", read that name. With several groups
selected, the handles, the Placement fields and a drag act on all of them as one piece.

**Acceptance surface:** AC2, AC6 and AC8 are the criteria this feature is
verified against (see the review follow-ups plan); the others are covered by the
existing suite.

## Current state

- The **active group** is `face.selectedGroupIds[0]`, or the face's first group
  (`activeGroup()` in `main.ts`). Only a row click changes it.
- A press on the artwork is detected by `pointIsOnArtwork`, a 3D raycast
  against every preview mesh. It answers *whether* the pointer is on artwork,
  never *which group*.
- What a drag moves then depends on scope, not on what is under the pointer. In
  **All groups** (the default) every group moves through the shared placement.
  In **Active group** the active group moves, even when the press landed on a
  different group. The second case is the one the roadmap describes.
- A click (press and release within 4 px) on artwork falls through to face
  picking and re-activates the face it is already on.
- A row click sets the selection and calls `queuePreview()`, which re-runs
  `previewArtwork` for every group, a manifold clip each when draft preview is
  off, just to move the ghost and the handles.

## Story

As the maker, I want to see which group is under the pointer before I press,
and to click a group on the model to make it the one I am editing, so a drag
never moves something I did not mean to move.

## Design

The active face's green tint sits on the surface. It shows only while the face has no
drawn artwork, and the part hides it from behind, so the bottom never looks picked
when the top is. Group outlines and handles stay visible through the part.

**One rule: hover shows what a press would act on.**

- **Hit test in the face plane, in 2D.** `planePoint` already maps the pointer
  to face-plane millimetres. A new pure function in `src/core/groups.ts`,

  ```ts
  groupsAt(groups: Group[], shared: Placement, u: number, v: number): string[]
  ```

  returns the ids of the visible, exporting groups whose placed region contains
  `(u, v)`, **topmost first**. A point is in a group if it is inside any of the
  group's objects under the group's fill rule, so a press in the counter of an
  `O` is not on the `O`. Topmost means last in `face.groups`, the SVG paint
  order. A bounding-box test runs first, so only groups whose box holds the point
  pay for point-in-polygon.
- **The same function decides hover, click and picker.** `groupsAt` decides which
  group is under the pointer for hover feedback, click selection and the picker's
  row order, so they cannot disagree. **Drags keep ADR-0022's projected-bbox grab
  area** — gaps between a group's objects stay grabbable, as in drawing tools —
  a deliberate divergence recorded in ADR-0020. It is invisible in practice in
  Active-group scope, where a move-press on artwork makes the pressed group active
  before the drag is built (AC6). Both tests stop depending on the preview meshes,
  so draft and exact preview behave the same; a 3D raycast would hit the ghost of
  an off-face remainder or the side wall of a raised block and could pick a
  different group from what the outline shows.
- **Handles win.** If `hitHandle` finds a control, hover is the group (or, in All
  groups scope, the whole artwork) that the control edits, exactly as
  `onPointerDown` already orders it.
- **What is drawn:**
  - *Active group scope:* the hovered group's footprint outline (its placed
    contours as a line loop on the face plane, `depthTest: false`, so an inward
    group below the surface still shows) and **no mesh tint**. The candidate is a
    preview of a press, so it is drawn as a line pattern and deliberately not lit:
    a tint would put it in the same visual family as the selected ranks, which do
    glow. The group's name appears in a small label near the pointer (the element
    spec 0008 adds for its live readout).
  - *All groups scope:* a drag moves everything, so the candidate tint does go on
    every group (`HOVER_GLOW`, the weakest of the three), because in that scope the
    press really would move the whole artwork. The outline and the name label stay
    on the group under the pointer, which is the one a click would select. Only the
    active and also-selected ranks tint in Active-group scope: `ACTIVE_GLOW` and
    `SELECTED_GLOW` on those groups alone.
  - *Three ranks, three patterns (AC11–AC14).* The active group keeps a **solid**
    accent outline and its own colour lit on its mesh; the extra ids of a
    multi-selection get a **dashed** accent outline; the hover/pick candidate gets
    a **fine white dotted** outline with no tint. Weight and pattern carry the
    rank, so nothing depends on telling two hues apart, and every layer draws a
    dark halo so the pattern still reads over a saturated group colour. The same
    three ranks appear on the group cards (filled disc / hollow ring / neither,
    solid / dashed / plain border) and in the picker, which badges the row that is
    already active.
  - Hovering a **group row** in the list shows the same dotted outline for that
    group (and the hover tint only in All-groups scope, as above), which answers
    "which shape is Skin?" without dragging it.
  - Nothing moves, and no geometry is rebuilt.
- **Click selects.** Press and release within 4 px on artwork sets
  `selectedGroupIds = [topmost id]` and does not pick a face. Shift/⌘/Ctrl-click
  toggles the id in the selection, as a row click does.
- **A click edits nothing.** A press on artwork moves or rotates nothing and adds no
  undo step until the pointer is more than 4 px from where it went down. The artwork
  then catches up with the pointer. Once it has started, the drag stays a drag even
  if the pointer comes back. This applies in both scopes. A press on a handle edits
  at once, because it can only mean an edit.
- **Click-and-hold opens a picker** when more than one group is under the pointer,
  the way Fusion's Select Other works. It is the discoverable answer to "the group
  I want is underneath this one", which an Alt-click cycle is not: the cycle gives
  no list, no names and no way to see what you are cycling through.

  *The gesture, and how it shares one press with drag and click.* Press on
  artwork without moving for **350 ms** and a small list appears at the pointer.
  Releasing before 350 ms is a click (select topmost). Moving more than 4 px
  before 350 ms is a drag. So one press has three outcomes, split by time and
  distance, and none of them can be entered by accident:

  | Outcome | Condition |
  |---|---|
  | drag | pointer moved > 4 px before the timer fires |
  | picker | 350 ms elapsed, still within 4 px, **and** `groupsAt(...).length > 1` |
  | click | released within 350 ms and within 4 px |

  With one group under the pointer the timer does nothing, so the common case is
  unchanged and no extra UI appears.

  *Discovery.* The first placement press on overlapping groups per browser session
  shows a passive hint by the pointer. Touch copy says “Press and hold to choose a
  group.” A short click leaves the hint readable for six seconds. Its dismiss
  button, Escape, starting a drag or opening the picker closes it. Handles, single
  hits and export overlap reports never trigger it or consume the first hint.

  *The picker itself.* Not a modal: a non-blocking menu anchored at the pointer
  that leaves the model visible. It does take DOM focus, deliberately: the
  arrow-key row is named by `aria-activedescendant`, and that claim is only real
  when the element carrying it is focused (AC16). Closing hands focus back to
  whatever had it, so the keyboard is never dropped on the body.
  It is `role="menu"` of `role="menuitem"` rows rather than a listbox, because the
  rows are commands — "make this group active" — and a listbox whose element never
  focuses carries an inert activedescendant claim.
  - One row per group under the pointer, **topmost first**, each with its colour
    swatch and its name. This is exactly `groupsAt`'s order, so the list and the
    outline cannot disagree. **One row is primary.** The group `activeGroup()`
    returns — the one the handles, the Placement fields and the Active-group scope
    already edit — carries `data-current="true"` and the badge "active". Any other
    id in the selection carries `data-selected="true"` and the quieter badge
    "selected", so a multi-selection never presents several rows as the group the
    fields would change (ADR-0037 records the decision; item 65 was the question).
  - Hovering or arrowing to a row draws that group's dotted candidate outline (no
    geometry rebuild, and no tint in Active-group scope, as above), so the choice
    is visible on the model before it is made.
  - Enter or click picks the row: `selectedGroupIds = [id]`, then the picker
    closes. Escape, a click elsewhere, or moving the pointer more than ~24 px from
    the anchor closes it with no change.
  - While the picker is open the press no longer drags: the artwork must not move
    under the pointer as a side effect of opening a menu. Release keeps the picker
    open so a slow, careful choice is possible; the next press closes it.
  - Up/Down/Enter/Escape are handled only while the picker is open, so the global
    shortcuts (`0`-`9`, arrows nudge, `R`) are untouched the rest of the time.

- **A handle press never opens the picker.** `hitHandle` runs first and wins, as
  `onPointerDown` already orders it, so grabbing the ring and pausing does not
  summon a menu.
- **Press-drag in Active group scope selects, then drags** the group under the
  pointer in one gesture. With several groups selected, a press on any of them, even
  under an unselected group, keeps the selection and drags all of it (spec 0051). In
  All groups scope a press-drag moves everything, as today, and leaves the selection
  alone.
- **⇧ waits for the outcome.** ⇧ means "add to the selection" on a click and "keep to
  one axis" on a drag, so a ⇧-press selects nothing yet. Released as a click, it
  toggles the group. Past 4 px, it is a drag along one axis, and picks what to move as
  the drag above does.
- **Selection is not an undo step**, as row clicks are not today. It is still
  part of the snapshot, so undoing restores the selection that went with the
  edit.

## Cost

Hover runs on every pointer move, so it gets a budget:

- **No manifold call, ever.** Hover and click-select must not call
  `previewArtwork`, `draftArtwork`, `clipArtwork` or `queuePreview`. Changing
  the active group updates the handles, the ghost visibility and the highlight
  through a viewport method that edits materials and visibility in place.
  `setPreview`'s rebuild is not used for this. The row-click path is moved onto
  the same method, removing the clip-per-click described above.
- **At most one hit test per animation frame.** Pointer moves are coalesced. A
  move that stays inside the same group changes nothing and draws nothing.
- **Flattened contours are cached** per group and invalidated by a placement
  change. They are already computed by `flattenGroups` during preview, so hover
  keeps the last result instead of re-placing every contour.
- **Outline geometry is built once per hovered group and placement.** It is
  hidden during a drag, because the dragged group is already obvious.
- Budget: on the 15-group synthetic file, hover handling stays under 1 ms per
  frame in Chrome's performance panel. Checked by hand once, not asserted in CI.

## Test hooks

Extend `window.inlayr` (ADR-0015) with:

```ts
hoveredGroupId(): string | null;
activeGroupId(): string | null;
/** A face-plane point whose topmost group is `id`, or null if it is fully covered. */
groupPoint(groupId: string): [number, number] | null;
/** How many times previewArtwork has run since load; hover/select must not move it. */
previewBuilds(): number;
/** Ids the click-and-hold picker is offering, topmost first; empty when closed. */
pickerRows(): string[];
```

`groupPoint` samples the group's bounding box on a grid and returns the first
point where `groupsAt(...)[0] === groupId`, using the same pure function, so a
test aims at a group, not at a pixel.

## Acceptance criteria

All browser ACs use `boxStl()` from `test/e2e/fixtures.ts` and a new
`overlappingGroupsSvg` beside `twoGroupsSvg`: three overlapping rectangles A, B, C
(C last, so on top) on the top face. Scope is Active group unless stated.

- **AC1** — `groupsAt` (unit): for a point inside A only, `[A]`; inside A∩C,
  `[C, A]`; inside the hole of a ring group, not that group; a hidden or
  zero-depth group is never returned.
- **AC2** — Moving the mouse to `groupPoint(B)` makes `hoveredGroupId()` return
  B within one frame, and `activeGroupId()` is unchanged.
- **AC3** — Hovering changes no state: after moving across A, B and C, the face
  list, every placement and `previewBuilds()` are identical to before, and undo
  has no new step.
- **AC4** — Clicking `groupPoint(A)` makes A active: `activeGroupId() === A`,
  `handles()` is centred on A, A's row has the `selected` class,
  `activeFaceId()` is unchanged, and `previewBuilds()` did not increase.
- **AC5** — Click-and-hold on a point inside A∩C opens the picker with exactly two
  rows, topmost first (`C`, then `A`); Enter selects the highlighted row and
  `activeGroupId()` becomes it; Escape closes it and leaves the selection and every
  placement unchanged. Releasing before 350 ms, or pressing with only one group
  under the pointer, never opens it. Pressing a handle for 350 ms never opens it
  either.
- **AC6** — In Active group scope, pressing on B (not active) and dragging 10 mm
  moves B by 10 mm (`previewBounds()`), leaves A and C where they were, and
  leaves B active. With A and B selected, the same gesture moves both and keeps the
  selection (spec 0051 AC1). In All groups scope it moves all three and leaves the
  selection unchanged.
- **AC7** — Pressing on a handle of the active group starts that handle's
  operation even when the pointer is also over another group's region (handles
  win).
- **AC8** — Hovering a group row sets `hoveredGroupId()` to that group; leaving
  the list clears it.
- **AC10** — While the picker is open the artwork does not move: press on a group,
  hold 400 ms, then drag 10 mm and release. Every placement is unchanged and no
  undo step was added, so opening a menu can never shove the model.
- **AC9** — A press on bare model surface outside every group still orbits the
  camera, and a click there still picks the face under it. Existing e2e specs
  pass unchanged.
- **AC11** — The three states are on screen at once and separate by pattern, not
  colour. With A active and no pointer on the model, A's solid outline is drawn
  and its card is `data-rank=active` ("Active group"). Hovering B adds the dotted
  candidate outline **without** removing A's, leaves A active, and leaves B's card
  `idle`. Hovering A itself draws no candidate outline. All three layers are
  distinguishable in a greyscale screenshot.
- **AC12** — ⇧-click on B (or ⇧+Enter on its focused card) adds the dashed
  "also selected" rank: `selectionOutlineIds()` is `[B]`, A keeps its solid
  outline, the cards read `active`/`selected`/`idle`, and B's card says "Also
  selected" in words. Selecting a single group again clears the rank everywhere.
- **AC13** — The selection is operable and announced without a pointer: a card is
  focusable, Enter selects it, ⇧+Enter toggles it in the selection, focus survives
  the list rebuild a selection triggers, and the active card carries
  `aria-current="true"`.
- **AC14** — The picker names the choice it would change, and only one row is
  primary: with a two-group selection open, the `activeGroup()` row carries
  `data-current=true` and the badge "active", the other selected row carries
  `data-selected=true` and the badge "selected", an unselected row under the
  pointer carries neither, and `aria-activedescendant` plus the `highlight` class
  stay on the arrow-key row.
- **AC15** — The card carries the rank the state actually has, and a rebuild keeps
  the keyboard where it was. With `selectedGroupIds` empty, every card is idle,
  selection actions show “Select a group to edit”, and no active-group outline is
  drawn. In Active-group scope Placement shows the hint, which Groups then does not
  repeat, and keeps Draft preview and a disabled Reset placement; in All-groups scope its
  shared controls and handles remain available without selecting a group. Removing an
  artwork or deleting a group leaves a cleared selection cleared. Escape outside dialogs, drawers and fields,
  or a click or tap on empty canvas, clears group selection without changing the
  active face, undo history, unsaved state or generated result. Only the user empties
  the selection: regrouping, or deleting the last selected group, selects the first
  group, and a still press on a handle or artwork never clears. In a two-group selection
  exactly one card is `active` and the other is `selected`. Focus inside an
  underprint row survives `renderGroupRows` on the **same** row's control: the unit
  test focuses layer 2's colour field and asserts focus returns to the second
  `.layer`, not to the first one sharing its class.
- **AC16** — The picker's ARIA matches what it does. It is `role="menu"` holding
  `role="menuitem"` rows, it takes DOM focus on open, `aria-activedescendant`
  resolves to a row inside it, and closing returns focus to the element that had it
  (when that element is still connected). A listbox that never took focus would make
  the activedescendant an inert claim.
- **AC17** — Pressing on artwork, slipping 3 px and releasing is a click: no placement
  changes and undo has no new step. It holds in All groups scope, with one group
  selected, with several, and for ⌘/Ctrl, which would rotate.
- **AC18** — In Active group scope with A active, ⇧-click on B on the model selects both
  and keeps A active; a second ⇧-click removes B. ⇧-drag on B while it is not selected
  instead makes B the only selected group and moves it along one axis in one undo step,
  and it stays selected if the pointer returns to where it went down.

## Test mapping

AC1 is a unit test in `test/svg-groups.test.ts` next to the existing grouping
tests (or a new `test/hit.test.ts`). AC2–AC14 are a new
`test/e2e/selection.test.ts`, driven through `harness.pointOnFace` and the hooks
above. AC3 and AC4's `previewBuilds()` checks are the cost guarantee in testable
form; AC11–AC14 live in that file's "active, also-selected and hover read as
three ranks" block, using the `activeOutlineDrawn`, `selectionOutlineIds` and
`data-rank` hooks. AC15 and AC16 are unit tests in `test/underprint.test.ts`,
whose jsdom harness already renders real group cards and now also mounts the real
picker: they cover the empty-selection rank, one-active-one-dashed, focus
returning to the second underprint layer's own control, and the picker's
menu/focus/activedescendant contract. AC17 and AC18 are the "a click on the model is
not a drag" block in `test/e2e/selection.test.ts`.

## Non-goals

- Marquee (box) selection, or selecting across faces. Only the active face's
  artwork is drawn.
- Hover on touch devices, which have no hover. Tap-to-select works through AC4.
- Changing what a drag does in All groups scope.
- A modal dialog. The picker is a non-blocking list at the pointer; a modal would
  steal focus from the canvas and hide the model the choice is about.
- Right-click or a modifier as the only way to reach the picker. Discoverability is
  the reason for the hold: it needs no documentation to find.
- A 3D-accurate hit on tall outward extrusions seen at a grazing angle. The 2D
  hit is in the face plane, which for inlay depths (≤ a few mm) is what the user
  is aiming at.

## Seams touched

`src/core/groups.ts` (`groupsAt`, pure), `src/app/viewport.ts` (hover state,
outline and tint, coalesced pointer move, click-to-select callback, replace
`pointIsOnArtwork`), `src/app/main.ts` (selection without `queuePreview`, test
hooks), `src/app/group-rows.ts` (row hover, row click uses the no-rebuild path).

## Risks

- **Point-in-polygon on a 400-object SVG.** Bounding boxes keep the common case
  to a few groups, but one large group with thousands of vertices is one full
  test per frame. If it ever exceeds budget, cache a per-group grid of
  inside/outside cells rather than adding a BVH dependency.
- **Topmost by list order, not by depth.** An outward group drawn earlier in the
  list but standing above an inward group will lose the hit to the inward one,
  though it looks nearer. List order matches how the artwork was drawn and is the
  order the picker lists, so the choice is at least explicit and correctable in one
  click, which resolves the concern the earlier Alt-click cycle raised. Confirmed
  acceptable by the owner on 2026-12-12 by choosing this picker design.
- **A 350 ms hold is a real wait.** The list cannot appear earlier without breaking
  the drag and click above. Feedback while the timer runs (a subtle press state on
  the outline) tells the user something is about to happen rather than looking
  frozen.
- **Three overlay ranks must stay visually distinct** from each other and from the
  ghost, or hover reads as selection. Resolved by pattern-first differentiation
  (ADR-0037): solid active, dashed also-selected, fine dotted hover, each with a
  dark halo, plus the same ranks on the group cards and in the picker.
