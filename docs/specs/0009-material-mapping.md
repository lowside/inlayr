# 0009 — Print-ready material mapping (filament slots, not hex)

**Status:** standard export implemented; AC10 partial, AC11 unverified · **Horizon:** P2 · **Owner need:** every export is
re-assigned to filaments by hand in BambuStudio, body by body. Answers open
question 4 as far as the file format allows.

## Story

As the maker, I want to put each group on a filament slot (1–4 on my AMS) once,
and have the exported 3MF tell the slicer which slot each body prints with, so
opening the file in BambuStudio does not start with re-assigning every body.

## What the 3MF format can carry

Three tiers, kept apart because only the first is a standard.

**A. Standard 3MF: base materials and colour groups.** `writeFilament3mf` emits one
`<basematerials id="1">` with one `<base name displaycolor>` per used slot. That
is the only standard place for a filament's name. It also emits one
`<m:colorgroup>` of the Materials and Properties extension per slot, holding that
slot's colour. Every `<object>` points at its slot's group with
`pid="<group>" pindex="0"`, and every `<triangle>` at its slot's base material with
`pid="1" p1="<index>"`. **No standard 3MF element means "filament slot",
"extruder" or "plate".** A slicer that maps colours to filaments does it by its
own rule. These two do, by their source (Bambu Studio 02.09.02.65, OrcaSlicer 2.5.5):

| | Bambu Studio | OrcaSlicer |
|---|---|---|
| Reads | Base materials and colour groups | Colour groups only, and only with the literal prefix `m:` |
| A part's colour | Its triangles' `pid` and `p1`, else the object's `pid` and `pindex` | The object's `pid`; a group keeps one colour, so `pindex` is ignored, and so are triangle properties |
| Filament number | Each new colour in the file, by resource id | Each new colour in the file, by group id |
| Two slots of one colour | One filament | One filament |

Until issue #158 the objects pointed at the base materials, so OrcaSlicer put every
part on filament 1. One group per colour is the form both read the same way.

Colour groups are an extension, and a reader may know only core 3MF. Blender's 3MF
add-on is one: with objects alone pointing at the groups it found no material. The
triangles keep the base materials in reach, and both references give the same colour.

**B. What BambuStudio does with tier A.** See the owner's limited observation below.
- Bambu's wiki page "Standard 3MF File Color Parsing" (BambuStudio 2.5.0,
  January 2026) says standard 3MFs with **vertex or face colouring** open a
  colour-mapping dialog. The dialog clusters the file's colours (up to 32) and
  matches each cluster to the loaded filament with the smallest colour
  difference, or appends new filaments. So the mapping is **by colour**, not by
  slot. Two slots with the same or similar colours cannot be told apart.
- That page does not say whether an object-level `pid`/`pindex` counts as "face
  colouring", or whether only per-triangle `pid`/`p1` does. inlayr writes both. The
  owner observed a dialog with object-level properties alone. By the source of
  02.09.02.65, a part whose triangles all have one colour takes that filament as a
  whole and is not painted, the same as with object-level properties.
- Older BambuStudio versions show "The 3mf is not from Bambu Lab, load geometry
  data only" for third-party files and drop colour. Third-party write-ups report
  a 2.5+ variant that reads "geometry data and color data only". Not verified.

**C. Bambu project metadata. Slicer-specific and unverified.** BambuStudio and
OrcaSlicer projects carry per-object and per-part filament in
`Metadata/model_settings.config` (`<object id><metadata key="extruder"
value="N"/>`) and the filament list in `Metadata/project_settings.config` (a JSON
`filament_colour` array). This is Bambu's private project format, documented
only by its source (`src/libslic3r/Format/bbs_3mf.cpp`). The "not from Bambu
Lab" message suggests the loader skips these parts unless the file says it was
written by BambuStudio. inlayr will not claim to be BambuStudio (see ADR-0018),
so tier C is a **spike, not a feature**: it ships only if the owner's
BambuStudio honours it in a file that truthfully names inlayr as its
application.

**What cannot be carried honestly:** a slot number that the slicer applies
without asking, through a standard file. The honest fallback is to make colour
mapping unambiguous (one colour per slot, warn when two slots look alike), and
to put a printed legend in the file and the status line so hand assignment is
quick.

## Model

A project-level slot table, and a slot on every group and on the source:

