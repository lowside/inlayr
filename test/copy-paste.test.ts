/**
 * Unit tests for copy / paste / mirror layout (spec 0014).
 *
 * Covers `mirrorPlacement`, `copyFaceLayout` and `pasteFaceLayout` in isolation,
 * so the pure core logic is verified without a browser or manifold dependency.
 */

import { describe, expect, it } from 'vitest';
import {
  copyFaceLayout, createGroup, defaultPlacement, effectivePlacement, mirrorPlacement, pasteFaceLayout, placeContour, relativePlacement,
} from '../src/core/groups';
import type { FaceLayout, Group, Placement } from '../src/core/groups';

const p = (over: Partial<Placement> = {}): Placement =>
  ({ x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, ...over });

function makeGroup(name: string, placement: Partial<Placement> = {}, depth = -0.5): Group {
  const group = createGroup(name, [], '#ff0000');
  group.placement = p(placement);
  group.depth = depth;
  group.direction = depth < 0 ? 'inward' : 'outward';
  group.clearance = 0.1;
  group.visible = true;
  group.fillRule = 'evenodd';
  return group;
}

function makeFace(groups: Group[], shared: Partial<Placement> = {}) {
  return { groups, shared: p(shared) };
}

/* ---------- mirrorPlacement ---------- */

describe('mirrorPlacement', () => {
  it.each(['x', 'y'] as const)('keeps target text fixed under a stretched %s mirror', (axis) => {
    const shared = mirrorPlacement(p({ x: 4, y: -1, rotation: 35, scaleX: 2, scaleY: 3 }), axis);
    const text = p({ x: -2, y: 5, rotation: 20 });
    const placed = effectivePlacement(relativePlacement(text, shared), shared);
    expect(placed.x).toBeCloseTo(text.x);
    expect(placed.y).toBeCloseTo(text.y);
    expect(placed).toMatchObject({ rotation: 20, scaleX: 1, scaleY: 1 });
  });

  it('mirror-X negates x, rotation, scaleX; leaves y and scaleY', () => {
    const result = mirrorPlacement(p({ x: 3, y: 2, rotation: 45, scaleX: 1.5, scaleY: 0.8 }), 'x');
    expect(result).toEqual({ x: -3, y: 2, rotation: -45, scaleX: -1.5, scaleY: 0.8 });
  });

  it('mirror-Y negates y, rotation, scaleY; leaves x and scaleX', () => {
    const result = mirrorPlacement(p({ x: 3, y: 2, rotation: 45, scaleX: 1.5, scaleY: 0.8 }), 'y');
    expect(result).toEqual({ x: 3, y: -2, rotation: -45, scaleX: 1.5, scaleY: -0.8 });
  });

  it('mirror-X of a default placement negates scaleX and leaves the rest at zero', () => {
    const result = mirrorPlacement(defaultPlacement(), 'x');
    expect(result.scaleX).toBe(-1);
    expect(result.scaleY).toBe(1);
    expect(result.x).toBeCloseTo(0);
    expect(result.y).toBeCloseTo(0);
    expect(result.rotation).toBeCloseTo(0);
  });

  it('mirror-X twice is equivalent to identity for all fields', () => {
    const original = p({ x: 5, y: -3, rotation: 30, scaleX: 2, scaleY: 0.5 });
    const twice = mirrorPlacement(mirrorPlacement(original, 'x'), 'x');
    for (const k of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) {
      expect(twice[k]).toBeCloseTo(original[k], 9);
    }
  });

  it('mirror-Y twice is equivalent to identity for all fields', () => {
    const original = p({ x: 5, y: -3, rotation: 30, scaleX: 2, scaleY: 0.5 });
    const twice = mirrorPlacement(mirrorPlacement(original, 'y'), 'y');
    for (const k of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) {
      expect(twice[k]).toBeCloseTo(original[k], 9);
    }
  });
});

/* ---------- copyFaceLayout ---------- */

