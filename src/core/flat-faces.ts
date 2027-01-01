/**
 * The flat faces of a mesh, found once and looked up by triangle, so clicking or
 * hovering anywhere on a face gives the same triangles.
 *
 * A face grows from a large, thick triangle, whose direction is known best.
 * Rounded corners turn a sliver by degrees, so a face grown from a clicked sliver
 * leans away from its own neighbours, and a face that refuses slivers can stop at
 * a row of them. A sliver is therefore judged by how far its corners would have to
 * move for it to lie flat, not by the direction it seems to face.
 */

import type { MeshData } from './mesh.js';

/** Largest coordinate, at least 1; flatness is relative to it. */
export function meshScale(mesh: MeshData): number {
  let scale = 1;
  for (const coordinate of mesh.vertProperties) scale = Math.max(scale, Math.abs(coordinate));
  return scale;
}

/** The step between the coordinates the file could write: float32, or the few decimals many exporters print. */
function coordinateStep(mesh: MeshData, scale: number): number {
  const coordinates = mesh.vertProperties;
  for (const places of [1e3, 1e4]) {
    if (coordinates.every((value) => Math.fround(Math.round(value * places) / places) === value)) return 1 / places;
  }
  if (coordinates.every((value) => Math.fround(Number(value.toPrecision(6))) === value)) {
    return 10 ** (Math.floor(Math.log10(scale)) - 5);
  }
  // The STL reader rounds to 1e-6 mm.
  return Math.max(1e-6, scale * 2 ** -23);
}

class FlatFaces {
  /** Face index per triangle, −1 until its face has been grown. */
  private readonly faceOf: Int32Array;
  private readonly faces: number[][] = [];
  /** Triangles with an area, the largest and thickest first. */
  private readonly seeds: Uint32Array;
  private nextSeed = 0;
  /** Shortest height per triangle: how thin it is. */
  private readonly heights: Float64Array;
  /** Per triangle edge, the next one between the same two corners; itself when alone. */
  private readonly sameEdge: Int32Array;
  /** The seed that last reached a triangle. */
  private readonly reachedBy: Int32Array;
  private readonly tolerance: number;
  private readonly rounding: number;

  constructor(private readonly mesh: MeshData) {
    const { vertProperties: p, triVerts: t } = mesh;
    const count = t.length / 3, vertices = p.length / 3;
    const scale = meshScale(mesh);
    this.tolerance = scale * 1e-5;
    // Both ends of a height can be one rounding off.
    this.rounding = 2 * coordinateStep(mesh, scale);
    this.faceOf = new Int32Array(count).fill(-1);
    this.reachedBy = new Int32Array(count).fill(-1);
    this.heights = new Float64Array(count);
    this.sameEdge = new Int32Array(t.length);
    const latest = new Map<number, number>();
    const reliability = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      let longest = 0;
      for (let j = 0; j < 3; j++) {
        const edge = i * 3 + j, a = t[edge], b = t[i * 3 + (j + 1) % 3];
        longest = Math.max(longest, Math.hypot(p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]));
        const key = a < b ? a * vertices + b : b * vertices + a;
        const other = latest.get(key);
        this.sameEdge[edge] = other === undefined ? edge : this.sameEdge[other];
        if (other !== undefined) this.sameEdge[other] = edge;
        latest.set(key, edge);
      }
      const area = Math.hypot(...this.cross(i));
      this.heights[i] = longest ? area / longest : 0;
      reliability[i] = area * this.heights[i];
    }
    this.seeds = Uint32Array.from(this.heights.keys()).filter((i) => this.heights[i] > 0)
      .sort((a, b) => reliability[b] - reliability[a] || a - b);
  }

  /** Triangles of the face containing `triangle`, the one it grew from first, or null for a triangle without area. */
  at(triangle: number): number[] | null {
    if (!(this.heights[triangle] > 0)) return null;
    while (this.faceOf[triangle] < 0) {
      const seed = this.seeds[this.nextSeed++];
      if (this.faceOf[seed] < 0) this.grow(seed);
    }
    return this.faces[this.faceOf[triangle]];
  }

  /** Twice the area, along the outward normal. */
  private cross(i: number): [number, number, number] {
    const p = this.mesh.vertProperties, t = this.mesh.triVerts;
    const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  }

  private grow(seed: number): void {
    const p = this.mesh.vertProperties, t = this.mesh.triVerts;
    const [sx, sy, sz] = this.cross(seed), length = Math.hypot(sx, sy, sz);
    const nx = sx / length, ny = sy / length, nz = sz / length;
    const anchor = t[seed * 3] * 3;
    const offPlane = (vertex: number) => Math.abs(
      (p[vertex * 3] - p[anchor]) * nx + (p[vertex * 3 + 1] - p[anchor + 1]) * ny + (p[vertex * 3 + 2] - p[anchor + 2]) * nz,
    ) > this.tolerance;
    /** Facing the way of the seed, or so thin that rounding its corners explains why it does not. */
    const facesSeed = (i: number) => {
      const height = this.heights[i];
      if (height === 0) return true;
      const [x, y, z] = this.cross(i);
      const cosine = (x * nx + y * ny + z * nz) / Math.hypot(x, y, z);
      if (cosine >= 1 - 1e-6) return true;
      return (cosine > 0 ? height * Math.sqrt(1 - cosine * cosine) : height) <= this.rounding;
    };
    const face: number[] = [];
    const queue = [seed];
    this.reachedBy[seed] = seed;
    while (queue.length) {
      const i = queue.pop()!;
      if (offPlane(t[i * 3]) || offPlane(t[i * 3 + 1]) || offPlane(t[i * 3 + 2]) || !facesSeed(i)) continue;
      // A triangle without area only connects its neighbours.
      if (this.heights[i] > 0) {
        face.push(i);
        // Very gentle curves overlap: a triangle stays with the first face to reach it.
        if (this.faceOf[i] < 0) this.faceOf[i] = this.faces.length;
      }
      for (let j = 0; j < 3; j++) {
        const edge = i * 3 + j;
        for (let other = this.sameEdge[edge]; other !== edge; other = this.sameEdge[other]) {
          const next = Math.floor(other / 3);
          if (this.reachedBy[next] !== seed) { this.reachedBy[next] = seed; queue.push(next); }
        }
      }
    }
    this.faces.push(face);
  }
}

const cache = new WeakMap<MeshData, FlatFaces>();

/**
 * The flat face containing a triangle, or null when the triangle has no area.
 * Source meshes are immutable: hovering and clicking share one search per mesh.
 */
export function flatFace(mesh: MeshData, triangle: number): readonly number[] | null {
  let faces = cache.get(mesh);
  if (!faces) cache.set(mesh, faces = new FlatFaces(mesh));
  return faces.at(triangle);
}
