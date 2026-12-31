import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import type { Manifold as Solid, ManifoldToplevel, Vec2 } from 'manifold-3d';
import { unrollCylinder } from '../src/core/cylinder-wall';
import type { CylinderSurface, RoundWall } from '../src/core/cylinder-wall';
import { wrapInlay } from '../src/core/cylinder-wrap';
import { edgeCounts, kernelReady, manifoldKernel, solidFromMesh } from '../src/core/geometry';
import type { Artwork, Vec3 } from '../src/core/geometry';
import { artworkBounds, centerArtwork, defaultPlacement, flattenGroups, groupsFromSvg } from '../src/core/groups';
import { signedVolume, triangleCount } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';
import { artworkOverlaps } from '../src/core/overlap';
import { parseStl } from '../src/core/stl';
import { parseArtwork } from '../src/core/svg-artwork';
import { parse3mf, write3mf } from '../src/core/threemf';
import { rectangle, toMesh } from './fixtures';

const RADIUS = 20, HEIGHT = 50;
const UPRIGHT: CylinderSurface = { kind: 'cylinder', axisPoint: [0, 0, 7], axisDir: [0, 0, 1], radius: RADIUS };
const CLOSED = { free: 0, nonManifold: 0 };

let m: ManifoldToplevel;
beforeAll(async () => { await kernelReady; m = manifoldKernel(); });

const box = (w: number, h: number, x = 0, y = 0): Vec2[] => rectangle(x - w / 2, y - h / 2, x + w / 2, y + h / 2);
const art = (contours: Vec2[][], over: Partial<Artwork> = {}): Artwork =>
  ({ name: 'A', color: '#ff0000', contours, fillRule: 'evenodd', direction: 'inward', depth: 1.2, ...over });
const corner = (mesh: MeshData, v: number): Vec3 => [mesh.vertProperties[v * 3], mesh.vertProperties[v * 3 + 1], mesh.vertProperties[v * 3 + 2]];
const triangle = (mesh: MeshData, i: number): Vec3[] => [0, 1, 2].map((j) => corner(mesh, mesh.triVerts[i * 3 + j]));

/** Through a binary STL and the app's reader, so vertices carry a real file's rounding. */
function throughStl(mesh: MeshData): MeshData {
  const count = triangleCount(mesh), view = new DataView(new ArrayBuffer(84 + count * 50));
  view.setUint32(80, count, true);
  for (let i = 0; i < count; i++) triangle(mesh, i).forEach((q, j) => q.forEach((c, k) => view.setFloat32(84 + i * 50 + 12 + j * 12 + k * 4, c, true)));
  return parseStl(view.buffer);
}
const cylinder = (segments: number): MeshData => throughStl(toMesh(m.Manifold.cylinder(HEIGHT, RADIUS, RADIUS, segments)));

