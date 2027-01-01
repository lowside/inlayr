# 0047 — Wrap artwork onto a cylinder

**Status:** implemented: a clicked round wall offers **Follow the surface** ·
**Uses:** spec [0002](0002-pocket-export.md) (clearance, closed-mesh check),
[0003](0003-project-file.md) (version 17), [0055](0055-keyboard-face-choice.md) (the Faces list) ·
**Decisions:** [ADR-0042 and ADR-0046](../decisions.md) ·
**Differs from:** the proposal in [0052](0052-round-faces.md), which is not built

## Problem

Artwork can only be placed on a flat face. Pushing a flat inlay into a round
wall gives a pocket that is deep in the middle and shallow at the sides, and
artwork that is squeezed towards the edges.

## In the app

A click adds the same flat face as before, whatever it lands on. The wall under
the click is then measured in the background. What comes next depends on the answer:

| The click is on | Result |
|---|---|
| A flat face, or a curve that is not a round wall | Nothing more. There is no message: not being round is not a failure. |
| The outside of a round wall | The status says "Added Face 1 on a round wall, 125 × 40 mm. Add artwork, then turn on Follow the surface." and Placement shows the switch |

- **Follow the surface** acts on all groups, or on the selected ones, like the
  rest of Placement. Off cuts the artwork straight in, exactly as before. On takes
  the same artwork around the wall, in the preview and in the 3MF. Raised
  artwork stays straight and the switch is disabled for it.
- **It starts off,** for new artwork too. Measuring can end after the artwork has
  been loaded, so a switch that turned itself on would change what is on screen at
  a moment that depends on the computer. New groups made by regrouping, and
  layouts that are pasted, start off as well.
- **Preview.** While artwork is dragged, turned or resized it is drawn straight.
  Letting go draws it around the wall.
- **Fit to face** uses the whole wall when every group it fits follows it.
- **Measuring** runs in a worker, once per wall, and the answer is kept while the
  model is loaded. After 300 ms the status says "Measuring the wall..." with
  **Cancel**. Artwork then stays straight, and another click on the face measures
  again. On a very large model the message can show for a flat face too.
- **Keyboard.** The Faces list adds "Round wall 1 · 125 × 40 mm" after the flat
  faces (spec 0055).
- **Generate and export.** All wrapped artwork on a wall is cut in one call, from
  every face on it. Straight artwork on the same body is then cut from the body that
  call returns.
- **Saving.** The project stores the clicked triangle, the number of the rule that
  finds walls, and the switch on each group, not the shape of the wall. Opening
  measures it again. If it is no longer found, the artwork is kept and cut
  straight, and a notice says so: "Face 1 is no longer recognised as a round wall,
  so Ring and Dot are cut straight in. Check placement and depth before you export."

Warnings, before the cut. None of them blocks it.

