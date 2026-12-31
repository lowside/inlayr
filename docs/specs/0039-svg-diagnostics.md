# 0039 — Say what an SVG import left out, changed or added

**Status:** decided by the owner on 2026-12-25 and split in two:
**Part 1 is a public-beta release gate**; **Part 2 is a later, separate change** with its own project
version bump. **Both parts are implemented** (see the Implementation notes of each) ·
**Extends:** [0034](0034-multi-svg-workflow.md) · **Touches:**
[0016](0016-wall-thickness-warnings.md) feedback list, [0033](0033-apply-artwork-to-face.md),
[0003](0003-project-file.md), ADR-0005

## Decisions (owner, 2026-12-25)

- **Part 1 gates the public beta.** Unreported import differences are a launch blocker.
- **Notes live under the SVG's row in the sidebar**, not in the canvas feedback list.
- **Shapes the file does not show** (hidden, unpainted, mask and clip definitions) are **reported
  now** and **stop being imported later**, in Part 2, with its own project version bump.
- **Straight stroked lines are imported before the beta** (Part 1), not merely reported.
- **Wrong stroke outlines are corrected in Part 1 too**, open and closed, under the same new reading.
  Projects already saved keep the outlines they were saved with.

No open question remains for this spec; both parts have acceptance criteria a test can fail.

## Story

As a maker, I want to be told when my SVG came in differently from the drawing, and which part to
fix, before I print a part that is missing a line or has an extra slab in it.

## What happens today

Measured on `c07ac9d` in Chromium, with a 20 × 20 × 10 mm box and one SVG holding an unpainted
100 × 100 background, a red square, a blue line and a picture:

- The line and the picture are dropped. The unpainted background is imported as a solid in the same
  group as the red square, so the face shows one white square.
- The message says "Loaded 2 SVG objects in 1 groups onto Face 1 … Stroked artwork filled to its
  silhouette." It names neither loss, and the stroke sentence is wrong: the line was dropped.
- The message goes after six seconds. Generate then reports "Generated 1 body on 1 face. All
  watertight. Ready to export."

The fixture above therefore has **three** problems today: two left out (the line, the picture) and
one added (the background). **Once Part 1's straight-line fix lands, the line imports**, so the same
file reports **two** problems (the picture and the unpainted background) and three shapes in one
group; the criteria below use those post-fix numbers.

Separately, in both stroke modes: an open stroke with fewer than two bends imports as nothing.
Measured today on `parseArtwork`: `M0 0H50`, `M0 0H50V20`, `M0 0L20 0L20 20`, `M0 0L10 0L20 0L30 0`
and `<line x1=0 x2=50>` give **0 objects**, while `M0 0L20 0L20 20L40 20` gives 1. `strokeOutlines`
discards a ring whose edges have fewer than three samples, which is what a straight or single-elbow
segment produces.

`parseArtwork` already returns `skipped`, and nothing displays it. One file and several files get
different wording for the same facts. A bad file gives "Error: Invalid SVG" without a filename.

## Part 1 — release gate: report, and import straight lines

### Import notes

`parseArtwork` returns `notes: ImportNote[]` in place of `skipped` and `hasText`, plus
`affected: number`, the count of distinct elements that have a note:

```ts
interface ImportNote { code: NoteCode; count: number; names: string[] }  // document order
```

A name is the element's `id`, else its nearest named ancestor's, else its tag, as `describeElement`
gives today. There is one note per code, and an element can have more than one code. **Left out**
notes ignore elements that are hidden in the file or sit inside a definition.

