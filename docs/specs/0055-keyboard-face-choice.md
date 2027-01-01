# 0055 — Choose a face with the keyboard

**Status:** shipped: keyboard face picking is in `next` ([PR 172](https://github.com/lowside/inlayr/pull/172)).
**VoiceOver was not run** (AC10), so nobody has checked what a screen reader announces.
**Issue:** [#124](https://github.com/lowside/inlayr/issues/124) ·
**Uses:** [0007](0007-view-cube.md) (`setView`), [0011](0011-hover-and-selection.md) (hover tint) ·
**Works with, does not need:** [0052](0052-round-faces.md) (not built) and
[0053](0053-measure-from.md) (step 1 built)

**Charter:** principles 6 (a first-time maker can finish) and 1 (the mouse path does not change).
Not a sensitive change: no format, dependency or existing behaviour changes, and two pull requests.

## Story

As a maker who does not use a mouse, I want to choose a face of my own model and confirm it, so that
I can add artwork to it.

## What happens today

- A face is added only by a click or tap on the model.
- The **Faces** list holds only added faces. Its **Edit** buttons already work by keyboard.
- The view cube is drawn on the canvas. Neither it nor the camera can be reached by keyboard.
- The hover tint shows the flat face a click would add. It needs a pointer.

## Recommendation

**Put a native list of the model's flat faces in the Faces section.** Arrowing through it turns the
view to each face and tints it. Enter adds that face, or makes it active if it is already added.

```
Choose a face from a list          (a text link, shown on keyboard focus)
Faces
┌──────────────────────────────────────┐
│ Top 1 · 75 × 35 mm                   │
│ Top 2 · 20 × 8 mm · added as Face 1  │
│ Front 1 · 75 × 5 mm                  │
└──────────────────────────────────────┘
Up and Down arrows move through the faces. Enter uses one. Esc cancels.
[ Use face ]  [ Cancel ]
```

## Behaviour

**Opening.** **Choose a face from a list** is a button styled as a text link (`link-button`), above
the face rows and enabled when a model is loaded. It is drawn only while it has keyboard focus, so it
adds nothing to the screen of a maker who uses a mouse. The empty hint does not change.
Opening leaves the result view, focuses the list and selects the first entry, so Enter twice adds the
first face on top. Once spec 0053 is built, opening also cancels choosing a zero.

**The list** is a `<select size="8">`, so arrows, Home, End, Page Up, Page Down and type-ahead come
from the browser.

- **Entries.** A region depends on the triangle it starts from, so the list starts from the largest
  triangle not yet in a region, grows it, and repeats. Each entry keeps that triangle and that region.
  The tint draws the region and Enter passes the triangle, so the two cannot differ.
- Each face is filed under one side, by the largest part of its normal, in this order: Top, Front,
  Right, Back, Left, Bottom. These are the view cube's names. Typing "fr" jumps to Front.
- Within a side the largest area comes first, numbered from 1.
- An entry reads "side number · width × height", in the chosen units, measured along the face's own
  X and Y. In millimetres every length in a name is rounded to a whole number, with no decimals;
  inches keep 3 decimals, less trailing zeros. It adds "tilted" when the face is more than 1° off that side, "Body 2" when the model has
  more than one body, and "added as Face 1" when it is already added.
- **Look-alikes.** Faces on one side whose sizes read the same also show where the middle of each is,
  from the middle of the model: "· centre X −30, Y 12, Z 5 mm". Order alone does not tell them apart.
- **Thousands of faces:** the list holds the 100 largest on each side, 600 at most. When faces are
  left out, a line under the hint says "Showing 312 of 4,812 faces: the 100 largest on each side."
  Sizes are worked out only for listed entries, from their own triangles. `selectFace` is not called
  for them, since it rebuilds adjacency on every call.

**Showing and announcing.** `setView` looks straight at the selected entry's face with the whole
model framed, without animation. Its region gets the hover tint at full strength where visible and
weaker where hidden, so an inner floor does not look like the face in front of it. Pointer hover does
not move the tint while the list is open. A screen reader reads the entry and its position from the
native list; the label and hint name and describe the list. There is no second live region.

**Confirming.** Enter or **Use face**:

- A face not yet added goes through `pickFace` with the entry's triangle, as a click does: one undo
  step, today's "Added Face 2 …" message, and the view frames it.
- A face already added goes through `activateFace`, as the **Faces** rows do, never through
  `pickFace`, which clears the group selection or says nothing on the active face. On the active face
  the status says it is already active and the selection is kept.
- If nothing can be added, today's error is announced and the list stays open.

**Cancelling.** Escape on the list or its buttons, **Cancel**, or moving focus to another control
closes the list, removes the tint and puts the view back where it was. Faces, undo, group selection
and unsaved state do not change; the Escape is consumed (`preventDefault`) so the global handler does
not clear the selection. Switching to another window does not cancel.

**Other endings.** A press on the view closes the list, keeps the view shown and then acts as usual,
so the click lands where the maker aimed. Undo, redo, loading a model or project, and deleting a face
also close it.

**Focus** returns to the opening button after adding, activating and cancelling, and whenever the
list closes while holding focus. Otherwise it stays where the maker put it.

Help gets a Quick start sentence with the keys and "Each name says which way the face points." The
README says the same.

## Round walls

Round walls follow the flat faces, named by the same rule: "Round wall 1 · 125 × 40 mm", then the body and
"added as …" where they apply. The size is the way around by the height. They are looked for in a worker
while the list is open. A line under the hint says "Looking for round walls…", then "1 round wall, at the end
of the list." or "No round walls found.", or that it could not look.

Selecting one tints the whole wall and turns the view to it. Enter adds it as a click does, so **Follow the
surface** is then offered (spec [0047](0047-wrap-onto-cylinder.md)). Walls are found from the flat faces in
the list, so a wall that none of them touches is not listed. The strips of a wall keep their own entries.

## With 0052 built

The list keeps flat regions, so it needs nothing from 0052. A strip of a round wall adds the whole
wall, a wide flat adds the flat, and a refusal keeps the list open. Only the strip is tinted before
confirming, as for hover, and a wall's strips each take an entry. A wide flat reads "added as …" only
when it is itself listed, not because its wall is; until then Enter adds it, as a click does.

## Simpler options rejected

- **Six buttons, "Add the largest face on top" and so on.** It cannot reach a second pad or a face
  inside the part.
- **Keyboard control of the view cube, then Enter picks the middle of the view.** It needs new camera
  keys, cannot reach hidden faces and has nothing to announce.
- **A cursor moved over the model with the arrows.** Many presses, and nothing to announce.
- **Every face in the list.** A scan has hundreds of thousands, most of them single triangles.

## Left out

- **Faces below the 100 largest on their side.** They are usually too small for artwork. The mouse
  still reaches them.
- **Search, filters, sorting and typing a face number.** The sides and type-ahead are enough.
- **Keyboard orbit, pan and zoom,** and keyboard access to the view cube. Separate need.
- **Hiding the flat strips of a listed round wall.** A click can still add one.
- Picking a group on the model (the group cards already do it) and new shortcuts.

## Acceptance criteria

`unit` is `test/face-candidates.test.ts`, `e2e` is `test/e2e/keyboard-face.test.ts`. The e2e tests
send no pointer events after the model is loaded, except in AC9.

| # | Pass when | Test |
|---|-----------|------|
| 1 | On a box, keys alone open the list and add the top face with the same triangles as a click, and **Add SVG** is then enabled | e2e |
| 2 | A box lists six entries in the side order; sizes are right in mm and inches; sides, numbering, "tilted", "Body 2", the centre on equal sizes and ties (lower triangle first) follow the rules above | unit |
| 3 | For every box entry, and for entries on a finely curved mesh with uneven triangles, the tinted triangles are exactly the ones then added; on the box the camera looks along the face's normal | e2e |
| 4 | The list has the accessible name "Faces", the hint describes it, and adding a face fills the status live region | e2e |
| 5 | Choosing an added face adds none and no undo step; on the active face the status says it is already active and the group selection stays | e2e |
| 6 | Escape on the list and on each button, and **Cancel**, leave faces, undo, group selection, unsaved state and camera as before | e2e |
| 7 | Focus is on the opening button after adding, activating, Escape, **Cancel** and undo; Tab away cancels and focus stays on the new control | e2e |
| 8 | A mesh of 100,000 triangles and at least 5,000 faces lists at most 600, states the count, and opens in under 1 s; each arrow step takes under 100 ms | unit for the list; by hand for time |
| 9 | With the list open, a click on the model adds or activates the face under the pointer and closes the list; existing e2e tests pass unchanged | e2e |
| 10 | With VoiceOver, each arrow press reads the entry and its position; a selected inner floor of a cup shows, and can be told from the face in front of it | by hand, in PR 2 |

AC8's timings, measured in headless Chromium with 100,440 triangles and 5,580 faces: the list opened in
57 ms and the arrow handler took under 1 ms, not counting the frame paint. Before the build, sorting by area
and growing every region, the main cost, took 232 ms in Node for 101,000 triangles and 1.5 s for 500,000,
with the `PlanarRegions` of that time.

## Build steps

1. **The list.** `src/app/face-candidates.ts`, a pure function over `flatFace` (`src/core/flat-faces.ts`) returning each
   entry's triangle, region, side, number, size, centre and tilt, plus the total. AC2 and AC8's list.
2. **The control.** The button, list and hint in `src/app/template.ts` and `main.ts`; in
   `viewport.ts`, the two-strength tint and saving and restoring the camera; Help and README. The
   other criteria.