```ts
interface FilamentSlot {
  color: string;   // '#rrggbb'; what the 3MF's displaycolor says for this slot
  name: string;    // free text, e.g. 'PLA Black'; default `Filament N`, which follows the slot's number (0038)
}

interface Workspace {
  // …existing fields
  slots: FilamentSlot[];   // slots[0] is filament 1; length 1..16
  sourceSlot: number;      // 1-based; default 1
}

interface Group {
  // …existing fields
  slot: number;            // 1-based index into workspace.slots
}
```

- **The slot's colour is the printed colour.** The preview and the export use
  `slots[group.slot - 1].color`, and every swatch, chip and name shows it.
  `group.color` is kept for round-trips and for the default assignment below, and is
  not exported. Editing a slot changes every body on that slot, because a slot is
  one spool.
- **Choosing a colour chooses a slot.** A colour set on a group, underprint layer or
  outline, by any control, is the colour it prints in:
  1. a slot that already has the colour is reused;
  2. otherwise its own slot changes colour, if nothing else uses it, it is not the
     source slot and it still has the default name for its number (`Filament 3` typed on slot 2
     is a typed name);
  3. otherwise a new slot is added;
  4. with all 16 in use, its own renamed slot changes colour if nothing else uses it,
     or the edit is refused and says so.

  Bodies that share the old slot keep it and their colour. A swatch drag therefore
  adds one slot at most, and none if it ends on a colour a slot already has.
- **A colour change leaves no unused slot behind.** A slot the change empties is removed, and later
  ones renumber as for **Merge…** ([0038](0038-colour-consolidation.md)), in the same undo step.
  **Use default** on an outline or a base stack does the same, and so does **Correct drawing**
  ([0048](0048-correct-readers.md)), which can also give an emptied slot the corrected colour. A slot the maker named, added with
  **Add slot** or gave a colour in Settings stays. Other edits that empty a slot (choosing another
  Print slot, turning an outline off, removing a layer or a group, replacing a drawing) leave it,
  with ✕ to remove it.
- **The file does not record who set a slot up** (no format change). On open, an unnamed slot counts
  as automatic only if it holds bodies and every one stores the slot's colour; any other slot is kept
  as the maker's. Two gaps follow. An added or Settings-coloured slot, still unnamed, whose bodies
  all store its colour (grey artwork on a new grey slot) can be removed by a later colour change;
  Undo brings it back. An automatic slot that is already unused, or holds a body moved there by hand
  from another colour, is kept after reopening.
- **Default assignment** (import, and migrating older projects): the source gets
  slot 1, seeded from the device's model colour (default `#aab5c4`, spec 0028).
  Each new colour in face/group order, then base layers and outlines, gets the
  next slot. Existing matches reuse a slot. More than four **printing** slots (those of a
  visible group with depth that is included in export: fill, base layers and outline, plus the
  source) raises an AMS notice; unused slots are not counted.
  At the 16-slot limit new colours use the nearest RGB match with a
  reminder to check assignments; the artwork colour is never discarded.
- Version 10 stores `slots`, `sourceSlot` and one-based `slot` on groups, base
  layers and outlines. A shared outline requires matching assignments. Imported
  colours extend the palette without renumbering existing entries. **By fill colour**
  and **One per object** assign slots from the artwork colours, as an import does, so
  each colour prints in its own. At the limit the status names the groups that got the
  closest colour. A merge keeps the first selected group's slot, and moving objects to
  a **New group…** keeps the slot they had. **Merge…** beside a slot moves every body on
  it to a chosen slot, then removes it and renumbers survivors
  ([0038](0038-colour-consolidation.md)). An unused slot can also be removed with ✕. The
  source slot cannot be merged away or deleted.

## Export

- **Tier A, always.** `<basematerials>` gets one `<base>` per *used slot*, in
  slot order, `name="Filament N · {slot name}"`, `displaycolor` = slot colour.
  Two groups on one slot share one `<base>` even if their artwork colours differ.
- **Colour groups, always.** One `<m:colorgroup>` with one colour per slot, in slot
  order with rising ids, from slot 1 to the last used slot. Each object points at its
  slot's group, and each triangle at its slot's `<base>` for readers without the
  extension. OrcaSlicer counts the groups, so an unused slot in between keeps its
  place and filament N there is slot N, unless two slots share a colour. Bambu Studio
  sees the base materials first, so its numbering stays as it was: used slots only.
- **OrcaSlicer takes the number, not the colour.** By its source, its window adds
  filaments if it has too few, in colours of its own. No standard element changes that.
