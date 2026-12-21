import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { parseArtwork } from '../src/core/svg-artwork';
import type { ParsedArtwork } from '../src/core/svg-artwork';
import {
  centerArtwork, colorName, defaultPlacement, deleteGroup, effectivePlacement, excludedObjects,
  exportsGroup, faceExtent, fitScale, flattenGroups, groupsByColor, groupsFromSvg, mergeGroups, moveObjects,
  dominantColor, nearestColorName, placeContour, placedBounds,
} from '../src/core/groups';
import type { Group } from '../src/core/groups';
import { applyColor } from '../src/core/group-colors';
import { colorsNear } from '../src/core/color';

const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;

const dom = new JSDOM('<!doctype html><html></html>');
const parse = (text: string): ParsedArtwork =>
  parseArtwork(text, { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser });

const layered = svg(`
  <g id="layer1">
    <rect id="a" x="10" y="10" width="20" height="20" fill="#ff0000"/>
    <g id="details"><rect id="c" x="12" y="12" width="4" height="4" fill="#ff0000"/></g>
  </g>
  <g id="layer2"><circle id="b" cx="60" cy="60" r="10" fill="#00ff00"/></g>
  <rect id="loose" x="80" y="10" width="5" height="5" fill="#0000ff"/>`);

describe('SVG group import', () => {
  it('lists every <g>, naming unnamed groups and assigning each object its innermost group', () => {
    const parsed = parse(layered);
    expect(parsed.objects.map((object) => object.name)).toEqual(['a', 'c', 'b', 'loose']);
    expect(parsed.objects.map((object) => object.group)).toEqual(['layer1', 'details', 'layer2', null]);
    expect(parsed.groups.map((group) => group.name)).toEqual(['layer1', 'details', 'layer2']);
    expect(parsed.groups[1].elements).toEqual(['c']);
  });

  it('produces one group per <g> with its bounding box colour, and an Ungrouped bucket', () => {
    const parsed = parse(layered);
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));
    expect(groups.map((group) => [group.name, group.objects.map((object) => object.name)])).toEqual([
      ['layer1', ['a']], ['details', ['c']], ['layer2', ['b']], ['Ungrouped', ['loose']],
    ]);
    expect(groups.map((group) => group.color)).toEqual(['#ff0000', '#ff0000', '#00ff00', '#0000ff']);
  });

  it('names unnamed groups and keeps their geometry out of the Ungrouped bucket', () => {
    const parsed = parse(svg('<g><rect id="only" x="0" y="0" width="4" height="4" fill="#00ffff"/></g>'));
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));
    expect(parsed.groups[0].name).toBe('Group 1');
    expect(groups.map((group) => group.name)).toEqual(['Group 1']);
  });

  it('fills a stroke-only silhouette by default so inlays get a real region', () => {
    // A closed square drawn with a stroke and no fill: the inlay is its area.
    const stroked = svg('<path d="M 2 2 H 12 V 12 H 2 Z" fill="none" stroke="#ff0000" stroke-width="1"/>');
    const options = { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser };
    const filled = parseArtwork(stroked, options);
    expect(filled.strokeObjects).toBe(1);
    expect(filled.objects).toHaveLength(1);
    expect(filled.objects[0].strokeWidth).toBeUndefined();
    // The stroke's own colour is used, not SVGLoader's white default for fill:none.
    expect(filled.objects[0].color).toBe('#ff0000');
    // 10x10 silhouette area, not a hairline: about 100 square units.
    expect(ringArea(filled.objects[0].contours)).toBeCloseTo(100, 0);

    const outlined = parseArtwork(stroked, { ...options, strokeMode: 'stroke' });
    expect(outlined.objects[0].strokeWidth).toBe(1);
    expect(outlined.objects[0].contours).toHaveLength(1);
    // A 1-unit band around a 10-unit square is about 40 square units.
    expect(ringArea(outlined.objects[0].contours)).toBeLessThan(60);
    expect(ringArea(outlined.objects[0].contours)).toBeGreaterThan(20);
  });

  it('reports text instead of silently exporting nothing for it', () => {
    const parsed = parse(svg('<text x="5" y="5">hi</text><rect id="box" x="0" y="0" width="4" height="4"/>'));
    expect(parsed.hasText).toBe(true);
    expect(parsed.objects.map((object) => object.name)).toEqual(['box']);
  });
});

