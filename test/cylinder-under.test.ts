/** docs/specs/0052-round-faces.md: a wall's list is what gets cut, and what a cut would do is known before it. */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Manifold as Solid, ManifoldToplevel, Vec2 } from 'manifold-3d';
import { fitOnWall } from '../src/core/cylinder-under';
import { unrollCylinder } from '../src/core/cylinder-wall';
import type { CylinderWall, RoundWall } from '../src/core/cylinder-wall';
import { wrapInlay } from '../src/core/cylinder-wrap';
import { kernelReady, manifoldKernel, solidFromMesh } from '../src/core/geometry';
import type { Artwork, Vec3 } from '../src/core/geometry';
import { scaleMesh, triangleCount } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';
import { parseStl } from '../src/core/stl';
import { rectangle } from './fixtures';

let m: ManifoldToplevel;
beforeAll(async () => { await kernelReady; m = manifoldKernel(); });

interface Face { type: string; count: number; point?: Vec3; axis?: Vec3; radius?: number }
interface Part { mesh: MeshData; solid: Solid; list: RoundWall; strips: number[]; wall: CylinderWall; height: number }

const FOLDER = new URL('./cylinder-fixtures/', import.meta.url);
const truth = JSON.parse(readFileSync(new URL('truth.json', FOLDER), 'utf8')) as Record<string, Face[]>;
/** The parts whose flat strips are CAD faces of their own. */
const STRIPPED = ['twelve-flats', 'narrow-flat'];
const PARTS = [...STRIPPED, 'cup-coarse', 'mug', 'pen-holder', 'd-shaft', 'capsule', 'oblique', 'steep-cut', 'hole-fillet'];

const plus = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const triangle = ({ vertProperties: p, triVerts: t }: MeshData, i: number): Vec3[] =>
  [0, 1, 2].map((j): Vec3 => { const v = t[i * 3 + j] * 3; return [p[v], p[v + 1], p[v + 2]]; });
function planeOf([a, b, c]: Vec3[]): { normal: Vec3; area: number } {
  const n = cross(plus(b, a, -1), plus(c, a, -1)), size = Math.hypot(...n);
  return { normal: plus([0, 0, 0], n, 1 / size), area: size / 2 };
}

/** A part with the wall its CAD file says it has: the first face, and the flat strips where there are any. */
function load(name: string, scale = 1): Part {
  const bytes = readFileSync(new URL(`${name}.stl`, FOLDER));
  const mesh = scaleMesh(parseStl(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer), scale);
  const first = truth[name][0], triangles: number[] = [], strips: number[] = [];
  let at = 0;
  truth[name].forEach((face, k) => {
    const own = Array.from({ length: face.count }, (_, i) => at + i), strip = STRIPPED.includes(name) && face.type === 'Plane' && face.count === 2;
    if (strip) strips.push(...own);
    if (k === 0 || strip || (name === 'twelve-flats' && face.type === 'Cylinder')) triangles.push(...own);
    at += face.count;
  });
  expect(at).toBe(triangleCount(mesh));
  const list: RoundWall = { surface: { kind: 'cylinder', axisPoint: plus([0, 0, 0], first.point!, scale), axisDir: first.axis!, radius: first.radius! * scale }, triangles };
  const wall = unrollCylinder(mesh, list, triangles[0]), ys = wall.region.flatMap((ring) => ring.map((q) => q[1]));
  return { mesh, solid: solidFromMesh(m, mesh), list, strips, wall, height: Math.max(...ys) - Math.min(...ys) };
}

const art = (contour: Vec2[], depth: number): Artwork => ({ name: 'A', color: '#ff0000', contours: [contour], fillRule: 'nonzero', direction: 'inward', depth });
/** One full turn, and a little taller than the wall. */
const cover = ({ wall, height }: Part, depth: number): Artwork => art(rectangle(-wall.period / 2, -height / 2 - 1, wall.period / 2, height / 2 + 1), depth);

