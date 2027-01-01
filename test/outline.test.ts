/**
 * Outline band tests — spec 0026, the cluster formulation.
 *
 * AC1  default is invisible: `outline: null` and `width: 0` are byte-identical
 * AC2  outer: the band's footprint is `11² − 10²`, the body is untouched
 * AC3  inner: the body is `9²`, the band `10² − 9²`, and they abut exactly
 * AC4  both: the band is `11² − 9²`, the body `9²`, the outer edge is at +0.5
 * AC5  holes keep their rims: an outer band is two shells, the outer rim plus the hole rim
 * AC6  depth is the cluster's own, with no field of its own
 * AC7  curves keep a constant width (the Hausdorff-style probe spec 0005 AC5 uses)
 * AC8  clipping follows the body's direction rule on a tapered part
 * AC9  pockets include the band, so the source loses the sum of the volumes
 * AC10 edge choice is respected: three exports, three measured bodies
 * AC11 degenerate widths are reported by name, never thrown
 * AC13 one shape: two abutting groups export ONE band, and no point sits on the seam
 * AC14 the interior seam is never narrowed, and band + bodies still tile the union
 * AC15 clustering is geometric and transitive
 * AC16 disagreement is refused by name, and the bodies export unchanged
 */

import { describe, it, expect } from 'vitest';
import createManifold from 'manifold-3d';
import { clipArtwork, cutPockets, edgeCounts, outlineClusters, outlineErases, planOutlines } from '../src/core/geometry';
import { createGroup, defaultPlacement, flattenGroups } from '../src/core/groups';
import { applyColor, extendOutlines } from '../src/core/group-colors';
import { mergeSlot } from '../src/core/filaments';
import { write3mf } from '../src/core/threemf';
import { generateBodies } from '../src/core/workspace';
import type { FaceWork } from '../src/core/workspace';
import type { ExportGroup, Group, Outline } from '../src/core/groups';
import { signedVolume } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';
import { FRAME as frame, FACE as face, rectangle as rect } from './fixtures';

const wasm = await createManifold(); wasm.setup();

const boxSolid = wasm.Manifold.cube([20, 20, 10], true).translate([0, 0, -5]);
const toMesh = (solid: typeof boxSolid): MeshData => {
  const mesh = solid.getMesh();
  return { vertProperties: new Float32Array(mesh.vertProperties), triVerts: new Uint32Array(mesh.triVerts) };
};
const box = toMesh(boxSolid);

/** A group whose objects are plain rectangles, so every test builds known sections. */
function makeGroup(name: string, contours: number[][][], outline: Outline | null, depth = -1): Group {
  const group = createGroup(name, [], '#ff0000');
  group.depth = depth;
  group.direction = depth < 0 ? 'inward' : 'outward';
  group.objects = [{
    name, color: '#ff0000', contours: contours as [number, number][][],
    regions: [contours as [number, number][][]],
    fillRule: 'evenodd', direction: group.direction, depth: Math.abs(depth),
    group: null, bounds: { min: [-10, -10], max: [10, 10] },
  }];
  group.outline = outline;
  return group;
}

/** The flattened export entries for a list of groups, at identity placement. */
const flatOf = (groups: Group[]): ExportGroup[] => flattenGroups(groups);

const outline = (edges: 'outer' | 'inner' | 'both', width = 0.5): Outline =>
  ({ width, color: '#ffffff', edges });

/** Volumes of every planned body after clipping, in order, plus the notes. */
async function generate(groups: Group[]): Promise<{ names: string[]; volumes: (number | null)[]; notes: string[] }> {
  const plan = planOutlines(flatOf(groups));
  const names: string[] = [];
  const volumes: (number | null)[] = [];
  for (const art of plan.bodies) {
    names.push(art.name);
    const mesh = await clipArtwork(box, frame, face, art);
    volumes.push(mesh ? Math.abs(signedVolume(mesh)) : null);
  }
  return { names, volumes, notes: plan.notes };
}

