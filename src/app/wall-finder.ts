/**
 * Finds round walls without freezing the page (spec 0047). A wall of a million
 * triangles takes seconds, and a worker that is stopped gives the time back.
 */

import type { MeshData } from '../core/mesh';
import { knownWall, rememberWall } from '../core/round-wall';
import type { MeasuredWall } from '../core/round-wall';
import type { WallReply, WallRequest } from './wall-worker';

let worker: Worker | null = null;
/** The model the worker has, so it is copied there once. */
let sent: MeshData | null = null;
let running: { mesh: MeshData; triangles: readonly number[]; settled: Promise<boolean>; stop: () => void } | null = null;

/**
 * Looks at each triangle in turn and remembers the answers. Resolves true when it
 * got through them, and false when it was stopped; a new search stops the last.
 */
export function findWalls(mesh: MeshData, triangles: readonly number[], found?: (triangle: number, wall: MeasuredWall) => void): Promise<boolean> {
  stopFinding();
  worker ??= new Worker(new URL('./wall-worker.ts', import.meta.url), { type: 'module' });
  const active = worker;
  let settle!: (finished: boolean) => void, fail!: (reason: Error) => void;
  const settled = new Promise<boolean>((resolve, reject) => { settle = resolve; fail = reject; });
  const end = (): void => { running = null; active.onmessage = active.onerror = null; };
  const discard = (): void => { end(); active.terminate(); worker = sent = null; };
  active.onmessage = ({ data }: MessageEvent<WallReply>) => {
    if (data.done) { end(); settle(true); return; }
    rememberWall(mesh, data.triangle, data.wall);
    if (data.wall) found?.(data.triangle, data.wall);
  };
  active.onerror = (event) => { discard(); fail(new Error(event.message || 'the wall could not be measured')); };
  running = { mesh, triangles, settled, stop: () => { discard(); settle(false); } };
  active.postMessage({ ...(sent !== mesh && { mesh }), triangles } satisfies WallRequest);
  sent = mesh;
  return settled;
}

/** Measures one wall, for `knownWall` and `measureWall` to answer at once. Resolves false when stopped. */
export function findWall(mesh: MeshData, triangle: number): Promise<boolean> {
  if (knownWall(mesh, triangle) !== undefined) return Promise.resolve(true);
  if (running?.mesh === mesh && running.triangles.length === 1 && running.triangles[0] === triangle) return running.settled;
  return findWalls(mesh, [triangle]);
}

/** Ends the search there is, at once. */
export function stopFinding(): void {
  running?.stop();
}
