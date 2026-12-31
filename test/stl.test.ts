/** The text form of STL, and what a file the reader cannot use says. */
import { describe, expect, it } from 'vitest';
import { edgeCounts } from '../src/core/geometry';
import { bounds, signedVolume } from '../src/core/mesh';
import { parseStl } from '../src/core/stl';

type Point = [number, number, number];
/** A tetrahedron with legs of 10 mm along each axis, wound outward. */
const O: Point = [-2.5, 0, 0], X: Point = [7.5, 0, 0], Y: Point = [-2.5, 10, 0], Z: Point = [-2.5, 0, 10];
const FACETS: Point[][] = [[O, Y, X], [O, X, Z], [O, Z, Y], [X, Y, Z]];

function ascii(format: (value: number) => string = String, newline = '\n'): string {
  const facets = FACETS.flatMap((corners) => [
    'facet normal 0 0 0', '  outer loop',
    ...corners.map((corner) => `    vertex ${corner.map(format).join(' ')}`),
    '  endloop', 'endfacet',
  ]);
  return ['solid tetrahedron', ...facets, 'endsolid tetrahedron', ''].join(newline);
}

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

describe('text STL', () => {
  it.each([
    ['plain numbers', ascii()],
    ['positive exponents and Windows line ends', ascii((value) => value.toExponential(6).toUpperCase(), '\r\n')],
  ])('loads %s as one closed, welded solid', (_, text) => {
    const mesh = parseStl(bytes(text));
    expect(mesh.vertProperties).toHaveLength(4 * 3);
    expect(mesh.triVerts).toHaveLength(4 * 3);
    expect(edgeCounts(mesh)).toEqual({ free: 0, nonManifold: 0 });
    expect(signedVolume(mesh)).toBeCloseTo(1000 / 6, 4);
    expect(bounds(mesh)).toEqual({ min: [-2.5, 0, 0], max: [7.5, 10, 10] });
  });

  it.each([
    ['is cut off before its first whole facet', bytes(ascii().slice(0, 90)), 'STL contains no triangles'],
    ['has no readable coordinates', bytes(ascii(() => 'nan')), 'STL contains no triangles'],
    ['is not an STL at all', bytes('PK\u0003\u0004 this is a zip'), 'Not a valid STL file'],
    ['is a binary file cut short', binaryCutShort(), 'Not a valid STL file'],
    ['is empty', new ArrayBuffer(0), 'Not a valid STL file'],
  ])('says so when the file %s', (_, buffer, message) => {
    expect(() => parseStl(buffer)).toThrow(message);
  });
});

/** A header promising two triangles, with the second one missing. */
function binaryCutShort(): ArrayBuffer {
  const buffer = new ArrayBuffer(84 + 50);
  new DataView(buffer).setUint32(80, 2, true);
  return buffer;
}