describe('0029 — partial outline colour selections', () => {
  it('offers the whole transitive shape, leaves distant groups alone and never adds an outline', async () => {
    const a = makeGroup('A', [rect(-8, -2, -4, 2)], outline('outer'));
    const b = makeGroup('B', [rect(-4, -2, 0, 2)], outline('outer'));
    const c = makeGroup('C', [rect(0, -2, 4, 2)], outline('outer'));
    const d = makeGroup('D', [rect(6, -2, 8, 2)], null);
    const groups = [a, b, c, d];
    const palette = { faces: [{ groups }], slots: [], sourceSlot: 1 };
    const clusters = outlineClusters(flatOf(groups)).map((cluster) => cluster.map((art) => art.group));
    const declined = extendOutlines([a], clusters, () => false);
    applyColor(palette, declined, 'outline', '#000080', () => {});
    expect((await generate(groups)).notes[0]).toContain('A has outline colour #000080 but B has #ffffff');
    const accepted = extendOutlines([a, d], clusters, (selected, others) => {
      expect(selected).toEqual([a]);
      expect(others).toEqual([b, c]);
      return true;
    });
    expect(applyColor(palette, accepted, 'outline', '#000080', () => {}).skipped).toEqual([d]);
    expect(d.outline).toBeNull();
    const built = await generate(groups);
    expect(built.notes).toEqual([]);
    expect(built.names).toEqual(['A', 'A outline', 'B', 'C', 'D']);
    expect(built.volumes[1]).toBeGreaterThan(0);
  });
});

// ─── AC1 — the default is invisible ───────────────────────────────────────────

describe('AC1 — no outline is byte-identical', () => {
  it('null, absent and width 0 all produce the same mesh as a group with no field set', async () => {
    const base = makeGroup('A', [rect(-5, -5, 5, 5)], null);
    const zero = makeGroup('B', [rect(-5, -5, 5, 5)], { width: 0, color: '#ffffff', edges: 'outer' });
    const planNull = planOutlines(flatOf([base]));
    const planZero = planOutlines(flatOf([zero]));
    expect(planNull.bodies.map((art) => art.name)).toEqual(['A']);
    expect(planZero.bodies).toHaveLength(1);
    const meshNull = await clipArtwork(box, frame, face, planNull.bodies[0]!);
    const meshZero = await clipArtwork(box, frame, face, planZero.bodies[0]!);
    expect([...meshNull!.vertProperties]).toEqual([...meshZero!.vertProperties]);
    expect([...meshNull!.triVerts]).toEqual([...meshZero!.triVerts]);
    // And the same as a group whose outline was never set at all.
    const plain = makeGroup('C', [rect(-5, -5, 5, 5)], null);
    const meshPlain = await clipArtwork(box, frame, face, flatOf([plain])[0]!);
    expect([...meshPlain!.vertProperties]).toEqual([...meshNull!.vertProperties]);
  });
});

// ─── AC2/AC3/AC4/AC10 — the three edge choices on a 10×10 shape ──────────────

describe('AC2/3/4/10 — edge choices around one 10×10 group', () => {

  it('outer adds a band of 11² − 10² and leaves the body byte-identical', async () => {
    const bare = makeGroup('A', [rect(-5, -5, 5, 5)], null);
    const bareMesh = await clipArtwork(box, frame, face, flatOf([bare])[0]!);
    const { names, volumes } = await generate([makeGroup('A', [rect(-5, -5, 5, 5)], outline('outer'))]);
    expect(names).toEqual(['A', 'A outline']);
    expect(volumes[0]).toBeCloseTo(100, 1);
    expect(volumes[1]).toBeGreaterThan(21 - 0.3);
    expect(volumes[1]).toBeLessThan(21 + 0.3);
    // AC2's byte-identical body: `outer` is purely additive.
    const outlinedBody = planOutlines(flatOf([makeGroup('A', [rect(-5, -5, 5, 5)], outline('outer'))])).bodies[0]!;
    const bodyMesh = await clipArtwork(box, frame, face, outlinedBody);
    expect([...bodyMesh!.vertProperties]).toEqual([...bareMesh!.vertProperties]);
    expect([...bodyMesh!.triVerts]).toEqual([...bareMesh!.triVerts]);
  });

  it("inner shrinks the body to 9² and cuts a 19 mm² band out of its rim", async () => {
    const { names, volumes } = await generate([makeGroup('A', [rect(-5, -5, 5, 5)], outline('inner'))]);
    expect(names).toEqual(['A', 'A outline']);
    expect(volumes[0]).toBeGreaterThan(81 - 0.3);
    expect(volumes[0]).toBeLessThan(81 + 0.3);
    expect(volumes[1]).toBeGreaterThan(19 - 0.3);
    expect(volumes[1]).toBeLessThan(19 + 0.3);
  });

  it("both straddles: the band is 11² − 9² and the body is the inner rule's 9²", async () => {
    const { names, volumes } = await generate([makeGroup('A', [rect(-5, -5, 5, 5)], outline('both'))]);
    expect(names).toEqual(['A', 'A outline']);
    expect(volumes[0]).toBeGreaterThan(81 - 0.3);
    expect(volumes[0]).toBeLessThan(81 + 0.3);
    expect(volumes[1]).toBeGreaterThan(40 - 0.4);
    expect(volumes[1]).toBeLessThan(40 + 0.4);
  });
});