| Code | Reported when | Import today | Text shown |
|---|---|---|---|
| **Left out** | | | |
| `text` | `<text>` | dropped | Text is not imported. Convert it to paths, or type it under Add text. |
| `image` | `<image>` | dropped | Pictures are not imported. Trace them to paths. |
| `broken-link` | `<use>` whose target is not in the file | dropped | Points to something that is not in this file. |
| `stroke-lost` | shape with a visible stroke that yields no contour, such as zero width | dropped | This line was not imported. Convert its stroke to a path. |
| `no-area` | shape without a stroke that yields no contour | dropped | Has no area to inlay. |
| `stroke-dropped` | shape imported from its fill that also has a visible stroke | fill only | The outline of a filled shape is not imported. Convert it to a path to keep it. |
| **Changed** | | | |
| `stroke-filled` | closed unfilled stroke, in Fill silhouette mode | solid shape | An outline became a solid shape. Choose Extrude outline to keep the line. |
| `paint` | gradient, pattern or unreadable colour | white | Colour not supported, so it is white here. Set the group's colour. |
| `clip` | a clip path or mask applies | whole shape | Imported whole. Its clip or mask is ignored. |
| `realigned` | group outside the artboard | moved onto it | Was outside the artboard, so it was moved onto the artwork. |
| **Not visible in your file** | | | |
| `hidden` | `display:none`, `visibility:hidden` or zero opacity, own or inherited | solid shape | Hidden in your file, but imported. |
| `unpainted` | neither fill nor stroke | white solid | Has no fill or stroke, but was imported as a solid. |
| `definition` | child of a mask, clip path, pattern, marker or symbol outside `<defs>` | solid shape | Part of a mask, clip or pattern, but imported as a shape. |

The last three appear only for projects saved before Part 2; new imports leave those shapes out.

**Known gaps, not reported:** partial opacity, filters, dash patterns, markers, percentage sizes,
nested `<svg>` positions, `<foreignObject>`, and CSS rules other than a single class or id. The app
therefore never says a file imported completely.

### How strokes are built

An open path takes the outline branch in both stroke modes; a closed one does in Extrude outline.
Reading 1 (`c07ac9d`) walks three's triangles as a plain quad strip, one edge from vertices
`0, 3, 6, …` and the other from `1, 4, 7, …`. Joins and caps break that pattern, so most rings cross
themselves, and a line with fewer than two bends has too few samples and is dropped.

**Reading 2 corrects every stroke** (owner, 2026-12-25). `src/core/stroke-outline.ts` offsets the line
to both sides, with the file's joins, caps and miter limit. An open stroke is one ring, a closed one an
outer and an inner ring. Where a corner has no room, or the line runs over itself, the line is cut and
the join there becomes its own region. No region crosses itself, and their union is the stroke.

Exported area of a 2-unit stroke, in square units:

| Stroke | Reading 1 | Reading 2 | True |
|---|---|---|---|
| `M0 0H50`, round caps | 46.0 | 103.1 | 103.1 |
| Elbow `M0 20H50V0` | 68.0 | 140.0 | 140 |
| Elbow `M0 0H50V20` | dropped | 140.0 | 140 |
| Elbow `M0 0H50V20`, round join | 70.7 | 139.8 | 139.8 |
| Elbow `M0 20H50V0`, round join | 68.7 | 139.8 | 139.8 |
| Two bends `M0 0L20 0L20 20L40 20` | 79.0 | 120.0 | 120 |
| Curve `M0 0C10 30 40 30 50 0` | 69.4 | 143.7 | 143.8 |
| There and back `M0 0H50H20` | dropped | 100.0 | 100 |
| Square `M2 2H12V12H2Z` | 72.0 | 80.0 | 80 |
| Square drawn the other way | 24.0 | 80.0 | 80 |
| Square, round joins, each way | 42.8, 35.1 | 79.1 | 79.1 |
| Square, bevel joins, each way | 44.5, 36.5 | 78.0 | 78 |
| L shape, each way | 192.0, 104.0 | 240.0 | 240 |
| Circle, radius 20 | 245.5 | 250.9 | 251.3 |
| Rectangle 30 × 20 | 182.0 | 200.0 | 200 |
| Rounded rectangle, radius 4, round joins | 96.6 | 186.0 | 186.3 |

Arcs and curves are drawn with short lines, which is the difference that remains. **Fills do not
change**, and neither does a closed stroke in Fill silhouette. A stroke that still has nothing to build,
such as zero width or a zero-length line with butt caps, is reported as `stroke-lost`.

### Where it appears

