/**
 * Deterministic unit tests for src/core/dimensions.ts (spec 0036).
 *
 * Tests run in node via Vitest; no browser or manifold required.
 *
 * Coverage:
 *   - artworkDimensions: pre-rotation width/height from |scaleX| × svgBounds,
 *     mirrors, rotation invariance, zero/degenerate objects, multi-object union
 *   - widthToScale / heightToScale: basic setting, aspect lock, mirror
 *     preservation, zero-span guard, non-finite guard, decimal inches
 *   - fitAndCenter: demo vs ordinary-import coverage, margin, centering,
 *     rotation preserved, mirror preserved, empty objects
 *   - centerPlacement: sets x=0 y=0, leaves scale/rotation
 *   - Immutability: pure functions do not mutate arguments
 *   - Project round-trip: scaleX/Y produced survive serialize/parse rounding
 */

import { describe, expect, it } from 'vitest';
import {
  artworkDimensions,
  centerPlacement,
  fitAndCenter,
  heightToScale,
  widthToScale,
} from '../src/core/dimensions';
import type { ArtworkDimensions } from '../src/core/dimensions';
import { createGroup, defaultPlacement, effectivePlacement, fitScale } from '../src/core/groups';
import type { Placement } from '../src/core/groups';
import { parse, PROJECT_VERSION, serialize } from '../src/core/project';
import type { SerializeFace } from '../src/core/project';
import type { Artwork } from '../src/core/svg-artwork';
import { toMillimetres } from '../src/core/units';

/* ---- shared fixtures ---- */

/**
 * Minimal Artwork with given SVG-space bounds.
 * artworkBounds() reads .bounds directly, so contours can be empty for pure
 * dimension tests; they are populated only for the round-trip test.
 */
function art(minX: number, minY: number, maxX: number, maxY: number): Artwork {
  return {
    name: 'art', color: '#000000',
    contours: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]],
    regions: [[[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]]],
    fillRule: 'evenodd', direction: 'inward', depth: -0.5, group: null,
    bounds: { min: [minX, minY], max: [maxX, maxY] },
  };
}

/** 10 × 10 SVG-unit square centred at the origin. */
const sq10 = () => art(-5, -5, 5, 5);

/* ===========================================================================
   artworkDimensions
   =========================================================================*/