// ─── AC5 — holes keep their rims ──────────────────────────────────────────────

describe('AC5 — a hole is an edge too', () => {
  it('an outer band on a ring is two shells whose areas sum to the two rims', async () => {
    const ring = makeGroup('ring', [rect(-5, -5, 5, 5), rect(-2, -2, 2, 2)], outline('outer'));
    const plan = planOutlines(flatOf([ring]));
    const band = plan.bodies.find((art) => art.outlineBand)!;
    const mesh = await clipArtwork(box, frame, face, band);
    expect(mesh).not.toBeNull();
    const area = Math.abs(signedVolume(mesh!)); // depth 1
    // outer rim 11² − 10² plus hole rim 4² − 3², both with rounded corners.
    expect(area).toBeGreaterThan(21 + 7 - 0.5);
    expect(area).toBeLessThan(21 + 7 + 0.5);
    // Two shells: the band's contours carry the outer perimeter and the hole rim.
    const polygons = band.prepared!;
    const areas = polygons.map((ring2) => Math.abs(shoelace(ring2 as [number, number][])));
    const filled = areas.filter((value) => value > 1);
    expect(filled.length).toBeGreaterThanOrEqual(2);
  });
});

/** |area| of one contour, so a test can tell an outer ring from a hole rim. */
function shoelace(points: [number, number][]): number {
  let sum = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    sum += points[j][0] * points[i][1] - points[i][0] * points[j][1];
  }
  return sum / 2;
}

// ─── AC6 — the band has no depth of its own ───────────────────────────────────

describe('AC6 — depth is the cluster\'s', () => {
  it('an inward band bottoms at the group depth and an outward band tops at it', async () => {
    const inward = makeGroup('A', [rect(-5, -5, 5, 5)], outline('outer'), -1);
    const inwardBand = planOutlines(flatOf([inward])).bodies.find((art) => art.outlineBand)!;
    const inwardMesh = await clipArtwork(box, frame, face, inwardBand);
    expect(lowest(inwardMesh!)).toBeGreaterThan(-1 - 0.01);
    expect(lowest(inwardMesh!)).toBeLessThan(-1 + 0.01);

    const outward = makeGroup('B', [rect(-5, -5, 5, 5)], outline('outer'), 1);
    const outwardBand = planOutlines(flatOf([outward])).bodies.find((art) => art.outlineBand)!;
    const outwardMesh = await clipArtwork(box, frame, face, outwardBand);
    expect(highest(outwardMesh!)).toBeGreaterThan(1 - 0.01);
    expect(highest(outwardMesh!)).toBeLessThan(1 + 0.01);
  });
});

const lowest = (mesh: MeshData): number => {
  let min = Infinity;
  for (let i = 2; i < mesh.vertProperties.length; i += 3) min = Math.min(min, mesh.vertProperties[i]!);
  return min;
};
const highest = (mesh: MeshData): number => {
  let max = -Infinity;
  for (let i = 2; i < mesh.vertProperties.length; i += 3) max = Math.max(max, mesh.vertProperties[i]!);
  return max;
};

// ─── AC7 — constant width on a curve ───────────────────────────────────────────

describe('AC7 — a round shape keeps a constant band width', () => {
  it('every outer-band vertex sits 0.5 mm outside the radius-5 circle', async () => {
    const circle: [number, number][] = Array.from({ length: 128 }, (_, i) => {
      const angle = (i / 128) * Math.PI * 2;
      return [Math.cos(angle) * 5, Math.sin(angle) * 5];
    });
    const group = makeGroup('disc', [[...circle]], outline('outer'));
    const band = planOutlines(flatOf([group])).bodies.find((art) => art.outlineBand)!;
    const mesh = await clipArtwork(box, frame, face, band);
    expect(mesh).not.toBeNull();
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < mesh!.vertProperties.length; i += 3) {
      if (Math.abs(mesh!.vertProperties[i + 2]! - 0) > 1e-4) continue; // top face only
      const radius = Math.hypot(mesh!.vertProperties[i]!, mesh!.vertProperties[i + 1]!);
      if (radius < 4.9) continue; // the top face also has the body's own vertices
      min = Math.min(min, radius);
      max = Math.max(max, radius);
    }
    // The band's inner rim is the circle itself and its outer rim is 0.5 further
    // out, at every sampled angle: that is the constant width AC7 asks for.
    expect(min).toBeGreaterThan(5 - 0.02);
    expect(min).toBeLessThan(5 + 0.02);
    expect(max).toBeGreaterThan(5.5 - 0.02);
    expect(max).toBeLessThan(5.5 + 0.02);
  });
});

