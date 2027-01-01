# 0048 — Read files correctly, and say what changed

**Status:** implemented. Models: `src/core/model-file.ts` (AC1–AC5, AC10–AC12, AC14, AC15 and AC17–AC20). SVG:
`src/core/svg-corrections.ts` and `old-drawings.ts` (AC6–AC8 and AC21, and AC12–AC15 for drawings). AC9 is **not done**: the
fixtures and the bundled logo are tested, but no file exported from Inkscape, Illustrator or Figma for it was collected.
Instead, six public SVGs were downloaded and compared by hand with Chromium, among them the Inkscape and Illustrator
logos and Tux, with filters, clips and gradients taken out. Readings 3 and 4 differed from Chromium by the same number
of pixels in each. None came from Figma, and the files are not in the repository. The three upgrade (AC16) is also
open. ·
**Extends:** [0003](0003-project-file.md), [0017](0017-3mf-model-import.md),
[0039](0039-svg-diagnostics.md) · **Touches:** [0040](0040-local-recovery.md),
[0041](0041-action-bar-status-centre.md) · **Decision:** [ADR-0043](../decisions.md), which supersedes ADR-0041

**Charter:** principle 3 (geometry is right), 4 (older projects, best effort) and 5 (say what
happened). Sensitive: it changes the project format, what is exported, and how old projects open.

## Story

As a maker, I want the part I load to be the part in my file. If a project I saved was made from a
wrong reading, I want inlayr to say so and tell me what to do.

## Recommendation

| | New files | Saved projects and drafts |
|---|---|---|
| **Models** (text STL, mirrored 3MF) | Read correctly | Also read correctly. A notice says what changed and which faces to check. |
| **SVG drawings** | Read correctly | Keep the reading they were made with. If that reading is wrong, a notice says so and one button corrects the drawing. |

The two differ for one reason. Correcting a model leaves its triangles in place in almost every project
that exists, and what it replaces was not usable. Correcting an SVG can shift its shape numbers, and
then groups silently take the wrong shapes.

- There is one model reading, with one exception: a project whose text STL only works as v0.2.0 read it
  keeps that model. What v0.2.0 opened, this opens.
