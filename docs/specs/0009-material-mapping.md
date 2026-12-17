# 0009 — Print-ready material mapping (filament slots, not hex)

**Status:** proposed, kept on the roadmap (owner decision 2026-12-12) · **Horizon:** P2 · **Owner need:** every export is
re-assigned to filaments by hand in BambuStudio, body by body. Answers open
question 4 as far as the file format allows.

## Story

As the maker, I want to put each group on a filament slot (1–4 on my AMS) once,
and have the exported 3MF tell the slicer which slot each body prints with, so
opening the file in BambuStudio does not start with re-assigning every body.

## What the 3MF format can carry

Three tiers, kept apart because only the first is a standard.

**A. Standard 3MF core: `<basematerials>`. Verified: inlayr writes it today.**
`write3mf` emits one `<basematerials id="1">` with one `<base name displaycolor>`
per distinct hex colour, and every `<object>` points at it with `pid="1"
pindex="n"`. The core spec gives a base material a free-text `name` and a
`displaycolor`, and nothing else. **No standard 3MF element means "filament
slot", "extruder" or "plate".** A slicer that maps materials to filaments does it
by its own rule. The Materials and Properties extension adds colour groups,
textures and composites. None of them is a slot either.

**B. What BambuStudio does with tier A. Reported by Bambu, not verified here.**
- Bambu's wiki page "Standard 3MF File Color Parsing" (BambuStudio 2.5.0,
  January 2026) says standard 3MFs with **vertex or face colouring** open a
  colour-mapping dialog. The dialog clusters the file's colours (up to 32) and
  matches each cluster to the loaded filament with the smallest colour
  difference, or appends new filaments. So the mapping is **by colour**, not by
  slot. Two slots with the same or similar colours cannot be told apart.
- That page does not say whether an object-level `pid`/`pindex`, which is what
  inlayr writes, counts as "face colouring", or whether only per-triangle
  `pid`/`p1` does. The roadmap's "BambuStudio reads 3MF colour" comes from the
  owner's use and is the only evidence for the object-level form.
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
  name: string;    // free text, e.g. 'PLA Black'; default `Filament N`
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
  `slots[group.slot - 1].color`. `group.color` stays as the artwork's own fill
  colour. It is kept for round-trips and for the default assignment below, and is
  no longer exported. The group row's colour swatch becomes a slot selector that
  shows the slot's colour. Editing a slot's colour changes every group on that
  slot, because a slot is one spool.
- **Default assignment** (import, and migrating older projects): the source gets
  slot 1, coloured with today's source grey `#aab5c4`. Each distinct group colour,
  in face order then group order, gets the next slot coloured with it. The
  default export therefore lists the same colours it does today. Spec
  [0028](0028-source-colour.md) (proposed) replaces the literal grey with the
  device's model-colour preference, which seeds slot 1 here. More than 4 slots
  is allowed (up to 16) but flagged in the status line, since the owner's AMS
  holds 4.
- Project files store `slots`, `sourceSlot` and `group.slot`. This is a version
  bump. Spec 0008 and spec 0010 also want a bump, so this takes whichever number
  is next when it lands. Older versions migrate through the default assignment.

## Export

- **Tier A, always.** `<basematerials>` gets one `<base>` per *used slot*, in
  slot order, `name="Filament N · {slot name}"`, `displaycolor` = slot colour.
  Each object's `pindex` is its slot's entry. Two groups on one slot share one
  `<base>` even if their artwork colours differ.
- **Legend, always.** A standard `<metadata name="Description">` lists the
  mapping: `Filament 1 (PLA Grey): Source. Filament 2 (PLA Red): Left: Skin,
  Right: Skin.` The export status line shows the same text.
- **Body order.** Source first, then bodies by slot ascending, keeping today's
  order within a slot. A slicer's object list then shows each filament's bodies
  together. Body names are unchanged (spec 0004 AC3).
- **Ambiguity warning.** If two used slots have colours closer than a fixed
  threshold (RGB Euclidean distance < 32 of 441), export still completes and the
  status line names both slots: a colour-matching slicer will put them on one
  filament. The threshold and the measure live in **one shared helper** that spec
  0028's source-versus-body warning also calls (ADR-0035), so the two features
  cannot drift; neither spec owns a private copy of the constant.
- **Tier C, only behind a developer flag until the spike passes.** Write
  `Metadata/model_settings.config` with `extruder = slot` per object.
  `Application` stays `svg-to-3mf`.

## Acceptance criteria

- **AC1** — Two groups with different artwork colours assigned to slot 2: the
  exported model has exactly one `<base>` for slot 2 and both objects point at
  it (same `pid`, same `pindex`).
- **AC2** — Every `<base>` is named `Filament N · …` with N its slot number, and
  its `displaycolor` equals that slot's colour (uppercase `#RRGGBBFF`).
- **AC3** — With default assignment, the set of exported `displaycolor` values
  equals the set today's writer produces for the same project (source grey plus
  each distinct group colour). Adopting slots does not change a file the owner
  never touched.
- **AC4** — The model's `Description` metadata lists every used slot with the
  names of the bodies on it, in slot order, and the status line shows the same
  text.
- **AC5** — Body order is source, then slot ascending, then existing order;
  names are unchanged.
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
  writer.
- **AC10 (manual, owner's machine)** — Open a three-slot export in the owner's
  BambuStudio version. Record in ADR-0018 whether the colour-mapping dialog
  appears, whether it finds three colours, and whether, with AMS colours equal to
  the slot colours, it maps each body to the matching filament without manual
  changes. If it shows no colour with object-level `pindex`, fall back to also
  writing per-triangle `pid`/`p1` and repeat.
- **AC11 (spike, manual)** — With the tier C flag on, the same check: does
  BambuStudio apply `extruder` from `model_settings.config` when `Application` is
  `svg-to-3mf`? Only a yes makes tier C a feature.

## Test mapping

AC1, AC2, AC4, AC5, AC6 and AC9 extend `test/group-export.test.ts`: parse
`3D/3dmodel.model` from `write3mf` output with the existing `xml.ts` helpers. AC3
is a before/after colour-set comparison in the same file. AC7 extends
`test/project.test.ts` (round-trip and migration). AC8 is a workspace/history
test in `test/workspace.test.ts`. AC10 and AC11 are manual: their result is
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
selector), `src/app/export.ts` (`output()` sets the source body's colour from
slot 1), and the shared RGB-distance helper of ADR-0035 (its only definition;
spec 0028 AC6 and this spec's AC6 both call it).

## Risks

- **The payoff depends on unverified slicer behaviour.** Tiers B and C are
  reported, not tested. If AC10 shows that BambuStudio ignores object-level
  materials, the feature's value drops to the legend plus correct colours. That
  is still better than today, but it is not "no re-assignment". Run AC10 before
  building the UI.
- **Colour is the only channel.** Two spools of the same colour in different
  materials cannot be told apart through a standard file. AC6 warns about it but
  cannot fix it.
- **Slot colour replacing group colour** changes what the group row's swatch
  means. It is the right model for filaments, but it is a visible change to an
  existing control.
- Project version: 0008 landed and took **6**, so the next free project version
  is **7**; 0010 rebases onto it.
