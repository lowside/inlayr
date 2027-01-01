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

**Replacing a drawing** (spec [0050](0050-swap-drawing.md)). A drawing grouped **By fill colour** is grouped the same
way again. Groups of one colour are matched in order, and if the new file needs more of them, each extra one copies
the settings of the first. If it needs fewer, the message names the colour and says that the settings of the extra
groups are gone. The limit counts the new drawing alone, and the message starts with the sentences about
hidden shapes. While there is more of it to scroll to, its last line
[glows](../screenshots/0056-more-to-read-phone.png).

**While it works.** Grouping a very detailed drawing can take a few minutes, and the page does not respond until it is
done. So **By fill colour** and **Replace** first show `Grouping by fill colour… A very detailed drawing can take a few
minutes.` or `Replacing the drawing… A very detailed one can take a few minutes.`, and start once that is on screen. The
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

- **Past the limit, shapes are still hidden** ([#163](https://github.com/lowside/inlayr/issues/163)). Tracing with
  cut-out colours avoids it, but every shape of a cut-out photo is compared. That takes 1 to 2 s for the photos below.
  Very noisy pictures take much longer, and there is no upper limit. Two examples, on a busy Apple laptop: 20 s for
  837 shapes with 1.5 million points, and 2 minutes for 2,580 shapes with 2.2 million points. Drawing the preview then
  took another 12 s and 32 s. The message under [What changes](#what-changes) is on screen the whole time.

  | Drawing | Shapes | One per colour | Needed to print as drawn | Result | Time without the limit | Time with it |
  |---|---|---|---|---|---|---|
  | US flag, drawn | 53 | 3 | 4 | 4 | 1 ms | 1 ms |
  | Tux, drawn | 48 | 13 | 21 | 21 | 16 ms | 17 ms |
  | Ghostscript tiger, drawn | 239 | 39 | 60 | 39 | 0.1 s | 14 ms |
  | Tux, traced in 8 colours, stacked | 156 | 8 | 26 | 8 | 0.2 s | 0.1 s |
  | Tiger, traced in 8 colours, stacked | 601 | 8 | 60 | 8 | 3 s | 0.2 s |
  | Three photos, traced in 4 colours, stacked | 1,057 to 1,511 | 4 | 41 to 49 | 4 | 11 to 20 s | 0.2 s |
  | Three photos, traced in 8 colours, stacked | 1,228 to 1,856 | 8 | 75 to 82 | 8 | 6 to 14 s | 0.1 to 0.2 s |
  | The same six tracings of photos, cut out | 285 to 614 | 4 to 10 | 4 to 10 | 4 to 10 | 1 to 2 s | the same |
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

AC1 to AC4, AC6, AC7 and AC9 are in `test/fill-groups.test.ts`, AC8 and AC9 for a replaced drawing in
`test/replace-artwork.test.ts`, body order in `test/body-order.test.ts`, AC1 and AC5 in the app in
`test/e2e/export-overlap.test.ts`, and AC10 and AC11 in `test/e2e/replace-artwork.test.ts`.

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
