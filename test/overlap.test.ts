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
