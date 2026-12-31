# 0046 — Picking a cylindrical wall

**Status:** implemented in `src/core`, not connected to the app ·
**Related:** spec 0047 (wrapping onto the wall this returns), ADR-0001
(`selectFace` and flat faces, unchanged)

## Problem

`selectFace` finds flat faces. On a cylindrical wall it returns one facet.
Following gentle edges from the click does not work either: a tangent fillet
leaves the wall more gently (about 1°) than the wall's own facets turn (5.7°),
so the selection runs over the rim.

## Behaviour

`pickCylinder(mesh, picked, second?)` in `src/core/cylinder-pick.ts` returns one of:

| `status` | Meaning |
|---|---|
| `selected` | The whole wall: its triangles, and the surface as `{ kind: 'cylinder', axisPoint, axisDir, radius }` |
| `second-click` | Curved here, but one click does not prove which surface. Call again with a second triangle on the same wall |
| `none` | Not a cylinder: a flat face, or two clicks that no single wall explains |

- Every triangle of a wall gives the same triangles and the same surface.
- `axisPoint` is level with the middle of the wall. `axisDir` is a unit vector
  pointing up, or along +Y or +X when the axis is level.
- It never returns part of a wall, or a wall with something else added. When it
  cannot prove where the wall ends, it asks.

## Method

1. **Vertices, not edge angles.** A CAD export puts every wall vertex on the true
   cylinder. The fit starts from neighbouring facets near the click and grows
   while all vertices stay within 0.00002 mm plus a millionth of the model's
   largest coordinate (0.00012 mm for a part reaching 100 mm).
2. **Whole wall.** All connected facets on that cylinder are taken. A plane
   cutting the wall at a slant, or a flat milled along it, also has its corners
   on the cylinder; these are left out by their tilt and width.
3. **Proof.** A few facets of an ellipse, cone or sphere fit a cylinder too. Each
   edge of the region must therefore show that the cylinder ends there: a crease,
   a clear change of curvature, or a wall straight for at least three times the
   depth of the next facets.

A second click on another facet of the wall lowers how much height and arc is
needed. It does not relax any check on where the wall ends.

## Limits

- Tested on FreeCAD exports, and on those cut again as meshes. A file with
  vertices further off the surface than the tolerance is asked about or
  declined.
- Low walls between spheres, tangent arcs of nearly equal radius, and a flat
  hardly wider than a facet are not proven by one click. Two clicks resolve the
  first; the other two are declined.
- A flat face that meets a wall at less than 30°, or a strip hardly wider than the
  fillets beside it, answers `second-click` rather than `none`.
- Nothing calls this yet. Flat selection, project files and export are unchanged.

## Acceptance criteria

`test/cylinder-pick.test.ts`, on the parts in `test/cylinder-fixtures/`
(`make.py` generates them and records which triangle came from which CAD face):

- **AC1** — On 13 parts, including a tangent fillet, a side hole and a tilted part,
  every triangle of every wall selects exactly that wall, with its axis and
  radius. The counts are asserted.
- **AC2** — On three parts one click cannot prove, every wall triangle answers
  `second-click`.
- **AC3** — No fillet, cone, sphere, ellipse, spline or flat is ever selected, by one
  click or two.
- **AC4** — Two clicks on different surfaces answer `none`.
- **AC5** — A hole cut into the mesh after export never yields the wall without the
  facets round the hole.
