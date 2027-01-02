# 0037 — Print hints: thin floors and narrow pieces

**Status:** decided by the owner on 2026-12-25; Part A implemented, Part B deferred; not a
launch gate ·
**Horizon:** third of 0037–0039; Part A ships without Part B ·
**Extends:** [0016](0016-wall-thickness-warnings.md)

Owner decisions, 2026-12-25: **Part A is on by default below 0.4 mm and adjustable**; **Part B is a
later opt-in**; **the layer-alignment check is dropped**. No open question remains for this spec.

## Story

As a maker, I want to know when an inlay leaves almost no material under it, or has pieces too thin
to print, so I can change it before I spend the filament.

## What already ships

- **Cut-through:** 0016 warns when the whole stack is as deep as the measured material, or deeper.
  On a 10 mm box, −10 and −12 mm warn; −9.7 and −9.9 mm do not. That is the specified rule, and it
  answers play finding 29.
- **Layers:** in layer form, a depth off the grid shows its fraction and offers Snap (0027, 0042).

**The first draft's layer-alignment check is removed.** The group card already covers it. A separate
check would also need to know which way up the part prints: a pocket's depth follows the printer's
layers only when its face lies flat to the bed, and the app does not know that.

Neither part below proves that a job will print. The text never says "safe" or "printable".

## Part A — Thin floor

For each exported inward group, `left = wall − total`, using the wall and stack total that 0016
already measures.

| `left` | Result |
|---|---|
| 0 or less | The 0016 cut-through warning only |
| Above 0, and more than 0.001 mm under the minimum | Thin-floor hint |
| Otherwise, or no wall measured | Nothing |

- **Text:** "Face 1: green leaves 0.30 mm of material under it." Use field precision, not the
  one-decimal summary: finding 10 shows how two rounded numbers can look equal. Below 0.01 mm, say
  "less than 0.01 mm". Where the amount would print the same as the minimum, in either unit, say
  "just under 0.40 mm".
- **Setting:** in the sidebar's Settings, "Warn when less than [0.40] mm is left under an inlay
  (0 turns it off)", **on by default at 0.40 mm** (owner, 2026-12-25). Zero turns it off. A minimum
  under 0.005 mm, which would read 0.00, is stored and read as 0. It is a device preference in
  millimetres, shown in the chosen unit, and adds no project field. The 0.4 mm number is a starting
  point, not read from a printer.
- **Limits:** the wall is sampled as in 0016, against the loaded model. Pockets cut from opposite
  faces are not added together, for cut-through or for this hint.

## Part B — Narrow pieces

Opt-in and off by default (owner, 2026-12-25), until the maker enters a width: "Warn about pieces
narrower than [ ] mm". Not part of Part A's change.

Generate checks each exported band after placement, clearance, outline and face trimming. A
separate piece is narrow if it disappears when its edge is moved inward by half the width, less
0.001 mm. Measured with a 0.4 mm width: a 0.3 mm bar and a 0.3 mm ring disappear; 0.4 mm and 0.5 mm
bars do not.

- **What it misses:** a thin neck joining two wide areas, or a thin web beside a hole, because the
  piece as a whole survives. The setting says "Checks separate pieces, not thin parts of a larger
  shape."
- **Why not check those too:** the usual method, shrinking and regrowing the shape, also flags
  every corner. It left residue on a plain square and a large one on a sharp triangle.
- **Text:** one notice for the job: "Narrower than 0.40 mm: Face 1: red (2 pieces), Face 2: rule
  (1 piece)." If a band cannot be measured: "Width not checked for Face 1: red."

## Where it appears

| Place | Part A | Part B |
|---|---|---|
| Canvas feedback | One notice per group, with **Go to group**. Listed after cut-through warnings and the artwork overlap warning, before other risks, and counted as a risk. | One notice for the job, with the other Generate results |
| Updates | Live, with the wall warnings | On Generate; "Previous generate:" once stale; replaced by the next Generate |
| Settings | Minimum floor | Minimum width |
| More drawer | Nothing | Nothing |

