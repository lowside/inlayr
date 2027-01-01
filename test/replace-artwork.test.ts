import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import createManifold from 'manifold-3d';
import { JSDOM } from 'jsdom';
import type { Vec2 } from 'manifold-3d';
import { selectFace } from '../src/core/faces';
import {
  defaultOutline, defaultUnderLayer, effectivePlacement, groupsByColor, mergeGroups, moveObjects, placeContour, type Group,
} from '../src/core/groups';
import { applyColor } from '../src/core/group-colors';
import { assignSlots, sourcePalette } from '../src/core/filaments';
import { splitCovered } from '../src/core/fill-groups';
import { detailedSvg } from './fixtures';
import { kernelReady } from '../src/core/geometry';
import type { MeshData } from '../src/core/mesh';
import { parse, serialize } from '../src/core/project';
import { replaceArtwork } from '../src/core/replace-artwork';
import { BUNDLED_FONT_ID, loadFont } from '../src/core/text';
import {
  addArtwork, addFace, addText, editText, regroupObjects, resetGroupPlacement, restoreWorkspace, snapshot, textOfGroup,
} from '../src/core/workspace';
import type { FaceWork, Workspace } from '../src/core/workspace';
import type { StrokeMode } from '../src/core/svg-artwork';

await kernelReady;
const wasm = await createManifold();
wasm.setup();
// 20 x 20 x 10 box, top face at z = 0.
const raw = wasm.Manifold.cube([20, 20, 10], true).translate([0, 0, -5]).getMesh();
const box: MeshData = { vertProperties: new Float32Array(raw.vertProperties), triVerts: new Uint32Array(raw.triVerts) };
const options = {
  DOMParser: new JSDOM('').window.DOMParser as unknown as typeof globalThis.DOMParser,
  // A full palette, so a test may put a group in any slot.
  slots: Array.from({ length: 16 }, () => ({ color: '#ffffff', name: '' })),
};
const font = loadFont(new Uint8Array(readFileSync('src/assets/fonts/AtkinsonHyperlegible-Bold.ttf')), BUNDLED_FONT_ID, false);

const top = (() => {
  const p = box.vertProperties, t = box.triVerts;
  for (let i = 0; i < t.length / 3; i++) {
    const [a, b, c] = [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]].map((v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) return i;
  }
  throw new Error('box has no top face');
})();

const svg = (body: string, attributes = 'viewBox="0 0 100 100"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${body}</svg>`;
const rect = (id: string, x: number, y: number, width: number, height: number, fill: string) =>
  `<rect id="${id}" x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`;
const layer = (id: string, body: string) => `<g id="${id}">${body}</g>`;
const BODY = layer('Body', rect('b1', 10, 10, 40, 60, '#ff0000'));
const LID = layer('Lid', rect('l1', 55, 30, 30, 20, '#0000ff'));
// Below and left of the rest, so the new drawing's centre is not the old one's.
const HANDLE = layer('Handle', rect('h1', 0, 80, 10, 10, '#00ff00'));
const cup = svg(BODY + LID);
const cupWithHandle = svg(BODY + LID + HANDLE);

function setup(text = cup, strokeMode: StrokeMode = 'fill') {
  const workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
  const face = addFace(workspace, selectFace(box, top));
  addArtwork(face, text, 'cup.svg', strokeMode, options);
  return { workspace, face };
}

const groupNamed = (face: FaceWork, name: string) => face.groups.find((group) => group.name === name)!;

/** Where each object's points are on the face, keyed by object name. */
function positions(face: FaceWork): Map<string, Vec2[]> {
  return new Map(face.groups.flatMap((group) => group.objects.map((object): [string, Vec2[]] =>
    [object.name, object.contours.flatMap((ring) => placeContour(ring, effectivePlacement(group.placement, face.shared)))])));
}

function expectUnmoved(before: Map<string, Vec2[]>, after: Map<string, Vec2[]>, names = [...before.keys()]) {
  for (const name of names) {
    const was = before.get(name)!, is = after.get(name)!;
    expect(is, name).toHaveLength(was.length);
    was.forEach(([x, y], i) => expect(Math.hypot(is[i][0] - x, is[i][1] - y), name).toBeLessThan(0.01));
  }
}

/** Bounds of the named objects, along axes turned by `rotation` degrees. */
function bounds(points: Map<string, Vec2[]>, names = [...points.keys()], rotation = 0) {
  const radians = (-rotation * Math.PI) / 180;
  const all = names.flatMap((name) => points.get(name)!).map(([x, y]) =>
    [x * Math.cos(radians) - y * Math.sin(radians), x * Math.sin(radians) + y * Math.cos(radians)]);
  const xs = all.map(([x]) => x), ys = all.map(([, y]) => y);
  const min = [Math.min(...xs), Math.min(...ys)], max = [Math.max(...xs), Math.max(...ys)];
  return { min, max, width: max[0] - min[0], height: max[1] - min[1], centre: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2] };
}