// ─── AC8 — clipping follows the body's direction rule ─────────────────────────

describe('AC8 — an inward band is clamped by the material', () => {
  it("on a tapered part, the band thins where the material does", async () => {
    // Left half 10 mm thick, right half 2 mm: a 3 mm band is full depth on the
    // left and clamped to 2 mm on the right, so it carries less than area × 3.
    const leftBlock = wasm.Manifold.cube([10, 20, 10]).translate([-10, -10, -10]);
    const rightBlock = wasm.Manifold.cube([10, 20, 2]).translate([0, -10, -2]);
    const tapered = toMesh(leftBlock.add(rightBlock));
    leftBlock.delete(); rightBlock.delete();
    const group = makeGroup('A', [rect(-5, -5, 5, 5)], outline('outer'), -3);
    const band = planOutlines(flatOf([group])).bodies.find((art) => art.outlineBand)!;
    const mesh = await clipArtwork(tapered, frame, face, band);
    expect(mesh).not.toBeNull();
    const full = (11 ** 2 - 10 ** 2) * 3;
    expect(Math.abs(signedVolume(mesh!))).toBeLessThan(full);
    // Clamped by the material: the band never reaches below the part's floor.
    expect(lowest(mesh!)).toBeGreaterThan(-3 - 0.01);
    expect(edgeCounts(mesh!).nonManifold).toBe(0);
  });
});

// ─── AC9 — pockets include the band ───────────────────────────────────────────

describe('AC9 — the pocket cuts the band out with the body', () => {
  it('the source loses the sum of the body and band volumes, as one cavity', async () => {
    const group = makeGroup('A', [rect(-5, -5, 5, 5)], outline('inner'), -1);
    const plan = planOutlines(flatOf([group]));
    const bodies: { art: ExportGroup; mesh: MeshData }[] = [];
    for (const art of plan.bodies) {
      const mesh = await clipArtwork(box, frame, face, art);
      expect(mesh).not.toBeNull();
      bodies.push({ art, mesh: mesh! });
    }
    const [pocketed] = await cutPockets(box, bodies);
    const removed = signedVolume(box) - signedVolume(pocketed.mesh);
    const inserted = bodies.reduce((total, body) => total + Math.abs(signedVolume(body.mesh)), 0);
    expect(removed / inserted).toBeGreaterThan(0.99);
    expect(removed / inserted).toBeLessThan(1.01);
    expect(pocketed.pieces).toBe(1);
    // The two cavities are one continuous cut: the band abuts the body with no wall.
    expect(edgeCounts(pocketed.mesh).nonManifold).toBe(0);
  });
});

// ─── AC11 — degenerate widths are reported, not thrown ────────────────────────

describe('AC11 — degenerate cases are named and never thrown', () => {
  it('an inner width larger than the shape is refused with a named note', async () => {
    const sliver = makeGroup('A', [rect(-0.1, -0.1, 0.1, 0.1)], outline('inner'));
    const { names, notes } = await generate([sliver]);
    expect(names).toEqual(['A']);
    expect(notes.join(' ')).toMatch(/would erase/);
  });

  it('a degenerate section is reported, not thrown: the export still completes', () => {
    // A collinear contour has no area, so its union is empty and the band with it;
    // the other group's band still builds, and nothing throws.
    const plan = planOutlines(flatOf([
      makeGroup('A', [[[30, 0], [40, 0], [35, 0]]], outline('outer')),
      makeGroup('B', [rect(-2, -2, 2, 2)], outline('outer')),
    ]));
    const names = plan.bodies.map((art) => art.name);
    expect(names).toContain('B');
    expect(names).toContain('B outline');
    expect(names.filter((name) => name.endsWith('outline'))).toHaveLength(1);
  });
});

// ─── AC13 — one shape, one band ────────────────────────────────────────────────

