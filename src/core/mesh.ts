/**
 * Triangle mesh container shared by every stage.
 *
 * Positions are a flat Float32Array (3 per vertex) and `triVerts` is a flat
 * Uint32Array (3 vertex indices per triangle). This is Manifold's Mesh layout,
 * so meshes move between the viewport, the clipper and the exporters without
 * repacking.
 */

export interface MeshData {
  vertProperties: Float32Array;
  triVerts: Uint32Array;
}

export interface Box3 {
  min: [number, number, number];
  max: [number, number, number];
}

export function emptyMesh(): MeshData {
  return { vertProperties: new Float32Array(0), triVerts: new Uint32Array(0) };
}

export function isEmpty(mesh: MeshData): boolean {
  return mesh.triVerts.length === 0;
}

export function triangleCount(mesh: MeshData): number {
  return mesh.triVerts.length / 3;
}

export function vertexCount(mesh: MeshData): number {
  return mesh.vertProperties.length / 3;
}

/**
 * Bodies in first-triangle order: an edge-connected outer shell plus the walls of
 * its sealed cavities. Never weld here: STL already did; 3MF did not.
 */
export interface SourceBodies {
  byTriangle: Uint32Array;
  meshes: MeshData[];
}

const components = new WeakMap<MeshData, SourceBodies>();

/** Source meshes are immutable. Picking, previews, warnings and export share this one partition. */
export function sourceBodies(source: MeshData): SourceBodies {
  const cached = components.get(source);
  if (cached) return cached;

  const count = triangleCount(source);
  const parent = new Uint32Array(count);
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const edges = new Map<number, number>();
  const t = source.triVerts, stride = vertexCount(source);
  for (let i = 0; i < count; i++) {
    parent[i] = i;
    for (let j = 0; j < 3; j++) {
      const a = t[3 * i + j], b = t[3 * i + (j + 1) % 3];
      const key = a < b ? a * stride + b : b * stride + a;
      const other = edges.get(key);
      if (other === undefined) edges.set(key, i);
      else parent[root(i)] = root(other);
    }
  }

  // Assign ids only after all joins. The first encounter is the minimum
  // triangle of a shell, even when two bodies' triangles are interleaved.
  let { byTriangle, sizes } = numberInOrder(count, root);
  const owners = sizes.length > 1 ? cavityOwners(source, byTriangle, sizes) : null;
  if (owners) {
    const shells = byTriangle;
    ({ byTriangle, sizes } = numberInOrder(count, (i) => owners[shells[i]]));
  }
  const meshes = sizes.length === 1 ? [source] : splitMeshes(source, byTriangle, sizes);
  const result = { byTriangle, meshes };
  components.set(source, result);
  return result;
}

/** Dense ids by first encounter, with each id's index count. */
function numberInOrder(count: number, keyOf: (triangle: number) => number): { byTriangle: Uint32Array; sizes: number[] } {
  const ids = new Map<number, number>();
  const byTriangle = new Uint32Array(count);
  const sizes: number[] = [];
  for (let i = 0; i < count; i++) {
    const key = keyOf(i);
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
      sizes.push(0);
    }
    byTriangle[i] = id;
    sizes[id] += 3;
  }
  return { byTriangle, sizes };
}

/**
 * The shell each shell belongs to, or null when no shell bounds a cavity.
 *
 * A closed shell wound inward is the wall of a sealed cavity. On its own it would
 * export as a solid plug, so it belongs to the smallest outward shell around it:
 * the innermost one, when a hollow part sits inside another part's cavity. An
 * inward shell nothing encloses, or an open one, stays a body of its own.
 */