- **Legend, always.** A standard `<metadata name="Description">` lists the
  mapping: `Filament 1 (PLA Grey): Model · #888888. Filament 2 (PLA Red): Left: Skin,
  Right: Skin · #ff0000.` **Latest export** in canvas feedback keeps this legend,
  pocket splits, overlap and near-colour warnings until the next successful export
  or job change. It is independent of the six-second export confirmation. A slot that
  still has its default name is written once: `Filament 1: Model · #888888.` (spec 0045).
- **Body order.** All source objects first, then inserts in drawing order, first drawn
  first: face by face, then group by group, each insert followed by its base layers. A
  shared outline band follows the first group of its shape.
  **Reason:** where two bodies overlap, a slicer prints the one later in the file. Sorting
  inserts by slot, as this spec first asked, put a background after the shape drawn on
  it, and the shape got no plastic. Only the filament list and the legend follow slots.
  Body names are unchanged (spec 0004 AC3).
  - The face's group list is the order. Import, adding, replacing or removing an SVG,
    applying artwork to another face, splits, merges and moves put a group drawn entirely
    before another ahead of it.
  - **Interleaved groups** (each has a shape drawn before a shape of the other) have no single
    drawing order, because a group is one body. They keep the order 0.1.3 gave them. **By fill
    colour** and **One per object** go by each group's first shape, and **By fill colour** makes
    another group of a colour where one would hide a shape drawn on top
    ([0056](0056-colours-as-drawn.md)). Shapes outside every `<g>`
    come after the `<g>` groups, and an outer `<g>` before an inner one. A merged group comes
    before the groups it interleaves with, a **New group…** after them, and moving shapes to
    an existing group leaves it in its place.
  - Opening a project and exporting never reorder: a saved project keeps its order until
    its groups are next changed.
  - The placement preview and the generated view draw bodies in this order too, so the
    shape on top before Generate is the one on top after it.
- **Ambiguity warning.** If two used slots have colours closer than a fixed
  threshold (RGB Euclidean distance < 32 of 441), export still completes and the
  export report names both slots: a colour-matching slicer may put them on one
  filament. The threshold and the measure live in **one shared helper** that spec
  0028's source-versus-body warning also calls (ADR-0035), so the two features
  cannot drift; neither spec owns a private copy of the constant.
- **Tier C, private developer probe only.** The `03` sample alone includes
  `Metadata/model_settings.config` with `extruder = slot` per object.
  `Application` stays `inlayr`.

## Acceptance criteria

- **AC1** — Two groups with different artwork colours assigned to slot 2: the
  exported model has exactly one `<base>` for slot 2, both objects point at
  slot 2's colour group (same `pid`, `pindex="0"`) and all their triangles at that
  `<base>` (same `p1`, `pid="1"`).
- **AC2** — Every `<base>` is named `Filament N · …` with N its slot number, and
  its `displaycolor` equals that slot's colour (uppercase `#RRGGBBFF`).
- **AC3** — With default assignment, the set of exported `displaycolor` values
  equals the previous writer's colour set for a project within the 16-slot
  capacity (device model colour plus distinct group, base and outline colours).
- **AC4** — The model's `Description` metadata lists every used slot with the
  names of the bodies on it and the slot colour, in slot order. Latest export
  keeps the same text after confirmation expires.
- **AC5** — Body order is source, then drawing order, whatever the slots; the filament
  list stays in slot order and names are unchanged. A white star on a dark disc comes
  after the disc, both split by fill colour and as layers over a white plate.
- **AC6** — Two used slots whose colours are within the threshold produce a
  warning naming both. Two that are not produce none. The comparison is a call
  into the shared distance helper of ADR-0035, the same one spec 0028 AC6 uses.
- **AC7** — `slots`, `sourceSlot` and every `group.slot` survive save and open.
  An older project opens with the default assignment and exports the same
  colours as before.
- **AC8** — Changing a slot's colour recolours every group on that slot in the
  preview, as one undo step.
- **AC9** — `parse3mf` of an exported file yields bodies whose colours are their
  slots' colours, so a round-trip through inlayr's own reader agrees with the
  writer. An older export, with base materials only, still gives the same colours.
- **AC12** — OrcaSlicer's command line gives each part of the untouched captures the
  filament number of its slot. Without the colour groups it does not.
- **AC13** — A reader that knows only base materials finds the slot's material, by name
  and colour, for every body: every triangle names it, and no triangle names another.
