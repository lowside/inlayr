# 0051 — Move and size selected groups together

**Status:** approved by the panel. PR 0, the existing faults, and PR 1, moving and sizing groups together, are built. PR 2, Select in Files, is not. ·
**Issue:** [#133](https://github.com/lowside/inlayr/issues/133) ·
**Needs first:** [#128](https://github.com/lowside/inlayr/issues/128), fixed by PR #134 ·
**Changes:** [0011](0011-hover-and-selection.md), [0036](0036-physical-placement.md),
[0014](0014-copy-paste-mirror-layout.md) (mirror), ADR-0020, ADR-0022 and ADR-0037 (wording)

**Charter:** sensitive, because it changes what dragging and typing do for work people already do.
The project format does not change.

## Story

As a maker placing a multi-colour logo and a name on one face, I want to move, turn and size the whole
logo as one piece, without moving the name and without the logo coming apart.

## Recommendation

**The Placement choice "Active group" becomes "Selected groups".** One selected group works as today.
With two or more, one box surrounds them, and every Placement action acts on them as one piece.
A later PR adds **Select** beside each drawing in Files, which selects all of its groups at once.

**X and Y show the active group's own position.** The approved idea said the centre of the selection's
box. All three reviewers agreed to this change. The reasons and the cost are in
[One meaning for X and Y](#one-meaning-for-x-and-y).

## What happens today

Measured in the app on PR #134's branch: a three-colour cup (Body, Lid, Drop) and the text ANNA on a
75 × 35 mm badge, with **Active group** chosen.

| Action | Result today |
|---|---|
| Select Body and Lid, double Width | Only Body grows |
| Then drag Lid | Only Lid moves, and Body is no longer selected |
| ⇧-click Lid on the model while Body is active | Nothing is left selected (a bug: the press selects Lid, the release removes it) |
| Click Drop with a 3-pixel slip of the hand | Drop moves 0.46 mm and an undo step is added |
| Type 90° for Lid alone | Lid turns about the centre of the drawing, not about the centre of the ring, so it jumps |

**All groups** keeps the logo together, but moves ANNA too.

## Options compared

| Option | Good | Bad |
|---|---|---|
| **A. Act on the selected groups (recommended)** | One rule for every control; works for any mix of drawing and text; the one-group job is the same | Changes what a multi-selection does |
| **B. Always move the whole drawing when one colour is dragged** (the simpler option) | No selecting at all | Nobody could move one colour alone, which works today; does nothing for a logo plus its text |
| C. Merge the colours into one group | No new behaviour | One group prints in one colour |
| D. Align buttons | Small | Only helps one job; aligning colours one by one pulls a logo apart |

## What the user sees

![Three groups selected, prototype at 1280 × 720](../screenshots/0051-prototype-selected-groups-1280x720.png)

Prototype pictures. Sizes and spacing are not final.
[The same at 390 × 844](../screenshots/0051-prototype-selected-groups-390x844.png).

### Placement panel

| Part | One group selected | Two or more selected |
|---|---|---|
| Choice | **Selected groups** | the same |
| Heading | "· Body" | "· 3 groups" |
| Line under the choice, always there | "Placement edits Body only. ⇧-click another group to move several together." | "3 groups move, turn and resize together. X, Y and Rotation are those of Body." |
| X, Y, Rotation | as today, tag "Body" | tag "Body"; a change moves or turns all |
| Scale X, Scale Y | as today | empty and off, tag "use Width" |
| Width, Height | that group | the box round the selection, measured along the active group's axes; the same selection can show other sizes when another group is active |
| Lock aspect ratio | as today | shown on, and cannot be changed; the tooltip says "Several groups keep their proportions." |
| Depth | tag "Body" | tag "**Body only**"; still edits one group |
| Reset, Fit | that group, as today | the whole selection |
| Centre | puts the group's **position** at 0, 0, as today, not the centre of its box | puts the centre of the box at 0, 0 |

- The line is always there with **Selected groups**, so the fields do not jump when a second group is
  added. It also teaches ⇧-click. On a touch device it leaves out the ⇧-click sentence.
- Group cards: the active card says "Active group · Placement edits the 3 selected groups". The others
  say "Also selected · moves with Body". With **All groups** chosen both stay as they are.
- The default stays **All groups**. Selecting groups by hand does not change the choice.
- The solid, dashed and dotted outlines keep their meaning. The box and handles go round the whole
  selection.

### Press, click and drag

Several groups selected:

| Where the press lands | Drag | Release without moving |
|---|---|---|
| A selected group, even under an unselected one | Moves the whole selection | Selects only the topmost group there |
| An unselected group with no selected one under it | Selects that group and moves it alone, as today | Selects only it |
| An empty gap inside the box | Moves the whole selection (ADR-0022) | As today |
| Any group, with ⇧, ⌘ or Ctrl held | ⇧ keeps the drag to one axis, ⌘ or Ctrl turns, as today | Adds or removes the topmost group |

Rules behind the table:

- A press never replaces the selection on the way to a drag or a click that keeps it. With ⇧ held,
  nothing is selected or removed until the pointer is released or a drag starts. This fixes the
  ⇧-click bug above (PR 0).
- **A press on artwork moves nothing until the pointer has travelled 4 pixels**, the limit that
  already separates a click from a drag. Then the artwork catches up. This applies to one group and
  All groups too. Presses on handles do not change (PR 0).
- With **one** group selected, a press on another group on top of it still takes the one on top.
- Holding still still opens the list of overlapping groups. Choosing a row selects only that group.
- The dotted outline names what a click would select, as it already does in All groups.

### Every control, with several selected

| Control | What it does |
|---|---|
| Drag, arrow keys | Move all by the same distance on the face |
| Ring, ⌘/Ctrl-drag, Rotation field | Turn all about the centre of the box. ⇧ snaps the active group's angle to 15° |
| Corners and edges | Resize all about the centre of the box. The label by the pointer shows Width × Height in the chosen units, not a percentage |
| ⌥/Alt on an edge | Resizes evenly; stretching one way is off |
| Width, Height | Resize all about the centre of the box; the other follows |
| Mouse wheel | Resizes all about the centre of the box; one undo step after the pause, as today |
| Fit | Fills 90% of the face with the box and centres it |
| Centre | Puts the centre of the box on the centre of the face. After Fit it changes nothing |
| **Reset** (button and `R`) | Resets **all** selected groups |

**Reset.** Each group goes back to where it was added, using the rule one group has today
(`resetGroupPlacement`). Colours of one drawing share a starting place, so the drawing comes back whole.
If the drawing's own scale is not known, its selected groups all take the scale of the first of them in
the Groups list. That can happen after reopening any project, because the file does not store that scale
(`readOwnScales`). A drawing and a text may overlap afterwards, as when they were added. The
message is "3 groups are back where they were added."

**Hidden and excluded groups** in the selection move with it but do not count in the box. If every
selected group is hidden or excluded there are no handles, as today; the fields still work and
measure the box round all of them.

**Undo.** Each drag, field edit, wheel gesture, run of arrow keys, Reset, Fit and Centre is one step.
Undo also brings back the selection of that moment. Selecting is not a step. An action that changes
nothing adds none.

### Select in Files (PR 2)

Each drawing in Files gets a **Select** button before **Remove**. It selects every group that holds a
shape from that drawing, and nothing else, and chooses **Selected groups**. The first group in the list
becomes the active one.

- A merged group that also holds other artwork is included, and the message names it.
- With no groups left the button is off, with the reason in its tooltip.
- Touch screens have no ⇧-click, so on a phone without a keyboard this is the only way to select several.

## One meaning for X and Y

**X and Y are the position of the active group on the face, in real units.** This is the same number as
on its card and the same meaning PR #134 gives them. Typing 10 over 4 moves everything selected by 6.

**Rotation is different in one way.** The field shows the active group's **own** angle, as today, while
the card shows that angle combined with the face layout's. On a turned face the two differ. The field
stays as it is. Typing a new angle turns everything selected by the difference.

| Selected | X and Y show | Typing moves |
|---|---|---|
| One group | that group's position (PR #134) | that group |
| Several | the active group's position | all selected, by the difference |
| All groups | the shared position (unchanged) | everything |

**When a second group is added:** X, Y, Rotation and Depth do not change. Width and Height change to the
whole box. Scale X and Y empty and switch off. The heading and the line under the choice change.

"Position" is the point the group was imported around. All colours of one drawing share it: the centre
of the drawing. So for a whole, untouched logo it is also the centre of the box.

**The rejected meaning** was the centre of the box, as in the approved idea.

| | Active group's position (chosen) | Centre of the box |
|---|---|---|
| Agrees with PR #134 and the card | Yes | No, unless one group and All groups change too |
| Numbers when a second group is added | Stay | Jump |
| Numbers when a colour is hidden | Stay | Jump |
| Typing the same X, Y into each colour in turn, as people do today | Keeps the logo together | Pulls it apart |
| After Centre on a logo plus text | May not read 0, 0 | Reads 0, 0 |

The last row is the cost. In the walk, Centre on the cup plus ANNA left X at −10.82. The line above the
fields says whose number it is. All groups can already read something other than 0, 0 after Fit.

## Geometry

All steps are worked out in face millimetres, one group at a time:

1. Work out where the group lies on the face (`effectivePlacement`).
2. Move, turn or resize that about the centre of the box.
3. Turn the result back into the group's own stored numbers (`relativePlacement`).

- **Any face layout is handled exactly.** A group on the face is always a turn and two scales, never a
  slant, even when the layout is stretched one way, turned or mirrored. So step 3 loses nothing.
- **Turning by δ** turns each group's position about the centre and adds δ to its angle.
  Positive is counter-clockwise on the face, also for mirrored groups.
- **Resizing by k** multiplies the distance from the centre and both scales by k. If one group would go
  below the smallest scale (0.1%), k is limited for all, so proportions never break.
- **The box is measured along the active group's own axes**, from the outlines of the visible,
  exported groups (`exportsGroup`). It turns with the artwork, so its size and centre stay fixed
  while turning. An upright box does not: turning 45° and back that way left artwork 4.3 mm off in a
  small test.
- **One group keeps today's movement.** It turns, and resizes by wheel or typing, about its own
  position, not the centre of the ring. That jump is an existing fault and is left alone here.
- **Drawings stay whole later.** Colours that share a placement still share it after any of these steps,
  so a later All groups stretch cannot pull them apart.

Checked with a throwaway script on the real functions. 500 random selections of three groups per layout,
each group with its own turn, uneven scale and, for about a third, a mirror. Each was turned 200 times and back:

| Face layout | Off after turning there and back | Change of box size | Off after saving with 6 decimals |
|---|---|---|---|
| Plain, 80% | under 0.000001 mm | under 0.000001 mm | 0.00001 mm |
| 443%, turned 37°, mirrored | under 0.000001 mm | under 0.000001 mm | 0.00006 mm |
| 443% × 120%, turned 37° | under 0.000001 mm | under 0.000001 mm | 0.00005 mm |
| 200% × 50%, turned, mirrored | under 0.000001 mm | under 0.000001 mm | 0.00003 mm |

### Artwork on copied faces

**Copy and paste** keep both the face layout and each group's placement, so the copy matches. After
that the faces are separate, as today.

**Mirrored copies need a fix.** Paste + Mirror and "apply artwork to face" with a mirror flip the face
layout but not a group's own angle. Spec 0014 lists this as a known limit, because few groups have an
angle of their own. Turning a selection makes it common: in the test, a logo turned 30° landed up to
11.3 mm wrong on the mirrored face.

The fix is to reverse each group's own angle as well. In the same test every point then matched the
mirror image. It goes in its own PR before the rest (PR 0). It changes later mirrored pastes of any group with its own angle: they
become true mirror images. Faces already pasted do not change.

## What changes for someone who moves groups today

- **One group, or All groups:** the same clicks and numbers. Three small differences: the
  new name, the line under it, and a click with a small slip no longer moves artwork.
- **Several selected with Active group chosen:** drags, fields and handles used to act on the first one
  only. Now they act on all of them. To move one, click it first.
- **Mirrored pastes** of a group with its own angle now come out as true mirror images.

**Older projects** open the same. Which groups are selected, and the choice, are not saved, so nothing
starts out as a selection of several.

## Backing out

Revert PR 1, and PR 2 if it is in. Placement edits the first selected group again. No saved file is
affected: the new actions only write the positions, angles and scales that every version already reads.
Work placed with them stays where it is.

The mirror fix and the click fixes are in PR 0, so they stay. Each is its own commit and can be reverted
alone.

## Acceptance criteria

PR 0, existing faults:

- **AC9** — Pressing artwork and moving 3 pixels changes no placement and adds no undo step, with one
  group, several and All groups.
- **AC10** — ⇧-click on the model adds a second group and keeps the first. ⇧-click on it again removes
  it.
- **AC20** — A group with its own angle, pasted with Mirror X or Mirror Y, is the exact mirror image of
  the source within 0.01 mm. The same holds for "apply artwork to face".

PR 1, moving and sizing. "Layouts" means each of these: 443% turned and mirrored; stretched one way and
turned; and groups with different angles, one with a mirror of its own.

- **AC1** — With three of four groups selected, dragging one of them 15 mm moves all three 15 mm and the
  fourth 0. The selection is the same afterwards.
- **AC2** — Typing twice the Width doubles every distance between the three and both sizes. The centre of
  the box stays. The fourth does not change.
- **AC3** — After turning 90°, every point of the selected groups is within 0.01 mm of its old place
  turned 90° about the centre of the box. The fourth group does not change.
- **AC4** — Turning by any angle and back returns every point within 0.01 mm. Width and Height do not
  change during the turn, by field or by ring.
- **AC5** — AC1 to AC4 pass on all layouts, in mm and in inches. X, Y, Rotation, Width and Height read
  back what was typed.
- **AC6** — X, Y and Rotation do not change when a second group is added or when a selected group that
  is not the active one is hidden. X and Y equal the numbers on the active group's card.
- **AC7** — A press on a selected group that lies under an unselected one, followed by a drag, moves the
  selection and keeps it. The unselected group stays.
- **AC8** — A plain click on a selected group selects only the topmost group there. A drag from an
  unselected group moves only that one.
- **AC11** — Reset with several selected gives each group the position and angle that Reset gives it
  alone. The scale is also the same when the drawing's own scale is known. When it is not, the selected
  groups of that drawing take the scale of the first of them in the Groups list.
- **AC12** — With several selected, Scale X and Y are empty and off, the lock is on and off-limits, and
  each says why to a screen reader. Alt on an edge resizes evenly.
- **AC13** — The wheel keeps the centre of the box, resizes all, and is one undo step.
- **AC14** — Depth names the one group it edits ("Body only") and changes no other.
- **AC15** — With two or more selected, Fit and Centre put the centre of the box at 0, 0 on the face, and
  Centre after Fit adds no step. With one group both do what they do today.
- **AC16** — A hidden or excluded group in the selection moves with it and does not change Width or Height.
- **AC17** — Every action is one undo step, and undo brings back the positions and the selection.
- **AC18** — Shrinking a selection as far as it goes keeps its proportions.
- **AC19** — Saving and opening again gives the same positions within 0.001 mm. The project version is
  unchanged.
- **AC21** — One drawing and one selected group need no more clicks or choices than today: the existing
  tests in `selection`, `placement-size`, `orientation-handles`, `copy-paste`, `group-cards`,
  `open-state` and `position` pass, with changes only where they name the old label. No other check in
  them is weakened.
- **AC26** — Typing X or Y moves every selected group by the difference between the new value and the old
  one, and unselected groups stay. Arrow keys move, and corner and edge handles resize, every selected
  group.
- **AC27** — With several selected, a corner drag, a ring drag, an arrow key and the Reset button each
  change all selected groups and no other.
- **AC28** — One press of an arrow key moves all selected by the same distance. A run of presses is one
  undo step.
- **AC29** — With several selected, the heading reads "· N groups", the X, Y and Rotation tags name the
  active group, and the line names it.
- **AC30** — After Centre on a selection whose active group is off its centre, X and Y read that group's
  position and still equal its card.
- **AC31** — Changing the active group inside a selection moves nothing.

PR 2, Select in Files:

- **AC22** — Select picks every group with a shape from that drawing and no other, and chooses
  Selected groups. It adds no undo step.
- **AC23** — With two drawings and a text on the face, moving after Select moves only that drawing.
- **AC24** — A merged group that holds other artwork is selected and named in the message. With no groups
  the button is off and says why.
- **AC25** — Select then drag works at 390 × 844 with real touch events, not mouse events.

## PRs

Three PRs, in this order.

**PR 0 — existing faults.** The 4-pixel rule, the ⇧-click bug and the mirror fix (AC9, AC10, AC20), one
commit each, with 0011 and 0014. Useful alone, and it stays if PR 1 is reverted.

**Before PR 1:** PR #134 (#128) and PR 0 are merged into `next`. PR 1 does not start before that.

**PR 1 — move, turn and size together.** Useful alone: people with a keyboard select with ⇧-click or
⇧+Enter. Contains AC1 to AC8, AC11 to AC19, AC21 and AC26 to AC31, updates to 0011, 0036, the three ADRs,
Help and README. PR 2 may follow later; it is not dropped.

**PR 2 — Select in Files.** The only way to select several on a phone without a keyboard. AC22 to AC25, Help and README.

## Test mapping

| Criteria | Where |
|---|---|
| AC9, AC10 | `test/e2e/selection.test.ts` |
| AC20 | `test/copy-paste.test.ts` and `test/workspace.test.ts` |
| AC2–AC5, AC16, AC18, AC19 (numbers) | `test/selection.test.ts`, on the layouts above |
| AC11 (numbers) | `test/workspace.test.ts` |
| AC1, AC6–AC8, AC11–AC18, AC26–AC31, and AC5 typed in the fields | `test/e2e/selected-groups.test.ts` |
| AC21 | the existing e2e files |
| AC22–AC25 | `test/e2e/selected-groups.test.ts`, at both sizes |

## Seams touched

- `src/core/selection.ts` (new): the box and the one move/turn/resize function. No DOM.
- `src/core/groups.ts` and `src/core/workspace.ts`: the mirror fix (`pasteFaceLayout`,
  `prepareArtworkCopy`), PR 0.
- `src/app/main.ts`: `handlesFor`, `onPressGroup`, `onDrag`, `onScale`, the fields, the size control,
  Reset, the arrow keys.
- `src/app/viewport.ts`: hands over all groups under a press and shows the size label. The 4-pixel wait and
  the ⇧-click fix are here too, in PR 0.
- `src/app/placement-size.ts`, `src/app/template.ts`, `src/app/group-rows.ts`: labels and disabled states.
  `src/worker/site-text.ts` if it repeats the changed Help text.

## Non-goals

- Changing All groups, the default choice, or what adding a drawing selects.
- Stretching several groups one way.
- Changing where one group turns, or the wheel and typed sizes of one group.
- Fit for turned artwork. Fit measures the box along its own axes, so a turned selection can hang over
  the face, as one group and All groups can today ([#112](https://github.com/lowside/inlayr/issues/112) is related).
- Reset in All groups. What it does is in [0034](0034-multi-svg-workflow.md#size-of-each-svg)
  ([#113](https://github.com/lowside/inlayr/issues/113)).
- Selecting by dragging a box, align buttons, or saving selections in the project.

## Risks

| Risk | Answer |
|---|---|
| X and Y are read as the centre of the selection | The tag and the line name the group. AC29 and AC30 test both |
| Someone presses an unselected colour that lies on a selected one, and the colours beneath move without it | Asked for by the user reviewer. The dotted outline shows it is not selected, and undo is one step |
| Someone kept several selected from habit and typed for the first only | The heading, the line and the box all change at once; undo is one step |
| ⇧-click is hard to find | The line teaches it; PR 2 removes the need for a whole drawing |
| PR 1 grows | The existing faults are already out of it, and the core function is one file. PR 2 may follow later; it is not dropped |

## Findings of the walk

A throwaway prototype on PR #134's branch, driven by script and read as a first-time user at 1280 × 720 and
390 × 844. No real user has tried it. It covered everything in PR 0 and PR 1 except the mirror fix, the unknown-scale
Reset, the touch wording and the reasons on disabled fields. It also had a simple Select button.

- **The one-group job gained no step.** The seven files named in AC21, 92 tests, passed on the
  prototype without edits, with the new name, the 4-pixel wait and the press rules in place. The
  always-present line was added after that run.
- Selecting the cup by ⇧-click and dragging 15 mm moved all three colours 15 mm and ANNA 0, in one undo
  step, at both sizes.
- Width 30, then 90°, then 0° read back as typed, and Width and Height stayed 30.00 × 28.57.
- **Changed because of the walk:** the line under the choice first appeared only with several groups and pushed
  the fields down. Kept in place at all times, the fields stay still.
- **Changed because of the walk:** a small slip while clicking moved the artwork, which with a selection would
  shift the whole logo. Hence the 4-pixel rule for every press on artwork.
- The Groups list still moves down by about 120 pixels when a second group is added, because the existing
  colour controls for several groups appear above it. Not part of this work.
- At 390 × 844 the ring and the view cube overlap, and notices cover the bottom of the view
  ([#123](https://github.com/lowside/inlayr/issues/123)). The cup could still be moved.
