import type { Manifold } from 'manifold-3d';
import { manifoldKernel, solidFromMesh } from './geometry';
import { bounds, sourceBodies } from './mesh';
import type { ExportBody } from './threemf';

// Specs 0025 AC3 and 0026 AC3: abutting bands are not a collision.
const VOLUME_TOLERANCE_MM3 = 1e-6;

/**
 * Every pair of clipped artwork bodies sharing material, in export order. Check the
 * actual solids, not their footprints: a layer below an insert can have exactly the
 * same path. A body is one colour and may be hundreds of separate shapes, so sweep
 * the shapes' boxes in X and build solids only for two that may meet.
 *
 * Yields after each boolean, so a caller can leave the page usable between them.
 */
export function* overlapSearch(artwork: readonly ExportBody[]): Generator<void, [string, string][], void> {
  if (artwork.length < 2) return [];
  const kernel = manifoldKernel();
  const shapes = artwork.flatMap((body, owner) => sourceBodies(body.mesh).meshes.map(
    (mesh) => ({ owner, mesh, ...bounds(mesh), solid: null as Manifold | null })));
  shapes.sort((a, b) => a.min[0] - b.min[0]);
  /** `first * count + second`, so numeric order is export order. */
  const found = new Set<number>();
  const count = artwork.length;
  try {
    for (let i = 0; i < shapes.length; i++) {
      const a = shapes[i];
      for (let j = i + 1; j < shapes.length; j++) {
        const b = shapes[j];
        if (b.min[0] >= a.max[0]) break;
        if (a.owner === b.owner || b.min[1] >= a.max[1] || a.min[1] >= b.max[1] ||
            b.min[2] >= a.max[2] || a.min[2] >= b.max[2]) continue;
        const pair = Math.min(a.owner, b.owner) * count + Math.max(a.owner, b.owner);
        if (found.has(pair)) continue;
        a.solid ??= solidFromMesh(kernel, a.mesh);
        b.solid ??= solidFromMesh(kernel, b.mesh);
        const common = a.solid.intersect(b.solid);
        try {
          const status = common.status();
          if (status !== 'NoError') throw new Error(`Overlap check: ${status}`);
          if (common.volume() > VOLUME_TOLERANCE_MM3) found.add(pair);
        } finally { common.delete(); }
        yield;
      }
    }
    return [...found]
      .sort((a, b) => a - b)
      .map((pair) => [artwork[Math.floor(pair / count)].name, artwork[pair % count].name]);
  } finally {
    for (const shape of shapes) shape.solid?.delete();
  }
}

/** `overlapSearch` run to the end in one go. */
export function artworkOverlaps(artwork: readonly ExportBody[]): [string, string][] {
  const search = overlapSearch(artwork);
  let step = search.next();
  while (!step.done) step = search.next();
  return step.value;
}
