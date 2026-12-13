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