| Place | Content |
|---|---|
| Artwork list, under that SVG's row | A closed disclosure: "2 parts differ from your file", counting `affected`. Open, it groups the notes under the three headings above. Each note has its text, count and up to five names, then "and N more". Amber text, like the slot warning. |
| Canvas feedback, six-second message | "Loaded mixed.svg onto Face 1: 3 shapes in 1 group. 2 parts differ from your file — open the list under mixed.svg." |
| Canvas feedback, error | Only when nothing was imported. |
| Assignment dialog | An error for a failed file, in the dialog only. |
| More drawer | Nothing. It holds Project, Export and Support. |

**The notes are not a persistent notice.** `setGenerated` removes every `other` notice, and
`setStale` relabels them "Previous generate:". The folded feedback list shows two items, and an
import note must not push out a wall warning. The artwork row is where the maker replaces the file.

**Several files.** The message names each affected file and its face. The artwork list shows the
active face, so notes for another face appear when it becomes active.

**Errors** name the file, say it was not added, and give a next step, with no "Error:" prefix or
parser text:

- "bad.svg was not added: it is not a readable SVG. Export it as SVG again from your drawing app."
- "label.svg was not added: it has no shapes to inlay. Text is not imported. Convert it to paths,
  or type it under Add text."

In the assignment dialog the same failure is announced twice today, once in the dialog and once
behind it. It will show in the dialog only.

### Pinning what a saved project imports

Correcting strokes changes their outlines and how many objects an SVG yields, and a stored project
finds group members by object index. Reading an old file with the new rule would move objects under existing
groups, or fail to find them.

Each artwork entry gains `parser?: number`, omitted when it equals the current
`ARTWORK_PARSER = 2`. A project saved at version 12 or earlier migrates to `parser: 1` on every
artwork entry, which keeps the old reading for that file forever, and `PROJECT_VERSION` becomes
**13**. New imports use the current parser and write nothing.

The SVG text is still stored unchanged, so a project saved at 13 and reopened at 13 re-parses to the
same objects.

### Lifecycle

- Notes sit on the in-memory `FaceArtwork` entry, so removal, undo and redo carry them. Stroke mode
  changes, copies (0033) and project opening parse again, so they recompute them.
- Notes are not saved. Only `parser` is new in the file.
- There is no dismiss control. The disclosure is closed by default, and correcting or removing the
  SVG clears it.

### Acceptance criteria (release gate)

- **AC1** — For each code, a fixture with that one construct beside a plain rectangle returns
  exactly one note with the expected code, count and names. The imported object names, colours and
  contours equal those recorded from `c07ac9d`; strokes equal them under `parser: 1` only (AC16). A gradient-filled shape with a stroke returns two
  notes and `affected` 1.
- **AC2** — `oneGroupSvg`, `twoGroupsSvg` and the bundled logo return `[]`, and no disclosure is
  rendered for them.
- **AC3** — Three pictures and seven unnamed texts return two notes with counts 3 and 7. The list
  shows five names and "and 2 more" for the texts. Parsing twice returns equal notes.
- **AC4** — With the SVG described above, the row reads "2 parts differ from your file". It still
  does after 6.5 s, after Generate, after a nudge and after a second Generate. At no point does a
  notice containing "Previous generate" mention the SVG.
- **AC5** — That import's message contains `mixed.svg`, "2 parts differ" and "3 shapes in 1 group",
  and does not contain "silhouette". One file and several files use the same note text.
- **AC6** — After Generate, choosing a malformed SVG, and then a text-only SVG, gives an error that
  contains the filename and "was not added", and neither "Error:" nor "Invalid SVG". Faces, groups,
  undo depth and the enabled Export button are unchanged.
- **AC7** — Assigning a good and a bad file changes no face. The dialog names the bad file, no
  `.sc-error` exists while it is open, and none remains after Cancel.
- **AC8** — A closed unfilled stroke shows `stroke-filled`. Choosing Extrude outline removes the
  note, and Undo brings it back.
- **AC9** — Applying the artwork to Face 2 shows the same notes there. Removing the SVG from Face 2
  leaves Face 1's notes, and Undo restores Face 2's.