function expectFitted(was: ReturnType<typeof bounds>, now: ReturnType<typeof bounds>) {
  expect(now.centre[0]).toBeCloseTo(was.centre[0], 4);
  expect(now.centre[1]).toBeCloseTo(was.centre[1], 4);
  expect(now.width).toBeLessThanOrEqual(was.width + 0.001);
  expect(now.height).toBeLessThanOrEqual(was.height + 0.001);
  // It fills the box one way.
  expect(Math.max(now.width / was.width, now.height / was.height)).toBeCloseTo(1, 4);
}

describe('same page', () => {
  it.each([
    ['in a turned layout', (face: FaceWork) => Object.assign(face.shared, { x: 1, y: -1, rotation: 37 })],
    ['in a mirrored layout', (face: FaceWork) => Object.assign(face.shared, { x: 1, rotation: 15, scaleX: -face.shared.scaleX })],
    ['with one colour moved on its own', (face: FaceWork) =>
      Object.assign(groupNamed(face, 'Lid').placement, { x: 6, y: -9, rotation: 20, scaleX: 1.4, scaleY: 0.8 })],
  ])('keeps every unchanged shape in place %s', (_, arrange) => {
    const { face } = setup();
    arrange(face);
    const before = positions(face);
    const report = replaceArtwork(face, 0, cupWithHandle, 'cup-v2.svg', options);
    expect(report).toMatchObject({ rule: 'lined-up', kept: ['Body', 'Lid'], added: ['Handle'], gone: [], separateLost: false });
    expectUnmoved(before, positions(face));
    // The new group gets the placement of the drawing's first group.
    expect(groupNamed(face, 'Handle').placement).toEqual(groupNamed(face, 'Body').placement);
    expect(face.artworks).toMatchObject([{ name: 'cup-v2.svg', objectCount: 3 }]);
  });

  it('lines up the same viewBox written in mm and in px', () => {
    const page = (unit: string) => `viewBox="0 0 100 100" width="100${unit}" height="100${unit}"`;
    const { face } = setup(svg(BODY + LID, page('mm')));
    Object.assign(face.shared, { x: 1, rotation: 30 });
    const before = positions(face);
    expect(replaceArtwork(face, 0, svg(BODY + LID + HANDLE, page('px')), 'cup-v2.svg', options).rule).toBe('lined-up');
    expectUnmoved(before, positions(face));
  });

  it('lines up a drawing that was already past the edge', () => {
    const { face } = setup();
    face.shared.x = 8;
    const before = positions(face);
    expect(replaceArtwork(face, 0, cupWithHandle, 'cup-v2.svg', options).rule).toBe('lined-up');
    expectUnmoved(before, positions(face));
  });

  it('fits in the old box when lining up would pass the face edge', () => {
    const square = layer('Body', rect('b1', 10, 10, 40, 40, '#ff0000'));
    const { face } = setup(svg(square));
    const was = bounds(positions(face));
    const report = replaceArtwork(face, 0, svg(square + layer('Far', rect('f1', 90, 10, 10, 10, '#000000'))), 'far.svg', options);
    expect(report.rule).toBe('past-edge');
    expectFitted(was, bounds(positions(face)));
  });
});