/** Absolute contoured area: holes and bands subtract, as they should. */
function ringArea(contours: [number, number][][]): number {
  let area = 0;
  for (const ring of contours) {
    for (let i = 0; i < ring.length; i++) {
      const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
      area += (x1 * y2 - x2 * y1) / 2;
    }
  }
  return Math.abs(area);
}

describe('group authoring', () => {
  const parsed = parse(layered);
  const base = (): Group[] => groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));

  it('merges selected groups into one body source', () => {
    const groups = base();
    const merged = mergeGroups(groups, [groups[0].id, groups[2].id], 'Face art');
    expect(merged.map((group) => group.name)).toEqual(['Face art', 'details', 'Ungrouped']);
    expect(merged[0].objects.map((object) => object.name)).toEqual(['a', 'b']);
  });

  it('moves objects between groups and drops the emptied group', () => {
    const groups = base();
    const moved = moveObjects(groups, groups[2], groups[0].objects);
    expect(moved.map((group) => group.name)).toEqual(['details', 'layer2', 'Ungrouped']);
    expect(moved[1].objects.map((object) => object.name)).toEqual(['b', 'a']);
  });

  it('keeps the destination and first selection, not document order or dominant fill', () => {
    const groups = base();
    groups[2].color = '#123456';
    const moved = moveObjects(groups, groups[2], groups[0].objects);
    expect(moved[1].color).toBe('#123456');
    const [merged] = mergeGroups(groups, [groups[2].id, groups[0].id, groups[1].id], 'Badge');
    expect(merged).toMatchObject({ id: groups[2].id, name: 'Badge', color: '#123456' });
    applyColor([merged], 'fill', dominantColor(merged.objects), () => {});
    expect(merged.color).toBe('#ff0000');
    expect(merged.name).toBe('Badge');
  });

  it('uses a nearest display hint, but only the exact old auto name follows a fill', () => {
    expect(nearestColorName('#000080')).toBe('Navy');
    expect(nearestColorName('#000081')).toBe('≈ Navy');
    expect(nearestColorName('#FFD700')).toBe('Gold');
    const [navy, custom, unknown] = base();
    Object.assign(navy, { name: 'Navy', color: '#000080' });
    Object.assign(custom, { name: 'Panel', color: '#000080' });
    Object.assign(unknown, { name: 'Color #abcdef', color: '#ABCDEF' });
    applyColor([navy, custom, unknown], 'fill', '#008000', () => {});
    expect([navy.name, custom.name, unknown.name]).toEqual(['Green', 'Panel', 'Green']);
    expect(colorsNear('#000', '#00001FFF')).toBe(true);
    expect(colorsNear('#000000', '#000020')).toBe(false);
    expect(colorsNear('#000000', '#101818')).toBe(false);
  });

  it('groups objects by fill colour regardless of existing groups', () => {
    const groups = groupsByColor(parsed.objects);
    expect(groups.map((group) => [group.name, group.objects.map((object) => object.name)])).toEqual([
      ['Red', ['a', 'c']], ['Lime', ['b']], ['Blue', ['loose']],
    ]);
    expect(colorName('#ff0000')).toBe('Red');
    expect(colorName('#123456')).toBe('Color #123456');
    expect(groupsByColor(parsed.objects).map((group) => group.color)).toEqual(['#ff0000', '#00ff00', '#0000ff']);
  });

  it('deletes a group without deleting the others', () => {
    const groups = base();
    expect(deleteGroup(groups, groups[1].id).map((group) => group.name)).toEqual(['layer1', 'layer2', 'Ungrouped']);
  });
});

