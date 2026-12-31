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
3. **Facet width.** One flat looks like any other facet, so the wall has to show
   how wide its own facets are: two equal ones side by side (within 2%). Area
   says nothing, because the flats of a hexagonal bar cover more than its wall.
   A strip more than twice as wide is a flat and is left out. Any other odd
   width is a doubt, and the answer is to ask. The exceptions are beside a hole,
   where exports do make odd facets: narrower strips, and single triangles,
   which cannot be flats because a flat has two sides along the axis.
4. **Facets inside the cylinder.** A hole cut into the mesh leaves corners inside
   the true surface. Such a facet belongs to the wall only if it still reaches
   the cylinder along both sides and is no wider than the others. The first
   facet of a tangent arc reaches it along one side only.
5. **Proof.** A few facets of an ellipse, cone, sphere or barrel fit a cylinder
   too. Each edge of the region must therefore show that the cylinder ends there:
   a crease, a clear change of curvature, or a wall straight for at least three
   times the depth of the next facets. A smooth edge must also run along the axis
   or level round it, unless the region reaches a quarter of the way round: a
   patch of a barrel can fit a cylinder at an odd angle, but its edges do not
   follow it.

A second click on another facet of the wall lowers how much height and arc is
needed. It does not relax any check on where the wall ends.

## Limits

- Tested on FreeCAD exports, and on those cut again as meshes. A file with
  vertices further off the surface than the tolerance is asked about or
  declined.
- Low walls between spheres, tangent arcs less than about 25% apart in radius,
  walls broken by flats up to twice as wide as a facet, and walls with no two
  equal facets side by side are not proven by one click. Two clicks resolve the
  first, and some of the short walls between flats; the rest are declined.
- On a coarse export, a slot or window can leave a facet wider than the others
  beside it. That wall is declined.
- Two shapes have the same mesh as a cylinder, so no rule can tell them apart: a
  flat along the whole wall exactly as wide as a facet, and the middle row of a
  barrel so coarse that its rows are more than 30° apart. These are taken as wall.
- Where a wall is cut at a slant or has a larger hole beside it, a flat narrower
  than a facet can pass for one of the odd facets there. It is shallower than the
  error of the mesh itself.
- A flat face that meets a wall at less than 30°, or a strip hardly wider than the
  fillets beside it, answers `second-click` rather than `none`.
- Nothing calls this yet. Flat selection, project files and export are unchanged.

## Acceptance criteria

`test/cylinder-pick.test.ts`, on the parts in `test/cylinder-fixtures/`
(`make.py` generates them and records which triangle came from which CAD face):

- **AC1** — On 14 parts, including a tangent fillet, a side hole, a tilted part and
  coarse tangent arcs, every triangle of every wall selects exactly that wall, with
  its axis and radius. The counts are asserted.
- **AC2** — On three parts one click cannot prove, every wall triangle answers
  `second-click`. The same holds for hexagonal, six-flat and twelve-flat bars, and
  for the slanted hole through `boss`.
- **AC3** — No fillet, cone, sphere, barrel, ellipse, spline or flat is ever selected,
  by one click or two.
- **AC4** — Two clicks on different surfaces answer `none`.
- **AC5** — A hole cut into the mesh after export never yields the wall without the
  facets round the hole.
- **AC6** — On 1,250 random parts with fixed seeds (`test/cylinder-families.ts`: plain
  walls, flats along all or part of the wall, tangent arcs, barrels) no click or pair
  of clicks selects a wrong surface. Plain walls are always selected.
