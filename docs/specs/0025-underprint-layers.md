# 0025 — Underprint layers under a group's insert

**Status:** implemented (`src/core/groups.ts` `bandsOf` / `flattenGroups`, `src/core/geometry.ts`
`Artwork.offset`, `src/core/workspace.ts` `bandName` / `generateBodies`, `src/app/group-rows.ts`,
project version 7, and the device-level `underprintPreset` in `src/core/preferences.ts` /
`src/app/preferences-store.ts`) · **Horizon:** P1.7 · **Owner need:** 2026-12-14 — a
translucent insert on a dark part shows the part's colour through it, so a clear
red prints as dark maroon and pale colours print as mud. The fix is the one a
sign shop uses: lay down white — or another base colour — first, one or two
layers thick, then the colour that is meant to be seen. inlayr builds exactly one
body per group, so that base has to be modelled, pocketed and exported with the
insert or the printer has nowhere to put it.

## Current state

Verified on `staging`:

| Fact | Where |
|---|---|
| A group's depth is one signed millimetre figure; the sign is the direction (ADR-0023) | `Group.depth`, `directionOf`, `src/core/groups.ts` |
| The sign reaches geometry in exactly one place | `flattenGroups` → `{ direction, depth: Math.abs(group.depth) }` |
| A body is `prism ∩ solid` inward, `prism − solid` outward, with a 2D face-plane pre-clip for outward only (ADR-0002) | `clipArtwork`, `src/core/geometry.ts` |
| The prism is placed from the face plane, `|depth|` long, in the group's direction | `placeMatrix` |
| The pocket is the union of every inward insert, and **`pocketDepth = insertDepth`**: no seat allowance (spec 0002, ADR-0011) | `cutPockets`, `output()` in `src/app/export.ts` |
| Wall warnings compare a group's depth against the measured material behind it (spec 0016) | `groupRisk`, `minWallUnderArt` |
| A group exports only when visible with a non-zero depth | `exportsGroup` |
| One body per group, named `Face N: group` | `bodyName`, `generateBodies`, `src/core/workspace.ts` |
| One 3MF object per body, one `<base>` per distinct colour, `pindex` per object | `write3mf`, `src/core/threemf.ts` |
| Project files are version 6; every shipped field change took a version hop | `PROJECT_VERSION`, `src/core/project.ts` |
| Remembered settings are one versioned document (proposed, spec 0022) | `docs/specs/0022-preferences-store.md` |

Nothing in the tree models more than one volume at more than one offset under a
group. `clearance` widens a section; `depth` slides one prism; neither stacks.

## Story

As the maker, I want the app to print a base colour underneath a group's inlay,
one or two layers deep, so the transparent colour I slice is the colour I see on
the part, not the part's own material showing through it.

## Model

Per group, an ordered stack of layers, each occupying a band *past* the group's
own extrusion depth. Empty is today's behaviour.

```ts
export interface UnderLayer {
  /** Millimetres of material this layer occupies, past everything above it. */
  thickness: number;
  /** Hex, as `Group.color` is; a layer is a colour volume, not a tint. */
  color: string;
  /** Free-text material name for the body and the future filament slot (spec 0009). */
  material?: string;
}

export interface Group {
  // …unchanged…
  /**
   * Base layers stacked past the group's own depth, nearest the insert first.
   * Absent or empty means no layers, and the geometry is byte-identical to a
   * group built before this spec.
   */
  underprint: UnderLayer[];
}
```

**Defaults.** `underprint: []`. `createGroup` writes `[]`; a parsed project
without the field gets `[]` (version 7's migration). The one-click insert of a
layer uses `{ thickness: 0.4, color: '#ffffff', material: 'White base' }` — a
layer a 0.4 mm nozzle prints as two 0.2 mm passes, which is the owner's first
use case.

**Cap.** `MAX_UNDERPRINT_LAYERS = 2` shipped, matching the use case (one or two
base layers) and the four AMS slots a body plus a base plus a top already
exhaust. The field is an array, so raising the cap is a constant, not a schema
change (see open questions).

## Which groups get layers, and where the bands sit

- **Any group whose body exports** — `exportsGroup(group)` true — may carry
  layers, per group, on any face. Not per object, not per face, not app-wide:
  objects inside a group share the group's section and therefore its stack.
- **A group that exports nothing exports no layers.** `depth: 0` and
  `visible: false` already skip the body; they skip its layers too, because a
  base layer with nothing above it is a coloured lump in the material.
- **The stack continues in the group's own direction** (ADR-0023's sign), past
  the depth the group already uses:

