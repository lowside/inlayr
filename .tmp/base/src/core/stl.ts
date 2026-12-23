/** Minimal STL reader: binary and ASCII, both returning an indexed triangle mesh. */

import type { MeshData } from './mesh.js';

function readBinaryStl(buffer: ArrayBuffer): MeshData | null {
  if (buffer.byteLength < 84) return null;
  const view = new DataView(buffer);
  const count = view.getUint32(80, true);
  const expected = 84 + count * 50;
  if (count === 0 || expected > buffer.byteLength) return null;

  // Weld identical vertices so downstream booleans get a manifold mesh rather
  // than 3 independent vertices per triangle.
  const map = new Map<string, number>();
  const verts: number[] = [];
  const tris = new Uint32Array(count * 3);
  const keyOf = (x: number, y: number, z: number) => `${x},${y},${z}`;

  let offset = 84;
  for (let t = 0; t < count; t++) {
    offset += 12; // facet normal, ignored: winding carries orientation
    for (let v = 0; v < 3; v++) {
      const x = quantize(view.getFloat32(offset, true));
      const y = quantize(view.getFloat32(offset + 4, true));
      const z = quantize(view.getFloat32(offset + 8, true));
      offset += 12;
      const key = keyOf(x, y, z);
      let index = map.get(key);
      if (index === undefined) {
        index = verts.length / 3;
        map.set(key, index);
        verts.push(x, y, z);
      }
      tris[t * 3 + v] = index;
    }
    offset += 2; // attribute byte count
  }
  return { vertProperties: new Float32Array(verts), triVerts: tris };
}

function quantize(v: number): number {
  // 1e-6 mm grid: kills float32 noise between duplicated STL vertices without
  // moving geometry perceptibly.
  return Math.round(v * 1e6) / 1e6;
}

function readAsciiStl(text: string): MeshData {
  const map = new Map<string, number>();
  const verts: number[] = [];
  const tris: number[] = [];
  const re = /vertex\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)/g;
  let m: RegExpExecArray | null;
  let current: number[] = [];
  while ((m = re.exec(text)) !== null) {
    const x = quantize(parseFloat(m[1]));
    const y = quantize(parseFloat(m[2]));
    const z = quantize(parseFloat(m[3]));
    const key = `${x},${y},${z}`;
    let index = map.get(key);
    if (index === undefined) {
      index = verts.length / 3;
      map.set(key, index);
      verts.push(x, y, z);
    }
    current.push(index);
    if (current.length === 3) {
      tris.push(current[0], current[1], current[2]);
      current = [];
    }
  }
  return { vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tris) };
}

export function parseStl(buffer: ArrayBuffer): MeshData {
  const binary = readBinaryStl(buffer);
  if (binary) return binary;
  const text = new TextDecoder().decode(buffer);
  if (!/solid/i.test(text.slice(0, 200)) || !/facet/i.test(text)) {
    throw new Error('Not a valid STL file');
  }
  const mesh = readAsciiStl(text);
  if (mesh.triVerts.length === 0) throw new Error('STL contains no triangles');
  return mesh;
}