describe('AC13 — the union silhouette', () => {
  // A 40×40×10 part, so a 10×20 shape at its centre never reaches the edge and
  // the band is measured whole rather than clipped by the material.
  const bigSolid = wasm.Manifold.cube([40, 40, 10], true).translate([0, 0, -5]);
  const bigBox = toMesh(bigSolid);
  const A = () => makeGroup('A', [rect(-5, -10, 5, 0)], outline('outer'));
  const B = () => makeGroup('B', [rect(-5, 0, 5, 10)], outline('outer'));

  it('two abutting groups export exactly one outline body, around both', async () => {
    const plan = planOutlines(flatOf([A(), B()]));
    const band = plan.bodies.find((art) => art.outlineBand)!;
    const mesh = await clipArtwork(bigBox, frame, face, band);
    expect(plan.bodies.map((art) => art.name)).toEqual(['A', 'A outline', 'B']);
    expect(plan.bodies.filter((art) => art.outlineBand)).toHaveLength(1);
    // grow(10×20) − 10×20 = 31 with sharp corners; the rounded joins take 0.21.
    const area = Math.abs(signedVolume(mesh!));
    expect(area).toBeGreaterThan(31 - 0.3);
    expect(area).toBeLessThan(31 + 0.3);
  });

  it('the band contains no point on the shared seam', async () => {
    const plan = planOutlines(flatOf([A(), B()]));
    const band = plan.bodies.find((art) => art.outlineBand)!;
    const mesh = await clipArtwork(bigBox, frame, face, band);
    for (let i = 0; i < mesh!.vertProperties.length; i += 3) {
      const y = mesh!.vertProperties[i + 1]!;
      if (Math.abs(y) >= 0.02) continue;
      // A vertex within 0.02 mm of the seam is only legal at the outline's
      // corners (x = ±5), where the union's boundary crosses the seam; one
      // strictly between the two groups would be a band covering their join.
      const x = mesh!.vertProperties[i]!;
      expect(Math.abs(x) >= 5 - 0.02).toBe(true);
    }
  });

  it('both group bodies are byte-identical to their no-outline meshes', async () => {
    const bareA = await clipArtwork(box, frame, face, flatOf([makeGroup('A', [rect(-5, -10, 5, 0)], null)])[0]!);
    const bareB = await clipArtwork(box, frame, face, flatOf([makeGroup('B', [rect(-5, 0, 5, 10)], null)])[0]!);
    const plan = planOutlines(flatOf([A(), B()]));
    const meshes = [
      await clipArtwork(box, frame, face, plan.bodies[0]!),
      await clipArtwork(box, frame, face, plan.bodies[2]!),
    ];
    expect([...meshes[0]!.vertProperties]).toEqual([...bareA!.vertProperties]);
    expect([...meshes[0]!.triVerts]).toEqual([...bareA!.triVerts]);
    expect([...meshes[1]!.vertProperties]).toEqual([...bareB!.vertProperties]);
    expect([...meshes[1]!.triVerts]).toEqual([...bareB!.triVerts]);
  });
});

// ─── AC14 — the interior seam is never narrowed ────────────────────────────────

describe('AC14 — inner on one shape leaves the seam alone', () => {
  const bigSolid = wasm.Manifold.cube([40, 40, 10], true).translate([0, 0, -5]);
  const bigBox = toMesh(bigSolid);
  const A = () => makeGroup('A', [rect(-5, -10, 5, 0)], outline('inner'));
  const B = () => makeGroup('B', [rect(-5, 0, 5, 10)], outline('inner'));

  it('the band is 200 − 171 and each body keeps its full 10 mm of seam', async () => {
    const plan = planOutlines(flatOf([A(), B()]));
    const meshes: (MeshData | null)[] = [];
    for (const art of plan.bodies) meshes.push(await clipArtwork(bigBox, frame, face, art));
    const volumes = meshes.map((mesh) => (mesh ? Math.abs(signedVolume(mesh)) : null));
    const names = plan.bodies.map((art) => art.name);
    expect(names).toEqual(['A', 'A outline', 'B']);
    // U shrinks to 9×19, so the band is 200 − 171 = 29 mm².
    expect(volumes[1]).toBeGreaterThan(29 - 0.5);
    expect(volumes[1]).toBeLessThan(29 + 0.5);
    // Each body is its half of the shrunk rectangle: 9.5 × 9 = 85.5.
    expect(volumes[0]).toBeGreaterThan(85.5 - 0.5);
    expect(volumes[0]).toBeLessThan(85.5 + 0.5);
    expect(volumes[2]).toBeGreaterThan(85.5 - 0.5);
    expect(volumes[2]).toBeLessThan(85.5 + 0.5);
    // Band plus bodies still tile the union.
    const sum = volumes[0]! + volumes[1]! + volumes[2]!;
    expect(sum / 200).toBeGreaterThan(0.99);
    expect(sum / 200).toBeLessThan(1.01);
    // No band vertex lies on the seam, except at the outline's corners (x = ±4.5
    // once the shape is shrunk), where the union's boundary crosses it.
    const mesh = meshes[1]!;
    for (let i = 0; i < mesh.vertProperties.length; i += 3) {
      const y = mesh.vertProperties[i + 1]!;
      if (Math.abs(y) >= 0.02) continue;
      const x = mesh.vertProperties[i]!;
      expect(Math.abs(x) >= 4.5 - 0.02).toBe(true);
    }
    // And the two bodies still meet along the whole seam: nothing was cut out of
    // it, so their shared face is a full 9.5 mm line, which the sum above pinned.
    expect(edgeCounts(mesh).nonManifold).toBe(0);
  });
});

