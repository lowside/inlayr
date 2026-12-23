# 0027 — Extrusion distance as a raw distance or as printer layer height × count

**Status:** implemented · **Horizon:** P1.7 · **Owner need:** 2026-12-14 — an FDM
slicer deposits whole layers, so a 1.25 mm pocket floor is a floor the printer
cannot land on: it becomes 5 layers or 6, and only the maker knows which. Every
depth in the app is a free millimetre figure, so a maker who thinks in layers
does the division by hand, every time, for every group.

## Current state

Verified on `staging`:

| Fact | Where |
|---|---|
| A group's depth is one signed millimetre figure, and the sign is the direction (ADR-0023) | `Group.depth`, `directionOf`, `src/core/groups.ts` |
| Depth is edited in the Placement panel (`#depth`) and in every group card's `.depth` | `src/app/main.ts`, `src/app/group-rows.ts` |
| The depth input is `<input type="number">` with `min="-100"` and `step="0.1"` | `src/app/main.ts` |
| A rejected or half-typed value changes nothing; the field re-renders from state | the depth handlers in both files |
| Depth is read by geometry (`placeMatrix`, `clipArtwork`), the pocket (`cutPockets`), the wall test (`groupRisk`) and the 3MF writer, all in millimetres | `src/core/*` |
| Depth is stored as a rounded millimetre number in the project, version 6 | `serialize`, `PROJECT_VERSION` |
| Display formatting is a unit question with its own spec (0023) and ADR-0025 (display-only) | `docs/specs/0023-unit-preference.md` |
| Remembered settings are one versioned document (proposed, spec 0022) | `docs/specs/0022-preferences-store.md` |
| Nothing in the app knows a printer's layer height, and no slicer profile is read | ADR-0018: inlayr writes no private slicer metadata and reads none |

So the layer grid exists only in the maker's head.

## Story

As the maker, I want to type a depth as "height × count" — 0.2 mm × 5 — so the
floor lands on a layer boundary, and I want the app to keep showing depths that
way wherever I typed them that way, without the app ever inventing a layer height
I did not set.

## Model — one truth, one formulation

**The stored number stays a millimetre double. Layer height and count are an
authoring and display formulation over it, never a second stored truth.** This is
ADR-0023's lesson applied to a new pair of fields: two numbers that can disagree
must not both exist.

```ts
// src/core/units.ts family — pure, no DOM, no preferences
export type DepthForm = 'distance' | 'printer-layers';

/** Product in millimetres. Never rounded: the caller decides. */
export function toMillimetresForm(height: number, count: number): number;

/**
 * Whole layers that best express `mm` at `height`, and whether `mm` is already
 * on the grid. `exact` uses a 1e-6 mm tolerance — a micron, far below any
 * printable feature, and the same order as the wall raycast's epsilon.
 */
export function layersOf(mm: number, height: number): { count: number; exact: boolean };

/** `count × height`, for writing a value the user chose as a count. */
export function snapToLayers(mm: number, height: number): number;
```

`snapToLayers` is `Math.max(1, Math.round(|mm| / height)) * height`, sign
reapplied, and it is the **only** place a millimetre value is rounded onto the
grid: it runs when the user types a count, never on a value the user did not
touch.

**The grid is applied on input, never behind the user's back.**

| Situation | Behaviour |
|---|---|
| User types a count in layer mode | State becomes `±count × height` exactly, one undo step |
| User types a distance in distance mode | Today's behaviour, any finite value in `[−100, 100]` |
| A value that is already on the grid | Displayed as an integer count with no marker |
| A value **off** the grid (a 0.5 mm depth from an older project, or a distance typed before switching) | Displayed honestly as a fractional count with the millimetre value beside it — `2.5 × 0.2 mm (0.50 mm)` — and the card offers **Snap to 3 × 0.2 mm (0.60 mm)**. It is not silently moved, because moving it changes a pocket |
| Switching the mode with a value off the grid | The value stays; the display shows the fraction and the offer above |
| Switching the mode with a value on the grid | Nothing changes but the display |

