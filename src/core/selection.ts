/**
 * Several selected groups placed as one piece (spec 0051): the box round them, and
 * the one function that moves, turns and resizes them.
 *
 * Everything is worked out in face millimetres, one group at a time. A group on the
 * face is always a turn and two scales, never a slant, so storing the result back
 * under any shared layer loses nothing.
 *
 * No DOM, no manifold. Pure functions.
 */

import type { Vec2 } from 'manifold-3d';
import { effectivePlacement, exportsGroup, toLayerUnits } from './groups.js';
import type { Group, Placement } from './groups.js';

/** The smallest stored scale of a group, 0.1%. */
export const MIN_SCALE = 0.001;

/** A box on the face, turned by `angle` degrees about its centre, in millimetres. */
export interface SelectionBox {
  center: Vec2;
  width: number;
  height: number;
  angle: number;
}

/** One step about a fixed point. Positive turns are counter-clockwise, in degrees. */
export interface SelectionChange {
  about: Vec2;
  move?: Vec2;
  turn?: number;
  resize?: number;
}

/**
 * The box round the exported groups, or round all of them when none is exported.
 *
 * It lies along the active group's own axes, so it turns with the artwork and its
 * size and centre stay fixed meanwhile. An upright box would change as it turns,
 * and turning there and back would not return to the same place.
 */
export function selectionBox(groups: Group[], active: Group, shared: Placement): SelectionBox | null {
  const angle = effectivePlacement(active.placement, shared).rotation;
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const exported = groups.filter(exportsGroup);
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (const group of exported.length ? exported : groups) {
    const at = effectivePlacement(group.placement, shared);
    const turn = ((at.rotation - angle) * Math.PI) / 180;
    const c = Math.cos(turn), s = Math.sin(turn);
    const x = at.x * cos + at.y * sin, y = at.y * cos - at.x * sin;
    // Along the box's axes two opposite corners of an object's bounds are enough.
    const square = Math.abs(c * s) < 1e-12;
    for (const object of group.objects) {
      for (const contour of square ? [[object.bounds.min, object.bounds.max]] : object.contours) {
        for (const [px, py] of contour) {
          const u = x + at.scaleX * px * c - at.scaleY * py * s;
          const v = y + at.scaleX * px * s + at.scaleY * py * c;
          if (u < left) left = u;
          if (u > right) right = u;
          if (v < bottom) bottom = v;
          if (v > top) top = v;
        }
      }
    }
  }
  if (!Number.isFinite(left)) return null;
  const u = (left + right) / 2, v = (bottom + top) / 2;
  return { center: [u * cos - v * sin, u * sin + v * cos], width: right - left, height: top - bottom, angle };
}

/** The corners of a box, counter-clockwise from its own (min, min) corner. */
export function boxCorners({ center: [u, v], width, height, angle }: SelectionBox): Vec2[] {
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const corner = (x: number, y: number): Vec2 => [u + x * cos - y * sin, v + x * sin + y * cos];
  const w = width / 2, h = height / 2;
  return [corner(-w, -h), corner(w, -h), corner(w, h), corner(-w, h)];
}

/**
 * `factor`, held back so no group shrinks below `MIN_SCALE`. Limiting one group
 * alone would change the proportions, so the limit is the same for all. A group
 * already below it blocks shrinking and is not enlarged.
 */
export function limitResize(groups: Group[], factor: number): number {
  if (factor >= 1) return factor;
  let limit = factor;
  for (const { placement: { scaleX, scaleY } } of groups) {
    limit = Math.max(limit, MIN_SCALE / Math.min(Math.abs(scaleX), Math.abs(scaleY)));
  }
  return Math.min(limit, 1);
}

/**
 * Each group's own placement after the step, in the order given. Groups that share
 * a placement still share it afterwards, so a later stretch of the whole layer
 * cannot pull the colours of one drawing apart.
 */
export function changeSelection(
  groups: Group[],
  shared: Placement,
  { about, move = [0, 0], turn = 0, resize = 1 }: SelectionChange,
): Placement[] {
  const radians = (turn * Math.PI) / 180;
  const cos = Math.cos(radians) * resize, sin = Math.sin(radians) * resize;
  return groups.map(({ placement }) => {
    const at = effectivePlacement(placement, shared);
    const du = at.x - about[0], dv = at.y - about[1];
    const [x, y] = toLayerUnits(
      shared, 'group',
      about[0] + du * cos - dv * sin + move[0] - shared.x,
      about[1] + du * sin + dv * cos + move[1] - shared.y,
    );
    return {
      x,
      y,
      // The shared turn is added and the shared scales multiplied on top of these,
      // so the step applies to the stored values as it is.
      rotation: placement.rotation + turn,
      scaleX: placement.scaleX * resize,
      scaleY: placement.scaleY * resize,
    };
  });
}