// ─── AC15 — clustering is geometric and transitive ────────────────────────────

describe('AC15 — clustering', () => {
  const o = () => outline('outer');

  it('a chain of three abutting groups is one cluster with one band', async () => {
    const groups = [
      makeGroup('A', [rect(-9, -3, -3, 3)], o()),
      makeGroup('B', [rect(-3, -3, 3, 3)], o()),
      makeGroup('C', [rect(3, -3, 9, 3)], o()),
    ];
    const { names } = await generate(groups);
    expect(names).toEqual(['A', 'A outline', 'B', 'C']);
  });

  it('separating the middle group by 0.5 mm gives three bands', async () => {
    const groups = [
      makeGroup('A', [rect(-9, -3, -3.5, 3)], o()),
      makeGroup('B', [rect(-3, -3, 3, 3)], o()),
      makeGroup('C', [rect(3.5, -3, 9, 3)], o()),
    ];
    const { names } = await generate(groups);
    expect(names.filter((name) => name.endsWith('outline'))).toHaveLength(3);
  });

  it('two groups overlapping by 2 mm are one cluster', async () => {
    const { names } = await generate([
      makeGroup('A', [rect(-5, -3, 1, 3)], o()),
      makeGroup('B', [rect(-1, -3, 5, 3)], o()),
    ]);
    expect(names.filter((name) => name.endsWith('outline'))).toHaveLength(1);
  });

  it('bounding boxes that overlap without touching stay two clusters', async () => {
    // x ranges overlap (−4…4) but the shapes are 1 mm apart in y.
    const { names } = await generate([
      makeGroup('A', [rect(-8, -3, 4, 3)], o()),
      makeGroup('B', [rect(-4, -8, 8, -4)], o()),
    ]);
    expect(names.filter((name) => name.endsWith('outline'))).toHaveLength(2);
  });

  it("a group inside another's hole is its own cluster, and the hole rim is banded once", async () => {
    const { names, volumes } = await generate([
      makeGroup('ring', [rect(-5, -5, 5, 5), rect(-2, -2, 2, 2)], o()),
      makeGroup('dot', [rect(-1, -1, 1, 1)], o()),
    ]);
    expect(names).toEqual(['ring', 'ring outline', 'dot', 'dot outline']);
    // The ring's band carries the outer rim and the hole rim (AC5's sum).
    expect(volumes[1]).toBeGreaterThan(28 - 0.5);
    expect(volumes[1]).toBeLessThan(28 + 0.5);
  });

  it('outlineClusters reports the same membership as the plan', () => {
    const groups = [makeGroup('A', [rect(-9, -3, -3, 3)], o()), makeGroup('B', [rect(-3, -3, 3, 3)], o())];
    const clusters = outlineClusters(flatOf(groups));
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.map((art) => art.name)).toEqual(['A', 'B']);
  });
});

// ─── AC16 — disagreement is refused, not arbitrated ───────────────────────────

