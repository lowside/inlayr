# 0052 — Put artwork on a round wall

**Status:** proposed, for the review panel. Nothing here is built. ·
**Extends:** [0003](0003-project-file.md), [0047](0047-wrap-onto-cylinder.md) ·
**Would replace:** spec 0046 on [PR 87](https://github.com/lowside/inlayr/pull/87), which is not merged ·
**Touches:** [0037](0037-printability-hints.md), [0040](0040-local-recovery.md),
[0041](0041-action-bar-status-centre.md)

**Charter:** the "round walls first" goal, and principles 1 (simple jobs stay simple), 3 (geometry is
right), 4 (older projects) and 5 (say what happened). Sensitive three times over: curved faces, the
project format, and more than three pull requests.

## Story

As a maker, I want to click the side of a mug, add my logo, drag it where I want it and generate, the
same way I do on a flat face.

## Recommendation

One click on a round wall adds the **whole wall** as a face. Everything after that works as it does on a
flat face, measured in millimetres along the surface.

- There is no accept step, no question and no settings for the area. The area is tinted green. Undo
  removes it.
- One rule decides the area: **a click takes the whole wall, with any flat strips in it.**
- There are two new things to read, and only when they apply: the wall cannot be used, or the inlay will
  come out thinner than set.
- First version: the outside of straight round walls, inlaid artwork only.

Three things are not traded for simplicity: what is tinted is what is cut, a refusal never reports
success, and older projects open unchanged.

## What happens today

A click on a curved wall adds one flat strip, 2 or 3 mm wide, and reports success. Artwork on it is cut
off at the strip's edges.

Cutting round a wall already works (spec 0047, merged in PR 85), but nothing in the app calls it. Finding
the wall under a click exists on PR 87, which is held: it returns the whole wall or nothing.

## Evidence

All from throwaway prototypes run in Node, except the last row, which used clickable mock-ups. **None of
it is product code, and nobody has used this on a real part.** Wall sizes were checked against a separate
fit.

| Question | Measured |
|---|---|
| Does one click find the wall? | 68 downloaded round walls, 800 clicks. The search answered 763 clicks and missed 2 walls. PR 87 answered 577 and missed 19. |
| Is the area right? | 690 of the 763 exactly. 21 covered under 90% of the wall. 3 walls had extra triangles, by 3, 12 and 25%. |
| Does a flat face stay flat? | 4,488 clicks spread over 449 downloads. Without the one-flat rule [below](#the-click), 23 of them read a flat face as a huge round wall, up to 1,652 mm across. With it, none of those did, and the 800 clicks above came out the same. |
| Do strips cut properly as part of the wall? | Yes, where the artwork folds along the model's own facets: strips 0.50 mm deeper than the wall got 0.987 mm of a 1 mm inlay. No downloaded round wall had a true flat on it. |
| And where it cannot fold there? | The inlay is thinner by up to the depth of the strip: 0.49 mm on a bar made for the test, at most 0.17 mm on 73 downloaded walls, and over 0.1 mm on 1 of them. |
| Can the cut-off part be known before Generate? | It agreed with the generated bodies at all 49 positions tried on 7 parts, with volume within 1.7%, in 6 ms or less. |
| How long does a click take? | On the 449 downloads: 5 ms for a typical first click on a model, 1.2 s at worst, and 0.15 s at worst after that. The first click reads the whole mesh once. Adding a flat face today takes over 2 s on that same worst file (1.19 million triangles). |
| Do the screens hold together? | The 13 steps kept here, walked by a scripted browser at 1280×720 and 390×844. No real user. |

## The click

| The click lands on | Result |
|---|---|
| A face already in the list | That face becomes active, as today |
| A flat face | A flat face, as today |
| The outside of a straight round wall | The whole wall, as one face |
| Any other curved surface | No face, and one message |

**Order.** The wall search runs first. If it finds no wall, the spot is checked for a flat face: a flat
counts when it is more than four times as large as its largest gently joined neighbour. Otherwise the click
is refused. The check runs second because run first it would misread some facets beside a mug's handle.

**One flat is never a wall.** An area is not a round wall if a single flat makes up more than half of it.
Without this rule, the side of an ordinary box with rounded edges is read as a round wall 354 mm across,
because one flat and the first facet on each side always fit some circle.

**Added only when it can be wrapped.** The wrapping code lays the wall out before the face is added. If it
cannot, the click is refused. That happened with 1 of 82 walls found on the downloads.

**Strips inside a wall belong to it.** A knob with grip flats gives one face. Artwork over a flat lies
flat there and bends on at its edges. A flat counts as a strip up to about 30° of the way round, which is
21 mm on an 80 mm wall. A wider one is a flat face of its own.

**What the search returns:**

```ts
type WallAnswer =
  | { kind: 'round'; surface: CylinderSurface; triangles: number[] }
  | { kind: 'flat' }                       // add a flat face as today
  | { kind: 'refused'; stripWidth: number } // mm, for the button
```

The triangle list always holds the clicked triangle.

**The same list everywhere.** The tint, the wrapping, the project file and the export all use this one
list. `unrollCylinder` takes it in place of its own search, which is one optional parameter. That matters:
on a cup, its own search used 552 triangles where the wall has 178.

**Correcting the area.** Undo, or Delete on the face. The area itself cannot be edited in this version.
See [What was cut](#what-was-cut).

## Screens and wording

| When | Text | Where |
|---|---|---|
| Wall added | "Added Face 1, a round wall 80 mm across. Load an SVG or type text for it." | Status, as for a flat face |
| On the face's card | "Round wall · 80 mm across · 251.3 mm once round" | Where the card names the body today |
| Refused | "This is not the outside of a straight round wall, so artwork cannot wrap round it yet. No face was added." with the button **Use only the flat strip I clicked (2.4 mm wide)** | Status, as an error |
| Inlay will be thinner by more than 0.1 mm | "Band loses up to 0.2 mm of its 0.6 mm depth on part of Face 1, where the model is flatter than a true round." | With today's cut-through warnings. Warns only. |

- Sizes follow the chosen unit.
- **One refusal line** covers tapered and domed walls, most ovals, holes and walls too small to use. The
  button gives what a click gives today. It is also the way out when a flat face is refused, which
  [happens](#known-wrong-areas).
- **Artwork past the edge** needs no new note. The part outside the wall is drawn faint, and after
  Generate today's "trimmed" and "Not on the face, so left out" messages name it.
- **Cutting through** a thin cup wall gives today's warning, measured towards the middle of the wall.
- **Clip to owning body** is not offered on a round face. It always cuts the body it is on.
- Hover is unchanged: over a round wall it still tints one strip, although a click takes the whole wall.

## Placing artwork

X runs round the wall and Y along it, in millimetres on the surface, as the wrapping code already does.
X = 0 is the middle of the facet that was clicked, and Y = 0 the middle of the wall's height. On an
80 mm wall, X = 31.4 is one eighth of the way round.

| Action | On a round wall |
|---|---|
| Drag the artwork | It follows the pointer along the surface. Off the side of the part, it stays at the last spot. |
| Corner, edge and rotation handles | Same handles, drawn along the wall. Those round the back are hidden and cannot be pressed. |
| X, Y, size, rotation, arrow keys, Centre, Reset | Unchanged |
| Fit, and the first size of new artwork | Fits the wall's height and **a third of the way round**, whichever is smaller. Height alone would send a wide logo 305° round a mug. |
| Reach the back | Turn the view, then drag again. Or type X: half of the "once round" figure is exactly opposite. |
| Copy layout and apply artwork | Work between flat and round faces, because both are in millimetres |

**Generate refuses, and names the artwork,** when it is wider than once round, raised, or too deep for the
wall. The first and last are the wrapping code's own messages. The raised one becomes "Band is raised. Only
inlaid artwork can wrap round a wall." As today, a refusal leaves nothing to export.

**One place knows the shape.** A face answers two questions: where is this X and Y in the model, and which X
and Y is under the pointer? A flat face answers with its plane, a round one with its wall. Dragging,
handles, outlines and the preview ask the face and hold no round-wall code of their own.

**Generate and Export.** All artwork on one round face goes through `wrapInlay` in one call, because
neighbours share an edge exactly only then. Flat pockets on the same body are then cut from the body it
returns. Export writes that same body and does not cut it again from the model.

## Project file

```ts
interface ProjectFace {
  triangle: number;                 // as today: the clicked triangle
  wall?: { axisPoint: Vec3; axisDir: Vec3; radius: number; area: number[] };
  /* … */
}
```

- `wall` is absent on a flat face. `area` is the triangle list as pairs: first triangle, then how many
  follow in a row.
- **The project version goes up by one, to the next free number when this is built.** `next` is at 14, and
  [0048](0048-correct-readers.md) is taking the next one, perhaps two. This spec does not reserve a number.
- **The migration changes nothing but the number.** Older projects hold only flat faces, and open and
  export the same. A face that was one strip of a curved wall stays that strip.
- **The area is stored, not searched for again.** The search will improve, and an improved search must not
  move artwork in saved work.
- An `area` that leaves out the clicked triangle or points outside the model is refused, as other damaged
  project files are.
- Earlier builds refuse the new version and say so, as they do now.

Drafts hold the same bytes and open through the same code. An ADR, with the next free number, records that
the area is stored and that strips belong to the wall.

## What was cut

The first design, agreed after the prototypes, had more in it. The owner asked for the simplest version that
does the job. Each item below was removed because no real part showed a need for it. None of the ten slicers,
modelling programs and browser tools we looked at marks doubt or repairs a fitted area either.

| Cut | What it costs the user | What would bring it back |
|---|---|---|
| Amber marks on doubtful strips, and the two starting rules, "out" or "in" when over half is doubtful | On a knob with grip flats, nothing says that the flats are included, other than the green tint | A real part whose strips should be left out |
| **Change area**, with its list of parts and "Leave out 5 flat strips" | A wrong area cannot be repaired. The maker undoes it, or keeps artwork off the wrong part | Makers reporting wrong areas they could not work round |
| Rules for a click on a strip | Clicking a grip flat gives the whole wall, not the flat alone. A small drawing placed on the flat still lies flat | Makers asking for the flat by itself |
| The **Around (°)** field | "Opposite the handle" is typed in mm, as half of the "once round" figure, or dragged | See [the panel's question](#for-the-panel-to-decide) |
| A reason for each refusal: tapered, domed, hole | The maker does not learn which it was | Support questions about it |
| Notes before Generate for "runs off the edge" and "over a gap", and "The two ends are 15.3 mm apart" | The faint drawing shows it. The words come after Generate | Makers missing them |
| Stopping the width at once round, and turning the view during a drag | They learn at Generate, and turn the view themselves | Slow or confused placing in the play review |
| A background search, with a "Looking for the round wall…" note and a way to end it | The page stands still on very large walls: [see the limit](#known-wrong-areas). The app has no worker today | Real parts where a click takes over 2 seconds |

**Kept, although each is extra:** the strip button, because some walls are missed (2 of 68) and some flat faces
are refused; the "thinner" note, because the drawing cannot show it and silence would break principle 5;
"once round" on the card, which replaces the Around field and explains the width limit; and Fit stopping at a
third of the way round, which a normal logo on a normal mug needs.

## The simpler option rejected

**Keep the flat strip, and add a warning.** That is one message and no format change. It is rejected because
it still cannot make what the maker came for: a strip is 2 or 3 mm wide.

Two others were measured:

- **Grow the area by angle, with a slider.** It needs no fitted shape. At its single best limit it was right
  on 256 of 406 downloaded clicks, against 341 for fitting a round wall, and the maker would have to find
  the limit.
- **Use PR 87 as it is.** It is already written. It missed 19 of 68 real walls, and on bars with flats side
  by side it returned a wrong area on every click.

## What is kept from PR 85 and PR 87

| | Kept | Replaced |
|---|---|---|
| **PR 85**, merged | All of it: `cylinder-wall.ts`, `cylinder-wrap.ts`, `drawing-cells.ts`, spec 0047 | Nothing. `unrollCylinder` gains the triangle list. The message for raised artwork names the artwork. |
| **PR 87**, held | Mesh, vector and cylinder-fitting helpers; the test parts in `test/cylinder-fixtures/` with `make.py` and `truth.json`; `test/cylinder-families.ts` | The rules for when to decline, the "wall or `null`" answer, the tests that pin those declines, and spec 0046 |

PR 87 is closed, not merged, once PR 2 below has taken the kept parts.

## Known wrong areas

Nothing marks these, because the mesh does not hold enough to tell them apart. In each case the tint shows
what was taken, and the cut matches the tint.

| Case | How often | What the maker gets |
|---|---|---|
| **A flat face refused** | 124 of 1,694 clicks on downloaded flats of 100 mm² or more, mostly one- or two-triangle facets of coarse models | The refusal. The button adds the face, so it costs one more click than today. |
| **Part of a wall** | 21 of 763 clicks | Less than 90% of it |
| **A wall with extra triangles** | 3 of 68 downloaded walls | 3 to 25% more area than the wall |
| **A nearly round shape** | On test parts: a cone of 0.95° on 28 of 80 clicks, a slight draft on 49 of 60, a barrel on 4 of 80 | A round piece of it, often only a band. It fits to 0.011 mm, so artwork in it comes out right. |
| **An oval** | A true oval, 30 × 22 mm, on 1 of 80 clicks. One made of round arcs, on nearly every click | A band that fits to 0.011 mm, or the one arc that was clicked |
| **The rounded edge of a mug handle** | 24 of 960 clicks on rounded edges | A small area that is not the wall |

**Very large walls are slow,** and the page stands still meanwhile. On plain generated walls, finding the wall
took 0.24 s at 100,000 triangles, 1.9 s at 1 million and 3.9 s at 2 million. Laying it out took another
3.1 s at 1 million, and happens again when the project is opened. No download had a round wall that large.

**A wall with more than about 600 facets round is refused.** No download had one.

Where the artwork cannot fold along the facets, it is thinner by up to the depth of the facets under it, and
no note shows for 0.1 mm or less.

## Backing out

Before release, revert the pull requests in `next`.

After release, **do not redeploy an older build**: it would refuse projects saved since. One constant,
`ROUND_FACES`, turns off the search for **new clicks only**, and a click on a curved wall gives a flat strip
again. The code that reads and wraps round faces stays, so projects that have one still open, edit and
export. It is the same constant that keeps the feature off until PR 5.

## Acceptance criteria

These keep the numbers of the 13 agreed in the design. AC3, AC4 and AC5 are rewritten, because what they
tested was cut, and so is AC9. AC6 to AC8, AC11 and AC12 are adjusted to match. Each names its check.

- **AC1 — One click.** One click on the wall of `cylinder`, `cup`, `cup-tilted` and `mug` adds the whole
  wall, with the width across right to 0.1 mm.
  *Check:* `test/cylinder-pick.test.ts`; the click itself in `test/e2e/round-face.test.ts`.
- **AC2 — Tinted is cut.** The triangles tinted, stored and wrapped are the same list. On ten parts, the
  outline of the cut stays inside the tinted area, to the wrapping code's 0.01 mm trim margin. A pretend
  answer with one triangle fewer changes all three.
  *Check:* `test/cylinder-under.test.ts` and `test/e2e/round-face.test.ts`.
- **AC3 — Strips belong to the wall.** On `twelve-flats`, `narrow-flat` and `pen-holder`, the area holds
  every strip of the wall. On the first two, a 1 mm inlay across the strips is at least 0.98 mm deep
  everywhere on them.
  *Check:* `test/cylinder-pick.test.ts`, `test/cylinder-under.test.ts`.
- **AC4 — The click decides.** Clicking a strip that is in the wall gives the wall, and the list holds that
  strip. Clicking the wide flat of `d-shaft` gives the flat. Clicking a wall that is in the list already
  activates it and adds nothing.
  *Check:* `test/cylinder-pick.test.ts`, `test/e2e/round-face.test.ts`.
- **AC5 — Undo.** One Undo removes a new round face and one Redo brings it back with the same area.
  Changing, adding or deleting artwork never changes a face's area.
  *Check:* `test/workspace.test.ts`, `test/e2e/round-face.test.ts`.
- **AC6 — Refusals.** `cone`, `sphere`, `hex-bar` and the inside of `cup` never give a round face. On every
  test part, a round face given for anything else fits its round wall to 0.011 mm. A wall the wrapping code
  cannot lay out is refused. Where nothing is added, the message is an error, the face list and Undo are
  unchanged, and the button adds the strip a click adds today.
  *Check:* `test/cylinder-pick.test.ts`, `test/e2e/round-face.test.ts`.
- **AC7 — Warnings match the bodies.** The faint part of the preview matches what Generate cuts off, to
  0.2 mm², at 49 or more positions on 7 or more parts. The loss in the "thinner" note is within 0.05 mm of
  the generated body, and the note is absent when no point loses more than 0.1 mm. A pocket deeper than a
  cup's wall gives today's cut-through warning.
  *Check:* `test/cylinder-under.test.ts`, `test/wall.test.ts`, `test/e2e/status.test.ts`.
- **AC8 — Placing.** On an 80 mm wall, X = 31.4 puts artwork 45° round to within 0.1°, in the preview and in
  the 3MF, and half of "once round" puts it exactly opposite. Typed X and Y, arrow keys, dragging, a corner,
  an edge, rotation, Centre, Reset and Fit each give the same numbers as on a flat face. Handles round the
  back cannot be pressed. Import and Fit stay within a third of the way round. Artwork wider than once
  round, raised or too deep makes Generate refuse by name, with nothing to export.
  *Check:* `test/e2e/round-face.test.ts`, `test/cylinder-wrap.test.ts`.
- **AC9 — Speed.** On a generated wall of 100,000 triangles, the first click finds the wall in under 1 s and
  later ones in under 0.3 s. On the 449 downloads, no first click takes over 1.5 s and no later one over
  0.3 s.
  *Check:* `test/cylinder-pick.test.ts` for the generated wall; the downloads by a script, with its result in
  PR 2.
- **AC10 — Saved work.** A project with a round and a flat face reopens with the same area and placement,
  exports the same bodies, and saves again byte for byte. So does a draft. With the search replaced by one
  that answers differently, the saved area does not change. Projects from every older version give the same
  bodies as before, including one with a strip on a curved wall. With `ROUND_FACES` off, a saved round face
  still opens, edits and exports.
  *Check:* `test/project.test.ts`, `test/recovery.test.ts`, `test/e2e/persistence.test.ts`.
- **AC11 — Flat stays flat.** Every flat click on the test parts gives the same triangles as before, except
  the strips AC3 takes in, slivers up to 0.2 mm wide, which are refused, and 5 triangles of `steep-cut` that
  touch the wall. The test lists each exception. No side 5 mm or wider of `rounded-corners`, or of generated
  boxes with rounded corners, gives a round face. One drawing on one flat face takes no extra step, and the
  existing browser tests for it pass **unedited**. On a body with a round and a flat face, all bodies are
  closed, the volumes of the part and its inlays add up to the model to 0.01%, and no pair overlaps.
  *Check:* `test/cylinder-pick.test.ts`, `test/export-regression.test.ts`, and the `multi-face`, `generate`,
  `placement-size` and `orientation-handles` browser tests.
- **AC12 — Both sizes.** At 390×844 by touch and at 1280×720 by mouse: add a wall, place, drag, resize,
  generate. On the phone size the strip button is at least 44 px high.
  *Check:* `test/e2e/round-face.test.ts`.
- **AC13 — A first-time maker.** Someone, or a play-review walker given only the goal, puts a logo on the
  side of a mug and exports it without help.
  *Check:* a new `round-wall` scenario in `.agents/play-profile.md`, run on PR 5. It is not in CI.

## Pull requests

The two parts proved only in prototypes come first. **If either fails, the work stops there**, and what has
landed is unused code that can be reverted by itself. Each PR is one worker's job. PRs 1 and 2 do not depend
on each other; the rest start after the one before.

| PR | Content | Ends with | Still off |
|---|---|---|---|
| **1. Proof: what is under the artwork** | `unrollCylinder` takes the list. A check gives the part that falls outside and the depth lost, before Generate. Lists come from `truth.json`, so no search is needed. Core only. | AC2 and AC3 for the cut, AC7 for the numbers | Everything. Nothing calls it. |
| **2. Proof: the search** | The kept parts of PR 87, the new search and its three answers. Core only. | AC1, AC3, AC4, AC6 and AC11 for the answers, AC9 | Everything. No click reaches it. |
| **3. Saved, generated, exported** | Round faces in the project, the next version, its migration, the ADR. Generate and Export with round and flat faces on one body. The cut-through and "thinner" warnings. `ROUND_FACES`, off. | AC5, AC10, AC11 | Clicking. Only tests can add a round face. |
| **4. Clicking and seeing** | The click, tint, card, refusal and button, the preview on the wall, typed placement, Fit | AC1, AC2, AC4 and AC6 in the app, AC8 except pointer actions | The feature for makers: artwork cannot be dragged yet |
| **5. Dragging, then on** | Dragging and handles on the wall, touch, Help and README, the play-review scenario. Last commit: `ROUND_FACES` on. | AC8, AC12, AC13 | Nothing |

**What counts as failing:**

- **PR 1:** the cut-off part differs from the generated bodies by more than 0.2 mm² at any tested position, or
  the depth lost is out by more than 0.05 mm. A first measurement is encouraging. On ten walls where nothing
  was cut off, no inlay was more than 0.013 mm thinner than the worst facet of the whole wall predicts. What
  is not tried is the figure for only the facets **under the artwork**.
- **PR 2:** fewer than 750 of the 800 downloaded clicks answered, a wrong area on more than the 3 known walls,
  more than 130 of the 1,694 large flats refused, or AC9 missed. The downloaded files are not ours to commit,
  so their ids and the script are, and the result goes in the PR.

**PRs 3 to 5 go to `staging` in one batch.** A batch with PR 3 alone would give makers a format change with
nothing in it.

## Seams touched

- `src/core/cylinder-wall.ts` (the list), `cylinder-wrap.ts` (one message), new `cylinder-pick.ts` and
  `cylinder-under.ts`.
- `src/core/workspace.ts`: `createFace`, `importArtwork` (first size), `restoreWorkspace`, `generateBodies`.
  `src/core/project.ts`: the version, its migration and `ProjectFace`.
- `src/app/export.ts`: `output()` cuts every inlay from the model today. With a round face it starts from the
  wrapped body.
- `src/app/main.ts`: `pickFace` handles three answers. `renderPreview` and `wallWarnings` use the face's own
  shape.
- `src/app/viewport.ts`: `setFace`, `setHandles`, the outlines and the pointer code assume one plane. **This is
  the largest piece of work.**
- Specs that change the same screens: [0051](0051-selected-groups.md) (selected groups), merged, and
  [0048](0048-correct-readers.md), 0049 (edit text) and 0050 (swap a drawing), being built now. All work in
  face millimetres, so they carry over. PRs 4 and 5 must test selected groups on a round face.

## Non-goals

- Tapered and domed walls, ovals, holes and raised artwork.
- Editing the area, or joining two walls into one face.
- Finding a round wall in a project that was saved with a strip.
- A hover preview of the whole wall.

## Risks

- **The 3D view (largest).** Handles, outlines and dragging have only ever been flat. It comes last, so a
  problem there leaves the feature off and nothing for makers to lose.
- **A wrong area cannot be corrected.** Accepted for the first version, because it is visible and Undo works.
  The cuts table says what would bring the editor back.
- **Limits tuned on the parts they were tested on.** The one-flat rule came last and was tried on the same
  downloads as the rest. PR 2 must also run on downloads that were not used to set any limit.
- **Flat and round pockets on one body.** Wrapped bodies fit because both sides keep the same triangles.
  Cutting flat pockets afterwards must not disturb that. It has not been tried, and AC11 tests it.

## For the panel to decide

1. **An Around (°) field?** Recommended: **no, not in the first version.** It would be a third number for the
   same position. "Opposite the handle" is the one job it does better, and half of "once round" does that too.
   It can be added later without a format change.
2. **May an oval be wrapped as if it were round?** Recommended: **yes, as a listed fault.** It is rare on a true
   oval, and the piece it gives is round to 0.011 mm. Many ovals are drawn as joined round arcs, and there
   each arc is a real round wall. Stricter limits would refuse real walls, which is what held PR 87 back.