A group gets a cut-through warning or a thin-floor hint, never both. Neither blocks Generate or
Export, or changes any value. The folded list shows two notices, so cut-through warnings must sort
first even when a thin-floor hint appeared earlier.

**Artwork overlap** ([0002](0002-pocket-export.md) AC7) is its own warning, raised by Generate. The
check never delays Generate: it starts once Generate shows as done, runs in slices, and an edit drops
its result. It matters more than a thin floor, so it ranks below cut-through and above thin floor,
reads "Previous generate:" once stale, and is replaced by the next Generate. It folds last: it
holds one of the folded list's two places, so only the highest other notice shows beside it and a
second cut-through waits behind **Show all**. On a small screen the other notices give way to it, and
it shortens to the lines that fit ([0041](0041-action-bar-status-centre.md)). When the list
collapses to its button, the button reads "Check overlap". Latest export keeps its own overlap
sentence.

## Acceptance criteria

### Part A
- **A1** — On the 10 mm box with the minimum at 0.4: −9.5 and −9.6 mm give no notice. −9.7 gives
  "leaves 0.30 mm" and −9.9 gives "leaves 0.10 mm". −10 and −12 give only the cut-through warning.
- **A2** — A −9 mm insert with two 0.4 mm base layers gives "leaves 0.20 mm".
- **A3** — −9.996 mm gives "less than 0.01 mm", never "0.00 mm".
- **A4** — The hint appears after the depth edit, without Generate, and goes when the depth becomes
  −5. After Generate and a nudge it remains without "Previous generate:", and Export is enabled
  whenever the result is current.
- **A5** — With a thin floor on the first group and then a cut-through on the second, the
  cut-through is listed first. After adding a failed SVG import, the folded count includes
  "1 error" and "2 risks".
- **A6** — Minimum 0 removes the hint, and 0.2 removes it at −9.7. The value survives a reload.
  Negative, empty and non-numeric entries change nothing, and a saved project does not contain it.
- **A7** — Hidden, excluded and outward groups give no hint. **Go to group** focuses the group's
  depth without changing the selection, values or undo depth.
- **A8** — In inches the hint for −9.7 mm reads "0.012 in", with the same groups listed.
- **A9** — With no preference ever written, the setting shows 0.40 mm and a −9.7 mm insert on the
  10 mm box gives the hint without the maker changing anything. Clearing storage restores 0.40 mm.
- **A10** — At the 0.4 minimum, −9.602 mm gives "leaves just under 0.40 mm" ("just under 0.016 in"
  in inches) and −9.61 gives "leaves 0.39 mm".
- **A11** — A minimum of 0.004 mm shows 0.00 and gives no hint at −9.998; 0.005 mm stays on.
- **A12** — The Settings sentence itself says that 0 turns the hint off.

### Part B
- **B1** — With no width set, Generate gives no width notice for any fixture.
- **B2** — At 0.4 mm, a placed 0.3 mm bar is named, and 0.4 mm and 0.5 mm bars are not. Scaling the
  0.3 mm bar to 200% clears it on the next Generate.
- **B3** — A square and a sharp triangle, both wider than the minimum, give no notice.
- **B4** — A 1 mm bar trimmed by the face edge to 0.3 mm is named. A 0.3 mm bar wholly off the face
  is not named as narrow.
- **B5** — Two narrow pieces in one group and one in another give one notice with counts 2 and 1.
- **B6** — After a nudge the notice begins "Previous generate:". Fixing the width and generating
  again removes it. The 3MF is byte-identical with the check on and off.

## Test mapping

A1–A3 and A10 go in `test/wall.test.ts`, A6 and A11 also in `test/preferences.test.ts`, and the rest
of Part A in `test/e2e/status.test.ts`. B2–B5 are unit tests on a pure function in `test/geometry.test.ts`; B1
and B6 are e2e in `test/e2e/generate.test.ts`.

## Build order

The play review rewrites the cut-through sentence (finding 10) and fixes the notice count (finding
9). Land both first: A5 depends on the count.

## Non-goals

Slicer simulation, structural advice, reading printer profiles, automatic repair, layer alignment,
and combined pockets from opposite faces.
