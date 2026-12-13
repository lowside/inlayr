# 0003 — Project file

**Status:** implemented · **Horizon:** P0
**Owner need:** nothing survives a reload today.

## Story

As the maker, I want to save a job and reopen it later, so I can come back to a
set of knife scales weeks after the first session.

## Format

One `.inlayr` file — JSON, zipped only if the model is embedded:

```jsonc
{
  "version": 1,
  "model": { "name": "scales.stl", "sha256": "…", "bytes": "…base64…" }, // embedded
  "artwork": { "name": "ruby.svg", "text": "<svg …>" },                  // embedded
  "strokeMode": "fill",
  "shared": { "x": 0, "y": 0, "rotation": 0, "scale": 1.2 },
  "groups": [
    { "id": "group-1", "name": "Skin", "color": "#feb994",
      "depth": 0.5, "direction": "inward", "visible": true,
      "fillRule": "evenodd",
      "placement": { "x": 0, "y": 0, "rotation": 0, "scale": 1 },
      "objectIndexes": [3, 7, 11] }
  ],
  "face": { "triangleIndex": 4021 }
}
```

Objects are referenced by index into the parsed SVG, not duplicated: the SVG text
is the single source of truth for geometry.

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

New `src/core/project.ts` (serialize/deserialize, pure, tested), `main.ts` wiring,
file input/output.
