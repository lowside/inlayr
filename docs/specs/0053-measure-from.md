# 0053 — Where X and Y are measured from

**Status:** step 1 (PR 1, zero at the middle of the face) is **done** (`src/core/faces.ts`, ADR-0045;
[PR 171](https://github.com/lowside/inlayr/pull/171)). Steps 2 (PR 2, the marker and drag label) and 3
(PR 3, choosing a zero) are **open**. ·
**Issue:** [#141](https://github.com/lowside/inlayr/issues/141) ·
**Needs first:** [#133](https://github.com/lowside/inlayr/issues/133), spec
[0051](0051-selected-groups.md) ·
**Changes:** [0036](0036-physical-placement.md) (what Fit, Centre, X and Y are measured from),
[0023](0023-unit-preference.md) (the label while dragging),
[0003](0003-project-file.md) (what the stored positions mean, and `zero`), and a new ADR

**Charter:** sensitive. It changes numbers people already see, and PR 3 adds a value to the project file.

## Story

As a maker putting a logo on a knife scale, I want to say "20 mm from the pivot hole" and see that this is
what X means. When I do not care, I do not want to be asked.

## Recommendation

1. **The zero becomes the middle of the face's width and height.** Today it is the balance point of the
   face's area, which nobody can find by eye. Fit and Centre use the same middle.
2. **The zero is drawn only while it matters:** while artwork is dragged, while X or Y is in use, and while a
   zero is being chosen. The arrows that are always on the face today go away.
3. **A zero can be chosen, and never has to be.** The first time X or Y is used on a face, a
   **Measure from…** button appears in an empty place beside the fields. It offers the centres of round holes.
4. **A chosen zero changes the X and Y numbers and nothing else.** Artwork, Centre, Fit, Rotation, Reset
   and copying to another face stay as they are.

The centre was right for 396 of 396 round holes on generated parts, and for 652 of 664 on downloaded ones.
See [What can be found](#what-can-be-found-on-real-parts).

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
| C. Marker and middle, no choosing (this is PR 1 and PR 2) | Small; useful alone | "20 mm from the pivot" still needs a guess and a subtraction |
| D. Type the zero as two numbers | Exact | Needs the answer first: where the hole is |
| E. Click any spot as zero | Simple to build | A hand-placed zero is never exact, so the numbers mean nothing |

## 1. What is shown

**The marker** is a white dot with a red X arrow and a green Y arrow, lettered, with a dark edge so it reads
on any colour. It is drawn over the artwork, always at the same size on screen. The blue arrow that
points out of the face goes away: neither field uses it.

It shows while:

- artwork is being dragged;
- X, Y or the **Measure from…** button has the focus;
- a zero is being chosen.

After choosing or cancelling, the focus goes to the button, so the marker stays and no keyboard opens. At
all other times there is nothing. The result view never shows it.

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
  With the middle, a drawing that is not turned cannot.

**What changes for the user:**

- Saved artwork does not move. Its X and Y read differently on a lopsided face.
- Fit and Centre put artwork in the middle.
- The first size of new artwork follows the longer side of the face. On most faces that is the same as today.
  On one face in ten it is at least 14 % smaller, because today's size is too large there.
- The camera looks at the middle of the face.

No message is shown when an older project opens. Nothing in the print changes, and a message about
numbers would interrupt people who never look at them. Help and the release note say it.

*Rejected, simpler:* keep the balance point and only draw it. Fit would stay wrong on a third of the faces.
*Also rejected:* keep old faces on the balance point and use the middle for new ones. Two faces that look the
same would then behave differently for ever.

## 3. Choosing a zero

![Choosing a zero, mock-up](../screenshots/0053-mock-choose-zero-1280x720.png)

Mock-ups drawn over the real app. Sizes and spacing are not final.
[The same at 390 × 844](../screenshots/0053-mock-choose-zero-390x844.png).

1. Click in X or Y. The marker shows, and **Measure from…** appears in the empty cell beside Scale Y. The
   cell is empty today, so no field moves. The button then stays until another face is active, also after X
   and Y lose the focus or the on-screen keyboard closes. If it came and went with the focus, it could
   vanish as you reach for it.
2. Press it. A dot shows on every hole that can be used. A short bar in the view says what to do.
3. Click a dot, or anywhere inside a hole. The marker moves there, X and Y show the new numbers, and the bar
   closes. The artwork stays.

![Zero on the pivot hole, mock-up](../screenshots/0053-mock-zero-on-pivot-1280x720.png)

To put the artwork **on** the hole, type 0 and 0. To put it 20 mm to the right, type 20 and 0.

- The nearest dot within reach wins: 12 px with a mouse, 24 px by touch. The dot under the
  pointer gets a ring. Inside a hole the whole hole counts. Touch needs no hover: the dots are always
  drawn.
- While choosing, the artwork's handles and rotation ring are hidden and the dots are drawn over the
  artwork, so a hole under the artwork can be picked.
- While choosing, a press in the view never picks a face and never selects or moves artwork. It is tested
  against the dots and holes on the active face's plane. Turning and zooming the view work.
- Esc, **Cancel** or picking another face in the list leaves everything as it was.
- With a chosen zero the button is always shown on that face and says **Change zero**. So someone who opens
  the project later can see that this face is not measured from the middle.
- Keyboard: the button comes right after Y in the tab order. The dots are reached with Tab and picked with
  Enter; each has a name such as "Hole, 6.0 mm wide".
- Each face has its own zero. The directions of X and Y never change.

### What is offered

| Point | Offered? | Why |
|---|---|---|
| Round hole | **Yes** | The owner's job, and found reliably |
| Round hole that is open to an edge | **Yes**, when clearly more than half of the circle is left (200°) | Same rule, no extra control |
| Regular six-sided hole | **Yes** | A coarse mesh draws a round hole the same way, so the two cannot be told apart |
| Slot, oval, square or any other hole | No | Not checked well enough on real parts. Bring them back if people ask |
| Round boss, or the round outer edge of a face | No | Not a hole. A boss is told apart by its wall, which rises from the face |
| Corner of the face or of a square hole | No | Dots on a busy face are noise, and hole centres are what measuring from a pivot needs. Bring it back if people ask for distances from an edge |
| Middle of an edge, any spot, typed numbers | No | See options D and E |

### What can be found on real parts

A throwaway script looked for round holes in the outline of the picked face as `selectFace` returns it today.
A dot counts as right when it is within 0.05 mm of the centre.

**Generated parts:** 23 knife scales and plates from FreeCAD, each at four mesh qualities (the coarsest makes a
hole of 6 sides).

- **396 of 396** round holes, 0.5 mm wide and up: plain, tilted, countersunk, counterbored, chamfered and
  rounded over. Also 12 of 12 that are open to an edge or have a keyway, and 4 of 4 six-sided holes.
- No dot anywhere else: none on 16 slots, ovals and square holes, none on 8 round bosses.

**Downloaded parts:** the up to 6 largest flat faces of 351 parts from Thingi10K. To check the centre
independently, a circle was fitted to the other end of the hole's wall.

- **652 of 664** round holes (98.2 %), typically within 0.001 mm.
- 9 dots differ from the check but fit their own rim exactly. The other end of the hole is shifted: 2 mm in
  seven holes of one part, 0.1 mm in two of another.
- 3 holes get no dot. Their rims are rougher than the rule allows.
- 52 of the 53 holes open to an edge that could be checked, and no dot on 61 round bosses.

![30 downloaded faces: green and purple dots are hole centres, the red + is today's zero and the blue × the middle](../screenshots/0053-downloaded-faces.png)

Finding the holes took 0.1 ms on a typical face and at most 42 ms.

**Limits.**

- **Clicking a sliver can pick only a part of the face.** On finely meshed curved parts some triangles are so
  thin that their direction is rounded off. They cover up to 2 % of the face, and 5 % on the plate with 55
  holes. A click on one picks a small patch, and holes outside it are missing. This is an existing fault of
  face picking, not of this feature. It needs its own issue. Picking the face again elsewhere avoids it.
- A hole with 200° of its circle or less is not offered.
- A hole with a raised rim is not offered: its outline on the face is a boss.

## 4. What a chosen zero affects

| | Follows the chosen zero? |
|---|---|
| X and Y: the fields, the group cards, the label while dragging | **Yes** |
| Centre | No. It still means the middle of the face |
| Fit to face | No |
| Rotation and sizes | No. Artwork turns about its own centre |
| Reset placement | No. With All groups the artwork goes to the middle. The zero stays |
| New artwork | No. The first drawing on a face lands in the middle; later ones join it |
| Copy, mirror and Apply artwork to face | No, see section 6 |
| Several groups together (spec 0051) | Only the numbers. X and Y are the active group's position, and typing moves all by the difference, so the zero cancels out |
| The printed part | No |

Position keeps the meaning of spec 0051: the point the group was imported around. For a whole drawing that is
its centre. One colour picked out of a drawing keeps the drawing's centre, so typing 0, 0 puts the
**drawing's** centre on the hole, not that colour's.

*Rejected:* let Centre go to the chosen zero. "Centre" would then mean something else on some faces, and
typing 0 and 0 already does it.

## 5. Distances to the edges

**Not needed.** X and Y from the middle, with the width and height in the panel, are enough for now. On a
curved outline such as a knife scale, "the distance to the edge" has no single answer. Bring it back if
people ask for equal margins on rectangular parts.

## 6. Copying to another face

Copy, mirror and **Apply artwork to face** line up on the middles of the two faces.

| Left and right scale | Today | On the middles |
|---|---|---|
| Exact mirror images | lines up | lines up |
| Same outline, one with an extra cut-out | 0.43 mm off at the pivot | lines up |
| One scale longer than the other by *d* | off | off by *d* / 2 |

A chosen zero does not change where a copy lands, and copying never creates or changes a zero. A copy does
not jump to a chosen hole: mirror-image scales already line up on the middles. For scales that differ,
choose the hole on each part and type the same X and Y numbers, with the sign flipped in the mirrored
direction. Lining copies up on the zeros was considered and declined: copies would land differently because
of a setting the user may not see. Bring it back if people mark the same hole on two parts and ask.

## 7. Round walls

Spec [0047](0047-wrap-onto-cylinder.md) lets artwork wrap round a cup. There X runs round the surface and Y along it;
the zero is the middle of the clicked facet, halfway up the wall. That stays.

- The marker shows there too, with X along the surface.
- **Measure from… is not offered** on a round wall in this version. Moving the zero round the wall is the
  same as picking another facet.
- A zero is stored in the same millimetres as X and Y. So a later version can add it without another
  change to the file.

## 8. Undo, saving, replacing the model

- **Undo:** choosing a zero, or going back to the middle, is one step. Artwork does not move in either.
- **PR 1 and PR 2 do not change the project file.** The file goes on storing positions from the balance point.
  They are converted when a project is opened and when it is saved. Older projects open unchanged, and an
  older copy of inlayr can still read the new files. *Rejected:* store the new numbers. That needs a new
  version, a one-time conversion of every old file, and a harder way back.
- **PR 3 adds one optional value per face**, `zero`, two numbers in millimetres, stored from the balance
  point like every other position. The point itself is stored, not "the third hole", so a later change to how
  holes are found cannot move it. No value means the middle. A damaged `zero` is refused, like other damaged
  values.
- **Project version:** PR 3 takes the next free number at the time it is built.
- **Replacing the model** starts fresh, as today: faces, artwork placement and any chosen zero are gone.
- **Swapping the drawing** (spec 0050) leaves the zero alone. It belongs to the face.

## Wording

| Where | Text |
|---|---|
| Button, zero is the middle | **Measure from…** |
| Button, zero was chosen | **Change zero** |
| Its tooltip | Measure X and Y from a hole |
| Bar while choosing, mouse | Click a dot or a hole to measure X and Y from it. |
| Bar while choosing, touch | Tap a dot or a hole to measure X and Y from it. |
| Bar, face without any hole to offer | This face has no round holes to measure from. |
| Buttons in the bar | **Use middle of face** (only when a zero was chosen) · **Cancel** |
| Press that hits no dot | No round hole there. Pick one of the dots. |
| Message, hole | X and Y are now measured from the hole. Nothing has moved. |
| Message, back to the middle | X and Y are now measured from the middle of the face. Nothing has moved. |
| X and Y for a screen reader | Measured from the middle of the face / Measured from the zero you chose |
| Label while dragging | X 20.0 mm · Y 0.0 mm |
| Help, PR 1 | X and Y give the position of the middle of your drawing, measured from the middle of the face. In version 0.2.1 and earlier they were measured from the balance point of the face, so older notes can differ on lopsided faces. |
| Help, added by PR 3 | To measure from a round hole, click in X or Y and press Measure from…. Your artwork stays where it is. Each face has its own zero. Centre still means the middle of the face, so X and Y may then not read 0. |

## Acceptance criteria

"The faces" means the L shape, the tapered plate, the plate with a window, the knife scale and a rectangle.

PR 1, the middle:

- **AC1** — On the faces, new artwork, Centre and Fit put the centre of a whole drawing within 0.001 mm of the
  middle of the face's box, and X and Y read 0. Pressing Centre again adds no undo step.
- **AC2** — On the faces, a whole drawing of any proportions that is not turned stays inside the face's box
  after Fit.
- **AC3** — A project saved by the version before this one opens with every outline within 0.001 mm of its old
  place on the part, for each of the faces, with groups that are turned, stretched and mirrored. It
  generates the same bodies by name and count, each box within 0.001 mm and each volume within 0.01 %.
- **AC4** — Saving that project again without changes writes the same numbers. The project version is the
  same as before.

PR 2, the marker and the drag label:

- **AC5** — With artwork on the face and nothing in use, no marker and no arrows are drawn. It shows during a
  drag and while X or Y has the focus, and goes when the drag or the focus ends. It is drawn over the
  artwork, and not in the result view.
- **AC6** — During a drag the label equals the X and Y fields, in mm and in inches; when one group or selected
  groups are edited, also the active group's card. At 390 px the whole label is inside the view.
- **AC7** — Clicking in X and then on any other field moves no control on the page.

PR 1, copies:

- **AC8** — Copy, Mirror X, Mirror Y and Apply artwork to face, plain and mirrored, line up on the holes
  within 0.01 mm between two mirror-image scales, and between two scales with the same outline, one with an
  extra cut-out.

PR 3, choosing:

- **AC9** — On generated parts at four mesh qualities, every round hole gives its centre within
  0.05 mm: plain, tilted, countersunk, counterbored, chamfered, rounded over, 0.5 mm wide, and open to an
  edge with more than 200° of the circle left.
- **AC10** — Slots, ovals, squares, a kidney shape, round bosses and the round outer edge of a face give no
  dot.
- **AC11** — Choosing the pivot hole moves no artwork. The marker is on the hole. X and Y then read the
  distance from the hole to the artwork's position, and typing 0 and 0 puts it on the hole within 0.01 mm.
- **AC12** — With a chosen zero, Centre, Fit, Reset, typing a rotation, adding artwork and copying to or from
  the face give the same places on the part as without one. No copy creates or changes a zero.
- **AC13** — With several groups selected, typing X moves all by the difference, with and without a chosen
  zero.
- **AC14** — Choosing is one undo step. Undo and redo bring back the numbers. Esc, Cancel and picking another
  face in the list change nothing and add no step.
- **AC15** — The zero is kept per face, and after saving and opening again it is within 0.001 mm. A project
  of the version before opens with the middle. A damaged zero is refused. Replacing the model removes it.
- **AC16** — "Use middle of face" returns the numbers of the default. Nothing moves, and the button reads
  **Measure from…** again.
- **AC17** — The button is not on the page until X or Y has had the focus on this face. It then stays until
  another face is active, also after X and Y lose the focus. With a chosen zero it is always shown on that
  face. One click or tap starts choosing, including where a tapped button takes no focus (Safari, iPhone).
  Showing it moves no other control.
- **AC18** — Choosing works at 390 × 844 with real touch events, also after the on-screen keyboard is closed,
  and with the keyboard alone. After choosing or cancelling, the focus is on the button.
- **AC19** — While choosing, a hole under the artwork shows its dot and can be picked, and no handle or ring
  is drawn. A press on artwork neither selects nor moves it, and a press inside a hole or beside a dot
  never makes another face active.
- **AC20** — Whichever of this PR and spec 0052's app PR lands second tests that a round wall shows the
  marker, offers no button and converts no positions.

## PRs

Three build steps, one PR each, in this order:

- **PR 1 — move the zero to the middle of the face.** Useful alone: Fit stays on the face and Centre looks
  centred. No change to the project file. AC1 to AC4 and AC8, specs 0003 and 0036, the ADR, Help, release note.
- **PR 2 — show the zero and the axes while in use.** Useful alone: people see what X and Y mean, the
  permanent arrows go, and the drag label matches the fields. AC5 to AC7, spec 0023.
- **PR 3 — measure from a hole.** Useful alone: "20 mm from the pivot" needs no guessing. AC9 to AC20, the new
  project version with its migration and round-trip test, spec 0003, Help, README.

All three after spec 0051's PR 1, because they touch the same panel and the same messages.

## Test mapping

| Criteria | Where |
|---|---|
| AC1, AC2 (numbers), AC3, AC4, AC8 | `test/faces.test.ts`, with a project saved by the version before (`test/project-v16-plates.inlayr`) |
| AC15 | `test/project.test.ts` with a saved file of the version before; `test/workspace.test.ts` |
| AC12 (copies) | `test/copy-paste.test.ts`, `test/workspace.test.ts` |
| AC9, AC10 | new `test/face-points.test.ts`, on small STL files made for it |
| AC1–AC3 (in the app), AC5–AC7 | `test/e2e/position.test.ts` |
| AC11–AC14, AC16–AC20 | new `test/e2e/zero.test.ts`, at both sizes |

A tapped button that takes no focus is tested by sending the press without moving the focus, and once by
hand in Safari.

## Seams touched

- `src/core/faces.ts`: `selectFace` puts the frame's origin at the middle of the box and also returns the
  balance point, for the file. The distance between the two is rounded to six decimals, so a centred drawing
  opens at exactly 0. Fit, Centre, Reset, mirror, copy, `prepareArtworkCopy` and `faceExtent` all use 0, 0,
  so they need no change of their own.
- `src/core/project.ts`, `restoreWorkspace`: convert `shared` on opening and saving (PR 1); `zero` (PR 3).
- `src/core/face-points.ts` (new, PR 3): hole centres from a face's outline. No DOM. It runs when
  **Measure from…** is pressed, not before.
- `src/app/viewport.ts`: `buildGizmo` becomes the marker; the drag label; the dots.
- `src/app/main.ts`, `src/app/group-rows.ts`: subtract the zero where X and Y are shown, and add it where they
  are typed. Stored positions never include a chosen zero.

The rules the script used, as a starting point: join the edges used by one triangle only into loops; a run of
at least 6 points on one circle, within 0.01 mm or 0.5 % of the radius, that turns the way a hole does and
covers more than 200° is round; it is a hole if the wall next to it goes down from the face, not up.

## Non-goals

- Turning the X and Y directions, or lining them up with an edge.
- A zero that several faces share, or that changes where copies land.
- Turning or scaling artwork about the zero.
- Lining artwork up between two holes, or snapping artwork to holes while dragging. Dragging stays free.

## Risks

- **People who wrote down X and Y** of older work on lopsided faces read other numbers. Artwork is not
  affected. Help and the release note say it.
- **The middle can be off the material** where the balance point was not: 50 of 1546 downloaded faces. New
  artwork then starts partly over a gap. It is visible and can be dragged, and the reverse also happens.
- **A forgotten zero.** Someone opens a project and wonders why Centre does not read 0, 0. The button then
  says **Change zero**, and the marker shows where it is.

## Backing out

- **The user:** Undo, or **Change zero** and **Use middle of face**.
- **PR 1:** revert it. Files were never changed, so all projects open correctly with the old numbers.
- **PR 2:** revert it. The middle stays, and today's arrows come back.
- **PR 3:** hide the button and ignore `zero`. X and Y read from the middle again, and no artwork moves.
  The project version stays, as versions never go back.
