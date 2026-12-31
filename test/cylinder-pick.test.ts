/**
 * Cylinder picking tests — spec 0046.
 *
 * The parts are FreeCAD exports; `cylinder-fixtures/truth.json` says which
 * triangles FreeCAD made from which CAD face. A pick is right only when it
 * returns exactly the triangles of one cylindrical face, and that face's axis
 * and radius. Everything else must ask for a second click or decline.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import createManifold, { type Manifold } from 'manifold-3d';
import { pickCylinder, type CylinderPick } from '../src/core/cylinder-pick';
import type { Vec3 } from '../src/core/geometry';
import type { MeshData } from '../src/core/mesh';
import { parseStl } from '../src/core/stl';
import { barrel, flats, plain, randomFrom, shortFlats, tangentArcs, type Family } from './cylinder-families';

interface CadFace { type: string; count: number; point?: Vec3; axis?: Vec3; radius?: number }
interface PartFace extends CadFace { first: number }

const fixture = (file: string) => readFileSync(new URL(`./cylinder-fixtures/${file}`, import.meta.url));
const truth = JSON.parse(fixture('truth.json').toString()) as Record<string, CadFace[]>;

function part(name: string): { mesh: MeshData; faces: PartFace[]; walls: PartFace[] } {
  const file = fixture(`${name}.stl`);
  const mesh = parseStl(new Uint8Array(file).buffer);
  let first = 0;
  const faces = truth[name].map((face) => { const at = first; first += face.count; return { ...face, first: at }; });
  expect(mesh.triVerts.length / 3).toBe(first);
  return { mesh, faces, walls: faces.filter((face) => face.type === 'Cylinder') };
}

/** `right`, the status when nothing was selected, or what was wrong with the selection. */
function judge(pick: CylinderPick, face: PartFace): string {
  if (pick.status !== 'selected') return pick.status;
  const { surface, triangles } = pick;
  if (face.type !== 'Cylinder') return `wrong: ${face.type} taken for R${surface.radius}`;
  if (triangles.length !== face.count || triangles.some((t, i) => t !== face.first + i)) return `wrong: ${triangles.length} of ${face.count} triangles`;
  const axis = face.axis!, off = surface.axisPoint.map((c, i) => c - face.point![i]);
  const turn = Math.hypot(...[0, 1, 2].map((i) => surface.axisDir[(i + 1) % 3] * axis[(i + 2) % 3] - surface.axisDir[(i + 2) % 3] * axis[(i + 1) % 3]));
  const height = off[0] * axis[0] + off[1] * axis[1] + off[2] * axis[2];
  const shift = Math.hypot(...off.map((c, i) => c - axis[i] * height));
  if (Math.abs(surface.radius - face.radius!) > 1e-3 || shift > 1e-3 || turn > 1e-4) return `wrong: R${surface.radius}, axis off by ${shift} mm and ${turn} rad`;
  return 'right';
}

function count(face: PartFace, picks: Iterable<CylinderPick>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const pick of picks) { const verdict = judge(pick, face); out[verdict] = (out[verdict] ?? 0) + 1; }
  return out;
}

function* clicks(mesh: MeshData, face: PartFace, step = 1): Generator<CylinderPick> {
  for (let i = 0; i < face.count; i += step) yield pickCylinder(mesh, face.first + i);
}
/** Pairs on one face, `apart` triangles from each other. */
function* pairs(mesh: MeshData, face: PartFace, apart: number, step = 1): Generator<CylinderPick> {
  for (let i = 0; i < face.count; i += step) yield pickCylinder(mesh, face.first + i, face.first + (i + apart) % face.count);
}

/** Every wall of every part, by the number of triangles the export gave it. */
const WALLS: Record<string, number[]> = {
  cylinder: [126],
  // Outside with a tangent fillet at the rim, side hole, bore.
  cup: [176, 98, 168],
  'cup-tilted': [176, 98, 168],
  'cup-coarse': [132, 82, 126],
  'rounded-slab': [20, 20],
  'rounded-corners': [18, 18, 18, 18],
  'hole-fillet': [169, 94],
  'd-shaft': [106, 96],
  oblique: [103],
  'steep-cut': [101],
  oval: [42, 14, 42, 14],
  capsule: [90],
  // The next arc's first facet is within the depth of one wall facet.
  'oval-small': [18, 10, 18, 10],
  'oval-coarse': [18, 10, 18, 10],
};
/** Walls that one click does not prove, and what every second click halfway round answers. */
const UNPROVEN: Record<string, { walls: number[]; second: 'right' | 'none' }> = {
  'capsule-low': { walls: [90], second: 'right' },
  'oval-close': { walls: [38, 28, 38, 28], second: 'none' },
  'narrow-flat': { walls: [124], second: 'none' },
};
/** Bars with flats along them: one click never selects, and two select one whole wall or nothing. */
const BARS: Record<string, number> = { 'hex-bar': 6, 'six-flats': 6, 'twelve-flats': 12 };
const NO_WALLS = ['cone', 'draft', 'sphere', 'sphere-belt', 'barrel', 'barrel-slight', 'ellipse', 'ellipse-near-round', 'spline', 'hexagon', 'box'];

