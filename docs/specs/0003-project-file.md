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

The current writer emits **version 6** (`PROJECT_VERSION`, `src/core/project.ts`).
This is a real `serialize()` output, elided only in the two base64 blobs:

```jsonc
{
  "version": 6,
  "model": {
    "name": "scales.stl",
    "data": "…base64 of the model file…",
    "sha256": "…SHA-256 of the decoded bytes…"
  },
  "faces": [
    {
      "id": "face-1",
      "label": "Face 1",
      "triangle": 4021,               // the picked face's first triangle
      "artwork": { "name": "ruby.svg", "text": "<svg …>" },  // or null before any SVG
      "strokeMode": "fill",
      "shared": { "x": 0, "y": 0, "rotation": 0, "scaleX": 1.2, "scaleY": 1.2 },
      "groups": [
        {
          "id": "group-1", "name": "Skin", "color": "#feb994",
          "depth": -0.5,              // signed: negative pocket, positive proud
          "direction": "inward",      // written for older readers; derives from the sign
          "visible": true,
          "fillRule": "evenodd",
          "placement": { "x": 0, "y": 0, "rotation": 0, "scaleX": 1, "scaleY": 1 },
          "objectIndexes": [0],
          "clearance": 0
        }
      ],
      "texts": []                     // typed texts: text, fontId, size, spacing, align
    }
  ],
  "activeFaceId": "face-1",
  "fonts": []                         // only user-loaded font files a text uses, base64
}
```

Objects are referenced by index into the parsed artwork, not duplicated: the SVG
text is the single source of truth for geometry. Object indexes are stable across
a save because typed-text glyphs are appended after the SVG's objects.

### Version 1 — the oldest file the app still opens

Kept as documentation of the migration chain (`migrateV1`..`migrateV5`); the app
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

**Pending: version 7** (specs [0025](0025-underprint-layers.md) and
[0026](0026-group-outline.md), both proposed) adds two optional per-group fields
and one hop, `migrateV6`, which fills both defaults. A version 6 file opens with
no layers and no outline, and re-saves as version 7:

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
same mesh. The per-group *form* (`distance` or `printer-layers`) is a device
preference and is **not** written here — spec 0027 takes no version hop of its
own.

## Acceptance criteria

- **AC1** — Save then open reproduces object count, group names, colours, depths,
  directions, visibilities, per-group placements, shared placement and stroke
  mode exactly.
- **AC2** — Reopening re-selects the recorded face without the user clicking.
  Faces are rebuilt from their saved triangle indexes, and the active face is
  resolved through the fresh face ids. When the recorded active face id does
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
- **AC6** — Save and open are keyboard-reachable and do not require the network.

## Non-goals

Cloud sync, accounts, sharing links. Autosave to `localStorage` is explicitly not
the mechanism; it may be added later as a crash guard only.

## Seams touched

`src/core/project.ts` (serialize/deserialize, pure, tested), the Save/Open buttons
in `src/app/main.ts`, and the hidden `#projectFile` input.