describe('different page', () => {
  it.each([['taller', 10, 90], ['wider', 90, 10]])('fits a %s drawing inside the old box, centred', (_, width, height) => {
    const { face } = setup();
    face.shared.x = 2;
    const was = bounds(positions(face));
    const next = svg(layer('Body', rect('b1', 0, 0, width, height, '#ff0000')), `viewBox="0 0 ${width} ${height}"`);
    const report = replaceArtwork(face, 0, next, 'other.svg', options);
    expect(report).toMatchObject({ rule: 'page-differs', kept: ['Body'], gone: ['Lid'], separateLost: false });
    const now = bounds(positions(face));
    expectFitted(was, now);
    expect(now.width / now.height).toBeCloseTo(width / height, 4);
    expect(report.was).toEqual([expect.closeTo(was.width), expect.closeTo(was.height)]);
    expect(report.size).toEqual([expect.closeTo(now.width), expect.closeTo(now.height)]);
  });

  it('measures the old box along the drawing\'s own axes', () => {
    const { face } = setup();
    Object.assign(face.shared, { x: 1, y: 1, rotation: 30, scaleX: -face.shared.scaleX });
    const was = bounds(positions(face), undefined, 30);
    const next = svg(layer('Body', rect('b1', 0, 0, 30, 10, '#ff0000') + rect('b2', 0, 20, 10, 10, '#ff0000')), 'viewBox="0 0 30 30"');
    replaceArtwork(face, 0, next, 'other.svg', options);
    const now = positions(face);
    expectFitted(was, bounds(now, undefined, 30));
    const at = effectivePlacement(face.groups[0].placement, face.shared);
    expect(at.rotation).toBeCloseTo(30);
    expect(at.scaleX).toBeLessThan(0);
    expect(at.scaleY).toBeGreaterThan(0);
  });

  it('says a separately moved colour was not kept', () => {
    const { face } = setup();
    Object.assign(groupNamed(face, 'Lid').placement, { x: 5, rotation: 45 });
    const report = replaceArtwork(face, 0, svg(BODY + LID, 'viewBox="0 0 120 100"'), 'cup-v2.svg', options);
    expect(report).toMatchObject({ rule: 'page-differs', separateLost: true });
    expect(groupNamed(face, 'Lid').placement).toEqual(groupNamed(face, 'Body').placement);
  });
});

it('moves nothing else on the face, whether the drawing is first, middle or only', () => {
  for (const index of [0, 1, 2]) {
    const { face } = setup();
    addArtwork(face, svg(layer('Body', rect('o1', 0, 0, 7, 7, '#111111'))), 'other.svg', 'fill', options);
    addArtwork(face, svg(layer('Third', rect('t1', 0, 0, 500, 700, '#222222')), 'viewBox="0 0 700 700"'), 'third.svg', 'fill', options);
    addText(face, font, { text: 'A', fontId: BUNDLED_FONT_ID, size: 3, spacing: 0, align: 'center' });
    Object.assign(face.shared, { x: 1, rotation: 10 });
    const other = face.groups.find((group) => group.objects[0].name === 'o1')!;
    other.slot = 7;
    const before = positions(face);
    const kept = face.groups.map((group) => [group.objects[0].name, group.slot, group.depth]);
    const names = [['b1', 'l1'], ['o1'], ['t1']][index];
    const next = [cupWithHandle, svg(layer('Body', rect('o1', 0, 0, 9, 9, '#111111'))), svg(layer('Third', rect('t1', 0, 0, 7, 7, '#222222')))][index];
    replaceArtwork(face, index, next, 'new.svg', options);
    const stay = [...before.keys()].filter((name) => !names.includes(name));
    expectUnmoved(before, positions(face), stay);
    for (const entry of kept.filter(([name]) => stay.includes(name as string))) {
      expect(face.groups.map((group) => [group.objects[0].name, group.slot, group.depth])).toContainEqual(entry);
    }
  }
  const { face } = setup();
  face.shared.x = 2;
  const before = positions(face);
  replaceArtwork(face, 0, cup, 'cup.svg', options);
  expectUnmoved(before, positions(face));
  expect(face.shared.x).toBe(2);
});

it('keeps every setting of a matched group', () => {
  const { face } = setup();
  const settings = {
    color: '#123456', slot: 3, depth: 1.2, direction: 'outward' as const, depthForm: 'layers' as const, layerHeight: 0.2,
    clearance: 0.3, visible: false, underprint: [defaultUnderLayer()], outline: defaultOutline(), restoredDepth: -2,
  };
  Object.assign(groupNamed(face, 'Lid'), settings);
  const { id } = groupNamed(face, 'Lid');
  replaceArtwork(face, 0, cupWithHandle, 'cup-v2.svg', options);
  expect(groupNamed(face, 'Lid')).toMatchObject({ id, ...settings });
  expect(groupNamed(face, 'Handle')).toMatchObject({ color: '#00ff00', depth: -0.5, visible: true, underprint: [] });
});

