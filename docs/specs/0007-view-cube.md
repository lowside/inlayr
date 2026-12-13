# 0007 — View cube

**Status:** implemented (`src/app/view-cube.ts`, ADR-0021) · **Horizon:** P1.5 · **Owner request:** "View Cube needs a
proper UI … FAR more intuitive to use" (with a Fusion screenshot as reference).

## Current state

`#nav` in `src/app/main.ts` is seven text buttons — `ISO T B F BK L R` — wired to
`Viewport.setView(direction)`. It sits top-right, over the canvas. It works, but it
answers only "jump to an axis"; it never shows *where the camera currently is*, so
the user has to read the model to know which face they are looking at.

## Story

As the maker, I want a cube that shows me which way I am facing and lets me click a
face to turn to it, so orienting to the face I want to inlay takes one glance and
one click.

## Design

A small 3D cube rendered in the top-right corner, drawn from the model's current
camera orientation.

- Faces labelled **FRONT / BACK / LEFT / RIGHT / TOP / BOTTOM**, readable when the
  face turns toward the viewer. Labels must be legible at ~120 px total width.
- The corner the camera is nearest stays toward the viewer; orbiting the model
  rotates the cube in step (same quaternion, opposite sense).
- Clicking a face animates the camera to look at that face, keeping the model
  framed (reuse `setView`).
- Corner and edge zones: clicking a **corner** goes to the isometric view nearest
  that corner; clicking an **edge** goes to a 45° view between the two adjacent
  faces. These are what make the widget faster than a menu.
- A **home** control (house icon, top-left of the cube, as Fusion does) re-frames
  the whole model (`frameModel`).
- An **orbit ring** around the cube, or arrow buttons on its edges, for 90° turns
  about the screen axes — so a user who does not know the drag gesture can still
  rotate.
- Hidden or dimmed when no model is loaded.

## Implementation notes

Render into a second small canvas or an `OrthographicCamera` viewport inset in the
main canvas; do **not** overlay DOM buttons, because the faces must rotate with the
camera. Three.js can render the same scene twice with `renderer.setViewport`. A
separate 40-triangle cube geometry with one canvas texture per face (or six small
materials with text sprites) avoids depending on font rendering in WebGL.

Hit-testing is a raycast into that inset viewport, mapping the hit face to a
camera direction. Keep `setView` as the single entry point so tests and the cube
agree.

## Acceptance criteria

- **AC1** — With a model loaded, the cube is visible top-right and its orientation
  matches the camera: after orbiting 90° about Z, the cube shows the same face
  toward the viewer.
- **AC2** — Clicking the FRONT face puts the camera on the model's −Y axis looking
  +Y, and the same for each of the six faces (assert via camera position sign).
- **AC3** — Clicking a corner gives an isometric view; clicking an edge gives the
  45° view between its two faces.
- **AC4** — The home control frames the whole model (all bounds inside the
  frustum).
- **AC5** — Labels are readable: each face's text is at least 10 px tall at the
  default cube size, verified in a screenshot rather than asserted in code.
- **AC6** — The old text buttons are gone; no keyboard shortcut regresses (`0`–`9`,
  arrows and `R` still work).
- **AC7** — Dragging the cube's orbit ring turns the camera by the expected amount
  and does not select a face.

## Tests

E2E: assert camera direction after clicking each face and each corner/edge zone,
using a hook that reports the camera's normalised direction (extend `window.inlayr`).
The cube's own hit-testing is worth a unit test if it is factored out of the
renderer.

## Non-goals

Named views the user saves; a full navigation gizmo with translate handles; per-face
"look at this face" from the faces list (that already exists via the row's Edit
button).

## Risks

Text in WebGL (labels) is fiddly; a canvas-texture per face is the boring option.
Keep the cube's camera independent of the main camera's up-vector logic, which
currently changes on `frameFace`.
