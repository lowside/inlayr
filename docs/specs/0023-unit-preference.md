# 0023 — Millimetres or inches, chosen by a visible toggle

**Status:** implemented · **Horizon:** P1.6 · **Owner request:**
2026-12-14 — makers who read their calipers and their prints in inches convert
every number by hand, and every number in the tool today is millimetres.

## Story

As a maker working in inches, I want to read and type every dimension in inches,
without the app's geometry, its saved projects or its exported files changing at
all, so the numbers on screen match the ones on my calipers.

## Current state — every place a millimetre reaches the user

Verified in the tree on `staging`:

| Where | Evidence | What it shows |
|---|---|---|
| Placement panel | `src/app/main.ts`, `X (mm)`, `Y (mm)`, `Depth (mm)` labels | positions and depth |
| Group cards | `src/app/group-rows.ts`, `Depth (mm)`, `Clearance (mm)` labels | depth, clearance |
| Text block | `src/app/main.ts`, `Size (mm)`, `Spacing (mm)` | text size and tracking |
| Group summary | `transformSummary` in `src/app/group-rows.ts` (`x 12.4 · … · -0.5 mm`) | every row and the live handle summary |
| Depth status | `src/app/main.ts` (`Depth -0.50 mm …`), `src/app/group-rows.ts` | depth and clearance after an edit |
| Wall warnings | `src/app/main.ts` (`… cuts through the part: 3.0 mm deep, 2.4 mm of material at its thinnest.`) | depth against material |
| Text warning | `src/app/main.ts` (`Text under 3 mm tall may not print cleanly`) | cap height |
| Picker rows | `src/app/group-picker.ts` (`-0.5 mm inward`) | depth per overlapping group |
| Drag readout | `src/app/viewport.ts` (`Δx 12.4 mm · Δy 3.1 mm`) | live move delta |
| Nudge | arrow keys, 0.1 mm or 1 mm with ⇧ | keyboard move |
| Help and how-to copy | `src/app/main.ts`, quick start, concepts, shortcuts | prose that names mm |
| Export | `src/app/export.ts` | filename stem and piece count only — no dimension |
| `README.md` | product docs | mm only; out of scope, see Non-goals |

Internals are millimetres throughout: `Placement.x/y`, `Group.depth`,
`Group.clearance`, `TextParams.size/spacing`, every `src/core` contour and mesh,
`SMALL_TEXT_MM = 3`, the `depth >= wall` risk test, and the SVG user-unit mapping
in `src/core/svg-viewport.ts` (`96 / 25.4` px per millimetre).

## Design

**One setting, two values, one control.**

```ts
type UnitSystem = 'metric' | 'imperial';   // stored in the preferences object, spec 0022
```

- **Control**: `<select id="units">` in a new sidebar **Settings** row above
  `Faces`, options `Millimetres (mm)` and `Inches (in)`, `aria-label="Units"`,
  always visible — not inside a collapsed `<details>`, which is how spec 0012
  buried the Text form. It sits beside the other always-on pickers.
- **Default: metric.** The internal unit, the 3MF unit, the bundled example's
  dimensions and every shipped spec are millimetres; a first run that silently
  opened in inches would make the existing documentation wrong for the majority
  audience. Locale sniffing is an open question, not a default.
- **Persistence: the preferences object** (spec 0022), field `units`. Device-level,
  not project-level: it survives a reload, the same value applies to every project
  opened on that browser, and no project file changes.
- **Status on change**, naming the invariant so nobody assumes the file changed:
  `Units: inches. Dimensions now show inches; projects and exports stay in
  millimetres.`
- **Change event**: the store's `onPreferencesChange` re-renders labels, values,
  summaries and the open dialogs' copy, so switching units needs no reload and no
  second source of truth.

**Conversion is presentation only.** Two functions, and no other code converts:

```ts
function toDisplay(mm: number, units: UnitSystem): number;   // metric: mm; imperial: mm / 25.4
function toMillimetres(value: number, units: UnitSystem): number; // metric: value; imperial: value * 25.4
```

`1 in = 25.4 mm` exactly (international yard and pound agreement, 1959). Both are
pure and unit-tested. Stored state is always millimetres and is never rounded.

**Formatting and precision.**

- Metric keeps today's precision: 2 decimals for field values and depth statuses,
  1 decimal for summaries, warnings and picker rows.
- **Imperial is 3 decimals by default.** `0.001 in = 0.0254 mm`, finer than the
  coarsest metric line today (0.1 mm) and the resolution inch-scale work is
  specified to (a thousandth). `0.5 mm` → `0.020 in`, `12.7 mm` → `0.500 in`,
  `-0.5 mm` → `-0.020 in`.
- **Rounding: half away from zero at the chosen decimal count**, on the converted
  value: `sign(v) * Math.round(|v| * 10ⁿ) / 10ⁿ`, then a fixed-decimal string.
  `toFixed` alone rounds on binary noise; this rule makes the tie case assertable.