it('matches By fill colour groups after a repaint', () => {
  const shapes = (green: string) => svg(rect('r1', 10, 10, 20, 20, '#ff0000') + rect('r2', 40, 10, 20, 20, '#ff0000')
    + rect('r3', 10, 40, 20, 20, '#0000ff') + green);
  const { face } = setup(shapes(''));
  face.groups = regroupObjects(face, groupsByColor);
  const red = groupNamed(face, 'Red');
  red.depth = -2;
  applyColor({ faces: [face], ...sourcePalette() }, [groupNamed(face, 'Blue')], 'fill', '#000000', () => {});
  expect(face.groups.map((group) => group.name)).toEqual(['Red', 'Black']);
  groupNamed(face, 'Black').depth = -3;
  const report = replaceArtwork(face, 0, shapes(rect('r4', 40, 40, 20, 20, '#00ff00')), 'v2.svg', options);
  expect(report).toMatchObject({ kept: ['Red', 'Black'], added: ['Lime'], gone: [], byHand: false });
  expect(face.groups.map((group) => [group.name, group.depth, group.objects.length]))
    .toEqual([['Red', -2, 2], ['Black', -3, 1], ['Lime', -0.5, 1]]);
});

it('keeps the stars of a flag on top, with the settings of each group', () => {
  const flag = (stars: string) => svg(rect('s1', 0, 0, 100, 20, '#ff0000') + rect('s2', 0, 20, 100, 20, '#ffffff')
    + rect('s3', 0, 40, 100, 20, '#ff0000') + rect('corner', 0, 0, 50, 40, '#0000ff') + stars);
  const star = rect('star1', 10, 25, 5, 5, '#ffffff'), more = star + rect('star2', 30, 5, 5, 5, '#ffffff');
  const summary = (face: FaceWork) => face.groups.map((group) => [group.name, group.depth, group.objects.length]);
  const { face } = setup(flag(star));
  face.groups = splitCovered(regroupObjects(face, groupsByColor), face.objects) as Group[];
  face.groups.forEach((group, i) => { group.depth = -1 - i; });
  const ids = face.groups.map((group) => group.id);
  expect(replaceArtwork(face, 0, flag(more), 'v2.svg', options)).toMatchObject({ added: [], gone: [], byHand: false });
  expect(summary(face)).toEqual([['Red', -1, 2], ['White', -2, 1], ['Blue', -3, 1], ['White', -4, 2]]);
  expect(face.groups.map((group) => group.id)).toEqual(ids);

  // One white group, from a drawing without stars or a project saved before spec 0056.
  for (const old of ['', star]) {
    const { face: whole } = setup(flag(old));
    whole.groups = regroupObjects(whole, groupsByColor);
    Object.assign(groupNamed(whole, 'White'), { depth: -2, slot: 3, underprint: [defaultUnderLayer()] });
    expect(replaceArtwork(whole, 0, flag(more), 'v2.svg', options)).toMatchObject({ kept: ['Red', 'White', 'Blue'], added: [], gone: [] });
    expect(summary(whole)).toEqual([['Red', -0.5, 2], ['White', -2, 1], ['Blue', -0.5, 1], ['White', -2, 2]]);
    const [, stripes, , stars] = whole.groups;
    expect(stars).toMatchObject({ slot: 3, underprint: stripes.underprint, placement: stripes.placement });
    expect(stars.id).not.toBe(stripes.id);
    expect(stars.underprint).not.toBe(stripes.underprint);
  }
});

it('keeps one group per colour when the new drawing needs more than 8 extra groups', () => {
  const nested = (count: number) => svg(Array.from({ length: count }, (_, i) =>
    rect(`s${i}`, i * 2, i * 2, 100 - i * 4, 100 - i * 4, i % 2 ? '#0000ff' : '#ff0000')).join(''));
  const { face } = setup(nested(2));
  face.groups = regroupObjects(face, groupsByColor);
  groupNamed(face, 'Red').depth = -2;
  groupNamed(face, 'Blue').depth = -3;
  const swap = (count: number) => replaceArtwork(face, 0, nested(count), 'v2.svg', options);
  const depths = () => face.groups.map((group) => [group.name, group.depth]);
  const pair = [['Red', -2], ['Blue', -3]];
  expect(swap(10)).toMatchObject({ unsplit: null, byHand: false });
  expect(depths()).toEqual([...pair, ...pair, ...pair, ...pair, ...pair]);
  expect(swap(11)).toMatchObject({ unsplit: 'too-many-groups', byHand: false, kept: ['Red', 'Blue'], added: [] });
  expect(depths()).toEqual(pair);
  expect(swap(10)).toMatchObject({ unsplit: null, byHand: false });
  expect(depths()).toEqual([...pair, ...pair, ...pair, ...pair, ...pair]);
});