describe('export selection', () => {
  it('excludes hidden and zero-depth groups and reports their objects', () => {
    const parsed = parse(layered);
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));
    groups[0].visible = false;
    groups[2].depth = 0;
    expect(groups.map(exportsGroup)).toEqual([false, true, false, true]);
    expect(excludedObjects(groups).map((entry) => entry.group.name)).toEqual(['layer1', 'layer2']);
    const flat = flattenGroups(groups);
    expect(flat.map((group) => group.name)).toEqual(['details', 'Ungrouped']);
    // Flattened depth is the positive distance; the sign lives on the group.
    expect(flat[0].depth).toBe(Math.abs(groups[1].depth));
  });

  it('applies group depth, direction and colour rather than per-object values', () => {
    const parsed = parse(layered);
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));
    // A negative depth is inward: the sign is the direction, so the flattened
    // artwork carries a positive distance plus the direction it implies.
    groups[0].depth = -3.5;
    groups[0].color = '#abcdef';
    const [group] = flattenGroups(groups);
    expect(group.depth).toBe(3.5);
    expect(group.direction).toBe('inward');
    expect(group.color).toBe('#abcdef');
    // Two objects in layer1 stay two regions so their overlap unions once.
    expect(group.regions).toHaveLength(1);
  });

  it('applies placement rotation and scale to contour points', () => {
    expect(placeContour([[1, 0]], { x: 10, y: 5, rotation: 90, scaleX: 2, scaleY: 1 })[0].map((value) => Number(value.toFixed(6))))
      .toEqual([10, 7]);
  });

  it('scales each axis on its own, so artwork can stretch', () => {
    const placement = { x: 0, y: 0, rotation: 0, scaleX: 3, scaleY: 0.5 };
    expect(placeContour([[2, 4]], placement)[0]).toEqual([6, 2]);
    // Rotation applies after the per-axis factors, so a stretched shape rotates
    // like any other artwork: (2, 4) becomes (6, 2), then rotates 90° to (-2, 6).
    expect(placeContour([[2, 4]], { ...placement, rotation: 90 })[0].map((value) => Number(value.toFixed(6))))
      .toEqual([-2, 6]);
  });

  it('moves each group independently instead of sharing one placement', () => {
    const source = parse(layered);
    const groups = groupsFromSvg(source.objects, source.groups.map((group) => group.name));
    const center = (contours: [number, number][][]) => {
      const xs = contours.flatMap((ring) => ring.map(([x]) => x));
      return (Math.min(...xs) + Math.max(...xs)) / 2;
    };
    const before = flattenGroups(groups).map((group) => center(group.contours));
    groups[0].placement.x = 10;
    groups[1].placement.x = -4;
    const after = flattenGroups(groups).map((group) => center(group.contours));
    expect(after[0] - before[0]).toBeCloseTo(10, 6);
    expect(after[1] - before[1]).toBeCloseTo(-4, 6);
  });

  it('moves every group together through the shared placement', () => {
    const source = parse(layered);
    const groups = groupsFromSvg(source.objects, source.groups.map((group) => group.name));
    const centre = (contours: [number, number][][]) => {
      const xs = contours.flatMap((ring) => ring.map(([x]) => x));
      return (Math.min(...xs) + Math.max(...xs)) / 2;
    };
    const before = flattenGroups(groups).map((group) => centre(group.contours));
    const shared = { ...defaultPlacement(), x: 25 };
    const after = flattenGroups(groups, shared).map((group) => centre(group.contours));
    after.forEach((value, index) => expect(value - before[index]).toBeCloseTo(25, 6));
  });

  it('rotates and scales the shared placement around the face origin', () => {
    const source = parse(layered);
    const groups = groupsFromSvg(source.objects, source.groups.map((group) => group.name));
    groups[0].placement = { x: 4, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    const rotated = effectivePlacement(groups[0].placement, { x: 0, y: 0, rotation: 90, scaleX: 1, scaleY: 1 });
    expect(rotated.x).toBeCloseTo(0, 6);
    expect(rotated.y).toBeCloseTo(4, 6);
    const scaled = effectivePlacement(groups[0].placement, { x: 0, y: 0, rotation: 0, scaleX: 2, scaleY: 2 });
    expect([scaled.x, scaled.y, scaled.scaleX, scaled.scaleY]).toEqual([8, 0, 2, 2]);
    // A stretched shared layer scales each axis of the artwork it carries.
    const stretched = effectivePlacement(groups[0].placement, { x: 0, y: 0, rotation: 0, scaleX: 3, scaleY: 2 });
    expect([stretched.x, stretched.scaleX, stretched.scaleY]).toEqual([12, 3, 2]);
  });

  it('bounds every placed group for one set of handles', () => {
    const source = parse(layered);
    const groups = groupsFromSvg(source.objects, source.groups.map((group) => group.name));
    const local = placedBounds(groups);
    const shifted = placedBounds(groups, { ...defaultPlacement(), x: 5, scaleX: 2, scaleY: 2 });
    expect(shifted.min[0]).toBeCloseTo(local.min[0] * 2 + 5, 6);
    expect(shifted.max[0]).toBeCloseTo(local.max[0] * 2 + 5, 6);
  });

  it('recentres artwork on its own bounds so placement starts centred', () => {
    const parsed = parse(svg('<rect x="10" y="10" width="10" height="10" fill="#ff0000"/>'));
    centerArtwork(parsed.objects);
    expect(parsed.objects[0].bounds).toEqual({ min: [-5, -5], max: [5, 5] });
    const flat = flattenGroups([groupsByColor(parsed.objects)[0]]);
    const xs = flat[0].contours[0].map(([x]) => x);
    expect(Math.min(...xs)).toBeCloseTo(-5, 6);
  });

  it('creates independent ids so grouping twice does not alias rows', () => {
    const first = groupsByColor(parse(layered).objects);
    const second = groupsByColor(parse(layered).objects);
    expect(first[0].id).not.toBe(second[0].id);
  });
});