describe('copyFaceLayout', () => {
  it('snapshots shared and all group fields', () => {
    const skin = makeGroup('Skin', { x: 1, y: 2 }, -0.8);
    skin.fillRule = 'nonzero';
    skin.visible = false;
    const face = makeFace([skin], { x: 5, rotation: 30 });
    const layout = copyFaceLayout(face);

    expect(layout.shared).toEqual(p({ x: 5, rotation: 30 }));
    expect(layout.groups).toHaveLength(1);
    expect(layout.groups[0]).toMatchObject({
      name: 'Skin',
      placement: p({ x: 1, y: 2 }),
      depth: -0.8,
      clearance: 0.1,
      visible: false,
      fillRule: 'nonzero',
    });
  });

  it('produces independent copies (mutations do not alias)', () => {
    const face = makeFace([makeGroup('A', { x: 1 })], { x: 2 });
    const layout = copyFaceLayout(face);
    face.shared.x = 99;
    face.groups[0]!.placement.x = 99;
    expect(layout.shared.x).toBe(2);
    expect(layout.groups[0]!.placement.x).toBe(1);
  });

  it('captures multiple groups in list order', () => {
    const face = makeFace([makeGroup('A'), makeGroup('B'), makeGroup('C')]);
    const layout = copyFaceLayout(face);
    expect(layout.groups.map((g) => g.name)).toEqual(['A', 'B', 'C']);
  });
});

/* ---------- pasteFaceLayout — no mirror ---------- */

describe('pasteFaceLayout (no mirror)', () => {
  it('AC1 — applies shared and matched group placement+depth', () => {
    const layout: FaceLayout = {
      shared: p({ x: 1, rotation: 30 }),
      groups: [{ name: 'Skin', placement: p({ x: 0.5 }), depth: -0.8, clearance: 0.05, visible: true, fillRule: 'evenodd' }],
    };
    const target = makeFace([makeGroup('Skin')]);
    pasteFaceLayout(target, layout);

    expect(target.shared).toEqual(p({ x: 1, rotation: 30 }));
    expect(target.groups[0]!.placement).toEqual(p({ x: 0.5 }));
    expect(target.groups[0]!.depth).toBe(-0.8);
    expect(target.groups[0]!.clearance).toBe(0.05);
  });

  it('AC1 — colour on target groups is unchanged', () => {
    const layout: FaceLayout = {
      shared: defaultPlacement(),
      groups: [{ name: 'Skin', placement: defaultPlacement(), depth: -0.5, clearance: 0, visible: true, fillRule: 'evenodd' }],
    };
    const target = makeFace([makeGroup('Skin')]);
    target.groups[0]!.color = '#abcdef';
    pasteFaceLayout(target, layout);
    expect(target.groups[0]!.color).toBe('#abcdef');
  });

  it('AC3 — group on target not in layout keeps its current placement and depth', () => {
    const layout: FaceLayout = {
      shared: p({ x: 5 }),
      groups: [{ name: 'Skin', placement: p({ x: 1 }), depth: -0.5, clearance: 0, visible: true, fillRule: 'evenodd' }],
    };
    const target = makeFace([makeGroup('Skin'), makeGroup('Guard', { x: 7 }, -1.2)]);
    pasteFaceLayout(target, layout);

    // Skin was matched, Guard was not.
    expect(target.groups[0]!.placement).toEqual(p({ x: 1 }));
    expect(target.groups[1]!.placement).toEqual(p({ x: 7 }));
    expect(target.groups[1]!.depth).toBe(-1.2);
  });

  it('groups in layout not found on target are silently ignored', () => {
    const layout: FaceLayout = {
      shared: defaultPlacement(),
      groups: [
        { name: 'Absent', placement: p({ x: 99 }), depth: -1, clearance: 0, visible: true, fillRule: 'evenodd' },
      ],
    };
    const target = makeFace([makeGroup('Present')]);
    const before = { ...target.groups[0]!.placement };
    const matched = pasteFaceLayout(target, layout);
    expect(matched).toBe(0);
    expect(target.groups[0]!.placement).toEqual(before);
  });

  it('returns how many groups were matched', () => {
    const layout: FaceLayout = {
      shared: defaultPlacement(),
      groups: [
        { name: 'A', placement: defaultPlacement(), depth: -0.5, clearance: 0, visible: true, fillRule: 'evenodd' },
        { name: 'B', placement: defaultPlacement(), depth: -0.5, clearance: 0, visible: true, fillRule: 'evenodd' },
        { name: 'C', placement: defaultPlacement(), depth: -0.5, clearance: 0, visible: true, fillRule: 'evenodd' },
      ],
    };
    const target = makeFace([makeGroup('A'), makeGroup('C'), makeGroup('D')]);
    const matched = pasteFaceLayout(target, layout);
    expect(matched).toBe(2); // A and C matched; B not found; D unmatched
  });

  it('direction is derived from the pasted depth sign', () => {
    const layout: FaceLayout = {
      shared: defaultPlacement(),
      groups: [
        { name: 'G', placement: defaultPlacement(), depth: 1.0, clearance: 0, visible: true, fillRule: 'evenodd' },
      ],
    };
    const target = makeFace([makeGroup('G', {}, -0.5)]); // was inward
    pasteFaceLayout(target, layout);
    expect(target.groups[0]!.depth).toBe(1.0);
    expect(target.groups[0]!.direction).toBe('outward');
  });
});