With `d = |depth|`:

| `Group.depth` | Insert occupies | Layer *k* occupies | What the surface shows |
|---|---|---|---|
| negative (inward), `d = 0.5` | `[−0.5, 0]` | `[−0.9, −0.5]` for one 0.4 mm layer — deeper into the material | the insert's translucent top over the base: the intended underprint |
| positive (outward), `d = 0.5` | `[0, +0.5]` | `[+0.5, +0.9]` — further from the surface | the layer's colour **above** the insert. Legal and honest, but not the underprint stack; a group meant as a visible translucent inlay is inward |

- **Bands share their faces exactly.** Layer 1's top is the insert's bottom, and
  layer *k*+1's top is layer *k*'s bottom, at the same footprint (with
  `clearance` applied, see below). ADR-0011 extends unchanged: no seat
  allowance, no film, no tolerance — the print fuses them.
- **Bands never overlap.** Their intersection volume is zero; a slicer sees
  abutting volumes and cannot double-count a colour.
- **Footprint is the group's own section after `clearance` (spec 0005), exactly**
  (ADR-0026, owner's answer to `docs/open-questions.md` item 8). When spec
  0026's outline is on, an `inner` or `both` band is cut out of that same
  footprint, so a base layer narrows with the group exactly as the group body
  does, and an `outer` band lies outside it, so no base extends under the band.
  The band is a rim on the print's own surface; the base is under the group's
  colour and nothing else.

## The depth budget, and how it meets the existing depth rules

One number decides every existing rule. `total = |depth| + Σ thickness`, in the
direction of `directionOf(depth)`.

| Rule today | With layers |
|---|---|
| `pocketDepth = insertDepth` (spec 0002) | The pocket is the **union of every body the group exports** — insert plus each layer — so the pocket is `total` deep and the base has a cavity to sit in. `cutPockets` already unions the inserts it is handed; the layers join that list as inward bodies. Still no seat allowance |
| `groupRisk` warns when `depth >= wall` (spec 0016) | The test runs on **`total`**, once per exported body, so a 0.5 mm insert with two 0.4 mm layers is judged at 1.3 mm. The warning names the breakdown: `Face 1: Ruby cuts through the part: 1.3 mm deep (0.5 mm insert + 2 × 0.4 mm underprint), 1.0 mm of material at its thinnest.` |
| Warnings advise, never block | Unchanged: a stack too deep for the material still generates, and `prism ∩ solid` clamps each band to the material |
| Per-object depth is the group's | Unchanged: objects have no depth of their own, and layers are per group |
| `depth: 0` excludes the group (ADR-0023) | Excludes its layers too |
| Curved and tapered faces: inward bodies skip the 2D pre-clip and are bounded by `prism ∩ solid`; outward bodies are pre-clipped in the plane (ADR-0002) | Each band is built exactly like the insert, band by band, so a layer thins and vanishes on a chamfer precisely where the insert does. A band whose material is gone produces no body and is named in the generate report like any other empty group |
| Draft preview skips booleans (ADR-0004) | Unchanged: draft draws one raw extrusion per band (a band is a prism with its own matrix, no boolean), exact preview clips each band |
| Wall warning list (`#warnings`, spec 0016) | Same list, same keys; the message carries the total |

**Rejected values.** A thickness that is not finite or not `> 0` is refused:
no state change, no undo step, the typed value is dropped and the field
re-renders from state — the rule every dimension field already follows for
`''`, `NaN` and `Infinity` (spec 0023). A third layer beyond the cap is refused
the same way, and `+ Add layer` is disabled at the cap.

## Z-ordering and how the export is composed

There is no z-order in the file. 3MF carries volumes and colours; the stacking is
geometry, and the only ordering in the export is the order bodies appear in the
object list:

```
Model                          cut to the deepest body of every group
Face 1: Ruby                   the insert, |depth|
Face 1: Ruby base 1            layer 1, past the insert
Face 1: Ruby base 2            layer 2, past layer 1
Face 1: Stem                   next group, same pattern
```

- **Order**: face order, then group order, then the insert and its layers
  nearest-first. Same order the group card shows the stack in.
- **Names**: `<Face label>: <group> base <n>`; `unique()` still suffixes a repeat.
- **Colours**: each layer is its own body with its own hex, so `write3mf` emits
  its own `<base>` and colour group. Nothing about a layer is a shade of the insert's
  colour.
- **Both export modes include the layers.** `pocketed` cuts the union of all
  inward bodies out of the source; `raw` leaves the source whole, as today.
  Spec 0002 AC3 still holds: the same non-source bodies with the same names and
  colours in both modes.
- **No slicer metadata and no priority field** (ADR-0018 stands). A slicer that
  wants a winner at a point gets it from the geometry, because the bodies abut
  and never intersect. inlayr does not write `Metadata/model_settings.config`
  and does not claim a print order.
- **No z-fighting.** Two bodies at the same depth sharing a plane (layer top and
  insert bottom) meet on a shared surface, not an overlapping one, so the
  viewport's `polygonOffset` fix (roadmap, P1.5b) is not needed for them.

## Defaults and the app-level setting

- **Per group is the truth.** The stack lives on the group, saves with the
  project, and is edited in the group card.
- **No "apply to every group" switch.** A persistent app-level default that
  silently added depth to every group would eat the depth budget on parts the
  user never opened, and change the geometry of an existing project on a device
  preference. That is the one thing ADR-0025's device-level setting was careful
  not to do.
- **A preset instead.** The preferences object (spec 0022) gains
  `underprintPreset: UnderLayer[]`, default `[]`. It is the template that:
  - prefills a new group's stack when `+ Add layer` is first used, and
  - is applied by one button, **Use default**, in a group card.
  Two visible ways to turn it into a group's stack (`Use default` in the card,
  and the prefill on first add), one place it lives, and it never edits a group
  on its own.
