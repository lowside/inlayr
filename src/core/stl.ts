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

/**
 * The reading saved projects and drafts were made with. It misreads negative
 * exponents and damaged numbers, but their faces are named by triangle index, so
 * it must not change. New loads are checked by `refuseMisread` instead.
 */
const VERTEX = /vertex\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)/g;
/** A `solid` line (a free-text name), or a vertex with whatever stands where its numbers should. */
const DECLARED = /^[ \t]*(?:end)?solid\b(?!.*\bfacet\b).*|vertex(?=\s|$)(?:\s+(\S+))?(?:\s+(\S+))?(?:\s+(\S+))?/gm;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Throws when `VERTEX` would read something other than what the text says. */
function refuseMisread(text: string): void {
  const current = new RegExp(VERTEX);
  for (const declared of text.matchAll(DECLARED)) {
    if (!declared[0].startsWith('vertex')) {
      current.lastIndex = declared.index + declared[0].length;
      continue;
    }
    const tokens = declared.slice(1);
    let problem: string | undefined;
    if (tokens.some((token) => token === undefined || token === 'endloop' || token === 'vertex')) {
      problem = 'has a vertex with fewer than three numbers';
    } else {
      const damaged = tokens.find((token) => !NUMBER.test(token) || !Number.isFinite(Number(token)));
      if (damaged !== undefined) {
        problem = `has a damaged number, “${damaged.slice(0, 24)}”`;
      } else {
        const read = current.exec(text);
        if (read?.index !== declared.index
          || tokens.some((token, i) => quantize(parseFloat(read[i + 1])) !== quantize(Number(token)))) {
          // Only a negative exponent makes a well-formed number read differently.
          problem = `writes “${tokens.find((token) => /e-/i.test(token))}”, a negative exponent that inlayr would read wrongly`;
        }
      }
    }
    if (problem) {
      const line = text.slice(0, declared.index).split(/\r\n|\r|\n/).length;
      throw new Error(`This text STL was not loaded: line ${line} ${problem}, so the model could have the wrong size or shape. Export it as a binary STL and load that.`);
    }
  }
}

function readAsciiStl(text: string): MeshData {
  const map = new Map<string, number>();
  const verts: number[] = [];
  const tris: number[] = [];
  const re = new RegExp(VERTEX);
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

export interface StlOptions {
  /** For a file the user is loading now: refuse a text STL that would be misread. */
  refuseMisread?: boolean;
}

export function parseStl(buffer: ArrayBuffer, options: StlOptions = {}): MeshData {
  const binary = readBinaryStl(buffer);
  if (binary) return binary;
  const text = new TextDecoder().decode(buffer);
  if (!/solid/i.test(text.slice(0, 200)) || !/facet/i.test(text)) {
    throw new Error('Not a valid STL file');
  }
  if (options.refuseMisread) refuseMisread(text);
  const mesh = readAsciiStl(text);
  if (mesh.triVerts.length === 0) throw new Error('STL contains no triangles');
  return mesh;
}
