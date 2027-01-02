/** A text STL loads as it is written; one with a damaged number is refused (spec 0048). */
import { describe, expect, it } from 'vitest';
import { bounds } from '../src/core/mesh';
import { parseStl, readSavedStl } from '../src/core/stl';
import { boxStl } from './e2e/fixtures';

const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

/** A tetrahedron with legs 10, 10 and `z`; `zero` is how the file writes zero. */
function tetrahedron({ x = '10', y = '10', z = '10', zero = '0', name = 't', newline = '\n' } = {}): string {
  const o = `${zero} ${zero} ${zero}`, a = `${x} ${zero} ${zero}`, b = `${zero} ${y} ${zero}`, c = `${zero} ${zero} ${z}`;
  const facets = [[o, b, a], [o, a, c], [o, c, b], [a, b, c]].map((facet) =>
    ['facet normal 0 0 0', 'outer loop', ...facet.map((vertex) => `vertex ${vertex}`), 'endloop', 'endfacet'].join(newline));
  return [`solid ${name}`, ...facets, `endsolid ${name}`, ''].join(newline);
}

const load = (text: string) => parseStl(encode(text));

/** The text form of `boxStl` at the origin, triangle for triangle; the arguments are how the file writes each side. */
function box([x0, x1]: string[], [y0, y1]: string[], [z0, z1]: string[]): string {
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return `solid box\n${faces.map((face) =>
    `facet normal 0 0 0\nouter loop\n${face.map((i) => `vertex ${v[i].join(' ')}\n`).join('')}endloop\nendfacet\n`).join('')}endsolid box\n`;
}

describe('loading a text STL', () => {
  it.each([
    ['a plain decimal', { z: '0.5' }],
    ['no leading digit', { z: '.5' }],
    ['a plus sign', { z: '+0.5' }],
    ['a negative number without a leading digit', { z: '-.5' }],
    ['no digit after the point', { z: '5.' }],
    ['a positive exponent', { x: '1.000000e+01', y: '1E+1', z: '5E0' }],
    // The reader cuts `0.000000e-00` short in z, and gets the same value.
    ['a negative exponent in z that reads the same', { z: '0.000000e-00' }],
    ['CRLF line ends', { z: '0.5', newline: '\r\n' }],
    ['a solid name that mentions vertex', { z: '0.5', name: 'low vertex count' }],
  ])('loads %s, and an older project with it is unchanged', (_, parts) => {
    const text = tetrahedron(parts);
    const mesh = load(text);
    expect(mesh.triVerts.length).toBe(12);
    expect(readSavedStl(encode(text), true)).toEqual({ mesh });
  });

  it.each([
    ['in x', box(['0', '2.000000e-01'], ['0', '20'], ['0', '10']), [0.2, 20, 10]],
    ['in y on one side', box(['0', '20'], ['0', '5E-1'], ['0', '10']), [20, 0.5, 10]],
    ['in z', box(['0', '40'], ['0', '30'], ['0', '8.000000e-01']), [40, 30, 0.8]],
    ['that is zero on the grid', box(['0', '20'], ['0', '20'], ['1e-7', '10']), [20, 20, 10]],
  ])('AC1: loads a small number %s like the binary STL of the same part', (_, text, [x, y, z]) => {
    const mesh = load(text);
    expect(mesh.triVerts).toHaveLength(36);
    expect(mesh).toEqual(parseStl(boxStl(x, y, z, [x / 2, y / 2, z]).slice().buffer));
    expect(bounds(mesh)).toEqual({ min: [0, 0, 0], max: [x, y, z].map(Math.fround) });
  });

  it.each(['part vertex 90 2 -300', 'my facet vertex 90 2 -300'])('AC2: a solid named %j adds no corner', (name) => {
    const mesh = load(box(['0', '20'], ['0', '20'], ['0', '10']).replaceAll('solid box', `solid ${name}`));
    expect(mesh.triVerts).toHaveLength(36);
    expect(bounds(mesh)).toEqual({ min: [0, 0, 0], max: [20, 20, 10] });
  });

  it('loads a file written on one line', () => {
    expect(load(tetrahedron({ z: '5e-1', newline: ' ' })).triVerts).toHaveLength(12);
  });

  it.each([
    ['two points', { z: '1.2.3' }, 'damaged number, “1.2.3”'],
    ['a decimal comma', { z: '1,5' }, 'damaged number, “1,5”'],
    ['an exponent with no digits', { z: '5e' }, 'damaged number, “5e”'],
    ['not a number', { z: 'nan' }, 'damaged number, “nan”'],
    ['a number too large to hold', { z: '1e999' }, 'damaged number, “1e999”'],
    ['a doubled sign', { x: '--1' }, 'damaged number, “--1”'],
    ['a missing number', { z: '' }, 'fewer than three numbers'],
    ['every vertex unreadable', { zero: '0,0' }, 'damaged number, “0,0”'],
  ])('refuses %s', (_, parts, reason) => {
    const text = tetrahedron(parts);
    expect(() => load(text)).toThrow(reason);
    expect(() => load(text)).toThrow(/was not loaded: line \d+ .*binary STL/);
  });

  it('refuses a file cut off inside a vertex, naming the line', () => {
    const text = 'solid t\nfacet normal 0 0 0\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1';
    expect(() => load(text)).toThrow('line 6 has a vertex with fewer than three numbers');
  });

  it('AC15: refuses a negative exponent while the switch is off', () => {
    const text = tetrahedron({ z: '5.000000e-01' });
    expect(() => parseStl(encode(text), false)).toThrow('writes “5.000000e-01”, a negative exponent');
    expect(() => parseStl(encode(text), false)).toThrow(/was not loaded: line \d+ .*binary STL/);
  });
});

