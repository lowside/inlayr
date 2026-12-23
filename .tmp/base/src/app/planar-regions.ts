/**
 * The planar region a click on a triangle would add, for hover feedback.
 *
 * `selectFace` answers the same question but rebuilds the edge adjacency on
 * every call, which is fine once per click and far too slow once per pointer
 * move on a large mesh. This keeps one adjacency per mesh and caches each
 * region it grows, using the same acceptance rule as `selectFace`, so the hover
 * highlight is exactly the face a click adds.
 */

import type { MeshData } from '../core/mesh.js';

export class PlanarRegions {
  private readonly mesh: MeshData;
  private neighbours: Map<number, number[]> | null = null;
  /** Region index per triangle, −1 until its region has been grown. */
  private readonly regionOf: Int32Array;
  private readonly regions: number[][] = [];
  private readonly tolerance: number;

  constructor(mesh: MeshData) {
    this.mesh = mesh;
    this.regionOf = new Int32Array(mesh.triVerts.length / 3).fill(-1);
    let scale = 1;
    for (const coordinate of mesh.vertProperties) scale = Math.max(scale, Math.abs(coordinate));
    this.tolerance = scale * 1e-5;
  }

  /** Triangles of the coplanar region containing `triangle`, or null for a degenerate one. */
  region(triangle: number): number[] | null {
    const known = this.regionOf[triangle];
    if (known >= 0) return this.regions[known];
    const grown = this.grow(triangle);
    if (!grown) return null;
    const index = this.regions.length;
    this.regions.push(grown);
    for (const member of grown) this.regionOf[member] = index;
    return grown;
  }

  /** Edge key → triangles on that edge, built once on first use. */
  private adjacency(): Map<number, number[]> {
    if (this.neighbours) return this.neighbours;
    const t = this.mesh.triVerts;
    const vertices = this.mesh.vertProperties.length / 3;
    const map = new Map<number, number[]>();
    for (let i = 0; i < t.length / 3; i++) for (let j = 0; j < 3; j++) {
      const a = t[i * 3 + j], b = t[i * 3 + (j + 1) % 3];
      const key = a < b ? a * vertices + b : b * vertices + a;
      const list = map.get(key);
      if (list) list.push(i); else map.set(key, [i]);
    }
    this.neighbours = map;
    return map;
  }

  /** Unit normal of a triangle, or null when it has no area. */
  private normal(i: number): [number, number, number] | null {
    const p = this.mesh.vertProperties, t = this.mesh.triVerts;
    const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    return length ? [nx / length, ny / length, nz / length] : null;
  }

  /** Flood fill from `seed` over triangles parallel to it and on its plane, as `selectFace` does. */
  private grow(seed: number): number[] | null {
    const normal = this.normal(seed);
    if (!normal) return null;
    const p = this.mesh.vertProperties, t = this.mesh.triVerts;
    const vertices = p.length / 3;
    const anchor = t[seed * 3] * 3;
    const offPlane = (vertex: number) => Math.abs(
      (p[vertex * 3] - p[anchor]) * normal[0] + (p[vertex * 3 + 1] - p[anchor + 1]) * normal[1] + (p[vertex * 3 + 2] - p[anchor + 2]) * normal[2],
    ) > this.tolerance;
    const adjacency = this.adjacency();
    const seen = new Set([seed]);
    const queue = [seed];
    const selected: number[] = [];
    while (queue.length) {
      const i = queue.pop()!;
      const own = this.normal(i);
      if (!own || own[0] * normal[0] + own[1] * normal[1] + own[2] * normal[2] < 1 - 1e-6) continue;
      if (offPlane(t[i * 3]) || offPlane(t[i * 3 + 1]) || offPlane(t[i * 3 + 2])) continue;
      selected.push(i);
      for (let j = 0; j < 3; j++) {
        const a = t[i * 3 + j], b = t[i * 3 + (j + 1) % 3];
        for (const next of adjacency.get(a < b ? a * vertices + b : b * vertices + a) ?? []) {
          if (!seen.has(next)) { seen.add(next); queue.push(next); }
        }
      }
    }
    return selected;
  }
}
