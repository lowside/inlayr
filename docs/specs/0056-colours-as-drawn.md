# 0056 — Print colours as they are drawn

**Status:** implemented · **Closes:** issues #111 and #122 ·
**Changes:** [0009](0009-material-mapping.md) (order after **By fill colour**),
[0029](0029-group-colour-editing.md) (starting colour)

**Charter:** what is drawn on top prints on top, and say what happened. Sensitive, because it changes what an
existing button makes and which colour new artwork starts in.

## Story

As a maker, I want **By fill colour** to print a flag the way I see it, stars included, and I want artwork to
start in the colour I see most of.

## What was wrong

- A group is one body, and where two bodies overlap the later one prints. **By fill colour** made one group per
  colour, so white stripes under the blue corner of a flag and white stars on it shared a body. That body came
  before the blue one, and the stars got no plastic.
- A group of several colours started in the colour with the most shapes. Two hairlines beat one large bar.

## What changes

**By fill colour.** Whatever was drawn later prints on top. Shapes are taken in drawing order. Each joins the
first group of its own colour (and scale) that comes after every differently coloured shape it covers. If there
is none, it starts a new group at the end.

- Most artwork still gets one group per colour, and artwork that already printed as drawn is grouped exactly as
  before. The flag gets red, white, blue, white.
- Groups of one colour share its name and its print slot, so no filament is added. The export numbers them:
  `Face 1: White`, `Face 1: White (2)`.
- Only shapes that really overlap count, measured where they print. Shapes that share an edge, or whose boxes
  overlap but whose outlines do not, stay together. An overlap under 1/1000 of the smaller shape is ignored.
- The status line says so: `Grouped 64 objects into 4 groups. White has 2, because other colours are drawn in between.`

**Limit: 8 extra groups.** If printing everything as drawn takes more than 8 groups beyond one per colour, each
colour gets one group, as before this spec, and some shapes stay hidden. Grouping stops as soon as the limit is
passed.

