/** A newly loaded text STL that the saved-project reader would misread is refused (ADR-0041). */
import { describe, expect, it } from 'vitest';
import { parseStl } from '../src/core/stl';

const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

/** A tetrahedron with legs 10, 10 and `z`; `zero` is how the file writes zero. */
function tetrahedron({ x = '10', y = '10', z = '10', zero = '0', name = 't', newline = '\n' } = {}): string {
  const o = `${zero} ${zero} ${zero}`, a = `${x} ${zero} ${zero}`, b = `${zero} ${y} ${zero}`, c = `${zero} ${zero} ${z}`;
  const facets = [[o, b, a], [o, a, c], [o, c, b], [a, b, c]].map((facet) =>
    ['facet normal 0 0 0', 'outer loop', ...facet.map((vertex) => `vertex ${vertex}`), 'endloop', 'endfacet'].join(newline));
  return [`solid ${name}`, ...facets, `endsolid ${name}`, ''].join(newline);
}

const load = (text: string) => parseStl(encode(text), { refuseMisread: true });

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
  ])('loads %s exactly as the saved-project reader does', (_, parts) => {
    const text = tetrahedron(parts);
    const mesh = load(text);
    expect(mesh.triVerts.length).toBe(12);
    expect(mesh).toEqual(parseStl(encode(text)));
  });

  it.each([
    ['a negative exponent in x', { x: '5.000000e-01' }, '“5.000000e-01”, a negative exponent'],
    ['a negative exponent in y', { y: '5E-1' }, '“5E-1”, a negative exponent'],
    ['a negative exponent in z', { z: '5.000000e-01' }, '“5.000000e-01”, a negative exponent'],
    ['exporter noise for zero', { zero: '6.123234e-17' }, '“6.123234e-17”, a negative exponent'],
    ['zero with a negative exponent in x', { zero: '0.000000e-00' }, '“0.000000e-00”, a negative exponent'],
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

  it('keeps the old reading for a saved project', () => {
    const mesh = parseStl(encode(tetrahedron({ z: '5.000000e-01' })));
    expect(Math.max(...mesh.vertProperties)).toBe(10);
    expect(mesh.vertProperties.filter((_, i) => i % 3 === 2)).toContain(5);
  });
});