/* ---------- pasteFaceLayout — with mirror ---------- */

describe('pasteFaceLayout with mirror', () => {
  it('AC2 — mirror-X negates shared.x, shared.rotation, shared.scaleX', () => {
    const layout: FaceLayout = {
      shared: p({ x: 1, y: 2, rotation: 30, scaleX: 1.5, scaleY: 0.8 }),
      groups: [],
    };
    const target = makeFace([]);
    pasteFaceLayout(target, layout, 'x');
    expect(target.shared).toEqual({ x: -1, y: 2, rotation: -30, scaleX: -1.5, scaleY: 0.8 });
  });

  it('AC2 — depth is not mirrored (stays negative for inward)', () => {
    const layout: FaceLayout = {
      shared: p({ x: 1 }),
      groups: [{ name: 'Skin', placement: defaultPlacement(), depth: -0.8, clearance: 0, visible: true, fillRule: 'evenodd' }],
    };
    const target = makeFace([makeGroup('Skin')]);
    pasteFaceLayout(target, layout, 'x');
    expect(target.groups[0]!.depth).toBe(-0.8);
    expect(target.groups[0]!.direction).toBe('inward');
  });

  it('mirror-X on group placement is NOT applied — shared mirror propagates through effectivePlacement', () => {
    const layout: FaceLayout = {
      shared: p({ x: 0, rotation: 0, scaleX: 1 }),
      groups: [{ name: 'G', placement: p({ x: 3 }), depth: -0.5, clearance: 0, visible: true, fillRule: 'evenodd' }],
    };
    const target = makeFace([makeGroup('G')]);
    pasteFaceLayout(target, layout, 'x');
    // Group's own placement unchanged; shared carries the mirror.
    expect(target.groups[0]!.placement).toEqual(p({ x: 3 }));
    // Shared is mirrored: scaleX → -1
    expect(target.shared.scaleX).toBe(-1);
  });

  it('mirror-Y negates shared.y, shared.rotation, shared.scaleY', () => {
    const layout: FaceLayout = {
      shared: p({ x: 1, y: 2, rotation: 30, scaleX: 1.5, scaleY: 0.8 }),
      groups: [],
    };
    const target = makeFace([]);
    pasteFaceLayout(target, layout, 'y');
    expect(target.shared).toEqual({ x: 1, y: -2, rotation: -30, scaleX: 1.5, scaleY: -0.8 });
  });

  it.each([
    ['plain', {}],
    ['turned and mirrored', { x: 3, y: -2, rotation: 37, scaleX: -4.43, scaleY: 4.43 }],
    ['stretched one way', { x: -1, y: 4, rotation: -20, scaleX: 4.43, scaleY: 1.2 }],
  ] as const)('AC10 — a group with its own angle lands as its mirror image, face layout %s', (_name, shared) => {
    const own = p({ x: 6, y: -2.5, rotation: 30, scaleX: 1.4, scaleY: -0.7 });
    const source = makeFace([makeGroup('Turned', own)], shared);
    const marks: [number, number][] = [[0, 0], [5, 0], [0, 3], [-4, 7]];
    const placed = (face: { groups: Group[]; shared: Placement }) =>
      placeContour(marks, effectivePlacement(face.groups[0]!.placement, face.shared));
    const before = placed(source);
    for (const axis of ['x', 'y'] as const) {
      const target = makeFace([makeGroup('Turned')]);
      pasteFaceLayout(target, copyFaceLayout(source), axis);
      placed(target).forEach(([u, v], i) => {
        expect(u).toBeCloseTo(axis === 'x' ? -before[i]![0] : before[i]![0], 9);
        expect(v).toBeCloseTo(axis === 'y' ? -before[i]![1] : before[i]![1], 9);
      });
    }
  });

  it('layout object is not mutated by paste+mirror', () => {
    const layout: FaceLayout = {
      shared: p({ x: 5, rotation: 20 }),
      groups: [{ name: 'A', placement: p({ x: 2, rotation: 15 }), depth: -1, clearance: 0, visible: true, fillRule: 'evenodd' }],
    };
    const originalSharedX = layout.shared.x;
    const originalGroupX = layout.groups[0]!.placement.x;
    const target = makeFace([makeGroup('A')]);
    pasteFaceLayout(target, layout, 'x');
    expect(layout.shared.x).toBe(originalSharedX);
    expect(layout.groups[0]!.placement.x).toBe(originalGroupX);
    expect(layout.groups[0]!.placement.rotation).toBe(15);
  });
});
