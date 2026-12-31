/** docs/specs/0052-round-faces.md: one click finds the whole round wall, and a flat face stays flat. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pickWall, type WallAnswer } from '../src/core/cylinder-pick';
import { unrollCylinder } from '../src/core/cylinder-wall';
import { selectFace } from '../src/core/faces';
import type { Vec3 } from '../src/core/geometry';
import { triangleCount, type MeshData } from '../src/core/mesh';
import { parseStl } from '../src/core/stl';

type Point = [number, number];
type Round = Extract<WallAnswer, { kind: 'round' }>;
interface Face { type: string; radius?: number; triangles: number[] }

const FOLDER = new URL('./cylinder-fixtures/', import.meta.url);
const truth = JSON.parse(readFileSync(new URL('truth.json', FOLDER), 'utf8')) as Record<string, { type: string; count: number; radius?: number }[]>;

const parts = new Map<string, { mesh: MeshData; faces: Face[] }>();
/** A test part with the faces of its CAD file, whose triangles follow one another in the STL. */
function load(name: string): { mesh: MeshData; faces: Face[] } {
  let part = parts.get(name);
  if (!part) {
    const bytes = readFileSync(new URL(`${name}.stl`, FOLDER));
    const mesh = parseStl(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    let at = 0;
    const faces = truth[name].map(({ type, radius, count }) => ({ type, radius, triangles: Array.from({ length: count }, () => at++) }));
    expect(at).toBe(triangleCount(mesh));
    parts.set(name, part = { mesh, faces });
  }
  return part;
}

function round(mesh: MeshData, triangle: number): Round {
  const answer = pickWall(mesh, triangle);
  expect(answer.kind, `triangle ${triangle}`).toBe('round');
  return answer as Round;
}
const inOrder = (triangles: number[]): number[] => [...triangles].sort((a, b) => a - b);
const kindsOf = (mesh: MeshData, triangles: number[]): string[] => [...new Set(triangles.map((t) => pickWall(mesh, t).kind))].sort();
const cornersOf = ({ vertProperties: p, triVerts: t }: MeshData, i: number): Vec3[] =>
  [0, 1, 2].map((j): Vec3 => { const v = t[i * 3 + j] * 3; return [p[v], p[v + 1], p[v + 2]]; });

/** The furthest any corner of the area is from the cylinder. */
function offCylinder(mesh: MeshData, { surface: { axisPoint: o, axisDir: d, radius }, triangles }: Round): number {
  return Math.max(...triangles.flatMap((t) => cornersOf(mesh, t).map(([x, y, z]) => {
    const q = [x - o[0], y - o[1], z - o[2]], h = q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
    return Math.abs(Math.hypot(q[0] - h * d[0], q[1] - h * d[1], q[2] - h * d[2]) - radius);
  })));
}

/** Outlines stacked at the given heights and turned over in space. Triangles go row by row, two to an outline edge, with the ends last, each a fan round its middle. */
function stack(outlines: Point[][], heights: number[], turn: number): MeshData {
  const n = outlines[0].length, points: number[] = [], triangles: number[] = [], c = Math.cos(turn), s = Math.sin(turn);
  const add = ([x, y]: Point, h: number): void => { points.push(x * c + h * s, (h * c - x * s) * s + y * c, (h * c - x * s) * c - y * s); };
  heights.forEach((h, row) => { for (const q of outlines[row]) add(q, h); });
  for (let row = 0; row < heights.length - 1; row++) for (let i = 0; i < n; i++) {
    const a = row * n + i, b = row * n + (i + 1) % n;
    triangles.push(a, b, b + n, a, b + n, a + n);
  }
  const last = heights.length - 1, middles = heights.length * n;
  for (const row of [0, last]) add([0, 1].map((j) => outlines[row].reduce((sum, q) => sum + q[j] / n, 0)) as Point, heights[row]);
  for (let i = 0; i < n; i++) triangles.push(middles, (i + 1) % n, i, middles + 1, last * n + i, last * n + (i + 1) % n);
  return { vertProperties: Float32Array.from(points), triVerts: Uint32Array.from(triangles) };
}
const prism = (outline: Point[], heights: number[], turn: number): MeshData => stack(heights.map(() => outline), heights, turn);
const arc = (x: number, y: number, r: number, from: number, to: number, facets: number): Point[] =>
  Array.from({ length: facets + 1 }, (_, i) => { const a = from + (to - from) * i / facets; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
const circle = (facets: number, from = 0): Point[] => arc(0, 0, 40, from, from + 2 * Math.PI, facets).slice(0, -1);
const edge = (outline: Point[], i: number): number => { const [a, b] = [outline[i], outline[(i + 1) % outline.length]]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };

function randomFrom(seed: number): (low: number, high: number) => number {
  return (low, high) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return low + (high - low) * ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('a click on a round wall', () => {
  it.each([['cylinder', 40], ['cup', 40], ['cup-tilted', 40], ['mug', 80]])('gives all of it, wherever it lands: %s', (name, across) => {
    const { mesh, faces: [wall] } = load(name);
    for (const triangle of wall.triangles) {
      const { surface, triangles } = round(mesh, triangle);
      expect(inOrder(triangles)).toEqual(wall.triangles);
      expect(Math.abs(surface.radius * 2 - across)).toBeLessThan(0.1);
    }
  });

  it.each(['twelve-flats', 'narrow-flat', 'pen-holder'])('includes the flat strips on it: %s', (name) => {
    const { mesh, faces } = load(name), [first] = faces;
    const curved = faces.filter((f) => f.type === 'Cylinder' && f.radius === first.radius), strips = name === 'pen-holder' ? [] : faces.filter((f) => f.type === 'Plane' && f.triangles.length === 2);
    expect(strips).toHaveLength({ 'twelve-flats': 12, 'narrow-flat': 1, 'pen-holder': 0 }[name]!);
    const all = inOrder([...curved, ...strips].flatMap((f) => f.triangles));
    for (const triangle of curved.flatMap((f) => f.triangles)) expect(inOrder(round(mesh, triangle).triangles)).toEqual(all);
  });

  it('gives a wide flat on it alone', () => {
    for (const [name, wide] of [['twelve-flats', 12], ['d-shaft', 4]] as const) {
      const { mesh, faces } = load(name);
      const flats = faces.filter((f) => f.type === 'Plane' && f.triangles.length === 2);
      expect(flats).toHaveLength(wide);
      expect(kindsOf(mesh, flats.flatMap((f) => f.triangles))).toEqual(['flat']);
    }
  });

  it('finds a wall of 600 facets and refuses one of 700', () => {
    for (const [facets, kind] of [[600, 'round'], [700, 'refused']] as const) {
      // Its triangles point up and down in turn, so each turns half a facet from the next.
      const mesh = stack([circle(facets), circle(facets, -Math.PI / facets)], [0, 60], 0.4);
      expect(kindsOf(mesh, Array.from({ length: 24 }, (_, i) => Math.floor(i * facets * 2 / 24)))).toEqual([kind]);
    }
  });

  it('takes less than 1 s for the first click on 100,000 triangles, 0.3 s for the next, and 1 s to lay it out', () => {
    const facets = 500, mesh = prism(circle(facets), Array.from({ length: 101 }, (_, i) => i), 0.4);
    const timed = <T>(work: () => T): [number, T] => { const start = performance.now(), result = work(); return [performance.now() - start, result]; };
    const [first, wall] = timed(() => round(mesh, 0));
    // The best of three: a busy machine is not a slow search.
    const later = Math.min(...[20_001, 50_002, 90_003].map((t) => timed(() => round(mesh, t))[0]));
    expect(wall.triangles).toHaveLength(100_000);
    expect(first).toBeLessThan(1000);
    expect(later).toBeLessThan(300);
    expect(timed(() => unrollCylinder(mesh, wall, 0))[0]).toBeLessThan(1000);
  });
});

describe('a click on something else', () => {
  it('is never round on a cone, a ball, a hexagonal bar or inside a cup', () => {
    for (const name of ['cone', 'sphere', 'hex-bar', 'cup']) {
      const { mesh, faces } = load(name);
      const others = faces.slice(name === 'cup' ? 1 : 0).flatMap((f) => f.type === 'Sphere' || f.type === 'Toroid' ? f.triangles.filter((t) => t % 10 === 0) : f.triangles);
      expect(kindsOf(mesh, others), name).not.toContain('round');
    }
  });

  it('is round only where the area fits a cylinder to 0.011 mm and can be laid out', () => {
    let found = 0;
    for (const name of Object.keys(truth)) {
      const { mesh, faces } = load(name);
      for (const { type, triangles } of faces) if (type !== 'Cylinder' && type !== 'Plane') for (let i = 0; i < triangles.length; i += 23) {
        const answer = pickWall(mesh, triangles[i]);
        if (answer.kind !== 'round') continue;
        found++;
        expect(offCylinder(mesh, answer), name).toBeLessThanOrEqual(0.011);
        expect(unrollCylinder(mesh, answer, triangles[i]).region.length, name).toBeGreaterThan(0);
      }
    }
    expect(found).toBeGreaterThan(0);
  });
});

describe('a flat face', () => {
  /** Triangles of flat CAD faces that no longer add the flat piece they added before. */
  const ON_A_WALL: Record<string, number[]> = {
    'narrow-flat': [185, 186],
    'taper-r5': [75, 76, 77, 78, 79, 80], 'taper-r5-steeper': [77, 78, 79, 80, 81, 82, 83, 84],
    'taper-r10': [77, 78, 79, 80, 81, 82, 83, 84], 'taper-r20': [75, 76, 77, 78, 79, 80],
  };
  /** An edge 0.2 mm high, and slivers at the rim of an end, where a click adds a few triangles of the end at most. */
  const TOO_NARROW: Record<string, number[]> = {
    'rounded-slab': [0, 1], 'hole-fillet': [638], 'sphere-belt': [212], 'hex-bar': [6, 13, 20, 31, 33, 34, 37, 40, 44],
    'twelve-flats': [6, 7, 9, 12, 13, 17, 19, 22, 23, 26, 31, 35, 36, 39, 48, 51, 55, 57, 60, 61, 65, 67, 70, 71, 74, 79, 80, 83, 84, 87, 96, 99],
  };

  it('stays flat on every test part, but for strips of a wall and strips too narrow to use', () => {
    for (const name of Object.keys(truth)) {
      const { mesh, faces } = load(name), listed: Record<string, number[]> = { round: [], refused: [], flat: [] };
      for (const { type, triangles } of faces) if (type === 'Plane') for (const t of triangles) listed[pickWall(mesh, t).kind].push(t);
      expect(listed.round, name).toEqual(ON_A_WALL[name] ?? []);
      expect(listed.refused, name).toEqual(TOO_NARROW[name] ?? []);
      for (const t of listed.refused) expect(selectFace(mesh, t).triangles.length, name).toBeLessThan(8);
    }
  });

  it('gives up five slivers of its edge to the wall of a steep cut', () => {
    const { mesh, faces: [wall] } = load('steep-cut');
    const extra = round(mesh, wall.triangles[0]).triangles.filter((t) => !wall.triangles.includes(t));
    expect(extra).toHaveLength(5);
    expect(kindsOf(mesh, extra)).toEqual(['flat']);
  });

  it('stays flat on boxes with rounded edges', () => {
    const random = randomFrom(52);
    let rounds = 0;
    for (let k = 0; k < 30; k++) {
      // Half of them with a few large facets to a corner, about as wide as a side.
      const facets = Math.round(k % 2 ? random(2, 4) : random(5, 24)), r = random(0.5, 20), w = r + random(2.5, 50), d = r + random(2.5, 50), q = Math.PI / 2;
      const outline = [arc(w - r, d - r, r, 0, q, facets), arc(r - w, d - r, r, q, 2 * q, facets), arc(r - w, r - d, r, 2 * q, 3 * q, facets), arc(w - r, r - d, r, 3 * q, 4 * q, facets)].flat();
      const heights = [0, random(5, 40), random(41, 80)], mesh = prism(outline, heights, random(0, 1)), sides = outline.length * 4;
      const flat = (t: number): boolean => t >= sides || Math.floor(t / 2) % outline.length % (facets + 1) === facets;
      const about = `box ${k}: ${w} by ${d}, radius ${r}, ${facets} facets`;
      for (let t = 0; t < triangleCount(mesh); t++) {
        const answer = pickWall(mesh, t);
        // A sliver at the rim of an end adds only a narrow piece of the end today, so it may be refused.
        if (flat(t) && !(t >= sides && answer.kind === 'refused' && selectFace(mesh, t).triangles.length < outline.length / 2)) expect(answer.kind, `${about}, triangle ${t}`).toBe('flat');
        if (answer.kind === 'round') { rounds++; expect(answer.triangles.some(flat), about).toBe(false); }
      }
    }
    expect(rounds).toBeGreaterThan(0);
  });

  it('stays flat on round bars with grip flats, and the bar stays round', () => {
    const random = randomFrom(520);
    for (let k = 0; k < 30; k++) {
      const flats = Math.round(random(1, 8)), wide = random(0.2, 0.43), r = random(6 / (2 * Math.sin(wide / 2)), 60), gap = 2 * Math.PI / flats - wide;
      const facets = Math.ceil(gap / (wide / random(2.5, 8)));
      const outline = Array.from({ length: flats }, (_, i) => arc(0, 0, r, i * (gap + wide), i * (gap + wide) + gap, facets)).flat();
      const mesh = prism(outline, [0, random(6, 80)], random(0, 1)), about = `bar ${k}: radius ${r}, ${flats} flats of ${wide} rad, ${facets} facets`;
      expect(edge(outline, facets), about).toBeGreaterThan(5);
      for (let t = 0; t < outline.length * 2; t++) {
        const answer = pickWall(mesh, t);
        if (Math.floor(t / 2) % (facets + 1) === facets) expect(answer.kind, about).toBe('flat');
        else expect(answer.kind === 'round' && answer.triangles.length, about).toBe(outline.length * 2);
      }
    }
  });

  it('does not make a wall with its bevels, even cut in two by a slot', () => {
    // Every corner of the flat and its bevels lies on one cylinder, and neither half of the flat is most of the area. The slot is left open.
    const outline: Point[] = [...arc(0, 0, 50, -0.355, -0.235, 2), ...arc(0, 0, 50, 0.235, 0.355, 2), [20, 17.4], [20, -17.4]];
    const { vertProperties, triVerts } = prism(outline, [0, 20, 22, 42], 0), slot = 6 * (outline.length + 2);
    const mesh = { vertProperties, triVerts: Uint32Array.from([...triVerts.slice(0, slot), ...triVerts.slice(slot + 6)]) };
    const sides = Array.from({ length: 6 * outline.length - 2 }, (_, t) => t);
    expect(kindsOf(mesh, sides)).not.toContain('round');
    expect(kindsOf(mesh, [4, 5, 4 * outline.length + 2, 4 * outline.length + 3])).toEqual(['flat']);
  });
});