describe('artworkDimensions', () => {
  it('width = |scaleX| × svgWidth, height = |scaleY| × svgHeight (AC1)', () => {
    const p: Placement = { x: 0, y: 0, rotation: 0, scaleX: 2.5, scaleY: 1 };
    const { width, height } = artworkDimensions(p, [sq10()]);
    expect(width).toBeCloseTo(25);  // 2.5 × 10
    expect(height).toBeCloseTo(10); // 1.0 × 10
  });

  it('rotation does not affect local dimensions (AC1)', () => {
    const objects = [sq10()];
    const without: ArtworkDimensions = artworkDimensions(
      { x: 0, y: 0, rotation: 0, scaleX: 2.5, scaleY: 1 }, objects);
    const rotated: ArtworkDimensions = artworkDimensions(
      { x: 0, y: 0, rotation: 45, scaleX: 2.5, scaleY: 1 }, objects);
    expect(rotated.width).toBeCloseTo(without.width);
    expect(rotated.height).toBeCloseTo(without.height);
  });

  it('negative (mirrored) scaleX gives positive width (AC2)', () => {
    const p: Placement = { x: 0, y: 0, rotation: 0, scaleX: -2.5, scaleY: 1 };
    const { width, height } = artworkDimensions(p, [sq10()]);
    expect(width).toBeCloseTo(25);
    expect(height).toBeCloseTo(10);
  });

  it('negative scaleY gives positive height', () => {
    const p: Placement = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: -3 };
    expect(artworkDimensions(p, [sq10()]).height).toBeCloseTo(30);
  });

  it('empty objects array returns zero dimensions (AC3)', () => {
    const { width, height } = artworkDimensions(defaultPlacement(), []);
    expect(width).toBe(0);
    expect(height).toBe(0);
  });

  it('single-point object (zero span) returns zero dimensions (AC3)', () => {
    // Both axes degenerate: bounds min === max
    const { width, height } = artworkDimensions(
      { x: 0, y: 0, rotation: 0, scaleX: 2, scaleY: 2 },
      [art(5, 5, 5, 5)]);
    expect(width).toBe(0);
    expect(height).toBe(0);
  });

  it('x-axis degenerate (vertical line) gives zero width, nonzero height', () => {
    const p: Placement = { x: 0, y: 0, rotation: 0, scaleX: 2, scaleY: 2 };
    const { width, height } = artworkDimensions(p, [art(3, -5, 3, 5)]);
    expect(width).toBe(0);
    expect(height).toBeCloseTo(20); // 2 × 10
  });

  it('union bounds of multiple objects (AC9 precursor)', () => {
    // Object A: x ∈ [−3, 3], Object B: x ∈ [10, 14] → union x ∈ [−3, 14] = 17 wide
    const a = art(-3, -3, 3, 3);  // 6 × 6 SVG units
    const b = art(10, -2, 14, 2); // 4 × 4 SVG units, offset
    const p: Placement = { x: 0, y: 0, rotation: 45, scaleX: 2, scaleY: 2 };
    const { width, height } = artworkDimensions(p, [a, b]);
    expect(width).toBeCloseTo(34);  // 2 × 17
    expect(height).toBeCloseTo(12); // 2 × (3 − (−3)) = 2 × 6
  });

  it('applies effective placement (group scope scenario)', () => {
    // Shared: scaleX=2, scaleY=2, rotation=30°.  Group: scaleX=1, scaleY=1, rotation=15°
    // effective.scaleX = 2 × 1 = 2, effective.rotation = 45° (doesn't matter).
    const groupPlacement: Placement = { x: 0, y: 0, rotation: 15, scaleX: 1, scaleY: 1 };
    const shared: Placement = { x: 0, y: 0, rotation: 30, scaleX: 2, scaleY: 2 };
    const eff = effectivePlacement(groupPlacement, shared);
    // eff.scaleX = 2, eff.rotation = 45 — rotation does not affect dimensions
    const { width, height } = artworkDimensions(eff, [sq10()]);
    expect(width).toBeCloseTo(20);  // 2 × 10
    expect(height).toBeCloseTo(20);
  });
});

/* ===========================================================================
   widthToScale
   =========================================================================*/

describe('widthToScale', () => {
  const objects = [sq10()]; // svgWidth = 10

  it('sets scaleX to width / svgWidth (AC4)', () => {
    const r = widthToScale(objects, 25, 1, 1, false);
    expect(r).not.toBeNull();
    expect(r!.scaleX).toBeCloseTo(2.5);
    expect(r!.scaleY).toBe(1); // unlocked: scaleY unchanged
  });

  it('locked aspect preserves scaleY/scaleX ratio (AC5)', () => {
    // Current: scaleX=1, scaleY=1 → ratio=1; new width=25 → both become 2.5
    const r = widthToScale(objects, 25, 1, 1, true);
    expect(r).not.toBeNull();
    expect(r!.scaleX).toBeCloseTo(2.5);
    expect(r!.scaleY).toBeCloseTo(2.5);
  });

  it('locked aspect with anisotropic original', () => {
    // scaleX=2, scaleY=1 → ratio = 1/2; new width=40 → scaleX=4, scaleY=2
    const r = widthToScale(objects, 40, 2, 1, true);
    expect(r).not.toBeNull();
    expect(r!.scaleX).toBeCloseTo(4);
    expect(r!.scaleY).toBeCloseTo(2); // 4 × (1/2)
  });

  it('decimal inches value (AC6)', () => {
    // 1 inch = 25.4 mm; svgWidth = 10 → scaleX = 25.4 / 10 = 2.54
    const widthMm = toMillimetres(1, 'imperial');
    const r = widthToScale(objects, widthMm, 1, 1, false);
    expect(r).not.toBeNull();
    expect(r!.scaleX).toBeCloseTo(2.54);
  });

  it('preserves mirror: negative scaleX stays negative (AC7)', () => {
    const r = widthToScale(objects, 25, -1, 1, false);
    expect(r).not.toBeNull();
    expect(r!.scaleX).toBeCloseTo(-2.5); // mirror preserved
    expect(r!.scaleX).toBeLessThan(0);
  });

  it('preserves mirror on both axes when locked', () => {
    const r = widthToScale(objects, 25, -1, -1, true);
    expect(r).not.toBeNull();
    expect(r!.scaleX).toBeCloseTo(-2.5);
    expect(r!.scaleY).toBeCloseTo(-2.5);
  });

  it('returns null for non-finite width (AC8)', () => {
    expect(widthToScale(objects, Infinity, 1, 1, false)).toBeNull();
    expect(widthToScale(objects, NaN, 1, 1, false)).toBeNull();
  });

  it('returns null for zero width (AC8)', () => {
    expect(widthToScale(objects, 0, 1, 1, false)).toBeNull();
  });

  it('returns null for negative width (AC8)', () => {
    expect(widthToScale(objects, -5, 1, 1, false)).toBeNull();
  });

  it('returns null for zero svgWidth (AC8)', () => {
    // object is a vertical line: bounds.max.x === bounds.min.x
    expect(widthToScale([art(3, -5, 3, 5)], 10, 1, 1, false)).toBeNull();
  });

  it('zero scaleX denominator on locked: scaleY unchanged', () => {
    // If currentScaleX is 0, ratio cannot be computed; leave scaleY as-is
    const r = widthToScale(objects, 25, 0, 1, true);
    // scaleX = ±2.5 (sign of 0 is positive), scaleY unchanged per documented contract
    expect(r).not.toBeNull();
    expect(r!.scaleY).toBe(1);
  });

  it('does not mutate the objects array (AC12)', () => {
    const snap = JSON.stringify(objects);
    widthToScale(objects, 30, 1, 1, true);
    expect(JSON.stringify(objects)).toBe(snap);
  });
});

