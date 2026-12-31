import type { Manifold } from 'manifold-3d';
import { manifoldKernel, solidFromMesh } from './geometry';
import { bounds, sourceBodies, triangleCount, type Box3, type MeshData } from './mesh';
import { mergeMeshes, type ExportBody } from './threemf';

// Specs 0025 AC3 and 0026 AC3: abutting bands are not a collision.
const VOLUME_TOLERANCE_MM3 = 1e-6;
// A shape of this many triangles is large: intersecting it costs far more than the
// small shape it meets, so the small shapes of one body are first tried together.
const LARGE_TRIANGLES = 1000;
// Small shapes are tried together until they hold this many triangles: enough to
// share the large one's cost, few enough for one boolean not to hold the page.
const BATCH_TRIANGLES = 2000;

interface Shape extends Box3 {
  owner: number;
  mesh: MeshData;
  solid: Manifold | null;
}

/** Small shapes of one body that may meet one large shape of another. */
interface Batch {
  pair: number;
  large: Shape;
  small: Shape[];
  triangles: number;
}

/**
 * Every pair of clipped artwork bodies sharing material, in export order. Check the
 * actual solids, not their footprints: a layer below an insert can have exactly the
 * same path. A body is one colour and may be hundreds of separate shapes, so sweep
 * the shapes' boxes in X and build solids only for two that may meet.
 *
 * One large shape, such as a plate with a hole under every mark, meets them all, and
 * each boolean costs as much as the plate. So the small shapes it meets are first
 * intersected with it together: if they share no material, none of them does, and
 * only otherwise are they tried one by one.
 *
 * Yields after each body and boolean, so a caller can leave the page usable between them.
 */
export function* overlapSearch(artwork: readonly ExportBody[]): Generator<void, [string, string][], void> {
  if (artwork.length < 2) return [];
  const kernel = manifoldKernel();
  const shapes: Shape[] = [];
  for (const [owner, body] of artwork.entries()) {
    for (const mesh of sourceBodies(body.mesh).meshes) shapes.push({ owner, mesh, ...bounds(mesh), solid: null });
    yield;
  }
  shapes.sort((a, b) => a.min[0] - b.min[0]);
  /** `first * count + second`, so numeric order is export order. */
  const found = new Set<number>();
  const count = artwork.length;
  const batches = new Map<number, Batch>();

  const share = (a: Manifold, b: Manifold): boolean => {
    const common = a.intersect(b);
    try {
      const status = common.status();
      if (status !== 'NoError') throw new Error(`Overlap check: ${status}`);
      return common.volume() > VOLUME_TOLERANCE_MM3;
    } finally { common.delete(); }
  };
  const solidOf = (shape: Shape) => shape.solid ??= solidFromMesh(kernel, shape.mesh);
  function* check(pair: number, a: Shape, b: Shape): Generator<void, void, void> {
    if (share(solidOf(a), solidOf(b))) found.add(pair);
    yield;
  }
  function* checkBatch(batch: Batch): Generator<void, void, void> {
    const { pair, large, small } = batch;
    batch.small = [];
    batch.triangles = 0;
    if (found.has(pair)) return;
    if (small.length > 1) {
      const together = solidFromMesh(kernel, mergeMeshes(small.map((shape) => shape.mesh)));
      let may: boolean;
      try { may = share(solidOf(large), together); } finally { together.delete(); }
      yield;
      if (!may) return;
    }
    for (const shape of small) {
      yield* check(pair, large, shape);
      if (found.has(pair)) return;
    }
  }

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
        const [large, small, at] = triangleCount(a.mesh) >= triangleCount(b.mesh) ? [a, b, i] : [b, a, j];
        if (triangleCount(large.mesh) < LARGE_TRIANGLES || triangleCount(small.mesh) >= LARGE_TRIANGLES) {
          yield* check(pair, a, b);
          continue;
        }
        const key = at * count + small.owner;
        const batch = batches.get(key);
        if (!batch) {
          // The first is tried alone: where marks sit on the large shape, that settles it.
          batches.set(key, { pair, large, small: [], triangles: 0 });
          yield* check(pair, a, b);
          continue;
        }
        batch.small.push(small);
        batch.triangles += triangleCount(small.mesh);
        if (batch.triangles >= BATCH_TRIANGLES) yield* checkBatch(batch);
      }
    }
    for (const batch of batches.values()) yield* checkBatch(batch);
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
