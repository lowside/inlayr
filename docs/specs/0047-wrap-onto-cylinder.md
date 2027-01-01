# 0047 — Wrap artwork onto a cylinder

**Status:** geometry implemented; not yet reachable from the app ·
**Uses:** spec [0002](0002-pocket-export.md) (clearance, closed-mesh check) ·
**Decision:** [ADR-0042](../decisions.md)
**Parked:** the owner parked curved faces on 2027-01-01; PRs 156 and 166 are left unmerged.

## Problem

Artwork can only be placed on a flat face. Pushing a flat inlay into a round
wall gives a pocket that is deep in the middle and shallow at the sides, and
artwork that is squeezed towards the edges.

## What it does

Given a part, a fitted cylinder and one triangle on its wall, inward artwork is
bent round the wall and cut into it. The result is one insert per artwork and
the part with their pockets. Flat faces do not use any of this code.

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
- **Overlap.** No two bodies share material. Where two artworks overlap, the one
  nearer the skin keeps the area, or the first in the list when they start level,
  and a note names both.

Refused with a message: raised artwork, the inside of a bore, a depth that
reaches the axis, and a cut that removes the whole part.

## How it stays exact

`src/core/cylinder-wall.ts` finds the wall and the lines where the drawing folds.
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
