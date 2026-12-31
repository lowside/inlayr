# 0048 — Read files correctly, and keep saved work as it was read

**Status:** proposed, for panel review. Nothing is built. ·
**Extends:** [0003](0003-project-file.md), [0017](0017-3mf-model-import.md),
[0039](0039-svg-diagnostics.md) · **Touches:** [0040](0040-local-recovery.md), ADR-0041 (would be
superseded)

**Charter:** principle 3 (geometry is right), 4 (older projects, best effort) and 5 (say what
happened). Sensitive: it changes the project format and what is exported, and prepares a dependency
upgrade.

## Story

As a maker, I want the part I load to be the part in my file, and I want a project I already saved to
print the same as before unless inlayr tells me otherwise.

## Recommendation

**New files are read correctly. Saved projects and drafts keep the reading they were made with, and
say so when that reading is wrong.** The project file records which reading each file was given.

- three stays on 0.187 for this work. The SVG mistakes are corrected in the SVG before three reads it.
- No second SVG reader and no copied code. Each old reading that is kept costs a few lines.
- The three upgrade becomes a separate change that no longer touches geometry.
- Keeping old readings is not a promise forever. [When an old reading may go](#when-an-old-reading-may-go)
  says how one is dropped.

## What happens today

Measured on `43bf9c9` with throwaway scripts, using a 20 × 20 × 10 mm box unless noted.

### Text STL with negative exponents

New loads are refused (ADR-0041). Projects saved before that keep the old reading, which goes wrong in
two ways, depending on where the number stands:

| Negative exponent in | What the old reading makes |
|---|---|
| Z only, a box 0.1 mm high | 12 of 12 triangles, but 10 mm high |
| Y, on one side of the box | 6 of 12 triangles, an open shape |
| X, on every corner | Nothing: "STL contains no triangles" |

So a correct reading can change the size **and** the number of triangles. Saved faces are named by
triangle number, so they could point at a different face.

### Mirrored objects in 3MF files that already open

The box is read inside out: its volume is −4000 mm³. A 6 × 6 mm square, 2 mm deep, on the top face:

| Direction | Mirrored box today | Same box, read correctly |
|---|---|---|
| Inward | Removes 0.0004 mm³. No error. | Removes 72 mm³ |
| Outward | Sits **inside** the model, at 144 mm³, twice its true volume | Stands 2 mm proud, 72 mm³ |

A correct reading keeps every triangle's number and position, but the face turns to point the other
way. Artwork saved on it moves to the other side of the surface and is mirrored left to right.

### SVG

0039 lists the differences between three 0.187 and 0.188. In short, 0.187 gets these wrong: rounded
corners larger than half the rectangle, `translate(…),rotate(…)` with a comma, `translate (…)` with a
space, some spacing in polygon points, colours inherited from a link, `currentColor`, and rectangles
with a negative size. Comparing the two loaders' source shows one more: a `<style>` that comes after
the shapes it styles is ignored.

Some of these change how many shapes a file gives: a polygon goes from nothing to a triangle. Saved
groups name their shapes by number, so a correct reading can put the wrong shape in a group.

## Approaches compared

| | **A. Keep the reading (recommended)** | **B. Correct everything, plus a notice** | **C. Two SVG loaders** (0039 option B) |
|---|---|---|---|
| New files | Correct | Correct | Correct |
| Saved project | Same print. Says when its reading is wrong. | Print changes. Says so. | Same print |
| Saved faces and groups | Always match | Must be matched again when triangles or shapes change number | Always match |
| Project format | Version 15, two small fields | Version 15, or a rule based on version 14 | Version 15 |
| Old code kept | One STL pattern, one 3MF condition, one SVG condition | None of those, but it needs a way to tell which projects changed | The whole 0.187 loader, 3,297 lines |
| Download | No change expected | No change expected | +34 kB, 9 kB compressed (measured) |
| Next three upgrade | Independent | Raises the same question again | Raises the same question again |

### The simpler option rejected

B looks simpler: one reading, one message, no old code. It is rejected for three reasons:

1. **It is not less work.** The old reading of a text STL is one pattern and of a mirrored object one
   condition. Dropping them saves a few lines. In return B must detect which projects changed and
   match faces and groups again.
2. **The notice cannot say what to check.** Artwork may be on another face, on the other side of the
   surface, or in another group. "Check your artwork" leaves the maker to find it.
3. **It changes work the maker already accepted**, perhaps for a second copy of a part they have.

The charter allows B. A is preferred because here it is both safer and smaller, not because old
projects must be kept at any cost.

Two other options were rejected. **Staying as we are** leaves new prints wrong for mirrored objects
and SVGs, with no message. **Upgrading three alone** changes saved projects silently (0039).

## What the user sees

**Loading a new file.** No new message: the file is read as it was drawn.

| File | Before | After |
|---|---|---|
| Text STL with negative exponents | Refused | Loads at its true size |
| Text STL with damaged or missing numbers | Refused, naming the line | Same |
| 3MF with a mirrored object | Loads inside out | Loads the right way out |
| SVG with the constructs above | Wrong shape, place or colour, or missing | As drawn |

**Opening an older project or restoring an older draft.** It looks and prints as it did when it was
saved. If today's reading of a file in it would give a different result, one line says so and stays
there:

| File | Where | Text |
|---|---|---|
| Model | Under the model's name in the sidebar | "Kept as this project was saved. An older inlayr misread this model. To read it correctly, start a new job with the model file." |
| SVG | Under that SVG's row, outside the notes list of 0039 | "Kept as this project was saved. inlayr reads this SVG differently now. Add the file again to use the new reading." |

- The open message also ends with "1 file is kept as it was read before; see the note under its name."
  It names the count, and goes after six seconds as open messages do.
- The line is information. It does not block Generate, Save or Export, and has no dismiss control.
- It goes when that SVG is removed or the model is replaced. Undo brings it back.
- A project whose files read the same both ways shows nothing.
- An SVG on reading 1 or 2 also shows the line where 0039's corrected strokes or left-out shapes would
  change it.

**Adding an SVG to an older project** uses the new reading for that SVG only. Changing stroke mode,
copying artwork to another face and undo keep each SVG's own reading, as they do today.

## Project file, version 15

```ts
interface ProjectModel { /* … */ reader: number }          // new
interface ProjectArtworkEntry { /* … */ parser: number }   // was optional
```

| Reading | `model.reader` | `artworks[].parser` |
|---|---|---|
| Old | 1: as `43bf9c9` reads projects | 1, 2, 3: as in 0039 |
| New | 2: exponents and mirrored objects correct | 4: reading 3 on a corrected SVG |

- **Both numbers are always written.** Today `parser` is left out when current, so its meaning moves
  each time a reading is added, and version 14 needed a migration for that alone. Writing it also
  makes [backing out](#backing-out) possible.
- **Migration 14 → 15** writes `reader: 1`, and `parser: 3` where there is none. It does not look
  inside the files. Older versions go through their existing steps first.
- A missing or unknown number in a version 15 file is refused, as an unknown `parser` is today.
- The model bytes and SVG text are stored unchanged, as now.
- Version 15 files do not open in earlier builds, which say the project is from a newer version.

**Drafts** hold the same bytes as a saved file and open through the same code, so they migrate the
same way and need no code of their own. A draft written by version 15 and read by an older build is
kept and offers Discard only (0040).

## How each file is read

**Text STL, reading 2.** Reads the numbers that the load check accepts today (`NUMBER` in
`src/core/stl.ts`), including negative exponents. Damaged or missing numbers are still refused, with
the same message. The reader and the check become one step, so they cannot disagree. Reading 1 keeps
its pattern. Binary STL is the same in both.

**3MF, reading 2.** A transform with a negative determinant turns the triangles the right way out in
every file, by the rule 0017 AC8 already uses for slicer projects. Two mirrors cancel. Reading 1 does
this only for slicer projects. Nothing else about plain files changes: modifier and negative parts and
dangling items stay as 0017 AC10 says.

**SVG, reading 4.** The parsed SVG is corrected before `SVGLoader` sees it, only where 0.187 is known
to be wrong:

| In the file | Correction |
|---|---|
| Corner radius over half the width or height | Limited to half, for each axis, in the units used |
| Negative width or height | Set to zero, so it is reported as `no-area` |
| `),` between transforms, or a space before `(` | Spacing that 0.187 reads |
| Spacing around polygon and polyline points | Single separators |
| `<a>` | Read as a `<g>`, but it does not become a group of its own |
| `<style>` after the shapes | Moved to the front |
| `currentColor` | The `color` that applies to the shape |

Groups and import notes are taken from the same corrected SVG, so they still match the loader's shapes
by position. A file with none of these reads exactly as in reading 3.

A prototype of the first six rows, about 25 lines, was run on 46 SVGs: 23 written for this spec and
the 23 fixtures in `test/import-fixtures.ts`. In 43, 0.187 and 0.188 gave the same shapes, colours and
positions for the corrected file. The other three were `currentColor` and millimetre radii, which the
prototype left out, and the negative rectangle, where 0.187 gives an empty path and 0.188 none. The
late `<style>` needs a browser test: jsdom does not apply class rules.

**When the "kept" line shows.** The rule is exact: read the file both ways and compare. For a model,
compare triangles and positions; for an SVG, compare the shapes' outlines and colours. If the new
reading refuses the file, that counts as different. Only files with an old number are read twice.
Binary STL is not. The builder may use a cheaper test if it gives the same answer.

## The three upgrade

It stays separate, and comes after this work or never blocks it.

1. three moves to the current version for the 3D view.
2. `SVGLoader` stays at 0.187 through an npm alias, for example
   `"three-svg-reader": "npm:three@0.187.0"`, used by all four readings.
3. The build needs `resolve.dedupe: ['three']`. Measured with Vite: with it the bundle holds one three
   core and is no larger than with three's own loader (249 kB for a test page); without it, two cores
   and 117 kB more.
4. Dependabot then follows `three` again and ignores only the alias.

No code is copied, so `THIRD_PARTY_LICENSES.md` gains a row for the second version, not a notice of a
modified copy. This replaces options A and B in 0039.

**Risk:** a later three core may stop working with the 0.187 loader. The recorded results in
[AC14](#acceptance-criteria) would fail, and the upgrade would wait or an old reading would go. Because
reading 4 corrects the SVG first, it should give the same result on a newer loader; readings 1 to 3
would not.

## When an old reading may go

An old reading stays while it is a few lines. When it blocks something, a later change may remove it.
That change must:

- name the reading and why it is in the way;
- open the affected projects with the current reading and say so, on the same line under the file's
  name; or, where faces or groups no longer match, refuse with the last version that opens the project;
- go through the panel, as any change to old projects does.

The numbers in the file make this exact: inlayr will know which projects to warn about.

## Backing out

- **Before release:** revert the pull requests in `next`.
- **After release:** do not revert the format change. Files saved at version 15 would be refused.
  Instead set the reading for new files back to `parser: 3` or `reader: 1`, one constant each. For
  models, also restore today's load check, which PR 2 folds into reading 2, so text STLs with negative
  exponents are refused again and not misread. Projects saved in between name their own reading, so they
  still open and print the same.
- The model and SVG readings can be backed out separately.

## Acceptance criteria

"Recorded" means written by `43bf9c9` before any reader changes, and committed as a fixture.

**Models**

- **AC1** — The four STL cases above (a small number in X, in Y on one side, in Z, and `1e-7` in Z) load
  with 12 triangles and the size in the text. Each gives the same triangles and positions as a binary
  STL of the same part, to the reader's 0.000001 mm grid.
- **AC2** — A text STL with `1.2.3`, `1,5`, `5e` or a vertex with two numbers is refused with today's
  message and line number. The current job is unchanged.
- **AC3** — A plain 3MF with a mirrored build item, and one with a mirrored component, load with
  positive volume. A double mirror is unchanged. A 6 × 6 mm square, 2 mm inward, removes 72 mm³; outward
  it adds 72 mm³ above the face.
- **AC4** — A plain 3MF with modifier or negative parts, or a dangling item, reads as recorded in both
  readings.

**SVG**

- **AC5** — In reading 4 each row of the correction table gives the shape, position and colour a browser
  draws. `rx="20"` on 40 × 10 is 40 × 10; `translate(5,5),rotate(30)` is rotated; both polygons give one
  triangle; the link's shape is red; `currentColor` is blue. A radius in millimetres is limited too.
- **AC6** — A file with a corrected shape beside a hidden shape, a `<symbol>` and a zero-size circle
  imports only the visible shapes, with a note only for the zero-size one.
- **AC7** — Every fixture in `test/import-fixtures.ts` and the bundled logo gives the same result in
  readings 3 and 4.
- **AC8** — Readings 1, 2 and 3 of every 0039 sample, in both stroke modes, equal the recorded results.

**Saved work**

- **AC9** — Recorded version 14 projects, one with a misread text STL, one with artwork on a mirrored
  3MF object, and one with an `rx="20"` rectangle and a comma-separated points polygon beside other
  shapes, open with the same mesh, faces, groups and outlines. Their exported 3MF has the same bodies,
  triangle for triangle. The existing v12, v13 and v0.1.3 fixtures do too.
- **AC10** — Each of those three shows its line under the right file name, still there after Generate
  and after ten seconds. Export stays enabled. A recorded version 14 project with a binary STL and
  `twoGroupsSvg` shows no line; `test/project-v12-strokes.inlayr` shows it for its SVG only.
- **AC11** — Saving a migrated project writes `reader: 1` and its old `parser` numbers. Saving it again
  after reopening is byte-identical. A new project writes `reader: 2` and `parser: 4`.
- **AC12** — In the recorded SVG project, adding the same file again gives the 40 × 10 rectangle, and the
  first copy stays 40 × 30. Removing the first copy removes its line; Undo restores both. Changing stroke
  mode and copying to another face keep the old reading.
- **AC13** — A draft holding a version 14 project restores like the file, line included, and is unsaved.
  A version 15 file with a missing or unknown `reader` or `parser` is refused and the job is unchanged.

**The three upgrade, in its own pull request**

- **AC14** — With the newer three, every result recorded for AC4, AC7, AC8 and AC9 is unchanged, and the
  built app contains one three core.

## Pull requests

| PR | Content | Ends with |
|---|---|---|
| 1 | Recorded fixtures, version 15, migration, both numbers always written. No reading changes. | AC8, AC9 without new readings, AC11's migrated half, AC13 |
| 2 | Model reading 2 and the line under the model. ADR-0043 supersedes ADR-0041. | AC1–AC4, AC9–AC11 for models |
| 3 | SVG reading 4 and the line under the SVG. | AC5–AC7, AC9–AC12 for SVGs |
| 4 | The three upgrade. Later, on its own. | AC14 |

1 to 3 go in order and in **one batch to `staging`**, so makers get one format change with its benefit.
PR 1 alone would only make files older builds cannot open. PR 2 and PR 3 are independent of each other,
so if one is held back the other can still go.

Each updates what it changes: 0017 (AC10, the non-goal and "misreads negative exponents"), 0039 ("Why
three stays on 0.187"), 0003 (version), the Help and README lines on text STLs, and the version check in
`.agents/play-probes.sh`. The roadmap's "Known limit — text STL numbers" is closed by the batch.

## Test mapping

AC1 and AC2: `test/stl-misread.test.ts` and its e2e file. AC3 and AC4: `test/geometry.test.ts`, where
"keeps a mirrored build item as it loaded before" becomes the test of reading 1. AC5 to AC8:
`test/svg-groups.test.ts`, with the `<style>` and link rows in `test/e2e/import-notes.test.ts`. AC9,
AC11 and AC13: `test/project.test.ts` and `test/recovery.test.ts`. AC10 and AC12:
`test/e2e/persistence.test.ts` and `test/e2e/recovery.test.ts`.

## Seams touched

`src/core/stl.ts`, `src/core/threemf.ts`, `src/core/svg-artwork.ts`, a new file for the SVG corrections,
`src/core/project.ts`, `src/core/workspace.ts` (`parser` on every entry), and in `src/app`
`readModelFile` and `prepareProject` in `main.ts`, plus the two lines in the sidebar.

## Non-goals

- Correcting an old project in place, or a button that does it. Moving artwork between readings has the
  matching problem that rules out B.
- Applying part roles in plain 3MF files, and repairing objects that are inside out without a mirror.
- Guessing damaged numbers in a text STL.
- SVG features neither loader reads: `rx` in CSS, percentages, filters, dash patterns.

## Risks

- **The SVG correction misses or overreaches (largest).** It is our reading of what 0.187 gets wrong, so
  an unlisted case stays wrong, and a bad edit could change a good file without a message. AC5 checks
  against a browser and AC7 that ordinary files do not change. Backing out is one constant.
- **A mirrored object that already looks right.** A program could write the mirror and also turn the
  triangles itself. Reading 2 would turn it inside out. Not seen in any file we have; 0017 already takes
  this risk for slicer projects. A real file from another program should be tried in PR 2.
- **A wrong old project stays wrong until the maker acts.** That is the choice made here, and the line
  under the file is what makes it visible.
- **Reading twice slows opening** for large older text STL and 3MF projects. PR 2 should time one of
  about 500,000 triangles, and use a cheaper test if the wait is noticeable.
