/**
 * Cylinder picking tests — spec 0046.
 *
 * The parts are FreeCAD exports; `cylinder-fixtures/truth.json` says which
 * triangles FreeCAD made from which CAD face. A pick is right only when it
 * returns exactly the triangles of one cylindrical face, and that face's axis
 * and radius.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import createManifold, { type Manifold } from 'manifold-3d';
import { pickCylinder, type CylinderPick } from '../src/core/cylinder-pick';
import type { Vec3 } from '../src/core/geometry';
import type { MeshData } from '../src/core/mesh';
import { parseStl } from '../src/core/stl';
import { barrel, cutAfterMeshing, flats, plain, randomFrom, shortFlats, tangentArcs, taperedFlat, type Family } from './cylinder-families';

interface CadFace { type: string; count: number; point?: Vec3; axis?: Vec3; radius?: number }
interface PartFace extends CadFace { first: number }
interface Part { mesh: MeshData; faces: PartFace[]; walls: PartFace[] }

const fixture = (file: string) => readFileSync(new URL(`./cylinder-fixtures/${file}`, import.meta.url));
const truth = JSON.parse(fixture('truth.json').toString()) as Record<string, CadFace[]>;

function part(name: string): Part {
  const file = fixture(`${name}.stl`);
  const mesh = parseStl(new Uint8Array(file).buffer);
  let first = 0;
  const faces = truth[name].map((face) => { const at = first; first += face.count; return { ...face, first: at }; });
  expect(mesh.triVerts.length / 3).toBe(first);
  return { mesh, faces, walls: faces.filter((face) => face.type === 'Cylinder') };
}

/** `right`, `none`, or what was wrong with the pick. */
function judge(pick: CylinderPick | null, face: PartFace, precision = 1e-3): string {
  if (!pick) return 'none';
  const { surface, triangles } = pick;
  if (face.type !== 'Cylinder') return `wrong: ${face.type} taken for R${surface.radius}`;
  if (triangles.length !== face.count || triangles.some((t, i) => t !== face.first + i)) return `wrong: ${triangles.length} of ${face.count} triangles`;
  const axis = face.axis!, off = surface.axisPoint.map((c, i) => c - face.point![i]);
  const turn = Math.hypot(...[0, 1, 2].map((i) => surface.axisDir[(i + 1) % 3] * axis[(i + 2) % 3] - surface.axisDir[(i + 2) % 3] * axis[(i + 1) % 3]));
  const height = off[0] * axis[0] + off[1] * axis[1] + off[2] * axis[2];
  const shift = Math.hypot(...off.map((c, i) => c - axis[i] * height));
  if (Math.abs(surface.radius - face.radius!) > precision || shift > precision || turn > precision / 10) return `wrong: R${surface.radius}, axis off by ${shift} mm and ${turn} rad`;
  return 'right';
}

/** What clicking the triangles of a face gives, by how often. */
function clicked(mesh: MeshData, face: PartFace, { step = 1, precision = 1e-3 } = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = 0; i < face.count; i += step) {
    const verdict = judge(pickCylinder(mesh, face.first + i), face, precision);
    out[verdict] = (out[verdict] ?? 0) + 1;
  }
  return out;
}

/** Every wall of every part, by the number of triangles the export gave it. */
const WALLS: Record<string, number[]> = {
  cylinder: [126],
  // Outside with a tangent fillet at the rim, side hole, bore.
  cup: [176, 98, 168],
  'cup-tilted': [176, 98, 168],
  // Outside with a handle and filleted rims, inside.
  mug: [198, 120],
  'keyed-shaft': [80],
  'rounded-slab': [20, 20],
  'rounded-corners': [18, 18, 18, 18],
  'hole-fillet': [169, 94],
  'd-shaft': [106, 96],
  oblique: [103],
  'steep-cut': [101],
  oval: [42, 14, 42, 14],
  capsule: [90],
};
/** Walls the mesh does not prove: a flat hardly deeper than a facet, low bands between spheres, no more than four columns. */
const DECLINED = ['taper-r5', 'taper-r5-steeper', 'taper-r10', 'taper-r20', 'narrow-flat', 'capsule-low', 'hex-bar', 'six-flats', 'twelve-flats'];
/** The larger wall is picked; a smaller one may not be. */
const LARGER = { 'cup-coarse': 132, boss: 224, 'pen-holder': 354 };
/** Tangent arcs whose facets stray further than the first facet of the next arc: at least the tighter ones are picked. */
const ARCS = ['oval-small', 'oval-coarse', 'oval-close'];
const NO_WALLS = ['cone', 'draft', 'sphere', 'sphere-belt', 'barrel', 'barrel-slight', 'ellipse', 'ellipse-near-round', 'spline', 'hexagon', 'box'];