- **No `-0.000`.** An imperial zero prints `0.000 in`, never `-0.000 in`: the
  signed form reads as a small negative depth rather than as nothing.
- **Non-zero never prints as zero.** Start at 3 decimals; while the result is zero
  and the stored magnitude is non-zero, add one decimal, to a hard cap of 6:
  `0.01 mm` → `0.0004 in` (4 decimals), `0.001 mm` → `0.00004 in` (5 decimals).
  The cap is reached only below a stored 0.000013 mm (13 nm), which no field, drag
  or import produces; such a value prints `0.000 in`.
- **Depth `0` is the one true zero**, and it prints `0.000 in` because it excludes
  the group from export — the exact fact the reader needs.
- **The metric path is byte-identical to today**, including `toFixed(1)`/`toFixed(2)`
  and the existing `-0` behaviour, so no shipped test changes meaning.

**Input parsing.**

- Every dimension field stays `<input type="number">`; the browser returns `''` for
  what it cannot parse. The existing guards already treat `''` and non-finite as
  "no change" (`numberField` in `main.ts`, the depth/clearance handlers in
  `group-rows.ts`), and that rule is unchanged: a blank box is the user clearing it
  to type, never a zero.
- Typed imperial values are converted at the moment of input and stored in mm at
  full double precision; display rounds, state does not.
- Rejected, with no state change and no undo step: a unit suffix (`0.5in`), a comma
  decimal separator, a lone `-` or `.`, `NaN`, `Infinity`.
- `min`, `max` and `step` follow the unit: depth's `min="-100"` mm becomes
  `min="-3.937"`, and each metric step converts and rounds to the nearest
  0.001 in — 0.1 mm → 0.004 in, 0.05 mm → 0.002 in, 0.5 mm → 0.020 in, 1 mm →
  0.039 in. Nudge follows the same rule: 0.004 in, and 0.039 in with ⇧.
- Switching units re-renders fields from state; it never rewrites them from the
  displayed string, so no value drifts by repeated conversion.

**Everything user-visible follows the setting**: field labels and values, group
summaries, depth/clearance statuses, wall warnings, the small-text warning, picker
rows, the drag readout, the nudge amounts, and the Help/how-to prose that names a
dimension. Rotation (degrees) and scale (percent) are unitless and do not change.

## What stays in millimetres — stated explicitly

- **All authoring state**: `Placement.x/y`, `Group.depth`, `Group.clearance`,
  `TextParams.size/spacing`, face geometry. A display switch leaves the stored
  values bit-identical.
- **All geometry and thresholds**: contours, extrusions, booleans, the pocket cut,
  the wall raycast, `SMALL_TEXT_MM = 3`, and `depth >= wall` compare in mm and are
  only *rendered* per unit. A threshold never converts.
- **Project files**: unchanged, `PROJECT_VERSION` stays 6, no `units` field. A
  project authored in inches is stored in mm like every other project, so it opens
  correctly on any device and any unit setting.
- **SVG artwork**: its own coordinate system; `viewBox`, `width`/`height` units and
  the px-per-mm factor in `svg-viewport.ts` are about the document, not the UI.

## File units: 3MF, STL, STEP

- **3MF out: always `unit="millimeter"`.** `threemf.ts` writes that literal today
  and must keep writing it whichever unit the UI shows. The `unit` attribute is a
  scaling instruction, not a label: writing `unit="inch"` while emitting mm
  coordinates would shrink the part by 25.4 on import, and no slicer needs it.
- **3MF in: the file's own unit wins.** `parse3mf` reads the model's `unit`
  (`micron`, `millimeter`, `centimeter`, `inch` = 25.4, `foot`, `meter`), scales
  vertices to mm and refuses an unknown unit by name (spec 0017). The display
  setting never touches this path, so an inch-unit 3MF imports at the right size
  even on a metric UI.
- **STL: no unit in the format**, so the bytes are taken as millimetres, as today.
  Nothing about the setting changes that assumption; it is stated in Help.
- **STEP: not a supported input.** The Model picker accepts `.stl,.3mf` only. If
  STEP is ever added, its own declared unit (AP242, almost always millimetres) is
  converted in the importer for the same reason as 3MF: the file speaks for
  itself, the UI does not.
