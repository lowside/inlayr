/**
 * The flat faces the keyboard list offers, and their names (spec 0055).
 *
 * Each entry keeps the triangle its region was grown from, so the tint draws the
 * region and Enter adds exactly it, as a click on that triangle would.
 */

import { faceAxes } from '../core/faces';
import type { Vec3 } from '../core/geometry';
import { flatFace } from '../core/flat-faces';
import { bounds, sourceBodies, triangleNormal } from '../core/mesh';
import type { MeshData } from '../core/mesh';
import { formatSummary, unitSuffix } from '../core/units';
import type { UnitSystem } from '../core/units';

/** The view cube's names, in the order the list files them. */
export const SIDES = ['Top', 'Front', 'Right', 'Back', 'Left', 'Bottom'] as const;
export type Side = typeof SIDES[number];

export const PER_SIDE = 100;

export interface ListedFace {
  triangle: number;
  region: readonly number[];
  side: Side;
  /** From 1, by area within the side. */
  number: number;
  normal: Vec3;
  /** Extent along the face's own X and Y, millimetres. */
  width: number;
  height: number;
  /** Middle of the face from the middle of the model, millimetres. */
  centre: Vec3;
  /** More than 1° off its side. */
  tilted: boolean;
  /** From 1; null when the model has one body. */
  body: number | null;
}

export interface FaceList {
  faces: ListedFace[];
  /** Flat faces on the model, listed or not. */
  total: number;
}

/** The largest part of the normal; a tie goes to the side named first. */
function sideOf([x, y, z]: Vec3): { side: number; part: number } {
  const parts = [z, -y, x, y, -x, -z];
  let side = 0;
  for (let i = 1; i < parts.length; i++) if (parts[i] > parts[side] + 1e-6) side = i;
  return { side, part: parts[side] };
}

const cache = new WeakMap<MeshData, FaceList>();

export function listFaces(mesh: MeshData): FaceList {
  const cached = cache.get(mesh);
  if (cached) return cached;
  const count = mesh.triVerts.length / 3;
  const areas = new Float64Array(count);
  for (let i = 0; i < count; i++) areas[i] = Math.hypot(...triangleNormal(mesh.vertProperties, mesh.triVerts, i));
  const order = Uint32Array.from(areas.keys()).sort((a, b) => areas[b] - areas[a] || a - b);

  // A region depends on the triangle it grows from: start from the largest not yet in one.
  const covered = new Uint8Array(count);
  const sides: { triangle: number; region: readonly number[]; area: number; normal: Vec3 }[][] = SIDES.map(() => []);
  let total = 0;
  for (const triangle of order) {
    if (covered[triangle]) continue;
    const region = flatFace(mesh, triangle);
    if (!region?.length) continue;
    let area = 0;
    for (const i of region) { covered[i] = 1; area += areas[i]; }
    // The region's first triangle gives the face its frame, as in `selectFace`.
    const [x, y, z] = triangleNormal(mesh.vertProperties, mesh.triVerts, region[0]), length = Math.hypot(x, y, z);
    const normal: Vec3 = [x / length, y / length, z / length];
    sides[sideOf(normal).side].push({ triangle, region, area, normal });
    total++;
  }

  const p = mesh.vertProperties;
  /** The face's extent along each axis. */
  const extent = (vertices: readonly number[], axes: readonly Vec3[]) => axes.map(([x, y, z]) => {
    let min = Infinity, max = -Infinity;
    for (const vertex of vertices) {
      const at = p[vertex * 3] * x + p[vertex * 3 + 1] * y + p[vertex * 3 + 2] * z;
      if (at < min) min = at;
      if (at > max) max = at;
    }
    return { size: max - min, middle: (min + max) / 2 };
  });
  const world: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const model = bounds(mesh);
  const bodies = sourceBodies(mesh);

  const faces: ListedFace[] = [];
  sides.forEach((found, side) => {
    found.sort((a, b) => b.area - a.area || a.triangle - b.triangle);
    found.slice(0, PER_SIDE).forEach(({ triangle, region, normal }, index) => {
      const vertices = region.flatMap((i) => [mesh.triVerts[i * 3], mesh.triVerts[i * 3 + 1], mesh.triVerts[i * 3 + 2]]);
      const { u, v } = faceAxes(normal);
      const [width, height] = extent(vertices, [u, v]);
      faces.push({
        triangle, region, normal,
        side: SIDES[side],
        number: index + 1,
        width: width.size,
        height: height.size,
        centre: extent(vertices, world).map(({ middle }, k) => middle - (model.min[k] + model.max[k]) / 2) as Vec3,
        tilted: sideOf(normal).part < Math.cos(Math.PI / 180),
        body: bodies.meshes.length > 1 ? bodies.byTriangle[triangle] + 1 : null,
      });
    });
  });
  const list = { faces, total };
  cache.set(mesh, list);
  return list;
}

/** A length as a name reads it: whole millimetres, no trailing zeros in inches, and a real minus sign. */
function length(valueMm: number, units: UnitSystem): string {
  const value = units === 'metric' ? Math.round(valueMm) : Number(formatSummary(valueMm, units));
  return String(value).replace('-', '−');
}

/** The size of a face or a round wall, as its name gives it. */
export const sizeText = ({ width, height }: { width: number; height: number }, units: UnitSystem): string =>
  `${length(width, units)} × ${length(height, units)} ${unitSuffix(units)}`;

/** The list's name for a round wall, in the form of the flat ones (spec 0047). */
export function wallName(number: number, wall: { width: number; height: number }, body: number | null, units: UnitSystem, addedAs: string | undefined): string {
  const parts = [`Round wall ${number}`, sizeText(wall, units)];
  if (body !== null) parts.push(`Body ${body}`);
  if (addedAs !== undefined) parts.push(`added as ${addedAs}`);
  return parts.join(' · ');
}

/** The names of the listed faces; `addedAs` gives the label of the face already holding a triangle. */
export function faceNames(faces: readonly ListedFace[], units: UnitSystem, addedAs: (triangle: number) => string | undefined): string[] {
  const sizes = faces.map((face) => sizeText(face, units));
  const alike = new Map<string, number>();
  const key = (i: number) => `${faces[i].side} ${sizes[i]}`;
  faces.forEach((_, i) => alike.set(key(i), (alike.get(key(i)) ?? 0) + 1));
  return faces.map((face, i) => {
    const parts = [`${face.side} ${face.number}`, sizes[i]];
    if (face.tilted) parts.push('tilted');
    if (face.body !== null) parts.push(`Body ${face.body}`);
    const added = addedAs(face.triangle);
    if (added !== undefined) parts.push(`added as ${added}`);
    if (alike.get(key(i))! > 1) {
      const [x, y, z] = face.centre.map((value) => length(value, units));
      parts.push(`centre X ${x}, Y ${y}, Z ${z} ${unitSuffix(units)}`);
    }
    return parts.join(' · ');
  });
}