describe('pickCylinder on CAD exports', () => {
  it.each(Object.entries(WALLS))('%s: every triangle of every wall picks that wall', (name, counts) => {
    const { mesh, walls } = part(name);
    expect(walls.map((wall) => clicked(mesh, wall))).toEqual(counts.map((right) => ({ right })));
  });

  it.each(Object.entries(LARGER))('%s: the largest wall is picked, and the others whole or not at all', (name, right) => {
    const { mesh, walls } = part(name);
    expect(clicked(mesh, walls.find(({ count }) => count === right)!)).toEqual({ right });
    for (const wall of walls) expect(['right', 'none']).toEqual(expect.arrayContaining(Object.keys(clicked(mesh, wall))));
  });

  it.each(DECLINED)('%s: declines', (name) => {
    const { mesh, walls } = part(name);
    expect(walls.length).toBeGreaterThan(0);
    for (const wall of walls) expect(clicked(mesh, wall)).toEqual({ none: wall.count });
  });

  it.each(ARCS)('%s: picks whole arcs or none', (name) => {
    const { mesh, walls } = part(name);
    const seen = walls.map((wall) => Object.keys(clicked(mesh, wall)));
    expect(['right', 'none']).toEqual(expect.arrayContaining(seen.flat()));
    expect(seen.filter(([verdict]) => verdict === 'right').length).toBeGreaterThan(1);
  });

  // The long curved faces are sampled; every flat triangle is clicked.
  it.each([...Object.keys(WALLS), ...Object.keys(LARGER), ...DECLINED, ...ARCS, ...NO_WALLS])('%s: nothing else is ever taken for a wall', (name) => {
    const { mesh, faces } = part(name);
    for (const face of faces.filter(({ type }) => type !== 'Cylinder')) {
      const step = face.type === 'Plane' ? 1 : Math.ceil(face.count / 150);
      expect(Object.keys(clicked(mesh, face, { step })), face.type).toEqual(['none']);
    }
  });

  // OpenSCAD writes 6 significant digits.
  it('still finds the wall when the file holds only 6 digits', () => {
    const { mesh, walls } = part('cup-tilted');
    const rounded = { ...mesh, vertProperties: mesh.vertProperties.map((c) => Number(c.toPrecision(6))) };
    for (const wall of walls) expect(clicked(rounded, wall, { precision: 5e-3 })).toEqual({ right: wall.count });
  });

  it('rejects a triangle that is not in the mesh', () => {
    const { mesh } = part('box');
    for (const index of [-1, 12, 0.5]) expect(() => pickCylinder(mesh, index)).toThrow('Invalid face index');
  });
});

const cornersOf = ({ vertProperties: p, triVerts }: MeshData, triangle: number): Vec3[] =>
  [0, 1, 2].map((j) => { const v = triVerts[triangle * 3 + j] * 3; return [p[v], p[v + 1], p[v + 2]]; });
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const crossed = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const areaOf = (mesh: MeshData, triangle: number): number => { const [a, b, c] = cornersOf(mesh, triangle); return Math.hypot(...crossed(minus(b, a), minus(c, a))) / 2; };