- **AC10** — An element with `id="<img src=x onerror=alert(1)>"` is listed as literal text, and the
  disclosure contains no `img` element.
- **AC11** — At 1280 × 720 with one SVG, the closed disclosure is visible without scrolling. Enter
  and Space toggle it and keep focus. A 60-character filename or id causes no horizontal overflow
  at 1280 × 720 or 390 × 844.
- **AC12** — In Chromium, a `<style>` class fill imports in its own colour with no `paint` note.
- **AC13 — straight stroked lines import as one body each, in both stroke modes.** Failing test to
  write first, in `test/svg-groups.test.ts`:

  ```ts
  const options = { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser };
  it('imports a straight stroked line as one body in both stroke modes', () => {
    const straight = svg('<path id="rule" d="M 0 0 H 50" fill="none" stroke="#000000" stroke-width="2"/>');
    const filled = parseArtwork(straight, options);
    expect(filled.objects.map(o => o.name)).toEqual(['rule']);        // today: []
    expect(filled.objects[0].strokeWidth).toBe(2);                    // an open path is an outline in both modes
    expect(ringArea(filled.objects[0].contours)).toBeCloseTo(100, 0); // 50 long × 2 wide
    expect(filled.notes.find(n => n.code === 'stroke-lost')).toBeUndefined();
    const outlined = parseArtwork(straight, { ...options, strokeMode: 'stroke' });
    expect(outlined.objects[0].strokeWidth).toBe(2);                  // today: no object
    expect(outlined.objects[0].contours).toHaveLength(1);             // one ring
    const elbow = svg('<path id="e" d="M 0 0 H 50 V 20" fill="none" stroke="#000000" stroke-width="2"/>');
    expect(parseArtwork(elbow, options).objects.map(o => o.name)).toEqual(['e']);   // today: []
    const line = svg('<line id="ln" x1="0" y1="0" x2="50" y2="0" stroke="#000000" stroke-width="2"/>');
    expect(parseArtwork(line, options).objects.map(o => o.name)).toEqual(['ln']);   // today: []
  });
  ```

  It fails today at the first assertion (0 objects for a two-point path, a one-elbow path and
  `<line>`, in both modes).
- **AC14** — A version 12 project whose SVG has a straight line reopens with exactly the objects it
  was saved with, the same group membership and a `stroke-lost` note for that line, then saves at
  version 13 with `parser: 1` and reopens unchanged a second time. A project created after this
  change saves without `parser` and reopens with the line imported. `PROJECT_VERSION` is 13 and
  versions 1–12 still open.
- **AC15** — Saving stores `name`, `text`, `strokeMode` and, only for a pinned file, `parser`. A
  round-trip of a freshly imported project is byte-identical.
- **AC16 — strokes import as the area they cover.** Every row of the table above exports its true area
  within 0.5 %, as one ring when open and two when closed, and no region crosses itself. A stroke that
  loops, folds tighter than its width or retraces itself exports the union, compared with discs swept
  along the line. Under `parser: 1` all recorded rings stay exact: a version 12 project of these strokes,
  written by `c07ac9d`, reopens with the rings that build reopened, and saves the same bytes at 13 twice.

### Implementation notes (Part 1)

- **Crossing strokes union.** `M12 5v14M5 12h14` is one path with two rings, so each subpath has its own
  regions and `flattenGroups` honours them. Otherwise the even-odd rule would cut a hole where the
  lines cross.
- **Curves are followed to 0.1 unit, or a tenth of the stroke's width** when that is finer.
- **A path that returns to its start counts as closed**, even without `Z`, as in reading 1. Its ends
  are joined, where SVG would leave two caps.
- **A line with SVG's default fill** (`<line stroke=…>` without `fill="none"`) has no area to fill, so
  it imports from its stroke, in the stroke's colour. A zero-size `<rect>`, `<circle>` or `<ellipse>`
  is never drawn, stroke or not, and reports `no-area`.
- **Zero opacity and `transparent` paint count as no paint** for `unpainted`, `stroke-dropped` and
  `stroke-filled`. `opacity: 0` reports `hidden`.
