# 0052 — Put artwork on a round wall

**Status:** approved, and stopped at PR 2 for a decision. PR 1 of 5, the cut, is built. PR 2, the search, is built but
[missed its limits](#what-pr-2-measured) on parts it had not seen. Neither is reachable from the app. ·
**Extends:** [0003](0003-project-file.md) ·
**Changes:** [0047](0047-wrap-onto-cylinder.md) (which artwork keeps shared material) ·
**Would replace:** spec 0046 on [PR 87](https://github.com/lowside/inlayr/pull/87), which is not merged ·
**Touches:** [0037](0037-printability-hints.md), [0040](0040-local-recovery.md),
[0041](0041-action-bar-status-centre.md)

**Charter:** the "round walls first" goal, and principles 1 (simple jobs stay simple), 3 (geometry is right),
4 (older projects) and 5 (say what happened). Sensitive three times over: curved faces, the project format,
and more than three pull requests.

## Story

As a maker, I want to click the side of a mug, add my logo, drag it where I want it and generate, the same way
I do on a flat face.

## Recommendation

One click on a round wall adds the **whole wall** as a face, tinted green. Everything after that works as it
does on a flat face, in millimetres along the surface. There is no accept step and no setting for the area.
Undo removes it. First version: the outside of straight round walls, inlaid artwork only.

Four things are fixed: a flat face stays as easy as today, what is tinted is what is cut, a refusal never
reports success, and older projects open unchanged.

## What happens today

A click on a curved wall adds one flat strip, 2 or 3 mm wide, and reports success. Artwork on it is cut off at
the strip's edges. Cutting round a wall already works (spec 0047), but nothing in the app calls it.

## Evidence

From throwaway prototypes run in Node, and clickable mock-ups for the screens. **None of this table is product
code, and nobody has used this on a real part.** The built search is [measured below](#what-pr-2-measured).

| Question | Measured |
|---|---|
| Does one click find the wall? | 68 downloaded round walls, 800 clicks. The search answered 763 and missed 2 walls. PR 87 answered 577 and missed 19. |
| Is the area right? | 690 of the 763 exactly. The rest are under [Known faults](#known-faults). |
| Does a flat face stay flat? | Not always. This table first said that no click read a flat face as round, which was wrong: PR 2 found flats cut in two by a slot or a thin strip that did, on these 449 downloads and on new ones. Of 1,694 clicks on larger flats, the 3 mm rule [below](#the-click) refused 20. |
| Do strips cut properly as part of the wall? | Yes, where the artwork folds along the model's own facets. Elsewhere it is thinner by up to the depth of the strip: at most 0.17 mm on 73 downloaded walls, and over 0.1 mm on 1 of them. |
| Can the cut-off part be known before Generate? | It agreed with the generated bodies at all 49 positions tried on 7 parts, with volume within 1.7%, in 6 ms or less. |
| Do round and flat pockets fit on one body? | Yes, in 9 cases on 3 cylinders. |
| How long does a click take? | On the 449 downloads, 1.2 s at worst for the first and 0.15 s after that. |

### What PR 2 measured

The search was changed three times after its first measurement, each time because a flat face or a cone read as
round. It was then frozen, and run once on 450 downloads that had played no part in it. **It missed two limits
there, and the work stopped.** The search was not changed after that.

| | Limit | Known, 449 parts | First new set, 450 | Last new set, 450 |
|---|---|---|---|---|
| Clicks on round walls answered | 750 of 800; 90% on new parts | 763 of 800 | 482 of 516, 93.4% | **570 of 636, 89.6%** |
| Walls, and walls never found | | 68, 2 | 43, 2 | 53, 3 |
| Exactly the wall | | 690 | 370 | 472 |
| Under 90% of the wall | | 21 | 32 | 44 |
| Walls with extra area | the 3 known | 3 | 7 | 4 |
| Flats 5 mm or wider refused | 0 | 0 of 1,765 | 0 of 1,955 | **1 of 2,020** |
| Flats 5 mm or wider read as round | 0 | 0 | 0 | 0 |
| Larger flats refused, over 100 mm² | 25 of 1,694 | 18 of 1,677 | 9 of 1,817 | 18 of 1,925 |
| Slowest first click | 1.5 s | 0.76 to 1.0 s | 0.45 s | 0.64 s |
| Slowest later click | 0.3 s | **0.34 to 0.51 s** | 0.20 s | 0.07 s |

A click on a real wall of even facets 5 mm or wider does not count as a flat read as round: 6, 7 and 1 of them.
The first new set led to the first of the three changes, so only the last one is proof. What failed:

- **Too many clicks unanswered.** Of the 66, 56 are lost to one check: that a small area holds 85% of the smooth
  surface round the click. It keeps cones from reading as round. Of 53 of those clicks looked at, the area it
  turned away was exactly the wall on 32, and part of the wall or more than it on 21. Applying the check to
  every small area, the second change, cost 10 of the 56. Without that change 580 would be answered, 91.2%.
- **A flat refused.** A flat ring of 341 mm² on part 42186 is held together by triangles too thin to tell which
  way they face. Today's click goes through them. The search does not, and sees one narrow piece of the ring.
- **A slow click.** One later click on part 940414, of 1.2 million triangles, takes 0.34 to 0.51 s. The same 85%
  check walks a very large smooth surface there. It was as slow before the three changes.
- **The wide-flat rule on a round wall.** On part 52409 the wall has facets from 0.9 to 8.8 mm wide, and 4 of 12
  clicks landed on wide ones and gave a flat. [When the work stops](#pull-requests) says to drop the rule then.
  That is not done, because the search was frozen.

The generated wall of 100,000 triangles meets AC9: 0.12 s for the first click, 0.08 to 0.12 s for later ones and
0.13 s to lay out.

**Where extra area is taken, it is as round as the wall.** On all 14 such walls, no extra piece lies further
inside the curve than the wall's own facets do, 0.17 mm at most. The "shallower" note covers it like the
rest of the wall: it shows on the 3 walls where a facet costs more than 0.1 mm, and two more follow their facets
and lose no depth. So the maker gets more surface than expected, not a bad cut.

## The click

| The click lands on | Result |
|---|---|
| A face already in the list | That face becomes active, as today |
| A flat face | A flat face, as today |
| The round part of a straight round wall, outside | The whole wall as one face, flat strips included |
| A wide flat on that wall, such as a grip flat on a knob | That flat alone, as today |
| A curved spot not in such a wall | The flat piece, as today; no face and one message only for a strip narrower than 3 mm |

**No wall found.** The click adds the flat face it adds today, with no message. It is refused only when that
piece is narrower than 3 mm, runs gently into a neighbour, and is not more than four times as large as its
largest such neighbour. A wall that the wrapping code cannot lay out counts as no wall.

**Wide flats.** A click on a flat at least 5 mm wide, and more than twice as wide as the middle (median) facet
of the wall, adds that flat alone. This holds when the wall is already in the list. Both can be listed, and a
click on the flat then means the flat. The 5 mm matters: some downloaded walls have uneven facets, and on 12 of
the 158 areas the prototype found, some facets were over twice as wide as the rest, up to 4.1 mm. No downloaded
round wall had a true flat on it, so PR 2 tests the rule itself. If it does not hold up, every click on the wall
takes the whole wall, and one Undo removes it.

**What is never a wall.** A flat that takes up more than about 30° of the way round, 21 mm on an 80 mm wall, is
not part of the wall. Nor is an area a round wall if:

- **A single flat makes up more than half of it.** Otherwise the side of a box with rounded edges reads as one.
  Pieces of one flat count together, also with a slot or a strip between them.
- **It has fewer than four strips facing different ways.** This number is fixed. Three strips cannot prove a
  wall: a side of a box and the one facet on each side of it always fit a cylinder exactly. The cost is that a
  real round piece made of only three strips is not found. None turned up in 10,717 clicks.
- **It reaches no more than 30° round and holds under 85% of the smooth surface round the click.** A few facets
  of a cone fit a tilted cylinder. The cost is that some real walls are missed, as [measured](#what-pr-2-measured).

```ts
type WallAnswer =
  | { kind: 'round'; surface: CylinderSurface; triangles: number[] }
  | { kind: 'flat' }      // add a flat face as today
  | { kind: 'refused' };
```

**One list everywhere.** The tint, the wrapping, the project file and the export all use the search's
`triangles`, which always holds the clicked one. Slivers on the wall that rounding has turned away from it are left
off, because they cannot be laid out; they are too thin to see. `unrollCylinder` takes the list, as a `RoundWall`, in place
of its own search, which on a cup used 552 triangles where the wall has 178.

## Screens and wording

| When | Text | Where |
|---|---|---|
| Wall added | "Added Face 1, a round wall 80 mm across. Load an SVG or type text for it." | Status, as for a flat face |
| On the face's card | "Round wall · 80 mm across · 251.3 mm all the way round" | Where the card names the body today |
| Refused | "Artwork cannot wrap round this surface yet. No face was added." | Status, as an error |
| Inlay thinner by more than 0.1 mm | "Band comes out up to 0.2 mm shallower than its 0.6 mm on part of Face 1, where the wall has a flat spot." | With today's cut-through warnings. Warns only. |

**Prompts and Help** mention round walls only while `ROUND_FACES` is on, so they change in PR 5:

- "Click a flat face to add it", "…on the model first" and "…on the model to add it" say "a face or a round
  wall" in place of "a flat face".
- Help says "Click a flat face or the side of a round part", and "A wall with more than about 600 flat sides
  is not found; export it coarser."
- The welcome says "into a flat face or round wall".

Artwork past the edge of the wall is drawn faint, and after Generate today's "trimmed" and "Not on the face,
so left out" messages name it. Cutting through a thin cup wall gives today's warning. **Clip to owning body**
is not offered on a round face, which always cuts the body it is on. Hover still tints one strip.

## Placing artwork

X runs round the wall and Y along it, in millimetres on the surface. X = 0 is the middle of the facet that was
clicked, and Y = 0 the middle of the wall's height.

| Action | On a round wall |
|---|---|
| Drag the artwork | It follows the pointer along the surface. Off the side of the part, it stays at the last spot. |
| Corner, edge and rotation handles | Drawn along the wall. Those round the back are hidden and cannot be pressed. |
| X, Y, size, rotation, arrow keys, Centre, Reset, copying a layout | Unchanged |
| Fit, and the first size of new artwork | The wall's height or **a third of the way round**, whichever is smaller. Height alone would send a wide logo 305° round a mug. |
| Reach the back | Turn the view, then drag again. Or type X: half of the "all the way round" figure is exactly opposite. |

**Dragging must keep up with the pointer.** Today's drag slides a flat picture, which cannot follow a wall,
and one full wrap took 33 to 395 ms, too slow for each frame. So a drag moves only the drawing along the wall
and works out no cut.

**One place knows the shape.** A face says where an X and Y is in the model, and which X and Y is under the
pointer. Dragging, handles, outlines and the preview ask it, and hold no round-wall code of their own.

## Generate and Export

- **One call per wall.** All artwork on a round face goes through `wrapInlay` together, because neighbours
  share an edge exactly only then. Flat pockets on the same body are cut from the body it returns, and Export
  writes that same body.
- **The later drawing wins.** Where two artworks share material, the one later in the drawing order keeps it,
  at every depth they share, so it looks as it does on a flat face. Base layers stay under their own artwork.
  Before PR 1 the one nearer the skin won, or the first in the list when both started level, and a letter
  drawn on a disc got no body.
- **Two faces.** Artwork on two faces that share material gives today's overlap warning, naming both. The
  check must look at what each face takes from the uncut model, because a second wall cut from an already cut
  body would lose the shared material with no message.
- **Generate refuses, and names the artwork,** when it is wider than all the way round, too deep for the wall,
  or raised: "Band is raised. Only inlaid artwork can wrap round a wall. Set Depth below 0." A refusal leaves
  nothing to export, as today.

## Project file

```ts
interface ProjectFace {
  triangle: number;                 // as today: the clicked triangle
  wall?: { axisPoint: Vec3; axisDir: Vec3; radius: number; area: number[] };
  /* … */
}
```

- `wall` is absent on a flat face. `area` is the triangle list as pairs: first triangle, then how many follow
  in a row. Wall numbers are stored in full, because rounding them to six decimals changed the inlay slightly.
- **The version goes up by one, to the next free number when this is built.** `next` is at 14, and
  [0048](0048-correct-readers.md) is taking the next one, perhaps two.
- **The migration changes nothing but the number.** Older projects hold only flat faces, and open and export
  the same. A face that was one strip of a curved wall stays that strip.
- **The area is stored, not searched for again,** so a better search later cannot move artwork in saved work.
- An `area` that leaves out the clicked triangle or points outside the model is refused, as other damaged
  project files are. Earlier builds refuse the new version and say so, as they do now.
- A new ADR records that the area is stored and that a wall includes its strips.

## Left out of the first version

- **Correcting a wrong area,** or marking doubtful strips. The maker can only undo it or work round it.
- **An Around (°) field.** "Opposite" is typed in millimetres, or dragged.
- **A reason for each refusal,** and a way to add the refused strip.
- **A background search,** unless real parts turn up where a click takes over 2 seconds.
- Tapered and domed walls, holes, raised artwork, joining two walls into one face, a hover preview of the
  whole wall, and finding a round wall in a project saved with a strip.

## The simpler option rejected

**Keep the flat strip, and add a warning.** That is one message and no format change, but it cannot make what
the maker came for: a strip is 2 or 3 mm wide.

## Known faults

Nothing marks a wrong area, because the mesh does not hold enough to tell. The tint shows what was taken, and
the cut matches the tint.

| Case | How often | What the maker gets |
|---|---|---|
| **A narrow flat refused** | 20 of 1,694 clicks on larger downloaded flats, all strips narrower than 3 mm | The refusal |
| **A flat ring or plate held together by very thin triangles** | 1 of 2,020 clicks on wide flats of new downloads | The refusal, where today gives the flat |
| **A real wall not found** | 7 of 164 walls on the three sets, and some clicks on others | The refusal, or one flat facet as today |
| **A short arc beside flats** | 36 triangles of `six-flats`, and a real 15° arc on part 67929 | The refusal, or one flat facet as today |
| **Uneven bars with one large bevel at each corner** | 4 of 27,293 sides of random shapes with 3 to 8 sides | A false round wall: corners up to 1 mm inside the curve |
| **Regular bars of 7 or 8 sides with even bevels** | 51 of the same 27,293 sides | A round wall. This is true, not a fault: all 14 or 16 sides lie on one cylinder. |
| **A curved surface with wide facets** | Coarse models | One flat facet with no message, as today |
| **Part of a wall, or a little more than it** | Part: 97 of 1,815 clicks on the three sets. More: 14 of 164 walls | Under 90% of the wall, or 3 to 45% extra, all of it [as round as the wall](#what-pr-2-measured) |
| **An oval wrapped as if it were round** | A true oval, 30 × 22 mm, on 1 of 80 clicks. One made of round arcs, on nearly every click | A band that fits to 0.011 mm, or the one arc that was clicked |
| **A slight taper or barrel** | On test parts: a cone of 0.95° on 28 of 80 clicks, a slight draft on 49 of 60, a barrel on 4 of 80 | A round piece of it, often only a band, that fits to 0.011 mm |
| **The rounded edge of a mug handle** | 24 of 960 clicks on rounded edges | A small area that is not the wall |
| **A wall of more than about 600 facets round** | No download had one | The refusal. Help says to export it coarser. The limit is for triangles that point up and down in turn; where each facet is a plain rectangle it is about 1,200. |
| **A very large wall** | No download had one | The page stands still: at 1 million triangles, 1.9 s to find the wall and 3.1 s to lay it out, and the layout again on opening the project |

## Backing out

Before release, revert the pull requests in `next`. After release, **do not redeploy an older build**: it
would refuse projects saved since. Turn off one constant, `ROUND_FACES`: new clicks give a flat strip again
and the prompts go back, while projects that have a round face still open, edit and export. The same constant
keeps the feature off until PR 5.

## Acceptance criteria

`pick` is `test/cylinder-pick.test.ts`, `under` is `test/cylinder-under.test.ts`, `wrap` is
`test/cylinder-wrap.test.ts` and `round-face` is `test/e2e/round-face.test.ts`.

- **AC1 — One click.** One click on the wall of `cylinder`, `cup`, `cup-tilted` and `mug` adds the whole wall,
  with the width across right to 0.1 mm. *Check:* `pick`, `round-face`.
- **AC2 — Tinted is cut.** The triangles tinted, stored and wrapped are the same list, and a pretend answer
  with one triangle fewer changes all three. On ten parts, a drawing that covers the wall is cut everywhere in
  the tint, and nowhere outside it beyond the wrapping code's 0.01 mm trim margin. *Check:* `under`,
  `round-face`.
- **AC3 — Strips belong to the wall.** On `twelve-flats`, `narrow-flat` and `pen-holder`, the area holds every
  strip of the wall. On the first two, a 1 mm inlay across the strips is at least 0.98 mm deep everywhere on
  them. *Check:* `pick`, `under`.
- **AC4 — The click decides.** Clicking a wide flat on `twelve-flats` gives the flat, also when the wall is
  listed; clicking the round part gives the wall with every strip. Clicking the wide flat of `d-shaft` gives
  the flat. Clicking the round part of a listed wall activates it and adds nothing. *Check:* `pick`,
  `round-face`.
- **AC5 — Undo.** One Undo removes a new round face and one Redo brings it back with the same area. Changing,
  adding or deleting artwork never changes a face's area. *Check:* `test/workspace.test.ts`, `round-face`.
- **AC6 — Refusals.** `cone`, `sphere`, `hex-bar` and the inside of `cup` never give a round face, nor does a
  wall the wrapping code cannot lay out. On every test part, a round face given for anything else fits its
  round wall to 0.011 mm. A generated 80 mm wall of 600 facets round is found, and one of 700 is refused, not
  read as flat. A refusal shows the message as an error and leaves the face list and Undo unchanged. *Check:*
  `pick`, `round-face`.
- **AC7 — Warnings match the bodies.** The faint part of the preview matches what Generate cuts off, to
  0.2 mm², at 49 or more positions on 7 or more parts. The loss in the "shallower" note is within 0.05 mm of
  the generated body, and the note is absent when no point loses more than 0.1 mm. A pocket deeper than a
  cup's wall gives today's cut-through warning. *Check:* `under`, `test/wall.test.ts`,
  `test/e2e/status.test.ts`.
- **AC8 — Placing.** On an 80 mm wall, X = 31.4 puts artwork 45° round to within 0.1°, in the preview and in
  the 3MF, and half of "all the way round" puts it exactly opposite. Typed X and Y, arrow keys, dragging, a
  corner, an edge, rotation, Centre, Reset and Fit each give the same numbers as on a flat face. Dragging
  across the back does not jump, and the preview keeps up with the pointer. Handles round the back cannot be
  pressed. Import and Fit stay within a third of the way round. Artwork too wide, raised or too deep makes
  Generate refuse by name, with nothing to export. *Check:* `round-face`, `wrap`.
- **AC9 — Speed.** On a generated wall of 100,000 triangles, the first click finds the wall in under 1 s and
  later ones in under 0.3 s. Laying it out, drawing the preview and reopening the project each take under 1 s,
  which is a target. PR 1 timed the core work for these in Chromium: 0.17 s to lay out, 0.2 s for the first
  check of a drawing and 0.02 s for each one after it, and 0.53 s to reopen, all at worst. Drawing on the
  screen is not in those figures. On the 449 downloads, no first search takes over 1.5 s and no later one over
  0.3 s. *Check:* `pick` and `round-face` for the generated wall; the downloads by a script, with its result in
  PR 2.
- **AC10 — Saved work.** A project with a round and a flat face reopens with the same area and placement,
  exports the same bodies, and saves again byte for byte. So does a draft. With the search replaced by one
  that answers differently, the saved area does not change. Projects from every older version give the same
  bodies as before, including one with a strip on a curved wall. With `ROUND_FACES` off, a saved round face
  still opens, edits and exports. *Check:* `test/project.test.ts`, `test/recovery.test.ts`,
  `test/e2e/persistence.test.ts`.
- **AC11 — Flat stays flat.** Every flat click on the test parts gives the same triangles as before, except
  strips that belong to a wall under AC3 and AC4, strips refused under the 3 mm rule, and 5 triangles of
  `steep-cut` that touch the wall. The test lists each one. No flat face 5 mm or wider is refused or read as
  round, on the test parts and on generated boxes with rounded corners. The facets and flats of a real round
  wall do not count as flat faces here. One drawing on one flat face takes no extra step, and the existing
  browser tests for it change only where they quote a prompt. On a body with a round and a flat face, all
  bodies are closed, the volumes of the part and its inlays add up to the model to 0.01%, and nothing
  overlaps. Where artwork on a round and a flat face, or on two round walls, does share material, the overlap
  warning names both. *Check:* `pick`, `test/export-regression.test.ts`, and the `multi-face`, `generate`,
  `placement-size` and `orientation-handles` browser tests.
- **AC12 — Both sizes.** At 390×844 by touch and at 1280×720 by mouse: add a wall, place, drag, resize,
  generate. *Check:* `round-face`.
- **AC13 — A first-time maker.** Someone, or a play-review walker given only the goal, puts a logo and a typed
  name on the side of a mug and exports it without help. *Check:* a new `round-wall` scenario in
  `.agents/play-profile.md`, run on PR 5. It is not in CI.
- **AC14 — The later drawing is on top.** A white star on a dark disc, at equal and different depths, comes
  out whole on a round wall, and is on top in the preview, the generated view and the 3MF. *Check:* `wrap`,
  `round-face`.

## Pull requests

The two parts proved only in prototypes come first. They can be built side by side, but PR 2 merges second,
because its layout check hands its list to `unrollCylinder`. The rest go in order.

| PR | Content | Ends with |
|---|---|---|
| **1. Proof: the cut** | `unrollCylinder` takes the list. The later drawing wins, with spec 0047 updated. A check gives the part that falls outside and the depth lost, before Generate. Lists come from `truth.json`, so no search is needed. Core only. | AC2, AC3 and AC14 for the cut, AC7 for the numbers |
| **2. Proof: the search** | The new search and its three answers, with the fitting helpers and test parts of PR 87. Core only. | AC1, AC3, AC4, AC6 and AC11 for the answers, AC9 for the search and layout |
| **3. Saved, generated, exported** | Round faces in the project, the next version, its migration, the ADR. Generate and Export with round and flat faces on one body. The overlap, cut-through and "shallower" warnings. | AC5, AC10, AC11 |
| **4. Clicking and seeing** | The click, tint, card, refusal, the preview on the wall, typed placement, Fit | AC1, AC2, AC4, AC6 and AC14 in the app, AC9, AC8 except pointer actions |
| **5. Dragging, then on** | Dragging, then handles as a separate commit, touch, prompts, Help and README, the play-review scenario. Last commit: `ROUND_FACES` on. | AC8, AC12, AC13 |

`ROUND_FACES` stays off until the last commit of PR 5. PR 87 is closed, not merged, once PR 2 has taken its
parts; its rules for declining and spec 0046 are replaced.

**When the work stops:**

- **PR 1:** if AC2, AC3 or AC14 fails for the cut, the work stops. If only the AC7 numbers fail, the work
  continues: the note uses the worst facet of the whole wall, the faint drawing is dropped, and AC7 changes to
  match.
- **PR 2:** the work stops on any of these:
  - Fewer than 750 of the 800 downloaded clicks answered, or a wrong area on more than the 3 known walls.
  - Any flat face 5 mm or wider refused or read as round (as AC11 counts them), or more than 25 of the 1,694
    larger flats refused.
  - On at least 30 round walls not used to set any limit, fewer than 90% of clicks answered, or any flat face
    5 mm or wider refused or read as round.
  - AC9 missed for the search or the layout.
- **PR 2, wide flats.** If a click on a wide flat of `twelve-flats` gives the wall, or a click on a downloaded
  round wall gives a flat because of that rule, the rule is dropped for the [fallback](#the-click), AC4
  changes to match, and the work continues.
- **PR 3:** if a body with a round and a flat face is not closed, or overlaps where the artworks do not,
  Generate refuses that mix by name and the work continues.
- **PR 5:** if handles on the wall do not pass AC8, they are not shown on a round face, and size and rotation
  are typed. If dragging does not pass, `ROUND_FACES` stays off.

The downloaded files are not ours to commit, so their ids and the script are, and the results go in PR 2.

**PRs 3 to 5 go to `staging` in one batch.** A batch with PR 3 alone would give makers a format change with
nothing in it.

## Seams and risks

- **The 3D view is the largest piece of work and the largest risk.** In `src/app/viewport.ts`, `setFace`,
  `setHandles`, the outlines and the pointer code assume one plane. It comes last, so a problem there leaves
  the feature off and nothing for makers to lose.
- `src/core/cylinder-wall.ts` takes the list, and `claim` in `cylinder-wrap.ts` decides who keeps shared
  material. New: `cylinder-pick.ts` and `cylinder-under.ts`.
- `src/core/workspace.ts` makes, restores and generates faces, and `faceAt` must not let a listed wall answer
  for a wide flat in it. `src/core/project.ts` holds the version and its migration.
- `output()` in `src/app/export.ts` cuts every inlay from the model today. With a round face it starts from
  the wrapped body.
- The prompts, Help and welcome are in `src/app/main.ts`, `src/app/template.ts` and `src/worker/site-text.ts`.
- Specs [0048](0048-correct-readers.md), 0049, 0050 and [0051](0051-selected-groups.md) change the same
  screens. PRs 4 and 5 must test selected groups on a round face.