/** The faces of an insert that lie on listed triangles, each with its area as drawn. */
function skinOf({ mesh, list, wall }: Part, insert: MeshData): { face: Vec3[]; normal: Vec3; drawn: number }[] {
  const listed = list.triangles.map((i) => triangle(mesh, i)).filter((q) => planeOf(q).area > 0).map((q, k) => {
    const { normal, area } = planeOf(q);
    const sides = q.map((a, j) => { const side = plus(q[(j + 1) % 3], a, -1), inward = plus([0, 0, 0], cross(normal, side), 1 / Math.hypot(...side)); return { inward, offset: dot(inward, a) }; });
    return { normal, offset: dot(normal, q[0]), sides, scale: m.CrossSection.nonZero([wall.region[k]]).area() / area };
  });
  return Array.from({ length: triangleCount(insert) }, (_, i) => triangle(insert, i)).flatMap((face) => {
    const own = planeOf(face);
    if (!(own.area > 0)) return [];
    const middle = plus([0, 0, 0], plus(plus(face[0], face[1]), face[2]), 1 / 3);
    // A face on a tangent fillet lies in the wall's plane too, so its middle has to be on the triangle.
    const on = listed.find(({ normal, offset, sides }) => dot(normal, own.normal) > 0.9 && sides.every((s) => dot(s.inward, middle) > s.offset - 1e-4)
      && face.every((q) => Math.abs(dot(normal, q) - offset) < 1e-3));
    return on ? [{ face, normal: on.normal, drawn: own.area * on.scale }] : [];
  });
}

/** Thickness of an insert under points spread over some of its faces, straight in; its side walls do not count. */
function* thickness(insert: Solid, faces: { face: Vec3[]; normal: Vec3 }[], steps: number): Generator<number> {
  for (const { face: [a, b, c], normal } of faces) for (let i = 0; i < steps; i++) for (let j = 0; i + j < steps; j++) {
    const q = plus(plus(a, plus(b, a, -1), (i + 1 / 3) / steps), plus(c, a, -1), (j + 1 / 3) / steps);
    const hits = insert.rayCast(plus(q, normal, 0.5), plus(q, normal, -5));
    if (hits.length < 2) yield 0;
    else if (dot(hits[1].normal as Vec3, normal) < -0.7) yield Math.hypot(...plus(hits[1].position as Vec3, hits[0].position as Vec3, -1));
  }
}

describe('the list of a round wall', () => {
  for (const name of PARTS) it(`is all that a drawing covering ${name} is cut into`, () => {
    const part = load(name), { mesh, solid, list, wall } = part, depth = 1;
    const insert = wrapInlay(m, solid, wall, [cover(part, depth)]).inserts[0]!.mesh, volume = solidFromMesh(m, insert).volume();

    // Everywhere in the list: its whole area is skin of the insert.
    const skin = skinOf(part, insert).reduce((sum, { drawn }) => sum + drawn, 0), region = m.CrossSection.nonZero(wall.region);
    expect(Math.abs(skin - region.area())).toBeLessThan(0.05);

    // Nowhere outside it: every corner of the insert, read back onto the drawing from
    // its angle and height, is on the area or within the margin and half a facet's bow.
    const near = region.offset(0.016, 'Miter');
    const turns = m.CrossSection.union([-1, 0, 1].map((k) => near.translate([k * wall.period, 0])));
    const { axisPoint, radius } = list.surface, start = wall.folds[0], out = plus(start.base, axisPoint, -1);
    const e1 = plus(out, wall.up, -dot(out, wall.up)), e2 = cross(wall.up, e1);
    let stray = 0;
    for (let v = 0; v < insert.vertProperties.length; v += 3) {
      const q = Array.from(insert.vertProperties.subarray(v, v + 3)) as Vec3, d = plus(q, axisPoint, -1);
      const x = start.x + Math.atan2(dot(d, e2), dot(d, e1)) * radius, y = dot(plus(q, start.base, -1), wall.up);
      if (turns.intersect(m.CrossSection.square([1e-4, 1e-4], true).translate([x, y])).isEmpty()) stray++;
    }
    expect(stray).toBe(0);

    // One triangle fewer in the answer, and the cut leaves that triangle out.
    const size = (i: number): number => planeOf(triangle(mesh, i)).area;
    const gone = list.triangles.slice(1).reduce((a, b) => size(b) > size(a) ? b : a);
    const fewer = unrollCylinder(mesh, { ...list, triangles: list.triangles.filter((i) => i !== gone) }, list.triangles[0]);
    const lost = volume - solidFromMesh(m, wrapInlay(m, solid, fewer, [cover(part, depth)]).inserts[0]!.mesh).volume();
    expect(lost / size(gone) / depth).toBeGreaterThan(0.8);
    expect(lost / size(gone) / depth).toBeLessThan(1.02);
  });

  for (const name of STRIPPED) it(`takes 1 mm to full depth on every flat strip of ${name}`, () => {
    const part = load(name), { mesh, solid, strips, wall } = part;
    expect(strips).toHaveLength(name === 'twelve-flats' ? 24 : 2);
    expect(wall.exact).toBe(true);
    const insert = solidFromMesh(m, wrapInlay(m, solid, wall, [cover(part, 1)]).inserts[0]!.mesh);
    const depths = [...thickness(insert, strips.map((i) => ({ face: triangle(mesh, i), normal: planeOf(triangle(mesh, i)).normal })), 20)];
    expect(depths.length).toBeGreaterThan(strips.length * 100);
    expect(Math.min(...depths)).toBeGreaterThanOrEqual(0.98);
  });
});

