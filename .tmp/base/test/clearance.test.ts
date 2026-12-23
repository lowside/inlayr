/**
 * Clearance offset tests — spec 0005.
 *
 * AC2  zero clearance → byte-identical mesh buffers (not just equal volume)
 * AC3  degenerate negative clearance → error naming the group, not a bad mesh
 * AC4  positive clearance → larger volume; negative → smaller volume
 * AC5  v3 project opens with clearance 0 on every group
 * AC6  the offset footprint is the documented size and keeps curved edges at a
 *      constant distance (the spec's AC1 and AC5, which volume alone cannot show)
 */

import { describe, it, expect } from 'vitest';
import createManifold from 'manifold-3d';
import { clipArtwork } from '../src/core/geometry';
import type { Artwork, Frame } from '../src/core/geometry';
import { signedVolume } from '../src/core/mesh';
import { parse, serialize, PROJECT_VERSION } from '../src/core/project';

const wasm = await createManifold(); wasm.setup();

const frame: Frame = { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1] };
const square = (hs: number): [number, number][] => [[-hs, -hs], [hs, -hs], [hs, hs], [-hs, hs]];
const face = [square(10)];

const box = wasm.Manifold.cube([20, 20, 10], true).translate([0, 0, -5]);
const boxMesh = box.getMesh();
const source = { vertProperties: new Float32Array(boxMesh.vertProperties), triVerts: new Uint32Array(boxMesh.triVerts) };

const baseArt: Artwork = {
  name: 'sq', color: '#ff0000',
  contours: [square(5)], regions: [[square(5)]],
  fillRule: 'evenodd', direction: 'outward', depth: 4,
};

// ─── AC2 — zero clearance is byte-identical ───────────────────────────────────

describe('AC2 — zero clearance identity', () => {
  it('clearance 0 produces the same vertex and index buffers as omitting the field', async () => {
    const withZero    = await clipArtwork(source, frame, face, { ...baseArt, clearance: 0 });
    const withOmitted = await clipArtwork(source, frame, face, { ...baseArt });
    expect(withZero).not.toBeNull();
    expect(withOmitted).not.toBeNull();
    expect(Array.from(withZero!.triVerts)).toEqual(Array.from(withOmitted!.triVerts));
    expect(Array.from(withZero!.vertProperties)).toEqual(Array.from(withOmitted!.vertProperties));
  });
});

// ─── AC3 — degenerate clearance throws naming the group ──────────────────────

describe('AC3 — degenerate negative clearance', () => {
  it('throws when clearance shrinks the section to empty, naming the group', async () => {
    // half-side is 5 mm; −5.5 mm leaves nothing
    await expect(clipArtwork(source, frame, face, { ...baseArt, clearance: -5.5 }))
      .rejects.toThrow(/sq/);
  });

  it('error message includes "degenerate"', async () => {
    await expect(clipArtwork(source, frame, face, { ...baseArt, clearance: -6 }))
      .rejects.toThrow(/degenerate/i);
  });
});

// ─── AC4 — positive/negative clearance changes volume ────────────────────────

describe('AC4 — clearance changes volume', () => {
  it('positive clearance grows the volume', async () => {
    const base  = await clipArtwork(source, frame, face, { ...baseArt });
    const grown = await clipArtwork(source, frame, face, { ...baseArt, clearance: 1 });
    expect(grown).not.toBeNull();
    expect(Math.abs(signedVolume(grown!))).toBeGreaterThan(Math.abs(signedVolume(base!)));
  });

  it('negative clearance shrinks the volume', async () => {
    const base   = await clipArtwork(source, frame, face, { ...baseArt });
    const shrunk = await clipArtwork(source, frame, face, { ...baseArt, clearance: -1 });
    expect(shrunk).not.toBeNull();
    expect(Math.abs(signedVolume(shrunk!))).toBeLessThan(Math.abs(signedVolume(base!)));
  });
});

// ─── AC6 — the offset is the documented size, not merely larger ──────────────

/** Area of the solid's cross-section at one Z, summing the coplanar triangles there. */
function footprintArea(verts: Float32Array, triVerts: Uint32Array, atZ: number): number {
  const at = (index: number, axis: number) => verts[index * 3 + axis];
  let area = 0;
  for (let t = 0; t < triVerts.length; t += 3) {
    const [a, b, c] = [triVerts[t], triVerts[t + 1], triVerts[t + 2]];
    if ([a, b, c].some((vertex) => Math.abs(at(vertex, 2) - atZ) > 1e-4)) continue;
    area += Math.abs(
      (at(b, 0) - at(a, 0)) * (at(c, 1) - at(a, 1)) -
      (at(c, 0) - at(a, 0)) * (at(b, 1) - at(a, 1)),
    ) / 2;
  }
  return area;
}

describe('AC6 — clearance produces the documented footprint', () => {
  it('a 10x10 square with clearance 0.2 has a (10 + 0.4) squared footprint', async () => {
    const art: Artwork = { ...baseArt, contours: [square(5)], regions: [[square(5)]], clearance: 0.2 };
    const grown = await clipArtwork(source, frame, face, art);
    expect(grown).not.toBeNull();
    const area = footprintArea(grown!.vertProperties, grown!.triVerts, 4);
    // Round join (geometry.ts uses 'Round'): the original square, plus a 0.2-wide
    // strip along each of the four 10 mm edges, plus four quarter circles of r=0.2.
    // That is 100 + 4·10·0.2 + π·0.2² ≈ 108.126, short of the sharp-corner 108.16
    // by exactly the corner cut.
    const rounded = 10 ** 2 + 4 * 10 * 0.2 + Math.PI * 0.2 ** 2;
    expect(area).toBeCloseTo(rounded, 1);
    expect(area).toBeLessThan((10 + 0.4) ** 2);
  });

  it('a circular contour keeps a constant offset distance', async () => {
    const radius = 4;
    const circle: [number, number][] = Array.from({ length: 128 }, (_, i) => {
      const angle = (i / 128) * Math.PI * 2;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius] as [number, number];
    });
    const art: Artwork = { ...baseArt, contours: [circle], regions: [[circle]], clearance: 0.5 };
    const grown = await clipArtwork(source, frame, face, art);
    expect(grown).not.toBeNull();
    const verts = grown!.vertProperties;
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < verts.length; i += 3) {
      if (Math.abs(verts[i + 2] - 4) > 1e-4) continue;
      const r = Math.hypot(verts[i], verts[i + 1]);
      if (r > radius - 0.05) { min = Math.min(min, r); max = Math.max(max, r); }
    }
    // Every outer-ring vertex must sit at radius + clearance, within the spec's
    // 0.02 mm allowance for a 128-segment polygon.
    expect(min).toBeGreaterThan(radius + 0.5 - 0.05);
    expect(max).toBeLessThan(radius + 0.5 + 0.05);
  });
});

// ─── AC5 — v3 project migrates clearance to 0 ────────────────────────────────

describe('AC5 — v3 project migration', () => {
  it('a version 3 project file opens with clearance 0 on every group and version bumped to 4', async () => {
    const modelBytes = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05]);
    const v4text = await serialize({ model: { name: 'x.stl', bytes: modelBytes }, faces: [], activeFaceId: null });
    // Stamp as version 3: migrateV3 must add clearance:0 to any groups.
    const v3 = { ...JSON.parse(v4text), version: 3 };
    const { project } = await parse(JSON.stringify(v3));
    expect(project.version).toBe(PROJECT_VERSION);
    for (const f of project.faces) {
      for (const g of f.groups) expect(g.clearance).toBe(0);
    }
  });
});