describe('pickCylinder on CAD exports', () => {
  it.each(Object.entries(WALLS))('%s: every triangle of every wall picks that wall', (name, counts) => {
    const { mesh, walls } = part(name);
    expect(walls.map((wall) => count(wall, clicks(mesh, wall)))).toEqual(counts.map((right) => ({ right })));
  });

  it.each(Object.entries(WALLS))('%s: a second click on the wall changes nothing', (name) => {
    const { mesh, walls } = part(name);
    for (const wall of walls) expect(pickCylinder(mesh, wall.first, wall.first + (wall.count >> 1))).toEqual(pickCylinder(mesh, wall.first));
  });

  it.each(Object.entries(UNPROVEN))('%s: asks for a second click', (name, { walls: counts, second }) => {
    const { mesh, walls } = part(name);
    expect(walls.map((wall) => count(wall, clicks(mesh, wall)))).toEqual(counts.map((asked) => ({ 'second-click': asked })));
    expect(walls.map((wall) => count(wall, pairs(mesh, wall, wall.count >> 1)))).toEqual(counts.map((all) => ({ [second]: all })));
  });

  it.each(Object.entries(BARS))('%s: never takes the flats for the wall', (name, bars) => {
    const { mesh, walls } = part(name);
    expect(walls).toHaveLength(bars);
    for (const wall of walls) {
      expect(count(wall, clicks(mesh, wall))).toEqual({ 'second-click': wall.count });
      const seen = count(wall, pairs(mesh, wall, wall.count >> 1));
      expect((seen.right ?? 0) + (seen.none ?? 0)).toBe(wall.count);
      expect(seen.right).toBeGreaterThan(0);
    }
  });

  // The hole through the boss leaves its fillet at a slant: no two facets there are equally wide.
  it('boss: selects the outside, and asks about the short slanted hole', () => {
    const { mesh, walls } = part('boss');
    expect(walls.map((wall) => count(wall, clicks(mesh, wall)))).toEqual([{ right: 224 }, { 'second-click': 110 }]);
    expect(count(walls[1], pairs(mesh, walls[1], 55))).toEqual({ none: 110 });
  });

  // The long curved faces are sampled; every flat triangle is clicked.
  it.each([...Object.keys(WALLS), ...Object.keys(UNPROVEN), ...Object.keys(BARS), 'boss', ...NO_WALLS])('%s: nothing else is ever taken for a wall', (name) => {
    const { mesh, faces } = part(name);
    for (const face of faces.filter(({ type }) => type !== 'Cylinder')) {
      const step = face.type === 'Plane' ? 1 : Math.ceil(face.count / 150);
      const seen = { ...count(face, clicks(mesh, face, step)), ...count(face, pairs(mesh, face, 1, step)), ...count(face, pairs(mesh, face, 5, step)) };
      expect(Object.keys(seen).filter((verdict) => verdict.startsWith('wrong')), face.type).toEqual([]);
    }
  });

  it('leaves flat faces to the flat picker', () => {
    for (const name of ['box', 'hexagon', 'cylinder', 'cup', 'cup-tilted']) {
      const { mesh, faces } = part(name);
      for (const face of faces.filter(({ type }) => type === 'Plane')) expect(count(face, clicks(mesh, face)), name).toEqual({ none: face.count });
    }
  });

  it('declines two clicks on different surfaces', () => {
    const { mesh, walls: [outside, hole, bore], faces } = part('cup');
    const fillet = faces.find(({ type }) => type === 'Toroid')!;
    for (const other of [hole, bore, fillet]) for (let i = 0; i < outside.count; i += 11) {
      expect(pickCylinder(mesh, outside.first + i, other.first + i % other.count)).toEqual({ status: 'none' });
    }
  });

  it('rejects a triangle that is not in the mesh', () => {
    const { mesh } = part('box');
    for (const index of [-1, 12, 0.5]) expect(() => pickCylinder(mesh, index)).toThrow('Invalid face index');
    expect(() => pickCylinder(mesh, 0, 12)).toThrow('Invalid face index');
  });
});