describe('AC16 — cluster disagreement', () => {
  it('two clustered groups with different widths export no band and name both', async () => {
    const { names, notes } = await generate([
      makeGroup('A', [rect(-5, -10, 5, 0)], outline('outer', 0.4)),
      makeGroup('B', [rect(-5, 0, 5, 10)], outline('outer', 0.6)),
    ]);
    expect(names).toEqual(['A', 'B']);
    expect(notes.join(' ')).toMatch(/A has a 0.4 mm outline but B has 0.6 mm/);
  });

  it('two clustered groups with different depths export no band and name both', async () => {
    const { names, notes } = await generate([
      makeGroup('A', [rect(-5, -10, 5, 0)], outline('outer', 0.4), -1),
      makeGroup('B', [rect(-5, 0, 5, 10)], outline('outer', 0.4), -0.6),
    ]);
    expect(names).toEqual(['A', 'B']);
    expect(notes.join(' ')).toMatch(/A is -1 mm deep but B is -0.6 mm/);
  });

  it('an outline on one group of a cluster only is a named refusal, not a band', async () => {
    const { names, notes } = await generate([
      makeGroup('A', [rect(-5, -10, 5, 0)], outline('outer', 0.4)),
      makeGroup('B', [rect(-5, 0, 5, 10)], null),
    ]);
    expect(names).toEqual(['A', 'B']);
    expect(notes.join(' ')).toMatch(/B has none/);
  });

  it('names the outlined group when the first group of the shape has none (#146)', async () => {
    for (const off of [null, { width: 0, color: '#000000', edges: 'inner' } as Outline]) {
      const built = await generate([
        makeGroup('A', [rect(-5, -5, 0, 5)], off),
        makeGroup('B', [rect(0, -5, 5, 5)], outline('outer')),
      ]);
      expect(built.names).toEqual(['A', 'B']);
      expect(built.notes).toEqual(['B has a 0.5 mm outline but A has none; both are one shape, so the outlines must match']);
    }
  });

  it('the refused bodies are byte-identical to the no-outline path', async () => {
    const bareA = await clipArtwork(box, frame, face, flatOf([makeGroup('A', [rect(-5, -10, 5, 0)], null)])[0]!);
    const plan = planOutlines(flatOf([
      makeGroup('A', [rect(-5, -10, 5, 0)], outline('outer', 0.4)),
      makeGroup('B', [rect(-5, 0, 5, 10)], outline('outer', 0.6)),
    ]));
    const kept = await clipArtwork(box, frame, face, plan.bodies[0]!);
    expect([...kept!.vertProperties]).toEqual([...bareA!.vertProperties]);
    expect([...kept!.triVerts]).toEqual([...bareA!.triVerts]);
  });

  it('matching the values makes the band appear', async () => {
    const { names } = await generate([
      makeGroup('A', [rect(-5, -10, 5, 0)], outline('outer', 0.4)),
      makeGroup('B', [rect(-5, 0, 5, 10)], outline('outer', 0.4)),
    ]);
    expect(names).toEqual(['A', 'A outline', 'B']);
  });
});

// ─── AC1 at the file level, through generate and the 3MF writer ──────────────

describe('AC1 — the 3MF is byte-identical with no outline', () => {
  /** One face holding the given groups, as generate sees it. */
  const faceWith = (groups: Group[]): FaceWork => ({
    id: 'face-1', label: 'Face 1', scope: 'whole-source', triangles: [], picker: 2, frame, contours: face, balance: [0, 0], objects: [], groups,
    shared: defaultPlacement(), artworks: [], texts: [],
  } as unknown as FaceWork);

  it('null, width 0 and a never-set field write the same bytes, and an outline adds one body', async () => {
    const build = async (value: Outline | null | undefined) => {
      const groups = [makeGroup('A', [rect(-5, -5, 0, 5)], null), makeGroup('B', [rect(0, -5, 5, 5)], null)];
      for (const group of groups) {
        if (value === undefined) delete (group as Partial<Group>).outline; else group.outline = value;
      }
      const produced = await generateBodies(box, [faceWith(groups)]);
      return { produced, bytes: write3mf(produced.bodies) };
    };
    const never = await build(undefined);
    const nulled = await build(null);
    const zero = await build({ width: 0, color: '#ffffff', edges: 'outer' });
    expect([...nulled.bytes]).toEqual([...never.bytes]);
    expect([...zero.bytes]).toEqual([...never.bytes]);
    expect(never.produced.notes).toEqual([]);
    const outlined = await build(outline('outer'));
    // One shape (A and B abut), one band, named after the earliest group.
    expect(outlined.produced.bodies.map((body) => body.name)).toEqual(['Face 1: A', 'Face 1: A outline', 'Face 1: B']);
    expect(outlined.produced.inserts.filter(({ art }) => art.outlineBand)).toHaveLength(1);
  });
});

// ─── Spec 0025 × 0026 — underprint layers under an outlined shape ─────────────

