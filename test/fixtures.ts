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