**Round-trip precision.** A count is an integer and `count × height` is a double,
so the stored value is the product, not a re-derived decimal: `3 × 0.1` stores
`0.30000000000000004` and displays `0.30 mm` through the existing formatter. It is
never re-parsed from the display string, so repeated mode switches cannot drift
(AC6). `layersOf` divides the stored double by the height and rounds, tolerating
`1e-6` mm; a hair of float noise from a product is therefore still `exact`.

## Where the toggle lives

**Per group, with a device-level default.** Three levels, one rule: the mode is a
property of *how that depth was thought of*, and a part is usually one part.

| Level | What it holds | Where it is edited |
|---|---|---|
| Per group | Which form the group's depth is shown and accepted in | A two-button segmented control in the group card's depth row, beside the depth input |
| App default | The form a **new or unset** group starts in, and the layer height everything defaults to | The sidebar **Settings** row that spec 0023 introduces (`#depthForm`, `#layerHeight`) |
| Per face / per object | Nothing | Not offered: objects have no depth of their own (ADR-0023), and a face is a set of groups with independent depths |

- **Not per object**, because depth is not per object.
- **Not only app-wide**, because a part can mix a pocket that wants a 0.1 mm
  variable-layer finish at the top with a deep background cut; the group that
  lands on the finish should be able to say so.
- **Not a project field.** See *Persistence*.

**The group card.** The depth row becomes, in layer mode:

```
Depth  [ mm │ layers ]   0.2 mm × [ 5 ]   = 1.00 mm
```

- The segmented control is `aria-pressed` on the active form, keyboard-operable,
  and is the same control in both scopes (the folded card in All-groups scope
  keeps its one-line summary).
- In layer mode the row has a **height** field (mm, step 0.01, `min` above zero,
  default = the preferences value) and a **count** field (`min=1`, integer step,
  `max` such that `count × height ≤ 100`, the existing depth cap).
- The height field is per group and initialised from the preference; editing it
  re-expresses the *same* stored millimetres as a new count, so changing height
  from 0.2 to 0.1 turns 5 layers into 10 layers and does not move the geometry
  (AC5). That is deliberate: the height is the ruler, the count follows.
- Typing a count is the only edit that moves geometry in this mode.
- **Amended by spec 0042 §2:** The count field now carries the sign for insert
  depth. The count is a signed integer in `[−maxCount, −1] ∪ [1, maxCount]`; negative
  = inward, positive = outward. The Direction dropdown is removed. `signedCountText`
  displays the signed fractional ratio for off-grid values. Underprint/base counts
  remain `≥ 1` (positive-only). Typing `0`, a non-integer, an empty value or an
  out-of-cap value is refused without an undo step (AC3/AC7).
- The Placement panel's `#depth` shows the same formulation for the active
  group and accepts the same input; the two cannot disagree because both read
  the one stored value.

## The layer-height source

**A user-set value, defaulted app-wide, overridable per group. inlayr does not
read a slicer or a printer profile, and it does not guess.**

- The default is `layerHeight: 0.2` mm — the common FDM height, and the one that
  makes the specs' worked examples (0.4 mm base = 2 layers) exact. It is a
  **user setting**, agreed by the owner (2026-12-14, `docs/open-questions.md`
  item 11): no file is consulted, so the number is the printer's, entered once,
  rather than one slicer's opinion.
- **Nothing is read from a file — settled, not pending.** A 3MF's slicer
  settings live in `Metadata/model_settings.config`, which is BambuStudio's
  private format; ADR-0018 refuses to write it and ADR-0028 the same stance
  refuses to read it. STL carries no layer height at all (spec 0023's file-units
  section). A G-code file is not an input.
- **The limitation is stated in Help**, in the owner's words: the app knows the
  depth you type, not your slicer's layer height, so set it once in Settings and
  per group when a print uses variable layers.
- **Height follows the unit setting** (spec 0023): 0.2 mm shows `0.008 in` in
  imperial, and its `step` converts the same way (`0.01 mm → 0.0004 in`). The
  **count is unitless** and never converts.

## Which of the two numbers shows where

Millimetres never disappear. They are what the wall behind the pocket is measured
in, what a caliper reads and what the project stores, so the formulation is
always shown *beside* the millimetres, never instead of them:

| Surface | Distance mode (default) | Layer mode |
|---|---|---|
| Depth field | `-1.00 mm` | `0.2 mm × 5`, with `= -1.00 mm` beside it |
| Group card summary (`transformSummary`) | `… · -1.0 mm` | `… · -1.0 mm (5 × 0.2)` |
| Depth status after an edit | `Ruby: -1.00 mm inward.` | `Ruby: 5 × 0.2 mm = -1.00 mm inward.` |
| Wall warning (spec 0016) | `… is 1.3 mm deep but only 1.0 mm of material` | `… is 1.3 mm deep (6.5 × 0.2 mm) but only 1.0 mm of material` |
| Group picker row | `-0.5 mm inward` | `-0.5 mm (2.5 × 0.2) outward/inward` |
| Drag readout, nudge | unchanged | unchanged — a drag is continuous, not a layer count |
| 3MF, project file | millimetres | millimetres, unchanged |

A fractional count in a warning is the honest read: it is exactly the fact that
the floor does not land on a boundary. It is one click away from fixed on the
card.

## Interaction with the depth and wall-thickness rules

- **No rule changes.** `depth >= wall` still compares millimetres, the pocket is
  still `insertDepth`, the cap is still `|depth| ≤ 100` mm, and zero still
  excludes the group. Layer mode changes entry and display, nothing downstream —
  the same stance ADR-0025 took for units.
- **The cap in layer mode** is `count × height ≤ 100`: the count field's `max` is
  `Math.floor(100 / height)`, so the existing limit needs no new rule.
- **Zero depth is not expressible as a count.** A count has a `min` of 1; a group
  is excluded by unchecking Visible or by typing `0` in distance mode. Stated,
  because a zero-count field would otherwise read as "no layers" and be mistaken
  for no pocket.
- **The warning message gains the formulation** in layer mode (table above) so
  the fix — one layer less — is the number in the message.
- **Wall warnings do not round up.** The measured wall is a millimetre figure
  from a raycast (spec 0016); it is not snapped to the grid, because a wall is
  the part's thickness, not a printed stack.

## Interaction with underprint layers (spec 0025)

Spec 0025's `UnderLayer.thickness` follows the **same convention**, per band and
independently, because a base band is printed by the same printer:

- In layer mode, a band is entered as `height × count` with the same two fields,
  defaulting to the group's height (so the whole stack shares one ruler unless
  the user changes a band), and the product is what is stored in
  `UnderLayer.thickness`.
- The default band is `2 × 0.2 mm = 0.4 mm`, which is what spec 0025 already
  defaults to and is exact on the grid.
- The group's **total** (`|depth| + Σ thickness`, spec 0025's wall rule) is
  displayed as a whole count when every part is on the grid:
  `total 1.3 mm (6.5 × 0.2)` shows the fraction honestly when a part is not.
- In layer mode the depth status names both: `Ruby: 5 × 0.2 mm insert + 2 × 0.2
  mm base = 1.40 mm`.
- Nothing in spec 0025's geometry changes: bands abut, the pocket follows the
  stack, no seat allowance.

**Spec 0026's outline** takes the group's depth and therefore needs no
formulation of its own; its card shows the group's depth in the group's form.

## Persistence

- **Preferences (spec 0022), additive, no version bump**, for the same reasons
  spec 0025 gives: the version-1 parse fills defaults and copies a field only
  when its type matches, and a bump would reset every setting on a downgrade.

  ```ts
  depthForm: DepthForm;   // default 'distance' — today's behaviour
  layerHeight: number;    // default 0.2, millimetres, must be finite and > 0
  ```

  `parsePreferences` refuses a `layerHeight` that is not a positive finite number
  (that field alone falls back to `0.2`, `repaired: true`) and a `depthForm` that
  is not one of the two strings.
- **A per-group override of the height** lives on the group and is written to the
  project by spec 0025's version 7 hop as `group.layerHeight?: number`, absent
  meaning "the device default". It is a ruler, not a geometry value; a file
  opened on a device with a different default still generates exactly the same
  mesh, because `depth` in millimetres is unchanged.
- **The per-group mode is not stored in the project.** Opening a project authored
  in layer mode on a device set to distance shows `-1.00 mm`, which is the same
  part; the geometry is identical because the snapping already happened at
  authoring time. Spec 0023's unit question is settled the same way (ADR-0025,
  `docs/open-questions.md` item 7): the display is the device's, the geometry is
  the file's. This is why this spec adds no project version of its own.
