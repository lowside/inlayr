import { describe, expect, it } from 'vitest';
import { faceNames, listFaces, wallName } from '../src/app/face-candidates';
import { selectFace } from '../src/core/faces';
import type { MeshData } from '../src/core/mesh';
import { parseStl } from '../src/core/stl';
import { boxStl, hollowBoxStl, splitTopStl } from './e2e/fixtures';

const mesh = (stl: Uint8Array) => parseStl(stl.buffer as ArrayBuffer);
const names = (source: MeshData, units: 'metric' | 'imperial' = 'metric', added: Record<number, string> = {}) =>
  faceNames(listFaces(source).faces, units, (triangle) => added[triangle]);

/** Separate copies of meshes in one soup. */
function merge(...meshes: MeshData[]): MeshData {
  const vertProperties: number[] = [], triVerts: number[] = [];
  for (const part of meshes) {
    const base = vertProperties.length / 3;
    vertProperties.push(...part.vertProperties);
    triVerts.push(...part.triVerts.map((vertex) => vertex + base));
  }
  return { vertProperties: new Float32Array(vertProperties), triVerts: new Uint32Array(triVerts) };
}

/** One triangle on its own per entry, facing up, turned `degrees` about X. */
function plates(count: number, degrees = 0): MeshData {
  const sin = Math.sin(degrees * Math.PI / 180), cos = Math.cos(degrees * Math.PI / 180);
  const vertProperties = new Float32Array(count * 9), triVerts = new Uint32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const x = (i % 100) * 3, y = Math.floor(i / 100) * 3;
    // Longer legs on later plates, so every area differs.
    const leg = 1 + i / count;
    vertProperties.set([x, y, 0, x + leg, y, 0, x, y + leg * cos, leg * sin], i * 9);
    triVerts.set([i * 3, i * 3 + 1, i * 3 + 2], i * 3);
  }
  return { vertProperties, triVerts };
}

describe('the keyboard face list (spec 0055)', () => {
  const box = mesh(boxStl());

  it('lists a box by side, with sizes in the chosen units', () => {
    expect(names(box)).toEqual([
      'Top 1 · 20 × 20 mm', 'Front 1 · 20 × 10 mm', 'Right 1 · 20 × 10 mm',
      'Back 1 · 20 × 10 mm', 'Left 1 · 20 × 10 mm', 'Bottom 1 · 20 × 20 mm',
    ]);
    expect(names(box, 'imperial')[1]).toBe('Front 1 · 0.787 × 0.394 in');
    expect(listFaces(box).faces[0]!.region).toEqual(selectFace(box, listFaces(box).faces[0]!.triangle).triangles);
  });

  it('numbers by area, and places equal sizes from the middle of the model', () => {
    const pads = merge(mesh(boxStl(10, 10, 5, [-20, 0, 5])), mesh(boxStl(10, 10, 5, [20, 0, 5])), mesh(boxStl(30, 30, 5, [0, 40, 5])));
    const top = names(pads, 'metric', { [listFaces(pads).faces[0]!.triangle]: 'Face 1' }).filter((name) => name.startsWith('Top'));
    expect(top).toEqual([
      'Top 1 · 30 × 30 mm · Body 3 · added as Face 1',
      'Top 2 · 10 × 10 mm · Body 1 · centre X −20, Y −25, Z 3 mm',
      'Top 3 · 10 × 10 mm · Body 2 · centre X 20, Y −25, Z 3 mm',
    ]);
  });

  it('names a round wall the same way (spec 0047)', () => {
    expect(wallName(1, { width: 125.6, height: 40 }, null, 'metric', undefined)).toBe('Round wall 1 · 126 × 40 mm');
    expect(wallName(2, { width: 125.6, height: 40 }, 3, 'metric', 'Face 2')).toBe('Round wall 2 · 126 × 40 mm · Body 3 · added as Face 2');
    expect(wallName(1, { width: 25.4, height: 12.7 }, null, 'imperial', undefined)).toBe('Round wall 1 · 1 × 0.5 in');
  });

  it('rounds each side to whole millimetres', () => {
    expect(names(mesh(boxStl(60.4, 44.6, 10)))[0]).toBe('Top 1 · 60 × 45 mm');
  });

  it('marks a face more than a degree off its side as tilted', () => {
    expect(names(plates(1, 0.5))[0]).not.toContain('tilted');
    expect(names(plates(1, 3))[0]).toContain('· tilted');
  });

  it('takes a flat face split by slivers once, and every face of a hollow box', () => {
    expect(listFaces(mesh(splitTopStl())).faces.filter((face) => face.side === 'Top')).toHaveLength(1);
    expect(listFaces(mesh(hollowBoxStl())).total).toBe(12);
  });

  it('lists at most 100 a side, and counts them all', () => {
    const list = listFaces(plates(5000));
    expect(list.total).toBe(5000);
    expect(list.faces).toHaveLength(100);
    expect(list.faces.map((face) => face.number)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(list.faces[0]!.triangle).toBe(4999);
  });
});