describe('fitting artwork to a face', () => {
  it('scales imported artwork to the face instead of raw SVG units', () => {
    const parsed = parse(svg('<rect x="-300" y="-500" width="600" height="1000" fill="#ff0000"/>'));
    // The face is a 20 mm half-extent square; the artwork is 1000 units tall.
    expect(fitScale(parsed.objects, 20)).toBeCloseTo((20 * 0.9) / 1000, 9);
    expect(faceExtent([[[-15, -20], [15, -20], [15, 20], [-15, 20]]])).toBe(20);
  });
});

describe('artwork parked outside the artboard', () => {
  // Drawing apps often keep per-colour copies beside the artboard, as the real
  // Ruby Aviator file does; those copies are what compose the image. Every copy
  // carries the same drawing at its own slot, so alignment must recover the slot.
  const drawing = (dx: number, colour: string) => `
    <path d="M ${10 + dx} 10 H ${30 + dx} V 40 H ${10 + dx} Z" fill="${colour}"/>
    <path d="M ${40 + dx} 15 C ${50 + dx} 25 ${60 + dx} 25 ${70 + dx} 15 L ${70 + dx} 45 H ${40 + dx} Z" fill="${colour}"/>`;
  const sideBySide = svg(`
    <g id="art">${drawing(0, '#ff0000')}</g>
    <g id="black">${drawing(400, '#000000')}</g>
    <g id="navy">${drawing(800, '#0000ff')}</g>`);

  it('flags groups that lie wholly outside the viewBox', () => {
    const parsed = parse(sideBySide);
    expect(parsed.offCanvasGroups).toEqual(['black', 'navy']);
    expect(parsed.viewport.min[0]).toBeCloseTo(0, 6);
    expect(parsed.viewport.max[0]).toBeCloseTo(100, 6);
  });

  it('recovers each copy\'s slot so the layers line up', () => {
    const parsed = parse(sideBySide);
    const before = new Map(parsed.objects.map((object) => [object.color, { ...object.bounds }]));
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name), parsed.offCanvasGroups, parsed.viewport);
    expect(groups.every((group) => group.visible)).toBe(true);
    // Every layer must land on the red artwork's position, not merely inside the
    // canvas: a whole-copy offset is what leaves the colours side by side.
    const art = placedBounds(groups.filter((group) => group.name === 'art'));
    for (const group of groups.filter((entry) => entry.name !== 'art')) {
      const bounds = placedBounds([group]);
      expect(bounds.min[0]).toBeCloseTo(art.min[0], 0);
      expect(bounds.max[0]).toBeCloseTo(art.max[0], 0);
      expect(bounds.min[1]).toBeCloseTo(art.min[1], 0);
      expect(bounds.max[1]).toBeCloseTo(art.max[1], 0);
    }
    expect(before.size).toBeGreaterThan(0);
  });

  it('recovers each slot from filled area, not from boxes or vertices', () => {
    // The real Ruby Aviator file cannot be aligned by bounding box or by matching
    // vertices: each colour layer is a separately traced fill, so no vertex of a
    // layer lands on a reference vertex (0% at a 5-unit tolerance), and its box is
    // narrower and off-centre by its own amount. Only filled-area overlap finds
    // the slot. This fixture reproduces exactly that:
    //   - the reference is a 100x40 bar with an asymmetric 20-wide stem below it;
    //   - each layer covers only part of that footprint, offset by half a unit so
    //     no vertex coincides with the reference's;
    //   - the layers' boxes are all 47 wide, so bbox centring under-shifts them.
    const layer = (dx: number, colour: string) => `
      <rect x="${300.5 + dx}" y="0.5" width="47" height="39" fill="${colour}"/>
      <rect x="${320.5 + dx}" y="40.5" width="17" height="59" fill="${colour}"/>`;
    const parsed = parse(svg(`
      <g id="art"><rect x="0" y="0" width="100" height="40" fill="#ff0000"/><rect x="20" y="40" width="20" height="60" fill="#ff0000"/></g>
      <g id="a">${layer(0, '#000000')}</g>
      <g id="b">${layer(250, '#0000ff')}</g>`));
    expect(parsed.offCanvasGroups).toEqual(['a', 'b']);
    const original = new Map(parsed.objects.map((object) => [object, { x: object.bounds.min[0], y: object.bounds.min[1] }]));
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name), parsed.offCanvasGroups, parsed.viewport);
    const shifted = (name: string) => {
      const group = groups.find((entry) => entry.name === name)!;
      return Math.min(...group.objects.map((object) => object.bounds.min[0] - original.get(object)!.x));
    };
    // The true slots are 300.5 and 550.5; shifts are whole units, so each lands
    // within one of it. A bbox-centring implementation is about 25 units out on
    // both, which is the bug this guards against.
    expect(shifted('a')).toBeGreaterThanOrEqual(-301.5);
    expect(shifted('a')).toBeLessThanOrEqual(-299.5);
    expect(shifted('b')).toBeGreaterThanOrEqual(-551.5);
    expect(shifted('b')).toBeLessThanOrEqual(-549.5);
    // Alignment is horizontal only: every Y is untouched.
    for (const group of groups) for (const object of group.objects) {
      expect(object.bounds.min[1]).toBe(original.get(object)!.y);
    }
  });

  it('hides them when no canvas is known', () => {
    const parsed = parse(sideBySide);
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name), parsed.offCanvasGroups);
    expect(groups.map((group) => [group.name, group.visible])).toEqual([
      ['art', true], ['black', false], ['navy', false],
    ]);
  });

  it('leaves a file whose layers all share coordinates untouched', () => {
    const stacked = svg('<g id="a"><rect x="0" y="0" width="10" height="10" fill="#ff0000"/></g><g id="b"><rect x="5" y="0" width="10" height="10" fill="#00ff00"/></g>');
    const parsed = parse(stacked);
    expect(parsed.offCanvasGroups).toEqual([]);
    expect(groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name)).every((group) => group.visible)).toBe(true);
  });
});

describe('centring around visible artwork', () => {
  it('ignores off-canvas duplicates when centring and fitting', () => {
    const parsed = parse(svg('<g id="art"><rect x="0" y="0" width="20" height="20" fill="#ff0000"/></g><g id="copy"><rect x="800" y="0" width="20" height="20" fill="#00ff00"/></g>'));
    expect(parsed.offCanvasGroups).toEqual(['copy']);
    const visible = parsed.objects.filter((object) => object.group !== 'copy');
    centerArtwork(parsed.objects, visible);
    // The visible square ends up centred on the origin...
    expect(parsed.objects[0].bounds).toEqual({ min: [-10, -10], max: [10, 10] });
    // ...and the fit is driven by its 20-unit size, not the 820-unit spread.
    expect(fitScale(visible, 20)).toBeCloseTo(0.9, 6);
  });
});
