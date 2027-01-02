# 0028 — Source model colour as a remembered preference

**Status:** implemented; owner BambuStudio check pending · **Horizon:** P1.8 · **Owner need:** 2026-12-15 — the
model the artwork is inlaid into always exports as the same blue-grey,
`#aab5c4`, whatever filament the part will print in. A knife scale printed in
black opens in the slicer as grey, and the maker re-assigns it by hand on every
export. The owner wants a colour picker for it, with today's grey staying the
default.

**Body name (owner, 2026-12-25):** the source body is named `Model` on screen and
in the 3MF, so the app and the slicer agree. This spec first kept `Source` as a
non-goal; spec [0045](0045-sidebar-legend-polish.md) replaces that.

**Version 10 contract:** this device setting seeds new projects and older-file
migration only. The project source slot controls model preview and all source
objects in both export modes. This supersedes the pre-slot export and preview
rules below. See [0009](0009-material-mapping.md) for slicer observations.

## Pre-slot baseline

Verified on `staging`:

| Fact | Where |
|---|---|
| The source body is written with a hardcoded `#aab5c4`, once in the raw path and once in the pocketed path | `output()`, `src/app/export.ts` (both `{ name: 'Source', color: '#aab5c4', … }` literals) |
| The source body is always first in the file and always named `Source` | `output()`; roadmap item 14 kept the name then; it is `Model` since spec 0045 |
| The viewport draws the model in the same grey, from its own constant | `SURFACE = 0xaab5c4`, `src/app/viewport.ts`; spec 0018 judged the example's contrast against it |
| `write3mf` writes **one** `<basematerials id="1">` with one `<base name="color_N" displaycolor="#RRGGBBFF">` per *distinct* normalised hex, in first-seen order, and every `<object>` carries `pid="1" pindex="N"` | `write3mf`, `src/core/threemf.ts` |
| The source body takes part in that mechanism exactly like a group body: it is the first body, so its colour is always `color_0`, and a group of the same hex **shares** its `<base>` and `pindex` | `write3mf` deduplication by `normalizeColor` |
| Base names are `color_N`; no material name, slot or extruder is written for any body, including the free-text `material` of underprint layers and outlines | `write3mf`, `ExportBody` (`name`, `color`, `mesh` only) |
| The file's `Application` metadata is `svg-to-3mf`; it is `inlayr` since the rename, and neither Bambu Studio's nor OrcaSlicer's importer recognises either as its own | `write3mf` |
| A model loaded from a 3MF loses its own colours: every object's mesh is merged into one and the colours `parse3mf` recovered are dropped | `mergeMeshes(parse3mf(…).map((body) => body.mesh))`, `src/app/main.ts` (model load and project open) |
| The project file stores the model, faces and groups but no source colour | `serialize`, `src/core/project.ts`, version 7 |
| Remembered settings are one versioned document; fields are added without a version bump and parsed field by field | `src/core/preferences.ts`, spec 0022, ADR-0024 |
| Settings today holds one control, the Default outline preset (spec 0026) | `#settingsSection`, `src/app/main.ts` |
| Spec 0009 (proposed) gives the source a filament slot and colours slot 1 with "today's source grey `#aab5c4`" at default assignment | `docs/specs/0009-material-mapping.md` |

**Does the source colour reach the slicer today?** As far as any colour does:
the source is an ordinary object with an ordinary `pindex`, so a slicer that
reads object-level 3MF materials shows it grey. Spec 0009 tier B records that
BambuStudio's documented import maps a standard file's colours to loaded
filaments **by nearest colour**, and that whether it treats an object-level
`pid`/`pindex` (what inlayr writes) as colour at all is unverified beyond the
owner's own use. This spec changes the value written, not the mechanism, so it
inherits exactly that evidence and that risk.

## Story

As the maker, I want to set the colour the model itself exports in — the colour
of the filament the part prints in — once, and have every export use it, so the
slicer's colour matching puts the part on the right spool without me
re-assigning it.

## Model

One additive field in the preferences document (spec 0022):

```ts
interface Preferences {
  // …existing fields
  /** `#rrggbb`, lowercase. The colour the Model body exports in. */
  sourceColor: string;   // default '#aab5c4'
}

