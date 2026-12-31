# 0047 — Wrap artwork onto a cylinder

**Status:** geometry implemented; not yet reachable from the app ·
**Uses:** spec [0002](0002-pocket-export.md) (clearance, closed-mesh check) ·
**Decision:** [ADR-0042](../decisions.md)

## Problem

Artwork can only be placed on a flat face. Pushing a flat inlay into a round
wall gives a pocket that is deep in the middle and shallow at the sides, and
artwork that is squeezed towards the edges.

## What it does

Given a part, a round wall and one triangle on it, inward artwork is bent round
the wall and cut into it. The wall is a fitted cylinder and the list of triangles
that belong to it (`RoundWall`). That list is the wall: nothing is added to it or
left out of it, so what a maker sees marked is what is cut. The result is one
insert per artwork and the part with their pockets. Flat faces do not use any of
this code.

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
  chord error, or by the depth of a flat strip in the wall, and the pocket is
  that much shallower.
- **Edges of the wall.** Artwork stops where the wall does: at a hole, at the
  part's end, at a flange, or where a round end runs into a flat side. The insert
  is marked as trimmed. An insert that misses the wall altogether is left out.
- **Going round.** Artwork may cross any point of the wall and may be a full
  band. Wider than one turn is refused.
- **Layers.** A base layer sits under the artwork above it. A base layer that
  reaches past that artwork is refused.
- **Overlap.** No two bodies share material. Where two artworks overlap, the
  later one in the drawing order keeps the area at every depth they share, as it
  looks on a flat face, and a note names both. A deeper artwork keeps what lies
  under the later one.
- **Before cutting.** `fitOnWall` gives the part of an artwork that lies past the
  wall and the depth it loses where it comes out shallowest. It makes no body, so
  it can run while artwork is placed.

Refused with a message: raised artwork, the inside of a bore, a list that does
not fit its cylinder or lacks the picked triangle, a depth that reaches the axis,
and a cut that removes the whole part.

## How it stays exact

`src/core/cylinder-wall.ts` lays the wall out flat and finds the lines where the
drawing folds.
`src/core/drawing-cells.ts` makes neighbouring outlines share their points.
`src/core/cylinder-wrap.ts` bends the artwork and cuts the part.
`src/core/cylinder-under.ts` is the check before cutting.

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
  deepest artwork.
- Tools start above the skin and are finished before any of them cuts the part.
  Each insert is the part inside its tool, and the pocketed part is what lies
  outside all of them, so the insert's skin is the part's own. Cutting one
  artwork after another would run a base layer's sides along a pocket that is
  already there and leave thin films.
- Tools are built in double precision. In single precision, detailed neighbours
  leave thin films between them.

## Limits

- Cylinders only: no cones, bores or raised artwork, and no projection.
- `trimmed` describes the outline only. A pocket deeper than a thin wall is not
  reported.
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
- [x] Flat artwork is unchanged.
- [x] A drawing that covers the wall is cut into all of the listed area and into
      nothing outside it beyond the 0.01 mm trim margin, on ten CAD parts. A list
      with one triangle fewer gives a smaller cut.
- [x] A star drawn on a disc comes out whole and on top, at equal depths and with
      either one deeper, before and after a 3MF round trip.
- [x] `fitOnWall` agrees with the generated bodies to 0.2 mm² and 0.05 mm, at 63
      positions on nine CAD parts.

Sliced once with OrcaSlicer 2.5.4 from the command line at 0.1 mm layers: the star
on the disc on a plain cylinder at all three depth pairs and on a cup, and a sheet
across a wall with flat strips. At 129,000 points of the outer skin at least
0.4 mm from an outline, none had the wrong colour. Bambu Studio was not run on
these files.
