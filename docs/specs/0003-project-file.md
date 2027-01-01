# 0003 — Project file

**Status:** implemented · **Horizon:** P0
**Owner need:** nothing survives a reload today.

## Story

As the maker, I want to save a job and reopen it later, so I can come back to a
set of knife scales weeks after the first session.

## Format

One `.inlayr` file — **plain UTF-8 JSON with the model base64-embedded. It is
never zipped**, which is what makes AC5's byte-identical second save possible
(a zip carries timestamps and compression choices). `src/core/project.ts` has no
compression dependency at all: `serialize()` returns
`JSON.stringify(project, null, 2) + '\n'` and `parse()` is `JSON.parse`.

The current writer emits **version 17** (`PROJECT_VERSION`, `src/core/project.ts`).
This is a real `serialize()` output, elided only in the two base64 blobs:

```jsonc
{
  "version": 17,
  "model": {
    "name": "scales.stl",
    "data": "…base64 of the model file…",
    "sha256": "…SHA-256 of the decoded bytes…"
  },
  "faces": [
    {
      "id": "face-1",
      "label": "Face 1",
      "triangle": 4021,               // the face's first triangle
      "picker": 2,                    // how its other triangles are found
      "wall": { "triangle": 4025, "picker": 1 },  // the triangle clicked, and how the round wall on it is found
      "scope": "owning-body",         // or "whole-source"
      "artworks": [{ "name": "ruby.svg", "text": "<svg …>", "strokeMode": "fill", "parser": 5 }],
      "shared": { "x": 0, "y": 0, "rotation": 0, "scaleX": 1.2, "scaleY": 1.2 },  // x, y from the balance point
      "groups": [
        {
          "id": "group-1", "name": "Skin", "color": "#feb994",
          "depth": -0.5,              // signed: negative pocket, positive proud
          "direction": "inward",      // written for older readers; derives from the sign
          "visible": true,
          "fillRule": "evenodd",
          "placement": { "x": 0, "y": 0, "rotation": 0, "scaleX": 1, "scaleY": 1 },
          "objectIndexes": [0],
          "clearance": 0,
          "underprint": [],
          "outline": null,
          "wrap": false,              // true: follows the round wall
          "slot": 2
        }
      ],
      "texts": []                     // typed texts: text, fontId, size, spacing, align
    }
  ],
  "activeFaceId": "face-1",
  "fonts": [],                        // only user-loaded font files a text uses, base64
  "slots": [{ "color": "#aab5c4", "name": "Filament 1" }, { "color": "#feb994", "name": "Filament 2" }],
  "sourceSlot": 1
}
```

Objects are referenced by index into the parsed artwork, not duplicated: the SVG
text is the single source of truth for geometry. Object indexes are stable across
a save because typed-text glyphs are appended after the SVG's objects.

### Version 1 — the oldest file the app still opens

Kept as documentation of the migration chain (`migrateV1`..`migrateV9`); the app
never writes it:

```jsonc
{
  "version": 1,
  "model": { "name": "scales.stl", "sha256": "…", "data": "…base64…" },
  "artwork": { "name": "ruby.svg", "text": "<svg …>" },
  "strokeMode": "fill",
  "shared": { "x": 0, "y": 0, "rotation": 0, "scale": 1.2 },
  "groups": [
    { "id": "group-1", "name": "Skin", "color": "#feb994",
      "depth": 0.5, "direction": "inward", "visible": true,
      "fillRule": "evenodd",
      "placement": { "x": 0, "y": 0, "rotation": 0, "scale": 1 },
      "objectIndexes": [3, 7, 11] }
  ],
  "face": 4021
}
```

Version history: 2 added several faces (v1 lifts to one face labelled `Face 1`),
3 added typed texts and embedded fonts, 4 added per-group `clearance`, 5 made
`depth` signed, 6 split the single placement `scale` into `scaleX`/`scaleY`.

