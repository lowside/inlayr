# Slicer compatibility evidence

**Status: the owner checked import in both windows once; the rest is command-line observation.**
On 2027-01-01, after the fix for #158, the owner checked Bambu Studio and OrcaSlicer:
parts were in place and named in both, on the right filaments in both, and Bambu
Studio's colours were right. OrcaSlicer shows its own palette, which the owner
accepted ([spec 0054](specs/0054-one-object-export.md#after-the-fix-for-158)).
Limits: carrying the file's colours into OrcaSlicer would need a slicer project export,
which is not done
(report: `/Users/lloyd/.orca/bots/thor/memory/reports/inlayr-orcaslicer-colours-2027-01-01.md`,
on the owner's machine, not in this repository), and the local slicer gate compares
against OrcaSlicer 2.5.4.
Slicer versions and file hashes were not recorded, so the check is not tied to the
captures below. It does not establish repair behaviour, slice preview or
printability, and the full [hand check](#hand-check-about-ten-minutes) has not been
recorded. Spec [0009](specs/0009-material-mapping.md) AC11 is untested, and an older
Bambu Studio 2.9.2.65 observation recorded there belongs to different exports.

## Capture: isolated, reproducible app workflow

From the repository root, with dependencies and Playwright Chromium already
installed, choose a **new empty local directory** (the capture overwrites the
four names below). The command starts its own Vite server and temporary Chromium
context; it does not use an existing browser profile or user projects. It drives
inlayr's real controls and saves actual Export 3MF downloads, not synthetic 3MF
writer output. No slicer or printer is launched.

```sh
mkdir -p .tmp/slicer-run-01
INLAYR_SLICER_FIXTURES="$PWD/.tmp/slicer-run-01" npx vitest run --config vitest.e2e.config.ts test/e2e/slicer-fixtures.test.ts
node scripts/slicer-fixtures.mjs "$PWD/.tmp/slicer-run-01" > .tmp/slicer-run-01/inventory.jsonl
```

A failed capture is not a compatibility result. Resolve the failure before
using any partially written files; do not reuse an old inventory. All exports
are pocketed. The capture creates:

| File | Contents | Bodies / colours |
|---|---|---|
| `example.3mf` | Bundled 60 × 25 × 6 mm slab and six-group logo, defaults. For colour-to-filament mapping. | 7 / 7 |
| `example-4-slots.3mf` | The same job after merging slot 7 into 4, 6 into 3 and 5 into 2 (spec 0038). | 7 / 4 |
| `coupon.3mf` | Synthetic 40 × 40 × 10 mm box, offset from the origin. Face 1: inward 0.5 mm red square ring with a square hole over a white 0.4 mm underprint. Face 2, opposite: `BO` text raised 0.5 mm, with counter holes. | 4 / 4 |
| `hollow.3mf` | Synthetic 40 × 30 × 10 mm box with a sealed cavity and 2 mm walls; the same ring, inward, with a 0.4 mm white outline band. Three slots. | 3 / 3 |

`inventory.jsonl` records SHA-256, byte count, object count, unique-colour count
and declared colours from the exact files, and fails unless the counts match the
table. These are archive observations only. Preserve the files unchanged and use
**the same bytes**, verified by hash, in every slicer. Record the app commit and
any local changes; hashes vary between captures.

## Automated check: OrcaSlicer in CI

`.github/workflows/slicer.yml` captures the four files as above, slices
`example.3mf` and `coupon.3mf` with OrcaSlicer 2.5.4 on Linux and compares the
result with
`test/slicer-gate/expected.json`. It is **advisory**: a failure shows as a red
`slicer-gate` check with a warning, but the check is not required and the
workflow does not fail. The download is pinned by SHA-256 and cached.

`scripts/slicer-gate.mjs` decides on volumes, because OrcaSlicer exits 0 on
broken files. It fails when any of these differs from the expected file:

- the volume printed with each filament, by more than 1%;
- the number of layers;
- the volume of any layer, by more than 1%.

Each run also slices four damaged copies of the coupon: a broken mesh, a missing
body, a body shifted by 1 mm and two overlapping bodies. The check fails if the
comparison does not notice one of them.

It then loads all four captures **untouched** and fails unless OrcaSlicer gives every
part the filament number of its slot. A copy of the coupon without its colour
groups, as exports were before #158, must fail that comparison.

What it does not show:

- **Slicing with the file's own filaments.** OrcaSlicer's command line refuses to slice
  our bodies as separate objects where they are, so for the volumes the script wraps
  them, meshes unchanged, as parts of one object and assigns each part its filament.
- **Colours in the window.** See step 3 of the hand check.
- **A real printer.** `machine.json`, `process.json` and `filament.json` in
  `test/slicer-gate/` were written for this check and hold only the settings it
  needs, not a vendor profile. They print solid at 0.1 mm layers, so printed
  volumes follow the model: within 5% of each body's mesh volume when recorded.

To run it locally, capture the files, then:

```sh
ORCA_SLICER=/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer node scripts/slicer-gate.mjs "$PWD/.tmp/slicer-run-01"
```

After an intended change to the example, the coupon, the profile or the
OrcaSlicer version, add `--record` with the pinned version to rewrite
`expected.json`. Explain every changed volume in the PR.

## Hand check (about ten minutes)

<!-- hand-check:start -->
Do all four files in **Bambu Studio**, then files 1 and 3 in **OrcaSlicer**.
Do not print, connect a printer or save over a project of yours.

**For every file**

1. Start a new, empty project. Use File > Import for 3MF files (not Open
   Project).
2. If it asks whether to load the file as **one object with multiple parts**,
   answer **Yes**. Note every question it asks and what you answered.
3. If a colour or filament matching window opens, note how many colours it
   lists, then accept what it proposes without editing. If none opens, note that.
   OrcaSlicer is expected to open none and to take only the filament **number** from the
   file: part by part, compare it with the order of colours below (grey 1, red 2, …).
   The colours shown are those of the filaments loaded there.
4. Check the parts list, then the colours and positions on the model. Each
   insert must sit in its pocket on the face named below, not dropped to the
   bed or moved aside. Moving the whole model to mid-plate is fine.
5. Click **Slice plate** and look at Preview. Note any warning.

| # | Open | You should see |
|---|---|---|
| 1 | `example.3mf` | A flat 60 × 25 × 6 mm bar with a logo flush in the top. 7 parts: `Model` (light blue-grey) and `Face 1:` `cube-top`, `cube-left`, `cube-right` (three dark greys), `inlay-top`, `inlay-side` (two limes), `wordmark` (near black). 7 different filaments. |
| 2 | `example-4-slots.3mf` | The same shape and 7 part names in only **4 filaments**, no lime: bar light blue-grey; `cube-top` + `inlay-top` one grey; `cube-left` + `inlay-side` a darker grey; `cube-right` + `wordmark` the darkest. |
| 3 | `coupon.3mf` | A 40 × 40 mm box, 10.5 mm tall with the text. 4 parts, grey, red, white, black. Top: red square ring, grey showing in its hole. In Preview the ring is red for the top 0.5 mm and white for the 0.4 mm below it. Underside: black `BO` standing out 0.5 mm, readable (not mirrored), holes in B and O open. The box rests on the letters, so a support or floating warning is about that. |
| 4 | `hollow.3mf` | A closed hollow 40 × 30 × 10 mm box. 3 parts, grey, red, white. Top: red ring with a thin white border along both its outer edge and the edge of its square hole. Drag the layer slider to the middle: only a 2 mm wall, **empty inside**, no infill. A warning about the unsupported cavity roof is expected geometry. |

**If something differs:** write it in the table, and take a screenshot of the
window (with the parts list visible) into the folder that holds the files. Do
not correct it in the slicer first.

| | Bambu 1 | Bambu 2 | Bambu 3 | Bambu 4 | Orca 1 | Orca 3 |
|---|---|---|---|---|---|---|
| Questions asked, answers | | | | | | |
| Colour window: shown? colours listed | | | | | | |
| Part names and count right? | | | | | | |
| Colours / filaments right without editing? | | | | | | |
| Positions right? | | | | | | |
| Preview right? Warnings | | | | | | |

Bambu Studio version: ______ OrcaSlicer version: ______ Printer chosen: ______
<!-- hand-check:end -->

A blank cell means untested, not passed. PrusaSlicer is not part of this check
and is untested on these files. Roadmap row S also asks for the fuller record
below.

## Slicer run protocol

The operator must first arrange a separate clean session with disposable
settings and no open user project for each application. If the application
cannot be isolated without modifying an existing profile, leave it untested.
Do not save over user files, connect a printer, print, or install/change shared
profiles. Record operating system, architecture, slicer full version/build,
disposable profile/printer and nozzle, layer height and other relevant slice
settings. Use comparable settings where supported; do not silently apply them
to the user's profile. Capture screenshots of dialogs, object list, aligned
parts and slice preview with the file name and hash associated in the notes.

For each application (Bambu Studio, OrcaSlicer, PrusaSlicer), separately, and
for each captured file, follow the hand check above and also record:

- the exact menu choice and all dialog wording; whether multiple parts become
  one object or separate objects, and whether it rearranged them;
- any repair prompt and the choice made, keeping pre-repair evidence when
  possible. Report no prompt only when observed;
- the colours the mapping window discovers, the mappings it proposes, every
  manual filament assignment needed and any filament-count limitation. Imported
  display colours alone do not prove extruder or filament assignment;
- the slice settings and warnings, and layer numbers and Z heights below,
  through and above the white base, the red insert and the raised text,
  including layers through the text's counters.

Do not claim success from the object list or a single screenshot. If the export
is refused or a check cannot be made, record the reason and mark the remaining
observations untested, not passed. Reproduce an apparent product failure on the
same hash in a fresh session before escalation; retain prompts, settings and
screenshots.

## Slicer-authored 3MF input (separate check)

In an isolated slicer session, export a synthetic model as the slicer's own
3MF into the run directory as `slicer-input.3mf`, and record slicer
name/version, source and dimensions. For the observed PrusaSlicer check below,
the synthetic source is the bundled slab, exported with
`prusa-slicer --export-3mf --output .tmp/slicer-run-01/slicer-input.3mf public/examples/slab.stl`.
Hash it with `shasum -a 256 .tmp/slicer-run-01/slicer-input.3mf`. In a fresh
inlayr session import it via Model, record the prompt/status and visible
geometry, then select a face, add synthetic artwork, Generate and Export. Record
whether each step worked and retain screenshots and the input hash. This check
is not one of the two common exports and is not evidence that arbitrary slicer
projects or their colours/settings are preserved; inlayr merges imported
meshes. If isolation or a native test input is unavailable, mark it untested.

## Command-line observations, 2026-12-31

macOS 27.2.1 arm64; app from `next` at `9b1b627` (no app source changes).
Each run used its own temporary `HOME` and `--datadir`.

| File | SHA-256 | Bytes |
|---|---|---:|
| example.3mf | `2009052013ebaa668ec119fe6cc9d36bf76eea1a41682d00040c8eaff96b0c54` | 91008 |
| example-4-slots.3mf | `8b6e81a9262e5fd98733a6f33ebbd176fcacbd6e2aa826a529c64db000da6a2a` | 90929 |
| coupon.3mf | `7cf9971ef39a0a1b5528bbc6fdf578857ff1693db9615f471bc08e2e97285fe7` | 7833 |
| hollow.3mf | `536244ec16b10b137b68fd0181a88defd66081ead65d068266b8beab9cfdac8d` | 3415 |

**Files themselves** (read with inlayr's own reader): every body is closed; the
source volume plus the inward bodies equals the uncut solid (example 9000 mm³,
coupon 16000 mm³, hollow box 6384 mm³); part names, filament colours and the
legend match the table above.

**Unmodified files**, Bambu Studio 02.09.02.65 and OrcaSlicer 2.5.4:

- `--info` reports each body as manifold, 7 / 7 / 4 / 3 entries.
- `--arrange 0 --orient 0 --slice 0` fails on all four: Bambu Studio returns 155
  (G-code path conflict between the source and an insert). OrcaSlicer returns
  205 with the command line's invalid default profile and, with the
  `test/slicer-gate/` profile, the same 155.
- `--export-3mf` shows the command-line loader makes each body a **separate
  object and drops it to the plate**: top-face inserts end at Z 0, inside the
  source. A window that does the same would put every insert in the wrong place,
  which is why the hand check asks about the multiple-parts question.
- In the same conversions Bambu Studio assigned filament *n* to the body with
  material *n*. OrcaSlicer assigned every body to filament 1. Neither carried the
  colours into its project settings. The windows may behave differently.

**Wrapped as one multi-part object** with a filament per material, as the CI
gate does, OrcaSlicer 2.5.4 sliced all four with the `test/slicer-gate/`
profile. Every filament received plastic (four only for the merged file), and
printed volume was within 0.7% of the files' total. A middle layer of the hollow
box has 25.7 mm³ against 120 mm³ for a solid one, so the cavity stays empty.
This says nothing about colour mapping or the window import.

### Why the unmodified files fail: evidence for multi-part export

Found in the review of this check and reproduced. inlayr writes one build
`<item>` per body, and the command line loads each as a separate object dropped
to the plate, so inserts collide with the source. The meshes are not the cause.
Changing only the build to one object made of `<components>` (standard 3MF, no
slicer metadata, no filament assignment), placed at 100, 100:

- Bambu Studio 02.09.02.65, default profile: all four slice (exit 0).
- OrcaSlicer 2.5.4, `test/slicer-gate/` profile: all four slice (exit 0).

This supports the proposed multi-part export work. It is command-line evidence
only and **unobserved in the windows**, and it says nothing about colour mapping.
From reading slicer source (`looks_like_multipart_object`, not observed), the
windows can merge our separate objects where the command line does not: Bambu
Studio 02.09.02.65 without asking, OrcaSlicer 2.5.4 only on a Yes.

The owner's later window check, above, covers place, names, filaments and colours of the
multi-part export; other window behaviour remains **untested** until the hand check is filled in.

### Filaments in OrcaSlicer after the fix for #158

2026-12-31, OrcaSlicer 2.5.5 command line on macOS 27 arm64, `test/slicer-gate/` profile,
temporary `HOME` and `--datadir`. Files as exported, not wrapped. *Before* is the
files in the table above and two more jobs exported from `next` at `96c0739`; *after* is the
same jobs exported with one colour group per slot and a base material on every triangle. The number is the `extruder` of each part in
OrcaSlicer's own `--export-3mf`.

| File | Before | After |
|---|---|---|
| `example.3mf` | all 7 parts on 1 | `Model` 1, `cube-top` 2, `cube-left` 3, `cube-right` 4, `inlay-top` 5, `inlay-side` 6, `wordmark` 7 |
| `example-4-slots.3mf` | all 7 parts on 1 | `Model` 1, `cube-top` + `inlay-top` 2, `cube-left` + `inlay-side` 3, `cube-right` + `wordmark` 4 |
| `coupon.3mf` | all 4 parts on 1 | `Model` 1, `ring` 2, `ring base 1` 3, `BO` 4 |
| `hollow.3mf` | all 3 parts on 1 | `Model` 1, `ring` 2, `ring outline` 3 |
| Two faces, two colours each | all 5 parts on 1 | `Model` 1, `Ruby` 2, `Jade` 3, `Sky` 4, `Sun` 5 |
| Two overlapping drawings | all 3 parts on 1 | `Model` 1, `Ruby` 2, `Jade` 3 |
| The same, model on slot 4, slot 1 unused | all 3 parts on 1 | `Ruby` 2, `Jade` 3, `Model` 4 |

- Each number is the part's slot in the file's legend, so part, number and colour agree.
- Sliced with auto-arrange on, which lays the parts out side by side, the plastic
  moved from filament 1 alone to every used filament: the coupon went from 16092 mm³ on
  filament 1 to 15828, 135, 108 and 21 mm³ on filaments 1 to 4.
- Bambu Studio was **not run**. Applying the rule in its source (02.09.02.65) to both
  sets of files gives the same number and colour for every part before and after. It reads a
  triangle's own material first; where all triangles of a part agree, the part takes one
  filament and no painting.
- Readers that know only base materials keep them. Blender's 3MF add-on (Ghostkeeper,
  `master`), its parsing code run outside Blender, finds a material for every part before and
  after, 32 of 32 in these seven files. With the colour groups on the objects alone it found none.
- OrcaSlicer's command line does not put the file's colours into its project, and by its source
  the window does not either. It adds missing filaments in colours of its own.

| New capture | SHA-256 | Bytes |
|---|---|---:|
| example.3mf | `531032bf8f70e91c056f233bd8d9bfc780fb73d39598bbd5874f77c18696678e` | 93447 |
| example-4-slots.3mf | `5357ed535164c8f888127ff4c5a1228cd97cd349d784d6aeedcd9aeacbfdaf98` | 93281 |
| coupon.3mf | `bb20cc0c14ee2193dd59760986883c7680f0ac065dbb78aca2676761d4b4f988` | 8154 |
| hollow.3mf | `6243dba729f7cfed9c0f53b7082d92ea77a1ab8bfe4ac8d6ecc6d81f49642f49` | 3665 |

### Slicer-authored input

PrusaSlicer 2.6.0 arm64 exported the bundled 60 × 25 × 6 mm slab STL to 3MF
with `--export-3mf`; input SHA-256
`74391b9f78d857c0a137dbc19a166cbe33eda80f3baa494a273f7e1799204888`.
The coordinator opened that file through inlayr's Model picker, selected the
top face, uploaded the bundled lockup SVG, generated six watertight bodies and
re-exported a pocketed 3MF. The inlayr workflow screenshot is `S-native.jpg`
in the run evidence. This is a slicer-authored slab export, not a native cube
or evidence for arbitrary slicer projects.

For spec 0009 AC10, `hollow.3mf` is a three-slot export. AC11's private metadata
is not in any app export and needs the developer probe.