function cavityOwners(source: MeshData, byTriangle: Uint32Array, sizes: number[]): Uint32Array | null {
  const p = source.vertProperties, t = source.triVerts, shells = sizes.length;
  // Measure from each shell's own first vertex: far from the origin, a small
  // shell's sign would otherwise drown in rounding.
  const anchor = new Int32Array(shells).fill(-1);
  const volume = new Float64Array(shells);
  for (let i = 0; i < byTriangle.length; i++) {
    const id = byTriangle[i], a = 3 * t[3 * i];
    if (anchor[id] < 0) anchor[id] = a;
    const o = anchor[id], [nx, ny, nz] = triangleNormal(p, t, i);
    volume[id] += nx * (p[a] - p[o]) + ny * (p[a + 1] - p[o + 1]) + nz * (p[a + 2] - p[o + 2]);
  }
  if (volume.every((value) => value >= 0)) return null;

  const triangles = sizes.map((size) => new Uint32Array(size / 3));
  const filled = new Uint32Array(shells);
  for (let i = 0; i < byTriangle.length; i++) triangles[byTriangle[i]][filled[byTriangle[i]]++] = i;
  const boxes = triangles.map((list) => boxOf(p, t, list));
  const solids = [...volume.keys()].filter((id) => volume[id] > 0).sort((a, b) => volume[a] - volume[b]);
  const inside = new Map<number, PointTest>();
  const open = openShells(source, byTriangle, volume);

  const owners = Uint32Array.from({ length: shells }, (_, id) => id);
  let joined = false;
  for (let id = 0; id < shells; id++) {
    if (volume[id] >= 0 || open.has(id)) continue;
    const { min, max } = boxes[id];
    const owner = solids.find((solid) => {
      const box = boxes[solid];
      for (let k = 0; k < 3; k++) if (box.min[k] > min[k] || box.max[k] < max[k]) return false;
      let test = inside.get(solid);
      if (!test) inside.set(solid, test = pointTest(p, t, triangles[solid], box));
      return surrounds(p, t, triangles[id], box, test);
    });
    if (owner === undefined) continue;
    owners[id] = owner;
    joined = true;
  }
  return joined ? owners : null;
}

/** Twice the area, along the outward normal. */
export function triangleNormal(p: Float32Array, t: Uint32Array, i: number): [number, number, number] {
  const a = 3 * t[3 * i], b = 3 * t[3 * i + 1], c = 3 * t[3 * i + 2];
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

function boxOf(p: Float32Array, t: Uint32Array, triangles: Uint32Array): Box3 {
  const min: Box3['min'] = [Infinity, Infinity, Infinity], max: Box3['max'] = [-Infinity, -Infinity, -Infinity];
  for (const i of triangles) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) {
    const value = p[3 * t[3 * i + j] + k];
    if (value < min[k]) min[k] = value;
    if (value > max[k]) max[k] = value;
  }
  return { min, max };
}

/** The middle of a triangle and a point just inside each corner. */
const SAMPLES = [[1 / 3, 1 / 3, 1 / 3], [0.98, 0.01, 0.01], [0.01, 0.98, 0.01], [0.01, 0.01, 0.98]];

/**
 * True when a solid holds the material behind the whole cavity wall.
 *
 * One point is not enough: a part standing in the cavity can touch the wall, and
 * one that crosses it covers some of the wall. Each sample is nudged off the wall
 * into the material, past float32 rounding, so a part that only touches is out.
 */
function surrounds(p: Float32Array, t: Uint32Array, cavity: Uint32Array, solid: Box3, inside: PointTest): boolean {
  const nudge = 1e-6 * Math.max(...solid.min.map(Math.abs), ...solid.max.map(Math.abs));
  for (const i of cavity) {
    const [nx, ny, nz] = triangleNormal(p, t, i);
    const length = Math.hypot(nx, ny, nz);
    if (!length) continue;
    const a = 3 * t[3 * i], b = 3 * t[3 * i + 1], c = 3 * t[3 * i + 2], step = nudge / length;
    for (const [u, v, w] of SAMPLES) {
      if (!inside(
        u * p[a] + v * p[b] + w * p[c] - step * nx,
        u * p[a + 1] + v * p[b + 1] + w * p[c + 1] - step * ny,
        u * p[a + 2] + v * p[b + 2] + w * p[c + 2] - step * nz,
      )) return false;
    }
  }
  return true;
}

type PointTest = (x: number, y: number, z: number) => boolean;