| When | Text |
|---|---|
| A pocket is deeper than the part, measured at a right angle to the wall | "Face 1: Logo cuts through the part: 3.5 mm deep, 3.0 mm of material at its thinnest." (spec 0016's) |
| A pocket comes out more than 0.05 mm shallower than set | "Face 1: Logo comes out up to 0.17 mm shallower than its 1.0 mm in places. Depth is measured from the fitted circle, and the facets of this wall do not line up with its axis." |
| Artwork that follows the wall reaches past the wall that was found, at its edge, into a hole or over a part the search left out | "Face 1: Logo reaches past the wall that was found, or into a hole, so that part will not be cut. Check the preview, then move or shrink it." |
| The surface runs on past the wall without an edge, as on a slight cone | "Face 1: Logo is on a wall that is not evenly round, so the wall may end partway across the part. Generate bodies and check that the artwork is not cut short." |

The warning about artwork that reaches past the wall follows every edit and goes when the
artwork is back on the wall. When it is folded away, the button says "Check trimming"
([0041](0041-action-bar-status-centre.md)). Generate then says "Partly off the wall that was
found, so trimmed" and names the artwork.

## What it does

Given a part, a round wall on it and one triangle of that wall, inward artwork is
bent round the wall and cut into it. The result is one insert per artwork and
the part with their pockets. Flat faces do not use any of this code.

- **Finding the wall.** `pickWall` answers round, flat or refused for a triangle.
  A round answer holds the cylinder and the triangles on it, and only those
  triangles are laid out and cut.
- **Which facets belong.** A facet of that list must have each corner within its
  own chord error, r(1 − cos(θ/2)) for a facet of angle θ, plus 0.02 mm of the
  circle (r/10,000 where that is more). The margin covers the 0.01 mm that picking
  lets a corner be off, and as much again for the fit.
- **Placement.** X runs round the part and Y along its axis, both in
  millimetres. X = 0 is the middle of the picked facet, Y = 0 the middle of the
  wall's length. Seen from outside, artwork reads left to right and its top
  points up (+Z; for a level axis +Y, then +X).
- **Size.** A width is measured along the model's own facets, so 30 mm on the
  drawing is 30 mm along the printed skin. Side walls stand on the skin and
  narrow with depth as the cylinder does.
- **Depth** is measured from the skin, at a right angle to each facet, so the
  floor has the same facets as the wall.
- **Facets that do not line up.** Where the wall's facet edges do not run
  straight along the axis, which is common in CAD files with a hole in the wall,
  the artwork bends round the fitted cylinder instead. Width and depth are then
  measured from that true curve. The skin lies inside it by up to the file's
  chord error, and the pocket is that much shallower.
- **Edges of the wall.** Artwork stops where the wall does: at a hole, at the
  part's end, at a flange, or where a round end runs into a flat side. The insert
  is marked as trimmed. An insert that misses the wall altogether is left out.
- **Going round.** Artwork may cross any point of the wall and may be a full
  band. Wider than one turn is refused.
- **Layers.** A base layer sits under the artwork above it. A base layer that
  reaches past that artwork is refused.
- **Overlap.** No two bodies on one wall share material. Where two artworks
  overlap, the later one in drawing order keeps it, as it prints over the earlier
  one on a flat face. An earlier one that is deeper keeps what lies below it. The
  overlap warning in Generate and export names both and says which prints on top.
  Artwork that lies completely under another is left out, and Generate says so.
- **Several faces on one wall.** They are one wall: it is laid out once and cut once,
  with the artwork of every face on it, in the order of the face list. So nothing is
  lost to a pocket that another face cut, except what a warning names. Two picks are
  on one wall when their cylinders have the same axis and radius, within what counts as
  on the cylinder when it is laid out, and they share part of the surface.

Refused with a message: raised artwork, the inside of a bore, a depth that
reaches the axis, and a cut that removes the whole part.

## How it stays exact

`src/core/cylinder-pick.ts` finds the wall.
`src/core/cylinder-wall.ts` lays it out, with the lines where the drawing folds.
`src/core/drawing-cells.ts` makes neighbouring outlines share their points.
`src/core/cylinder-wrap.ts` bends the artwork and cuts the part.

- Bodies are saved in single precision. Two that meet on a face stay clear of
  each other after that rounding only if the face has the same triangles in both.
  So the drawing is cut into cells that no outline crosses, each depth of each
  cell gets one owner, and a face between two owners is triangulated once and
  given to both.
- The kernel would re-triangulate flat faces after a cut, differently in each
  body. Every tool triangle carries its own face number to prevent that.
- The bend is linear in pieces: each strip between two fold lines is halved along
  its diagonal, and the faces are cut along those lines before they are bent. Two
  colours that share a slanted edge therefore share the same surface.
- All artwork on a wall must go in one call, because the pieces depend on the
  deepest artwork, and because a second cut would find the material of the first
  gone. `shareWalls` in `src/core/round-wall.ts` sorts the faces by wall.
- Two different walls of one body can meet inside it, at a sharp edge. Every insert
  is cut from the whole body and only the pockets are cut one after the other, so
  both keep the material they share and the overlap warning names them.
- Tools start above the highest corner of the wall and are finished before any of them cuts the part.
  Each insert is the part inside its tool, and the pocketed part is what lies
  outside all of them, so the insert's skin is the part's own. Cutting one
  artwork after another would run a base layer's sides along a pocket that is
  already there and leave thin films.
- Tools are built in double precision. In single precision, detailed neighbours
  leave thin films between them.

## Limits

- Cylinders only: no cones, bores or raised artwork, and no projection.
- A cone of less than about 1 degree still reads as a round wall, which covers
  only part of it. The "not evenly round" warning above is what says so.
- An ellipse close to a circle can be read as round.
- The wall that is found can leave out a strip where the surface is whole, mostly on
  parts that were cut after they were meshed, such as a cup with a drilled hole. The size in
  the message can still be the full one, and artwork over the strip is not cut. The
  warning about artwork that reaches past the wall is what says so.
- That warning looks at the artwork, not at its outline (spec 0026). Where only the
  outline reaches past the wall, Generate is the first to say so.
- Each click on a new facet of a wall adds its own face, as before.
- The warnings on a thin wall and on artwork past the edge use the wall as its own
  face measured it, also where it is cut as part of a larger one.
- The tint and the handles stay on the clicked facet. Artwork dragged past the
  side of the part keeps moving in the plane of that facet.
- `trimmed` describes the outline only.
- A wall of 1.2 million triangles takes about 5 to 8 s to measure in the
  worker. Opening a project waits for that, with **Cancel** beside the message; the
  work on screen stays as it was. Generate then holds the page for 3 to 6 s, against
  1 to 2 s for a straight cut. Turning the switch on or off can hold it for a second
  or two, with a message on screen first.
- Side walls bow by at most 0.005 mm between skin and floor.
- Faces keep all their triangles, so files are larger than the shape needs: about
  6,000 triangles for a 12 mm disc on a cylinder of 10 mm radius.

## Acceptance criteria

- [x] 30 × 12 mm at 1.2 mm deep is within 0.01 mm in width, height and depth, at
      the skin and at the floor, on 24, 64 and 256 facets.
- [x] Inserts and part are closed, in one piece, and nothing of the part is left
      over the insert.
- [x] Bodies overlap by less than 1e-6 mm³, for two colours on a slanted edge and
      for the example logo with base layers, before and after a 3MF round trip.
- [x] The same limit holds, with no loose pieces, for artwork over its own base
      layer at random places, on upright and tilted parts.
- [x] Inserts and pocketed part add up to the original volume.
- [x] Artwork across the back of the part and a full band work.
- [x] Tilted parts, uneven facets, spiral facets with a hole, a flange and a
      slot-shaped part work.
- [x] Flat artwork is unchanged, and projects saved by earlier versions export the
      same bytes as before (`test/round-wall.test.ts`).
- [x] A click on a round wall offers the switch; a flat face, the inside of a tube
      and a refused pick offer nothing and report no error.
- [x] Wrapped and straight artwork of one face are cut into one closed body.
- [x] Two faces that share 0%, 13%, 59% and 100% of one artwork on a wall export the
      later one whole, the earlier one less what is under it, and bodies that add up to
      the part. The overlap warning is there exactly when they share something.
- [x] The preview at rest is the body that is exported.
- [x] A saved job reopens with the same wall and switch, and exports the same bytes.
      A wall that is no longer found opens cut straight, with its artwork and a notice.
- [x] The four warnings name the face and the group.
- [x] On a drilled cup, artwork over the strip between the hole and the rim is warned about
      before Generate, and the warning goes when it is moved onto clean wall. Artwork on
      clean wall gives none (`test/e2e/round-wall.test.ts`).
- [x] While a large wall is measured after a click, the status says so with **Cancel**.
      The message goes when the wall is found and when it is cancelled, and another click
      measures again (`test/e2e/round-wall.test.ts`).
- [x] Opening a project can be cancelled while its wall is measured, and the switch
      shows its message before it holds the page (`test/e2e/round-wall.test.ts`).
- [x] The switch, a drag, undo, export, reopening and the keyboard list work in the
      browser (`test/e2e/round-wall.test.ts`).