/**
 * Parts nobody chose: random radii, facet counts, flats, arcs and bulges. A wrong
 * surface is never allowed; asking is, so how often a wall asks is asserted too.
 */
describe('pickCylinder on random parts', () => {
  const PARTS = 250, CLICKS = 4;
  /** Click every kind of face; returns the share of wall clicks that selected the wall. */
  function selectedShare(make: (random: () => number) => Family, firstSeed: number): number {
    const wrong: string[] = [];
    let right = 0, asked = 0;
    for (let seed = firstSeed; seed < firstSeed + PARTS; seed++) {
      const { mesh, faceOf, walls, note } = make(randomFrom(seed)), random = randomFrom(~seed);
      const trianglesOf = new Map<number, number[]>();
      faceOf.forEach((face, i) => { const own = trianglesOf.get(face); if (own) own.push(i); else trianglesOf.set(face, [i]); });
      for (const [face, own] of trianglesOf) for (let i = 0; i < CLICKS; i++) {
        const [first, second] = [random(), random()].map((x) => own[Math.floor(x * own.length)]);
        for (const pick of [pickCylinder(mesh, first), pickCylinder(mesh, first, second)]) {
          const radius = walls.get(face);
          if (pick.status !== 'selected') { if (radius) asked++; continue; }
          const { triangles, surface } = pick;
          if (radius && Math.abs(surface.radius / radius - 1) < 1e-3 && triangles.length === own.length && triangles.every((t, k) => t === own[k])) right++;
          else wrong.push(`seed ${seed}, face ${face}, triangles ${first} and ${second}: ${note}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    return right / Math.max(1, right + asked);
  }

  it('plain walls: always selected', () => { expect(selectedShare(plain, 1000)).toBe(1); });
  it('flats along the wall', () => { expect(selectedShare(flats, 2000)).toBeGreaterThan(0.1); });
  it('flats part of the way along', () => { expect(selectedShare(shortFlats, 3000)).toBeGreaterThan(0.1); });
  it('tangent arcs, down to 2% apart in radius', () => { expect(selectedShare(tangentArcs, 4000)).toBeGreaterThan(0.3); });
  it('barrels: never selected', () => { expect(selectedShare(barrel, 5000)).toBe(0); });
});

/** A hole cut into the mesh leaves corners on the flat facets, inside the true surface. */
describe('pickCylinder on walls cut after meshing', async () => {
  const wasm = await createManifold(); wasm.setup();
  const drill = (radius: number, z: number) => wasm.Manifold.cylinder(60, radius, radius, 40).rotate([0, 90, 0]).translate([0, 0, z]);
  const toMesh = (solid: Manifold): MeshData => { const { vertProperties, triVerts } = solid.getMesh(); return { vertProperties, triVerts }; };
  /** Triangles standing on the outside of a radius-20 wall round Z, below `top`. */
  function outside({ vertProperties: p, triVerts }: MeshData, top: number): number[] {
    return Array.from({ length: triVerts.length / 3 }, (_, i) => i).filter((i) => {
      const [a, b, c] = [0, 1, 2].map((j) => Array.from(p.subarray(triVerts[i * 3 + j] * 3, triVerts[i * 3 + j] * 3 + 3)));
      const u = b.map((x, k) => x - a[k]), v = c.map((x, k) => x - a[k]);
      const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const middle = [a[0] + b[0] + c[0], a[1] + b[1] + c[1]];
      const facing = (normal[0] * middle[0] + normal[1] * middle[1]) / Math.hypot(...normal) / Math.hypot(...middle);
      return facing > 0.98 && Math.hypot(...middle) > 3 * 19.8 && Math.min(a[2], b[2], c[2]) < top;
    });
  }

  it('includes the facets round the hole', () => {
    const mesh = toMesh(wasm.Manifold.cylinder(50, 20, 20, 64).subtract(drill(4, 25)));
    const wall = outside(mesh, 49);
    expect(wall.length).toBeGreaterThan(128);
    for (const i of wall) expect(pickCylinder(mesh, i)).toMatchObject({ status: 'selected', triangles: wall });
  });

  it('asks rather than return the wall without its cut facets', () => {
    const { mesh } = part('cup');
    const cup = new wasm.Manifold(new wasm.Mesh({ numProp: 3, ...mesh }));
    const cut = toMesh(cup.subtract(drill(3, 33)));
    const wall = outside(cut, 48.7);
    expect(wall.length).toBeGreaterThan(176);
    for (const i of wall) expect(pickCylinder(cut, i), String(i)).toEqual({ status: 'second-click' });
  });
});
