# 0039 — Say what an SVG import left out, changed or added

**Status:** proposed, not implemented; revised against staging `c07ac9d` ·
**Horizon:** recommended first of 0037–0039, before the public beta (owner decision) ·
**Extends:** [0034](0034-multi-svg-workflow.md) · **Touches:** [0016](0016-wall-thickness-warnings.md)
feedback list, [0033](0033-apply-artwork-to-face.md), ADR-0005

## Story

As a maker, I want to be told when my SVG came in differently from the drawing, and which part
to fix, before I print something that is missing a line or has an extra slab in it.

## What happens today

Measured on `c07ac9d` in Chromium, with a 20 × 20 × 10 mm box and one SVG that holds an unpainted
100 × 100 background, a red square, a blue line and a picture:

- The line and the picture are dropped. The unpainted background is imported as a solid, in the
  same group as the red square, so the face shows one white square.
- The message says "Loaded 2 SVG objects in 1 groups onto Face 1 … Stroked artwork filled to its
  silhouette." It names neither loss, and the stroke sentence is wrong: the line was dropped.
- The message goes after six seconds. Generate then reports "Generated 1 body on 1 face. All
  watertight. Ready to export."

`parseArtwork` already returns `skipped`, but nothing displays it. One file and several files get
different wording for the same facts. A bad file gives "Error: Invalid SVG" without a filename.

## Import notes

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
| `stroke-lost` | shape with a visible stroke that yields no contour, such as a straight `<line>` or an open path of one or two straight segments | dropped | This line was not imported. Convert its stroke to a path. |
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

This spec reports; it changes no geometry. A saved project stores the SVG text and finds group
members by object index, so importing more or fewer objects would break existing projects. Fixing
the `stroke-lost` case, or skipping the last three codes, needs its own spec with a project
version hop that keeps the old reading for old files.

**Known gaps, not reported:** partial opacity, filters, dash patterns, markers, percentage sizes,
nested `<svg>` positions, `<foreignObject>`, and CSS rules other than a single class or id. The app
therefore never says a file imported completely.

## Where it appears

| Place | Content |
|---|---|
| Artwork list, under that SVG's row | A closed disclosure: "3 parts differ from your file", counting `affected`. Open, it groups the notes under the three headings above. Each note has its text, count and up to five names, then "and N more". Amber text, like the slot warning. |
| Canvas feedback, six-second message | "Loaded mixed.svg onto Face 1: 2 shapes in 1 group. 3 parts differ from your file — open the list under mixed.svg." |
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

## Lifecycle

- Notes sit on the in-memory `FaceArtwork` entry, so removal, undo and redo carry them. Stroke mode
  changes, copies (0033) and project opening parse again, so they recompute them.
- Notes are not saved. The project format stays as it is, with no migration.
- There is no dismiss control. The disclosure is closed by default, and correcting or removing the
  SVG clears it.

## Acceptance criteria

- **AC1** — For each code, a fixture with that one construct beside a plain rectangle returns
  exactly one note with the expected code, count and names. The imported object names, colours and
  contours equal those recorded from `c07ac9d`. `stroke-lost` covers a `<line>`, a two-point path
  and a three-point path. A gradient-filled shape with a stroke returns two notes and `affected` 1.
- **AC2** — `oneGroupSvg`, `twoGroupsSvg` and the bundled logo return `[]`, and no disclosure is
  rendered for them.
- **AC3** — Three pictures and seven unnamed texts return two notes with counts 3 and 7. The list
  shows five names and "and 2 more" for the texts. Parsing twice returns equal notes.
- **AC4** — With the SVG described above, the row reads "3 parts differ from your file". It still
  does after 6.5 s, after Generate, after a nudge and after a second Generate. At no point does a
  notice containing "Previous generate" mention the SVG.
- **AC5** — That import's message contains `mixed.svg`, "3 parts differ" and "1 group", and does
  not contain "silhouette". One file and several files use the same note text.
- **AC6** — After Generate, choosing a malformed SVG, and then a text-only SVG, gives an error that
  contains the filename and "was not added", and neither "Error:" nor "Invalid SVG". Faces, groups,
  undo depth and the enabled Export button are unchanged.
- **AC7** — Assigning a good and a bad file changes no face. The dialog names the bad file, no
  `.sc-error` exists while it is open, and none remains after Cancel.
- **AC8** — A closed unfilled stroke shows `stroke-filled`. Choosing Extrude outline removes the
  note, and Undo brings it back.
- **AC9** — Applying the artwork to Face 2 shows the same notes there. Removing the SVG from Face 2
  leaves Face 1's notes, and Undo restores Face 2's.
- **AC10** — Saving stores only `name`, `text` and `strokeMode` for each artwork, at an unchanged
  `PROJECT_VERSION`. Reopening shows the same notes and leaves the project clean.
- **AC11** — An element with `id="<img src=x onerror=alert(1)>"` is listed as literal text, and the
  disclosure contains no `img` element.
- **AC12** — At 1280 × 720 with one SVG, the closed disclosure is visible without scrolling. Enter
  and Space toggle it and keep focus. A 60-character filename or id causes no horizontal overflow
  at 1280 × 720 or 390 × 844.
- **AC13** — In Chromium, a `<style>` class fill imports in its own colour with no `paint` note.

## Test mapping

AC1–AC3 go in `test/svg-groups.test.ts`; AC2 also in `test/example-asset.test.ts`. AC10 goes in
`test/project.test.ts` and an e2e reopen. The rest are e2e: a new `test/e2e/import-notes.test.ts`,
with AC7 in `test/e2e/multi-face.test.ts` and AC6 beside the SVG failure case in
`test/e2e/status.test.ts`. AC13 must be e2e: jsdom does not apply the class rule and gives black.

Update Help and README "Limitations" in the same change, so both match the table.

## Build order

The assignment dialog's opening text belongs to proposed 0044, and the "obj" label in the artwork
row to proposed 0045. Whichever lands second rebases onto the other.

## Non-goals

Rewriting SVGs, fetching linked files, a new SVG renderer, geometry changes, and any promise that
an SVG without notes is fully supported or printable.