it('counts the points of the old and the new drawing together, and keeps the settings when that is too many', () => {
  // About 3 of the 5 million points to compare: one such drawing is split, two in one swap are not.
  const text = detailedSvg(40, 940);
  const { face } = setup(text);
  const split = splitCovered(regroupObjects(face, groupsByColor), face.objects) as Group[];
  expect(split.map((group) => group.name)).toEqual(['Red', 'Blue', 'Red']);
  face.groups = split;
  groupNamed(face, 'Red').depth = -2;
  groupNamed(face, 'Blue').depth = -3;
  const swap = () => replaceArtwork(face, 0, text, 'v2.svg', options);
  const depths = () => face.groups.map((group) => [group.name, group.depth]);
  expect(swap()).toMatchObject({ unsplit: 'too-detailed', retry: true, byHand: false, kept: ['Red', 'Blue'], added: [] });
  expect(depths()).toEqual([['Red', -2], ['Blue', -3]]);
  // One group per colour needs no comparing to recognise, so now the new drawing has all of it.
  expect(swap()).toMatchObject({ unsplit: null, retry: false, byHand: false });
  expect(depths()).toEqual([['Red', -2], ['Blue', -3], ['Red', -2]]);
  // No colours overlap in the new drawing, so it has nothing to split, whatever the old one used up.
  expect(replaceArtwork(face, 0, detailedSvg(40, 2000, false), 'v3.svg', options)).toMatchObject({ unsplit: null, retry: false });
  expect(face.groups.map((group) => group.name)).toEqual(['Red', 'Blue']);
  // Too detailed on its own: By fill colour would stop at the same place.
  expect(replaceArtwork(face, 0, detailedSvg(40, 2000), 'v4.svg', options)).toMatchObject({ unsplit: 'too-detailed', retry: false });
});

it('keeps place and size only after a hand merge, and leaves the text in the mixed group', () => {
  const { face } = setup();
  const { group: text } = addText(face, font, { text: 'A', fontId: BUNDLED_FONT_ID, size: 3, spacing: 0, align: 'center' });
  const glyphs = [...text.objects];
  face.groups = mergeGroups(face.groups, [groupNamed(face, 'Body').id, groupNamed(face, 'Lid').id], 'Badge');
  face.groups = moveObjects(face.groups, groupNamed(face, 'Badge'), glyphs);
  groupNamed(face, 'Badge').depth = -3;
  const names = glyphs.map((glyph) => glyph.name);
  const before = positions(face);
  const report = replaceArtwork(face, 0, cup, 'cup.svg', options);
  expect(report).toMatchObject({ byHand: true, rule: 'lined-up', kept: [] });
  expect(groupNamed(face, 'Badge')).toMatchObject({ objects: glyphs, depth: -3 });
  expect(groupNamed(face, 'Body')).toMatchObject({ depth: -0.5 });
  expect(groupNamed(face, 'Lid')).toBeDefined();
  expectUnmoved(before, positions(face), [...names, 'b1', 'l1']);
});

it('keeps place and size only after a hand split', () => {
  const two = svg(layer('Body', rect('b1', 10, 10, 20, 20, '#ff0000') + rect('b2', 40, 10, 20, 20, '#ff0000')));
  const { face } = setup(two);
  const [body] = face.groups;
  body.depth = -2;
  face.groups = [{ ...body, objects: [body.objects[0]] }, { ...body, id: 'group-999', name: 'Half', objects: [body.objects[1]] }];
  const before = positions(face);
  const report = replaceArtwork(face, 0, two, 'two.svg', options);
  expect(report).toMatchObject({ byHand: true, kept: [] });
  expect(face.groups.map((group) => [group.name, group.depth])).toEqual([['Body', -0.5]]);
  expectUnmoved(before, positions(face));
});

it('says the file\'s new colour was not used on a matched group', () => {
  const { face } = setup();
  expect(replaceArtwork(face, 0, cup, 'same.svg', options).recoloured).toBe(false);
  const report = replaceArtwork(face, 0, cup.replace('#0000ff', '#00ffff'), 'v2.svg', options);
  expect(report).toMatchObject({ kept: ['Body', 'Lid'], recoloured: true });
  expect(groupNamed(face, 'Lid').color).toBe('#0000ff');
});

const red = rect('r', 10, 10, 20, 20, '#ff0000');
const blue = rect('b', 40, 10, 20, 20, '#0000ff');
const secondBlue = rect('b2', 70, 10, 20, 20, '#0000ff');

