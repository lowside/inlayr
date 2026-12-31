/** Spec 0002 AC7: every pair of bodies sharing material is named; contact is not overlap. */
import { expect, it } from 'vitest';
import { kernelReady, manifoldKernel } from '../src/core/geometry';
import { artworkOverlaps } from '../src/core/overlap';
import type { ExportBody } from '../src/core/threemf';
import { toMesh } from './fixtures';

await kernelReady;

function bar(name: string, x: number): ExportBody {
  const solid = manifoldKernel().Manifold.cube([4, 1, 1]).translate([x, 0, 0]);
  try { return { name, color: '#000000', mesh: toMesh(solid) }; } finally { solid.delete(); }
}

it('names all overlapping pairs in export order and skips touching bodies', () => {
  // Listed out of X order; "Touching" starts exactly where "Right" ends.
  const bodies = [bar('Right', 2), bar('Left', 0), bar('Touching', 6), bar('Middle', 1)];
  expect(artworkOverlaps(bodies)).toEqual([['Right', 'Left'], ['Right', 'Middle'], ['Left', 'Middle']]);
});

/** One body: a disc fine enough to be checked against small shapes in batches, or many cubes. */
function disc(name: string): ExportBody {
  const solid = manifoldKernel().Manifold.cylinder(1, 50, 50, 600);
  try { return { name, color: '#000000', mesh: toMesh(solid) }; } finally { solid.delete(); }
}
function cubes(name: string, at: [x: number, y: number][]): ExportBody {
  const { Manifold } = manifoldKernel();
  const parts = at.map(([x, y]) => Manifold.cube([0.5, 0.5, 1]).translate([x, y, 0]));
  const solid = Manifold.union(parts);
  try { return { name, color: '#000000', mesh: toMesh(solid) }; } finally { solid.delete(); for (const part of parts) part.delete(); }
}
/** Inside the disc's bounding box and outside the disc: enough to fill more than two batches. */
const beside = Array.from({ length: 400 }, (_, i): [number, number] => [37 + (i % 20) * 0.6, 37 + Math.floor(i / 20) * 0.6]);

it('names a large shape and many small ones only when one of them shares material with it', () => {
  expect(artworkOverlaps([disc('Disc'), cubes('Cubes', beside)])).toEqual([]);
  // One cube on the disc, met first, in the middle of a batch and after the last full one.
  for (const x of [-20, 40.1, 49]) {
    const marks = cubes('Cubes', [...beside, [x, 0]]);
    expect(artworkOverlaps([disc('Disc'), marks]), `at ${x}`).toEqual([['Disc', 'Cubes']]);
    expect(artworkOverlaps([marks, disc('Disc')]), `at ${x}`).toEqual([['Cubes', 'Disc']]);
  }
});
