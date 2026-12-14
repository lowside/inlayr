# inlayr

A local web app for making separate, coloured inlay bodies from SVG artwork on one or more planar mesh faces.

## License

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). If you run a
modified version as a network service, you must make its source available to
users under the same license. Third-party dependency licenses are in
[`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md). Contributors agree to
[`CLA.md`](CLA.md).

## Roadmap

Planning lives in `docs/`: [`roadmap.md`](docs/roadmap.md) (horizons and why),
[`decisions.md`](docs/decisions.md) (architecture decisions), and
[`specs/`](docs/specs) (testable acceptance criteria per feature). Add a need to
the roadmap before writing code for it. Visual identity (app icon and palette)
is in [`docs/branding.md`](docs/branding.md).

## Run

```sh
npm install
npm run dev
```

The app opens at http://127.0.0.1:5173/.

## Tests

```sh
npm test
```

148 tests: geometry cases (holes, artwork outside the face, curved-wall clipping with zero free edges, overlapping inward/outward bodies, 3MF round-trip), pocket export, SVG group import, manual grouping, colour grouping, per-group export selection, shared (all-group) placement, draft-preview clipping behaviour, stroked-artwork fill/outline modes, face fitting, aligning colour layers parked outside the artboard, project files (including version 1 migration), multi-face artwork and export naming, and undo/redo.

### Browser tests

```sh
npx playwright install chromium   # once
npm run test:e2e
```

`test/e2e/` drives the real app in Chromium: click a face, load artwork, switch
faces, drag, undo. Clicks target spots on a named face through the app's own
projection (`window.inlayr`), so a failure means broken behaviour rather than a
mis-aimed pixel. Kept out of `npm test` so the unit suite stays fast; run both
with `npm run test:all`.

## Build

```sh
npm run build
```

Outputs to `dist/`.

## Features

- Load STL and 3MF models with 3D viewport (orbit, zoom, pan).
- Select connected coplanar facets as a planar face. Several faces can be added, each with its own artwork; the top-right orientation nav (the view cube) turns the model so any face can be reached. Click more faces to add them: each face keeps its own artwork, groups, shared placement, stroke mode and group selection.
- **Faces list**: one row per face with an editable label (it prefixes the face's body names), triangle and group counts, **Edit** to make it active, and **Delete**. Clicking a face that is already listed activates it instead of adding it twice. Only the active face's artwork is drawn; handles, inputs and shortcuts act on it. Deleting a face removes its artwork, bodies and pockets; deleting the last face is allowed.
- **Undo / redo** (buttons, ⌘/Ctrl+Z, ⌘/Ctrl+⇧+Z or Ctrl+Y) for authoring edits: group edits (name, colour, depth, direction, visibility, move, merge, regroup, delete), placement (one step per drag, per field edit, per held arrow key, reset), face add/delete/rename and SVG import. Up to 50 steps; loading a model or opening a project starts a fresh history. Generated bodies are not undone; generate again.
- Stroked artwork: paths drawn with `fill="none"` and a stroke are **filled to their silhouette** when they are closed, which is what an inlay needs; open paths (line drawings) always extrude as an outline, because filling an open path closes it with a chord and floods the face. A "Stroked artwork" selector appears for such files to choose explicitly. Stroke colours are kept.
- Artwork parked outside the viewBox — per-colour layer copies that drawing apps leave beside the artboard — is detected and slid onto the artboard, so the layers compose into one image instead of exporting bodies nobody can see.
- New artwork is scaled to fit its face on import, since SVG user units are usually hundreds of millimetres; the first drag or typed value takes over from that fit.
- Import SVG onto the active face (select a face first); groups are read from `<g>` elements (nested groups included), with leftover top-level shapes collected under "Ungrouped".
- **Text** onto the active face: type a name or number (several lines allowed), choose the font, size (cap height in mm), letter spacing (mm) and alignment, and **Add text**. The text becomes one group named after it, at true size, with the same colour, depth, direction and placement controls as SVG artwork; counters (`o`, `a`, `B`) stay holes. The bundled font is Atkinson Hyperlegible Bold (SIL OFL 1.1); load any local `.ttf`/`.otf` instead. Characters the font lacks and outlines that collapse to nothing are left out and listed in the status line.
- Live preview on the active face: the clipped part is drawn solid, the part outside the face translucent, updated every frame while dragging.
- Placement is per group and has both handles and exact inputs:
  - Corner and edge squares scale about the artwork centre, the centre dot moves, the rotation ring rotates about the face normal. A left-drag that starts inside the artwork's projected bounding box moves it; a drag on the background orbits the camera. Right-drag (or Ctrl/⌘-drag) on the artwork rotates it. Shift constrains a move to the dominant axis and snaps rotation to 15°. Ctrl/⌘+wheel scales.
  - X/Y (mm), Rotation (°), Scale (%) and Depth (mm) fields update live during a drag and can be typed into.
  - Scope defaults to **All groups**: one set of handles around the whole artwork moves, rotates and scales every group together. Switch to **Active group** to adjust one group.
  - **Draft preview** (on by default) skips face clipping and model booleans entirely while placing: the raw extrusion is cached once per group and moved by a single matrix per frame, so initial sizing and positioning of large SVGs stays at 60 fps. Uncheck it to see the exact clipped result before generating.
  - With draft off, drag frames move already-clipped meshes rigidly (no boolean work) and re-clip on release.
  - Arrow keys nudge (⇧ for 1 mm), `R` resets, `0`-`9` toggle the first ten groups.
  - Each group row shows its transform (`x · y · rotation · scale · depth`) at a glance.
- Groups: one row per group with name, transform summary, colour, signed depth (mm), direction (outward/inward), visibility and delete. **Depth is signed and its sign is the direction**: a negative depth carves a pocket into the part, a positive depth stands proud of the surface, and zero excludes the group from export. New groups start at −0.5 mm, an inward pocket. The direction selector flips the sign, so the two can never disagree. Merge selected rows into one group, group by fill colour, one group per object, or drag a row onto another to move its objects.
- Clipping: extrude and clip to the source mesh, respecting curved surfaces.
- Export: one body per visible, non-zero-depth group on every face (objects inside a group union into one body), named `Face label: group` (e.g. `Left: Skin`) and kept unique with a ` (2)` suffix if two faces share a label; 3MF with source mesh and group colours. Hidden and zero-depth groups are skipped and their objects reported. The download is named after the open project, else the model, with a suffix saying what it holds: `<name>-pocketed.3mf` when pockets were cut into the model, `<name>-inlay.3mf` when the model is left whole. Characters a filesystem refuses become `-`.
- **Generate bodies** clips every visible group at its depth and reports what it produced: the body count, any group left out for being hidden or at depth 0, any group that fell off its face, wall thickness warnings, and whether every body is watertight. Wall warnings measure the absolute depth, so a −3 mm pocket is tested against the material behind it. The button says "Generating bodies…" and disables itself while it clips, and export stays disabled until a generate actually produced bodies — a run that finds nothing, or one whose artwork you edited while it ran, leaves the previous result unusable rather than exporting bodies that no longer match the screen.
- **Pocketed export** (default): every face's inward inserts are unioned and cut out of the one source, so the exported file slices without a CAD boolean. There is no seat gap — a multicolour print fuses insert and pocket into one solid. Tick "Raw export" to leave the source untouched for slicers that use negative parts.
- **Save / open project**: a `.inlayr` file (version 6) holds the embedded model and, per face, its label, SVG text, typed texts (string, font, size, spacing, alignment), stroke mode, groups, placements, signed depths and clearances, plus the active face. Text is re-rendered on open, never stored as outlines; a loaded font file is embedded so the project opens anywhere. Object membership is stored as indexes into each face's SVG objects followed by its texts' glyphs, so the artwork stays the single source of truth. Version 4 files open unchanged, their inward groups signed negative so they stay pockets. Version 3 files open unchanged (groups gain a clearance of 0). Version 2 files open unchanged. Version 1 files open as a single face labelled "Face 1"; a version 1 file saved before any face was selected is refused, since its artwork has no face to belong to.
- **What is open**: the loaded model, the active face's SVG and the open project are named beside their controls, and the project name is the page title. Save proposes the open project's name, else the model's. The artwork picker says why it is disabled until a model is loaded and a face is picked.
- Watertightness: bodies with free edges after clipping are reported; non-watertight bodies are rejected on export.

## Architecture

- **Geometry**: manifold-3d for mesh booleans and clipping.
- **Viewport**: Three.js with raycast face selection and planar-facet grouping.
- **SVG import**: polygon flattening from paths, hole support via winding rules; SVG `<text>` requires conversion to paths (or retype it as text). Group identity comes from the document tree; three's SVGLoader supplies the transformed geometry.
- **Text**: `src/core/text.ts` lays out glyphs with opentype.js (kerning and standard ligatures) and flattens TrueType and CFF curves to within 0.01 mm; each glyph is one artwork object, so glyphs union rather than cancel.
- **Groups**: `src/core/groups.ts` is UI-free state, shared by the preview and the exporters so they cannot disagree.
- **Faces and undo**: `src/core/workspace.ts` holds the face list and generates every face's bodies; `src/core/history.ts` is a bounded snapshot undo stack. Both are UI-free and tested in node.
- **Preview**: `previewArtwork` reuses the export prism math and returns both the kept and the discarded geometry; the viewport only renders it.

## Limitations

- **Inward bodies**: represent the removed volume but overlap the preserved source; in a slicer, designate as negative parts to obtain an empty engraving.
- **Text**: one font per text, horizontal left-to-right layout only (no right-to-left shaping, vertical text or text on a path). Size is cap height, so lowercase-only text is shorter than the number suggests.
- **SVG features not supported**: `<text>` elements (convert to paths, or retype with the Text section), filters, masks, gradients, clipping paths (including `clipPath` used to mask a layer), root viewBox `slice`, percentage viewport dimensions. Strokes are supported only as an outline extrusion or as a filled silhouette; stroke dashes and markers are ignored.
- **One colour per group**: objects in a group are exported with the group colour, so a group with mixed fills uses its dominant fill unless you change it.
- **Nested groups**: a drawable object belongs to its innermost `<g>`; a parent group exports only its directly owned objects.
- **Pockets deeper than the wall** punch through; the export reports if the part ends up in more than one piece rather than failing silently. The 3MF reader does not preserve all material extensions or per-triangle colors.
- **Vectorizer.ai "Fill gaps"**: vectorizer.ai's _Fill gaps_ option can produce overlapping stroke and fill regions between adjacent colour groups (confirmed case: Group1 ∩ Group6 overlap ≈ 93,151 mm² in a real export). These overlapping polygons render as incorrect over-filled colour blending in the inlay preview and generate wrong bodies on export. **Disable "Fill gaps"** in vectorizer.ai before tracing artwork, or use _By fill colour_ grouping after import and inspect each group for unexpected area in neighbours.

## Deploy

Hosted on Cloudflare Pages. See [`docs/deploy.md`](docs/deploy.md) for
Cloudflare Pages settings, environment variables, and the pre-publication
checklist.

## Development

- Vite dev server at `:5173`.
- Tests with Vitest; geometry test cases in `test/geometry/`.
