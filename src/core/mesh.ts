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

/** Indexed shells in first-triangle order. Never weld here: STL already did; 3MF did not. */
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
  const ids = new Map<number, number>();
  const byTriangle = new Uint32Array(count);
  const sizes: number[] = [];
  for (let i = 0; i < count; i++) {
    const representative = root(i);
    let id = ids.get(representative);
    if (id === undefined) {
      id = ids.size;
      ids.set(representative, id);
      sizes.push(0);
    }
    byTriangle[i] = id;
    sizes[id] += 3;
  }
  const meshes = sizes.length === 1 ? [source] : splitMeshes(source, byTriangle, sizes);
  const result = { byTriangle, meshes };
  components.set(source, result);
  return result;
}

/** Compact each shell's vertex buffer too: unrelated positions would pollute bounds and 3MFs. */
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