- three's `SVGLoader` stays at 0.187. Its mistakes are corrected around it, so there is one loader.
- Backing out never locks anyone out of a project. See [Backing out](#backing-out).

## What happens today

Measured on `43bf9c9` with throwaway scripts, using a 20 × 20 × 10 mm box unless noted.

### Text STL

New files with negative exponents are refused (ADR-0041). v0.1.x accepted them, so a project from then
can hold one. What the old reading makes of it:

| In the file | Old reading | Could a project be saved with it? |
|---|---|---|
| Plate 40 × 30 × 0.8 mm, small numbers in Z | 40 × 30 × **8** mm, 12 triangles | Yes |
| `1.5e-16` for zero in Z | 1.5 mm at every such corner | Yes, if the shape stays closed |
| Small number in X or Y | The corner is lost, 6 of 12 triangles | Not a useful one: "Not manifold" on load |
| `solid part vertex 90 2 -300` as the name | A corner that is not there | Not a useful one: "Not manifold". It still passes the check today, then fails. |
| `5mm` or `5,0` in Z | 5, the true size | Yes. New files are refused since v0.2.0. |

Every release needs a closed solid to make an inlay. So a project that ever produced a print has all
its triangles, under their old numbers. The exception is a file with several bodies, where one body was
lost and the rest were numbered on without it. v0.1.x showed the "Not manifold" error but left the model
on screen, so a project with no result can also exist. It opens after this change, and the faces that no
longer match are named.

### Mirrored objects in 3MF files that already open

The box is read inside out: its volume is −4000 mm³. A 6 × 6 mm square, 2 mm deep, on the top face:

| Direction | Mirrored box today | Same box, read correctly |
|---|---|---|
| Inward | Removes 0.0004 mm³. No error. | Removes 72 mm³ |
| Outward | Sits **inside** the model, at 144 mm³, twice its true volume | Stands 2 mm proud, 72 mm³ |

A correct reading keeps every triangle's number and position, but the face turns to point the other
way. Artwork 5 mm right of the centre lands 5 mm left of it, and is no longer drawn mirrored.

A box that is inside out **without** a mirror gives the same empty inlay, also with no error.

### SVG

0.187 gets these wrong: corner radii over half the rectangle, `translate(…),rotate(…)` with a comma,
`translate (…)` with a space, some spacing in polygon points, `currentColor`, styles set on `<a>`,
`<switch>` or `<symbol>`, a `<style>` placed after the shapes it styles, and rectangles with a negative
size. A polygon can go from nothing to a triangle, which moves every later shape number.

It also gets three more wrong, which 0.188 does too ([issue 121](https://github.com/lowside/inlayr/issues/121)): smooth
curves (`S`, `T`) that follow another kind of command, arcs in a path that is mirrored, skewed or stretched, and lengths
in mm, cm, in, pt and pc, which it takes at 90 pixels to the inch where SVG has 96.

inlayr itself gets one more wrong: a path that crosses itself, such as a one-path star, is filled even-odd
whatever the file says, so its middle is lost ([issue 137](https://github.com/lowside/inlayr/issues/137)).

## Approaches compared

| | **Models** | **SVG** |
|---|---|---|
| **A. Keep the old reading, say so** | Rejected. It keeps exporting empty pockets and wrong heights. It needs a stored number and an old reader. | **Chosen.** Numbers shift silently, and the mechanism exists already (0039). One more reading is one more condition. |
| **B. Correct everything, say so** | **Chosen.** Numbers hold, or the face is named. | Rejected, see below. |
| **C. A second reader beside the first** | Not needed. | Rejected for now, see [The SVG loader](#the-svg-loader-stays-at-0187). |

### The simpler option rejected

One rule for all, B, is simpler: no old readings at all. It is right for models. It is rejected for SVG
because groups name shapes by number. After a correction a group can hold the wrong shapes, with no
error and no way to say which. The maker would have to check every group on every face.

The first version of this spec kept the old reading for models too. The review showed that there was
nothing worth keeping.

### Would old projects lose work that is right today?

Two cases would have, and the design avoids both:

- **A mirrored 3MF whose triangles were already turned.** The 3MF standard says a mirror must not change
  the sign of a volume, so writers should not do this. Such a file reads correctly today (4000 mm³), and
  turning on the mirror alone would put it inside out. So an object is turned only when it is mirrored
  **and** comes out with a negative volume.
- **A text STL with something after a number**, such as `5mm`. It opens at its true size today. Refusing
  it, as for new files, would lock the project. So a saved project still opens, with a notice.

One workaround does change. A maker who chose Outward on a mirrored box, to get artwork inside the
model, now gets it standing proud. The notice asks to check depth on that face.

## What the user sees

**Loading a new file.** No new message, except the last row.

| File | Before | After |
|---|---|---|
| Text STL with negative exponents | Refused | Loads at its true size |
| Text STL with `vertex` in its name | "Not manifold" | Loads |
| Text STL with damaged or missing numbers | Refused, naming the line | Same |
| 3MF with a mirrored object | Loads inside out | Loads the right way out |
| SVG with the constructs above | Wrong shape, place or colour, or missing | As drawn |
| Any model with a body still inside out | Loads, and inlays come out empty | Loads, with a notice |

**Opening an older project or draft.** A notice appears only when a file in it reads differently, is
damaged, or is inside out. Names and sizes come from the file.

| Case | Notice | Button |
|---|---|---|
| Text STL, other size | "box.stl was read as 40 × 30 × 8 mm before. It is now read correctly, as 40 × 30 × 0.8 mm. Check placement and depth on Top and Left before you export." | Go to Top |
| Text STL, same size but other shape | As above, starting "box.stl was read with the wrong shape before. It is now read correctly." | Go to Top |
| Mirrored 3MF | "Plate in box.3mf is mirrored, and was read inside out before. It is now read correctly, so artwork on Top has moved to the other side of that face. Check its placement and depth before you export." | Go to Top |
| A face that no longer matches | "Side was left out with logo.svg, because that part of box.stl was misread before. Click the face on the model and add the artwork again. The project you opened is unchanged." | None |
| Damaged numbers | "box.stl has a damaged number on line 12, so its size or shape may be wrong. Export it again as a binary STL and load it with Replace. That starts a new job." | None |
| Text STL whose corrected model cannot be used | The damaged-number notice, on the line that v0.2.0 misread. The model and every face stay as they were. | None |
| Body inside out | "A body in box.stl is inside out, so inlays in it come out empty. Repair it in your slicer or CAD program and load it with Replace. That starts a new job." | None |
| SVG on an old reading | "logo.svg on Top and Left is not drawn as in the file: #badge and polygon 2 are wrong. It is kept as you saved it." | Correct drawing |

- **Where.** In the status centre, counted as a risk, above wall and depth risks and below errors. It
  names the face, so it shows without opening Files and for faces that are not active. The same sentence
  stands under the file's name in the sidebar.
- **At export.** The export message repeats it, as it does for overlaps. Nothing is blocked.
- **How long.** Generate does not clear it. A model notice stays until another job is loaded. An SVG
  notice stays until that drawing is corrected, replaced or removed, and Undo brings it back.
- **After saving.** The saved project holds the correct model reading, so a notice that a model was read
  differently before does not return. The damaged-number and inside-out notices return each time the
  project or draft is opened, because the model is still wrong. So does an SVG notice, because the
  drawing is still wrong.
- **After restoring a draft.** The stored draft is not rewritten until something changes, so every notice
  returns if the page is reloaded before that.
- An SVG on reading 1 or 2 also gets the notice where 0039's corrected strokes or left-out shapes would
  change it. The notice names up to three shapes, then a count, as import notes do.
- A project whose files read the same shows nothing.

**Correct drawing** swaps the drawing for itself, read correctly. It uses the swap from
[issue 132](https://github.com/lowside/inlayr/issues/132) with the SVG text already in the project, so
there is no file to find and no second copy. Placement, size, colours and depth carry over by group
name, and 132's message says what did not. Groups named after a single shape, such as "polygon 1", are
matched by their element in the SVG instead, because a corrected shape can shift those names. It corrects
every face that uses the drawing, in one undo step.

- **A shape the old reading missed** joins the group that holds the other shapes of its SVG group, when they
  are all in one. Otherwise it gets a group of its own with default settings. A deleted shape stays deleted.
- **Colours you chose stay.** A group that still has the colour the old reading gave it takes the corrected
  one. If it was named after that colour, its name follows. Any other colour stays, and the message counts
  and names the groups that took the corrected colour and those that kept another.
- **Filament slots follow as one edit** ([0009](0009-material-mapping.md)). A corrected colour uses the slot that
  has it, else one the correction emptied, else a new one. An emptied slot that gets no colour is removed,
  and one the maker set up stays as it is. When no slot can take the colour, the group is left as it was,
  never given the nearest one, and the message names it and says how to free a slot. A new group at the
  limit prints in the nearest colour, like an import, and the message names it too.
- **Swapping** the drawing for another file (spec 0050) reads the new file correctly, so its notice goes for
  that face and there is nothing left to correct.

**Faces that no longer match.** This needs a text STL that lost corners, so either a file with several
bodies or a project that never gave a result. It should be very rare. The face is left out, not moved to
a guessed place. The job is then named "badge (corrected)", so Save does not overwrite the opened file by
name. From its first change a draft is written beside the old one, which stays on offer until it is
discarded.

## Project file, version 15

```ts
interface ProjectArtworkEntry { /* … */ parser: number }   // was optional; 4 and 5 are new
interface ProjectModel { /* … */ reading?: 'v0.2.0' }      // new; absent in almost every project
```

- **Version 15 means the model was read correctly**, unless `model.reading` says otherwise. An older
  version is what tells inlayr to compare.
- **`model.reading: "v0.2.0"`** is written only for a project that kept the old model, see
  [below](#how-each-file-is-read). Its faces are numbered by that model, so each later open has to read
  the file the same way, whatever faces the job has by then. Any other value is refused with "saved by a
  newer inlayr".
- **`parser` is always written.** Today it is left out when current, so its meaning moves with each new
  reading. Writing it needs no new version: today's build already reads an explicit 3.
- **Migration 14 → 15** writes `parser: 3` where there is none.
- **Two constants, not one.** Today `ARTWORK_PARSER` is both the newest reading inlayr knows and the one
  new files get. They become separate. Only a number above the newest **known** one is refused, with
  "saved by a newer inlayr", as a newer version is.
- Model bytes and SVG text are stored unchanged, as now.
- Version 15 files do not open in earlier builds, which say so.
- v0.2.0 writes version 13. Version 14 exists only on `next`, so makers see one format change.

Drafts hold the same bytes as a saved file and open through the same code, so all of this covers them.

## How each file is read

**Text STL.** The reader and the load check become one step, so they cannot disagree. It reads every
well-formed number, including negative exponents, and skips `solid` lines. In a new file a damaged or
missing number is refused with today's message. A saved project that v0.2.0 opens is never refused for
one. A damaged number is read up to the damage. If there is nothing to read, the corner stays what v0.2.0
made of it: usually nothing, so it is skipped, but `vertex 1 2` before `endloop` and `vertex 1 2 e5` keep
their place without a value. Both give the damaged-number notice. The word "vertex" outside a facet, or
in a facet that has three sound corners, is plain text such as a comment. It adds no corner that v0.2.0
did not read, and gives no notice.

**When the corrected model cannot be used.** No list of odd files is complete, so this rule does not
depend on one. A text STL from before version 15 that reads differently now is checked before the job
opens. The project keeps the model v0.2.0 made of it, with all its faces and the damaged-number notice, if

- the corrected reading fails, for example because it finds no triangles;
- the active face's part, or the whole model without a face, is not a closed solid; or
- the corrected model has more edges with an odd number of triangles than the old one, or as many and
  fewer triangles. That would trade a good part for a broken one. An edge that touching bodies share has
  an even number, so it does not count against a correct file.

There is no notice when nothing in the file is damaged. That is so for some files written on a single
line, where the corrected reading takes everything for the solid's name. A file loaded now is never read
the old way. It is refused as before.

**Comparing an older text STL.** For projects before version 15, the old pattern runs once more to find
the old size and the first corner it lost, or counted when it was not there. Faces picked before that
corner keep their number and stay. A later face is left out and named. A corner whose value only
changed, as in the 0.8 mm plate, leaves every face in place. This belongs to the migration, like the
version 1 steps. A corrected project is not saved with it.

**3MF.** A mirrored component or build item is turned the right way out when it comes out with a
negative volume. This holds for plain and slicer files alike and replaces the slicer-only rule of 0017
AC8. Two mirrors cancel. Nothing else about plain files changes: modifier and negative parts and dangling
items stay as 0017 AC10 says. For an older project the reader also reports which objects now read
differently, and faces on them are named. That includes a slicer object whose triangles were already
turned: it is flipped today and will not be.

**Inside-out bodies.** After reading, any body with a negative volume gives the notice. It is not
repaired.

**SVG, reading 4.** This table lists every change from 0.187 to 0.188 that can matter here, taken from
the source diff, and what inlayr does about it:

| Change in 0.188 | In reading 4 |
|---|---|
| Styles are read on every element | **Corrected.** `<a>`, `<switch>`, used `<symbol>` and any other container are read as a `<g>`. They do not become groups of their own. |
| All `<style>` blocks are read first | **Corrected.** They move to the front together and keep their order. |
| `currentColor` | **Corrected** for each drawn shape, so one symbol used in blue and in red gives both. |
| Corner radii limited to half the size | **Corrected**, for each axis, in the units used |
| Negative width or height gives nothing | **Corrected.** Set to zero, so it is reported as `no-area`. |
| Comma between transforms, space before `(` | **Corrected** to spacing 0.187 reads |
| Spacing in polygon and polyline points | **Corrected, and further than 0.188.** The numbers are read as SVG defines them, so `-20-10 20-10 0 20` works. An empty list is left out as `no-area` and no longer stops the import. |
| Hidden shapes, masks, clip paths, patterns, markers and unused symbols are skipped | Already done by reading 3 |
| Zero-size circles and ellipses give nothing | Already left out as `no-area` |
| Stroke outlines: dots, inner joins, vertex order | Not used. inlayr builds strokes itself since reading 2. Reading 1 needs the 0.187 order. |
| Gradients: offsets, radial shape, texture | Not used. inlayr does not import gradients. |
| Lookup tables changed from objects to maps | No effect on what is imported |
| *Not a change in 0.188:* an outline that crosses itself or another part of the same path | **Corrected.** It is filled by the file's `fill-rule`: nonzero unless the file says `evenodd`, as in a browser. |

**SVG, reading 5.** What 0.187 and 0.188 both get wrong, found by comparing 61 shapes under 38 transforms with Chromium:

| Misread | In reading 5 |
|---|---|
| `S` after anything but `C` or `S`, and `T` after anything but `Q` or `T`, also after `Z` or an arc of no length. They bend away from the wrong point. | **Corrected.** A line of no length goes before them in the path data. It draws nothing, and the loader then starts from the current point. |
| Arcs in a path that is mirrored, skewed or stretched, by its own transform or one around it. They bulge the wrong way or tilt wrongly. | **Corrected.** The arc is taken as written, from a second load without transforms, and its points are moved by the transform. Only a drawing with such an arc is loaded twice. |
| Lengths in mm, cm, in, pt and pc on shapes, lines and `<use>`, 6% too small beside plain numbers | **Corrected** to 96 pixels to the inch, with the loader's own setting |

It has a number of its own because projects can already be saved with reading 4 from a build of `next`. Those keep their
drawing and get the notice, like any older reading: [before](../screenshots/0048-reading-4-notice-1280x900.png) and
[after](../screenshots/0048-reading-4-corrected-1280x900.png) Correct drawing.

`currentColor` is resolved in `ImportNotes.visit`, which already follows `<use>` in the loader's order
and already applies class, id and inline rules. So it needs no second copy of the style rules. If no
`color` is set it is black, as in a browser. A colour that cannot be read keeps its `paint` note.

Groups and import notes come from the same corrected SVG. An element read as a `<g>` keeps its original
tag beside it, so an unused symbol is still not imported.

What was tried:

- A prototype of the first six corrections gave the same shapes in 0.187 and 0.188 for 43 of 46 files.
- The container, points and `currentColor` rows were then tried on seven files. A symbol used in blue and
  red, `<switch>` and `<a>` match 0.188. The unspaced and empty points come out right where 0.188 fails.
- The engineer's review compared its own version with Chromium on 4,000 generated files: 3,118 matched,
  against 765 today, and no file that was right became wrong. That was before the container and
  `currentColor` rows were completed, which account for 262 of the 271 that 0.188 still did better.

**When an SVG is on an old reading.** inlayr reads it both ways and compares outlines and colours. It
compares with the reading new files get now, and only when the stored number is lower. Both are read with 24 pieces
per curve. Readings from 4 on also put fewer points on curves ([0056](0056-colours-as-drawn.md)), which is no mistake in the
saved drawing, so it gives no notice.

## The SVG loader stays at 0.187

For good, not until the next upgrade. Readings 1 to 3 depend on it, and readings 4 and 5 are corrections to it.
Later fixes in three are ported by hand, each as a new row and a new reading.

A second loader (0039 option B) has a real advantage: three's own code is the reference, so no row can be
missing. The list is chosen because there is one loader and one code path, and because a missing row
leaves a file as wrong as today and no worse. Size is not the reason: a second loader is only 9 kB
compressed.

**The list gives way to a second loader** at the first fix that a newer loader has and that needs the numbers in path
data read and rewritten, or a second copy of the style rules. Reading 5 is neither: 0.188 has the same three mistakes, so
a second loader would need the same corrections. The one for `S` and `T` looks only at the command letters.

The lasting cause is that groups name shapes by number. A later format that names them by their place in
the document would end new readings. That is not part of this work, but it belongs on the roadmap.

### The three upgrade

It is separate and is a plan, not work to do now: 0.188 is the newest three, and the 3D view needs
nothing from it. When it does:

1. three moves on, and `SVGLoader` stays at 0.187 through an npm alias, for example
   `"three-svg-reader": "npm:three@0.187.0"`. No code is copied.
2. The build needs `resolve.dedupe: ['three']`. With it the bundle holds one three core; without it, two,
   and 117 kB more (measured).
3. The unit tests need `dedupe` and the alias in `server.deps.inline`. Without both they use a second
   core that is not shipped, and would pass without testing the app. The e2e harness has its own Vite
   settings and needs `dedupe` too.
4. It comes back to the panel as a dependency change, with AC16.

## When an old SVG reading may go

An old reading stays while it is a few lines. When it blocks something, a later change may remove it.
That change must name the reading and why it is in the way, correct the affected drawings and say so in
the same notice, and go through the panel.

## Backing out

Before release, revert the pull requests in `next`.

After release, **do not redeploy a build from before version 15**: it would refuse projects saved since.
Instead turn off what is wrong, for **new files only**. There are three switches, one constant each:

| Switch | New files then | Saved projects |
|---|---|---|
| Text STL exponents | Refused again, with today's message | Open and export the same |
| Mirrored 3MF | Refused, asking to apply the mirror and save again. Not loaded inside out as today. | Open and export the same |
| SVG reading | Read with reading 3, so also with 24 pieces per curve | Drawings on 4 and 5 stay as they are |

- The code for readings 4 and 5 stays in the build, so their drawings still open.
- With the SVG switch off, drawings on reading 3 lose their notice and their button, because there is
  nothing better to offer.
- If a model reading itself proves wrong, it is fixed forward. The model file is in every project, so
  nothing is lost, and the fix can show the same notice.

## Acceptance criteria

"Recorded" means written by the release or commit named, before any reader changes, and committed as a
fixture. The fixtures are:

- two projects with a misread text STL from v0.1.3, which still accepted them: the 0.8 mm plate, and a
  three-body file in which the middle body is lost;
- one with artwork on a mirrored 3MF object, and one with `5mm` in Z, from v0.1.3;
- SVG projects on reading 2 from v0.2.0 and on reading 3 from `43bf9c9`. Each has an `rx="20"` rectangle
  and a polygon that is dropped today (`points="2 ,9 …"`) before other shapes.

**Models**

- **AC1** — Text STLs with a small number in X, in Y on one side, in Z, and `1e-7` in Z load with 12
  triangles and the size in the text. Each matches a binary STL of the same part, to the reader's
  0.000001 mm grid, where `1e-7` is zero.
- **AC2** — `solid part vertex 90 2 -300` as a name loads as 20 × 20 × 10 mm.
- **AC3** — A new text STL with `1.2.3`, `1,5`, `5e` or a corner with two numbers is refused with today's
  message and line number. The current job is unchanged.
- **AC4** — A plain 3MF with a mirrored build item, and one with a mirrored component, load with positive
  volume. A double mirror, and a mirrored object whose triangles were already turned, are unchanged. A
  6 × 6 mm square, 2 mm inward, removes 72 mm³; outward it adds 72 mm³ above the face. The slicer
  fixtures give the same result as before.
- **AC5** — A plain 3MF with modifier or negative parts, or a dangling item, reads as before. An STL that
  is inside out loads with its notice.

**SVG**

- **AC6** — In reading 4 each row marked corrected gives the shape, position and colour a browser draws.
  This includes a symbol used with `color="blue"` and `color="red"`, a styled `<symbol>` and `<switch>`, two
  late `<style>` blocks whose order matters, `-20-10 20-10 0 20`, and an empty points list beside another
  shape.
- **AC7** — A generated set from a fixed seed, at least 500 files mixing these constructs with `<use>`, is
  compared with Chromium, where a match is at most 60 of 10,000 pixels different. No file that reading 3
  gets right is wrong in reading 4. The set leaves out the non-goals below, so every file in it matches.
- **AC8** — A file with a corrected shape beside a hidden shape, an unused `<symbol>` and a zero-size
  circle imports only the visible shapes, with a note only for the circle.
- **AC9** — Every fixture in `test/import-fixtures.ts`, the bundled logo, and one real file each exported
  from Inkscape, Illustrator and Figma give the same result in readings 3 and 4 but for the points on
  curves, or the difference is one a browser confirms. Readings 1 to 3 of every 0039 sample, in both stroke modes, equal recorded results.

- **AC21** — New files with a 40 × 10 rounded bar, in plain numbers and in mm, bars with arcs for ends, tilted arcs, paths
  that end in a curve, and `S` and `T` after other commands are compared with Chromium under 15 transforms: moved, turned,
  mirrored, stretched and skewed. At most 40 of 160,000 pixels differ by more than half in each, and every point of each outline lies within 0.075 pixel of
  Chromium's edge, so a shape 0.1 pixel too large on each side fails. A project recorded on reading 4 from
  `1bc43b6`, with a mirrored arc, a `T` after a `C` and a rectangle in mm, opens with the same bodies and a notice that
  names those three. Saving it changes only the version and the fields newer versions add: opened again, it has the same
  outlines and the same notice. So does a version 15 project on reading 3. Correct drawing leaves its other shapes in place.

**Saved work**

- **AC10** — The recorded plate project opens at 40 × 30 × 0.8 mm with the same faces, groups and
  settings. The mirrored project exports an inward pocket of the right volume. The `5mm` project opens at
  the same size. Each shows its notice with the right names and sizes. The existing v12, v13 and v0.1.3
  fixtures export the same bodies as before.
- **AC11** — In the recorded three-body project the face on the first body, picked before the first lost
  corner, keeps its place and its artwork. The face on the last body is left out and named, with its
  artwork. The job is named "… (corrected)". Restored from a draft, the old draft is still offered after
  the new one is written, which happens at the first change.
- **AC12** — Each notice is in the status centre and counted, with Files closed, for a face that is not
  active, after Generate, after ten seconds, and at 390 px wide. The export message repeats it, and Export
  stays enabled. A project with a binary STL and an ordinary SVG shows none.
- **AC13** — In the recorded SVG projects, Correct drawing gives the 40 × 10 rectangle and the polygon,
  with **one** set of bodies on each face that uses the drawing. Placement, colour and depth of groups
  with the same name are kept. With the drawing split into one group per shape, each shape keeps its own
  settings and the new polygon gets defaults. The notice goes. Undo restores drawing and notice. Changing
  stroke mode and copying to another face keep the old reading. With all 16 slots in use, a group alone on
  its slot prints the corrected colour and the other slots are unchanged; a group that shares its slot with
  one that stays is left as it was and named. The message agrees with the screen and the exported 3MF.
- **AC14** — A migrated project saves in the current version with every `parser` written, and saving it again after
  reopening is byte-identical. Drafts behave like files. A missing `parser` in a version 15 file, or one
  above the newest known, is refused and the job is unchanged.
- **AC17** — A version 15 project, and a restored draft, whose model has a damaged number or an inside-out
  body shows that notice each time it is opened. Only the "was read differently before" notices stop.
- **AC18** — An older project whose text STL has "vertex" in a comment, in a line before the first facet or
  after the end, or in an uppercase `SOLID` name opens and exports the same bodies as in v0.2.0, with no
  notice. One with a corner lost to `nan`, `inf`, `--5` or the end of the file opens with the same
  triangles as in v0.2.0 and the damaged-number notice, naming the line. New files with any of these are
  still refused.
- **AC19** — A restored draft from before version 15 is stored unchanged, and shows its notice again after a
  reload, until something in the job changes. That change is then written.
- **AC20** — Every project that v0.2.0 opens, opens. A generated set from a fixed seed mixes keywords
  written in other ways, units and signs around numbers, missing, extra and unreadable numbers, "vertex"
  and "facet" in names and comments, one-line files and files cut short, with a face that cuts its own
  body or the whole model. Each file that v0.2.0 opens is opened, saved, reopened with the same model and
  saved again to the same bytes. Where v0.2.0 read the part that was meant, every corner is the same, and
  there is no notice unless a number is damaged. A project that keeps the old model does so after its
  faces change. New files with damaged numbers are still refused.

**Backing out**

- **AC15** — With all three switches off, a version 15 project holding a mirrored 3MF or a text STL with
  exponents, and drawings on readings 3 and 4, opens and exports the same bodies as with them on. No
  notice appears because of the switches. New files behave as in the table above.

**The three upgrade, in its own pull request**

- **AC16** — With the newer three, every result of AC9 is unchanged, **run against the pairing that
  ships**: a test fails if the loader's core is not the app's core. The built app holds one three core.

## Pull requests

| PR | Content | Ends with |
|---|---|---|
| 1 | Recorded fixtures. `parser` always written. The two SVG constants. Format stays at 14 and nothing reads differently. | AC9 for readings 1 to 3 |
| 2 | Models: one reading, version 15, the comparison, the notices, two switches. ADR-0043 supersedes ADR-0041. | AC1–AC5, AC10–AC12, AC14, AC15 for models, AC17–AC20 |
| 3 | SVG reading 4 with issue 137, its notice and Correct drawing, its switch. After issue 132. | AC6–AC8, AC12–AC15 for SVGs; AC9 but for the three exported files |
| 4 | The three upgrade. Only when the 3D view needs it. | AC16 |

Version 15 starts in PR 2, because that is where its meaning starts: a build that wrote 15 but still
misread models would hide the notice for good.

1 to 3 go to `staging` in **one batch**, so makers get one format change. PR 3 does not change the format:
reading 4 is only a new value of `parser`. Version 16 was already taken by the face picker (0004). A build
from `next` in between, which knows reading 3 only, refuses a file with reading 4 as "saved by a newer
inlayr".

ADR-0043 says that the saved-project half of the owner's decision in ADR-0041 is reversed. The batch
summary names it. The PRs also update 0017 (AC8, AC10, the non-goal and "misreads negative exponents"),
0039 ("Why three stays on 0.187"), 0003, Help, README and the version check in `.agents/play-probes.sh`.
The batch closes the roadmap's "Known limit — text STL numbers".

## Test mapping

AC1 to AC3: `test/stl-misread.test.ts` and its e2e file. AC4 and AC5: `test/geometry.test.ts`, where
"keeps a mirrored build item as it loaded before, inside out" becomes the test of AC4. AC6, AC8 and AC9
(without the exported files): `test/svg-as-drawn.test.ts`. AC6, AC7 and AC21 beside Chromium: `test/e2e/svg-as-drawn.test.ts`.
AC21 for the saved project: that file and `test/correct-drawing.test.ts`. AC13, and AC14 and
AC15 for drawings: `test/correct-drawing.test.ts`; AC12 and AC13 in the app: `test/e2e/svg-as-drawn.test.ts`.
AC10, AC11, AC14 and AC15: `test/project.test.ts` and `test/recovery.test.ts`. AC12 and
AC17: `test/e2e/persistence.test.ts`, `status.test.ts` and `recovery.test.ts`. AC18 and AC19:
`test/saved-models.test.ts` and `test/e2e/stl-misread.test.ts`. AC20: `test/odd-stl.test.ts` and
`test/e2e/stl-misread.test.ts`.

## Seams touched

- `src/core/stl.ts`, `threemf.ts`, `svg-artwork.ts`, `import-notes.ts`, a new file for the SVG
  corrections, `project.ts`, and `workspace.ts` (`restoreWorkspace` leaves out a face and says which).
- `src/app/main.ts`: `readModelFile` and `prepareProject`. `PreparedJob` carries the notices, so they are
  set after `replaceJob` clears the status centre. `loadExample` and `loadIntro` call `parseStl` directly
  and get the correct reading with no change.
- `src/app/status-centre.ts`: a new kind of notice, because Generate clears the existing "other" kind.
- `src/app/export.ts`: the sentence in the export message.

## Non-goals

- Applying part roles in plain 3MF files, and repairing bodies that are inside out without a mirror.
- Guessing damaged numbers in a text STL.
- SVG that neither loader reads: `viewBox` on `<symbol>`, CSS `transform`, CSS selectors other than one class
  or id, `rgb(255 0 0)`, `rx` in CSS, percentages, filters, dash patterns, and choosing one language in
  `<switch>`.
- A link directly inside a link or a `<switch>`. Chromium draws less of it than the file holds; inlayr
  imports all of it.
- A line under a transform that skews it or scales it unevenly. Its width stays even along the line.
- A stroke on a filled shape. inlayr leaves the stroke out, with a `stroke-dropped` note.
- Naming shapes by their place in the document.

## Risks

- **The SVG corrections miss or overreach (largest).** They are our own list, so a construct nobody
  thought of stays wrong, and a bad correction could change a good file. The table comes from the full
  source diff, AC7 compares generated files with a browser, and the switch turns it off for new files.
- **A maker misses the notice that a model was read differently, saves and comes back later.** That notice
  does not return, and neither does it in a draft written after a change. The model is right by then, but
  the artwork may not have been checked. Accepted under principle 4, because no field is stored for it.
- **Some damage gives no notice.** When a text STL ends exactly between two facets, or a line has four
  numbers and one is missing, nothing in it is visibly damaged. The same goes for numbers that a name
  gives after "vertex" where the line does not read as a `solid` line (`Solid vertex 90 2 -300`,
  `solid facet normal vertex 1 2 3`), and for a corner without numbers in a file written on one line.
  Such a project opens as in v0.2.0, without a notice.
- **PR 3 depends on issue 132.** Its swap must also work from stored text and for several faces.
- **No 3MF mirrored in a real program's window was tried.** PrusaSlicer's command line, given a
  mirrored 3MF, wrote one with the corners already moved and no mirror left, which reads right.
- **Reading twice slows opening.** Only older projects with a text STL are read twice. The engineer
  measured 0.8 s for 500,000 triangles in Node. In Chromium a 120 MB project of that size opened in
  2.7 to 2.9 s with the comparison and 2.6 s without.