describe('a text STL in a saved project', () => {
  const saved = (text: string) => readSavedStl(encode(text), true);

  it('reads a damaged number up to the damage and names its line', () => {
    const text = box(['0', '20'], ['0', '20'], ['0', '5mm']);
    const { mesh, damagedLine, old } = saved(text);
    expect(bounds(mesh).max).toEqual([20, 20, 5]);
    expect(damagedLine).toBe(text.split('\n').findIndex((line) => line.includes('5mm')) + 1);
    expect(old).toBeUndefined();
  });

  it('says how the old reading differed, and which triangles kept their number', () => {
    expect(saved(box(['0', '40'], ['0', '30'], ['0', '8.000000e-01'])).old).toEqual({ size: [40, 30, 8], kept: 12 });
    // Corners lost from the first one on: nothing before them to keep.
    expect(saved(box(['2e-1', '40'], ['0', '30'], ['0', '10'])).old).toMatchObject({ kept: 0 });
    // A name that became corners moved every triangle after it.
    expect(saved(box(['0', '20'], ['0', '20'], ['0', '10']).replace('solid box', 'solid box vertex 90 2 -300')).old)
      .toEqual({ size: [90, 20, 310], kept: 0 });
    // After the last facet it only left one corner over.
    expect(saved(box(['0', '20'], ['0', '20'], ['0', '10']).replace('endsolid box', 'endsolid box vertex 90 2 -300')).old).toBeUndefined();
  });

  it('skips a corner with no number to read, as before, and no corner after it', () => {
    const whole = tetrahedron(), text = whole.replace('vertex 0 10 0', 'vertex 0 nan');
    const { mesh, damagedLine, old } = saved(text);
    expect(damagedLine).toBe(5);
    expect(old).toBeUndefined();
    expect(mesh.triVerts).toHaveLength(9);
    // The corner after it is the second one read.
    expect([...mesh.vertProperties.slice(0, 6)]).toEqual([0, 0, 0, 10, 0, 0]);
  });

  it('names the damaged corner, not a comment before it', () => {
    const text = tetrahedron({ z: 'nan' }).replace('\n', '\n# 12 vertex records\n');
    expect(text.split('\n')[saved(text).damagedLine! - 1]).toBe('vertex 0 0 nan');
  });

  it.each(['# 12 vertex records follow', '; vertex count: 4'])('still refuses a new file with %j', (line) => {
    expect(() => load(tetrahedron().replace('\n', `\n${line}\n`))).toThrow('This text STL was not loaded: line 2 has a damaged number');
  });
});