/** How far a triangle's edges run from the picked surface: inwards at most, and outwards at most. */
function strays(mesh: MeshData, triangle: number, { surface }: CylinderPick): { inside: number; outside: number } {
  const corners = cornersOf(mesh, triangle);
  let inside = 0, outside = 0;
  corners.forEach((a, j) => {
    const b = corners[(j + 1) % 3];
    for (let s = 0; s <= 8; s++) {
      const at = a.map((c, k) => c + (b[k] - c) * s / 8) as Vec3;
      const off = Math.hypot(...crossed(minus(at, surface.axisPoint), surface.axisDir)) - surface.radius;
      inside = Math.max(inside, -off); outside = Math.max(outside, off);
    }
  });
  return { inside, outside };
}

/** The triangles of every face. */
function facesOf({ faceOf }: Family): Map<number, number[]> {
  const out = new Map<number, number[]>();
  faceOf.forEach((face, i) => { const own = out.get(face); if (own) own.push(i); else out.set(face, [i]); });
  return out;
}

/**
 * Parts nobody chose: random radii, facet counts, flats, arcs and bulges. A
 * mesh cannot show a flat shallower than its own facets, so a pick is wrong
 * when it leaves out part of a wall, or holds a triangle further off the
 * surface than that wall's own facets are.
 */
describe('pickCylinder on random parts', () => {
  const PARTS = 120, CLICKS = 4;

  function fault(family: Family, faces: Map<number, number[]>, triangle: number, pick: CylinderPick): string | null {
    const { mesh, faceOf, walls } = family, picked = new Set(pick.triangles);
    if (!picked.has(triangle)) return 'not the triangle clicked';
    const own = [...new Set(pick.triangles.map((t) => faceOf[t]))].filter((face) => Math.abs(pick.surface.radius / (walls.get(face) ?? 0) - 1) < 1e-3);
    if (!own.length) return `no wall has R${pick.surface.radius}`;
    if (own.some((face) => faces.get(face)!.some((t) => !picked.has(t)))) return 'only part of a wall';
    const allowed = Math.max(...own.flatMap((face) => faces.get(face)!.map((t) => strays(mesh, t, pick).inside)));
    const worst = pick.triangles.map((t) => strays(mesh, t, pick)).find(({ inside, outside }) => inside > allowed * 1.11 + 1e-4 || outside > 2e-4);
    return worst ? `holds a triangle ${Math.max(worst.inside, worst.outside)} mm off, facets ${allowed} mm` : null;
  }

  /** Click every kind of face; returns the share of wall clicks that picked the wall. */
  function pickedShare(make: (random: () => number) => Family, firstSeed: number): number {
    const wrong: string[] = [];
    let right = 0, declined = 0;
    for (let seed = firstSeed; seed < firstSeed + PARTS; seed++) {
      const family = make(randomFrom(seed)), random = randomFrom(~seed), faces = facesOf(family);
      for (const [face, own] of faces) for (let i = 0; i < CLICKS; i++) {
        const triangle = own[Math.floor(random() * own.length)], pick = pickCylinder(family.mesh, triangle);
        if (family.walls.has(face)) { if (pick) right++; else declined++; }
        const reason = pick && fault(family, faces, triangle, pick);
        if (reason) wrong.push(`seed ${seed}, triangle ${triangle}: ${reason}; ${family.note}`);
      }
    }
    expect(wrong).toEqual([]);
    return right / Math.max(1, right + declined);
  }

  it('plain walls: always picked', () => { expect(pickedShare(plain, 1000)).toBe(1); });
  it('flats along the wall', () => { expect(pickedShare(flats, 2000)).toBeGreaterThan(0.1); });
  it('flats leaning towards the axis', () => { expect(pickedShare(taperedFlat, 6000)).toBeGreaterThan(0.1); });
  it('flats part of the way along', () => { expect(pickedShare(shortFlats, 3000)).toBeGreaterThan(0.1); });
  it('tangent arcs, down to 2% apart in radius', () => { expect(pickedShare(tangentArcs, 4000)).toBeGreaterThan(0.1); });
  it('barrels: never picked', () => { expect(pickedShare(barrel, 5000)).toBe(0); });
});

