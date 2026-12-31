/** Minimal STL reader: binary and ASCII, both returning an indexed triangle mesh. */

import type { Vec3 } from './geometry.js';
import type { MeshData } from './mesh.js';

/**
 * Welds identical corners, so downstream booleans get a manifold mesh rather
 * than 3 independent vertices per triangle.
 */
function welder() {
  const map = new Map<string, number>();
  const verts: number[] = [];
  const tris: number[] = [];
  return {
    corner(x: number, y: number, z: number): void {
      x = quantize(x);
      y = quantize(y);
      z = quantize(z);
      const key = `${x},${y},${z}`;
      let index = map.get(key);
      if (index === undefined) {
        index = verts.length / 3;
        map.set(key, index);
        verts.push(x, y, z);
      }
      tris.push(index);
    },
    /** A trailing triangle without all its corners is dropped. */
    mesh: (): MeshData => ({
      vertProperties: new Float32Array(verts),
      triVerts: new Uint32Array(tris.slice(0, tris.length - tris.length % 3)),
    }),
  };
}

function readBinaryStl(buffer: ArrayBuffer): MeshData | null {
  if (buffer.byteLength < 84) return null;
  const view = new DataView(buffer);
  const count = view.getUint32(80, true);
  const expected = 84 + count * 50;
  if (count === 0 || expected > buffer.byteLength) return null;

  const weld = welder();
  let offset = 84;
  for (let t = 0; t < count; t++) {
    offset += 12; // facet normal, ignored: winding carries orientation
    for (let v = 0; v < 3; v++) {
      weld.corner(view.getFloat32(offset, true), view.getFloat32(offset + 4, true), view.getFloat32(offset + 8, true));
      offset += 12;
    }
    offset += 2; // attribute byte count
  }
  return weld.mesh();
}

function quantize(v: number): number {
  // 1e-6 mm grid: kills float32 noise between duplicated STL vertices without
  // moving geometry perceptibly.
  return Math.round(v * 1e6) / 1e6;
}

/**
 * A corner with whatever stands where its numbers should, or the free-text name
 * on a `solid` line, which can hold the word "vertex". A file written on one line
 * has its first facet after the name. The numbers are only looked at, so a corner
 * that lacks one does not swallow the corner after it.
 */
const CORNER = /^[ \t]*(?:end)?solid\b(?:.*?(?=\bfacet[ \t]+(?:normal|outer)\b)|.*)|vertex(?=\s|$)(?=(?:\s+(\S+))?(?:\s+(\S+))?(?:\s+(\S+))?)/gm;
/** One facet's corners, also in a file that spells the keywords its own way or never closes a facet. */
const FACET = /(?<!end[\s_-]?)(?:facet\s+(?:normal|outer|loop|vertex\s+\S*\d)|outer[\s_-]?loop)[^]*?(?=end[\s_-]?(?:facet|loop)|facet\s+(?:normal|outer|loop|vertex\s+\S*\d)|$)/gi;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const lineOf = (text: string, index: number): number => text.slice(0, index).split(/\r\n|\r|\n/).length;
const isMissing = (token: string | undefined) => token === undefined || token === 'endloop' || token === 'vertex';
const isDamaged = (token: string) => !NUMBER.test(token) || !Number.isFinite(Number(token));
/** `parseFloat` gets a value from it. */
const STARTS_AS_NUMBER = /^[+-]?\.?\d/;

/**
 * How v0.2.0 and earlier found a corner. It cut negative exponents short, or lost
 * the corner, and it also read the name on a `solid` line.
 */
const OLD_VERTEX = /vertex\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)/g;
const OLD_VERTEX_HERE = new RegExp(OLD_VERTEX, 'y');

/** What v0.2.0 made of the corner that starts at `index`, if it saw one. */
function oldCorner(text: string, index: number): string[] | undefined {
  OLD_VERTEX_HERE.lastIndex = index;
  return OLD_VERTEX_HERE.exec(text)?.slice(1);
}

/**
 * Where the damaged corners start. A facet with three sound corners has them all,
 * so any other "vertex" in the file is plain text, such as a comment.
 */
function damagedCorners(text: string): Set<number> {
  const damaged = new Set<number>();
  const corners = text.matchAll(CORNER);
  let found = corners.next().value;
  for (const facet of text.matchAll(FACET)) {
    const end = facet.index + facet[0].length;
    const suspects: number[] = [];
    let sound = 0;
    for (; found && found.index < end; found = corners.next().value) {
      if (found[0] !== 'vertex' || found.index < facet.index) continue;
      if ([found[1], found[2], found[3]].some(isDamaged)) suspects.push(found.index);
      else sound++;
    }
    if (sound < 3) for (const index of suspects) damaged.add(index);
  }
  return damaged;
}

interface TextStl {
  mesh: MeshData;
  /** Where each corner starts in the text. */
  corners: number[];
  /** Line of the first damaged number; only a saved project gets past one. */
  damagedLine?: number;
}

/**
 * The reading of a text STL. A file loaded now is refused when a number is damaged.
 * In a saved project a damaged number is read up to the damage. If nothing is there
 * to read, the corner stays whatever v0.2.0 made of it, so the corners after it keep
 * their place.
 */