describe('outline with underprint layers', () => {
  const layered = (name: string, contours: number[][][], value: Outline | null): Group => {
    const group = makeGroup(name, contours, value);
    group.underprint = [{ thickness: 0.4, color: '#ffffff' }];
    return group;
  };

  it('a base layer adds nothing to the shape, and the band follows the stack', () => {
    const plan = planOutlines(flatOf([layered('A', [rect(-5, -5, 5, 5)], outline('outer'))]));
    // Insert, its base layer, then the band: a group's bodies stay together.
    expect(plan.bodies.map((art) => [art.name, art.layer, art.outlineBand])).toEqual([
      ['A', 0, false], ['A', 1, false], ['A outline', 0, true],
    ]);
    expect(plan.clusters).toHaveLength(1);
    expect(plan.clusters[0]).toHaveLength(1);
    // The band takes the group's own depth, not the stack's.
    const band = plan.bodies.find((art) => art.outlineBand)!;
    expect(band.depth).toBeCloseTo(1, 9);
    expect(band.offset).toBe(0);
  });

  it('inner narrows the base with the group, so the stack keeps one footprint', async () => {
    const plan = planOutlines(flatOf([layered('A', [rect(-5, -5, 5, 5)], outline('inner'))]));
    const [insert, base] = plan.bodies.filter((art) => !art.outlineBand);
    expect(insert!.prepared).toEqual(base!.prepared);
    const insertMesh = await clipArtwork(box, frame, face, insert!);
    const baseMesh = await clipArtwork(box, frame, face, base!);
    // 9 × 9 at 1 mm deep, and the base 9 × 9 at 0.4 mm past it.
    expect(Math.abs(signedVolume(insertMesh!))).toBeCloseTo(81, 0);
    expect(Math.abs(signedVolume(baseMesh!))).toBeCloseTo(81 * 0.4, 0);
  });
});

// ─── The input-time refusal (spec 0026's half-width rule) ─────────────────────

describe('outlineErases — the card refuses a width that would erase the shape', () => {
  it('refuses an inner width past the cluster\'s thinnest half-width, never an outer one', () => {
    const thin = [makeGroup('A', [rect(-5, -0.3, 5, 0.3)], null)];
    expect(outlineErases(flatOf(thin), thin[0]!.id, outline('inner', 0.4))).toBe(true);
    expect(outlineErases(flatOf(thin), thin[0]!.id, outline('both', 0.4))).toBe(true);
    expect(outlineErases(flatOf(thin), thin[0]!.id, outline('outer', 0.4))).toBe(false);
    expect(outlineErases(flatOf(thin), thin[0]!.id, outline('inner', 0.2))).toBe(false);
  });

  it('a neighbour\'s thin limb refuses the width even when this group alone would take it', () => {
    // A is 10 × 10, B is a 0.4 mm wide tab touching it: one shape. A 0.3 mm inner
    // band leaves A, but cuts B's tab away entirely.
    const groups = [makeGroup('A', [rect(-5, -5, 5, 5)], null), makeGroup('B', [rect(5, -1, 8, -0.6)], null)];
    expect(outlineErases(flatOf([groups[0]!]), groups[0]!.id, outline('inner', 0.3))).toBe(false);
    expect(outlineErases(flatOf(groups), groups[0]!.id, outline('inner', 0.3))).toBe(true);
  });
});

it('builds one band once a shape\'s differing outline slots are merged (spec 0038)', async () => {
  const a = makeGroup('A', [rect(-6, -3, 0, 3)], { ...outline('outer'), color: '#ff0000', slot: 2 });
  const b = makeGroup('B', [rect(0, -3, 6, 3)], { ...outline('outer'), color: '#0000ff', slot: 3 });
  a.slot = b.slot = 1;
  expect((await generate([a, b])).notes[0]).toContain('A has outline colour #ff0000 but B has #0000ff');
  mergeSlot({ slots: ['#888888', '#ff0000', '#0000ff'].map((color, i) => ({ name: `Filament ${i + 1}`, color })), sourceSlot: 1, faces: [{ groups: [a, b] }] }, 3, 2);
  const { names, notes } = await generate([a, b]);
  expect(notes).toEqual([]);
  expect(names).toEqual(['A', 'A outline', 'B']);
});

it('keeps one shared band when its outline slot is merged away (spec 0038 AC7)', async () => {
  const a = makeGroup('A', [rect(-6, -3, 0, 3)], { ...outline('outer'), slot: 4 });
  const b = makeGroup('B', [rect(0, -3, 6, 3)], { ...outline('outer'), slot: 4 });
  a.slot = 2;
  b.slot = 3;
  const before = await generate([a, b]);
  mergeSlot({ slots: Array.from({ length: 4 }, (_, i) => ({ name: `Filament ${i + 1}`, color: '#ffffff' })), sourceSlot: 1, faces: [{ groups: [a, b] }] }, 4, 2);
  expect([a.outline!.slot, b.outline!.slot]).toEqual([2, 2]);
  const after = await generate([a, b]);
  expect(after).toEqual(before);
  expect(after.names).toEqual(['A', 'A outline', 'B']);
  expect(after.notes).toEqual([]);
});
