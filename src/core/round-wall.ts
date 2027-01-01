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
import type { CylinderSurface, CylinderWall } from './cylinder-wall';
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
  surface: CylinderSurface;
  /** Every triangle of the wall, ascending. */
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
    wall, surface: answer.surface, triangles: Uint32Array.from(answer.triangles),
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

/** The place on the drawing of a point on the wall. */
function onDrawing({ folds, up }: CylinderWall, point: Vec3): Vec2 {
  let x = 0, nearest = Infinity;
  for (let k = 0; k + 1 < folds.length; k++) {
    const a = folds[k], side = sub(folds[k + 1].base, a.base), from = sub(point, a.base), flat = along(from, up, -dot(from, up));
    const part = Math.max(0, Math.min(1, dot(flat, side) / dot(side, side))), off = along(flat, side, -part), distance = dot(off, off);
    if (distance < nearest) { nearest = distance; x = a.x + (folds[k + 1].x - a.x) * part; }
  }
  return [x, dot(sub(point, folds[0].base), up)];
}

/** One wall of the part and the picks on it, with the place of each picked facet on its drawing. */
export interface SharedWall {
  wall: CylinderWall;
  picks: { triangle: number; at: Vec2 }[];
}

/** Walls laid out from the picks of several faces, by those picks; null where they do not lay out as one. */
const joined = new WeakMap<MeshData, Map<string, CylinderWall | null>>();

/**
 * Sorts measured picks into the walls they are on. Two are on one wall when their
 * cylinders agree and their surfaces meet: that wall is then laid out once, from
 * the triangles of both, so that everything on it can be cut together.
 */
export function shareWalls(mesh: MeshData, triangles: number[]): SharedWall[] {
  interface Pick { triangle: number; found: MeasuredWall }
  let groups: Pick[][] = [];
  for (const triangle of triangles) {
    const found = knownWall(mesh, triangle);
    if (!found) throw new Error('Measure the wall before its artwork is placed');
    const same = groups.filter((group) => group.some((other) => sameCylinder(found, other.found) && common(found.triangles, other.found.triangles)));
    groups = [...groups.filter((group) => !same.includes(group)), [...same.flat(), { triangle, found }]];
  }
  return groups.flatMap((picks): SharedWall[] => {
    const wall = joinedWall(mesh, picks.map(({ found }) => found), picks.map(({ triangle }) => triangle));
    if (!wall) return picks.map(({ triangle, found }) => ({ wall: found.wall, picks: [{ triangle, at: [0, 0] }] }));
    return [{ wall, picks: picks.map(({ triangle, found }) => ({ triangle, at: found.wall === wall ? [0, 0] : onDrawing(wall, onSurface(found.wall, [0, 0]).at) })) }];
  });
}

function joinedWall(mesh: MeshData, found: MeasuredWall[], picked: number[]): CylinderWall | null {
  const [first, ...rest] = found;
  // Picks on one wall nearly always find the same triangles, and laying out is the slow part.
  if (rest.every(({ triangles }) => triangles.length === first.triangles.length && triangles.every((t, i) => t === first.triangles[i]))) return first.wall;
  const known = joined.get(mesh) ?? new Map<string, CylinderWall | null>(), key = picked.join();
  joined.set(mesh, known);
  let wall = known.get(key);
  if (wall === undefined) {
    const all = new Set<number>();
    for (const { triangles } of found) for (const t of triangles) all.add(t);
    try { wall = unrollCylinder(mesh, { surface: first.surface, triangles: [...all].sort((a, b) => a - b) }, picked[0]); } catch { wall = null; }
    known.set(key, wall);
  }
  return wall;
}

/** True when two fits are one cylinder along the whole of the first wall, within what `unrollCylinder` takes for on it. */
function sameCylinder(a: MeasuredWall, b: MeasuredWall): boolean {
  const { axisPoint, radius } = a.surface, { up, folds } = a.wall, near = Math.max(3e-3, radius * 1e-4);
  const middle = dot(sub(folds[0].base, axisPoint), up);
  return Math.abs(radius - b.surface.radius) <= near && dot(up, b.wall.up) > 0 && [-0.5, 0.5].every((end) => {
    const off = sub(along(axisPoint, up, middle + end * a.height), b.surface.axisPoint);
    return Math.hypot(...along(off, b.wall.up, -dot(off, b.wall.up))) <= near;
  });
}

/** True when two ascending lists share a number. */
function common(a: Uint32Array, b: Uint32Array): boolean {
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) return true;
    if (a[i] < b[j]) i++; else j++;
  }
  return false;
}

/**
 * Artwork on a flat face, as the drawing `wrapInlay` takes: what is at the picked
 * facet stays where it is, the right way up, and the rest goes around from there.
 * `wall` is the one measured from that facet. On a wall it shares, the facet is
 * `shift` from the middle of the drawing.
 */
export function onWall<T extends Artwork>(art: T, frame: Frame, wall: CylinderWall, shift: Vec2 = [0, 0]): T {
  const { at, across } = onSurface(wall, [0, 0]), from = sub(frame.origin, at);
  const place = ([x, y]: Vec2): Vec2 => {
    const p = along(along(from, frame.u, x), frame.v, y);
    return [dot(p, across) + shift[0], dot(p, wall.up) + shift[1]];
  };
  const moved = (rings: Vec2[][]): Vec2[][] => rings.map((ring) => ring.map(place));
  return {
    ...art, contours: moved(art.contours),
    ...(art.regions && { regions: art.regions.map(moved) }), ...(art.prepared && { prepared: moved(art.prepared) }),
  };
}
