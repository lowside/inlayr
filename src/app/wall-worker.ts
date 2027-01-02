/** Measures round walls off the page's thread. See `wall-finder.ts` for the other end. */

import type { MeshData } from '../core/mesh';
import { measureWall } from '../core/round-wall';
import type { MeasuredWall } from '../core/round-wall';

export interface WallRequest {
  /** Sent once per model; later requests are about the same one. */
  mesh?: MeshData;
  triangles: readonly number[];
}

/** One per triangle asked about, in order. A triangle on a wall already sent is left out. */
export interface WallReply {
  triangle: number;
  wall: MeasuredWall | null;
  /** True on the last one, which has no wall to report. */
  done?: true;
}

let mesh: MeshData;

self.onmessage = ({ data }: MessageEvent<WallRequest>) => {
  if (data.mesh) mesh = data.mesh;
  const covered = new Set<number>();
  for (const triangle of data.triangles) {
    if (covered.has(triangle)) continue;
    const wall = measureWall(mesh, triangle);
    for (const member of wall?.triangles ?? []) covered.add(member);
    self.postMessage({ triangle, wall } satisfies WallReply);
  }
  self.postMessage({ triangle: -1, wall: null, done: true } satisfies WallReply);
};
