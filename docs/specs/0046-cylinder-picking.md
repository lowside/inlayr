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

`pickCylinder(mesh, triangle)` in `src/core/cylinder-pick.ts` returns one of:

| Result | Meaning |
|---|---|
| `{ surface, triangles }` | The whole wall: its triangles, and the surface as `{ kind: 'cylinder', axisPoint, axisDir, radius }` |
| `null` | Not a cylinder, or the mesh does not prove where the wall ends |

- Every triangle of a wall gives the same triangles and the same surface.
- `axisPoint` is level with the middle of the wall. `axisDir` is a unit vector
  pointing up, or along +Y or +X when the axis is level.
- There is no second click. An earlier version asked for one when in doubt. What
  is missing in those cases is evidence in the mesh, not in the click, and two
  reviews found that it rescued almost nothing.

## Method

An exporter puts every vertex of a wall on the true cylinder. Only the facets
between them are flat, so they run a little inside it. How far is the error the
mesh itself makes, and it can be read off the mesh. The picker has one test for
what belongs to a wall: is it off the cylinder by no more than that error?
Flats, keyways, tapered flats and tangent arcs need no rules of their own.

1. **Fit.** The fit starts from neighbouring facets near the click and grows while
   all vertices stay within the accuracy of the file: 0.00002 mm plus a millionth
   of the largest coordinate, or the rounding step when the file was written with
   6 digits or 3 decimals.
2. **Region.** All connected facets with their vertices on that cylinder. A facet
   that a hole was cut into after meshing counts when the whole of it is upright
   and every edge inside the cylinder is a crease.
3. **The mesh's own error.** An exporter splits an arc evenly. The longest run of
   equal chords along the outline of the region shows how deep its facets are. A
   facet at least 3 times as deep is a flat and is left out. One in between, or a
   second even run that is deeper, could be either, so the answer is `null`.
4. **Proof.** A few facets of an ellipse, cone, sphere or barrel fit a cylinder
   too. A wall needs at least 5 lines along the axis and enough curvature to tell
   its radius. Whatever carries on smoothly beside it has to leave the cylinder at
   once, across a straight side or a level end if the wall is a narrow arc, and
   must not look like another of the wall's own facets.

## Measured

"Wrong" means off the picked cylinder by more than the wall's own facets are, or
part of the wall missing. The parts marked "guided" were used while building this.
All files here hold full precision; for rounded files see the limits.

| Set | Largest wall, or wall clicks | Declined | Wrong |
|---|---|---|---|
| 47 ordinary parts from FreeCAD, 94 meshes per setting (guided): cups, mugs, pen holders, shafts, flanges, knobs | Largest wall at 0.01/0.15, 0.1/0.5 and 0.3/0.5 (mm/rad) | 2 of 94 each | 0 |
| | Largest wall at 0.05/0.35 | 0 of 94 | 0 |
| Hard shapes from FreeCAD, 1,952 meshes (guided): flats, tapered flats, ovals, barrels | Largest wall, finest to coarsest setting | 9%, 15%, 24%, 35% | 0 |
| 4,200 random parts cut after meshing, as OpenSCAD does (guided) | Wall clicks, upright / tilted | 20% / 22% | 0 / 5 of about 27,300 clicks each, by up to 0.2% of the wall's area |
| Random bars with flats, tapered flats, short flats, tangent arcs | Wall clicks | 42%, 50%, 34%, 40% | 0 |
| 10,000 random barrels, half of them new | Any click | all | 0 of 60,000 |
| Random plain walls | Whole parts | 12 of 6,000 | 0 |

A click takes 0.4 ms in the middle of the range and up to about 0.2 s on a model
of 100,000 triangles.

### Downloaded parts

43 STL files from Thingiverse, one per design. The rule was fixed before the
picker ran on them: files in shuffled order whose largest round wall is at least
5% of the surface, at most 5 per program where the file names it. Each wall was
found by a separate script and clicked in 7 places.

