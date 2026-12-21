/**
 * Which group is under a face-plane point — spec 0011, AC1.
 *
 * One pure function answers it for hover, click, the picker's row order and the
 * press-to-drag test, so these are the cases that keep all four honest.
 */

import { describe, it, expect } from 'vitest';
import { artworkAt, groupsAt, createGroup, defaultPlacement } from '../src/core/groups';
import type { Group } from '../src/core/groups';
import type { Artwork } from '../src/core/svg-artwork';
import type { Vec2 } from 'manifold-3d';

const square = (x0: number, y0: number, x1: number, y1: number): Vec2[] =>
  [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

const art = (contours: Vec2[][], extra: Partial<Artwork> = {}): Artwork => ({
  name: 'a', color: '#ff0000', contours, regions: [contours], fillRule: 'evenodd',
  direction: 'inward', depth: 2, group: null,
  bounds: { min: [-1, -1], max: [1, 1] }, ...extra,
});

const group = (name: string, contours: Vec2[][], extra: Partial<Group> = {}): Group => {
  const made = createGroup(name, [art(contours)], '#ff0000');
  return { ...made, ...extra };
};

const at = (groups: Group[], u: number, v: number) => groupsAt(groups, defaultPlacement(), u, v);

describe('groupsAt', () => {
  it('samples the top painted object through holes, not the group override or hidden shapes', () => {
    const bottom = art([square(-6, -6, 6, 6)]);
    const ring = art([square(-4, -4, 4, 4), square(-1, -1, 1, 1)], { color: '#123456' });
    const mixed = createGroup('mixed', [bottom, ring], '#ffffff');
    mixed.placement = { ...defaultPlacement(), rotation: 90, scaleX: 2, x: 3 };
    const hidden = group('hidden', [square(-20, -20, 20, 20)], { visible: false });
    const shared = { ...defaultPlacement(), y: 5 };
    const pick = (x: number, y: number) => artworkAt([mixed, hidden], shared, x, y);
    expect(pick(3, 9)).toBe(ring);
    expect(pick(3, 5)).toBe(bottom);
    expect(pick(14, 5)).toBeNull();
    mixed.depth = 0;
    expect(pick(3, 9)).toBeNull();
  });

  it('returns only the group that contains the point', () => {
    const a = group('a', [square(-10, -10, -2, -2)]);
    const b = group('b', [square(2, 2, 10, 10)]);
    expect(at([a, b], -6, -6)).toEqual([a.id]);
    expect(at([a, b], 6, 6)).toEqual([b.id]);
    expect(at([a, b], 0, 0)).toEqual([]);
  });

  it('returns overlapping groups topmost first, which is last in paint order', () => {
    const a = group('a', [square(-5, -5, 5, 5)]);
    const c = group('c', [square(-2, -2, 2, 2)]);
    // c is drawn after a, so c is on top.
    expect(at([a, c], 0, 0)).toEqual([c.id, a.id]);
    // Only a holds this point.
    expect(at([a, c], 4, 4)).toEqual([a.id]);
  });

  it('does not report the inside of a hole as the group', () => {
    const ring = group('ring', [square(-5, -5, 5, 5), square(-2, -2, 2, 2)], { fillRule: 'evenodd' });
    expect(at([ring], 4, 4)).toEqual([ring.id]);
    expect(at([ring], 0, 0)).toEqual([]);
  });

  it('honours nonzero winding, so a same-wound inner contour is still filled', () => {
    const solid = group('solid', [square(-5, -5, 5, 5), square(-2, -2, 2, 2)], { fillRule: 'nonzero' });
    // Both contours wind the same way, so nonzero treats the middle as inside.
    expect(at([solid], 0, 0)).toEqual([solid.id]);
  });

  it('never reports a hidden or zero-depth group', () => {
    const hidden = group('hidden', [square(-5, -5, 5, 5)], { visible: false });
    const zero = group('zero', [square(-5, -5, 5, 5)], { depth: 0 });
    const shown = group('shown', [square(-5, -5, 5, 5)]);
    expect(at([hidden], 0, 0)).toEqual([]);
    expect(at([zero], 0, 0)).toEqual([]);
    expect(at([hidden, zero, shown], 0, 0)).toEqual([shown.id]);
  });

  it('follows each group placement and the shared layer', () => {
    const moved = group('moved', [square(-5, -5, 5, 5)], { placement: { x: 20, y: 0, rotation: 0, scaleX: 1, scaleY: 1 } });
    expect(at([moved], 20, 0)).toEqual([moved.id]);
    expect(at([moved], 0, 0)).toEqual([]);

    const shared = { x: 0, y: 30, rotation: 0, scaleX: 1, scaleY: 1 };
    expect(groupsAt([moved], shared, 20, 30)).toEqual([moved.id]);
    expect(groupsAt([moved], shared, 20, 0)).toEqual([]);
  });

  it('rotates and scales the hit region with the placement', () => {
    // A square rotated 45° about its centre: the corner at (5,5) moves to (0, 5·√2).
    const rotated = group('r', [square(-5, -5, 5, 5)], {
      placement: { x: 0, y: 0, rotation: 45, scaleX: 1, scaleY: 1 },
    });
    expect(at([rotated], 0, 6)).toEqual([rotated.id]);
    // The original corner direction is now outside the rotated square.
    expect(at([rotated], 5, 5)).toEqual([]);

    const doubled = group('d', [square(-5, -5, 5, 5)], {
      placement: { x: 0, y: 0, rotation: 0, scaleX: 2, scaleY: 2 },
    });
    expect(at([doubled], 9, 9)).toEqual([doubled.id]);

    // A stretch moves the hit region on one axis only: the square spans ±5 in x
    // but ±15 in y.
    const stretched = group('s', [square(-5, -5, 5, 5)], {
      placement: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 3 },
    });
    expect(at([stretched], 0, 14)).toEqual([stretched.id]);
    expect(at([stretched], 0, 16)).toEqual([]);
  });

  it('unions the objects of one group and uses per-path regions', () => {
    const two = createGroup('two', [
      art([square(-8, -8, -2, -2)]),
      art([square(2, 2, 8, 8)]),
    ], '#00ff00');
    expect(at([two], -5, -5)).toEqual([two.id]);
    expect(at([two], 5, 5)).toEqual([two.id]);
    expect(at([two], 0, 0)).toEqual([]);
  });
});