/** Casts a ray up from a point, against only the shell's triangles in its grid column. */
function pointTest(p: Float32Array, t: Uint32Array, triangles: Uint32Array, { min, max }: Box3): PointTest {
  const side = Math.min(256, Math.ceil(Math.sqrt(triangles.length)));
  const wide = max[0] - min[0], deep = max[1] - min[1];
  const cellOf = (part: number) => Math.max(0, Math.min(side - 1, Math.floor(part * side)));
  // Row by row, only the columns a triangle crosses: a long slanted sliver would
  // otherwise be listed all over its bounding rectangle.
  const eachColumn = (visit: (column: number, triangle: number) => void) => {
    for (const i of triangles) {
      const corners = [3 * t[3 * i], 3 * t[3 * i + 1], 3 * t[3 * i + 2]];
      const ys = corners.map((at) => p[at + 1]);
      const last = cellOf((Math.max(...ys) - min[1]) / deep);
      for (let row = cellOf((Math.min(...ys) - min[1]) / deep); row <= last; row++) {
        // A hair wider than the row, so rounding never drops a column.
        const from = min[1] + deep * (row / side - 1e-9), to = min[1] + deep * ((row + 1) / side + 1e-9);
        let left = Infinity, right = -Infinity;
        for (let j = 0; j < 3; j++) {
          const lo = corners[j], hi = corners[(j + 1) % 3];
          const rise = p[hi + 1] - p[lo + 1], run = p[hi] - p[lo];
          if (Math.max(p[lo + 1], p[hi + 1]) < from || Math.min(p[lo + 1], p[hi + 1]) > to) continue;
          for (const y of [from, to]) {
            const along = rise ? Math.max(0, Math.min(1, (y - p[lo + 1]) / rise)) : y === from ? 0 : 1;
            left = Math.min(left, p[lo] + along * run);
            right = Math.max(right, p[lo] + along * run);
          }
        }
        const end = cellOf((right - min[0]) / wide + 1e-9);
        for (let x = cellOf((left - min[0]) / wide - 1e-9); x <= end; x++) visit(row * side + x, i);
      }
    }
  };
  // Column c lists triangles listed[starts[c]] up to listed[starts[c + 1]].
  const starts = new Uint32Array(side * side + 1);
  eachColumn((column) => { starts[column + 1]++; });
  for (let c = 0; c < side * side; c++) starts[c + 1] += starts[c];
  const listed = new Uint32Array(starts[side * side]);
  const next = starts.slice();
  eachColumn((column, i) => { listed[next[column]++] = i; });

  return (x, y, z) => {
    const column = cellOf((y - min[1]) / deep) * side + cellOf((x - min[0]) / wide);
    let winding = 0;
    for (let at = starts[column]; at < starts[column + 1]; at++) {
      const i = listed[at];
      const a = 3 * t[3 * i], b = 3 * t[3 * i + 1], c = 3 * t[3 * i + 2];
      const turn = edgeTurn(p, a, b, x, y) + edgeTurn(p, b, c, x, y) + edgeTurn(p, c, a, x, y);
      if (!turn) continue;
      const [nx, ny, nz] = triangleNormal(p, t, i);
      if (p[a + 2] - (nx * (x - p[a]) + ny * (y - p[a + 1])) / nz > z) winding += turn;
    }
    return winding > 0;
  };
}

/** Inward shells with an unpaired edge. Joining one would make a sound body unusable. */
function openShells(source: MeshData, byTriangle: Uint32Array, volume: Float64Array): Set<number> {
  const t = source.triVerts, stride = vertexCount(source);
  const edges = new Map<number, { id: number; net: number }>();
  for (let i = 0; i < byTriangle.length; i++) {
    const id = byTriangle[i];
    if (volume[id] >= 0) continue;
    for (let j = 0; j < 3; j++) {
      const a = t[3 * i + j], b = t[3 * i + (j + 1) % 3];
      const key = a < b ? a * stride + b : b * stride + a;
      const step = a < b ? 1 : -1;
      const edge = edges.get(key);
      if (edge) edge.net += step;
      else edges.set(key, { id, net: step });
    }
  }
  const open = new Set<number>();
  for (const { id, net } of edges.values()) if (net) open.add(id);
  return open;
}

/**
 * One edge's share of a triangle's winding around (x, y), seen from above.
 * Always measured from the lower end, so two triangles agree about the edge they
 * share and a ray through it is counted once.
 */
