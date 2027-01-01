# inlayr

<p align="center">
  <a href="https://inlayr3d.com"><strong>Live at inlayr3d.com</strong></a>
</p>

Apply SVG artwork onto a flat face of an STL or 3MF model and export separate, coloured inlay bodies ready to slice — entirely in your browser. Your models and artwork never leave your browser; only feedback you choose to send does.

Where the project is going: [product charter](docs/charter.md) and [roadmap](docs/roadmap.md).

**Author:** Lloyd Engebretsen ([GitHub: lowside](https://github.com/lowside))

## What's new

- **Simple intro** and **Logo inlay** — try a two-colour ring and disc or the full logo on a bundled slab
- **Help dialog** — quick start, keyboard shortcuts, and concept explanations
- **More drawer** — Beta badge, version string, and links to Help · Feedback · Privacy · Licenses
- **Browser support check** — clear guidance when WebGL 2, WebAssembly, or the Fetch API is unavailable
- **Privacy dialog** — explains local processing, analytics and feedback
- **Feedback form** — message + diagnostics → GitHub issue, with optional Turnstile CAPTCHA
- Multi-face artwork, copy/paste layouts, hover preview, wall thickness warnings, 3MF model import

## Features

**Loading models**
- Load STL (binary and ASCII) and 3MF models, including files saved by Bambu Studio or OrcaSlicer, with a full 3D viewport (orbit, zoom, pan). A text STL with a damaged number is not loaded, because it could have the wrong size or shape: export it as a binary STL. A project whose model an earlier version read at the wrong size, or inside out, opens corrected, with a notice that says what to check.
- Drop an STL, 3MF or SVG anywhere on the page to load it as **Load model** and **Add SVG** do.
- Try either example from Welcome or Help. Both load a slab with the artwork already placed.

**Faces and artwork**
- Click any connected coplanar region to add it as a face. Each face holds its own SVG list, text, groups and shared placement.
- **Without a mouse**: Tab to **Choose a face from a list** in the Faces section (the link shows when it has focus). Up and Down arrows move through the model's flat faces, turning the view and tinting each; Enter uses one and Esc cancels. Each name says which way the face points.
- **Round walls**: click the outside of a round wall, such as the side of a mug, and Placement shows **Follow the surface**. Turn it on to take inward artwork around the wall at an even depth, in the preview and the 3MF; off cuts it straight in. It is off to start with. Artwork that reaches past the wall that was found, or into a hole, is named before you generate. The list for working without a mouse shows round walls after the flat faces. Cones, domes, the insides of holes and raised artwork are always cut straight.
- **Faces list**: editable label, number of objects, Edit/Delete; click a face already listed to activate it.
- **Clip to owning body** is on for new faces. A face marked `Body 2 of 3` clips and pockets only the second connected shell. Uncheck it to let inward artwork span bodies. Older projects keep whole-source clipping until you opt in. Touching STL parts can weld into a single body. A sealed cavity belongs to the body around it, so a hollow model stays hollow.
- Add one SVG at a time to build a list on the active face. Each fits the face at its own scale; position and rotation are shared. Change stroke mode or remove one SVG without losing the others or typed text.
- **Swap a drawing**: **Replace** beside an SVG takes a new version of it. Groups keep their colour, depth and other settings by name. With the same page (`viewBox`), unchanged shapes stay where they were; otherwise the new drawing is fitted inside the old one's box. One undo step.
- **Edit text** on a text's group card reopens the form with its words, font, size, spacing and alignment. Saving keeps position, rotation, colour, depth, clearance and outline; the aligned edge (or middle) and first baseline stay put. Text split across groups or merged with other artwork cannot be edited until its letters are back in their own group.
- **Import notes**: when an SVG comes in differently from the drawing, an amber list under its name says what was left out, changed or added, and names the parts. It stays through Generate and edits. Strokes import with their real width, joins and caps. Projects saved before version 13 keep the outlines they were saved with; remove the SVG and add it again to get the corrected ones.
- Select several SVGs together to **assign each to a different face**. Review or change the filename-ordered assignments before importing. This replaces the first SVG on each chosen face as one undoable edit.
- Every SVG is sized to fit the face on its own, however large its drawing units are.
- **Apply artwork to**: open **Layout actions** on the active face, choose another face with at least one group, then apply as-is, with **Mirror X** (left/right) or **Mirror Y** (top/bottom). This replaces the other SVG list and copies your grouping and placement without refitting. The target keeps its colours, print assignments and typed text. Edit either face independently, or undo the whole apply in one step.
- To transfer only placement and group settings, use **Copy layout** and **Paste layout** instead. Groups match by name.

**Groups and placement**
- SVG groups come from `<g>` elements (nested included); leftover shapes go in "Ungrouped".
- **Depth** accepts a signed distance or a signed whole number of printer layers: negative carves a pocket, positive stands proud. Groups default to −0.5 mm. Enter or Tab commits; Escape cancels. Underprint counts are positive only.
- **Include in export** off or zero distance excludes a group. Include restores its saved depth, form and layer height; if none was saved, enter a nonzero value. **Visible** is independent. All groups depth edits skip hidden and excluded groups.
- Corner/edge squares scale, the centre dot moves, the rotation ring rotates. Scope: **All groups** (default) or **Selected groups**.
- Select several groups with ⇧-click to move, turn and resize them as one piece. Their spacing and proportions stay. X, Y and Rotation are those of the active group.
- X/Y/Rotation/Scale/Depth fields update live during a drag.
- X and Y are measured from the middle of the face's width and height. **Fit to face** and **Centre** use the same point.
- Type the width or height before rotation and clipping, in millimetres or inches. Unlock the aspect ratio to stretch one axis, or fit and centre the artwork on demand.
- **Draft preview** (default on) skips clipping for fast placement of large SVGs. Uncheck for exact clipped result.
- Merge groups, regroup by fill colour or one per object; drag a row to move objects between groups. A regroup gives each artwork colour its own print slot, as an import does. **By fill colour** makes more than one group of a colour when another colour is drawn in between, such as white stars on the blue corner of a flag over white stripes, so what is drawn on top prints on top. The status line says which colours. If that takes more than 8 extra groups, as in many traced pictures, each colour keeps one group and a message says that some shapes will be hidden. A very detailed drawing in which colours overlap can also keep one group per colour, and a message says that some shapes may print under others.
- **Colour**: ⇧-click groups and apply one colour to their fills, a specific base layer, or their outlines. Missing layers and outlines are skipped. You can extend an outline edit to the rest of its shape. One Apply is one undo step.
- Click the **colour name** beside a swatch for colours already in the job, then unused artwork colours on this face. `≈` marks a nearest name. **Pick from artwork** takes the original colour of the next object you click; Escape cancels. **Pick from screen**, where available, samples a pixel including any lighting.
- **Replace everywhere…** in a palette chip’s menu changes that exact colour on every face in one undo step. It leaves the model colour in Settings alone. The app warns when touching groups, or a group and its base or outline, share a slot or use slots with similar colours. It never blocks the change.
- **Export:** one body per visible, non-zero-depth group on every face; objects inside a group union into one body.

**Filaments and export**
- Artwork fills seed the **print slots** on groups, underprint layers and outlines. Choosing a colour uses the slot that has it, or adds one, and leaves other groups as they are. A slot the change empties is removed, unless you named it, added it or coloured it in Settings; the file does not record the last two, so see [spec 0009](docs/specs/0009-material-mapping.md) for what is kept after reopening. You can also select a slot directly. **Settings → Filament slots** names and recolours spools across all faces. The source slot controls every source body; the device model colour seeds new or migrated projects only. **Merge…** beside a slot moves every fill, base layer and outline on it to another slot, removes it and renumbers the later ones, in one Undo step (a slot still named `Filament` plus its own number takes the new number; any other name stays); when a job has more than four slots, the canvas notice’s **Open filament slots** goes there.
- The project holds up to 16 slots. At the limit, check the closest-colour assignments. Each used slot exports as one standard material, with a body legend in the file and export status. Review assignments in the slicer: similar colours may map to one filament, and standard 3MF cannot enforce AMS slot numbers. OrcaSlicer takes each part's filament number from the file but not its colour, so load your filaments there in slot order.
- **Generate bodies** clips every visible non-zero-depth group at its depth across every face, then switches the viewport to the generated bodies.
- **Inspect the result** — the canvas button switches between **Edit placement** and **View result** without losing Export. Editing artwork or switching faces makes the result stale. Generate again to export.
- **Canvas feedback** — choose **Show all** and scroll for more notices; progress, success and **Latest export** always show below them. **Go to group** opens the affected depth editor. **Latest export** keeps body names, filament colours, pocket splits and overlap warnings until another export or job change.
- Press and hold overlapping artwork to choose a group. A hint appears on the first such press each session; Escape dismisses it.
- **Pocketed export** (default): each source body is a separate 3MF object, with its inward inserts cut out. Generate names artwork trimmed to its body; export reports any body split by a cut. **Raw export** keeps the original model in one untouched object for slicers that use negative parts.
- One body per group; named `Face label: group` and unique. 3MF download named after the open project or model.
- Bodies are listed in drawing order: where two overlap, slicers print the later one, so the shape drawn on top shows.
- If artwork bodies overlap, Generate and export name each overlapping pair and which one prints on top (five pairs at most, then a count), without blocking either. Check the shared areas in your slicer. Contact alone is not overlap.

**Keyboard shortcuts**
| Key | Action |
|---|---|
| ⌘/Ctrl+S | Save project |
| ⌘/Ctrl+O | Open project |
| ⌘/Ctrl+Z | Undo |
| ⌘/Ctrl+⇧+Z or Ctrl+Y | Redo |
| Arrow keys | Nudge 0.1 mm (⇧ = 1 mm) |
| R | Reset placement |
| 1–9, 0 | Toggle group visibility by its card number — `1` toggles the first group, `2` the second, … `9` the ninth, `0` the tenth |
| ⌘/Ctrl+⇧+C | Copy face layout |
| ⌘/Ctrl+⇧+V | Paste face layout |
| ⌘/Ctrl+⇧+M | Paste + Mirror X |
| ⌘/Ctrl+⇧+Y | Apply artwork + Mirror Y to the chosen face with Layout actions open and focus outside fields |

The **Help dialog** in the app is the authoritative list of shortcuts: it also
covers hold-⇧ (constrain movement, 15° rotation snap), hold-Alt (per-axis stretch
on an edge square), Esc/↑/↓/Enter in the group picker, and the rule that
shortcuts are ignored while you are typing in a field, except Save and Open.

**Other**
- **Save / open project** (`.inlayr`): embedded model, SVG, typed texts, groups, placements, depths, clearances.
- **Undo / redo** up to 50 steps for all authoring edits. Undo and redo of adding or removing the current face also put the view back; removing the last face does not move the view, so neither does its undo or redo.
- Text onto a face: Atkinson Hyperlegible Bold (bundled, OFL 1.1) or any local `.ttf`/`.otf`.
- Wall thickness warnings when a pocket is deeper than the remaining material, and a thin-floor hint when an inlay leaves less than 0.4 mm under it (adjustable in Settings; 0 turns it off).
- **Watertightness report**: canvas feedback names any open body. After edits, old trim and watertightness reports say **Previous generate**; wall warnings follow the current placement.
- Scope defaults to **All groups**: one set of handles moves, rotates, and scales every group together.
- **Three selection ranks you can tell apart at a glance**: the active group gets a solid accent outline and its card a filled disc; ⇧-selected groups get a dashed outline and a hollow ring; the group under the pointer (or the picker row the arrow keys are on) gets a fine dotted outline. Pattern and weight carry the meaning, not colour alone, and the picker badges the row that is already active.
- Group cards are keyboard-operable: Tab to a card, Enter selects it, ⇧+Enter adds it to the selection.

## Usage

1. Choose **Simple intro** or **Logo inlay** in Welcome or Help, or choose an STL / 3MF file.
2. Click a flat face on the 3D model to add it. Spin the view by dragging the background. Without a mouse, Tab to **Choose a face from a list** in the Faces section.
3. Load an SVG for the active face, or type text in the **Add text** section.
4. Set the **Depth** (mm) for each group: negative = pocket, positive = proud of surface. On a round wall, turn on **Follow the surface** to take the artwork around it.
5. Click **Generate bodies**, then **Export 3MF**. The viewport switches to the generated bodies; the button in the Export section now reads **← Edit placement** to go back, and any edit returns to editing automatically.

> Model and artwork processing runs entirely in your browser: your files are never uploaded. Only feedback you choose to submit is sent, as a GitHub issue.

## Saving your work

**Save project…** writes one `.inlayr` file holding the model (embedded), each
face's SVG list and typed text, groups, placements, depths, clearances and print slots — everything
needed to reopen the job weeks later with **Open project…**. See
[docs/specs/0003-project-file.md](docs/specs/0003-project-file.md).

**Unsaved changes** warns before replacing work. A 3MF export is not a project save.
After 800 ms without edits, inlayr tries to keep a local recovery draft for up to
three jobs. Reloading, closing or crashing can interrupt a write: you may get an
older draft or none. Cancel the browser warning and **Save project…** to keep the
latest changes. On return, choose **Restore** or **Discard** if offered a draft.

## Project structure

| Path | Contents |
|---|---|
| `src/app/` | Browser UI: page markup, state, 3D viewport, panels and styles |
| `src/core/` | Geometry, model, SVG and text import, and project files |
| `src/worker/` | Cloudflare Worker: feedback endpoint, response headers and static-asset handling |
| `src/assets/` | Bundled font and logo images |
| `public/` | Files served as they are: examples, license texts, icons |
| `test/` | Vitest unit tests; Playwright browser tests in `test/e2e/` |
| `scripts/` | Build, release and slicer-check scripts |
| [`docs/specs/`](docs/specs/) | Testable acceptance criteria per feature |
| [`docs/`](docs/) | Product charter, roadmap, architecture decisions, branding and deployment |

## Run locally

```sh
npm install
npm run dev
```

App runs at <http://127.0.0.1:5173/>.

## Requirements

Node 24 ([`.nvmrc`](.nvmrc)); `package.json`'s `engines` also accepts 22.22+ and
26+.

## Tests

CI runs four checks, available locally as four commands:

```sh
npm run typecheck          # tsc --noEmit
npm test                   # Unit tests (Vitest, no browser required)
npm run build              # copy-licenses → tsc --noEmit → vite build
npm run test:e2e           # Browser tests (Playwright Chromium)
npx playwright install chromium  # Install browser once before e2e
npm run test:all           # Unit then browser tests
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch model and the
documentation phrases `.agents/play-probes.sh` pins in CI.
`make help` lists the targets and `make check` (typecheck + unit + build) is
the pre-commit gate.

## Dependencies

| Library | Version | License | Usage |
|---|---|---|---|
| three | 0.187.0 | MIT | 3D viewport, raycasting, geometry |
| manifold-3d | 4.0.0 | Apache-2.0 | Mesh booleans and clipping (WebAssembly) |
| opentype.js | 2.0.2 | MIT | Font parsing and glyph outline extraction |
| fflate | 0.8.4 | MIT | ZIP compression for 3MF export |

License texts are served at [/licenses/](/licenses/) and listed in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).
The bundled font Atkinson Hyperlegible Bold is © Braille Institute under SIL OFL 1.1.

## Limitations

- **SVG import differences** are listed under that SVG in the sidebar. Left out: `<text>` (convert to paths or use the Text section), pictures, links to anything outside the file, shapes with no area and the outline of a filled shape. Changed: a closed outline becomes solid unless you choose **Extrude outline**, gradients, patterns and unreadable colours turn white, clips and masks are ignored, and groups parked outside the artboard move onto it. Shapes the file does not show are not imported and not listed: hidden and unpainted shapes, and the contents of a mask, clip or pattern. Projects saved by an earlier version keep such shapes and list them.
- **Drawings an earlier version got wrong:** a saved project keeps its artwork as you saved it. If a drawing in it differs from its file, such as a star without its middle, a missing polygon, a curve that bends the wrong way, a part in mm that is too small or a wrong colour, a notice names the shapes. **Correct drawing** fixes it on every face that uses it, keeps your placement, depths and chosen colours, and can be undone.
- **Not listed there:** partial opacity, filters, dash patterns, markers, percentage sizes, nested `<svg>` positions, `<foreignObject>`, lines that are skewed or stretched, and CSS rules other than a single class or id. An SVG without a list can still differ from the drawing.
- **SVGs that are refused:** a `slice` root viewBox, or a percentage width or height on the root.
- **Text:** one font per text block, horizontal left-to-right only (no RTL, vertical text, or text on a path). Size is cap height.
- **One colour per group:** mixed fills print in the artwork colour that shows the most area, and the group card says so. **By fill colour** splits them. Moving objects preserves the destination colour; merging preserves the first selected colour. **Use artwork colour** restores that original fill. The SVG stays unchanged.
- **Nested groups:** a drawable object belongs to its innermost `<g>`; a parent group exports only its directly owned objects.
- **Pockets deeper than the wall** punch through; the export reports if the part ends up in more than one piece.
- **vectorizer.ai "Fill gaps":** disable this option before tracing artwork. Fill gaps produces overlapping stroke and fill regions between adjacent colour groups, causing incorrect colour blending in the preview and wrong bodies on export.
- **Draft preview** skips clipping; uncheck for the exact clipped result before generating.
- Inward bodies overlap the source in raw export mode; designate as negative parts in the slicer.

## Deploy

Hosted on Cloudflare Workers (Workers Builds). See [`docs/deploy.md`](docs/deploy.md)
for the branch model, the release flow, build settings, environment variables and
secrets, the CSP mechanism, and the repository-visibility checklist.

## License

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). If you run a
modified version as a network service, you must make its source available to users
under the same license. Third-party dependency licenses are in
[`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md). Read
[`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request; contributors
agree to [`CLA.md`](CLA.md).
