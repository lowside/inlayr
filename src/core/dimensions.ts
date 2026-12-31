/**
 * Physical placement dimensions, fit-with-margin and centering (spec 0036).
 *
 * "Local (pre-rotation) dimensions" are the artwork bounding-box extents in
 * the placement's own axis-aligned frame, before rotation:
 *
 *   localWidth  = |scaleX| × (artworkBounds.max.x − artworkBounds.min.x)
 *   localHeight = |scaleY| × (artworkBounds.max.y − artworkBounds.min.y)
 *
 * Rotation does not appear: the placed footprint's rotated AABB is wider, but
 * the artwork's own width is not. Mirrors (negative scale) always give positive
 * dimensions. The caller supplies the placement and objects appropriate for the
 * active scope (all groups → shared + `groupsBox`; active group → effective
 * placement + group objects).
 *
 * No DOM, no preferences, no manifold. Pure functions.
 */

import { artworkBounds, fitScaleInBox, placedBounds } from './groups.js';
import type { Group, Placement } from './groups.js';
import type { Artwork } from './svg-artwork.js';

/** Face-plane millimetres, pre-rotation, always non-negative. */
export interface ArtworkDimensions {
  /** |scaleX| × svgBoundsWidth. Zero when objects is empty or bounds are degenerate. */
  width: number;
  /** |scaleY| × svgBoundsHeight. Zero when objects is empty or bounds are degenerate. */
  height: number;
}

/**
 * Pre-rotation local dimensions of the placed artwork, in face-plane millimetres.
 *
 * Pass the placement that owns the scale factors to read (shared for all-groups
 * scope, effective placement for active-group scope) and the matching objects.
 */
export function artworkDimensions(placement: Placement, objects: Pick<Artwork, 'bounds'>[]): ArtworkDimensions {
  if (!objects.length) return { width: 0, height: 0 };
  const { min, max } = artworkBounds(objects);
  if (!Number.isFinite(min[0])) return { width: 0, height: 0 };
  const svgW = max[0] - min[0];
  const svgH = max[1] - min[1];
  return {
    width: Math.abs(placement.scaleX) * (svgW > 0 ? svgW : 0),
    height: Math.abs(placement.scaleY) * (svgH > 0 ? svgH : 0),
  };
}

/**
 * Returns new scale factors to achieve the target face-plane width, preserving
 * the existing mirrors (sign of scaleX / scaleY).
 *
 * Returns `null` when:
 * - `width` is not a finite positive number, or
 * - the objects' SVG bounding-box width is zero (degenerate or empty).
 *
 * When `locked` is true, scaleY is adjusted proportionally so the ratio
 * |scaleY / scaleX| is unchanged. If currentScaleX is zero, scaleY is left as-is.
 */
export function widthToScale(
  objects: Pick<Artwork, 'bounds'>[],
  width: number,
  currentScaleX: number,
  currentScaleY: number,
  locked: boolean,
): { scaleX: number; scaleY: number } | null {
  if (!Number.isFinite(width) || width <= 0) return null;
  const { min, max } = artworkBounds(objects);
  const svgW = Number.isFinite(min[0]) ? max[0] - min[0] : 0;
  if (!(svgW > 0)) return null;

  const signX = currentScaleX < 0 ? -1 : 1;
  const newScaleX = signX * (width / svgW);

  if (!locked) return { scaleX: newScaleX, scaleY: currentScaleY };

  const absX = Math.abs(currentScaleX);
  if (!(absX > 0)) return { scaleX: newScaleX, scaleY: currentScaleY };
  const signY = currentScaleY < 0 ? -1 : 1;
  const newScaleY = signY * Math.abs(newScaleX) * (Math.abs(currentScaleY) / absX);
  return { scaleX: newScaleX, scaleY: newScaleY };
}

/**
 * Returns new scale factors to achieve the target face-plane height, preserving
 * mirrors. Null when height is invalid or the objects have zero SVG height span.
 *
 * When `locked`, scaleX is adjusted proportionally; if currentScaleY is zero,
 * scaleX is left as-is.
 */
