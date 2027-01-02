import { describe, it, expect } from 'vitest';
import createManifold from 'manifold-3d';
import { clipArtwork, minWallUnderArt, groupRisk } from '../src/core/geometry';
import type { MeshData } from '../src/core/mesh';
import type { Vec2 } from 'manifold-3d';

import { createGroup, stackDepth } from '../src/core/groups';
import { floorHint, wallWarning } from '../src/app/group-rows';
import { setPreference } from '../src/app/preferences-store';
import { FRAME as frame, rectangle as rect } from './fixtures';

const wasm = await createManifold(); wasm.setup();

// 10 mm box: x:[-10,10], y:[-10,10], z:[-10,0].  Top face at z = 0, uniform 10 mm thick.
const boxSolid = wasm.Manifold.cube([20,20,10],true).translate([0,0,-5]);
function meshOf(s: typeof boxSolid): MeshData {
  const m = s.getMesh();
  return { vertProperties: new Float32Array(m.vertProperties), triVerts: new Uint32Array(m.triVerts) };
}
const boxMesh = meshOf(boxSolid);

// Tapered solid: left half (x < 0) is 10 mm thick, right half (x > 0) is 2 mm thick.
// A bounding-box estimate sees 10 mm everywhere and would miss the thin side.
const leftBlock = wasm.Manifold.cube([10,20,10]).translate([-10,-10,-10]); // x:[-10,0], z:[-10,0]
const rightBlock = wasm.Manifold.cube([10,20,2]).translate([0,-10,-2]);     // x:[0,10],  z:[-2,0]
const taperedMesh = meshOf(leftBlock.add(rightBlock));

// Wedge: flat face x:[-10,10] at z = 0 over the full 10 mm thickness, then a
// ramp from the face edge (10,0) down to (14,-4). Artwork hanging past x = 10
// sits over a surface that dips below the face plane, like artwork overhanging
// the edge of a knife-scale handle — the raw ray reads the ramp entry (0.x mm)
// as "wall" even though the exported body is clamped by the 3D boolean.
const wedgePentagon: Vec2[] = [[-10,0],[10,0],[14,4],[14,10],[-10,10]]; // (x, -z)
const wedgeSolid = wasm.CrossSection.evenOdd([wedgePentagon]).extrude(20)
  .rotate([-90,0,0]).translate([0,-10,0]);
const wedgeMesh = meshOf(wedgeSolid);