**Version 7** ships spec [0025](0025-underprint-layers.md)'s `underprint` and is
where spec [0026](0026-group-outline.md)'s `outline` lands; one hop, `migrateV6`,
fills both defaults. A version 6 file opens with no layers and no outline:

```jsonc
"underprint": [                       // absent or [] means none; nearest the insert first
  { "thickness": 0.4, "color": "#ffffff", "material": "White base" }
],
"outline": {                          // absent or null means none
  "width": 0.4, "color": "#ffffff", "edges": "outer"   // outer | inner | both
},
"layerHeight": 0.2                    // absent means the device default (spec 0027)
```

Both fields describe extra bodies with the group's own depth, so a file opened by
a build that predates them loses those bodies *and* keeps the pockets cut to
them — which is why they are written to the project rather than derived from a
device preference (ADR-0026).

`outline` is stored per group even though the band it produces is per **cluster**
(ADR-0027): the file records what each group asks for, and the cluster is derived
from the sections on every generate, because a stored cluster would go stale the
moment a drag changed the geometry. A version 6 file therefore has no cluster to
migrate — `migrateV6` only fills `outline: null`.

`layerHeight` is the group's ruler, not its geometry: spec
[0027](0027-extrusion-layer-form.md) enters and reads `depth` and each layer's
`thickness` as `height × count`, and stores the product in millimetres. A file
opened on a device with a different default height therefore generates exactly the
same mesh. The device sets the default form for unset groups; an authored
form is saved with the group (0042).

**Version 8** adds only `scope` per face (spec [0032](0032-object-scoped-inlay.md)).
New faces start at `owning-body`; faces from versions 1–7 open as `whole-source`.
The picked triangle and hash-checked model determine the owning body. Neither
component indexes nor imported object names are stored.

**Version 9** lifts a face's single SVG and stroke mode into `artworks` (an
empty array for no SVG). Objects concatenate in list order, then text glyphs.
The migration changes neither group membership nor object indexes (spec 0034).

**Version 10** adds one project palette of 1–16 filament slots, `sourceSlot`
and a one-based `slot` on every group, base layer and outline. Migration seeds
the source from the device model colour and assigns by artwork colour in face
and group order, then auxiliary bands. Later changes to the device default do
not change the saved palette (spec 0009).

**Version 11** adds `restoredDepth` and `restoredForm` for excluded groups.

**Version 12** stores `depthForm` (`distance` or `printer-layers`) and freezes
`restoredLayerHeight` separately from the active `layerHeight`. Insert depth
and both rulers retain full precision. A v11 exclusion uses its recorded form
and explicit ruler; an absent layer ruler cannot be guessed. A missing or
invalid restoration (including zero or a depth beyond ±100 mm) requires explicit
re-entry. Pre-v11 zeros have no saved depth. Recovery uses this same format.

**Version 13** ([0039](0039-svg-diagnostics.md) Part 1) adds an optional `artworks[].parser` integer
and pins every older file to `parser: 1`, so an SVG the parser now reads differently reopens with the
objects it was saved with. It is omitted when it equals the current `ARTWORK_PARSER`; a value the
app does not know is refused.

**Version 14** ([0039](0039-svg-diagnostics.md) Part 2) adds no field. `ARTWORK_PARSER` is now 3, which
leaves out shapes the SVG does not show, so migration writes `parser: 2` on every version 13 entry that
omitted it. Those projects keep the objects, groups and visibility they were saved with.

**Version 15** ([0048](0048-correct-readers.md)) means that the model was read correctly when the project
was saved. An older project whose text STL or mirrored 3MF was misread opens corrected, with a notice
(ADR-0043). `artworks[].parser` is now always written: migration writes `parser: 3` where version 14
omitted it, and a version 15 file without it is refused. A `parser` above the newest one the app knows
is refused as a project from a newer version. Reading 4 ([0056](0056-colours-as-drawn.md)) needs no new version: older
projects keep their own number, so their outlines do not change. An optional `model.reading` says that the model was *not*
corrected, because its text STL only works as v0.2.0 read it. `"v0.2.0"` is its only value, and any other
is refused as from a newer version.