function edgeTurn(p: Float32Array, a: number, b: number, x: number, y: number): number {
  const up = p[a + 1] <= y;
  if (up === p[b + 1] <= y) return 0;
  const lo = up ? a : b, hi = up ? b : a;
  const side = (p[hi] - p[lo]) * (y - p[lo + 1]) - (p[hi + 1] - p[lo + 1]) * (x - p[lo]);
  return side > 0 ? (up ? 1 : -1) : 0;
}

/** Compact each body's vertex buffer too: unrelated positions would pollute bounds and 3MFs. */
function splitMeshes(source: MeshData, byTriangle: Uint32Array, sizes: number[]): MeshData[] {
  const indices = sizes.map((size) => new Uint32Array(size));
  const vertices = sizes.map(() => new Map<number, number>());
  sizes.fill(0);
  for (let i = 0; i < byTriangle.length; i++) {
    const id = byTriangle[i], map = vertices[id];
    for (let j = 0; j < 3; j++) {
      const original = source.triVerts[3 * i + j];
      let local = map.get(original);
      if (local === undefined) {
        local = map.size;
        map.set(original, local);
      }
      indices[id][sizes[id]++] = local;
    }
  }
  return indices.map((triVerts, id) => {
    const vertProperties = new Float32Array(vertices[id].size * 3);
    for (const [original, local] of vertices[id]) {
      for (let k = 0; k < 3; k++) vertProperties[3 * local + k] = source.vertProperties[3 * original + k];
    }
    return { vertProperties, triVerts };
  });
}

export function bounds(mesh: MeshData): Box3 {
  if (mesh.vertProperties.length === 0) {
    return { min: [0, 0, 0], max: [0, 0, 0] };
  }
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const p = mesh.vertProperties;
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = p[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min, max };
}

export function translateMesh(mesh: MeshData, dx: number, dy: number, dz: number): MeshData {
  const v = Float32Array.from(mesh.vertProperties);
  for (let i = 0; i < v.length; i += 3) {
    v[i] += dx;
    v[i + 1] += dy;
    v[i + 2] += dz;
  }
  return { vertProperties: v, triVerts: Uint32Array.from(mesh.triVerts) };
}

export function scaleMesh(mesh: MeshData, s: number): MeshData {
  const v = Float32Array.from(mesh.vertProperties);
  for (let i = 0; i < v.length; i++) v[i] *= s;
  return { vertProperties: v, triVerts: Uint32Array.from(mesh.triVerts) };
}

/**
 * True when a closed body is wound inward, so cutting into it leaves nothing.
 * The wall of a sealed cavity is part of the body around it. An open surface has
 * no inside.
 */
export function hasInsideOutBody(mesh: MeshData): boolean {
  return sourceBodies(mesh).meshes.some((body) => {
    const volume = signedVolume(body);
    // A corner that is not a number leaves no volume to judge by.
    if (!(volume < 0)) return false;
    const { min, max } = bounds(body);
    // Two coincident sheets have no volume beyond rounding.
    if (-volume < 1e-9 * Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) ** 3) return false;
    return openShells(body, new Uint32Array(body.triVerts.length / 3), Float64Array.of(volume)).size === 0;
  });
}

/** Signed volume via the divergence theorem; positive when winding is outward. */
export function signedVolume(mesh: MeshData): number {
  const p = mesh.vertProperties;
  const t = mesh.triVerts;
  let vol = 0;
  // Measured from the mesh itself, so a small gap far from the origin cannot flip the sign.
  const o = 3 * (t[0] ?? 0), ox = p[o], oy = p[o + 1], oz = p[o + 2];
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3;
    const b = t[i + 1] * 3;
    const c = t[i + 2] * 3;
    const ax = p[a] - ox, ay = p[a + 1] - oy, az = p[a + 2] - oz;
    const bx = p[b] - ox, by = p[b + 1] - oy, bz = p[b + 2] - oz;
    const cx = p[c] - ox, cy = p[c + 1] - oy, cz = p[c + 2] - oz;
    vol +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);
  }
  return vol / 6;
}
