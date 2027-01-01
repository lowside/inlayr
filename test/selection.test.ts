/**
 * Several selected groups moved, turned and sized as one piece (spec 0051).
 *
 * Every expectation is about points on the face, in millimetres, so it holds
 * whatever the face layout does to the numbers a group stores.
 */

import { describe, expect, it } from 'vitest';
import type { Vec2 } from 'manifold-3d';
import { createGroup, defaultPlacement, effectivePlacement, placeContour } from '../src/core/groups';
import type { Group, Placement } from '../src/core/groups';
import { parse, PROJECT_VERSION, serialize } from '../src/core/project';
import { boxCorners, changeSelection, limitResize, MIN_SCALE, selectionBox } from '../src/core/selection';
import type { SelectionBox, SelectionChange } from '../src/core/selection';
import type { Artwork } from '../src/core/svg-artwork';

function shape(...contour: Vec2[]): Artwork {
  const xs = contour.map(([x]) => x), ys = contour.map(([, y]) => y);
  return {
    name: 'shape', color: '#ff0000', contours: [contour], regions: [[contour]],
    fillRule: 'evenodd', direction: 'inward', depth: -0.5, group: null,
    bounds: { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] },
  };
}

interface Layout { name: string; shared: Placement; own: Partial<Placement>[] }

const sameForAll = { x: 1.5, y: -0.75, scaleX: 0.8, scaleY: 0.8 };
/** The layouts the acceptance criteria name, and a plain one. */
const layouts: Layout[] = [
  { name: 'plain', shared: defaultPlacement(), own: [{}, {}, {}, {}] },
  {
    name: '443%, turned and mirrored',
    shared: { x: 3, y: -2, rotation: 37, scaleX: -4.43, scaleY: 4.43 },
    own: [sameForAll, sameForAll, sameForAll, sameForAll],
  },
  {
    name: 'stretched one way and turned',
    shared: { x: -1, y: 4, rotation: 37, scaleX: 4.43, scaleY: 1.2 },
    own: [sameForAll, sameForAll, sameForAll, { x: 5 }],
  },
  {
    name: 'groups with different angles, one mirrored',
    shared: { x: 2, y: 1, rotation: -20, scaleX: 2, scaleY: 0.5 },
    own: [{ rotation: 30 }, { rotation: 75, x: 4, scaleX: 0.3 }, { rotation: -110, y: 6, scaleX: -1.4 }, { rotation: 12 }],
  },
];

/** Three groups to select and a fourth to leave alone. The triangle catches a box taken from bounds. */
function groupsOf({ own }: Layout): Group[] {
  const shapes = [
    shape([-8, -8], [-2, -8], [-5, -1]),
    shape([2, 2], [8, 2], [8, 6], [2, 6]),
    shape([-3, 5], [1, 4], [0, 9]),
    shape([10, 10], [12, 10], [12, 13]),
  ];
  return shapes.map((object, i) => {
    const group = createGroup(`G${i}`, [object], '#ff0000');
    Object.assign(group.placement, own[i]);
    return group;
  });
}

const pointsOf = (groups: Group[], shared: Placement): Vec2[] => groups.flatMap((group) =>
  group.objects.flatMap(({ contours }) => contours.flatMap((contour) => placeContour(contour, effectivePlacement(group.placement, shared)))));

function expectPoints(actual: Vec2[], expected: Vec2[], digits = 8): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach(([u, v], i) => {
    expect(u).toBeCloseTo(expected[i][0], digits);
    expect(v).toBeCloseTo(expected[i][1], digits);
  });
}

function around([u, v]: Vec2, [cu, cv]: Vec2, degrees: number, factor = 1): Vec2 {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians) * factor, sin = Math.sin(radians) * factor;
  return [cu + (u - cu) * cos - (v - cv) * sin, cv + (u - cu) * sin + (v - cv) * cos];
}

function apply(groups: Group[], shared: Placement, change: SelectionChange): void {
  changeSelection(groups, shared, change).forEach((placement, i) => { groups[i].placement = placement; });
}

