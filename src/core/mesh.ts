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
  const edges = new Map<string, number>();
  const t = source.triVerts;
  for (let i = 0; i < count; i++) {
    parent[i] = i;
    for (let j = 0; j < 3; j++) {
      const a = t[3 * i + j], b = t[3 * i + (j + 1) % 3];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const other = edges.get(key);
      if (other === undefined) edges.set(key, i);
      else parent[root(i)] = root(other);
    }
  }

  // Assign ids only after all joins. The first encounter is the minimum
  // triangle of a shell, even when two bodies' triangles are interleaved.
  let { byTriangle, sizes } = numberInOrder(count, root);
  const owners = sizes.length > 1 ? cavityOwners(source, byTriangle, sizes.length) : null;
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
function cavityOwners(source: MeshData, byTriangle: Uint32Array, shells: number): Uint32Array | null {
  const p = source.vertProperties, t = source.triVerts;
  // Measure from each shell's own first vertex: far from the origin, a small
  // shell's sign would otherwise drown in rounding.
  const anchor = new Int32Array(shells).fill(-1);
  const volume = new Float64Array(shells);
  // The largest triangle's centroid stands for its shell. A corner could touch
  // the enclosing shell; the middle of a face cannot.
  const largest = new Uint32Array(shells);
  const area = new Float64Array(shells).fill(-1);
  for (let i = 0; i < byTriangle.length; i++) {
    const id = byTriangle[i];
    const a = 3 * t[3 * i], b = 3 * t[3 * i + 1], c = 3 * t[3 * i + 2];
    if (anchor[id] < 0) anchor[id] = a;
    const o = anchor[id];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    volume[id] += nx * (p[a] - p[o]) + ny * (p[a + 1] - p[o + 1]) + nz * (p[a + 2] - p[o + 2]);
    const size = nx * nx + ny * ny + nz * nz;
    if (size > area[id]) { area[id] = size; largest[id] = i; }
  }
  if (volume.every((value) => value >= 0)) return null;

  const open = openShells(source, byTriangle, volume);
  const cavities: { id: number; x: number; y: number; z: number; crossings: Map<number, number> }[] = [];
  for (let id = 0; id < shells; id++) {
    if (volume[id] >= 0 || open.has(id)) continue;
    const at = (k: number) => {
      const i = 3 * largest[id];
      return (p[3 * t[i] + k] + p[3 * t[i + 1] + k] + p[3 * t[i + 2] + k]) / 3;
    };
    cavities.push({ id, x: at(0), y: at(1), z: at(2), crossings: new Map() });
  }

  // One pass over the outward shells, casting a ray up from every cavity. Sorted
  // by x, a triangle meets only the cavities below or above it.
  cavities.sort((a, b) => a.x - b.x);
  for (let i = 0; i < byTriangle.length; i++) {
    const id = byTriangle[i];
    if (!(volume[id] > 0)) continue;
    const a = 3 * t[3 * i], b = 3 * t[3 * i + 1], c = 3 * t[3 * i + 2];
    const minX = Math.min(p[a], p[b], p[c]), maxX = Math.max(p[a], p[b], p[c]);
    let lo = 0, hi = cavities.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cavities[mid].x < minX) lo = mid + 1; else hi = mid;
    }
    for (; lo < cavities.length && cavities[lo].x <= maxX; lo++) {
      const { x, y, z, crossings } = cavities[lo];
      const turn = edgeTurn(p, a, b, x, y) + edgeTurn(p, b, c, x, y) + edgeTurn(p, c, a, x, y);
      if (!turn) continue;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const height = p[a + 2] - (nx * (x - p[a]) + ny * (y - p[a + 1])) / nz;
      if (height > z) crossings.set(id, (crossings.get(id) ?? 0) + turn);
    }
  }

  const owners = Uint32Array.from({ length: shells }, (_, id) => id);
  let joined = false;
  for (const { id, crossings } of cavities) {
    let owner = id;
    for (const [shell, turns] of crossings) {
      if (turns > 0 && (owner === id || volume[shell] < volume[owner])) owner = shell;
    }
    if (owner !== id) joined = true;
    owners[id] = owner;
  }
  return joined ? owners : null;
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

/** Signed volume via the divergence theorem; positive when winding is outward. */
export function signedVolume(mesh: MeshData): number {
  const p = mesh.vertProperties;
  const t = mesh.triVerts;
  let vol = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3;
    const b = t[i + 1] * 3;
    const c = t[i + 2] * 3;
    const ax = p[a], ay = p[a + 1], az = p[a + 2];
    const bx = p[b], by = p[b + 1], bz = p[b + 2];
    const cx = p[c], cy = p[c + 1], cz = p[c + 2];
    vol +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);
  }
  return vol / 6;
}
