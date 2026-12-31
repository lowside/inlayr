# 0053 — Where X and Y are measured from

**Status:** draft for the panel. Nothing is built. ·
**Issue:** [#141](https://github.com/lowside/inlayr/issues/141) ·
**Needs first:** [#133](https://github.com/lowside/inlayr/issues/133), spec
[0051](0051-selected-groups.md) ·
**Changes:** [0036](0036-physical-placement.md) (what Fit, Centre, X and Y are measured from),
[0023](0023-unit-preference.md) (the label while dragging),
[0014](0014-copy-paste-mirror-layout.md) (last PR only)

**Charter:** sensitive. It changes numbers people already see, and PR 2 adds a value to the project file.

## Story

As a maker putting a logo on a knife scale, I want to say "20 mm from the pivot hole" and see that this is
what X means. When I do not care, I do not want to be asked.

## Recommendation

1. **The zero becomes the middle of the face's width and height.** Today it is the balance point of the
   face's area, which nobody can find by eye. Fit and Centre use the same middle.
2. **The zero is drawn only while it matters:** while artwork is dragged, while X or Y is in use, and while a
   zero is being chosen. The arrows that are always on the face today go away.
3. **A zero can be chosen, and never has to be.** While X or Y is in use, a **Choose zero** button appears
   in an empty place beside the fields. It offers the centres of holes and the corners of the face.
4. **A chosen zero changes the X and Y numbers and nothing else.** Artwork, Centre, Fit, Rotation and Reset
   stay as they are.

Hole centres are found reliably: 404 of 404 round holes on generated parts, and 716 of 725 on downloaded
ones. The other 9 look right too. See [What can be found](#what-can-be-found-on-real-parts).

## What happens today

Walked on `next` at 1280 × 720 and 390 × 844 with a 114 × 27 mm knife scale with three holes, an L-shaped
bracket, a tapered plate and a plate with a window at one end.

| What I did | What happened |
|---|---|
| Picked the scale | Three arrows without letters appear near the middle. Nothing says they are the zero of X and Y |
| Added artwork | It covers the arrows. Only a green tip shows |
| Clicked in X | Nothing changes in the view |
| Dragged | The label by the pointer shows how far I moved (`Δx 11.3 mm · Δy 4.5 mm`), not where the artwork is. The X field shows another number. At 390 px the label runs off the screen |
| Pressed Centre on the L shape | X and Y read 0, but the artwork is 7.7 mm left of and 7.7 mm below the middle |
| Pressed Centre on the plate with a window | 8.7 mm to the right of the middle |
| Pressed Fit to face on the L shape | The artwork hangs 4.7 mm over the left edge. Fit promises 90 % of the face's box |
| Tried to place artwork 20 mm from the pivot hole | No way to learn where the hole is. I could only drag and guess |

![Fit to face today, over the edge of an L shape](../screenshots/0053-today-fit-l-shape-1280x720.png)

So the issue is right about the effect. One detail differs: something does show the zero, but it has no
letters, is always there, and disappears under the artwork when it is needed.

## Options compared

| Option | Good | Bad |
|---|---|---|
| **A. Middle by default, marker while in use, optional zero (recommended)** | Default screen loses something and gains nothing; answers the pivot job | X and Y numbers change once on lopsided faces |
| **B. Only show the marker** (the simplest option) | No number changes | The marker would point at a spot that looks arbitrary, and Fit still hangs over the edge |
| C. Marker and middle, no choosing (this is PR 1) | Small; useful alone | "20 mm from the pivot" still needs a guess and a subtraction |
| D. Type the zero as two numbers | Exact | Needs the answer first: where the hole is |
| E. Click any spot as zero | Simple to build | A hand-placed zero is never exact, so the numbers mean nothing |

## 1. What is shown

**The marker** is a white dot with a red X arrow and a green Y arrow, lettered, with a dark edge so it reads
on any colour. It is drawn over the artwork, always at the same size on screen. The blue arrow that
points out of the face goes away: neither field uses it.

It shows while:

- artwork is being dragged;
- X, Y or the **Choose zero** button has the focus;
- a zero is being chosen.

At all other times there is nothing. The result view never shows it.

**The label while dragging** shows the position, the same numbers as the X and Y fields, and stays inside the view:
`X 20.0 mm · Y 0.0 mm`. The distance moved is no longer shown. Two different pairs of numbers for one drag
was one of the confusions in the walk.

*Rejected, simpler:* put letters on the arrows and leave them on. That keeps a permanent thing on the
screen and it still disappears under artwork.

## 2. The default zero, Centre and Fit

The **middle** is halfway along the width and halfway up the height of the face, measured along the X and Y
arrows.

| Face | Zero moves by (X, Y) | X of artwork that read 0 now reads |
|---|---|---|
| Rectangle, disc, ring, or anything symmetrical | 0, 0 | 0 |
| Knife scale, 114 × 27 mm | −0.35, −0.18 mm (up to −0.78, −0.25 with a cut-out) | 0.35 |
| Tapered plate, 90 × 30 mm | 8.38, 1.22 mm | −8.38 |
| L-shaped bracket, 60 × 45 mm | 7.67, 7.68 mm | −7.67 |
| Plate with a window at one end, 100 × 40 mm | −8.71, 0 mm | 8.71 |

On 1546 flat faces of 351 downloaded parts:

- On 541 faces the two points are less than 0.01 mm apart, so nothing changes. On 638 they are 1 mm or more
  apart, and on 188 it is 5 mm or more.
- **On 491 faces (32 %) today's zero is so far off that Fit can hang over the edge** of the face's box.
  With the middle it cannot.
- On 472 faces the middle is not on the material (rings, frames, L shapes). The balance point has the same
  trouble on 432. On 50 faces only the middle is off, and on 10 only the balance point.

**What changes for the user:**

- Saved artwork does not move. Its X and Y read differently on a lopsided face.
- Fit and Centre put artwork in the middle.
- The first size of new artwork follows the longer side of the face. On most faces that is the same as today.
  On one face in ten it is at least 14 % smaller, because today's size is too large there.
- The camera looks at the middle of the face.

No message is shown when an older project opens. Nothing in the print changes, and a message about
numbers would interrupt people who never look at them. The release note says it.

*Rejected, simpler:* keep the balance point and only draw it. Fit would stay wrong on a third of the faces.
*Also rejected:* keep old faces on the balance point and use the middle for new ones. Two faces that look the
same would then behave differently for ever.

## 3. Choosing a zero

![Choosing a zero, mock-up](../screenshots/0053-mock-choose-zero-1280x720.png)

Mock-ups drawn over the real app. Sizes and spacing are not final.
[The same at 390 × 844](../screenshots/0053-mock-choose-zero-390x844.png).

1. Click in X or Y. The marker shows, and **Choose zero** appears in the empty cell beside Scale Y. The
   cell is empty today, so no field moves.
2. Press it. A dot shows on every point that can be used. A short bar in the view says what to do.
3. Click a dot, or anywhere inside a hole. The marker moves there, X and Y show the new numbers, and the bar
   closes. The artwork stays.

![Zero on the pivot hole, mock-up](../screenshots/0053-mock-zero-on-pivot-1280x720.png)

To put the artwork **on** the hole, type 0 and 0. To put it 20 mm to the right, type 20 and 0.

- The nearest dot within reach wins: 12 px with a mouse, 24 px by touch. The dot under the
  pointer gets a ring. Inside a hole the whole hole counts. Touch needs no hover: the dots are always
  drawn.
- While choosing, a press on artwork does not select or move it. Turning and zooming the view work.
- Esc, **Cancel** or picking another face leaves everything as it was.
- With a chosen zero the button stays visible and says **Change zero**. So someone who opens the
  project later can see that this face is not measured from the middle.
- Keyboard: the button comes right after Y in the tab order. The dots are reached with Tab and picked with
  Enter; each has a name such as "Hole, 6.0 mm wide" or "Corner".
- Each face has its own zero. The directions of X and Y never change.

### What is offered

| Point | Offered? | Why |
|---|---|---|
| Round hole or round boss | **Yes** | The owner's job; found every time |
| Round hole that is open to an edge | **Yes**, when clearly more than half of the circle is left (200°) | Same rule, no extra control |
| Slot, oval, rectangular or six-sided hole | **Yes** | The shape is the same after half a turn, so there is one clear middle |
| Any other hole (a letter, a kidney shape) | No | No centre that two people would agree on |
| Corner of the face or of a square hole | **Yes** | Gives distances from an edge; see section 5 |
| Middle of an edge | No | Found as well as corners, but nobody has asked. It adds as many dots again, on top of the ones that matter |
| Any spot, or typed numbers | No | See options D and E |

*Rejected, simpler:* holes only. Corners cost one short rule and replace a whole set of edge distances.

### What can be found on real parts

A throwaway script read the outline of the picked face as `selectFace` returns it today, and looked for
circles, symmetrical holes and corners in it.

**Generated parts.** 23 parts from FreeCAD, each at four mesh qualities (the coarsest makes a hole of
6 sides): knife scales that are plain, tilted, mirrored, countersunk, counterbored, chamfered, rounded over,
slotted and with a hole open to the edge; plates with 55 holes, tiny holes, keyways, ovals and hexagons.

| Point | Found within 0.05 mm | Wrong points offered |
|---|---|---|
| Round holes, with countersinks and counterbores, 0.5 mm wide and up | **404 of 404**; error under 0.0001 mm | 0 |
| Holes open to an edge, keyways and D-holes | 12 of 12 | 0 |
| Slots, ovals, square and six-sided holes | 20 of 20; worst error 0.014 mm | 0 |
| Corners of 50° or more | 244 of 268; the 24 missed are the corners of a six-sided hole, which gives its centre instead | 0 |
| Corners of 20° to 50° | 0 of 8 | 0 |
| Middles of straight edges | 252 of 276; the same six-sided hole | 0 |

**Downloaded parts.** 351 parts from Thingi10K, the up to 6 largest flat faces of each, 3267 holes. To check
the centre independently, a circle was fitted to the other end of the hole's wall.

| | |
|---|---|
| Holes the check says are round | 725, on 150 parts |
| Centre found within 0.05 mm of the check | **716 (98.8 %)**, typically within 0.001 mm |
| No centre offered | 0 |
| Differs from the check | 9. All 9 fit their own rim exactly. The other end of the hole is shifted: 2 mm in seven holes of one part, 0.1 mm in two of another |
| Holes the check could not judge (mostly rectangles) | 2542. A centre is offered on 2069. Looked at by eye only, on about 100 drawn faces |

![30 downloaded faces: green, purple and blue dots are hole centres, orange dots are corners, the red + is today's zero and the blue × the middle](../screenshots/0053-downloaded-faces.png)

Finding the points took 0.1 ms on a typical face and at most 30 ms.

**Limits.**

- **Clicking a sliver can pick only a part of the face.** On finely meshed curved parts some triangles are so
  thin that their direction is rounded off. They cover up to 2 % of the face, and 5 % on the plate with 55
  holes. A click on one picks a small patch, and holes outside it are missing. This is an existing fault of
  face picking, not of this feature. It needs its own issue. Picking the face again elsewhere avoids it.
- A hole with 200° of its circle or less is not offered. Its corners are.
- A very rough outline gives many corner dots. They do not cover the hole dots, which are drawn on top.

## 4. What a chosen zero affects

| | Follows the chosen zero? |
|---|---|
| X and Y: the fields, the group cards, the label while dragging | **Yes** |
| Centre | No. It still means the middle of the face |
| Fit to face | No |
| Rotation and sizes | No. Artwork turns about its own centre |
| Reset placement | No. Artwork goes back to where it was added; the zero stays |
| New artwork | No. It lands in the middle |
| Several groups together (spec 0051) | Only the numbers. X and Y are the active group's position, and typing moves all by the difference, so the zero cancels out |
| The printed part | No |

Position keeps the meaning of spec 0051: the point the group was imported around. For a whole drawing that is
its centre. One colour picked out of a drawing keeps the drawing's centre, so typing 0, 0 puts the
**drawing's** centre on the hole, not that colour's.

*Rejected:* let Centre go to the chosen zero. "Centre" would then mean something else on some faces, and
typing 0 and 0 already does it.

## 5. Distances to the edges

**Not needed.** The issue asked for the distance from the artwork to the edges of the face. With a corner as
zero, X and Y are the distances from the two edges that meet there, if those edges follow the X and Y arrows.

What this does not give: the gap between the artwork's own edge and the face's edge. That is X minus half
the width, and both numbers are in the panel. On a curved outline such as a knife scale, "the distance to the
edge" has no single answer, so a live number would often mislead.

Bring it back if people ask for equal margins on rectangular parts.

## 6. Copying to another face

Copy and mirror line up on the middles of the two faces.

| Left and right scale | Today | On the middles |
|---|---|---|
| Exact mirror images | lines up | lines up |
| Same outline, one with an extra cut-out | 0.43 mm off at the pivot | lines up |
| One scale longer than the other by *d* | off | off by *d* / 2 |

**Recommendation: worth having, as the last PR and only when both faces have a chosen zero.** Then the
two zeros line up: the copy reads the same X and Y, or the opposite sign in the mirrored direction. If only
one face has a chosen zero, or none, the middles line up. The message says which.

The risk of confusion is small, because it takes two deliberate choices on two faces. The gain is real only
for the last row, so PRs 1 and 2 must not wait for it. Copying never creates or changes a zero.

*Rejected, simpler:* leave copy on the middles for good. Acceptable, and what people have until PR 3. But
someone who marked the same pin hole on both scales has said what should line up.

## 7. Round walls

Spec 0052 (draft, PR #142) lets artwork wrap round a cup. There X runs round the surface and Y along it; the zero is
the middle of the clicked facet, halfway up the wall. That stays.

- The marker shows there too, with X along the surface.
- **Choose zero is not offered** on a round wall in this version. A wall has no width to be in the
  middle of, and its edges have no corners. Moving the zero round the wall is the same as picking another
  facet.
- A zero is stored in the same millimetres as X and Y. So a later version can add it without another
  change to the file.

## 8. Undo, saving, replacing the model

- **Undo:** choosing a zero, or going back to the middle, is one step. Artwork does not move in either.
- **PR 1 does not change the project file.** The file goes on storing positions from the balance point.
  They are converted when a project is opened and when it is saved. Older projects open unchanged, and an
  older copy of inlayr can still read the new files. *Rejected:* store the new numbers. That needs a new
  version, a one-time conversion of every old file, and a harder way back.
- **PR 2 adds one optional value per face**, `zero`, two numbers in millimetres, stored from the balance
  point like every other position. The point itself is stored, not "the third hole", so a later change to how
  holes are found cannot move it. No value means the middle.
- **Project version:** PR 2 takes the next free number at the time it is built. The branch for spec 0048
  already uses 15, and spec 0052 needs one too.
- **Replacing the model** starts fresh, as today: faces, artwork placement and any chosen zero are gone.
- **Swapping the drawing** (spec 0050, draft) leaves the zero alone. It belongs to the face.

## Wording

| Where | Text |
|---|---|
| Button, zero is the middle | **Choose zero** |
| Button, zero was chosen | **Change zero** |
| Its tooltip | Measure X and Y from a hole or a corner |
| Bar while choosing, mouse | Click a dot to measure X and Y from it. |
| Bar while choosing, touch | Tap a dot to measure X and Y from it. |
| Bar, face without any point | This face has no holes or corners to measure from. |
| Buttons in the bar | **Use middle of face** (only when a zero was chosen) · **Cancel** |
| Press that hits no dot | No hole or corner there. Pick one of the dots. |
| Message, hole | X and Y are now measured from the hole. Nothing has moved. |
| Message, corner | X and Y are now measured from the corner. Nothing has moved. |
| Message, back to the middle | X and Y are now measured from the middle of the face. Nothing has moved. |
| X and Y for a screen reader | Measured from the middle of the face / Measured from the zero you chose |
| Label while dragging | X 20.0 mm · Y 0.0 mm |
| Copy, both faces have a chosen zero (added to the message) | Lined up on the zero you chose on each face. |
| Help, one paragraph | X and Y are measured from the middle of the face. To measure from a hole or a corner, click in X or Y and press Choose zero. Your artwork stays where it is. |

The mock-ups show **Use middle of face** although no zero is chosen yet; the table is right.

## Acceptance criteria

"The faces" means the L shape, the tapered plate, the plate with a window, the knife scale and a rectangle.

PR 1, the middle and the marker:

- **AC1** — On the faces, new artwork, Centre and Fit put the centre of a whole drawing within 0.001 mm of the
  middle of the face's box, and X and Y read 0.
- **AC2** — On the faces, a whole drawing of any proportions stays inside the face's box after Fit.
- **AC3** — A project saved by the version before this one opens with every outline within 0.001 mm of its old
  place on the part, for each of the faces, with groups that are turned, stretched and mirrored. Its
  generated bodies are the same.
- **AC4** — Saving that project again without changes writes the same numbers. The project version is the
  same as before.
- **AC5** — With artwork on the face and nothing in use, no marker and no arrows are drawn. It shows during a
  drag and while X or Y has the focus, and goes when the drag or the focus ends. It is drawn over the
  artwork, and not in the result view.
- **AC6** — During a drag the label, the X and Y fields and the group card show the same position, in mm and
  in inches. At 390 px the whole label is inside the view.
- **AC7** — Clicking in X and then on any other field moves no control on the page.
- **AC8** — Copy, Mirror X and Mirror Y between two mirror-image scales line up on the holes within 0.01 mm.

PR 2, choosing:

- **AC9** — On generated parts at four mesh qualities, every round hole gives its centre within
  0.05 mm: plain, tilted, countersunk, counterbored, chamfered, 0.5 mm wide, and open to an edge with more
  than 200° of the circle left. No other hole centre is offered.
- **AC10** — Slots, ovals, rectangles and hexagons give their middle within 0.05 mm. A hole in the shape of an
  L, a kidney or a trapezium gives none.
- **AC11** — Corners of 50° or more are offered. Points along a round edge are not.
- **AC12** — Choosing the pivot hole moves no artwork. The marker is on the hole. X and Y then read the
  distance from the hole to the artwork's position, and typing 0 and 0 puts it on the hole within 0.01 mm.
- **AC13** — With a chosen zero, Centre, Fit, Reset, typing a rotation and adding artwork give the same
  places on the part as without one.
- **AC14** — With several groups selected, typing X moves all by the difference, with and without a chosen
  zero.
- **AC15** — Choosing is one undo step. Undo and redo bring back the numbers. Esc, Cancel and picking another
  face change nothing and add no step.
- **AC16** — The zero is kept per face, and after saving and opening again it is within 0.001 mm. A project
  of the version before opens with the middle. Replacing the model removes it.
- **AC17** — "Use middle of face" returns the numbers of the default. Nothing moves, and the button reads
  **Choose zero** again.
- **AC18** — The button is not on the page until X or Y is used, unless a zero was chosen.
  Showing it moves no other control.
- **AC19** — Choosing works at 390 × 844 with real touch events, and with the keyboard alone.
- **AC20** — A press on artwork while choosing neither selects nor moves it.
- **AC21** — On a round wall (once spec 0052 is built) the button is not offered.

PR 3, copying:

- **AC22** — Two scales of different length, each with the zero on its pivot hole: copy, Mirror X and Mirror
  Y line up on the holes within 0.01 mm, and the message says so.
- **AC23** — With a zero on only one of the faces, the copy lands exactly where it lands without one. The
  zeros are unchanged.

## PRs

- **PR 1 — the middle and the marker.** Useful alone: Fit stays on the face, Centre looks centred, and people
  see what X and Y mean. No change to the project file. AC1 to AC8, spec 0036 and 0023, Help, release
  note.
- **PR 2 — choose a zero.** AC9 to AC21, the new project version with its migration and round-trip test,
  Help, README.
- **PR 3 — copies line up on chosen zeros.** AC22 and AC23, spec 0014, Help. Can be dropped without
  harm.

All after spec 0051's PR 1, because they touch the same panel and the same messages.

## Test mapping

| Criteria | Where |
|---|---|
| AC1, AC2 (numbers) | `test/faces.test.ts`, `test/dimensions.test.ts` |
| AC3, AC4, AC16 | `test/project.test.ts` with a saved file of the version before; `test/workspace.test.ts` |
| AC8, AC22, AC23 (numbers) | `test/copy-paste.test.ts` |
| AC9–AC11 | new `test/face-points.test.ts`, on small STL files made for it |
| AC1, AC2 (in the app), AC5–AC7 | `test/e2e/position.test.ts`, `test/e2e/placement-size.test.ts` |
| AC12–AC15, AC17–AC21 | new `test/e2e/zero.test.ts`, at both sizes |
| AC22 (message) | `test/e2e/copy-paste.test.ts` |

## Seams touched

- `src/core/faces.ts`: `selectFace` puts the frame's origin at the middle of the box and also returns the
  balance point, for the file. Fit, Centre, Reset, mirror, copy and `faceExtent` all use 0, 0, so they need
  no change of their own.
- `src/core/project.ts`, `restoreWorkspace`: convert `shared` on opening and saving (PR 1); `zero` (PR 2).
- `src/core/face-points.ts` (new, PR 2): hole centres and corners from a face's outline. No DOM. It runs when
  **Choose zero** is pressed, not before.
- `src/app/viewport.ts`: `buildGizmo` becomes the marker; the drag label; the dots.
- `src/app/main.ts`, `src/app/group-rows.ts`: subtract the zero where X and Y are shown, and add it where they
  are typed. Stored positions never include a chosen zero.
- `src/core/groups.ts`: `pasteFaceLayout` (PR 3).

The rules the script used, as a starting point: join the edges used by one triangle only into loops; a
run of at least 6 points on one circle, within 0.01 mm or 0.5 % of the radius, that covers more than 200° gives
its centre; a hole that is the same after half a turn gives its middle; a turn of 50° or more that is not
part of such a circle is a corner.

## Non-goals

- Turning the X and Y directions, or lining them up with an edge.
- A zero that several faces share.
- Turning or scaling artwork about the zero.
- Lining artwork up between two holes, or snapping artwork to holes while dragging. Dragging stays free.
- Points on round walls.

## Risks

- **People who wrote down X and Y** of older work on lopsided faces read other numbers. Artwork is not
  affected. The release note says it.
- **The middle can be off the material** where the balance point was not: 50 of 1546 downloaded faces. New
  artwork then starts partly over a gap. It is visible and can be dragged, and the reverse also happens.
- **A forgotten zero.** Someone opens a project and wonders why Centre does not read 0, 0. The button then
  says **Change zero**, and the marker shows where it is.
- **Dots on busy faces.** Half of the downloaded faces have 4 corners or fewer, one in ten has 27 or more, and
  one has 2308. Zooming in separates them. If it is still a nuisance, hide corners under a certain spacing.

## Backing out

- **The user:** Undo, or **Change zero** and **Use middle of face**.
- **PR 1:** revert it. Files were never changed, so all projects open correctly with the old numbers.
- **PR 2:** hide the button and ignore `zero`. X and Y read from the middle again, and no artwork moves.
  The project version stays, as versions never go back.
- **PR 3:** revert it. Copies already made stay where they are.
