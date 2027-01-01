/**
 * Round walls as the app uses them (spec 0047): measured once per picked
 * triangle, with artwork moved from the flat face it is placed on to the wall.
 *
 * The app measures in a worker (`wall-worker.ts`), so nothing here may load the
 * boolean kernel.
 */

import type { Vec2 } from 'manifold-3d';
import { pickWall, stopsShort } from './cylinder-pick';
import { unrollCylinder } from './cylinder-wall';
import type { CylinderWall } from './cylinder-wall';
import type { Artwork, Frame, Vec3 } from './geometry';
import type { MeshData } from './mesh';

/** The triangle a face was picked by, which decides whether it is on a round wall. */
export interface WallPick {
  triangle: number;
  /** `WALL_PICKER` the wall is found with. */
  picker: number;
}

export interface MeasuredWall {
  wall: CylinderWall;
  /** Every triangle of the wall. */
  triangles: Uint32Array;
  /** Around the wall and along it, in millimetres. */
  width: number;
  height: number;
  /** The surface carries on past the wall with no edge, as on a slight cone. */
  stopsShort: boolean;
}

/** Null where a triangle is not on a round wall: nothing wraps there. */
const measured = new WeakMap<MeshData, Map<number, MeasuredWall | null>>();

/** The wall of a triangle measured before; undefined when it has to be measured. */
export function knownWall(mesh: MeshData, triangle: number): MeasuredWall | null | undefined {
  return measured.get(mesh)?.get(triangle);
}

/** Keeps a wall that was measured elsewhere, so that `measureWall` does not repeat it. */
export function rememberWall(mesh: MeshData, triangle: number, wall: MeasuredWall | null): void {
  const known = measured.get(mesh);
  if (known) known.set(triangle, wall); else measured.set(mesh, new Map([[triangle, wall]]));
}

/** The round wall a triangle is on, or null. Seconds on a wall of a million triangles. */
export function measureWall(mesh: MeshData, triangle: number): MeasuredWall | null {
  const known = knownWall(mesh, triangle);
  if (known !== undefined) return known;
  const found = findRoundWall(mesh, triangle);
  rememberWall(mesh, triangle, found);
  return found;
}

function findRoundWall(mesh: MeshData, triangle: number): MeasuredWall | null {
  const answer = pickWall(mesh, triangle);
  if (answer.kind !== 'round') return null;
  let wall: CylinderWall;
  // A wall that does not lay out is refused like any other: its face stays flat.
  try { wall = unrollCylinder(mesh, answer, triangle); } catch { return null; }
  let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
  for (const ring of wall.region) for (const [x, y] of ring) {
    left = Math.min(left, x); right = Math.max(right, x);
    low = Math.min(low, y); high = Math.max(high, y);
  }
  return {
    wall, triangles: Uint32Array.from(answer.triangles),
    width: Math.min(right - left, wall.period), height: high - low, stopsShort: stopsShort(mesh, answer),
  };
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const along = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

/** The point and the outward direction at a place on the drawing. */
export function onSurface({ folds, period, up }: CylinderWall, [x, y]: Vec2): { at: Vec3; out: Vec3; across: Vec3 } {
  const within = x - Math.floor((x - folds[0].x) / period) * period;
  let k = 0;
  while (k + 2 < folds.length && folds[k + 1].x <= within) k++;
  const a = folds[k], b = folds[k + 1], side = sub(b.base, a.base), part = (within - a.x) / (b.x - a.x);
  return { at: along(along(a.base, side, part), up, y), out: unit(along(a.lift, sub(b.lift, a.lift), part)), across: unit(side) };
}

/**
 * Artwork on a flat face, as the drawing `wrapInlay` takes: what is at the picked
 * facet stays where it is, the right way up, and the rest goes around from there.
 */
export function onWall<T extends Artwork>(art: T, frame: Frame, wall: CylinderWall): T {
  const { at, across } = onSurface(wall, [0, 0]), from = sub(frame.origin, at);
  const place = ([x, y]: Vec2): Vec2 => {
    const p = along(along(from, frame.u, x), frame.v, y);
    return [dot(p, across), dot(p, wall.up)];
  };
  const moved = (rings: Vec2[][]): Vec2[][] => rings.map((ring) => ring.map(place));
  return {
    ...art, contours: moved(art.contours),
    ...(art.regions && { regions: art.regions.map(moved) }), ...(art.prepared && { prepared: moved(art.prepared) }),
  };
}