describe('wall thickness guard', () => {
  it('AC1 — 10 mm box, 3 mm inward group: no risk', () => {
    const risk = groupRisk(boxMesh, frame, [rect(-5,-5,5,5)], 3, 'inward');
    expect(risk).toBeNull();
  });

  it('AC2 — 10 mm box, 11 mm inward group: reports risk and correct wall', () => {
    const risk = groupRisk(boxMesh, frame, [rect(-5,-5,5,5)], 11, 'inward');
    expect(risk).not.toBeNull();
    expect(risk!.wall).toBeCloseTo(10, 1);
  });

  it('AC3 — tapered solid: thin-side risk reported for a contour that spans both sides', () => {
    // vertices at u = ±8 hit both the 10 mm side and the 2 mm side
    const minWall = minWallUnderArt(taperedMesh, frame, [rect(-8,-8,8,8)]);
    expect(minWall).toBeCloseTo(2, 1); // raycast finds 2 mm thin side, not the 10 mm thick side

    const riskDeep = groupRisk(taperedMesh, frame, [rect(-8,-8,8,8)], 3, 'inward');
    expect(riskDeep).not.toBeNull(); // depth 3 > wall 2 → risky

    const riskShallow = groupRisk(taperedMesh, frame, [rect(-8,-8,8,8)], 1, 'inward');
    expect(riskShallow).toBeNull(); // depth 1 < wall 2 → safe
  });

  it('AC4 — outward group: never reported as risky even beyond any wall', () => {
    const risk = groupRisk(boxMesh, frame, [rect(-5,-5,5,5)], 50, 'outward');
    expect(risk).toBeNull();
  });

  it('AC7 — overhanging artwork: off-face samples are not measured as thin wall', () => {
    // Contour spans the face edge: on-face part over 10 mm of material, overhang
    // over the ramp. Pre-fix, the centroid sample (11,0) ray-hit the ramp entry
    // at t = 1 and warned "only 1.0 mm of material" for a 3 mm group.
    const overhang = [rect(9,-2,13,2)];
    expect(groupRisk(wedgeMesh, frame, overhang, 3, 'inward')).toBeNull();
  });

  it('AC8 — overhanging artwork still warns on genuine punch-through under the on-face part', () => {
    // Same overhang, but deeper than the 10 mm of material under the on-face
    // portion: the warning must still fire, measured at the true 10 mm wall.
    const overhang = [rect(9,-2,13,2)];
    const risk = groupRisk(wedgeMesh, frame, overhang, 11, 'inward');
    expect(risk).not.toBeNull();
    expect(risk!.wall).toBeCloseTo(10, 1);
  });

  it('AC9 — fully off-face artwork measures no wall at all', () => {
    // Entirely on the ramp, past the flat face: nothing meaningful to measure
    // from the face plane. Pre-fix this read the ramp entry (~0.2 mm) as wall.
    expect(minWallUnderArt(wedgeMesh, frame, [rect(10.2,-2,13,2)])).toBe(Infinity);
  });

  it('AC10 (spec 0025 AC4) — the wall test runs on the stack’s total, not the insert’s depth', () => {
    // A 1 mm box: a −0.5 group on its own is safe, but two 0.4 mm layers make the
    // pocket 1.3 mm deep and it punches through.
    const thin = meshOf(wasm.Manifold.cube([20, 20, 1], true).translate([0, 0, -0.5]));
    const contour = [rect(-5, -5, 5, 5)];
    const plain = createGroup('Ruby', [], '#ff0000');
    plain.depth = -0.5;
    plain.direction = 'inward';
    expect(groupRisk(thin, frame, contour, stackDepth(plain), plain.direction)).toBeNull();

    const layered = createGroup('Ruby', [], '#ff0000');
    layered.depth = -0.5;
    layered.direction = 'inward';
    layered.underprint = [{ thickness: 0.4, color: '#ffffff' }, { thickness: 0.4, color: '#ffffff' }];
    const total = stackDepth(layered);
    expect(total).toBeCloseTo(1.3, 9);
    const risk = groupRisk(thin, frame, contour, total, layered.direction);
    expect(risk).not.toBeNull();
    expect(risk!.wall).toBeCloseTo(1, 1);
    // The warning names the breakdown, so the fix (lower a layer) is obvious.
    const message = wallWarning('Face 1', layered, total, risk!.wall);
    expect(message).toContain('1.3 mm deep');
    expect(message).toContain('0.5 mm insert');
    expect(message).toContain('2 × 0.4 mm underprint');
  });

  it('AC2 — a depth equal to the wall warns even when the mesh is not exact in float32', () => {
    // Top at z = 7.3, 10.1 mm thick: stored as float32 the wall measures 10.10000014,
    // so a plain comparison let a 10.1 mm pocket cut through without a word.
    const block = meshOf(wasm.Manifold.cube([20, 20, 10.1], true).translate([0, 0, 7.3 - 10.1 / 2]));
    const top = { ...frame, origin: [0, 0, Math.fround(7.3)] as [number, number, number] };
    const contour = [rect(-5, -5, 5, 5)];
    expect(minWallUnderArt(block, top, contour)).toBeGreaterThan(10.1);
    expect(groupRisk(block, top, contour, 10.1, 'inward')).not.toBeNull();
    // Rounding is all the slack there is: any real floor is still safe.
    expect(groupRisk(block, top, contour, 10.09, 'inward')).toBeNull();
  });

  it('AC5 — generation completes normally for a group deeper than the wall', async () => {
    const face = [rect(-10,-10,10,10)];
    const result = await clipArtwork(boxMesh, frame, face, {
      name: 'deep', color: '#ff0000',
      contours: [rect(-5,-5,5,5)],
      fillRule: 'evenodd', direction: 'inward', depth: 11,
    });
    // Manifold intersects the prism with the solid, so the result is clamped to
    // the actual material — it should produce a mesh, not throw.
    expect(result).not.toBeNull();
  });

  it('0037 A1 — thin-floor hint under 0.4 mm; cut-through alone at and past the wall', () => {
    const risk = (depth: number) => groupRisk(boxMesh, frame, [rect(-5,-5,5,5)], depth, 'inward', 0.4);
    expect(risk(9.5)).toBeNull();
    expect(risk(9.6)).toBeNull();
    const group = createGroup('green', [], '#00ff00');
    for (const [depth, left] of [[9.7, '0.30'], [9.9, '0.10']] as const) {
      group.depth = -depth;
      expect(floorHint('Face 1', group, risk(depth)!.floor!))
        .toBe(`Face 1: green leaves ${left} mm of material under it.`);
    }
    for (const depth of [10, 12]) {
      expect(risk(depth)!.wall).toBeCloseTo(10);
      expect(risk(depth)).not.toHaveProperty('floor');
    }
  });

  it('0037 A2 — underprint layers spend the floor too', () => {
    const group = createGroup('green', [], '#00ff00');
    group.depth = -9;
    group.underprint = [{ thickness: 0.4, color: '#ffffff' }, { thickness: 0.4, color: '#000000' }];
    const risk = groupRisk(boxMesh, frame, [rect(-5,-5,5,5)], stackDepth(group), 'inward', 0.4);
    expect(floorHint('Face 1', group, risk!.floor!)).toBe('Face 1: green leaves 0.20 mm of material under it.');
  });

  it('0037 A3 — a floor under 0.01 mm never reads as 0.00', () => {
    const risk = groupRisk(boxMesh, frame, [rect(-5,-5,5,5)], 9.996, 'inward', 0.4);
    const group = createGroup('green', [], '#00ff00');
    expect(floorHint('Face 1', group, risk!.floor!)).toBe('Face 1: green leaves less than 0.01 mm of material under it.');
    // Float noise on an exact hundredth stays that hundredth.
    expect(floorHint('Face 1', group, 10 - 9.99)).toBe('Face 1: green leaves 0.01 mm of material under it.');
  });

  it('0037 A10 — an amount that would print as the minimum reads "just under", in both units', () => {
    const group = createGroup('green', [], '#00ff00');
    const hint = (depth: number) =>
      floorHint('Face 1', group, groupRisk(boxMesh, frame, [rect(-5,-5,5,5)], depth, 'inward', 0.4)!.floor!);
    expect(hint(9.602)).toBe('Face 1: green leaves just under 0.40 mm of material under it.');
    expect(hint(9.61)).toBe('Face 1: green leaves 0.39 mm of material under it.');
    try {
      setPreference('units', 'imperial');
      expect(hint(9.602)).toBe('Face 1: green leaves just under 0.016 in of material under it.');
      expect(hint(9.7)).toBe('Face 1: green leaves 0.012 in of material under it.');
    } finally {
      setPreference('units', 'metric');
    }
  });

  it('finding 10 — wall warning uses owner-approved sentence (cuts through, thinnest)', () => {
    const group = createGroup('ring', [], '#ff0000');
    group.depth = -6;
    group.direction = 'inward';
    expect(wallWarning('Face 1', group, 6, 6))
      .toBe('Face 1: ring cuts through the part: 6.0 mm deep, 6.0 mm of material at its thinnest.');
    expect(wallWarning('Face 1', group, 12, 10))
      .toBe('Face 1: ring cuts through the part: 12.0 mm deep, 10.0 mm of material at its thinnest.');
  });
});