- **One key, written only on a user action** (spec 0021 AC4): changing the
  Settings row writes the preferences document; changing a group's form or height
  writes nothing until Save.

In a group card, the direction selector sits with depth, labels inward as a
pocket and outward as raised, and explains the signed distance and zero.
Changing the direction still flips the stored depth's sign.

## Acceptance criteria

- **AC1** — Defaults change nothing: with `depthForm: 'distance'`, every label,
  value, summary, status and warning renders exactly as today, and `depth` is
  unchanged by switching the device's form and back.
- **AC2** — `toMillimetresForm(0.2, 5) === 1`, `snapToLayers(-0.5, 0.2) === -0.6`,
  `snapToLayers(0.01, 0.2) === 0.2` (a count never rounds to zero), and
  `layersOf(0.2 * 5, 0.2).exact === true`.
- **AC3** — Typing count `5` at height `0.2` in a group card stores `1` mm
  exactly, shows `0.2 mm × 5` and `= 1.00 mm`, and changes the geometry: a
  10×10 mm group's pocket depth is 1.0 mm within 0.001 mm.
- **AC4** — A stored `0.5` mm depth under a 0.2 mm height displays `2.5 × 0.2 mm
  (0.50 mm)`, is **not** modified by the display, and **Snap to 3 × 0.2 mm
  (0.60 mm)** stores `0.6000000000000001` within `1e-9` and one undo step.
- **AC5** — Changing the height from `0.2` to `0.1` on a 5-layer, 1.0 mm group
  shows `10 × 0.1` and leaves every millimetre value identical (`===`), including
  the generated mesh's byte content.
- **AC6** — Ten mode switches and ten height switches leave `depth`, every
  `thickness` and the generated mesh byte-identical: nothing re-parses the
  displayed string.
- **AC7** — Refusals: count `0`, count `-1`, count `abc`, a fraction `2.5`, and a
  height of `0`, `-0.2` or `abc` each leave state and the undo depth untouched;
  `max` on the count is `floor(100 / height)` and the depth cap still holds.
- **AC8** — Rules do not move: the wall warning's numbers are the same in both
  forms for the same state (a 1.3 mm total on a 1.0 mm wall warns in both), and
  the pocket volume is unchanged by the form.
- **AC9** — The formulation appears where the depth does and millimetres never
  disappear: in layer mode the card summary, depth status, wall warning and picker
  row all show both the count and the mm (AC-asserted strings), and the drag
  readout and nudge are unchanged.
- **AC10** — Underprint follows: a 0.4 mm band entered as `2 × 0.2` reads back as
  `2 × 0.2`, the stack's total shows `6.5 × 0.2` for a `-0.5` insert with two
  0.4 mm bands, and the geometry equals the same stack entered in distance mode
  (`===` on every mesh).
- **AC11** — Persistence: `depthForm` and `layerHeight` survive a reload in one
  `localStorage` key (spec 0022 AC8) with no version bump; a `layerHeight` of
  `0`, `-1` or `"0.2"` in the stored document falls back to `0.2` with
  `repaired: true` and leaves the other fields intact; a group's `layerHeight`
  survives save/open at project version 7, and a version 6 file opens with it
  absent.