/* ===========================================================================
   heightToScale
   =========================================================================*/

describe('heightToScale', () => {
  const objects = [sq10()]; // svgHeight = 10

  it('sets scaleY to height / svgHeight', () => {
    const r = heightToScale(objects, 20, 1, 1, false);
    expect(r).not.toBeNull();
    expect(r!.scaleY).toBeCloseTo(2);
    expect(r!.scaleX).toBe(1); // unlocked
  });

  it('locked aspect preserves scaleX/scaleY ratio', () => {
    // scaleX=1, scaleY=1; new height=20 → both become 2
    const r = heightToScale(objects, 20, 1, 1, true);
    expect(r).not.toBeNull();
    expect(r!.scaleX).toBeCloseTo(2);
    expect(r!.scaleY).toBeCloseTo(2);
  });

  it('locked aspect with anisotropic original', () => {
    // scaleX=1, scaleY=2 → ratio = 1/2; new height=40 → scaleY=4, scaleX=2
    const r = heightToScale(objects, 40, 1, 2, true);
    expect(r).not.toBeNull();
    expect(r!.scaleY).toBeCloseTo(4);
    expect(r!.scaleX).toBeCloseTo(2);
  });

  it('preserves mirror on scaleY', () => {
    const r = heightToScale(objects, 20, 1, -1, false);
    expect(r).not.toBeNull();
    expect(r!.scaleY).toBeCloseTo(-2);
  });

  it('decimal inches', () => {
    const heightMm = toMillimetres(0.5, 'imperial'); // 12.7 mm
    const r = heightToScale(objects, heightMm, 1, 1, false);
    expect(r).not.toBeNull();
    expect(r!.scaleY).toBeCloseTo(1.27); // 12.7 / 10
  });

  it('returns null for non-finite, zero or negative height', () => {
    expect(heightToScale(objects, 0, 1, 1, false)).toBeNull();
    expect(heightToScale(objects, -1, 1, 1, false)).toBeNull();
    expect(heightToScale(objects, NaN, 1, 1, false)).toBeNull();
  });

  it('returns null for zero svgHeight', () => {
    expect(heightToScale([art(-5, 3, 5, 3)], 10, 1, 1, false)).toBeNull();
  });

  it('does not mutate the objects array (AC12)', () => {
    const objects2 = [sq10()];
    const snap = JSON.stringify(objects2);
    heightToScale(objects2, 30, 1, 1, true);
    expect(JSON.stringify(objects2)).toBe(snap);
  });
});

/* ===========================================================================
   fitAndCenter
   =========================================================================*/

