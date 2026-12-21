import type { Manifold } from 'manifold-3d';
import { manifoldKernel, solidFromMesh } from './geometry';
import { bounds } from './mesh';
import type { ExportBody } from './threemf';

// Specs 0025 AC3 and 0026 AC3: abutting bands are not a collision.
const VOLUME_TOLERANCE_MM3 = 1e-6;

/**
 * First pair of clipped artwork bodies sharing material. Check the actual solids,
 * not their footprints: a layer below an insert can have exactly the same path.
 * Sweep boxes in X without reordering the export; build solids only for candidates.
 */
export function firstArtworkOverlap(artwork: readonly ExportBody[]): [string, string] | null {
  if (artwork.length < 2) return null;
  const kernel = manifoldKernel();
  const boxes = artwork.map((body) => ({ body, ...bounds(body.mesh), solid: null as Manifold | null }));
  boxes.sort((a, b) => a.min[0] - b.min[0]);
  try {
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j];
        if (b.min[0] >= a.max[0]) break;
        if (b.min[1] >= a.max[1] || a.min[1] >= b.max[1] ||
            b.min[2] >= a.max[2] || a.min[2] >= b.max[2]) continue;
        a.solid ??= solidFromMesh(kernel, a.body.mesh);
        b.solid ??= solidFromMesh(kernel, b.body.mesh);
        const common = a.solid.intersect(b.solid);
        try {
          const status = common.status();
          if (status !== 'NoError') throw new Error(`Overlap check: ${status}`);
          if (common.volume() > VOLUME_TOLERANCE_MM3) return [a.body.name, b.body.name];
        } finally { common.delete(); }
      }
    }
    return null;
  } finally {
    for (const box of boxes) box.solid?.delete();
  }
}