export function heightToScale(
  objects: Pick<Artwork, 'bounds'>[],
  height: number,
  currentScaleX: number,
  currentScaleY: number,
  locked: boolean,
): { scaleX: number; scaleY: number } | null {
  if (!Number.isFinite(height) || height <= 0) return null;
  const { min, max } = artworkBounds(objects);
  const svgH = Number.isFinite(min[0]) ? max[1] - min[1] : 0;
  if (!(svgH > 0)) return null;

  const signY = currentScaleY < 0 ? -1 : 1;
  const newScaleY = signY * (height / svgH);

  if (!locked) return { scaleX: currentScaleX, scaleY: newScaleY };

  const absY = Math.abs(currentScaleY);
  if (!(absY > 0)) return { scaleX: currentScaleX, scaleY: newScaleY };
  const signX = currentScaleX < 0 ? -1 : 1;
  const newScaleX = signX * Math.abs(newScaleY) * (Math.abs(currentScaleX) / absY);
  return { scaleX: newScaleX, scaleY: newScaleY };
}

/**
 * Returns a new placement that fits objects inside `faceBox` with `margin`
 * and centres the artwork at the face plane origin (x=0, y=0).
 *
 * Uses the same `fitScaleInBox` logic as the demo loader (`fitExampleToFace`),
 * which limits each axis independently against the face rectangle. This gives
 * significantly more coverage than the importer's radius-based `fitScale` for
 * aspect-mismatched artwork (e.g. 54 mm vs 27 mm for a 2.9:1 logo on 60×25 mm).
 *
 * Mirrors (negative signs on scaleX/scaleY) are preserved. Rotation is unchanged.
 * Returns the placement unchanged when objects is empty or fully degenerate.
 */
export function fitAndCenter(
  placement: Placement,
  objects: Pick<Artwork, 'bounds'>[],
  faceBox: { width: number; height: number },
  margin = 0.9,
): Placement {
  if (!objects.length) return placement;
  const { min } = artworkBounds(objects);
  if (!Number.isFinite(min[0])) return placement;
  const scale = fitScaleInBox(objects, faceBox, margin);
  if (!(scale > 0)) return placement;
  const signX = placement.scaleX < 0 ? -1 : 1;
  const signY = placement.scaleY < 0 ? -1 : 1;
  return { ...placement, x: 0, y: 0, scaleX: signX * scale, scaleY: signY * scale };
}

/**
 * What All groups outlines, as one box for the functions above: the placed groups
 * before the shared translation and rotation, divided by the shared scale. The
 * raw artwork would ignore each group's own scale and offset (spec 0034).
 */
export function groupsBox(groups: Group[], shared: Placement): Pick<Artwork, 'bounds'>[] {
  if (!groups.length) return [];
  const { min, max } = placedBounds(groups, { ...shared, x: 0, y: 0, rotation: 0 });
  const x = Math.abs(shared.scaleX), y = Math.abs(shared.scaleY);
  return [{ bounds: { min: [min[0] / x, min[1] / y], max: [max[0] / x, max[1] / y] } }];
}

/**
 * Fit to face for All groups: only the shared placement changes, so the groups
 * keep their relative sizes and layout, and what they cover ends up centred.
 */
export function fitGroups(
  shared: Placement,
  groups: Group[],
  faceBox: { width: number; height: number },
  margin = 0.9,
): Placement {
  const box = groupsBox(groups, { ...shared, scaleX: shared.scaleX < 0 ? -1 : 1, scaleY: shared.scaleY < 0 ? -1 : 1 });
  const next = fitAndCenter(shared, box, faceBox, margin);
  if (next === shared) return shared;
  const { min, max } = box[0].bounds;
  const u = Math.abs(next.scaleX) * (min[0] + max[0]) / 2;
  const v = Math.abs(next.scaleY) * (min[1] + max[1]) / 2;
  const angle = (shared.rotation * Math.PI) / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return { ...next, x: v * sin - u * cos, y: 0 - (u * sin + v * cos) };
}

/**
 * Returns a new placement with x=0, y=0, centred on the face plane origin.
 * Scale and rotation are unchanged.
 */
export function centerPlacement(placement: Placement): Placement {
  return { ...placement, x: 0, y: 0 };
}