- **`realigned` is reported only when something moved.** If every group is outside the artboard there
  is nothing to align to, and the groups import hidden, as before.
- **Page setup errors** (a `slice` root, a percentage or invalid size) are readable files, so they say
  what to change instead of "not a readable SVG".

## Part 2 — stop importing what the file does not show

Decided as a separate change with its own project version bump; not a release gate.

`ARTWORK_PARSER` is 3. New imports skip:

- any element hidden by `display:none`, `visibility:hidden` or zero opacity, own or inherited;
- any element with neither fill nor stroke;
- any mask, clip-path, pattern, marker or symbol child outside `<defs>`.

A colour with zero alpha is no paint in any CSS notation: `transparent`, `#rgb0`, `#rrggbb00`, and an
alpha of zero or `0%` in any colour function. A fill or stroke painted that way, or with zero `fill-opacity` or `stroke-opacity`, reads as `none`,
so a shape with a clear fill and a visible stroke imports as its line.
Readings 1 and 2 know only `transparent`, `rgba()` and `hsla()`.

The `hidden`, `unpainted` and `definition` notes no longer appear for them, since those elements never
reach the artwork. Projects saved with `parser` 1 or 2 keep their reading, so an old file reopens
unchanged and its invisible solids stay in its export until the maker re-imports that SVG. The
project version is **14**. The migration writes `parser: 2` on every version 13 entry that has none:
version 13 omitted the number when it was current, and "current" now means 3.

### Acceptance criteria (Part 2)

- **B1** — The mixed fixture now imports one group with no white background body, and its export has
  one body besides the model, named after that group. The group holds the red square and the blue
  line, which Part 1 imports; without the line it holds only the square.
- **B2** — The same fixture saved with `parser: 2` and reopened imports the background body again
  and reports `unpainted`. Saving it again keeps `parser: 2` and reopens unchanged.
- **B3** — A `<mask>`, `<clipPath>` and `<pattern>` outside `<defs>` each yield no object; the same
  elements inside `<defs>` still yield none, as today.
- **B4** — A hidden group that was visible when saved at `parser: 2` keeps its bodies and its
  visibility flag on reopen, and gains none.
- **B5** — A file with only hidden content fails with the "no shapes to inlay" error, not an empty
  import, and the file is named.

Part 1's AC4 and AC5 were written for reading 2. The same file now reads "1 part differs from your
file" and "2 shapes in 1 group", because the background is neither imported nor reported.

### Implementation notes (Part 2)

- **A `<use>` still draws what it points to**, including a symbol. Only shapes nobody asked to draw are
  definitions.
- **A zero-width line is reported as `stroke-lost`, whatever its shape.** Reading 2 imported bent and
  closed ones as `unpainted` solids. The maker drew a line, so it is named rather than dropped quietly.
- **Skipped shapes take no number**, so unnamed shapes that remain are still "rect 1", "rect 2".

## Test mapping

AC1–AC3, AC13 and AC16 go in `test/svg-groups.test.ts`; AC2 also in `test/example-asset.test.ts`. AC14,
AC15 and AC16's saved project go in `test/project.test.ts`. The rest are e2e: a new `test/e2e/import-notes.test.ts`, with
AC7 in `test/e2e/multi-face.test.ts` and AC6 beside the SVG failure case in
`test/e2e/status.test.ts`. AC12 must be e2e: jsdom does not apply the class rule and gives black.
Part 2's B1–B5 go in `test/svg-groups.test.ts` and `test/project.test.ts`.

Update Help and README "Limitations" in the same change, so both match the table and the
straight-line fix.

## Build order

The assignment dialog's opening text belongs to proposed 0044, and the "obj" label in the artwork
row to proposed 0045. Whichever lands second rebases onto the other. Part 2 waits for Part 1 and for
the play findings on visible artwork to settle.

## Non-goals

Rewriting SVGs, fetching linked files, a new SVG renderer, geometry changes beyond correcting strokes,
and any promise that an SVG without notes is fully supported or
printable.