describe.each(layouts)('a selection on a face layout: $name', (layout) => {
  const { shared } = layout;
  const setUp = () => {
    const groups = groupsOf(layout);
    const selected = groups.slice(0, 3);
    return { groups, selected, box: selectionBox(selected, selected[0], shared)!, before: pointsOf(groups, shared) };
  };
  const sameSize = (box: SelectionBox, other: SelectionBox) => {
    expect(box.width).toBeCloseTo(other.width, 8);
    expect(box.height).toBeCloseTo(other.height, 8);
    expectPoints([box.center], [other.center]);
  };

  it('the box touches the drawn outlines on all four sides, along the active group', () => {
    const { selected, box } = setUp();
    const flat = pointsOf(selected, shared).map((point) => around(point, box.center, -box.angle));
    expect(box.angle).toBe(shared.rotation + selected[0].placement.rotation);
    for (const [axis, side] of [[0, box.width], [1, box.height]] as const) {
      expect(Math.min(...flat.map((point) => point[axis]))).toBeCloseTo(box.center[axis] - side / 2, 8);
      expect(Math.max(...flat.map((point) => point[axis]))).toBeCloseTo(box.center[axis] + side / 2, 8);
    }
    const [a, b, c] = boxCorners(box);
    expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(box.width, 8);
    expect(Math.hypot(c[0] - b[0], c[1] - b[1])).toBeCloseTo(box.height, 8);
  });

  it('a move keeps every distance (AC1)', () => {
    const { groups, selected, box, before } = setUp();
    apply(selected, shared, { about: box.center, move: [15, -4] });
    const moved = pointsOf(groups, shared);
    expectPoints(moved.slice(0, -3), before.slice(0, -3).map(([u, v]) => [u + 15, v - 4]));
    expect(moved.slice(-3)).toEqual(before.slice(-3));
  });

  it('twice the size doubles every distance about the centre of the box (AC2)', () => {
    const { groups, selected, box, before } = setUp();
    apply(selected, shared, { about: box.center, resize: 2 });
    const grown = pointsOf(groups, shared);
    expectPoints(grown.slice(0, -3), before.slice(0, -3).map((point) => around(point, box.center, 0, 2)));
    expect(grown.slice(-3)).toEqual(before.slice(-3));
    sameSize(selectionBox(selected, selected[0], shared)!, { ...box, width: box.width * 2, height: box.height * 2 });
    // Each group keeps its own size relative to the others.
    groupsOf(layout).slice(0, 3).forEach(({ placement }, i) => {
      expect(selected[i].placement.scaleX / placement.scaleX).toBeCloseTo(2, 12);
      expect(selected[i].placement.scaleY / placement.scaleY).toBeCloseTo(2, 12);
    });
  });

  it('a quarter turn takes every point round the centre of the box (AC3)', () => {
    const { groups, selected, box, before } = setUp();
    apply(selected, shared, { about: box.center, turn: 90 });
    const turned = pointsOf(groups, shared);
    expectPoints(turned.slice(0, -3), before.slice(0, -3).map((point) => around(point, box.center, 90)));
    expect(turned.slice(-3)).toEqual(before.slice(-3));
  });

  it('turning in small steps and back returns, and the box keeps its size meanwhile (AC4)', () => {
    const { groups, selected, box, before } = setUp();
    for (const turn of [...Array<number>(40).fill(3.7), ...Array<number>(40).fill(-3.7)]) {
      apply(selected, shared, { about: selectionBox(selected, selected[0], shared)!.center, turn });
      sameSize(selectionBox(selected, selected[0], shared)!, box);
    }
    expectPoints(pointsOf(groups, shared), before);
  });

  it('a hidden or excluded group moves too but is not measured (AC16)', () => {
    const { selected, before } = setUp();
    selected[1].visible = false;
    selected[2].depth = 0;
    const box = selectionBox(selected, selected[0], shared)!;
    sameSize(box, selectionBox([selected[0]], selected[0], shared)!);
    apply(selected, shared, { about: box.center, turn: 30, resize: 1.5 });
    expectPoints(pointsOf(selected, shared), before.slice(0, -3).map((point) => around(point, box.center, 30, 1.5)));

    // With none left to export, all of them are measured, so the fields still work.
    const all = groupsOf(layout).slice(0, 3);
    const whole = selectionBox(all, all[0], shared)!;
    for (const group of all) group.visible = false;
    sameSize(selectionBox(all, all[0], shared)!, whole);
  });

  it('shrinking stops for all at the smallest scale of one (AC18)', () => {
    const { selected, box, before } = setUp();
    const factor = limitResize(selected, 1e-9);
    apply(selected, shared, { about: box.center, resize: factor });
    const scales = selected.flatMap(({ placement }) => [Math.abs(placement.scaleX), Math.abs(placement.scaleY)]);
    expect(Math.min(...scales)).toBeCloseTo(MIN_SCALE, 12);
    expectPoints(pointsOf(selected, shared), before.slice(0, -3).map((point) => around(point, box.center, 0, factor)));
    // At the limit it stays put; growing is free.
    expect(limitResize(selected, 0.5)).toBeCloseTo(1, 12);
    expect(limitResize(selected, 3)).toBe(3);
  });

  it('a save and reopen keeps the places within 0.001 mm (AC19)', async () => {
    const { groups, selected, box } = setUp();
    apply(selected, shared, { about: box.center, turn: 41.3, resize: 1.37, move: [2.2, -3.1] });
    const objects = groups.flatMap((group) => group.objects);
    const text = await serialize({
      model: { name: 'box.stl', bytes: new Uint8Array([1]) }, activeFaceId: 'face-1',
      faces: [{
        id: 'face-1', label: 'Face 1', triangles: [0, 1], picker: 2, scope: 'owning-body',
        artworks: [{ name: 'a.svg', text: '<svg/>', strokeMode: 'fill', parser: 3 }],
        shared, balance: [0, 0], groups, objects, texts: [],
      }],
    } as Parameters<typeof serialize>[0]);
    expect(JSON.parse(text).version).toBe(PROJECT_VERSION);
    expect(PROJECT_VERSION).toBe(16);
    const face = (await parse(text)).project.faces[0];
    const reopened = groups.map((group, i) => ({ ...group, placement: face.groups[i].placement }));
    expectPoints(pointsOf(reopened, face.shared), pointsOf(groups, shared), 3);
  });
});

it('has no box without artwork', () => {
  const group = createGroup('Empty', [], '#000000');
  expect(selectionBox([group], group, defaultPlacement())).toBeNull();
});