function readTextStl(text: string, saved: boolean, exponents: boolean): TextStl {
  const refuse = (index: number, problem: string): never => {
    throw new Error(`This text STL was not loaded: line ${lineOf(text, index)} ${problem}, so the model could have the wrong size or shape. Export it as a binary STL and load that.`);
  };
  const weld = welder();
  const corners: number[] = [];
  let damaged: Set<number> | undefined;
  let damagedAt: number | undefined;
  for (const found of text.matchAll(CORNER)) {
    if (found[0] !== 'vertex') continue;
    let tokens = [found[1], found[2], found[3]];
    if (!saved) {
      if (tokens.some(isMissing)) refuse(found.index, 'has a vertex with fewer than three numbers');
      const bad = tokens.find(isDamaged);
      if (bad !== undefined) refuse(found.index, `has a damaged number, “${bad.slice(0, 24)}”`);
      const small = exponents ? undefined : tokens.find((token) => /e-/i.test(token));
      if (small !== undefined) refuse(found.index, `writes “${small}”, a negative exponent that inlayr would read wrongly`);
    } else if (tokens.some(isDamaged)) {
      damaged ??= damagedCorners(text);
      const plainText = !damaged.has(found.index);
      if (!plainText) damagedAt ??= found.index;
      if (plainText || !tokens.every((token) => STARTS_AS_NUMBER.test(token))) {
        const old = oldCorner(text, found.index);
        if (!old) continue;
        damagedAt ??= found.index;
        tokens = old;
      }
    }
    corners.push(found.index);
    weld.corner(parseFloat(tokens[0]), parseFloat(tokens[1]), parseFloat(tokens[2]));
  }
  return { mesh: weld.mesh(), corners, damagedLine: damagedAt === undefined ? undefined : lineOf(text, damagedAt) };
}

/** What a project from before version 15 made of a text STL that now reads differently. */
export interface OldStl {
  size: Vec3;
  /** Triangles up to here kept their number; one after it can mean another triangle. */
  kept: number;
}

function compareOld(text: string, { mesh, corners }: TextStl): OldStl | undefined {
  const values: number[] = [];
  let kept: number | undefined;
  for (const found of text.matchAll(OLD_VERTEX)) {
    const corner = values.length / 3;
    if (kept === undefined && found.index !== corners[corner]) kept = Math.floor(corner / 3);
    values.push(quantize(parseFloat(found[1])), quantize(parseFloat(found[2])), quantize(parseFloat(found[3])));
  }
  values.length -= values.length % 9;
  const { triVerts, vertProperties } = mesh;
  if (values.length === triVerts.length * 3
    && values.every((value, i) => {
      const now = vertProperties[3 * triVerts[(i / 3) | 0] + i % 3];
      return Math.fround(value) === now || Number.isNaN(value) && Number.isNaN(now);
    })) return undefined;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  values.forEach((value, i) => {
    const axis = i % 3;
    if (value < min[axis]) min[axis] = value;
    if (value > max[axis]) max[axis] = value;
  });
  return { size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]], kept: kept ?? values.length / 9 };
}

/** The text of an ASCII file, or the mesh of a binary one. */
function openStl(buffer: ArrayBuffer): MeshData | string {
  const binary = readBinaryStl(buffer);
  if (binary) return binary;
  const text = new TextDecoder().decode(buffer);
  if (!/solid/i.test(text.slice(0, 200)) || !/facet/i.test(text)) {
    throw new Error('Not a valid STL file');
  }
  return text;
}

function withTriangles<T extends { mesh: MeshData }>(read: T): T {
  if (read.mesh.triVerts.length === 0) throw new Error('STL contains no triangles');
  return read;
}

/** Reads a file loaded now. Without `exponents`, a text file that writes one below zero is refused. */
export function parseStl(buffer: ArrayBuffer, exponents = true): MeshData {
  const file = openStl(buffer);
  return typeof file === 'string' ? withTriangles(readTextStl(file, false, exponents)).mesh : file;
}

export interface SavedStl {
  mesh: MeshData;
  /** First line of a text file with a damaged number. */
  damagedLine?: number;
  /** Set when a project from before version 15 read the file differently. */
  old?: OldStl;
}

/**
 * Exactly the model v0.2.0 made of the file. Its damaged line is the first damaged
 * number, also behind a solid's name, or else the first negative exponent, which
 * that release cut short.
 */
export function readStlAsV020(buffer: ArrayBuffer): SavedStl {
  const file = openStl(buffer);
  if (typeof file !== 'string') return { mesh: file };
  const weld = welder();
  for (const [, x, y, z] of file.matchAll(OLD_VERTEX)) weld.corner(parseFloat(x), parseFloat(y), parseFloat(z));
  const cut = file.search(/vertex(?:\s+\S+){0,2}\s+[+-]?[\d.]*[1-9][\d.]*e-0*[1-9]/i);
  return withTriangles({
    mesh: weld.mesh(),
    damagedLine: readTextStl(file, true, true).damagedLine
      ?? readTextStl(file.replace(/\bsolid\b/gi, ''), true, true).damagedLine
      ?? (cut < 0 ? undefined : lineOf(file, cut)),
  });
}

/** Reads the file a project or draft holds; `compare` for one from before version 15. */
export function readSavedStl(buffer: ArrayBuffer, compare: boolean): SavedStl {
  const file = openStl(buffer);
  if (typeof file !== 'string') return { mesh: file };
  const read = withTriangles(readTextStl(file, true, true));
  return { mesh: read.mesh, damagedLine: read.damagedLine, old: compare ? compareOld(file, read) : undefined };
}