describe('fitAndCenter', () => {
  /**
   * Logo-like 2.9:1 artwork: svgWidth=29, svgHeight=10.
   *
   * On a 60×25 mm face:
   *   fitScale radius fit → scale = 30 × 0.9 / 29 ≈ 0.931 → width ≈ 27 mm (45%)
   *   fitAndCenter box fit → scale = min(54/29, 22.5/10) ≈ 1.862 → width ≈ 54 mm (90%)
   *
   * This is the documented ordinary-import vs demo-fit difference (AC9).
   */
  const logoArt = () => art(-14.5, -5, 14.5, 5); // 29 wide, 10 tall SVG units
  const faceBox = { width: 60, height: 25 };
  const svgWidth = 29;

  it('fits artwork to face rectangle with margin 0.9 (AC9)', () => {
    const p = fitAndCenter(defaultPlacement(), [logoArt()], faceBox);
    const placedWidth = p.scaleX * svgWidth;
    // min(60×0.9/29, 25×0.9/10) = min(1.862, 2.25) = 1.862 → 54mm
    expect(placedWidth).toBeCloseTo(54, 0);
    expect(placedWidth).toBeGreaterThan(60 * 0.8); // >80% coverage
  });

  it('ordinary import radius fit gives far less coverage than fitAndCenter (AC9)', () => {
    const radiusScale = fitScale([logoArt()], 30); // faceExtent = 30
    const radiusWidth = radiusScale * svgWidth;
    // 30×0.9/max(29,10) = 27/29 × 29 = 27 mm
    expect(radiusWidth).toBeCloseTo(27, 0);
    expect(radiusWidth).toBeLessThan(40); // confirmed by existing example-asset test

    const fittedWidth = fitAndCenter(defaultPlacement(), [logoArt()], faceBox).scaleX * svgWidth;
    // fitAndCenter uses the box, not the radius → ≈54mm
    expect(fittedWidth).toBeGreaterThan(radiusWidth * 1.5);
  });

  it('centres: x=0, y=0 (AC10)', () => {
    const p = { x: 7, y: -3, rotation: 20, scaleX: 1.5, scaleY: 1.5 };
    const r = fitAndCenter(p, [sq10()], { width: 60, height: 25 });
    expect(r.x).toBe(0);
    expect(r.y).toBe(0);
  });

  it('preserves rotation (AC10)', () => {
    const p = { x: 0, y: 0, rotation: 37, scaleX: 1, scaleY: 1 };
    const r = fitAndCenter(p, [sq10()], { width: 60, height: 25 });
    expect(r.rotation).toBe(37);
  });

  it('preserves mirror on scaleX (negative)', () => {
    const p = { x: 0, y: 0, rotation: 0, scaleX: -1, scaleY: 1 };
    const r = fitAndCenter(p, [sq10()], { width: 60, height: 25 });
    expect(r.scaleX).toBeLessThan(0); // mirror preserved
  });

  it('preserves mirror on both axes', () => {
    const p = { x: 0, y: 0, rotation: 0, scaleX: -1, scaleY: -1 };
    const r = fitAndCenter(p, [sq10()], { width: 60, height: 25 });
    expect(r.scaleX).toBeLessThan(0);
    expect(r.scaleY).toBeLessThan(0);
  });

  it('custom margin scales proportionally', () => {
    const r50 = fitAndCenter(defaultPlacement(), [logoArt()], faceBox, 0.5);
    const r90 = fitAndCenter(defaultPlacement(), [logoArt()], faceBox, 0.9);
    // Both place the same artwork; the 50% margin fits half the 90% scale
    expect(r50.scaleX).toBeCloseTo(r90.scaleX * (0.5 / 0.9), 5);
  });

  it('empty objects: returns placement unchanged', () => {
    const p: Placement = { x: 7, y: -3, rotation: 20, scaleX: 1.5, scaleY: 1.5 };
    const r = fitAndCenter(p, [], { width: 60, height: 25 });
    expect(r.x).toBe(p.x);
    expect(r.y).toBe(p.y);
    expect(r.scaleX).toBe(p.scaleX);
  });

  it('zero svgWidth only: limited by height axis', () => {
    // Object spans only the Y axis: 10 units tall, 0 wide
    const r = fitAndCenter(defaultPlacement(), [art(3, -5, 3, 5)], faceBox);
    // scale = 25×0.9/10 = 2.25
    expect(r.scaleY).toBeCloseTo(2.25, 5);
    expect(r.scaleX).toBeCloseTo(2.25, 5); // uniform
  });

  it('zero svgHeight only: limited by width axis', () => {
    const r = fitAndCenter(defaultPlacement(), [art(-14.5, 3, 14.5, 3)], faceBox);
    // scale = 60×0.9/29 ≈ 1.862
    expect(r.scaleX).toBeCloseTo(60 * 0.9 / 29, 5);
  });

  it('does not mutate placement or objects (AC12)', () => {
    const p: Placement = { x: 7, y: -3, rotation: 20, scaleX: 1.5, scaleY: 1.5 };
    const objs = [sq10()];
    const snapP = JSON.stringify(p);
    const snapO = JSON.stringify(objs);
    fitAndCenter(p, objs, faceBox);
    expect(JSON.stringify(p)).toBe(snapP);
    expect(JSON.stringify(objs)).toBe(snapO);
  });
});