/** The triangles whose corners lie on the cylinder, or a hair inside it beside a hole, and that face outward. */
function wallOf(mesh: MeshData, surface: CylinderSurface): RoundWall {
  const { axisPoint, axisDir, radius } = surface;
  const out = (q: Vec3): Vec3 => {
    const d = q.map((c, k) => c - axisPoint[k]), h = d[0] * axisDir[0] + d[1] * axisDir[1] + d[2] * axisDir[2];
    return d.map((c, k) => c - axisDir[k] * h) as Vec3;
  };
  const triangles = Array.from({ length: triangleCount(mesh) }, (_, i) => i).filter((i) => {
    const q = triangle(mesh, i), [u, v] = [1, 2].map((j) => q[j].map((c, k) => c - q[0][k])), r = out(q[0]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return q.every((c) => Math.abs(Math.hypot(...out(c)) - radius) < 0.02) && (n[0] * r[0] + n[1] * r[1] + n[2] * r[2]) > 0.5 * radius * Math.hypot(...n);
  });
  return { surface, triangles };
}

/** The wall triangle under a given angle and height, by containment on the cylinder; -1 when none. */
function under(mesh: MeshData, degrees: number, z: number): number {
  const a0 = degrees * Math.PI / 180;
  for (let i = 0; i < triangleCount(mesh); i++) {
    const q = triangle(mesh, i);
    if (q.some(([x, y]) => Math.hypot(x, y) < RADIUS * 0.9)) continue;
    const flat = q.map(([x, y, h]): Vec2 => { const a = Math.atan2(y, x) - a0; return [Math.atan2(Math.sin(a), Math.cos(a)), h - z]; });
    const turn = [0, 1, 2].map((j) => { const [a, b] = [flat[j], flat[(j + 1) % 3]]; return a[0] * b[1] - a[1] * b[0]; });
    if (flat.every(([x]) => Math.abs(x) < 1) && turn.every((s) => s >= -1e-9) && turn.some((s) => s > 1e-6)) return i;
  }
  return -1;
}

/**
 * Where a point of an upright N-gon part is on the drawing, worked out from the
 * polygon alone: walked along the facets, scaled for depth below them. X is
 * from angle zero.
 */
function onDrawing(segments: number, [x, y, z]: Vec3): { x: number; y: number; depth: number } {
  const step = 2 * Math.PI / segments, a = Math.atan2(y, x), k = Math.floor(a / step), i = a - (k + 0.5) * step, r = Math.hypot(x, y);
  const depth = RADIUS * Math.cos(step / 2) - r * Math.cos(i), chord = 2 * RADIUS * Math.sin(step / 2);
  return { x: (k + 0.5) * chord + r * Math.sin(i) * chord / (chord - 2 * depth * Math.tan(step / 2)), y: z, depth };
}

/** Triangles of the pocketed part that hang over a drawn region: films and folds. */
function overPocket(mesh: MeshData, segments: number, floor: number, inside: (x: number, y: number) => boolean): number {
  let found = 0;
  for (let i = 0; i < triangleCount(mesh); i++) {
    const q = triangle(mesh, i), at = onDrawing(segments, [0, 1, 2].map((k) => (q[0][k] + q[1][k] + q[2][k]) / 3) as Vec3);
    if (at.depth > -0.5 && at.depth < floor - 0.02 && inside(at.x, at.y)) found++;
  }
  return found;
}

const worstOverlap = (meshes: MeshData[]): number => {
  const solids = meshes.map((mesh) => solidFromMesh(m, mesh));
  let worst = 0;
  for (let i = 0; i < solids.length; i++) for (let j = i + 1; j < solids.length; j++) worst = Math.max(worst, solids[i].intersect(solids[j]).volume());
  return worst;
};
const total = (meshes: MeshData[]): number => meshes.reduce((sum, mesh) => sum + signedVolume(mesh), 0);

/** Unrolled at 25 mm up, on the facet just past angle zero, as a user's click would. */
function setUp(segments: number, surface = UPRIGHT) {
  const source = cylinder(segments);
  return { source, solid: solidFromMesh(m, source), wall: unrollCylinder(source, wallOf(source, surface), under(source, 1, 25)) };
}
/** Closed bodies that share no material and add up to the part they came from. */
function expectPartition(source: MeshData, parts: MeshData[]): void {
  for (const mesh of parts) expect(edgeCounts(mesh)).toEqual(CLOSED);
  expect(worstOverlap(parts)).toBeLessThan(1e-6);
  // Rounding to single precision moves a tilted part's skin by a few 1e-8 mm.
  expect(total(parts)).toBeCloseTo(signedVolume(source), 2);
}
/** Repeatable numbers in 0..1. */
function seeded(state: number): () => number {
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}
const around = (mesh: MeshData): number[] => Array.from({ length: mesh.vertProperties.length / 3 }, (_, v) => { const [x, y] = corner(mesh, v); return Math.atan2(y, x); });

describe('wrapping an inlay onto a cylinder', () => {
  for (const segments of [24, 64, 256]) it(`keeps a 30 x 12 mm frame at 1.2 mm to size at every depth on ${segments} facets`, () => {
    const { source, solid, wall } = setUp(segments);
    const { inserts: [insert], body } = wrapInlay(m, solid, wall, [art([box(30, 12), box(10, 4)])]);
    const { mesh, trimmed } = insert!, middle = RADIUS * Math.sin(Math.PI / segments);
    // X = 0 is the middle of the picked facet, Y = 0 the middle of the wall.
    const points = Array.from({ length: mesh.vertProperties.length / 3 }, (_, v) => onDrawing(segments, corner(mesh, v)))
      .map((p) => ({ x: p.x - middle, y: p.y - HEIGHT / 2, depth: p.depth }));
    expect(wall.exact).toBe(true);
    expect(trimmed).toBe(false);
    // Both ends, checked apart at the skin and at the floor: a slanted wall would pass on the whole body.
    for (const level of [0, 1.2]) {
      const there = points.filter((p) => Math.abs(p.depth - level) < 0.01);
      for (const [key, half] of [['x', 15], ['y', 6]] as const) {
        expect(Math.abs(Math.min(...there.map((p) => p[key])) + half)).toBeLessThan(0.01);
        expect(Math.abs(Math.max(...there.map((p) => p[key])) - half)).toBeLessThan(0.01);
      }
    }
    for (const p of points) {
      expect(p.depth).toBeGreaterThan(-0.01);
      expect(p.depth).toBeLessThan(1.21);
      expect(Math.abs(p.x) < 4.99 && Math.abs(p.y) < 1.99).toBe(false);
    }
    expectPartition(source, [mesh, body.mesh]);
    expect(body.pieces).toBe(1);
    expect(solidFromMesh(m, mesh).decompose()).toHaveLength(1);
    const overInsert = (x: number, y: number): boolean => {
      const [dx, dy] = [Math.abs(x - middle), Math.abs(y - HEIGHT / 2)];
      return dx < 14.98 && dy < 5.98 && !(dx < 5.02 && dy < 2.02);
    };
    expect(overPocket(source, segments, 1.2, () => true)).toBeGreaterThan(0);
    expect(overPocket(body.mesh, segments, 1.2, overInsert)).toBe(0);
  });

  it('gives two colours one shared slanted edge', () => {
    for (const segments of [24, 256]) {
      const { source, solid, wall } = setUp(segments);
      const { inserts, body, notes } = wrapInlay(m, solid, wall, [
        art([[[-15, -6], [9, -6], [-7, 6], [-15, 6]]]),
        art([[[9, -6], [15, -6], [15, 6], [-7, 6]]], { name: 'B' }),
      ]);
      expectPartition(source, [...inserts.map((x) => x!.mesh), body.mesh]);
      expect(notes).toEqual([]);
    }
  });

  it('leaves no films between detailed neighbours', () => {
    const { source, solid, wall } = setUp(256);
    const wavy = (r: number): Vec2[] => Array.from({ length: 2000 }, (_, i) => { const a = 2 * Math.PI * i / 2000, q = r + Math.sin(a * 400); return [q * Math.cos(a), q * Math.sin(a)]; });
    const { inserts, body } = wrapInlay(m, solid, wall, [art([wavy(16)]), art([wavy(16), wavy(20)], { name: 'B' })]);
    const parts = [...inserts.map((x) => x!.mesh), body.mesh];
    expectPartition(source, parts);
    for (const mesh of parts) expect(solidFromMesh(m, mesh).decompose()).toHaveLength(1);
  });

  it('wraps the example logo with base layers, and it survives a 3MF', () => {
    const { source, solid, wall } = setUp(64);
    const dom = new JSDOM('');
    const parsed = parseArtwork(readFileSync('public/examples/inlayr-lockup.svg', 'utf8'), { DOMParser: dom.window.DOMParser as unknown as typeof DOMParser });
    centerArtwork(parsed.objects);
    const { min, max } = artworkBounds(parsed.objects), scale = 52 / (max[0] - min[0]);
    const layers = flattenGroups(groupsFromSvg(parsed.objects, parsed.groups.map((x) => x.name)), { ...defaultPlacement(), scaleX: scale, scaleY: scale })
      .flatMap((a) => [{ ...a, depth: 0.4, offset: 0.8, name: `${a.name} base` }, { ...a, depth: 0.8 }]);
    const { inserts, body, notes } = wrapInlay(m, solid, wall, layers);
    const bodies = [body.mesh, ...inserts.map((x) => x!.mesh)].map((mesh, i) => ({ name: `Body ${i}`, color: '#ff0000', mesh }));
    expect(bodies.length).toBeGreaterThan(6);
    expect(notes).toEqual([]);
    expect(body.pieces).toBe(1);
    const bytes = write3mf(bodies);
    const read = parse3mf(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect(read).toHaveLength(bodies.length);
    for (const set of [bodies, read]) {
      expectPartition(source, set.map((x) => x.mesh));
      expect(artworkOverlaps(set.slice(1).map((x, i) => ({ name: `${i}`, color: '#ff0000', mesh: x.mesh })))).toEqual([]);
    }
  });

  it('gives the shared area to the later of two overlapping artworks, and says so', () => {
    const { source, solid, wall } = setUp(64);
    // B is drawn a turn further round, on top of A.
    const { inserts, body, notes } = wrapInlay(m, solid, wall, [art([box(10, 10)]), art([box(10, 10, wall.period + 4)], { name: 'B' })]);
    expectPartition(source, [...inserts.map((x) => x!.mesh), body.mesh]);
    expect(notes).toEqual(['A and B overlap; B keeps the shared area']);
    expect(signedVolume(inserts[0]!.mesh) / signedVolume(inserts[1]!.mesh)).toBeCloseTo(0.4, 2);
    // Deeper artwork drawn first goes on under a shallower one drawn over it.
    const deep = art([box(6, 6)]), shallow = art([box(10, 10)], { name: 'B', depth: 0.4 });
    const under = wrapInlay(m, solid, wall, [deep, shallow]);
    expectPartition(source, [...under.inserts.map((x) => x!.mesh), under.body.mesh]);
    expect(signedVolume(under.inserts[0]!.mesh)).toBeCloseTo(36 * 0.8 * (1 - 0.8 / RADIUS), 0);
    const hidden = wrapInlay(m, solid, wall, [deep, art([box(10, 10)], { name: 'B' })]);
    expect(hidden.inserts[0]).toBeNull();
    expect(hidden.notes).toEqual(['A and B overlap; B keeps the shared area']);
  });

  // AC14 of spec 0052. Each disc and star has a base layer, so four bodies claim the middle.
  for (const [name, disc, star] of [['equal', 0.6, 0.6], ['a deeper disc', 1, 0.4], ['a deeper star', 0.4, 1]] as const) {
    it(`puts a star drawn on a disc on top, whole, at ${name === 'equal' ? 'equal depths' : `different depths: ${name}`}`, () => {
      const { source, solid, wall } = setUp(64), step = 2 * Math.PI / 64;
      const ring = (r: number, count: number, inner = r): Vec2[] => Array.from({ length: count }, (_, i) => { const a = 2 * Math.PI * i / count, q = i % 2 ? inner : r; return [q * Math.cos(a), q * Math.sin(a)]; });
      const round = ring(9, 96), pointed = ring(6, 10, 2.5);
      const layers = [
        art([round], { name: 'Disc', depth: disc }), art([round], { name: 'Disc base', depth: 0.4, offset: disc }),
        art([pointed], { name: 'Star', depth: star }), art([pointed], { name: 'Star base', depth: 0.4, offset: star }),
      ];
      const { inserts, body } = wrapInlay(m, solid, wall, layers);
      const bytes = write3mf([{ name: 'Model', color: '#808080', mesh: body.mesh }, ...inserts.flatMap((x, i) => x ? [{ name: layers[i].name, color: '#ff0000', mesh: x.mesh }] : [])]);
      const read = parse3mf(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      expectPartition(source, read.map(({ mesh }) => mesh));
      // The same star with the disc on the far side: the bend depends on the deepest layer of the call.
      const far = [0, 1].map((i) => ({ ...layers[i], contours: layers[i].contours.map((c) => c.map(([x, y]): Vec2 => [x + wall.period / 2, y])) }));
      const alone = wrapInlay(m, solid, wall, [...far, ...layers.slice(2)]).inserts;
      for (const [at, label] of [[2, 'Star'], [3, 'Star base']] as const) {
        const whole = solidFromMesh(m, alone[at]!.mesh), here = solidFromMesh(m, read.find((x) => x.name === label)!.mesh);
        expect(whole.subtract(here).volume() + here.subtract(whole).volume()).toBeLessThan(1e-3);
      }
      // Straight down through the middle, the star is what is seen.
      const middle = RADIUS * Math.cos(step / 2) - 0.01, probe = m.Manifold.sphere(0.005).translate([middle * Math.cos(step / 2), middle * Math.sin(step / 2), HEIGHT / 2]);
      const seen = read.filter(({ mesh }) => !solidFromMesh(m, mesh).intersect(probe).isEmpty()).map((x) => x.name);
      expect(seen).toEqual(['Star']);
    });
  }

  it('works anywhere round the part, across the seam and as a full band', () => {
    const { source, solid, wall } = setUp(64);
    const volumes = [0, wall.period / 2, -wall.period / 2, wall.period * 0.75].map((x) => {
      const { inserts, body } = wrapInlay(m, solid, wall, [art([box(30, 12, x)])]);
      expectPartition(source, [inserts[0]!.mesh, body.mesh]);
      return signedVolume(inserts[0]!.mesh);
    });
    for (const volume of volumes) expect(volume).toBeCloseTo(volumes[0], 1);
    const { inserts: [ring], body } = wrapInlay(m, solid, wall, [art([box(wall.period, 12)])]);
    expectPartition(source, [ring!.mesh, body.mesh]);
    const solidRing = solidFromMesh(m, ring!.mesh);
    expect(solidRing.decompose()).toHaveLength(1);
    expect(solidRing.genus()).toBe(1);
  });

  it('reads left to right and the right way up from outside, whichever way the fit points', () => {
    for (const axisDir of [[0, 0, 1], [0, 0, -1]] as Vec3[]) {
      const { solid, wall } = setUp(64, { ...UPRIGHT, axisDir });
      const { inserts } = wrapInlay(m, solid, wall, [art([box(4, 4, 10, 15)])]);
      const { mesh } = inserts[0]!, angles = around(mesh);
      // Seen from outside, right is anticlockwise from above.
      expect(Math.min(...angles)).toBeGreaterThan(0);
      expect(corner(mesh, 0)[2]).toBeGreaterThan(HEIGHT / 2 + 12);
    }
  });

  it('handles a tilted, moved part with uneven facets', () => {
    const angles = Array.from({ length: 60 }, (_, k) => 2 * Math.PI * (k + 0.35 * Math.sin(k * 2.3)) / 60);
    const upright = new m.CrossSection([angles.map((a): Vec2 => [RADIUS * Math.cos(a), RADIUS * Math.sin(a)])]).extrude(HEIGHT);
    // An exact rotation, so the expected axis is known without fitting one.
    const axisDir: Vec3 = [0.48, 0.6, 0.64], axisPoint: Vec3 = [12, -7, 90];
    const source = throughStl(toMesh(upright.transform([0.8, 0, -0.6, 0, -0.36, 0.8, -0.48, 0, ...axisDir, 0, ...axisPoint, 1]))), solid = solidFromMesh(m, source);
    const surface: CylinderSurface = { kind: 'cylinder', axisPoint, axisDir, radius: RADIUS };
    const round = wallOf(source, surface), wall = unrollCylinder(source, round, round.triangles[0]);
    expect(wall.exact).toBe(true);
    const { inserts, body } = wrapInlay(m, solid, wall, [art([box(30, 12)])]);
    expectPartition(source, [inserts[0]!.mesh, body.mesh]);
    expect(signedVolume(inserts[0]!.mesh)).toBeCloseTo(30 * 12 * 1.2 * (1 - 0.6 / RADIUS), 0);
  });

  it('falls back to the fitted curve where facets do not line up, and trims at a hole', () => {
    // Facet edges that spiral round the part.
    const spiral = m.CrossSection.circle(RADIUS, 96).extrude(HEIGHT, 10, 37), drill = m.Manifold.cylinder(60, 4, 4, 40).rotate([0, 90, 0]).translate([0, 0, 12]);
    const source = throughStl(toMesh(spiral.subtract(drill))), solid = solidFromMesh(m, source);
    const wall = unrollCylinder(source, wallOf(source, UPRIGHT), under(source, 1, 30));
    expect(wall.exact).toBe(false);
    const { inserts, body } = wrapInlay(m, solid, wall, [art([box(30, 40)])]);
    const { mesh, trimmed } = inserts[0]!;
    expect(trimmed).toBe(true);
    expectPartition(source, [mesh, body.mesh]);
    const angles = around(mesh), radii = Array.from({ length: angles.length }, (_, v) => Math.hypot(...corner(mesh, v).slice(0, 2)));
    expect((Math.max(...angles) - Math.min(...angles)) * RADIUS).toBeCloseTo(30, 1);
    expect(Math.min(...radii)).toBeGreaterThan(RADIUS - 1.2 - 0.01);
  });

  it('stops at the end of the wall instead of running on under a flange', () => {
    const flange = m.Manifold.cylinder(5, 30, 30, 64).translate([0, 0, -5]);
    const source = throughStl(toMesh(m.Manifold.cylinder(HEIGHT, RADIUS, RADIUS, 64).add(flange))), solid = solidFromMesh(m, source);
    const wall = unrollCylinder(source, wallOf(source, UPRIGHT), under(source, 1, 25));
    const { inserts, body } = wrapInlay(m, solid, wall, [art([box(10, 20, 0, -20)]), art([box(5, 5, 0, 40)], { name: 'Off the part' })]);
    expect(inserts[0]!.trimmed).toBe(true);
    expect(inserts[1]).toBeNull();
    expectPartition(source, [inserts[0]!.mesh, body.mesh]);
    expect(Math.min(...Array.from(inserts[0]!.mesh.vertProperties).filter((_, i) => i % 3 === 2))).toBeGreaterThan(-0.02);
  });

  it('wraps the round end of a slot-shaped part without touching its flat sides', () => {
    const end = m.Manifold.cylinder(HEIGHT, RADIUS, RADIUS, 64);
    const source = throughStl(toMesh(m.Manifold.hull([end, end.translate([-60, 0, 0])]))), solid = solidFromMesh(m, source);
    const wall = unrollCylinder(source, wallOf(source, UPRIGHT), under(source, 1, 25));
    const { inserts, body } = wrapInlay(m, solid, wall, [art([box(100, 12)])]);
    expect(inserts[0]!.trimmed).toBe(true);
    expectPartition(source, [inserts[0]!.mesh, body.mesh]);
    expect(Math.min(...Array.from(inserts[0]!.mesh.vertProperties).filter((_, i) => i % 3 === 0))).toBeGreaterThan(-0.05);
  });

  // Rounding decides these, so each needs a facet count and place where it once went wrong.
  const circle = (r: number, x: number, y: number, count = 64): Vec2[] => Array.from({ length: count }, (_, i) => { const a = 2 * Math.PI * i / count; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
  const star = (x: number, y: number): Vec2[] => circle(6, x, y, 10).map(([px, py], i) => i % 2 ? [x + (px - x) * 0.4, y + (py - y) * 0.4] : [px, py]);
  const discOnBase = (x: number, y: number): Artwork[] => [art([circle(6, x, y)], { depth: 0.6 }), art([circle(6, x, y)], { name: 'Base', depth: 0.6, offset: 0.6 })];
  const starInFrame = (x: number, y: number): Artwork[] => [
    art([star(x, y)], { name: 'Star', depth: 0.6 }), art([circle(8, x, y), star(x, y)], { name: 'Frame', depth: 0.6 }),
    art([circle(8, x, y)], { name: 'Base', depth: 0.6, offset: 0.6 }),
  ];
  /** A part whose wall is unrolled from its first wall triangle, tilted or not. */
  function part(solid: Solid, radius: number, tilted = false, read = throughStl) {
    const axisDir: Vec3 = tilted ? [0.48, 0.6, 0.64] : [0, 0, 1], axisPoint: Vec3 = tilted ? [12, -7, 90] : [0, 0, 0];
    const source = read(toMesh(tilted ? solid.transform([0.8, 0, -0.6, 0, -0.36, 0.8, -0.48, 0, ...axisDir, 0, ...axisPoint, 1]) : solid));
    const surface: CylinderSurface = { kind: 'cylinder', axisPoint, axisDir, radius };
    const round = wallOf(source, surface);
    return { source, solid: solidFromMesh(m, source), wall: unrollCylinder(source, round, round.triangles[0]) };
  }
  function expectClean({ source, solid, wall }: ReturnType<typeof part>, artworks: Artwork[]): void {
    const { inserts, body } = wrapInlay(m, solid, wall, artworks), colours = inserts.map((x, i) => ({ name: artworks[i].name, color: '#ff0000', mesh: x!.mesh }));
    expectPartition(source, [...colours.map((x) => x.mesh), body.mesh]);
    expect(artworkOverlaps(colours)).toEqual([]);
    expect(body.pieces).toBe(1);
    for (const { mesh } of colours) expect(solidFromMesh(m, mesh).decompose()).toHaveLength(1);
  }

  it('keeps artwork and its base layer apart where rounding once made them overlap', () => {
    expectClean(part(m.Manifold.cylinder(HEIGHT, RADIUS, RADIUS, 48), RADIUS), discOnBase(-14.5585, -4.6975));
  });

  it('leaves no loose film on a base layer', () => {
    expectClean(part(m.Manifold.cylinder(40, 10, 10, 64), 10), discOnBase(17.67, 0.53));
  });

  it('leaves no loose film on the round end of a slot-shaped part', () => {
    const end = m.Manifold.cylinder(40, 10, 10, 48), slot = part(m.Manifold.hull([end, end.translate([-30, 0, 0])]), 10, false, (mesh) => mesh);
    expectClean(slot, starInFrame(20.90384240830833, -3.4215194538335876));
  });

  for (const [radius, segments, tilted] of [[20, 48, false], [20, 48, true], [20, 96, true], [10, 64, true]] as const) {
    it(`keeps layers apart at random places on R${radius}, ${segments} facets, ${tilted ? 'tilted' : 'upright'}`, () => {
      const random = seeded(segments + radius), where = part(m.Manifold.cylinder(HEIGHT, radius, radius, segments), radius, tilted);
      for (let i = 0; i < (radius === 10 ? 5 : 10); i++) {
        const x = (random() - 0.5) * where.wall.period, y = (random() - 0.5) * 30;
        expectClean(where, i % 5 ? discOnBase(x, y) : starInFrame(x, y));
      }
    });
  }

  it('refuses what it cannot wrap', () => {
    const { source, solid, wall } = setUp(64);
    const wrap = (...list: Artwork[]) => () => wrapInlay(m, solid, wall, list);
    expect(wrap(art([box(5, 5)], { direction: 'outward' }))).toThrow('A: only inlaid artwork can wrap onto a cylinder');
    expect(wrap(art([box(wall.period + 1, 5)]))).toThrow('A is wider than one full turn');
    expect(wrap(art([box(5, 5)], { depth: 20 }))).toThrow('A: 20 mm is too deep for this cylinder');
    expect(wrap(art([box(5, 5)]), art([box(8, 8)], { name: 'Base', offset: 1.2 }))).toThrow('Base: a base layer cannot reach past the artwork above it');
    const cap = Array.from({ length: triangleCount(source) }, (_, i) => i).find((i) => triangle(source, i).every((q) => q[2] === 0))!;
    const round = wallOf(source, UPRIGHT);
    expect(() => unrollCylinder(source, round, cap)).toThrow('That triangle is not on the wall');
    expect(() => unrollCylinder(source, { ...round, triangles: [...round.triangles, cap] }, round.triangles[0])).toThrow('That wall does not fit its cylinder');
    const tube = throughStl(toMesh(m.Manifold.cylinder(HEIGHT, 30, 30, 64).subtract(m.Manifold.cylinder(HEIGHT, RADIUS, RADIUS, 64))));
    const bore = Array.from({ length: triangleCount(tube) }, (_, i) => i).find((i) => triangle(tube, i).every((q) => Math.hypot(q[0], q[1]) < 21))!;
    expect(() => unrollCylinder(tube, { surface: UPRIGHT, triangles: [bore] }, bore)).toThrow('Wrapping works on the outside of a cylinder only');
  });
});
