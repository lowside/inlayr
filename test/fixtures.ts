/**
 * Shared geometry fixtures for the node tests.
 *
 * Five files had grown their own copy of the same box, frame and rectangle
 * helpers. Duplicated fixtures drift: a test that "covers" a curved edge in one
 * file can quietly use a different box from the test beside it.
 *
 * These are the shapes the specs describe; a test that needs a different one
 * should build it locally and say why.
 */

import type { Frame } from '../src/core/geometry';
import type { MeshData } from '../src/core/mesh';
import type { ManifoldToplevel, Vec2 } from 'manifold-3d';

/** The face every fixture is measured against: +Z through the origin. */
export const FRAME: Frame = { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1] };

/** Axis-aligned rectangle as a closed contour, in face millimetres. */
export const rectangle = (a: number, b: number, c: number, d: number): Vec2[] => [[a, b], [c, b], [c, d], [a, d]];

/** The 20x20 face contour used by the clipping, pocket and clearance specs. */
export const FACE: Vec2[][] = [rectangle(-10, -10, 10, 10)];

/**
 * Three squares on top of each other, red, blue and red, beside `count` blue and then `count` red wavy bands of
 * `points` points each. By fill colour gives red, blue, red, and compares every red band with every blue one:
 * the boxes overlap, the bands do not. So about 2 x count x count x points points are compared.
 * With `overlap` false only the lowest square is there, and no colours overlap, as in a picture traced with cut-out colours.
 */
export function detailedSvg(count: number, points: number, overlap = true): string {
  const side = points / 2, pitch = 20 / count;
  const edge = (x: number) => Array.from({ length: side }, (_, i) =>
    `${(x + (60 * i) / side + (i % 2) * pitch * 0.2).toFixed(4)} ${((100 * i) / side).toFixed(4)}`);
  const bands = (from: number, fill: string) => Array.from({ length: count }, (_, i) =>
    `<path fill="${fill}" d="M${[...edge((from + i) * pitch), ...edge((from + i + 0.5) * pitch).reverse()].join('L')}Z"/>`).join('');
  const square = (inset: number, fill: string) =>
    `<rect x="${inset}" y="${78 + inset}" width="${20 - 2 * inset}" height="${20 - 2 * inset}" fill="${fill}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${square(0, '#ff0000')}${overlap ? square(4, '#0000ff') : ''}${
    bands(0, '#0000ff')}${overlap ? square(8, '#ff0000') : ''}${bands(count, '#ff0000')}</svg>`;
}

/** A manifold solid as the mesh container the geometry code takes. */
export function toMesh(solid: { getMesh(): { vertProperties: Float32Array; triVerts: Uint32Array } }): MeshData {
  const mesh = solid.getMesh();
  return { vertProperties: new Float32Array(mesh.vertProperties), triVerts: new Uint32Array(mesh.triVerts) };
}

/**
 * The standard 20 x 20 x 10 block, top face at z = 0.
 *
 * The caller owns the returned solid and must delete it.
 */
export function boxSolid(kernel: ManifoldToplevel) {
  return kernel.Manifold.cube([20, 20, 10], true).translate([0, 0, -5]);
}
