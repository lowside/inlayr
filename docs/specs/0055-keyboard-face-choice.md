# 0055 — Choose a face with the keyboard

**Status:** proposed. Nothing is built. · **Issue:** [#124](https://github.com/lowside/inlayr/issues/124) ·
**Uses:** [0007](0007-view-cube.md) (`setView`), [0011](0011-hover-and-selection.md) (hover tint) ·
**Works with, does not need:** [0052](0052-round-faces.md) (on `next`, not built)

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
view to each face and tints it with the hover tint. Enter does what a click on that face does.

```
[ Choose a face from a list ]
Face to add
┌──────────────────────────────┐
│ Top 1 · 75 × 35 mm           │
│ Top 2 · 20 × 8 mm · Face 1   │
│ Front 1 · 75 × 5 mm          │
└──────────────────────────────┘
↑ ↓ to look, Enter to use, Esc to cancel.
[ Use face ]  [ Cancel ]
```

## Behaviour

**Opening.** The button sits above the face rows and is enabled when a model is loaded. The Faces
section is already open while a model has no face. The button opens the list below it, leaves the
result view, focuses the list and selects the first entry. So Enter twice adds the largest face on
top. The empty hint becomes "Click a flat face on the model, or choose one from the list."

**The list** is a `<select size="8">`, so arrows, Home, End, Page Up, Page Down and type-ahead come
from the browser.

- An entry is one flat face, the same region the hover tint and a click use.
- Each face is filed under one side, by the largest part of its normal, in this order: Top, Front,
  Right, Back, Left, Bottom. These are the view cube's names. Typing "fr" jumps to Front.
- Within a side the largest area comes first, numbered from 1.
- An entry reads "side number · width × height", in the chosen units, measured along the face's own
  X and Y. It adds "tilted" when the face is more than 1° off that side, "Body 2" when the model has
  more than one body, and the face's name when it is already added.
- **Thousands of faces:** the list holds the 100 largest on each side, 600 at most. When faces are
  left out the hint says "Showing 312 of 4,812 faces: the 100 largest on each side."

**Showing and announcing.** The selected entry's face gets the hover tint, and `setView` looks
straight at it with the whole model framed, without animation. While the list is open the tint draws
through the part, so a face inside a cup shows. Pointer hover does not move it. A screen reader reads
the entry and its position from the native list; the label and hint name and describe the list.
There is no second live region.

**Confirming.** Enter or **Use face** calls `pickFace`, the function a click calls.

- A new face is added as one undo step, with today's "Added Face 2 …" message, which is announced.
  The view frames it, as today.
- A face already added becomes active. If it is already active, the status says so and the group
  selection is kept.
- If nothing can be added, today's error is announced and the list stays open.

**Cancelling.** Escape, **Cancel**, or moving focus to another control closes the list, removes the
tint and puts the view back where it was. Nothing else changes: faces, undo, group selection and
unsaved state. Switching to another window does not cancel.

**Other endings.** A press on the view closes the list, keeps the view shown and then acts as usual,
so the click lands where the maker aimed. Undo, redo, loading a model or project, and deleting a face
also close it.

**Focus.** If focus is in the list or its buttons when it closes, it goes to **Choose a face from a
list**. Otherwise it stays where the maker put it. It never drops to the page.

Help gets one Quick start sentence and the three keys, and the README says the same.

## Works with spec 0052

The list holds flat regions and hands one triangle to `pickFace`, so it needs nothing from 0052.
Once 0052 is built, choosing a strip of a round wall adds the whole wall, a wide flat adds the flat, and a
refusal keeps the list open. Before confirming, only the strip is tinted, which is what 0052 specifies
for hover. A wall's strips each take an entry.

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
- **Grouping a round wall's strips into one entry,** or tinting the whole wall. It would tie this to
  0052's search.
- Picking a group on the model (the group cards already do it) and new shortcuts.

## Acceptance criteria

`unit` is `test/face-candidates.test.ts`, `e2e` is `test/e2e/keyboard-face.test.ts`. The e2e tests
send no pointer events after the model is loaded, except in AC9.

| # | Pass when | Test |
|---|-----------|------|
| 1 | On a box, keys alone open the list and add the top face with the same triangles as a click, and **Add SVG** is then enabled | e2e |
| 2 | A box lists six entries in the side order; sizes are right in mm and inches; sides, numbering, "tilted", "Body 2" and ties (lower triangle first) follow the rules above | unit |
| 3 | For every box entry, the tinted triangles are the ones then added, and the camera looks along that face's normal | e2e |
| 4 | The list has the accessible name "Face to add", the hint describes it, and adding a face fills the status live region | e2e |
| 5 | Choosing an added face adds none and no undo step; on the active face the status says so and the group selection stays | e2e |
| 6 | Escape and **Cancel** leave faces, undo, group selection, unsaved state and camera as before | e2e |
| 7 | Focus is on the opening button after confirm, Escape, **Cancel** and undo; Tab away cancels and focus stays on the new control | e2e |
| 8 | A mesh of 100,000 triangles and at least 5,000 faces lists at most 600, states the count, and opens in under 1 s; each arrow step takes under 100 ms | unit for the list; by hand for time |
| 9 | With the list open, a click on the model adds or activates the face under the pointer and closes the list; existing e2e tests pass unchanged | e2e |
| 10 | With VoiceOver, each arrow press reads the entry and its position; the floor inside a cup shows when selected | by hand, in PR 2 |

The 1 s in AC8 is not yet measured in a browser. Growing every region, the main cost, took 115 ms
for 100,000 faces and 724 ms for 500,000 in Node with today's `PlanarRegions`.

## Build steps

1. **The list.** `src/app/face-candidates.ts`, a pure function over `PlanarRegions` returning each
   entry's triangle, side, number, size and tilt, plus the total. AC2 and AC8's list.
2. **The control.** The button, list and hint in `src/app/template.ts` and `main.ts`; in
   `viewport.ts`, show a candidate and save and restore the camera; Help and README. The other
   criteria.

## Open choices

1. **Focus after adding.** Recommended: back to the opening button, the same as cancel. The other
   choice is **Add SVG**, the next step, which saves a few Shift+Tab presses.
2. **100 per side.** A higher cap reaches smaller faces and makes a longer list to arrow through.
3. **Round walls under 0052.** Recommended: tint the strip, as hover does. Tinting the whole wall
   before confirming is clearer but runs its search on each arrow press.
4. **A visible button for everyone.** Recommended. A button shown only on keyboard focus is quieter
   but is missed by switch and screen-reader users.