/* ===========================================================================
   centerPlacement
   =========================================================================*/

describe('centerPlacement', () => {
  it('sets x=0, y=0 (AC11)', () => {
    const r = centerPlacement({ x: 7, y: -3, rotation: 20, scaleX: 1.5, scaleY: 0.8 });
    expect(r.x).toBe(0);
    expect(r.y).toBe(0);
  });

  it('leaves scale and rotation unchanged (AC11)', () => {
    const p: Placement = { x: 7, y: -3, rotation: 37, scaleX: 2.5, scaleY: -1.2 };
    const r = centerPlacement(p);
    expect(r.rotation).toBe(37);
    expect(r.scaleX).toBe(2.5);
    expect(r.scaleY).toBe(-1.2);
  });

  it('does not mutate the input placement (AC12)', () => {
    const p: Placement = { x: 7, y: -3, rotation: 20, scaleX: 1.5, scaleY: 0.8 };
    centerPlacement(p);
    expect(p.x).toBe(7);
    expect(p.y).toBe(-3);
  });
});

/* ===========================================================================
   Immutability (all pure functions)
   =========================================================================*/

describe('pure function immutability', () => {
  it('widthToScale returns a new object, never the same reference', () => {
    const r = widthToScale([sq10()], 25, 1, 1, false);
    // Cannot be an identity return since scaleX changes
    expect(r).not.toBeNull();
    expect(r!.scaleX).not.toBe(1);
  });

  it('heightToScale returns a new object', () => {
    const r = heightToScale([sq10()], 20, 1, 1, false);
    expect(r).not.toBeNull();
    expect(r!.scaleY).not.toBe(1);
  });

  it('fitAndCenter returns a new placement object', () => {
    const p = defaultPlacement();
    const r = fitAndCenter(p, [sq10()], { width: 60, height: 25 });
    expect(r).not.toBe(p);
  });

  it('centerPlacement returns a new placement object', () => {
    const p: Placement = { x: 5, y: 5, rotation: 0, scaleX: 1, scaleY: 1 };
    const r = centerPlacement(p);
    expect(r).not.toBe(p);
  });
});

/* ===========================================================================
   Undo / redo: snapshot-compatible
   =========================================================================*/

describe('snapshot / undo compatibility', () => {
  it('widthToScale produces a detached value: snapshot of old placement is unaffected', () => {
    // Simulate: checkpoint saves a snapshot (shallow copy of placement), then
    // the caller applies the new scale. The snapshot must still read the old value.
    const original: Placement = { x: 5, y: 3, rotation: 30, scaleX: 1, scaleY: 1 };
    const snapshot = { ...original };          // undo step copy
    const result = widthToScale([sq10()], 25, original.scaleX, original.scaleY, false)!;
    // "Apply" the result (as the UI would) — not by mutating original but by spreading
    const applied = { ...original, scaleX: result.scaleX, scaleY: result.scaleY };
    expect(applied.scaleX).toBeCloseTo(2.5);
    expect(snapshot.scaleX).toBe(1); // snapshot unchanged
    expect(original.scaleX).toBe(1); // widthToScale never mutated original
  });

  it('fitAndCenter: original placement (undo snapshot) is unaffected by result', () => {
    const original: Placement = { x: 7, y: -3, rotation: 20, scaleX: 1, scaleY: 1 };
    const snapshot = { ...original };
    fitAndCenter(original, [sq10()], { width: 60, height: 25 });
    expect(snapshot.x).toBe(original.x);
    expect(snapshot.scaleX).toBe(original.scaleX);
  });
});