/** What OpenSCAD writes: a hole cut into the mesh leaves corners on the flat facets, inside the true surface. */
describe('pickCylinder on walls cut after meshing', async () => {
  const wasm = await createManifold(); wasm.setup();
  const drill = (radius: number, z: number) => wasm.Manifold.cylinder(60, radius, radius, 40).rotate([0, 90, 0]).translate([0, 0, z]);
  const toMesh = (solid: Manifold): MeshData => { const { vertProperties, triVerts } = solid.getMesh(); return { vertProperties, triVerts }; };
  const tube = (sides: number) => toMesh(wasm.Manifold.cylinder(50, 20, 20, sides));
  /** Triangles standing on the outside of a radius-20 wall round Z, below `top`. */
  function outside(mesh: MeshData, top: number): number[] {
    return Array.from({ length: mesh.triVerts.length / 3 }, (_, i) => i).filter((i) => {
      const [a, b, c] = cornersOf(mesh, i), normal = crossed(minus(b, a), minus(c, a));
      const middle = [a[0] + b[0] + c[0], a[1] + b[1] + c[1]];
      const facing = (normal[0] * middle[0] + normal[1] * middle[1]) / Math.hypot(...normal) / Math.hypot(...middle);
      return facing > 0.98 && Math.hypot(...middle) > 3 * 19.8 && Math.min(a[2], b[2], c[2]) < top;
    });
  }

  it('includes the facets round the hole', () => {
    const mesh = toMesh(wasm.Manifold.cylinder(50, 20, 20, 64).subtract(drill(4, 25)));
    const wall = outside(mesh, 49);
    expect(wall.length).toBeGreaterThan(128);
    for (const i of wall) expect(pickCylinder(mesh, i)?.triangles).toEqual(wall);
  });

  it('never returns the wall of a CAD export without its cut facets', () => {
    const { mesh } = part('cup');
    const cup = new wasm.Manifold(new wasm.Mesh({ numProp: 3, ...mesh }));
    const cut = toMesh(cup.subtract(drill(3, 33)));
    const wall = outside(cut, 48.7);
    expect(wall.length).toBeGreaterThan(176);
    for (const i of wall) expect([undefined, wall]).toContainEqual(pickCylinder(cut, i)?.triangles);
  });

  it('takes a prism with 13 sides for a wall, and one with 12 for a prism', () => {
    const [round, prism] = [tube(13), tube(12)];
    for (const i of outside(round, 49)) expect(pickCylinder(round, i)?.triangles).toHaveLength(26);
    for (let i = 0; i < prism.triVerts.length / 3; i++) expect(pickCylinder(prism, i)).toBeNull();
  });

  // A cut can leave hairline triangles that face any way; one may land on either side of the outline.
  it('random tubes with holes, slots, flats, slants and notches: whole walls or none', () => {
    const wrong: string[] = [];
    let right = 0, declined = 0;
    for (let seed = 7000; seed < 7120; seed++) {
      const family = cutAfterMeshing(wasm, randomFrom(seed)), random = randomFrom(~seed), faces = facesOf(family), { mesh, faceOf, walls, note } = family;
      for (let i = 0; i < 12; i++) {
        const triangle = Math.floor(random() * faceOf.length), radius = walls.get(faceOf[triangle]), pick = pickCylinder(mesh, triangle);
        if (radius === undefined) continue;
        if (!pick) { declined++; continue; }
        right++;
        const own = faces.get(faceOf[triangle])!, inPick = new Set(pick.triangles), inWall = new Set(own);
        const sum = (list: number[]) => list.reduce((total, t) => total + areaOf(mesh, t), 0);
        const off = sum([...own.filter((t) => !inPick.has(t)), ...pick.triangles.filter((t) => !inWall.has(t))]) / sum(own);
        if (off > 0.003 || Math.abs(pick.surface.radius / radius - 1) > 2e-3) wrong.push(`seed ${seed}, triangle ${triangle}: R${pick.surface.radius}, ${off} of the area; ${note}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(right / (right + declined)).toBeGreaterThan(0.6);
  });
});