- **The preset is saved from a group.** The owner sets up one group's stack the
  way they want it and presses **Save as default** in that card: the group's
  layers, copied, become the preset. With no layers on the group the same button
  reads **Clear default** and empties the preset. Saving writes the preferences
  document once and edits no project state, so it takes no undo step; the store's
  change event re-renders every card so their buttons follow the new preset.
- **The preset is not applied on open.** A project's groups carry their own
  stacks; a project that predates the field opens with none, not with the
  device's preset.

## UI

| Where | Control | Behaviour |
|---|---|---|
| Group card (`src/app/group-rows.ts`), under the depth/clearance/direction row | **Underprint** block: a line `Underprint · 2 layers · 0.80 mm · total 1.30 mm`, folded when empty, open when it has layers | One `+ Add layer` button (disabled at the cap; the new layer is the preset's layer at that position, else 0.4 mm of white), one **Use default** button (hidden when the preset is empty or already equals the stack), one **Save as default** button (**Clear default** on an empty stack; hidden when the stack already equals the preset), and per layer: thickness (`mm`, step `0.05`, `min` above zero), colour swatch, material text, remove |
| Group card summary line | `transformSummary` gains ` · total 1.30 mm` **only when layers exist** | The card keeps reading as one line; the depth it shows stays the insert's own, and the total is named as such |
| Depth status line and wall warnings | `Depth -0.50 mm inward, total 1.30 mm with 2 layers.` | The total is stated wherever the depth is, because the pocket is cut to it |
| Export status | `… 5 artwork bodies …` counts layers, as they are bodies | No new sentence; the count was always the body count |

The Placement panel does not edit underprint: layers belong to a group, and the
panel's scope is a transform. Preview shows the stack — draft as raw bands in
their own colours, exact after the clip — so depth and colour are judged before
Generate.

## Layer formulation (spec 0027)

Spec [0027](0027-extrusion-layer-form.md) makes a depth expressible as printer
layer height × count. The stack follows it so one printer describes the whole
group: each `UnderLayer.thickness` is entered as `height × count` in that form
(default `2 × 0.2 mm`, which is this spec's 0.4 mm default), the group's height is
the band's default ruler, and a band may override it. The product is what is
stored; nothing about the bands' geometry, abutting or pocket rule changes, and the
stack's total (`|depth| + Σ thickness`) is displayed as a whole count when every
part lands on the grid. **`UnderLayer.thickness` stays a millimetre double in the
project file** — spec 0027 stores no count anywhere.

## Persistence

- **Project file: version 7.** `groups[].underprint?: UnderLayer[]`; absent means
  `[]` (`migrateV6`, one hop with spec 0026's `outline`, which lands at the same
  version). Round trip is exact, and a second save is byte-identical (spec 0003
  AC5).
- **Preferences: no version bump.** `underprintPreset` is an additive field of
  the version-1 document. Its parse is all or nothing: an array of at most
  `MAX_UNDERPRINT_LAYERS` layers, each with a finite positive `thickness`, a
  `#rrggbb` `color` and an optional string `material`, or the field falls back to
  `[]` and the document is marked repaired. An empty preset is omitted from the
stored bytes, as a `null` outline preset is (spec 0026). Spec 0022's parse fills defaults and
  copies a stored field only when its type matches, so a v1 document written before this spec
  loads with `[]` and needs no hop; a document written by this build loses the
  preset on the next write from an older build, which drops unknown keys by
  design. Bumping `version` would instead reset *every* setting on a downgrade —
  strictly worse.
- **One key, one write per user action** (spec 0021 AC4, spec 0022 AC8–AC9):
  editing a preset writes the preferences document; editing a group writes
  nothing until Save.

## Acceptance criteria

- **AC1** — `underprint: []` produces byte-identical `clipArtwork` output and a
  byte-identical `write3mf` package for a fixture project: the default is
  invisible to every existing test.
- **AC2** — A 10×10 mm inward group at `depth: -0.5` with one 0.4 mm layer
  exports three bodies (`Model`, the insert, `… base 1`), and the pocketed
  source's volume falls by the insert's plus the layer's volume, within 1%
  (spec 0002 AC1's measurement, extended).
- **AC3** — Adjacent volumes never overlap: the intersection volume of the
  insert with each layer, and of layer *k* with layer *k*+1, is `0` within
  1e-6 mm³, and their union's volume equals footprint area × `total` within 1%.
- **AC4** — The wall test uses the total: on a 1.0 mm box, a `-0.5` group with
  two 0.4 mm layers warns, and the warning text contains `1.3 mm deep`,
  `0.5 mm insert` and `2 × 0.4 mm underprint`; the same group with no layers
  does not warn.
- **AC5** — A stack too deep for the material still generates: every band that
  has material below it is exported, a band with none is reported by name in the
  generate report, and nothing throws.
- **AC6** — Clipping follows the insert: on the tapered fixture (one half 10 mm,
  one half 2 mm), a group at `-1.0` with one 0.4 mm layer yields a layer body
  whose volume is smaller than `area × 0.4` and whose geometry stops where the
  material does — the same boundary the insert stops at, within 0.05 mm.
- **AC7** — An outward group (`depth: 0.5`, one 0.4 mm layer) exports a layer
  body whose maximum distance from the face plane is `0.9 mm` within 0.01 mm, and
  the insert's own maximum stays `0.5 mm`.
- **AC8** — Every layer body carries its own colour: two layers of `#ffffff` and
  `#e8e8e8` on one group give two `<base>` entries in `write3mf` and the right
  colour per object.
- **AC9** — Body names and order: for a two-group face, the export lists
  `Face 1: A`, `Face 1: A base 1`, `Face 1: A base 2`, `Face 1: B` in that
  order, and a repeat name still gets the ` (2)` suffix.
- **AC10** — Refusals change nothing: a thickness of `0`, `-0.1`, `NaN` or an
  empty box leaves state and the undo depth untouched, and a third layer is
  refused with `+ Add layer` disabled at two.
- **AC11** — Persistence: save/open keeps thicknesses, colours, materials and
  order exactly; a version 6 file opens with `underprint: []` and re-saves as
  version 7; saving twice is byte-identical.
- **AC12** — Preset: `getPreferences().underprintPreset` is `[]` on a fresh
  device; **Save as default** on a group card sets it to that group's layers and
  writes one `localStorage` key and no more (spec 0022 AC8), with no undo step;
  `+ Add layer` on a group then prefills from it; **Use default** applies it to
  that card's group only, as one undo step, and survives a reload; opening a
  project applies it to nothing.
- **AC13** — The stack is visible before Generate: with layers, the placement
  preview shows the bands in their own colours, and the depth status line states
  the total.

## Test mapping

AC1–AC3, AC6–AC10 are new cases in `test/underprint.test.ts`, in the style of
`test/clearance.test.ts` (Manifold in node, areas and volumes from meshes).
AC4 extends `test/wall.test.ts` and AC9 extends `test/group-export.test.ts`
(parsing `3D/3dmodel.model` with the existing `xml.ts` helpers). AC11 extends
`test/project.test.ts`. AC12's store half extends `test/preferences.test.ts`
(spec 0022) and its UI half is `test/e2e/underprint.test.ts`. AC13 is also
`test/e2e/underprint.test.ts`, reading the card line and the status line.

## Non-goals

- Per-object layers inside a group, or a layer with its own artwork/contours.
- An **inset or outset base**: the base is exactly the group's footprint, never
  wider or narrower (ADR-0026). A deliberate white rim around an insert is spec
  0026's outline, not an underprint layer.
- A layer as a tint of the group's colour: a layer is a full colour volume.
- Layers on an outward group placed *below* the insert (see open questions).
- Slicer print-order or priority metadata (ADR-0018).
- More than two layers (a constant, not a schema change).
- Automatic choice of base colour from the insert's colour or alpha. inlayr has
  no notion of a filament's translucency, so it cannot know which groups need a
  base; the user says so per group.

## Seams touched

`src/core/groups.ts` (`UnderLayer`, `Group.underprint`, `MAX_UNDERPRINT_LAYERS`,
`flattenGroups` emitting one `ExportGroup` per body with its band),
`src/core/geometry.ts` (`clipArtwork` taking a band offset/length rather than
only a depth; `bandOf`, reused by the preview), `src/core/workspace.ts`
(`generateBodies` emits insert + layer bodies and pushes the layers into
`inserts` for the pocket union), `src/app/export.ts` (pocket union already takes
the list; the summary counts bodies), `src/app/group-rows.ts` (the block, the
summary's total, the status), `src/app/main.ts` (status/warning copy, the
preset's context and the re-render on a preferences change), `src/core/project.ts` (version 7, `migrateV6`, serialise),
`src/core/preferences.ts` + `src/app/preferences-store.ts` (spec 0022's
`underprintPreset`), `docs/specs/0003-project-file.md`, `docs/specs/0022-preferences-store.md`,
`docs/specs/0016-wall-thickness-warnings.md` (the total), `test/underprint.test.ts`
(new), `test/wall.test.ts`, `test/group-export.test.ts`, `test/project.test.ts`,
`test/preferences.test.ts`, `test/e2e/underprint.test.ts` (new).

## Risks

- **The depth budget is spent invisibly.** A group that reads `-0.5 mm` in the
  card is 1.3 mm into the part once it has two layers, and knife scales are 4–6
  mm thick. The mitigation is that the total appears wherever the depth does and
  the wall test runs on the total (AC4), not on the insert. If the total is not
  on screen, this spec is a way to punch holes.
- **Body count grows.** Two layers on every group of a fifteen-group file is
  forty-five bodies before the source. Slicer object lists and the export's
  piece count both grow, and so does generate time: each band is one clip, so a
  layered file clips up to three times as many bodies. Accepted: layers are used
  on one or two groups, and the alternative is a boolean in CAD.
- **A translucent print's colour is the slicer's, not the file's.** The export
  says which volume carries white; whether the white reads through the colour
  depends on filament, layer height and the slicer's own preview. The app can
  only get the geometry and the material right.
- **Order is not in the file.** A slicer that sorts objects alphabetically still
  prints the right thing, because the stacking is geometry; a slicer that lets
  the user assign colours by object name will show `base 1` next to the group,
  which the name makes clear.
- **The preset invites surprises.** A non-empty preset plus a bulk habit is how
  a depth budget gets spent on purpose-built parts; the preset never applies
  itself (AC12), and it is one field of a document the user can clear.

## Open questions

1. ~~**May a base layer be wider or narrower than the group?**~~ **Answered:** no.
   The base keeps the group's footprint exactly, so at the boundary of a
   translucent insert the part's material is the last thing behind it — a hairline
   of the part's colour at the rim — and an inset or outset base would be a second
   footprint rule for the same field. Both are non-goals.
   `docs/open-questions.md` item 8, ADR-0026.
2. **Should an outward group's stack flip below the insert?** Today the stack
   always continues in the group's own direction, so a proud translucent cap has
   its base on top rather than underneath. Flipping would need a pocket under a
   proud inlay, which is a second cut and a different feature.
3. **Is two the right cap?** More layers mean more depth and more bodies for a
   result the owner's use case does not ask for. The array already carries any
   number; only the cap and the UI would change.
4. **Should the preset live with the project** so a job moves between machines
   with the base colours it was drawn with? Today it is device-level, in the
   preferences object — the same home spec 0023's unit got, and that question is
   now settled (ADR-0025, `docs/open-questions.md` item 7): the file records the
   part, not the machine's preferences. A preset is the one place where a
   machine-level value *adds geometry*, so it is the weakest case for that rule
   and the strongest candidate for a project field.