- **AC10 (manual, owner's machine)** — Open a three-slot export in the owner's
  BambuStudio version. Record in ADR-0018 whether the colour-mapping dialog
  appears, whether it finds three colours, and whether, with AMS colours equal to
  the slot colours, it maps each body to the matching filament without manual
  changes.
- **AC11 (spike, manual)** — For the tier C developer probe, does
  BambuStudio apply `extruder` from `model_settings.config` when `Application` is
  `inlayr`? Exact slot behaviour is unverified; do not ship this metadata.

## Owner compatibility probe (AC10 partial, AC11 pending)

Owner, `01-objects.3mf`, Bambu Studio v2.9.2.65: “mapping dialog shows up, objects appear to be correct.”
This does not confirm a three-colour count or automatic matching without edits.
On 2027-01-01 the owner checked current exports in both windows: right filaments in Bambu Studio and OrcaSlicer,
right colours in Bambu Studio, OrcaSlicer's own palette accepted
([spec 0054](0054-one-object-export.md#after-the-fix-for-158)). The dialog, colour count and versions that AC10
asks for were not recorded, so AC10 stays partial.
Review the mapping in the slicer. The owner also reported that
`03-extruders.3mf` in Bambu Studio v2.9.2.65 showed three black objects, all
the same colour. This failed colour result does not identify the cause or
establish whether the slot numbers were honoured. App exports use the standard
`01` form only.

Run `node scripts/filament-probe.mjs` after `npm ci`. It prints two paths in
a new temporary directory. These are opt-in samples, not a change to the app's
export or project format. All identify the application as `inlayr` (files made
before the rename say `svg-to-3mf`, including the ones reported above).

| Body (height) | Object ID | Filament | Colour | `pid` |
|---|---|---|---|---|
| Source (4 mm) | 2 | 3 Blue | `#0000ff` | 7 |
| Tall red (12 mm) | 3 | 1 Red | `#ff0000` | 5 |
| Medium green (8 mm) | 4 | 2 Green | `#00ff00` | 6 |

The reports above are on samples from before the colour groups, whose objects pointed
at the base materials and whose triangles had no properties. A third sample, `02-triangles.3mf`,
added them; it was never reported tested and is gone, because every export has them now. `03` differs
from `01` by the private per-object extruders only. These samples distinguish
objects by height, but matching colours alone cannot prove a binding to slot
numbers. The recorded verdict is in ADR-0018. No further owner test requested.

## Test mapping

AC1, AC2, AC4, AC5, AC6, AC9 and AC13 extend `test/group-export.test.ts`: parse
`3D/3dmodel.model` from `writeFilament3mf` with the existing `xml.ts` helpers. AC5's
drawing order is in `test/body-order.test.ts` and `test/e2e/export-overlap.test.ts`. AC3
is a before/after colour-set comparison in the same file. AC7 extends
`test/project.test.ts` (round-trip and migration). AC8 runs in Chromium in
`test/e2e/units-colour.test.ts`. AC12 is in `scripts/slicer-gate.mjs`, which CI runs as an
advisory check. AC10 and AC11 are manual: their result is
written into ADR-0018, not asserted in CI.

## Non-goals

- Per-plate filament layouts, multiple plates, or print settings (layer height,
  temperatures). The standard has no plate, and inlayr exports one build.
- Filament *type* (PLA vs PETG). Free text in the slot name only.
- Per-triangle painting inside a body. One body is one slot.
- Pretending to be BambuStudio (`Application` spoofing) to unlock its project
  metadata.

## Seams touched

`src/core/groups.ts` (`Group.slot`), `src/core/workspace.ts` (`slots`,
`sourceSlot`, default assignment), `src/core/threemf.ts` (`ExportBody` gains
`slot`, `write3mf` writes per-slot materials and the description),
`src/core/project.ts` (version bump, migration), `src/app/group-rows.ts` (slot
selector), `src/app/export.ts` (`output()` assigns every source object to `sourceSlot`),
`src/core/filaments.ts` and the shared RGB-distance helper of ADR-0035 (its only definition;
spec 0028 AC6 and this spec's AC6 both call it).

## Risks

- Standard materials describe intended colours, not a binding to physical slots.
  A slicer can combine similar colours. Review the legend before printing.
- The swatch and the slot selector set the same thing. The swatch picks by colour and
  may add a slot; the selector picks a spool already in the table.