| Sample | Files | Picked whole | Declined | Wrong |
|---|---|---|---|---|
| First | 30 | 25 | 5 | 0 |
| Second, drawn after the first led to a fix | 13 | 13 | 0 | 0 |
| Together | 43 | 38 | 5 | 0 |

The first sample is not independent. On some of its files an earlier version
returned part of the wall, which led to the rule for facets cut after meshing.
The second sample was drawn after that. One rule was added later, for barrels; it
only makes the picker decline more, and no result in either sample changed.

The files are not in the repository. The program is what the file's header says;
"SolidWorks?" is a guess from the header `solid Default`.

| Thing | Part | Program | Licence | Wall radius | Result |
|---|---|---|---|---|---|
| [33509](https://www.thingiverse.com/thing:33509) | Rocket Engine Power, `Center_Hose` | SolidWorks? | CC BY | 6.112 | picked |
| [952564](https://www.thingiverse.com/thing:952564) | Wind Energy Stored In Gravity, `replacement_bearing_stand` | STLEXP | CC BY-SA | 3.95 | picked |
| [30981](https://www.thingiverse.com/thing:30981) | Sam's Gears, `Spacer_With_Pegs` | ViaCAD | CC BY | 10 | picked |
| [51018](https://www.thingiverse.com/thing:51018) | Napier Deltic Engine, `Deltic_Engine_Rev_6_Cylinder_1-2` | not named | CC BY-SA | 9.77 | picked |
| [28255](https://www.thingiverse.com/thing:28255) | Yin Yang cable spool, `yinyang2_lid_1.5m` | OpenSCAD | CC BY-SA | 29.96 | picked |
| [45443](https://www.thingiverse.com/thing:45443) | Colorimeter, `holder` | OpenSCAD | CC BY-SA | 8.558 | picked |
| [18264](https://www.thingiverse.com/thing:18264) | ProtoBot, `spacers` | OpenSCAD | CC BY-SA | 1.5 | picked |
| [116450](https://www.thingiverse.com/thing:116450) | Seej Starter Set, `sacrificial_cylinder` | netfabb | CC BY | 10 | picked |
| [11322](https://www.thingiverse.com/thing:11322) | Coin Sorter, `Penny_counting_tube` | not named | CC BY-SA | 10 | picked |
| [37084](https://www.thingiverse.com/thing:37084) | Mini Programable Cryptex, `mini_spacer_ring` | not named | CC BY-SA | 15 | picked |
| [134247](https://www.thingiverse.com/thing:134247) | Playing Card Shuffler, `Cap` | Autodesk ASM | CC BY-SA | 11.5 | picked |
| [23604](https://www.thingiverse.com/thing:23604) | Whirligig Flying Spinner, `whirligig_nail_adapter` | OpenSCAD | CC BY-SA | 3.666 | declined: a hexagonal bar, so rightly |
| [34021](https://www.thingiverse.com/thing:34021) | Coffee Grinder, `bearing` | OpenSCAD | CC BY-SA | 10.35 | picked |
| [22821](https://www.thingiverse.com/thing:22821) | Rubber Band Powered Car, `wheel_thinner` | SolidWorks? | CC BY-SA | 54.63 | picked |
| [21195](https://www.thingiverse.com/thing:21195) | 1967 Shelby Cobra, `Wheel` | not named | CC BY-SA | 0.59 | picked |
| [36059](https://www.thingiverse.com/thing:36059) | Programable Cryptex, `cryptex_core_tube` | not named | CC BY-SA | 17 | declined |
| [108834](https://www.thingiverse.com/thing:108834) | Scissor lift, `slider-pin-spacer` | netfabb | CC BY | 10 | picked |
| [570797](https://www.thingiverse.com/thing:570797) | holo clock, `roller_1` | Rhino | CC BY-SA | 3.7 | picked |
| [76369](https://www.thingiverse.com/thing:76369) | Turbine Rotary Tool, `Turbo_Spacer_set_steel` | not named | CC BY | 3 | picked |
| [13928](https://www.thingiverse.com/thing:13928) | Formula 1 BatCar, `Holder` | SolidWorks? | CC BY-SA | 4 | picked |
| [52769](https://www.thingiverse.com/thing:52769) | 5-Cylinder Radial Engine, `Cylinder_Liner` | SolidWorks? | CC BY-SA | 12.44 | picked |
| [113865](https://www.thingiverse.com/thing:113865) | OpenReflex camera, `Shutter-Wheel` | Blender | CC BY-SA | 18.9 | declined on 5 of 7 clicks |
| [26519](https://www.thingiverse.com/thing:26519) | Automaton Hand, `Wheel` | SolidWorks? | CC BY | 18.32 | picked |
| [321624](https://www.thingiverse.com/thing:321624) | PortaBerry Pi, `Spacer_.25_Inches` | netfabb | CC BY-SA | 3.175 | picked |
| [50988](https://www.thingiverse.com/thing:50988) | Movable 3D printed engine, `cylinder` | not named | CC BY-SA | 4.075 | declined |
| [266035](https://www.thingiverse.com/thing:266035) | Dremel Devil, `Dremel_Devil_Adapter` | not named | CC BY | 0.0625 | picked |
| [136235](https://www.thingiverse.com/thing:136235) | PHIL, `knob` | Autodesk ASM | CC BY | 8.2 | picked |
| [13127](https://www.thingiverse.com/thing:13127) | Labyrinth Toy, `Knobs` | Rhino | CC BY-SA | 0.383 | picked |
| [27644](https://www.thingiverse.com/thing:27644) | V8 model, `v8_replicator_pistons_42.5mm` | Rhino | CC BY | 21.25 | declined |
| [392115](https://www.thingiverse.com/thing:392115) | Build Your Own Jet Engine, `13_-_Rear_Bearing` | Autodesk ASM | CC BY | 8.476 | picked |
| **Second sample** | | | | | |
| [950452](https://www.thingiverse.com/thing:950452) | Bicycle Bubble Machine, `tank_cap` | OpenSCAD | CC BY-SA | 9.85 | picked |
| [25531](https://www.thingiverse.com/thing:25531) | Balancing robot, `Wheel` | OpenSCAD | CC BY-SA | 47.47 | picked |
| [33883](https://www.thingiverse.com/thing:33883) | Sleeve Valve Engine, `piston` | OpenSCAD | CC BY-SA | 25.75 | picked |
| [28429](https://www.thingiverse.com/thing:28429) | Canning Jar Sprouting Lid, `wide_mouth_jar_sprouter` | OpenSCAD | CC BY | 43.37 | picked |
| [145598](https://www.thingiverse.com/thing:145598) | Snap-build Cellular Structure, `corner_spacer` | SolidWorks? | CC BY-SA | 4.4 | picked |
| [24442](https://www.thingiverse.com/thing:24442) | Rolling Snail Toy, `Snail_Wheel-RH` | SolidWorks? | CC BY | 47.5 | picked |
| [23437](https://www.thingiverse.com/thing:23437) | Thing-O-Hoist, `Input_Wheel` | SolidWorks? | CC BY | 33.5 | picked |
| [27121](https://www.thingiverse.com/thing:27121) | Bat-Signal, `BatSignal-Lamp_07-17-12` | SolidWorks? | CC BY | 25.4 | picked |
| [14682](https://www.thingiverse.com/thing:14682) | Part-Y, `spool_holder` | OpenSCAD | CC BY-SA | 25.6 | picked |
| [25296](https://www.thingiverse.com/thing:25296) | Mendocino Motor, `Mendocino_Motor_Rear_Bushing` | SolidWorks? | CC BY | 4.064 | picked |
| [43969](https://www.thingiverse.com/thing:43969) | Race Car, `Wheel` | not named | CC BY-SA | 10 | picked |
| [14012](https://www.thingiverse.com/thing:14012) | Helping Hands, `base_flange` | not named | CC BY-SA | 2.58 | picked |
| [1092050](https://www.thingiverse.com/thing:1092050) | Twenty Something Sullivan, `1mm_spacer_3` | not named | CC0 | 13.08 | picked |

## Limits

**Taken as wall although CAD says otherwise**

- A flat or tangent arc no deeper than the wall's own facets. The mesh holds
  nothing that tells it apart: on a 40 mm wall exported at 0.3 mm, that is a flat
  up to 0.3 mm deep.
- The middle row of a barrel whose rows are more than 29° apart, and a strip of a
  barrel with 12 sides or fewer. Each has exactly the mesh of a cylinder.
- In files cut after meshing, a pick may leave out or include hairline triangles
  along a cut.
- In files written with 6 digits or 3 decimals, a pick may include strips beside
  the wall that are deeper than the wall's own facets, up to 0.023 mm in all
  measurements. With 3 decimals this includes tapered flats: on three finely
  meshed shafts of 3 mm radius, a strip 0.009 mm deep where the facets are
  0.003 mm deep. The radius of a very shallow arc can be off by up to 2.6%.

**Declined although there is a wall**

- Flats 1.1 to 3 times as deep as a facet, including tapered flats that start
  shallow. This is the price of never adding one to the wall by mistake.
- Walls with fewer than 5 lines along the axis, and round walls with 12 sides or
  fewer. A 12-sided prism has the same mesh.
- Low walls between fillets or spheres, and tangent arcs of nearly equal radius.
- A flat cut into a part after meshing: 37% of wall clicks, against about 14% for a
  hole and 6% for a slot.
- Small holes through a curved wall when the exporter splits their rims unevenly.
  At FreeCAD's 0.05/0.35 this turned down every 4 mm hole of a perforated tube;
  the tube itself is picked.
- Files rounded on export: the largest wall of an ordinary part is declined on 22%
  of the finest meshes and 2–4% of the others with 6 digits, and on 38% and 2–9%
  with 3 decimals.
- Walls under 1 mm in radius split into more than about 120 facets.
- Repaired, sculpted or subdivided meshes with vertices off the surface.

Text STL files with negative exponents are refused by the importer before picking.
Some of the downloaded files had to be converted to binary first.

Nothing calls this yet. Flat selection, project files and export are unchanged.

## Acceptance criteria

`test/cylinder-pick.test.ts`, on the parts in `test/cylinder-fixtures/`
(`make.py` generates them and records which triangle came from which CAD face):

- **AC1** — On 13 parts, including a filleted cup, a mug with a handle, a keyed
  shaft, a side hole and a tilted part, every triangle of every wall picks exactly
  that wall, with its axis and radius. The counts are asserted.
- **AC2** — On a coarse cup, a pen holder and a boss, every triangle of the largest
  wall picks it. Smaller walls are picked whole or not at all.
- **AC3** — Four tapered flats, a flat hardly wider than a facet, a low band between
  spheres and three bars with flats decline on every wall triangle.
- **AC4** — No fillet, cone, sphere, barrel, ellipse, spline or flat is ever picked.
  Ovals made of tangent arcs give whole arcs or nothing.
- **AC5** — A hole cut into the mesh after export never yields the wall without the
  facets round the hole. On 120 random parts cut after meshing, no pick is off by
  more than 0.3% of the wall's area.
- **AC6** — On 720 random parts with fixed seeds (`test/cylinder-families.ts`: plain
  walls, flats along all or part of the wall, tapered flats, tangent arcs, barrels)
  no pick leaves out part of a wall or holds a triangle further off the surface
  than the wall's own facets. Plain walls are always picked, barrels never.
- **AC7** — A file written with 6 digits still gives the walls of a tilted cup. A
  prism with 13 sides is a wall and one with 12 is not.