- Why a limit: tracers that stack colours (the default in vtracer) draw each colour over the one below. A photo
  traced in 8 colours would become 75 to 82 groups, too many to set up, and the page would not respond for up to
  20 s. The table under [Known limits](#known-limits) has the counts.
- Why 8: of the drawings tried, Tux as drawn needed 8, and the stacked traces of detailed pictures 18 or more.
- The message says so: `Grouped 601 objects on Face 1 into 8 fill colours. Some shapes will be hidden by others.
  Showing them all takes more than 8 extra groups, so each colour has one group. If this is a traced picture, trace
  it again without stacking the colours.` It is shown whole and stays until it is dismissed, undone or the face is
  regrouped. See it on a [desktop](../screenshots/0056-hidden-shapes.png) and a
  [phone](../screenshots/0056-hidden-shapes-phone.png).
- Issue [#163](https://github.com/lowside/inlayr/issues/163) is for a general fix that needs no extra groups.

**Points on curves.** A newly loaded SVG (reading 4 or later) gets only as many points on a curve as it needs, and never more than
before. Until now each curve became 24 pieces, however small, so a photo traced at 1500 × 2000 had 3.7 million points.

- A filled outline stays within 1/50,000 of the drawing's longer side: 0.0005 mm on artwork 27 mm wide and 0.004 mm at
  200 mm, where a nozzle is 0.4 mm. Only a curve that 24 pieces could not hold that close is further off, as before.
  The page limits the longer side, so a stray shape far outside does not count.
- It is one distance for the whole drawing. Measured per shape, two shapes would follow the edge they share differently,
  and overlap.
- A shape scaled up on its own shows its pieces sooner: one 1/100 of the drawing wide is off by up to 1/500 of its width.
- A saved project keeps the reading it has, so its outlines do not change and it is not faster. Replacing its drawing
  with the same file makes it so. So does **Correct drawing** (spec [0048](0048-correct-readers.md)), but fewer points alone
  never offer it.
- Reading 4 is the one of spec 0048. It had not been released, so this needs no number of its own.

**Flat shading.** A group is shaded flat in the preview and in the generated bodies only when every shape in it was read
with reading 4 or later. With fewer points, the blended shading used before would show streaks on flat tops. See a close-up of a
traced dog with the [older reading](../screenshots/0056-flat-shading-before.png) and with
[reading 4](../screenshots/0056-flat-shading-after.png).

- Nothing else gets the new shading: not a group with a shape from an older reading, and not one with typed text. So a
  saved project looks as it did.
- The project format does not change. The reading is already saved with each drawing.
- The ghost of a group is shaded as before.

**Limit: 5 million compared points.** Shapes whose boxes overlap are compared by outline, and the points of both outlines
are counted. Once that passes 5 million in one click, comparing stops and each colour gets one group. A drawing in which
no colours overlap never reaches the limit: it gets one group per colour and the ordinary status line.

- Why: a detailed drawing with a few overlaps needs few extra groups, so the limit above never stops it, and comparing
  every pair can take minutes. 5 million points take 3 to 4 s on an Apple laptop.
- The times in the next three points were taken with 24 pieces per curve, as older projects still have.
- How no overlap is told: a photo traced with cut-out colours has nothing to split, but comparing one of 1,599 shapes pair
  by pair took 107 s. So once half a million points are compared and no shape was found to cover another, the
  colours are laid over each other once. If no shape shares more than 1/1000 of its area with other colours, the work is
  done. The same photo then takes 2 s.
- Why not at the start: a stacked tracing has an overlap in its first few shapes, and the limits stop it after 3.4 s at most
  in those tried. Laying the colours over each other first added 3 to 31 s to the largest four of them.
- Why points: the number of shapes says little about the time. 1,599 shapes took 101 s and 2,289 took 14 s. And a count,
  unlike a time limit, gives a file the same groups on every computer.
- It has its own message, as it is not known how many shapes are hidden: `Grouped 1600 objects on Face 1 into 4 fill colours. The
  artwork is too detailed to split where colours overlap, so each colour has one group. Some shapes may print under others.
  Check the preview before you print.` It is shown and dismissed like the one above. See it on a
  [desktop](../screenshots/0056-too-detailed.png) and a [phone](../screenshots/0056-too-detailed-phone.png).
- A drawing can reach either limit first. The message is for the one that stopped it.

**Replacing a drawing** (spec [0050](0050-swap-drawing.md)). A drawing grouped **By fill colour** is grouped the same
way again. Groups of one colour are matched in order, and if the new file needs more of them, each extra one copies
the settings of the first. If it needs fewer, the message names the colour and says that the settings of the extra
groups are gone. The limit on groups counts the new drawing alone. The limit on points counts the whole swap: telling
whether the old drawing was grouped **By fill colour** can need comparing too, when a colour has several groups. So a
detailed drawing that **By fill colour** splits can have one group per colour after a swap. The message then adds `By fill
colour may still split it, as it compares the new drawing alone.` It does not say so when the old drawing needed no
comparing, as **By fill colour** would stop at the same place. Past a limit, the message starts with the sentences about
hidden shapes. See it on a [desktop](../screenshots/0056-replace-too-detailed.png) and a
[phone](../screenshots/0056-replace-too-detailed-phone.png). While there is more of it to scroll to, its last line
[glows](../screenshots/0056-more-to-read-phone.png).

**While it works.** Grouping and redrawing a very detailed drawing takes up to 17 s in those tried, and over a minute in a project
saved with an older reading. The page does not respond until it is done. So **By fill colour** and **Replace** first show `Grouping by fill colour… A very detailed drawing can take a
minute.` or `Replacing the drawing… A very detailed one can take a minute.`, and start once that is on screen. The
message goes when the work ends, also when it fails. If **By fill colour** fails, the groups stay as they were and a
message says so. See it on a [desktop](../screenshots/0056-grouping-progress.png) and a [phone](../screenshots/0056-grouping-progress-phone.png).

**Starting colour.** A group made from the artwork starts in the colour that shows the most area within that
group: a shape covered by a later one counts only where it shows, and a hole counts as open. Equal areas go to
the colour drawn first. **Use artwork colour** gives the same colour. Print slots are numbered in group order as
before, so new artwork whose starting colour changes can list its colours on different slots.

The flag after **By fill colour** and **Generate bodies**, [before](../screenshots/0056-flag-before.png) and
[after](../screenshots/0056-flag-after.png), and a new import of one bar and two hairlines,
[before](../screenshots/0056-start-colour-before.png) and [after](../screenshots/0056-start-colour-after.png).

## Older projects

They open, look and export as they were saved. Groups and colours are read from the file, so there is no format
change. A saved flag gets its stars when **By fill colour** is pressed again. **Use artwork colour** on an old
group gives the colour by area.

## Options rejected

- **Only warn, and offer One per object** (the simpler one). A flag would become 64 groups to print 4 bodies' worth
  of artwork.
- **Reorder the colours first, and split only when no order works.** This needs fewer groups at times, but the
  group list is sorted by drawing order again whenever artwork is added or groups change, and that would hide the
  shapes again.
- **Compare bounding boxes instead of outlines.** Simpler, but it splits colours that never touch, such as a
  ring and what stands inside it.

## Known limits

- **Past either limit, shapes can be hidden** ([#163](https://github.com/lowside/inlayr/issues/163)). Tracing with
  cut-out colours avoids both, unless something is drawn on top. A cut-out photo of 5,453 shapes still passes the second:
  its tracing covers 2/1000 of one small shape.
- **The second limit caps the comparing, not the whole wait.** Drawing the group list and the preview comes on top. The worst
  case tried is a photo of a forest traced at 2000 px. Seconds from the click, in Chromium on a busy Apple laptop:

  | Forest, 2000 px, cut-out colours | **By fill colour** | **Replace** |
  |---|---|---|
  | 4 colours, 5,453 shapes | 12.3 to 13.8 | 15.6 to 16.9 |
  | 8 colours, 21,867 shapes | 12.0 | 17.1 |

  **Replace** is slower because it reads two drawings before it groups: the new file, and the old drawing again so the two can
  be lined up. In a profile of the 4-colour drawing, that was 4.2 s of 16.4 s. Comparing the shapes takes about 3.2 s in both.
- **A project saved with an older reading is as slow as before**, as it keeps its points. Seconds from the click for **By fill
  colour**, same laptop:

  | Photo, traced with cut-out colours | Shapes | Points, older reading | Points, reading 4 | Older reading | Reading 4 |
  |---|---|---|---|---|---|
  | Zebra, 512 px, 4 colours | 248 | 199,234 | 50,984 | 1.9 | 0.6 |
  | Dog, 700 × 577, 8 colours | 1,476 | 812,416 | 136,471 | 8.5 | 1.9 |
  | Forest, up to 1000 px, 4 colours | 1,599 | 1,003,870 | 144,000 | 10.9 | 2.0 |
  | Forest, up to 2000 px, 4 colours | 5,453 | 3,675,338 | 445,619 | 79.5 | 12.9 |
- How many groups drawings need, and what the grouping alone takes. Timed with 24 pieces per curve:

  | Drawing | Shapes | One per colour | Needed to print as drawn | Result | Time without the limit | Time with it |
  |---|---|---|---|---|---|---|
  | US flag, drawn | 53 | 3 | 4 | 4 | 1 ms | 1 ms |
  | Tux, drawn | 48 | 13 | 21 | 21 | 16 ms | 17 ms |
  | Ghostscript tiger, drawn | 239 | 39 | 60 | 39 | 0.1 s | 14 ms |
  | Tux, traced in 8 colours, stacked | 156 | 8 | 26 | 8 | 0.2 s | 0.1 s |
  | Tiger, traced in 8 colours, stacked | 601 | 8 | 60 | 8 | 3 s | 0.2 s |
  | Three photos, traced in 4 colours, stacked | 1,057 to 1,511 | 4 | 41 to 49 | 4 | 11 to 20 s | 0.2 s |
  | Three photos, traced in 8 colours, stacked | 1,228 to 1,856 | 8 | 75 to 82 | 8 | 6 to 14 s | 0.1 to 0.2 s |
  | Three pictures, traced in 4 colours, and one in 8, cut out | 104 to 967 | 4 or 8 | 4 or 8 | 4 or 8 | 0.1 to 1.4 s | the same |
  | Nine pictures, traced in 4, 8 or 16 colours, cut out | 259 to 6,160 | 4 to 16 | the same | the same | 8 to 101 s in the three timed | 0.4 to 3.4 s |
- Merging two groups of one colour by hand puts them in one body again, which can hide the shapes on top.
- Groups made from the SVG's own `<g>` elements can still interleave (spec 0009). This changes only **By fill
  colour**.

## Backing it out

In `src/app/main.ts`, drop the `splitCovered` call to get one group per colour again. In `src/core/groups.ts`,
count shapes in `dominantColor`. Neither touches the project format, and projects saved in between open
unchanged.

## Acceptance criteria

- **AC1** — A flag drawn as stripes, blue corner, stars gives red, white, blue, white. Both whites are on one slot,
  and the stars come after the corner in the 3MF.
- **AC2** — Shapes that touch, or sit in each other's holes, do not add a group.
- **AC3** — Shapes of SVGs at different scales are compared where they print.
- **AC4** — The order holds after another SVG is added.
- **AC5** — The status line names each colour that has more than one group.
- **AC6** — One large bar and two hairlines start in the bar's colour. Covered area and holes do not count.
- **AC7** — A project saved with the old groups and colours opens with them.
- **AC8** — Replacing a flag keeps its stars on top and each group's settings, also from one white group.
- **AC9** — Exactly 8 extra groups are made. A drawing that needs 9 gets one group per colour, and nothing after the
  shape that passes the limit is measured. Replacing a drawing follows the same rule.
- **AC10** — Past the limit, the message about hidden shapes can be read whole without a click or a scroll, on a
  phone too, and does not time out.
- **AC11** — **By fill colour** and **Replace** say they are working before the grouping starts, and stop saying it when
  it ends or fails.
- **AC12** — At most 5 million points are compared in one click, and **Replace** counts the old and the new drawing
  together. Past that, each colour gets one group and a message of its own says so. It can be read whole on a phone too, and
  dismissed.
- **AC13** — A drawing in which no colours overlap gets one group per colour and no message, however detailed it is, and
  also when it replaces a drawing that used up the limit.
- **AC14** — After a swap past the limit on points, the message says that **By fill colour** may still split the drawing
  only when part of the limit went to the old one.

- **AC15** — A newly loaded curve stays within 1/50,000 of the drawing's longer side with fewer points, and shapes that
  share an edge get the same points on it. A saved project keeps its points, and gets no notice for having more of them.
- **AC16** — A group is shaded flat only when every shape in it was read with reading 4 or later, in the preview and in the
  generated bodies. A drawing from a saved project on an older reading is shaded as before until it is replaced or corrected, and
  again after undo.

AC15 is in `test/svg-groups.test.ts` and `test/correct-drawing.test.ts`, and AC16 in `test/workspace.test.ts` and `test/e2e/preview-order.test.ts`. AC1 to AC4, AC6, AC7, AC9, AC12 and AC13 are in `test/fill-groups.test.ts`, AC8, AC9 and AC12 to AC14 for a replaced drawing in
`test/replace-artwork.test.ts`, body order in `test/body-order.test.ts`, AC1 and AC5 in the app in
`test/e2e/export-overlap.test.ts`, and AC10 to AC14 in `test/e2e/replace-artwork.test.ts`.

## Sliced once by hand

A 64-shape US flag, 45 mm wide and 0.5 mm deep, was imported in the app, grouped **By fill colour**, exported and
sliced with OrcaSlicer 2.5.4 from the command line with the slicer gate's profiles.

| Plastic, mm³ | Before | After |
|---|---|---|
| Red | 215.9 | 215.9 |
| White | 191.9 | 196.2 |
| Blue | 115.8 | 111.2 |

Sliced again with the stars on a filament of their own, the stars get 4.3 mm³ and the stripes 191.9, all the white
there was before. So the stars had none. Not tried in Bambu Studio or PrusaSlicer.
