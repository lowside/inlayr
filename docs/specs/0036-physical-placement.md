# 0036 — Physical placement dimensions, fit-with-margin, and centering

**Status:** implemented (D1: core logic + control module; D2: main.ts wiring, e2e tests) · **Horizon:** P1.7 ·
**Decision:** this spec; no ADR is recorded ·
**Owner need:** "Scale 250 %" is opaque on a physical part; a maker with calipers
wants "25 mm wide" and a one-click fit that fills the face.

## Story

As the maker, I want to read and type the artwork's physical width and height in
millimetres (or inches), and fit it to the face with a margin in one click, so I
can position artwork without converting percentages.

## Background: why demo fills >80 % but ordinary import leaves ~45 %

The importer uses `fitScale(objects, faceExtent)`:

- `faceExtent` is the face's largest coordinate — for a 60 × 25 mm slab, this is
  **30 mm** (the half-width, since `selectFace` puts the origin at the middle of
  the face's width and height; spec [0053](0053-measure-from.md)).
- `fitScale` fits the artwork's widest dimension (`max(svgWidth, svgHeight)`) to
  `faceExtent × 0.9`.
- For the logo lockup (aspect ≈ 2.9 : 1), `svgWidth > svgHeight`, so
  `scale = 27 / svgWidth` and the placed width is **27 mm** on a 60 mm face
  (45 % coverage, confirmed by `test/example-asset.test.ts`).

The demo loader calls `fitExampleToFace`, which uses
`fitScaleInBox(objects, {width: 60, height: 25})`:

- It limits each axis independently: width to 60 × 0.9 = 54 mm, height to
  25 × 0.9 = 22.5 mm.
- For a 2.9 : 1 logo on a 60 × 25 face the width bound is tighter:
  `scale = 54 / svgWidth`, placed width = **54 mm** (90 % coverage).

Both are correct fits for different goals:

| Fit | Limits | 2.9:1 on 60×25 placed width | Good for |
|---|---|---|---|
| `fitScale` (import default) | Face radius (30 mm) | 27 mm | Roughly square artwork on roughly square faces |
| `fitScaleInBox` (demo) | Face rectangle (60×25 mm) | 54 mm | Wide artwork on wide faces |

The new fit-with-margin action uses `fitScaleInBox`, matching the demo path.
**The importer default is not changed**: no silent refit on import, no change to
old project placements. The difference is a user-triggered one-click action.

## Model

### Local (pre-rotation) dimensions

The placement transform maps SVG point `(px, py)` to face-plane `(u, v)`:

```
u = x + scaleX·px·cos(r) − scaleY·py·sin(r)
v = y + scaleX·px·sin(r) + scaleY·py·cos(r)
```

The **local (pre-rotation) dimensions** are the artwork's bounding-box extents
in the placement's own axis-aligned frame, before rotation:

```
localWidth  = |scaleX| × (artworkBounds.max.x − artworkBounds.min.x)
localHeight = |scaleY| × (artworkBounds.max.y − artworkBounds.min.y)
```

Rotation does not change them: a 25 mm-wide artwork stays 25 mm wide whether
rotated 0 ° or 45 ° (its rotated footprint is wider; its local width is not).
Mirrored placements (`scaleX < 0`) show positive dimensions.

### Scope

Follows the scope radio (All groups / Selected groups, named "Active group" before
spec [0051](0051-selected-groups.md)):

- **All groups** (`scope === 'all'`): pass `face.shared` as the placement and
  `groupsBox(exported, face.shared)` as the object array: the box of the
  **exported groups only** (`exportsGroup(g)` — visible and non-zero depth), each
  under its own group placement (spec 0034). This matches the canvas frame, which
  also surrounds only exported groups (finding 7 owner decision; amended
  2026-12-25). Editing changes `face.shared.scaleX`/`scaleY`. Fit uses
  `fitGroups`, which applies the rule below to that box and then moves the shared
  placement so the box, not its origin, is centred.
- **Selected groups, one selected** (`scope === 'group'`): pass
  `effectivePlacement(group.placement, shared)` as the placement and `group.objects`
  as the array for display. For
  editing, the UI converts the target effective scale back to `group.placement`
  via `relativePlacement` after computing the new `scaleX`/`scaleY` from
  `widthToScale`/`heightToScale`.
- **Selected groups, two or more selected**: Width and Height are those of one box
  round the exported groups of the selection, along the active group's own axes
  (`selectionBox` in `src/core/selection.ts`). A typed size resizes every selected
  group, hidden ones too, about the centre of that box. X, Y and Rotation stay those
  of the active group, and a typed value moves or turns the others by the same amount.
  The fields cannot set Scale X and Y.

The **X** and **Y** fields beside these read and take face millimetres from the
middle of the face's width and height in both scopes, the same numbers the group
card shows (spec [0053](0053-measure-from.md)). For **Selected
groups** they are the effective position; a typed value is converted back with
`relativePlacement`, since the stored group offset is scaled, turned and
mirrored by the shared placement. Rotation and Scale % stay the group's own.

### Aspect lock (default on)

When locked, changing width adjusts height proportionally, preserving
`|scaleY / scaleX|`. When unlocked, each axis is independent. The control starts
locked. Locking after a stretch does not snap; it only governs the next typed
value. Zero scaleX leaves scaleY unchanged on a width change.

With several groups selected the lock is on and cannot be changed: each group has its
own angle, so stretching them one way would distort them differently. The choice made
for one group comes back when one is selected again.

On **All groups**, a rotated group ties the placed width to both scales, so an
unlocked edit uses `sizeGroups`, which finds the one scale that gives the typed
size. The other scale stays, so the other dimension can still change. A size
smaller than what the other scale alone spans cannot be reached and is refused,
like an invalid entry.

### Fit with margin

`fitAndCenter(placement, objects, faceBox, margin = 0.9)` returns a new placement
with:

- `scaleX = scaleY = signX × scale` and `signY × scale` respectively, where
  `scale = fitScaleInBox(objects, faceBox, margin)` and `signX`, `signY` preserve
  the mirrors of the input placement.
- `x = 0`, `y = 0` (centred on the middle of the face, so unturned artwork stays
  inside the face's box).
- `rotation` unchanged.

An empty or fully degenerate object list returns the placement unchanged.

With several groups selected, Fit resizes the selection so its box fills 90 % of the
face and puts the centre of the box at 0, 0.

### Centre

`centerPlacement(placement)` returns `{...placement, x: 0, y: 0}`. One selected group
uses it. **All groups** uses `centerGroups(shared, exported)`, which centres what
the exported groups cover. Several selected groups move so the centre of their box is
at 0, 0. Both are the place **Fit to face** puts them: after Fit, Centre changes
nothing and adds no undo step.

## `src/core/dimensions.ts` exports

```ts
export interface ArtworkDimensions { width: number; height: number }

/** All groups: the placed groups as one box, and the fit that centres it. */
export function groupsBox(groups: Group[], shared: Placement): Pick<Artwork, 'bounds'>[]
export function fitGroups(shared: Placement, groups: Group[], faceBox: { width: number; height: number }, margin?: number): Placement

/** All groups: the shared x/y that centre the placed groups, scale and rotation unchanged. */
export function centerGroups(shared: Placement, groups: Group[]): Placement

/** All groups: shared scale factors for a typed width (axis 0) or height (axis 1). Null when it cannot be reached. */
export function sizeGroups(shared: Placement, groups: Group[], axis: 0 | 1, size: number, locked: boolean): Scale | null

/** Pre-rotation local dimensions: |scaleX|×svgWidth, |scaleY|×svgHeight. */
export function artworkDimensions(placement: Placement, objects: Pick<Artwork, 'bounds'>[]): ArtworkDimensions

/**
 * Returns new scale factors to achieve a target face-plane width, preserving
 * mirrors. Null when the input width is invalid or the objects have zero span.
 */
export function widthToScale(
  objects: Pick<Artwork, 'bounds'>[],
  width: number,
  currentScaleX: number,
  currentScaleY: number,
  locked: boolean,
): { scaleX: number; scaleY: number } | null

/** Same as widthToScale but targets a face-plane height. */
export function heightToScale(
  objects: Pick<Artwork, 'bounds'>[],
  height: number,
  currentScaleX: number,
  currentScaleY: number,
  locked: boolean,
): { scaleX: number; scaleY: number } | null

/** Fit-and-centre: uniform scale fitting objects in faceBox, x=0 y=0. */
export function fitAndCenter(
  placement: Placement,
  objects: Pick<Artwork, 'bounds'>[],
  faceBox: { width: number; height: number },
  margin?: number,
): Placement

/** Centre only: x=0, y=0, everything else unchanged. */
export function centerPlacement(placement: Placement): Placement
```

## `src/app/placement-size.ts` exports

A mountable DOM control with no main.ts wiring in D1.

```ts
export interface PlacementSizeHandlers {
  onWidth(mm: number): void;
  onHeight(mm: number): void;
  onLockChange(locked: boolean): void;
  onFit(): void;
  onCenter(): void;
}

export interface PlacementSizeState {
  dimensions: ArtworkDimensions;
  locked: boolean;
}

export interface PlacementSizeControl {
  element: HTMLElement;
  sync(state: PlacementSizeState): void;
}

export function createPlacementSizeControl(
  read: () => PlacementSizeState,
  handlers: PlacementSizeHandlers,
): PlacementSizeControl
```

### Minimal main.ts wiring for D2 / U integration

| Step | Location | Action |
|---|---|---|
| Create once | Beside `placementDepthEntry` | `const sizeControl = createPlacementSizeControl(readSizeState, handlers)` |
| Mount | Inside `#transform` DOM build | `get('transform').append(sizeControl.element)` |
| Sync after edits | End of `syncTransformInputs()` | `sizeControl.sync(readSizeState())` |
| Sync on preferences | Inside `onPreferencesChange` | `sizeControl.sync(readSizeState())` |
| Sync on restore | End of `restore()` | `sizeControl.sync(readSizeState())` |
| Width handler | `handlers.onWidth` | `checkpoint('field:width'); const r = widthToScale(objects, mm, ...); if (r) { placement.scaleX = r.scaleX; placement.scaleY = r.scaleY; } syncTransformInputs(); updateHandleSummary(); renderGroups(); queuePreview();` |
| Fit handler | `handlers.onFit` | `const face = current()!; face.shared = fitAndCenter(face.shared, objects, faceBox); syncTransformInputs(); ...` |
| Center handler | `handlers.onCenter` | `const next = centerGroups(face.shared, exported)` or `centerPlacement(effective)`; `checkpoint('centre'); placement.x = next.x; placement.y = next.y; syncTransformInputs(); ...` |

Where `readSizeState()` computes `artworkDimensions(activePlacement() ?? defaultPlacement(), scopeObjects())`.

## Acceptance criteria

- **AC1** — `artworkDimensions({scaleX: 2.5, scaleY: 1, rotation: 45, x: 0, y: 0}, [10×10 SVG-unit object])` returns `{width: 25, height: 10}`. Rotation does not appear in the result.
- **AC2** — `artworkDimensions({scaleX: -2.5, ...}, ...)` returns `{width: 25, ...}` (mirror gives positive width).
- **AC3** — Zero objects or single-point bounds: `artworkDimensions` returns `{width: 0, height: 0}`.
- **AC4** — `widthToScale([10×10 object], 25, 1, 1, false)` returns `{scaleX: 2.5, scaleY: 1}`.
- **AC5** — `widthToScale([10×10 object], 25, 1, 1, true)` locks aspect: `{scaleX: 2.5, scaleY: 2.5}`.
- **AC6** — Inches: `widthToScale(objects, toMillimetres(1, 'imperial'), 1, 1, false)` → `scaleX = 25.4 / 10 = 2.54`.
- **AC7** — Mirror preserved: `widthToScale(objects, 25, -1, 1, false)` → `scaleX = -2.5`.
- **AC8** — `widthToScale` returns `null` for non-finite, zero or negative width, or zero svgWidth.
- **AC9** — `fitAndCenter` on a 29×10 SVG-unit object on a 60×25 mm face gives placed width ≈ 54 mm; `fitScale(same, 30) × svgWidth ≈ 27 mm`. The difference is documented and asserted.
- **AC10** — `fitAndCenter` returns `x = 0, y = 0` with rotation preserved.
- **AC11** — `centerPlacement` returns `x = 0, y = 0` with scaleX, scaleY, rotation unchanged. `centerGroups` returns the x/y that `fitGroups` leaves, scale and rotation unchanged.
- **AC12** — Pure functions: `widthToScale`, `heightToScale`, `fitAndCenter`, `centerPlacement` do not mutate their arguments.
- **AC13** — The control element contains labelled width, height, aspect-lock, fit and centre controls; all numeric fields are `type="number"`; all have accessible `<label>` wiring or `aria-label`.
- **AC14** — `control.sync()` does not overwrite a field the user is currently typing into.
- **AC15** — Project round-trip: `scaleX`/`scaleY` values produced by `widthToScale` serialize and parse identically to those set directly (no new project fields; existing `roundPlacement` covers them).

## Non-goals

- Auto-fit on import (import default unchanged; no silent refit on open).
- Fit to a user-picked rectangle or shape other than the face bounding box.
- Aspect-ratio lock with memory across a manual unlock/relock.
- CSS in this first pass (D1); styling is deferred to U integration.
- Locking down an individual group's dimension relative to another group.

## Test mapping

AC1–AC3 → `test/dimensions.test.ts` `artworkDimensions` describe.
AC4–AC8 → `test/dimensions.test.ts` `widthToScale` / `heightToScale` describe.
AC9–AC11 → `test/dimensions.test.ts` `fitAndCenter` / `centerPlacement` describe; `centerGroups` → `test/workspace.test.ts`.
AC12 → `test/dimensions.test.ts` immutability cases.
AC13–AC14 → `test/dimensions.test.ts` control-element structure assertions (no browser required; elements are created with `jsdom`).
AC15 → `test/dimensions.test.ts` project round-trip case.

## Seams touched (D1 + D2)

`src/core/dimensions.ts` (new), `src/app/placement-size.ts` (new),
`test/dimensions.test.ts` (new), `docs/specs/0036-physical-placement.md` (this file).

**D2 (wiring):** `src/app/main.ts` (sizeControl creation + mount + handler wiring,
`readSizeState`, `scopeObjects`, compact footer nav, `window.inlayr.placementSizeState`),
`src/app/style.css` (`.placementSize` layout, `.compact-footer-links` phone rules),
`test/e2e/placement-size.test.ts` (new).
