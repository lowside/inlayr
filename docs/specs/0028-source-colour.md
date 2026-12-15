# 0028 — Source model colour as a remembered preference

**Status:** implemented; owner BambuStudio check pending · **Horizon:** P1.8 · **Owner need:** 2026-12-15 — the
model the artwork is inlaid into always exports as the same blue-grey,
`#aab5c4`, whatever filament the part will print in. A knife scale printed in
black opens in the slicer as grey, and the maker re-assigns it by hand on every
export. The owner wants a colour picker for it, with today's grey staying the
default.

## Current state

Verified on `staging`:

| Fact | Where |
|---|---|
| The source body is written with a hardcoded `#aab5c4`, once in the raw path and once in the pocketed path | `output()`, `src/app/export.ts` (both `{ name: 'Source', color: '#aab5c4', … }` literals) |
| The source body is always first in the file and always named `Source` | `output()`; roadmap R14 kept the name |
| The viewport draws the model in the same grey, from its own constant | `SURFACE = 0xaab5c4`, `src/app/viewport.ts`; spec 0018 judged the example's contrast against it |
| `write3mf` writes **one** `<basematerials id="1">` with one `<base name="color_N" displaycolor="#RRGGBBFF">` per *distinct* normalised hex, in first-seen order, and every `<object>` carries `pid="1" pindex="N"` | `write3mf`, `src/core/threemf.ts` |
| The source body takes part in that mechanism exactly like a group body: it is the first body, so its colour is always `color_0`, and a group of the same hex **shares** its `<base>` and `pindex` | `write3mf` deduplication by `normalizeColor` |
| Base names are `color_N`; no material name, slot or extruder is written for any body, including the free-text `material` of underprint layers and outlines | `write3mf`, `ExportBody` (`name`, `color`, `mesh` only) |
| The file's `Application` metadata is `svg-to-3mf` | `write3mf` |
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
  /** `#rrggbb`, lowercase. The colour the Source body exports in. */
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
  units do (ADR-0025). Whether a project should also be able to override it is
  open question 1 below; this spec adds no project field and no project version.

## Export

`ExportState` gains `sourceColor: string`, read at click time from the
preferences store like every other export input. `output()` writes
`{ name: 'Source', color: sourceColor, mesh }` in **both** branches: raw
(`-inlay.3mf`, the model uncut) and pocketed (`-pocketed.3mf`, the model with
its pockets). The pocket cut does not touch colour; the pieces a pocket splits
the model into (`pocketed.pieces > 1`) are still one `Source` object and share
the one colour.

**3MF implications.**

- **No new mechanism.** The colour travels as the first `<base>` of the one
  `<basematerials>` group and the Source object's `pindex="0"`. Nothing is added
  to the archive and `Application` stays `svg-to-3mf` (ADR-0018).
- **A shared colour is a shared material.** `write3mf` deduplicates by hex, so a
  source colour equal to any group, underprint-layer or outline colour makes
  those bodies point at the same `<base>`. A slicer that maps by colour then puts
  the part and that inlay on **one filament**, and the inlay disappears into the
  part in print. The writer is right to do this — one hex is one material — so
  the export completes and the status line says so (AC6). It is the same
  "legal but invisible" stance the outline card takes when an outline matches
  its group's colour (`sameColourWarning`, `src/app/group-rows.ts`).
- **Near colours are the slicer's problem too.** BambuStudio's dialog clusters
  colours and matches each to the nearest loaded filament (spec 0009 tier B), so
  a dark-grey part and a black inlay can land on one spool without being equal.
  Whether the warning should fire on near colours, using spec 0009's threshold,
  is open question 3.
