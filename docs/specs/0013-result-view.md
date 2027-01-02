# 0013 — Result view: show generated bodies in the viewport

**Status:** implemented (`src/app/main.ts`, `src/app/style.css`) · **Horizon:** P1.5 · **Owner need:** "after clicking
Generate the viewport still shows the flat placement preview, so the user cannot
see what they ended up with without exporting and reimporting elsewhere".

## Before result inspection

After `Generate bodies` runs, `main.ts` has a `result: Generated | null` that
holds the exact clipped meshes for every exported group. The viewport keeps
showing whatever was there before: a draft extrusion (the default) or the
already-clipped placement preview. The user has no in-app way to inspect the
real generated geometry.

## Story

As the maker, I want to see the actual generated inlay bodies in the 3D view the
moment they are ready, so I can judge whether the result looks correct before I
print it.

## Design

**Two named view modes** in `main.ts`:

| Mode | Viewport content | Handles | Picking |
|---|---|---|---|
| `placement` (default) | draft / clipped preview per active face | shown | face picking adds/activates faces |
| `result` | all generated bodies from every face | hidden | face picking exits result view and activates that face |

**Automatic switch on generate.** When `generateBodies` finishes with ≥ 1
body, `enterResultView()` replaces the placement preview with the generated
bodies and hides the transform handles. The camera and orbit controls are
unchanged (the user was likely already looking at the right place).

**Automatic return on edit.** `invalidate()` already runs on every authoring
change (drag, field edit, undo, face deletion, re-group, etc.). It gains one
extra call: `exitResultView()`. This restores the viewport to placement mode
so the user can keep editing without any extra step. The generated bodies took
the place of the preview meshes, so `enterResultView()` also empties the preview
caches: the first edit rebuilds the preview, and later ones move it as before.

**Manual toggle.** One canvas button alternates between **Generated result · Edit
placement** (shortened on narrow canvases) and **View result**. Click, Enter and
Space switch views without generating, disabling Export, recording undo or changing
saved state. An edit in either view hides the button and disables Export. “Artwork
changed since the last generate — regenerate to export.” persists through edits,
previews and failed generation until successful generation or a new job.

**What is shown in result mode.** `result.bodies` from every face, displayed
through the existing `viewport.setPreview` API. Each body has a name, a colour
and a mesh. The mesh is already in world space (the same geometry that would
appear in the exported 3MF), displayed opaque with no "outside" ghost. The
source model mesh remains visible underneath for context. The face highlight,
the gizmo axes and the transform handles are hidden via `viewport.setFace(null)`.

## Performance

No geometry is recomputed on a view-mode switch. `enterResultView()` uploads
the already-computed body meshes to the GPU once (same path as a placement
preview update) and replaces the previous shapes; `exitResultView()` calls
`queuePreview()` which re-uploads the placement shapes. Both are O(geometry
size) GPU uploads, not O(clip complexity).

Recomputing the full clip/intersection on every edit is not done: the user
trades off editing feedback (placement view) against result inspection (result
view) using the toggle. The toggle is cheap enough to press freely.

## Interaction with undo / multi-face editing

- **Undo / redo** both call `restore()` → `showActiveFace()` → `exitResultView()`
  before rebuilding, so the user is never left in result mode showing stale bodies
  that no longer match the authoring state.
- **Multi-face:** result mode shows bodies from every face simultaneously (the
  whole `result.bodies` array), which the placement preview never does. This is
  the first time the maker sees the full assembled artwork on the model.
- **Face switch:** returns to placement and invalidates Export, including when
  switching to a face already in the list.
- **Stale check:** `invalidate()` increments `editSerial` and calls
  `exitResultView()`, so an in-flight generate that completes after an edit finds
  `serial !== editSerial` and discards its result, keeping result mode off.

## Acceptance criteria

- **AC1** — After a successful Generate (≥ 1 body), `window.inlayr.viewMode()`
  returns `'result'` and `previewBounds()` has at least one entry matching the
  generated body count.
- **AC2** — The canvas button appears only for a fresh result and works in both
  directions with click, Enter and Space. Inspection alone keeps Export enabled.
- **AC3** — Depth, nudge, scale, drag, regroup, face changes and undo/redo leave
  placement active, hide the button, disable Export and retain the stale notice.
- **AC4** — In result mode `window.inlayr.handles()` returns null (no transform
  handles drawn).
- **AC5** — Clicking a face on the model while in result mode exits result mode
  and activates that face (not duplicated as a new face entry).
- **AC6** — A generate that produces no bodies (all zero-depth) leaves
  `viewMode()` as `'placement'` and hides the view button.
- **AC7** — All existing generate and depth e2e specs pass unchanged.
- **AC8** — The first edit after a Generate redraws the artwork where it now
  belongs, for every group it changes, with Draft preview on or off. This covers X, Y,
  Rotation, Scale X, Scale Y, Width, Height, depth and **Reset placement** (#196).

## Non-goals

- Live result preview on every drag (too expensive; the placement preview is for
  that).
- A side-by-side split view.
- Persisting which mode was active across a project save/open.
- Animating the transition between modes.

## Seams touched

`src/app/main.ts` (new `viewMode` variable, `enterResultView`, `exitResultView`,
`syncViewModeButton`, wiring into `invalidate`, generate handler, `showActiveFace`,
`window.inlayr` test hook), `src/app/style.css` (view-result button styles),
`test/e2e/generate.test.ts` (AC1–AC6 test cases).