export const DEFAULT_SOURCE_COLOR = '#aab5c4';
```

- **One constant, not three literals.** `DEFAULT_SOURCE_COLOR` lives in
  `src/core/preferences.ts` and replaces both literals in `output()`; the
  viewport's `SURFACE` reads it too (see Preview).
- **The default is today's grey**, so a user who never opens the control gets a
  byte-identical export (AC1).
- **No version bump.** `parsePreferences` copies `sourceColor` only when it is a
  string matching `/^#[0-9a-f]{6}$/i`, lowercased; anything else costs only this
  field (`repaired: true`), and an absent field is the default without marking
  the document repaired. This is the rule `outlinePreset` and spec 0027's
  `layerHeight` follow.
- **Device-level, not per project.** The colour is a fact about the user's spool,
  not about the part, so a shared `.inlayr` exports in the reader's colour, as
  units do (ADR-0025). This spec adds no project field and no project version, and
  the owner declined a per-project override and its version hop (ADR-0029, question
  1 below): spec 0009's slot table is the one project-level answer when it lands.

## Export

`ExportState` gains `sourceColor: string`, read at click time from the
preferences store like every other export input. `output()` writes
`{ name: 'Model', color: sourceColor, mesh }` in **both** branches: raw
(`-inlay.3mf`, the model uncut) and pocketed (`-pocketed.3mf`, the model with
its pockets). The pocket cut does not touch colour; the pieces a pocket splits
the model into (`pocketed.pieces > 1`) are still one `Model` object and share
the one colour.

**3MF implications.**

- **No new mechanism.** The colour travels like any other body's, as spec 0009
  describes: a `<base>` and the Model object's colour group. Nothing is added
  to the archive and `Application` is unchanged (`inlayr`, ADR-0018).
- **A shared colour is a shared material.** `write3mf` deduplicates by hex, so a
  source colour equal to any group, underprint-layer or outline colour makes
  those bodies point at the same `<base>`. A slicer that maps by colour then puts
  the part and that inlay on **one filament**, and the inlay disappears into the
  part in print. The writer is right to do this — one hex is one material — so
  the export completes and the status line says so (AC6). It is the same
  "legal but invisible" stance the outline card takes when an outline matches
  its group's colour (`sameColourWarning`, `src/app/group-rows.ts`).
- **Near colours warn, not just equal ones.** BambuStudio's dialog clusters
  colours and matches each to the nearest loaded filament (spec 0009 tier B), so
  a dark-grey part and a black inlay can land on one spool without being equal.
  AC6 therefore compares with spec 0009's RGB-Euclidean threshold (distance < 32
  of 441) through one shared helper both specs call (ADR-0035), not with string
  equality: equality is distance 0 and is reported by the same test and the same
  sentence.