**Reading 4** ([0048](0048-correct-readers.md)) was the next `parser` of new SVGs. It needed no new version, because every
entry states its reading. Saved drawings keep 1, 2 or 3 until the maker chooses **Correct drawing** or replaces them.
**Reading 5** (0048) is the `parser` of new SVGs since. It needs no new version either, and drawings on 4 keep it in the
same way.

**Version 16** ([0004](0004-multi-face.md)) adds `picker` to every face: the rule that finds the face's
other triangles from `triangle`. Rule 2 selects the whole flat face. Rule 1 grew the face from the clicked
triangle and could stop at a patch; migration writes it on every older face, so the area, zero point and
artwork stay as saved. It is always written, and a value the app does not know is refused.

**Version 17** ([0047](0047-wrap-onto-cylinder.md)) adds `wall` to every face and `wrap` to every group.
`wall.triangle` is the triangle that was clicked and `wall.picker` the rule that finds a round wall from it;
neither says that there is one. Migration writes the face's own `triangle`, `picker: 1` and `wrap: false`, so
older projects open and export as before. Both are always written. A `wall.picker` the app does not know is
refused.

**Where positions are measured from.** In every version, `shared.x` and `shared.y` are millimetres from the
balance point of the face: the centre of area of its triangles. The app shows positions from the middle of
the face's width and height (spec [0053](0053-measure-from.md)), so it adds the distance between the two when
a project opens and takes it off when it saves (ADR-0045). That distance is rounded to six decimals, like every
stored number, so opening and saving changes nothing. Group placements sit inside `shared` and are not converted.

## Acceptance criteria

- **AC1** — Save then open reproduces object count, group names, colours, depths,
  directions, visibilities, per-group placements, shared placement and stroke
  mode exactly.
- **AC2** — Reopening re-selects the recorded face without the user clicking.
  Faces are rebuilt from their saved triangle indexes, and the active face is
  resolved through the saved face ids. When the recorded active face id does
  not resolve — the file names none, or the id matches no rebuilt face —
  `restoreWorkspace` falls back to the first saved face rather than refusing,
  so the project always opens; the user re-picks a face only if they want a
  different one.
- **AC3** — A file saved from a future `version` is refused with a clear message,
  not half-loaded.
- **AC4** — A file whose embedded model hash does not match its `model.name` data
  is refused (corrupt or hand-edited).
- **AC5** — Saving twice produces byte-identical output for the same state, so
  files diff meaningfully in version control.
- **AC6** — Save and open are keyboard-reachable (Ctrl/⌘+S and Ctrl/⌘+O)
  and do not require the network.
- **AC7** — A newly loaded model, example or opened project starts clean.
  **Unsaved changes** appears beside the project controls when the job differs
  from that starting point or the last successful project save. This includes
  edits on any face and the active face, not group selection, preview, device
  preferences or generated meshes. Undo, redo or editing back to the saved
  content clears the warning, regardless of history depth.
- **AC8** — While unsaved, reload and close request the browser's native
  warning. The browser decides whether to show it and supplies its wording.
  Loading another model, loading the example or opening a project asks before
  discarding unsaved changes, including changes made while reading the file.
  Cancel keeps the job, its history and any generated result. A failed or
  superseded load cannot replace any part of the current job.
- **AC9** — Save takes the job as it was when requested. Only handing a
  `.inlayr` download to the browser advances the saved state. Edits made
  during the save stay unsaved. A failed save or a 3MF export does not
  advance it. The app cannot tell whether the browser later cancels the
  download or the user deletes the file.

## Non-goals

Cloud sync, accounts, sharing links. Local recovery drafts use this same file
format (spec [0040](0040-local-recovery.md)).

## Seams touched

`src/core/project.ts` (serialize/deserialize, pure, tested), the Save/Open buttons
in `src/app/main.ts`, and the hidden `#projectFile` input.