/* ===========================================================================
   Project round-trip (AC15)
   =========================================================================*/

describe('project round-trip', () => {
  // Minimal Artwork for use with createGroup / serialize (needs non-empty contours).
  const artFull = (): Artwork => ({
    name: 'a', color: '#ff0000',
    contours: [[[0, 0], [1, 0], [1, 1], [0, 1]]],
    regions: [[[[0, 0], [1, 0], [1, 1], [0, 1]]]],
    fillRule: 'evenodd', direction: 'inward', depth: -0.5, group: null,
    bounds: { min: [0, 0], max: [1, 1] },
  });

  const model = { name: 'box.stl', bytes: new Uint8Array([1, 2, 3]) };

  it('scaleX/scaleY from widthToScale round-trip through serialize/parse (AC15)', async () => {
    const objects = [artFull()]; // svgWidth = 1 (bounds [0,0]→[1,1])
    const r = widthToScale(objects, 2.5, 1, 1, false)!;
    // 2.5 / 1 = 2.5
    expect(r.scaleX).toBeCloseTo(2.5);

    const group = createGroup('Test', objects, '#ff0000');
    group.placement = { x: 0, y: 0, rotation: 0, scaleX: r.scaleX, scaleY: r.scaleY };

    const faceInput: SerializeFace = {
      id: 'face-1', label: 'Test face', triangles: [0, 1], picker: 2, wall: { triangle: 0, picker: 1 }, scope: 'owning-body',
      artworks: [{ name: 'test.svg', text: '<svg/>', strokeMode: 'fill', parser: 3 }],
      shared: defaultPlacement(), balance: [0, 0], groups: [group], objects, texts: [],
    };
    const slots = [{ name: 'Ink', color: '#ff0000' }, { name: 'Model', color: '#333333' }];
    const serialized = await serialize({ model, faces: [faceInput], activeFaceId: 'face-1', slots, sourceSlot: 2 });
    const { project } = await parse(serialized);
    expect(project).toMatchObject({
      version: PROJECT_VERSION, sourceSlot: 2, slots,
      faces: [{ scope: 'owning-body', artworks: faceInput.artworks, groups: [{ slot: 1 }] }],
    });
    expect(project.faces[0]!.groups[0]!.placement.scaleX).toBeCloseTo(2.5, 5);
    expect(project.faces[0]!.groups[0]!.placement.scaleY).toBeCloseTo(1, 5);
  });

  it('fitAndCenter scaleX round-trips through serialize/parse (AC15)', async () => {
    const objects = [artFull()]; // svgWidth = 1
    const faceBox = { width: 60, height: 25 };
    const fitted = fitAndCenter(defaultPlacement(), objects, faceBox);
    // scale = min(54/1, 22.5/1) = 22.5 (height-limited for a 1×1 object)
    expect(fitted.scaleX).toBeCloseTo(22.5, 5);

    const group = createGroup('Test', objects, '#ff0000');
    group.placement = { ...defaultPlacement(), scaleX: fitted.scaleX, scaleY: fitted.scaleY };

    const faceInput: SerializeFace = {
      id: 'face-1', label: 'Test face', triangles: [0, 1], picker: 2, wall: { triangle: 0, picker: 1 }, scope: 'owning-body',
      artworks: [{ name: 'test.svg', text: '<svg/>', strokeMode: 'fill', parser: 3 }],
      shared: defaultPlacement(), balance: [0, 0], groups: [group], objects, texts: [],
    };
    const serialized = await serialize({ model, faces: [faceInput], activeFaceId: 'face-1' });
    const { project } = await parse(serialized);
    expect(project.faces[0]!.groups[0]!.placement.scaleX).toBeCloseTo(22.5, 5);
    // Confirm no new project fields were added
    expect(Object.keys(project.faces[0]!.groups[0]!)).not.toContain('width');
    expect(Object.keys(project.faces[0]!.groups[0]!)).not.toContain('height');
  });
});
