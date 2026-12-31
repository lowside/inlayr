import { describe, expect, it } from 'vitest';
import createManifold from 'manifold-3d';
import { clipArtwork, cutPockets, edgeCounts } from '../src/core/geometry';
import type { Artwork } from '../src/core/geometry';
import { signedVolume } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';

const wasm = await createManifold();
wasm.setup();
import { FRAME as frame, FACE as face, rectangle } from './fixtures';
const art = (over: Partial<Artwork> = {}): Artwork => ({
  name: 'inlay', color: '#ff0000', contours: [rectangle(-5, -5, 5, 5)],
  fillRule: 'evenodd', direction: 'inward', depth: 4, ...over,
});
const toMesh = (solid: ReturnType<typeof wasm.Manifold.cube>): MeshData => {
  const mesh = solid.getMesh();
  return { vertProperties: new Float32Array(mesh.vertProperties), triVerts: new Uint32Array(mesh.triVerts) };
};

// 20 x 20 x 10 box, top face at z = 0 (z from -10 to 0).
const box = wasm.Manifold.cube([20, 20, 10], true).translate([0, 0, -5]);
const source = toMesh(box);

describe('pocket export', () => {
  it('removes exactly the insert volume from the source, leaving no gap', async () => {
    const insert = await clipArtwork(source, frame, face, art());
    expect(insert).not.toBeNull();
    const [pocketed] = await cutPockets(source, [{ art: art(), mesh: insert! }]);
    // 100 mm2 x 4 mm of material is removed; no seat allowance means exactly that.
    expect(signedVolume(source) - signedVolume(pocketed.mesh)).toBeCloseTo(100 * 4, 2);
    expect(pocketed.pieces).toBe(1);
  });

  it('reproduces the insert shape exactly so the two fuse in a print', async () => {
    const insert = await clipArtwork(source, frame, face, art());
    const [pocketed] = await cutPockets(source, [{ art: art(), mesh: insert! }]);
    // Pocket volume equals insert volume: a shared surface, no film of air.
    expect(signedVolume(source) - signedVolume(pocketed.mesh)).toBeCloseTo(Math.abs(signedVolume(insert!)), 2);
    expect(edgeCounts(pocketed.mesh).nonManifold).toBe(0);
  });

  it('does not cut outward inserts, which sit on the surface', async () => {
    const outward = art({ direction: 'outward' });
    const insert = await clipArtwork(source, frame, face, outward);
    const [pocketed] = await cutPockets(source, [{ art: outward, mesh: insert! }]);
    expect(signedVolume(pocketed.mesh)).toBeCloseTo(signedVolume(source), 3);
  });

  it('unions several inserts into one pocket cut', async () => {
    const a = art({ contours: [rectangle(-8, -8, -2, -2)] });
    const b = art({ contours: [rectangle(2, 2, 8, 8)] });
    const meshes = await Promise.all([a, b].map((piece) => clipArtwork(source, frame, face, piece)));
    const [pocketed] = await cutPockets(source, [a, b].map((piece, index) => ({ art: piece, mesh: meshes[index]! })));
    expect(signedVolume(source) - signedVolume(pocketed.mesh)).toBeCloseTo(2 * 36 * 4, 1);
    // Two separate pockets do not split the part.
    expect(pocketed.pieces).toBe(1);
  });

  it('follows a curved edge, cutting less than a straight prism', async () => {
    const wall = wasm.Manifold.cylinder(5, 2, 2, { segments: 64 }).translate([8, 0, -6]);
    const curved = toMesh(box.add(wall));
    const over = art({ contours: [rectangle(0, -6, 14, 6)], depth: 4 });
    const insert = await clipArtwork(curved, frame, face, over);
    const [pocketed] = await cutPockets(curved, [{ art: over, mesh: insert! }]);
    const removed = signedVolume(curved) - signedVolume(pocketed.mesh);
    expect(removed).toBeGreaterThan(0);
    expect(removed).toBeLessThan(14 * 12 * 4);
    expect(edgeCounts(pocketed.mesh).nonManifold).toBe(0);
    wall.delete();
  });

  it('reports pieces instead of failing when pockets divide the part', async () => {
    const band = art({ contours: [rectangle(-10.5, -1, 10.5, 1)], depth: 10.5 });
    const insert = await clipArtwork(source, frame, face, band);
    // A slit all the way through splits the box in two.
    const [pocketed] = await cutPockets(source, [{ art: band, mesh: insert! }]);
    expect(pocketed.pieces).toBe(2);
  });

  it('leaves the source untouched when nothing is cut', async () => {
    const [pocketed] = await cutPockets(source, []);
    expect(signedVolume(pocketed.mesh)).toBeCloseTo(signedVolume(source), 3);
    expect(pocketed.pieces).toBe(1);
  });
});