- **Choosing the spool's real colour is the payoff.** If the source colour is
  the colour of the filament loaded for the part, a colour-matching import has
  the right answer to find. That is all a standard file can do (spec 0009, "What
  cannot be carried honestly").

## Interaction with spec 0009 (material mapping, proposed)

Spec 0009 replaces each body's hex with a filament slot whose colour is the
printed colour, and gives the source `sourceSlot`, default slot 1, "coloured
with today's source grey `#aab5c4`". With this spec in place:

- **Before 0009 lands**, `sourceColor` is the source body's colour, full stop.
- **When 0009 lands**, `sourceColor` becomes the colour slot 1 is created with
  by the default assignment (new projects and the migration of older ones), in
  place of the literal grey. From then on the project's slot table is the truth:
  editing slot 1 recolours the source, and the device preference no longer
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

The viewport draws the model in `SURFACE`. **Proposed: the model surface follows
`sourceColor`**, so the preview is the colour the file exports, which is the
app's standing rule ("preview and 3MF cannot drift", `src/core/groups.ts`). The
cost is contrast: the face-pick highlight (`0xB8F200`), the white handles and the
group colours were all judged against blue-grey, and a near-white or near-black
source changes that. Whether to follow, keep the grey, or follow with a contrast
floor is open question 2; the recommendation is to follow, because a grey
preview of a black part is the same surprise the owner reported, one step
earlier.

## UI

| Where | Control | Behaviour |
|---|---|---|
| Settings (`#settingsSection`), above Default outline | **Model colour** — an `<input type="color">` and a **Reset** button | Shows the current preference. `input` previews live; `change` writes the preference once (one write per pick, not one per drag of the native picker). **Reset** writes `#aab5c4` and is disabled when the value is already the default |
| Status on change | `Model colour #1a1a1a — exports and previews in this colour.` | Says the scope: every export from this device |
| Export status | Unchanged sentence, plus AC6's warning when it applies: `The model and Left: Black share colour #000000, so a slicer puts them on one filament.` | Names every body that shares the hex |
| Help, Concepts | One line under Export: the model exports in the Settings colour, default blue-grey, and the slicer matches it to a filament by colour | — |
| Privacy dialog | The `localStorage` row adds "or setting the model colour in Settings" to the list of user actions that write the key | spec 0021's invariant: a write only on a user action |

The control is not on the Export section: it is a device setting, and the Export
section holds per-export choices (raw or pocketed).

## Acceptance criteria

- **AC1** — Defaults change nothing: with no stored `sourceColor`, the exported
  archive is byte-identical to today's for the same project in both raw and
  pocketed mode, and the Source object's `<base>` is still
  `displaycolor="#AAB5C4FF"`.
- **AC2** — With `sourceColor = '#1a1a1a'`, the Source object in a **raw** export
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
- **AC6** — Shared colour: when the source colour equals (after `normalizeColor`)
  the colour of any exported body, export completes, `write3mf` emits one
  `<base>` for both, and the status line names the source and every body that
  shares it. When no body shares it, no warning appears.
- **AC7** — Preview, if open question 2 is answered *follow*: changing the
  control recolours the model surface in the preview and the result view without
  regenerating, and Reset restores `0xaab5c4`.
- **AC8** — Round trip: `parse3mf` of an export returns a `Source` body whose
  colour is the preference.
- **AC9 (manual, owner's machine)** — Export a pocketed file with the source set
  to the colour of the filament in AMS slot 1 and open it in the owner's
  BambuStudio. Record, beside spec 0009 AC10 in ADR-0018, whether the source is
  mapped to that filament without manual change.

## Test mapping

AC3 extends `test/preferences.test.ts`. AC1, AC2, AC6 and AC8 are unit tests on
`output()`'s body list and on `write3mf` output, parsed with the existing
`xml.ts` helpers (`test/group-export.test.ts`; `output()` may need exporting or a
pure `exportBodies(state)` split out of it so the test does not need a DOM). AC4
extends `test/e2e/privacy.test.ts`. AC5 extends `test/project.test.ts`. AC7 is an
e2e check through `window.inlayr` (the material colour of the model mesh). AC9 is
manual and recorded, not asserted.

## Non-goals

- A colour per face of the model, or painting regions of the source. The source
  is one body, one `pindex`.
- Reading the colour of a loaded 3MF model into the preference automatically
  (open question 4).
- Renaming the `Source` body. Its name stays (roadmap R14), so a slicer's object
  list is unchanged.
- Filament slots, names or types for the source. That is spec 0009.

## Seams touched

`src/core/preferences.ts` (`sourceColor`, `DEFAULT_SOURCE_COLOR`, parse rule),
`src/app/export.ts` (`ExportState.sourceColor`, both literals), `src/app/main.ts`
(Settings row, `state()` wiring, Help and privacy text, the AC6 status),
`src/app/viewport.ts` (`SURFACE` becomes a setter, if open question 2 says
follow), `test/underprint.test.ts` (its two `#aab5c4` literals become the
constant), `docs/specs/0009-material-mapping.md` (pointer only).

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
  spool — but a project that is the record of an Etsy order may want it pinned
  (open question 1).
- **Preview contrast.** Following the colour can make the face highlight or
  white handles hard to see on a light part (open question 2).

## Open questions

1. **Device preference only, or a per-project override as well?** Options: (a)
   device only, as requested — the colour is the user's spool; (b) device default
   plus an optional `project.sourceColor` that wins when set, at the cost of a
   project version hop; (c) project only. **Recommendation: (a) now**; spec 0009's
   slot table is the project-level answer when it lands, so a separate project
   field would be a second truth for one colour. `docs/open-questions.md` item 12.
2. **Should the viewport model follow the colour?** Options: (a) follow; (b)
   keep blue-grey always and show the export colour only as a swatch; (c) follow,
   with a contrast floor that lightens or darkens the surface when the highlight
   would vanish. **Recommendation: (a)**, revisit (c) if the face-pick highlight
   proves hard to see on a real part. `docs/open-questions.md` item 13.
3. **Warn on equal colours only, or on near colours?** Options: (a) exact hex
   match; (b) spec 0009's RGB-distance threshold (< 32 of 441); (c) both, with
   different wording. **Recommendation: (b)**, through the helper 0009 will use,
   because the slicer clusters by nearness, not equality. `docs/open-questions.md`
   item 14.
4. **Should a 3MF model's own colour seed the source colour?** Today `parse3mf`
   recovers it and the load path drops it. Options: (a) keep ignoring it; (b) use
   it for the session without writing the preference; (c) offer "Use the model's
   colour" in the status line after load. **Recommendation: (c)** — one click, no
   silent write, and only when the file had a colour other than white (the
   reader's fallback). `docs/open-questions.md` item 15.