- **No dimension text in an export today.** The 3MF carries body names, colours and
  geometry; the export status line carries a filename and a piece count. So no
  exported *text* changes with the unit. If a dimension is ever written into the
  file (spec 0009's legend), it may follow the display unit in prose while the
  geometry stays millimetres — and it must never change the `unit` attribute.

## Interaction with the existing tests

- **Default metric keeps the suite honest.** With `units: 'metric'` every label
  renders exactly as today, including `Depth (mm)` and `Clearance (mm)`, so the
  assertions that pin that text stay green and become guard rails:
  `test/e2e/open-state.test.ts` (`hasText: 'Clearance (mm)'`) and
  `test/e2e/status.test.ts` (`'mm of material'`).
- **Geometry and state tests never read preferences.** `test/geometry.test.ts`,
  `test/clearance.test.ts`, `test/pocket.test.ts`, `test/wall.test.ts`,
  `test/text.test.ts`, `test/project.test.ts` and the rest of `npm test` are
  untouched: they call `src/core` directly, where the unit never appears.
- **The e2e suite runs at the default.** `test/e2e/harness.ts` sets no preference,
  so a unit test that wants inches must set it explicitly — via the control or by
  seeding `inlayr.preferences` in `addInitScript`, the way the harness already
  seeds `welcomeDismissed`.
- **Numeric field assertions are metric strings** (`'-1.50'`, `'-0.5'`); they stay
  valid at the default and are not made unit-parametric.
- **Storage assertions change once, in spec 0022's test mapping**, not here.

## Interaction with the privacy and storage model

- The setting lives in the single versioned `inlayr.preferences` object (spec
  0022): one key, written only on a user action. Toggling units is such an action,
  so a visitor who switches units and nothing else ends the session with exactly
  one `localStorage` key holding `{ version, welcomeDismissed, units }`.
- **No new network traffic, no new storage medium, no project-file change**: the
  privacy dialog's list of stored facts gains the units field in its existing
  `localStorage` sentence, and nothing else (spec 0021).
- The value is not personal data in any meaningful sense — a two-valued display
  preference, stored locally, never sent. The feedback form's diagnostics do not
  need it; if it is added, it is one more non-file field, like the version string.

## Acceptance criteria

- **AC1** — Fresh storage: `#units` shows `Millimetres (mm)` and every dimension is
  labelled and formatted in mm exactly as today.
- **AC2** — `#units` is visible on first paint without opening any `<details>`, is
  reachable by keyboard alone, and changing it re-renders labels and values without
  a reload.
- **AC3** — Choosing inches changes every surface listed in *Current state*:
  Placement `X`, `Y`, `Depth`, group-card `Depth` and `Clearance`, text `Size` and
  `Spacing` labels carry `(in)`; the group summary, depth status, clearance status,
  wall warning, small-text warning, picker row and drag readout render inches.
  Degrees and percentages are unchanged.
- **AC4** — Formatting: `0.5 mm` → `0.020 in`, `12.7 mm` → `0.500 in`,
  `25.4 mm` → `1.000 in`, `-0.5 mm` → `-0.020 in`, `0.0127 mm` → `0.001 in`
  (a half-away-from-zero tie), `0.01 mm` → `0.0004 in`, `0.001 mm` →
  `0.00004 in` (non-zero extends the decimals), and `0` → `0.000 in` with no
  minus sign.
- **AC5** — Input: typing `0.5` in an inch depth field stores `12.7` mm and
  displays `0.500 in`; switching to mm shows `12.70 mm`; switching back shows
  `0.500 in` again with the stored value still exactly `12.7`.
- **AC6** — Display never mutates state: for every group, `depth`, `clearance` and
  the placement numbers are identical before and after a unit switch and a
  reload (`===`, not a tolerance).
- **AC7** — Rejected input changes nothing: `0.5in`, `0,5`, `-`, `.`, `e5`, and a
  cleared field each leave state and the undo depth untouched.
- **AC8** — Thresholds stay metric: a 2.9 mm text size warns in inches
  (`under 0.118 in tall`) and a 3.0 mm size does not; a group whose depth reaches
  the measured wall warns identically in both units.
- **AC9** — Export is unit-independent: `write3mf` output for the same project is
  byte-identical with the setting metric and imperial, and the `unit` attribute is
  `millimeter` in both.
- **AC10** — Project files are unit-independent: save with inches, reopen with mm,
  and every value and every group matches; the file contains no unit field and its
  `version` is unchanged.
- **AC11** — Persistence: switch to inches, reload, and the UI is still inches
  (one `localStorage` key, spec 0022's object).
- **AC12** — Help and how-to copy that names a dimension follows the unit, and the
  shortcuts row states the current nudge amounts.

## Test mapping

AC4–AC7, AC9 and AC10's value half are new cases in `test/units.test.ts`:
`toDisplay`/`toMillimetres`/formatters are pure, and the export comparison parses
`3D/3dmodel.model` from `write3mf` output with the existing `xml.ts` helpers, in the
style of `test/group-export.test.ts`. AC1–AC3, AC8, AC11 and AC12 are new cases in
`test/e2e/units.test.ts`, which seeds the preference through `addInitScript` and
reads labels and the status line. AC6 and AC10's round-trip half extend
`test/e2e/persistence.test.ts` and `test/project.test.ts` respectively.

## Layer-form display (spec 0027)

Spec [0027](0027-extrusion-layer-form.md) adds a second axis to the same
presentation-only rule: a layer height is a millimetre dimension and follows the
unit (`0.2 mm` ↔ `0.008 in`, with `step` converted like every other), while a
**layer count is unitless** and never converts. A depth in layer form shows both
the count and the millimetre figure, so `toDisplay` still formats every number on
screen and the stored values, project files and exports stay millimetres.

## Non-goals

- Converting the internal unit, the geometry, the thresholds or the project format.
  Millimetres stay authoritative everywhere but the screen and the input box.
- Writing inches into an export, or emitting a 3MF with `unit="inch"`.
- A per-project unit, a per-group unit, or mixed display.
- Unit-aware artwork: SVG coordinates, `viewBox` units and the px-per-mm factor are
  the document's, not the UI's.
- Fractional inches (`3/8"`), feet-and-inches, or a "both units" readout. Decimals
  are final (ADR-0025); the "both units" readout stays an open question.
- Localisation of the unit names or the decimal separator.
- Rewriting `README.md` and `docs/` examples in inches; product documentation stays
  metric.

## Seams touched

`src/core/units.ts` (new: `UnitSystem`, `toDisplay`, `toMillimetres`, the
formatters), `src/core/preferences.ts` (spec 0022's `units` field),
`src/app/preferences-store.ts` (`onPreferencesChange`),
`src/app/main.ts` (`#units` control, the Placement and Text labels, depth status,
wall warnings, small-text warning, nudge step, Help/how-to copy, privacy dialog
copy), `src/app/group-rows.ts` (card labels, summary, depth and clearance
statuses), `src/app/group-picker.ts` (row depth), `src/app/viewport.ts` (drag
readout), `docs/specs/0021-privacy.md` (stored-facts sentence),
`test/units.test.ts` (new), `test/e2e/units.test.ts` (new),
`test/e2e/persistence.test.ts`, `test/project.test.ts`.

## Risks

- **Two truths if any surface keeps a hard-coded `mm`.** The *Current state* table
  is the checklist, and AC3 names each row; a missed string is a wrong number in a
  warning, which is worse than a wrong label.
- **Round-trip drift.** Displaying a rounded value and writing it back on the next
  edit is a slow way to move a 12.7 mm depth to 12.7 ± float. The rule is
  display-only; AC5 and AC6 exist to catch a regression that converts the shown
  string back into state.
- **Imperial precision is coarser than metric at field level** (0.001 in =
  0.0254 mm against 0.01 mm). Accepted: inch work is specified in thousandths, and
  the stored value keeps full precision, so a 12.7 mm depth does not become
  12.6934 mm by being read.
- **The toggle is a new always-visible sidebar control** on a sidebar that spec
  0012 already had to compress. It is one `<select>` in its own row; if the
  Settings row grows past it, that is spec 0012's problem again and the row moves
  into a Settings dialog — see open questions.
- **`0.0004 in` on a shallow depth** is honest but odd-looking. The alternative
  (showing `0.000 in` for a group that does export) is a usability defect, so the
  odd string is chosen.
- **The unit does not travel with a project.** Two people opening the same file
  read different numbers for the same part. That is the device-level decision
  above, taken deliberately (ADR-0025, `docs/open-questions.md` item 7): the file
  records the part, not the reader.

## Open questions

1. ~~**Decimal inches or fractional?**~~ **Answered:** decimal only. No fraction
   parser, no denominator setting, no fraction display; `0.500 in` is the whole
   formatter, so `toDisplay` never needs a tolerance or a between-the-lines rule.
   `docs/open-questions.md` item 6, ADR-0025.
2. **Should the first run follow the browser locale** (US → inches) instead of
   always metric? A wrong guess is one visible toggle away from fixed, but it makes
   the first number a user sees dependent on a header that is often wrong.
3. ~~**Should a project remember its authoring unit** (a project-file field and a
   version bump) so a shared file opens in the units it was drawn in?~~ **Answered:**
   no. The unit stays a device preference in the preferences object, so a shared
   `.inlayr` opens in the reader's unit; the file records the part, not who drew it.
   `docs/open-questions.md` item 7, ADR-0025.
4. **Dual display** — a title or tooltip on each field giving the other unit
   (`0.5 mm / 0.020 in`) — for people who quote one unit and print in the other.
5. **Decimal separators.** `<input type="number">` rejects `0,5` in an
   English-locale browser. Is that acceptable for the owner's workflow, or does the
   field need a text input with its own parser (and then the unit suffix, thousands
   separators and paste become ours to handle)?
6. **Does anything downstream read the unit?** If a slicer profile or a print
   sheet is checked against inlayr's numbers in inches, the display unit becomes
   part of that workflow and should be named in Help.
