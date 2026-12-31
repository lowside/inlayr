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

**Replacing a drawing** (spec [0050](0050-swap-drawing.md)). A drawing grouped **By fill colour** is grouped the same
way again. Groups of one colour are matched in order, and if the new file needs more of them, each extra one copies
the settings of the first.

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

- **Traced artwork can get a long list, and take seconds.** Tracers that stack colours (the default in vtracer) draw
  each colour over the one below. Undo takes it back. Tracing with cut-out colours keeps one group per colour.
  Measured, not yet limited:

  | Drawing | Shapes | One per colour | **By fill colour** | Time |
  |---|---|---|---|---|
  | US flag, drawn | 53 | 3 | 4 | 1 ms |
  | Tux, drawn | 48 | 13 | 21 | 16 ms |
  | Ghostscript tiger, drawn | 239 | 39 | 60 | 0.1 s |
  | Tux, traced in 8 colours, stacked | 156 | 8 | 26 | 0.2 s |
  | Tiger, traced in 8 colours, stacked | 601 | 8 | 60 | 3 s |
  | Three photos, traced in 4 colours, stacked | 1,057 to 1,511 | 4 | 41 to 49 | 11 to 20 s |
  | Three photos, traced in 8 colours, stacked | 1,228 to 1,856 | 8 | 75 to 82 | 6 to 14 s |
  | The same six tracings of photos, cut out | 285 to 614 | 4 to 10 | 4 to 10 | 1 to 2 s |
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

AC1 to AC4, AC6 and AC7 are in `test/fill-groups.test.ts`, AC8 in `test/replace-artwork.test.ts`, body order in `test/body-order.test.ts`, and AC1 and
AC5 in the app in `test/e2e/export-overlap.test.ts`.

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