- **Choosing the spool's real colour is the payoff.** If the source colour is
  the colour of the filament loaded for the part, a colour-matching import has
  the right answer to find. That is all a standard file can do (spec 0009, "What
  cannot be carried honestly").

## Interaction with spec 0009 (implemented)

Spec 0009 replaces each body's hex with a filament slot whose colour is the
printed colour, and gives the source `sourceSlot`, default slot 1, "coloured
with today's source grey `#aab5c4`". With this spec in place:

- **Before 0009 lands**, `sourceColor` is the source body's colour, full stop.
- **With 0009**, `sourceColor` becomes the colour slot 1 is created with
  by the default assignment (new projects and the migration of older ones), in
  place of the literal grey. From then on the project's slot table is the truth:
  editing the selected source slot recolours the source; the preference no longer
  reaches an export whose project already has slots. So the preference is a
  *seed* under 0009, exactly as `outlinePreset` is a template under 0026.
- **0009 AC3** ("adopting slots does not change a file the owner never
  touched") holds against this spec's export, not against `#aab5c4`: a user who
  set a source colour sees it as slot 1's colour after migration.
- **0009's ambiguity warning** (two used slots closer than RGB distance 32)
  subsumes this spec's AC6 once slots exist. The two must use one threshold, so
  this spec's warning should be written as a call into the same helper.

0009's text is updated with a pointer to this section, not rewritten: its
proposal is unchanged except where the source's slot gets its first colour.

## Preview

The model surface **follows `sourceColor`** — shipped as `setSourceColor` on the
viewport plus the preference read in `setModel` — so the preview is the colour the
file exports, which is the app's standing rule ("preview and 3MF cannot drift",
`src/core/groups.ts`). `SURFACE` remains only the fallback when the preference is
missing.

The cost is contrast: the face-pick highlight (`0xB8F200`), the white handles and
the group colours were all judged against blue-grey, and a near-white or near-black
source changes that. **No contrast floor is built** (ADR-0034): it is one more rule
deciding a colour the file does not carry, so the preview would show a shade the
export does not. It is added only if a real part shows the highlight or the
handles disappearing — the owner's reading of question 2 below.

## UI

| Where | Control | Behaviour |
|---|---|---|
| Settings (`#settingsSection`), above Default outline | **Model colour** — an `<input type="color">` and a **Reset** button | Shows the current preference. `input` previews live; `change` writes the preference once (one write per pick, not one per drag of the native picker). **Reset** writes `#aab5c4` and is disabled when the value is already the default |
| Status on change | `Model colour #1a1a1a — exports and previews in this colour.` | Says the scope: every export from this device |
| Export status | Unchanged sentence, plus AC6's warning when it applies: `The model and Left: Black are within 12 of each other in colour, so a slicer puts them on one filament.` | Names every body inside the threshold, and says equal colours through the same sentence (distance 0) |
| Status after a 3MF load | `Use the model's colour #1a1a1a` action at the end of the load status | Offered only when `parse3mf` recovered a colour that is not the reader's white fallback. Pressing it writes `sourceColor` once; ignoring it writes nothing (AC10) |
| Help, Concepts | One line under Export: the model exports in the Settings colour, default blue-grey, and the slicer matches it to a filament by colour | — |
| Privacy dialog | The `localStorage` row adds "or setting the model colour in Settings" to the list of user actions that write the key | spec 0021's invariant: a write only on a user action |

The control is not on the Export section: it is a device setting, and the Export
section holds per-export choices (raw or pocketed).

## Acceptance criteria

- **AC1** — Defaults change nothing: with no stored `sourceColor`, the exported
  archive is byte-identical to today's for the same project in both raw and
  pocketed mode, and the Model object's `<base>` is still
  `displaycolor="#AAB5C4FF"`.
- **AC2** — With `sourceColor = '#1a1a1a'`, the Model object in a **raw** export
  and in a **pocketed** export points at a `<base>` whose `displaycolor` is
  `#1A1A1AFF`; every group body's colour is unchanged.
- **AC3** — `parsePreferences`: a valid hex is copied and lowercased; `'grey'`,
  `'#abc'`, `42` and `null` fall back to `#aab5c4` with `repaired: true`; an
  absent field is the default with `repaired: false`; the document's `version`
  stays `1`; every other field is unaffected by a bad `sourceColor`.
- **AC4** — Storage: a visitor who never changes the control writes nothing
  (spec 0021 AC4 still holds). One pick writes the one key once. Reset writes the
  default value, not a deletion, so a later default change in the app does not
  silently recolour a user who chose grey on purpose.
- **AC5** — No project change: a project saved with any source colour has no new
  field, `PROJECT_VERSION` is unchanged, and opening it on a device with a
  different preference exports in that device's colour.
- **AC6** — Shared colour: when the source colour is within spec 0009's
  RGB-distance threshold of any exported body's colour after `normalizeColor`
  (which includes being equal), export completes, `write3mf` emits one `<base>`
  per distinct hex, and the status line names the source and every body inside the
  threshold. When no body is inside it, no warning appears. The comparison is a
  call into the shared helper of ADR-0035, never an inline string comparison.
- **AC7** — Preview: changing the control recolours the model surface in the
  preview and the result view without regenerating, and Reset restores
  `0xaab5c4`. No contrast floor is applied at any colour (ADR-0034).
- **AC8** — Round trip: `parse3mf` of an export returns a `Model` body whose
  colour is the preference.
- **AC9 (manual, owner's machine)** — Export a pocketed file with the source set
  to the colour of the filament in AMS slot 1 and open it in the owner's
  BambuStudio. Record, beside spec 0009 AC10 in ADR-0018, whether the source is
  mapped to that filament without manual change.
- **AC10** — Post-load offer: loading a 3MF whose body colour is `#1a1a1a` ends the
  load status with the offer naming `#1a1a1a`, and `localStorage` is unchanged.
  Pressing it sets the model colour, one write, and the model recolours. Loading a
  file with no recovered colour, or with the reader's white fallback, offers
  nothing. A `.stl` load never offers it, and the offer never fires on project open.

## Test mapping

AC10 extends `test/e2e/` alongside the model-load path (`window.inlayr`'s status
and the preferences document), since it is a status-line action. AC3 extends
`test/preferences.test.ts`. AC1, AC2, AC6 and AC8 are unit tests on
`output()`'s body list and on `write3mf` output, parsed with the existing
`xml.ts` helpers (`test/group-export.test.ts`; `output()` may need exporting or a
pure `exportBodies(state)` split out of it so the test does not need a DOM). AC4
extends `test/e2e/privacy.test.ts`. AC5 extends `test/project.test.ts`. AC7 is an
e2e check through `window.inlayr` (the material colour of the model mesh). AC9 is
manual and recorded, not asserted.

## Non-goals

- A colour per face of the model, or painting regions of the source. The source
  is one body, one `pindex`.
- Reading the colour of a loaded 3MF model into the preference **automatically**.
  The colour is offered after load and written only on that click (ADR-0036, AC10).
- Filament slots, names or types for the source. That is spec 0009.

## Seams touched

`src/core/preferences.ts` (`sourceColor`, `DEFAULT_SOURCE_COLOR`, parse rule),
`src/app/export.ts` (`ExportState.sourceColor`, both literals, AC6's comparison
through the shared colour-distance helper), `src/app/main.ts` (Settings row,
`state()` wiring, Help and privacy text, the AC6 status, AC10's post-load offer),
`src/app/viewport.ts` (`setSourceColor`, `SURFACE` as fallback only),
`test/underprint.test.ts` (its two `#aab5c4` literals become the constant),
`docs/specs/0009-material-mapping.md` (pointer only, and the one shared helper
ADR-0035 names).

## Risks

- **The payoff is the slicer's.** If spec 0009 AC10 shows BambuStudio ignores
  object-level materials, this control changes what other slicers and inlayr's
  own reader show, and nothing in the owner's slicer. Run 0009 AC10 (or this
  spec's AC9) before building the UI.
- **A shared hex silently merges filaments.** AC6 is the defence. A user who
  sets the part to black and has black text sees the warning on every export;
  that is accurate, but it is noise if they meant it (black text *on* a black
  part, as a texture only). The warning says what will happen; it never refuses.
- **Device-level colour on a shared file.** Two people exporting one project get
  two different source colours. That is the intended reading — the colour is the
  spool — and the owner declined to pin it per project (ADR-0029, question 1).
- **Preview contrast.** Following the colour can make the face highlight or
  white handles hard to see on a light part. No contrast floor is built
  (ADR-0034); this stays a known, unconfirmed risk to be revisited on a real part.
- **The near-colour warning is noisy by design.** A part and an inlay 30 units
  apart warn on every export even when the user wants that pairing. It warns and
  never refuses, and the threshold is spec 0009's (ADR-0035).
- **A bad guess offered as a default.** A 3MF's colour is a claim about a previous
  print, so AC10's offer can be wrong on a file authored elsewhere. It is one
  click, the status line names the hex before the user commits, and ignoring it
  changes nothing (ADR-0036).

## Open questions

1. ~~**Device preference only, or a per-project override as well?**~~ **Answered:**
   device only. No `project.sourceColor` and no version hop; the reading above
   stands, and spec 0009's slot table is the project-level answer when it lands.
   ADR-0029, `docs/open-questions.md` item 12.
2. ~~**Should the viewport model follow the colour?**~~ **Answered:** it follows —
   preview, result view and file are one colour. No contrast floor: it is added
   only if a real part shows the face highlight or the white handles disappearing.
   ADR-0034, `docs/open-questions.md` item 13.
3. ~~**Warn on equal colours only, or on near colours?**~~ **Answered:** near
   colours warn, through one shared helper at spec 0009's RGB-Euclidean threshold
   (< 32 of 441) so 0028 and 0009 cannot drift; equality is distance 0 and reports
   through the same sentence. ADR-0035, `docs/open-questions.md` item 14.
4. ~~**Should a 3MF model's own colour seed the source colour?**~~ **Answered:**
   offered, never silent — the status line after a load offers **Use the model's
   colour**, pressing it writes the preference once, ignoring it writes nothing,
   and a file with no colour or the reader's white fallback offers nothing.
   ADR-0036, AC10, `docs/open-questions.md` item 15.