describe('what a cut would do', () => {
  // Four times its size, the coarse cup's facets lie deep enough below the curve to matter.
  for (const [name, scale] of [['cup-coarse', 4], ['cup-tilted', 1], ['mug', 1], ['pen-holder', 1], ['d-shaft', 1], ['oblique', 1], ['steep-cut', 1], ['hole-fillet', 1], ['twelve-flats', 1]] as const) it(`is known beforehand on ${name}${scale > 1 ? ` at ${scale} times its size` : ''}`, () => {
    const part = load(name, scale), { solid, wall, height } = part, depth = 0.6, w = wall.period / 5, h = height / 3;
    let cut = 0, most = 0;
    for (const [fx, fy] of [[0, 0], [0.13, 0.1], [0.27, -0.2], [0.41, 0.35], [-0.18, 0.5], [-0.33, -0.42], [0.5, 0.05]]) {
      const x = fx * wall.period, y = fy * height, drawn = art(rectangle(x - w / 2, y - h / 2, x + w / 2, y + h / 2), depth);
      const { outside, lost } = fitOnWall(m, wall, drawn), past = m.CrossSection.evenOdd(outside).area();
      const insert = wrapInlay(m, solid, wall, [drawn]).inserts[0];
      if (past > 0.2) cut++;
      most = Math.max(most, lost);
      const skin = insert ? skinOf(part, insert.mesh) : [];
      const missing = w * h - skin.reduce((sum, { drawn: area }) => sum + area, 0);
      let shallowest = depth;
      if (insert) for (const t of thickness(solidFromMesh(m, insert.mesh), skin, 6)) shallowest = Math.min(shallowest, t);
      expect(Math.abs(missing - past)).toBeLessThan(0.2);
      if (insert) expect(Math.abs(depth - shallowest - lost)).toBeLessThan(0.05);
      // A layer that starts below the skin's dip loses nothing.
      expect(fitOnWall(m, wall, { ...drawn, offset: 0.6 }).lost).toBe(0);
    }
    expect(cut).toBeGreaterThan(0);
    if (scale > 1) expect(most).toBeGreaterThan(0.1);
    else expect(most).toBeLessThan(0.1);
  });

  it('reports nothing for a drawing that ends where the wall does', () => {
    const { wall, height } = load('cylinder');
    expect(fitOnWall(m, wall, art(rectangle(-5, -height / 2, 5, height / 2), 0.6))).toEqual({ outside: [], lost: 0 });
  });
});