- **AC12** — Imperial: at `units: 'imperial'` a 0.2 mm height shows `0.008 in`,
  the count stays `5`, and a count typed in imperial mode stores the product in
  millimetres (spec 0023's presentation-only rule).

## Test mapping

AC2–AC6, AC8 and AC10's geometry half are new cases in
`test/depth-form.test.ts`, in the style of `test/units.test.ts` plus
`test/clearance.test.ts` for the mesh comparisons. AC10's card half, AC9 and
AC12 are `test/e2e/depth-form.test.ts`, seeding the preference through
`addInitScript` as spec 0023 describes. AC11's store half extends
`test/preferences.test.ts` and its file half `test/project.test.ts`. AC7
extends the existing depth-field cases in `test/e2e/status.test.ts`.

## Non-goals

- Reading the layer height from a slicer profile, a 3MF's private metadata
  (`Metadata/model_settings.config` included), or G-code. The height is a user
  setting with a 0.2 mm default (ADR-0028, `docs/open-questions.md` item 11).
- Variable layer height inside one group or one face: one height per group's
  depth, and one per underprint band.
- A per-object layer formulation, or a per-face one.
- Snapping values the user did not touch. A value off the grid is reported and
  offered a fix, never moved.
- Making the layer grid authoritative for anything but authoring: the wall test,
  the pocket and the export all stay millimetres.
- Storing the count. It is derived from the millimetres and the height (AC6).
- A "first layer at 0.3 mm" or per-layer-height profile of any kind.

## Seams touched

`src/core/depth-form.ts` (new, or a section of `src/core/units.ts`:
`DepthForm`, `toMillimetresForm`, `layersOf`, `snapToLayers`),
`src/core/groups.ts` (`Group.layerHeight?: number`),
`src/core/preferences.ts` + `src/app/preferences-store.ts` (spec 0022's
`depthForm` and `layerHeight` fields), `src/app/main.ts` (Settings row controls,
the Placement depth field's form, depth status copy), `src/app/group-rows.ts` (the
segmented control, the two fields, the summary, the snap offer, the warning copy),
`src/app/group-picker.ts` (row depth), `src/core/project.ts` (spec 0025's version
7 hop carries `layerHeight`; no hop of this spec's own),
`docs/specs/0022-preferences-store.md`, `docs/specs/0023-unit-preference.md`
(height and count formatting), `docs/specs/0016-wall-thickness-warnings.md` (the
warning's formulation), `docs/specs/0025-underprint-layers.md` (bands follow the
convention), `docs/specs/0026-group-outline.md` (no formulation of its own),
`test/depth-form.test.ts` (new), `test/e2e/depth-form.test.ts` (new),
`test/preferences.test.ts`, `test/project.test.ts`, `test/e2e/status.test.ts`.

## Risks

- **A device-level mode makes the same project read differently on two
  machines.** The numbers differ in form, never in value, and the millimetre
  figure is always beside the count. Accepted for the same reason ADR-0025
  accepted it for units; the alternative is a project version and a file that
  speaks for how it was drawn.
- **The app's layer height is a claim about someone else's printer.** 0.2 mm is a
  default, not a fact, and a print at 0.12 mm shows counts that are wrong until
  the height is changed. Mitigated by the height being visible in the same row as
  the count, and by Help saying where the number comes from.
- **Snapping on typing is a geometry change the user cannot see in millimetres
  alone.** The row prints `= 1.00 mm` beside the count, and the depth status
  repeats it, so the millimetre value is never implied.
- **A second way to enter a number is a second way to get it wrong.** The count
  field's rejects (AC7) and the untouched-value rule (AC4) are the guards; the
  risk is a later "helpful" auto-snap on open, which AC4 and AC6 exist to catch.
- **Two names for "layer" in one app.** Printer layers (this spec) and the
  underprint's base bands (spec 0025) are different things; the UI says
  `layers` for the first and `base 1` / `base layer` for the second, and Help
  states the difference. If the wording slips, the maker reads a band count as a
  printer layer count, which is exactly the confusion this spec exists to remove.

## Open questions

1. ~~**Should the layer height come from the loaded 3MF's slicer settings when it
   has them?**~~ **Answered:** no. The height is a user setting defaulting to
   0.2 mm, and inlayr never reads BambuStudio's
   `Metadata/model_settings.config` — the same stance ADR-0018 takes on writing
   it. A user's own value would have to win over a read one anyway, so the read
   would buy nothing but a dependency on one slicer's private format.
   `docs/open-questions.md` item 11, ADR-0028.
2. **Should a project remember the formulation** (a `depthForm` per group and a
   version hop), so a shared file opens in the form it was drawn in? Today's
  answer is no: the millimetres are identical either way, and it is the same
  question spec 0023 settled for units (ADR-0025, `docs/open-questions.md` item
  7).
3. **Should the wall warning offer the safe count** — "fits 4 layers at 0.2 mm"
   — instead of only stating the millimetres? It is the natural fix on the
   message, but it is a second number the user did not type.
4. **Is one height per group the right grain** for a print with variable layer
   height near the top surface, or does a stack need a height per underprint band
   as well? Today a band inherits the group's height and can override it.