it.each([
  ['a shape is added', red + blue + secondBlue, false],
  ['the shapes are reordered', blue + red, false],
  ['a less common colour changes', red + blue.replace('#0000ff', '#00ffff'), true],
])('judges the colours of a mixed group when %s', (_, after, recoloured) => {
  const { face } = setup(svg(red + blue));
  expect(replaceArtwork(face, 0, svg(after), 'v2.svg', options)).toMatchObject({ kept: ['Ungrouped'], recoloured });
});

it.each(['the group swatch', 'its filament slot'])('does not report the colour a group was already given by %s', (by) => {
  const { workspace, face } = setup();
  assignSlots(workspace);
  const lid = groupNamed(face, 'Lid');
  if (by === 'the group swatch') applyColor(workspace, [lid], 'fill', '#00ffff', () => {});
  else workspace.slots[lid.slot! - 1].color = '#00ffff';
  const report = replaceArtwork(face, 0, cup.replace('#0000ff', '#00ffff'), 'v2.svg', { ...options, slots: workspace.slots });
  expect(report).toMatchObject({ kept: ['Body', 'Lid'], recoloured: false });
});

it('keeps an edited text in place and editable, through save and reopen', async () => {
  const { workspace, face } = setup();
  const params = { text: 'Jahn', fontId: BUNDLED_FONT_ID, size: 3, spacing: 0, align: 'center' as const };
  const added = addText(face, font, params).group;
  const fonts = () => font;
  const edited = editText(face, added.id, fonts, { ...params, text: 'John' }).group;
  const letters = positions(face);
  const names = edited.objects.map((object) => object.name);
  replaceArtwork(face, 0, cupWithHandle, 'v2.svg', options);
  expectUnmoved(letters, positions(face), names);
  expect(textOfGroup(face, groupNamed(face, 'John'))).toBe(face.texts[0]);

  const saved = await serialize({ ...workspace, model: { name: 'box.stl', bytes: new Uint8Array([1]) } });
  const reopened = restoreWorkspace((await parse(saved)).project, box, { ...options, fonts }).faces[0];
  expectUnmoved(positions(face), positions(reopened));
  const again = editText(reopened, groupNamed(reopened, 'John').id, fonts, { ...params, text: 'Joan' }).group;
  expect(again.name).toBe('Joan');
  expect(reopened.groups.map((group) => group.name)).toEqual(['Body', 'Lid', 'Handle', 'Joan']);
});

it('keeps the old stroke mode', () => {
  const line = (extra: string) => svg(`<path id="p1" fill="none" stroke="#000000" stroke-width="8" d="M10 10H60V60H10Z"/>${extra}`);
  const { face } = setup(line(''), 'stroke');
  const before = positions(face);
  replaceArtwork(face, 0, line(rect('r1', 70, 70, 10, 10, '#ff0000')), 'v2.svg', options);
  expect(face.artworks[0].strokeMode).toBe('stroke');
  expectUnmoved(before, positions(face), ['p1']);
});

it.each([['not SVG', 'hello'], ['shapeless', svg('')]])('changes nothing when the file cannot be used: %s', (_, text) => {
  const { workspace, face } = setup();
  const before = snapshot(workspace);
  expect(() => replaceArtwork(face, 0, text, 'bad.svg', options)).toThrow();
  expect(workspace).toEqual(before);
});

it('keeps positions and Reset placement size through save and reopen', async () => {
  for (const attributes of ['viewBox="0 0 100 100"', 'viewBox="0 0 100 100" width="100mm" height="100mm"', 'viewBox="0 0 400 400"']) {
    const { workspace, face } = setup();
    Object.assign(face.shared, { x: 1, rotation: 20 });
    replaceArtwork(face, 0, svg(BODY + LID, attributes), 'cup-v2.svg', options);
    const before = positions(face);
    const saved = await serialize({ ...workspace, model: { name: 'box.stl', bytes: new Uint8Array([1]) } });
    const reopened = restoreWorkspace((await parse(saved)).project, box, options).faces[0];
    expectUnmoved(before, positions(reopened));
    for (const from of [face, reopened]) {
      const group = groupNamed(from, 'Body');
      const reset = effectivePlacement(resetGroupPlacement(from, group), from.shared);
      const now = effectivePlacement(group.placement, from.shared);
      expect(reset.scaleX).toBeCloseTo(now.scaleX);
      expect(reset.scaleY).toBeCloseTo(now.scaleY);
    }
  }
});
