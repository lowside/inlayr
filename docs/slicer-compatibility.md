# Slicer compatibility evidence

**Status: CLI observations only; multipart GUI compatibility unresolved.**
The runs below do not establish alignment, colour mapping, repair behaviour or
printability. The older Bambu Studio 2.9.2.65 observation belongs to different,
unidentified exports and is not evidence for these hashes. Spec
[0009](specs/0009-material-mapping.md) AC10 and AC11 were not tested on these
files. These captures predate the print-slot writer. Re-capture and inventory
the current exports before drawing conclusions about their slicer behaviour.

## Capture: isolated, reproducible app workflow

From the repository root, with dependencies and Playwright Chromium already
installed, choose a **new empty local directory** (the capture overwrites the two
names below). The command starts its own Vite server and temporary Chromium
context; it does not use an existing browser profile or user projects. It drives
inlayr's real controls and saves actual Export 3MF downloads, not synthetic 3MF
writer output. No slicer or printer is launched.

```sh
mkdir -p .tmp/slicer-run-01
INLAYR_SLICER_FIXTURES="$PWD/.tmp/slicer-run-01" npx vitest run --config vitest.e2e.config.ts test/e2e/slicer-fixtures.test.ts
node scripts/slicer-fixtures.mjs "$PWD/.tmp/slicer-run-01" > .tmp/slicer-run-01/inventory.jsonl
```

A failed capture is not a compatibility result. Resolve the failure before
using any partially written files; do not reuse an old inventory. The capture
creates:

- `example.3mf`: bundled slab and six-group logo, pocketed, defaults.
- `coupon.3mf`: synthetic 40 × 40 × 10 mm box; inward red square ring with
  a square hole and a default white 0.4 mm underprint on Face 1; outward
  `BO` text, 0.5 mm, on the opposite face. Default source grey and text black
  make at most four colours. Counter holes are a second hole check. The box
  is offset from the origin; both faces must remain aligned with the source.

`inventory.jsonl` records SHA-256, byte count, object count, unique-colour count
and declared colours from the exact files. The inventory command fails unless
the example has seven objects and seven distinct colours and the coupon has
four objects and four distinct colours. These are archive observations only. Preserve both
files unchanged and use **the same bytes**, verified by hash, in every slicer.
Record the app commit and any local changes; hashes can vary between captures.
If the capture does not produce the described coupon, record it as a capture
failure rather than substituting a hand-created file.

## Automated check: OrcaSlicer in CI

`.github/workflows/slicer.yml` captures both files as above, slices them with
OrcaSlicer 2.5.4 on Linux and compares the result with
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

What it does not show:

- **Colour mapping.** OrcaSlicer's command line refuses our bodies as separate
  objects, so the script wraps them, meshes unchanged, as parts of one object
  and assigns each part its filament.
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
for each captured file:

1. Start with an empty isolated session. Import the file once using the normal
   geometry import path. Record the exact menu choice, all dialog wording and
   answers, including whether multiple parts become one object or separate
   objects. Do not accept an automatic rearrangement as alignment evidence;
   record whether it occurred.
2. Record any repair prompts and choice; retain pre-repair evidence when
   possible. Report no prompt only when actually observed. Inspect source and
   insert alignment from both faces, and the hole and text counters; record
   part names, count, recognised colours and whether they match the inventory.
3. Record whether a colour-mapping dialog appears, its discovered colours,
   mappings and each manual filament assignment needed. Imported display
   colours alone do not prove extruder or filament assignment. For the example,
   record any filament-count limitation; the separate coupon is at most four
   colours, not a replacement for the example.
4. Slice only in this isolated session, without printing. Record the exact
   settings and any warnings. In layer preview capture layer numbers and Z
   heights below, through and above the ring's 0.4 mm white base and 0.5 mm
   red insert; also capture layers through the raised text and its counters.
   Actual discretisation depends on layer height and slicing settings. Inspect
   the opposite-face layout and report any missing, shifted or overlapping
   areas; do not claim success from the object list or a single screenshot.
