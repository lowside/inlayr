# 0054 — One object with several parts, or separate objects

**Status:** decided 2026-12-31: exports stay separate objects. The sentence after export is not built.
Both slicer windows were checked again on 2027-01-01, after the OrcaSlicer filament fix. ·
**Issue:** [#118](https://github.com/lowside/inlayr/issues/118) ·
**Changes if approved:** [slicer-compatibility.md](../slicer-compatibility.md) and one sentence in the app.
Only if the hand check fails: [0002](0002-pocket-export.md), [0009](0009-material-mapping.md),
[0017](0017-3mf-model-import.md), [0032](0032-object-scoped-inlay.md), ADR-0003 and ADR-0039

**Charter:** sensitive if the file changes, because it changes what is exported. The project format does
not change in either case.

## Story

As a maker, I want to open my export in Bambu Studio or OrcaSlicer and find every colour in its place
and easy to recognise, so I can choose filaments and slice.

## Recommendation

**Keep separate objects. Do not wrap them in one object.**

Wrapping fixes the command line, but in both slicers it **replaces every part name** with `job`, `job_2`,
`job_3`. In OrcaSlicer all parts also start on filament 1, so the maker has to pick filaments by hand from
that list. Our users work in the slicer windows, not on the command line, and by its source code each window can
already join today's file into one object with the names kept.

The [owner's check](#the-owners-check) confirmed that for places and names, so the first row applies:

| Result of the check | Build |
|---|---|
| Today's coupon has every part in place and named, in both windows, answering **Yes** if asked | One sentence after export: "If your slicer asks to load it as one object with multiple parts, choose Yes." |
| A part of today's coupon is out of place or has lost its name in either window | One object with several parts ([below](#if-the-check-fails-one-object)) |
| The one-object coupon keeps its names in both windows, and its colours are as good as today's | The same: the reason against it is gone |

## The owner's check

The owner loaded `coupon.3mf`, as inlayr exported it, in both slicer windows on 2026-12-31 and answered **Yes**
when asked about one object with multiple parts.

| | Bambu Studio | OrcaSlicer |
|---|---|---|
| Every part in place | Yes | Yes |
| Every part named correctly | Yes | Yes |
| Every part on the right filament | Yes | **No** |

The wrong filaments in OrcaSlicer were a separate bug, [#158](https://github.com/lowside/inlayr/issues/158): joining
the parts would not fix them, since one object also puts every part on filament 1 there (below). Slicer versions were
not noted, and the other three files [listed below](#what-only-a-person-can-confirm) were not reported.

### After the fix for #158

The owner checked both slicer windows again on 2027-01-01:

| | Bambu Studio | OrcaSlicer |
|---|---|---|
| Every part in place | Yes | Yes |
| Every part named correctly | Yes | Yes |
| Every part on the right filament | Yes | Yes |
| Colours | Right | OrcaSlicer's own palette: accepted |

The owner closed #158 with that: separate parts with numbered filaments are enough. To get matching colours in
OrcaSlicer, load the filaments there in slot order. A plain model 3MF has no filament colour list that OrcaSlicer
uses. The tried way to add one, `Metadata/project_settings.config`, makes the file a slicer project, which by
both slicers' source drops the parts to the bed. The measurements and source reading are in
`/Users/lloyd/.orca/bots/thor/memory/reports/inlayr-orcaslicer-colours-2027-01-01.md` (on the owner's machine,
not in this repository).

## What was tested

2026-12-31, macOS 27 arm64, command line only, with temporary settings folders: OrcaSlicer 2.5.4 with
the `test/slicer-gate/` profile, and Bambu Studio 02.09.02.65 with its own X1 Carbon 0.4 mm profile. Files: the
four captures from slicer-compatibility.md, and small box models made with inlayr's own writer. "One
object" is the same file with only the build changed: one object made of `<components>`, named `job`.

| Question | Separate objects (today) | One object |
|---|---|---|
| Positions | Each body is dropped to the bed: the coupon's top ring goes from Z 6.5 to 0 | All kept |
| Slicing where the file places it | Both refuse the coupon and the hollow box (155, colliding paths) | Both slice them |
| Slicing with auto-arrange on | **Exit 0, but wrong:** the inserts are laid out beside the model | Correct |
| Names | Kept | **Lost in both:** `job`, `job_2`, … |
| Filament, Bambu Studio | Follows our materials: 1, 2, 3, 4 | **All on 1** |
| Filament, OrcaSlicer | All on 1 | All on 1 |
| Order of the bodies | Sometimes shuffled on loading | Kept in both |
| Overlapping artwork | Refused | OrcaSlicer prints the later part on top: with the two swapped, 50.6 and 101.0 mm³ swap too |
| Artwork flush with the bottom only | Slices. Refused if two drawings overlap there, or in a raw export | Slices |

- A model placed around 0, 0 is off the bed. Both forms then need auto-arrange, or a window that centres it.
- The overlap test needed a filament per part, so it used the same private settings as the CI gate. The
  same run in Bambu Studio put all plastic on one filament, so its print order is **not proven**.
- Giving the wrapper its own material changed nothing in OrcaSlicer. Not tried in Bambu Studio.
- PrusaSlicer 2.6.0's command line took the one object apart again into named objects, so wrapping gains nothing
  there.
- Bambu Studio crashed in eight runs with its default profile or with filament files made for this test.
  Seven were one-object files. The same kind of file sliced with the X1 Carbon profile. The cause is
  unknown and today's file was not run the same way, so this counts neither for nor against wrapping.

### What the source code says about the windows

Read in the same versions. The owner's check agrees on places and names after **Yes**; the rest is **not observed**:

- **Bambu Studio** joins separate objects into one without asking, keeps their names and order, and offers
  colour matching for each part.
- **OrcaSlicer** asks "should the file be loaded as a single object with multiple parts?" **Yes** joins them and
  keeps the names. **No** leaves the inserts wrongly placed.
- Both do this only when the objects start at **different heights**. If all artwork is flush with the bottom, they
  stay separate: in the right place, but one can be moved without the others.
- With one object, both name the parts after the object. Bambu Studio's window still reads each part's colour.

### Can inlayr load its own exports?

Yes, both forms. Tested on 15 files: after the merge the Model picker does, the triangles and their order are identical.
But `parse3mf` returns the one object as **a single body** with the wrapper's name and the model's colour.
A maker sees no difference. Our tests would: 0009 AC9 and the test files that read exports body by body.

## Models with several bodies, and the owner's decision

The owner decided that a pocketed export has **one object per source body**
([open question 25](../open-questions.md), ADR-0039, spec 0032).

**One object for everything conflicts with that.** Each body would keep its own mesh and pocket in the file, but the
slicer would list them as parts of one object, not as objects to move on their own.

Two things to know before choosing:

- By its source code, Bambu Studio's window already joins such a job whenever heights differ, which any
  top-face inlay causes. The decision may already not reach the maker.
- One object **per source body**, each holding its own inserts, would respect the decision. It worked for two boxes
  side by side. For a box resting on another, both slicers dropped the upper box 5 mm and refused to slice. An
  insert that crosses two bodies also has no single owner.

## Options compared

| Option | Good | Bad |
|---|---|---|
| **A. Separate objects, plus one sentence (recommended)** | Names stay; no file change; keeps the owner's decision | The untouched file still fails on the command line; **No** in OrcaSlicer gives a wrong layout |
| B. One object | No question; positions always right | Names lost; conflicts with the owner's decision |
| C. One object per source body | Keeps the decision | Stacked bodies break; names lost |
| D. One object plus private slicer settings | On loading from the command line, both kept positions, names and filament numbers | The charter rules out private slicer data. Only the owner can change that ([#61](https://github.com/lowside/inlayr/issues/61)) |
| E. Let the maker choose at export | Covers everyone | A question most makers cannot answer (charter 1) |

## What only a person can confirm

The owner's check settled the decision with the first file. The rest stays useful but decides nothing.

Four files, in **Bambu Studio** and in **OrcaSlicer**, opened with File > Import in an empty project.
Follow the [hand check](../slicer-compatibility.md#hand-check-about-ten-minutes) for each and answer **Yes** to a
multiple-parts question.

| File | Look for |
|---|---|
| `coupon.3mf`, as exported | Was there a question? Is each part in place and named? How many colours were offered, and are the filaments right? |
| `coupon-one-object.3mf` | The same. Are the names really lost? |
| `two-boxes.3mf`, as exported, each box with a top inlay | One object or several? Can one box be moved with its inlay? |
| `underside.3mf`, as exported, two overlapping drawings flush with the bottom | Does it slice? Which drawing is on top in Preview? |

Also only visible there: OrcaSlicer after **No**, and whether auto-arrange pulls separate objects apart.

## Acceptance criteria

- **AC1** — A person has loaded today's coupon in both windows, and places and names are recorded. Met by
  [the owner's check](#the-owners-check).
- **AC2** — The PR that follows names the row of the decision table it is based on.

If separate objects stay:

- **AC3** — After an export with at least one insert, the message ends with the sentence above. **Latest
  export** and Help say it too. An export with no insert does not show it.
- **AC4** — The 3MF is byte-for-byte what it was for the same job.

### If the check fails: one object

- **AC5** — The build has exactly one item. It points to one object whose components list every body once: source bodies
  first, then inserts in drawing order (0009 AC5).
- **AC6** — Meshes, names, materials and legend are unchanged. There is no private slicer file.
- **AC7** — The slicer gate slices the untouched `example.3mf` and `coupon.3mf` with exit 0, with volume and layers within
  1% of the expected totals. The per-filament check stays, and still uses its private settings.
- **AC8** — In both windows the one-object coupon has every part in place, recorded by a person.
- **AC9** — inlayr opens an old and a new export of the same job as identical geometry.
- **AC10** — The owner has agreed to the change in open question 25, and ADR-0039 and spec 0032 say so.

## What changes for people

- **If objects stay separate:** one more sentence. Files and projects are the same.
- **If one object:** the slicer lists one object with numbered parts. Old projects open as before and need a new
  export to get the new form. Old exports still load.
- **Backing out:** remove the sentence, or restore one build item per body. Neither touches saved projects.

## Build steps

1. **Check files.** A small script writes the three extra files from inlayr's writer, and the hand check gains
   their rows. No app change.
2. **A person does the check** (AC1). Done: objects stay separate.
3. **One product PR**, chosen by the decision table: the sentence (AC3, AC4), or one object (AC5–AC10).

For one object the change is in `serialize3mf` (`src/core/threemf.ts`). `scripts/slicer-gate.mjs` then no
longer needs to wrap. The object count in `scripts/slicer-fixtures.mjs` goes up by one. Tests that need single bodies
read them through one test helper; the app's reader stays as it is, because saved projects depend on its triangle order.

## Left out, and why

- **Making the untouched file slice on the command line.** Few makers need it, and the CI gate wraps its own
  copy.
- **Private names or filament numbers.** Ruled out by the charter and ADR-0018.
- **Filament numbers in OrcaSlicer by a standard route.** Standard colour groups give separate objects their
  filaments there, and exports now carry them: [#158](https://github.com/lowside/inlayr/issues/158), spec
  [0009](0009-material-mapping.md). It did not work with one object.
- **Moving bodies onto the bed or the plate centre.** It would change the positions the maker entered.
- **PrusaSlicer's window.** Untested, and not part of the hand check.

## Open choices

1. ~~**Panel:** wait for the check, or accept lost names and build one object now?~~ The check is done.
2. **Owner, only if one object is built:** may source bodies become parts of one object?
3. **Owner:** should private slicer settings stay ruled out? Option D gave the best command-line result.
4. **Panel, only if one object is built:** what is the object called? Every part shows this name. The
   model's file name is suggested.