5. If the export is refused or a check cannot be made, record the reason and
   mark the remaining observations untested, not passed. Reproduce an apparent
   product failure on the same hash in a fresh session before escalation; retain
   prompts, settings and screenshots.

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

## Observed results, 2026-12-21

macOS 27.2.1 arm64; app base
`77368a135cf619a6959a29c2249c3852a271fd0b` with local capture changes. The
opt-in app export case passed. Each CLI used isolated `HOME`, `TMPDIR`,
`CFFIXED_USER_HOME`, a separate `--datadir` per input and blocked network; no
writes were made outside disposable profiles. The same files were used for
all three slicers:

| File | SHA-256 | Bytes | Archive objects / declared distinct colours |
|---|---|---:|---|
| example.3mf | `dedfe8e140fc02a9e23328ec9349221880aece7618657a0de4d05e0e2ad69e00` | 90314 | 7 / 7 |
| coupon.3mf | `da508a56406cf9908dd2758edbaaceeb732eab9714fa8a8563bd7d2ff3ba07cb` | 7753 | 4 / 4 |

All three `--info` calls reported seven example entries and four coupon entries,
each `manifold = yes`. These are per-entry CLI reports, not evidence that the
parts are aligned or treated as a single multipart object.

| Slicer | Example and coupon CLI results |
|---|---|
| Bambu Studio 02.09.02.65 | `--arrange 0 --orient 0 --slice 0 --outputdir DIR --export-3mf NAME-sliced.3mf INPUT` returned 155: G-code path conflict between Source and `Face 1: cube-top` (example) or `Face 1: ring` (coupon). Both repeated with fresh data. |
| OrcaSlicer 2.3.2 | The same command returned 205 on both inputs: the disposable profile failed relative-extruder addressing validation, requesting `G92 E0` in `layer_gcode`. Both repeated with fresh data. This is profile validation, not a GUI repair prompt or a diagnosis of the export. |
| PrusaSlicer 2.6.0+MacOS-arm64-202306191404 | `--export-gcode --output OUT INPUT` returned success for both with defaults: 0.4 mm nozzle, 0.35 mm first layer, then 0.3 mm layers. Example: 20 layers, last Z 6.05 mm; coupon: 33 layers, last Z 9.95 mm. G-code creation and these heights do not demonstrate intended multipart registration, including the coupon's intended 10.5 mm overall extent. |

Additional Bambu Studio and OrcaSlicer `--assemble` experiments with arrangement
0 and 1 did not succeed and are not workarounds. PrusaSlicer's alternative
`--dont-arrange --merge` reported path conflicts and returned 139 for both
files. These observations do not establish an inlayr defect or promise
compatibility: first inspect the unchanged inputs as multipart models in clean
GUI sessions using the protocol above.

For all three applications, GUI import choices, repair prompts, part names,
alignment, recognised colours, colour-matching and manual filament steps
remain **untested**. No layer-preview evidence of the underprint, text or holes,
and no actual print, was obtained. The CLI validation messages must not be
described as GUI prompts.

### Slicer-authored input

PrusaSlicer 2.6.0 arm64 exported the bundled 60 × 25 × 6 mm slab STL to 3MF
with `--export-3mf`; input SHA-256
`74391b9f78d857c0a137dbc19a166cbe33eda80f3baa494a273f7e1799204888`.
The coordinator opened that file through inlayr's Model picker, selected the
top face, uploaded the bundled lockup SVG, generated six watertight bodies and
re-exported a pocketed 3MF. The inlayr workflow screenshot is `S-native.jpg`
in the run evidence. This is a slicer-authored slab export, not a native cube
or evidence for arbitrary slicer projects.

Spec 0009's three-slot AC10 and private-metadata AC11 need their own applicable
fixtures and observations; these current colour exports do not implement slots.
