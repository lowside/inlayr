import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import createManifold from 'manifold-3d';
import { JSDOM } from 'jsdom';
import { Font, Glyph, Path } from 'opentype.js/dist/opentype.mjs';
import { selectFace } from '../src/core/faces';
import { createGroup, effectivePlacement, flattenGroups } from '../src/core/groups';
import { signedVolume } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';
import { parse, serialize } from '../src/core/project';
import { BUNDLED_FONT_ID, fontIdOf, loadFont, renderText, signedArea } from '../src/core/text';
import type { TextFont, TextParams } from '../src/core/text';
import { addArtwork, addFace, addText, generateBodies, importArtwork, prepareArtworkCopy, regroupObjects, removeArtwork, resetAllPlacement, resetGroupPlacement, restoreWorkspace, snapshot } from '../src/core/workspace';
import { sourcePalette } from '../src/core/filaments';
import type { FaceWork, Workspace } from '../src/core/workspace';
import type { Vec2 } from 'manifold-3d';

const wasm = await createManifold();
wasm.setup();
// 40 x 40 x 10 box, top face at z = 0: room for a line of 8 mm text.
const raw = wasm.Manifold.cube([40, 40, 10], true).translate([0, 0, -5]).getMesh();
const box: MeshData = { vertProperties: new Float32Array(raw.vertProperties), triVerts: new Uint32Array(raw.triVerts) };
const options = { DOMParser: new JSDOM('').window.DOMParser as unknown as typeof globalThis.DOMParser };

/** First triangle of the box whose normal points up. */
const topTriangle = (() => {
  const p = box.vertProperties, t = box.triVerts;
  for (let i = 0; i < t.length / 3; i++) {
    const [a, b, c] = [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]].map((v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) return i;
  }
  throw new Error('box has no top face');
})();

const bundled = loadFont(new Uint8Array(readFileSync('src/assets/fonts/AtkinsonHyperlegible-Bold.ttf')), BUNDLED_FONT_ID, false);

const params = (text: string, over: Partial<TextParams> = {}): TextParams => ({
  text, fontId: BUNDLED_FONT_ID, size: 8, spacing: 0, align: 'center', ...over,
});

it('Reset placement returns moved text to the centre at the size it has', () => {
  const face = addFace({ faces: [], activeFaceId: null, ...sourcePalette() }, selectFace(box, topTriangle));
  importArtwork(face, '<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="6"/></svg>', 'shape.svg', 'fill', options);
  const { group } = addText(face, bundled, params('A'));
  Object.assign(group.placement, { x: 3, rotation: 20 });
  const reset = effectivePlacement(resetGroupPlacement(face, group), face.shared);
  expect(reset).toEqual({ x: 0, y: 0, rotation: 0, scaleX: expect.closeTo(1), scaleY: expect.closeTo(1) });
});

it('All groups Reset returns typed text and artwork to the outlines first loaded (#113)', () => {
  const face = addFace({ faces: [], activeFaceId: null, ...sourcePalette() }, selectFace(box, topTriangle));
  importArtwork(face, '<svg xmlns="http://www.w3.org/2000/svg"><rect width="500" height="600"/></svg>', 'shape.svg', 'fill', options);
  const { group } = addText(face, bundled, params('A'));
  const outlines = () => flattenGroups(face.groups, face.shared).map(({ contours }) => contours.flat(2));
  const loaded = outlines().map((points) => points.map((value) => expect.closeTo(value, 9)));
  Object.assign(face.shared, { x: 2, rotation: 40, scaleX: face.shared.scaleX * 3, scaleY: face.shared.scaleY * 3 });
  Object.assign(group.placement, { x: 30, rotation: 20, scaleX: -group.placement.scaleX });
  resetAllPlacement(face);
  expect(outlines()).toEqual(loaded);
});

it('brings a deleted text back at its own size on regroup and Reset, also after a reopen', async () => {
  const workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
  const face = addFace(workspace, selectFace(box, topTriangle));
  importArtwork(face, '<svg xmlns="http://www.w3.org/2000/svg"><rect width="500" height="600"/></svg>', 'shape.svg', 'fill', options);
  const { group } = addText(face, bundled, params('A'));
  Object.assign(group.placement, { scaleX: group.placement.scaleX * 3, scaleY: group.placement.scaleY * 3 });
  expect(effectivePlacement(resetGroupPlacement(face, group), face.shared).scaleX).toBeCloseTo(1);

  face.groups = [face.groups[0]];
  const saved = await serialize({ model: { name: 'box.stl', bytes: new Uint8Array([1]) }, ...workspace });
  const reopened = restoreWorkspace((await parse(saved)).project, box, { ...options, fonts: () => bundled }).faces[0];
  // Replacing the first SVG changes the units of the shared scale, not the text.
  importArtwork(face, '<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="6"/></svg>', 'other.svg', 'fill', options);
  for (const from of [face, reopened]) {
    const [glyph] = from.texts[0].objects;
    const back = regroupObjects(from, (objects) => [createGroup('All', objects, '#000000')]).find(({ objects }) => objects.includes(glyph))!;
    expect(effectivePlacement(back.placement, from.shared).scaleX).toBeCloseTo(1, 5);
  }
});

it('applies only source SVG members and keeps target text in place, even inside mixed groups', () => {
  const workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
  const target = addFace(workspace, selectFace(box, topTriangle));
  const source = addFace(workspace, selectFace(box, topTriangle));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="6"/></svg>';
  for (const face of [target, source]) {
    importArtwork(face, svg, 'shape.svg', 'fill', options);
    const { group } = addText(face, bundled, params(face === source ? 'A' : 'B'));
    group.objects = [...group.objects, ...face.groups[0].objects];
    face.groups = [group];
  }
  Object.assign(source.shared, { scaleX: 2, scaleY: 2, x: 3 });
  target.groups[0].placement.x = 1;
  const before = effectivePlacement(target.groups[0].placement, target.shared);
  const { replacement, count } = prepareArtworkCopy(workspace, target.id, 'x', options);
  expect(count).toBe(1);
  expect(replacement.texts.map((text) => text.params.text)).toEqual(['B']);
  expect(replacement.groups[0].objects).toEqual([replacement.objects[0]]);
  expect(replacement.groups[1].objects).toEqual(target.texts[0].objects);
  const after = effectivePlacement(replacement.groups[1].placement, replacement.shared);
  expect(after.x).toBeCloseTo(before.x);
  expect(after.y).toBeCloseTo(before.y);
  expect(after.scaleX).toBeCloseTo(before.scaleX);
});

it('preserves mixed SVG/text membership through a stroke change, removal and reopen', async () => {
  const workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
  const face = addFace(workspace, selectFace(box, topTriangle));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="none" stroke="red" d="M0 0H6V6H0Z"/></svg>';
  addArtwork(face, svg, 'first.svg', 'fill', options);
  const { group } = addText(face, bundled, params('A'));
  addArtwork(face, svg, 'second.svg', 'fill', options);
  face.groups = [{ ...group, objects: [...face.objects] }];
  const before = snapshot(workspace);
  importArtwork(face, svg, 'second.svg', 'stroke', options, 1);
  expect(face.groups[0].objects).toEqual(face.objects);
  expect(face.objects[1].strokeWidth).toBe(1);
  removeArtwork(face, 0);
  expect(before.faces[0].artworks.map((a) => a.strokeMode)).toEqual(['fill', 'fill']);
  const model = { name: 'model.stl', bytes: new Uint8Array([1]) };
  const saved = await serialize({ model, ...workspace });
  const { project } = await parse(saved);
  expect(project.faces[0].groups[0].objectIndexes).toEqual([0, 1]);
  const restored = restoreWorkspace(project, box, { ...options, fonts: () => bundled });
  expect(restored.faces[0].groups[0].objects[1]).toBe(restored.faces[0].texts[0].objects[0]);
  expect(await serialize({ model, ...restored })).toBe(saved);
});

/** A square contour in font units, counter-clockwise in font space. */
function square(path: Path, x0: number, y0: number, x1: number, y1: number): void {
  path.moveTo(x0, y0); path.lineTo(x1, y0); path.lineTo(x1, y1); path.lineTo(x0, y1); path.close();
}

/** A circle as four cubic arcs, so the font exercises PostScript (CFF) curves. */
function circle(path: Path, cx: number, cy: number, r: number, clockwise: boolean): void {
  const k = 0.5522847498 * r;
  const s = clockwise ? -1 : 1;
  path.moveTo(cx + r, cy);
  path.bezierCurveTo(cx + r, cy + s * k, cx + k, cy + s * r, cx, cy + s * r);
  path.bezierCurveTo(cx - k, cy + s * r, cx - r, cy + s * k, cx - r, cy);
  path.bezierCurveTo(cx - r, cy - s * k, cx - k, cy - s * r, cx, cy - s * r);
  path.bezierCurveTo(cx + k, cy - s * r, cx + r, cy - s * k, cx + r, cy);
  path.close();
}

/**
 * A tiny test font, written out and parsed back so it goes through the real font
 * reader (opentype.js writes CFF outlines). Units per em 1000, cap height 700.
 *   A  a 600 x 700 square on a 500 advance, so neighbours overlap by 100 units
 *   O  a ring: circle of radius 350 with a radius-200 counter, cubic curves
 *   x  a contour with no area (a there-and-back line)
 *   y  a square plus a contour with no area
 */
async function testFont(): Promise<TextFont> {
  const glyph = (name: string, unicode: number | undefined, advanceWidth: number, draw: (path: Path) => void) => {
    const path = new Path();
    draw(path);
    return new Glyph({ name, unicode, advanceWidth, path });
  };
  const font = new Font({
    familyName: 'Inlayr Test', styleName: 'Regular', unitsPerEm: 1000, ascender: 800, descender: -200,
    glyphs: [
      glyph('.notdef', undefined, 500, () => {}),
      glyph('space', 32, 300, () => {}),
      glyph('H', 72, 600, (path) => square(path, 0, 0, 600, 700)),
      glyph('A', 65, 500, (path) => square(path, 0, 0, 600, 700)),
      glyph('O', 79, 800, (path) => { circle(path, 400, 350, 350, false); circle(path, 400, 350, 200, true); }),
      glyph('x', 120, 500, (path) => { path.moveTo(0, 0); path.lineTo(400, 400); path.lineTo(0, 0); path.close(); }),
      glyph('y', 121, 500, (path) => {
        square(path, 0, 0, 400, 400);
        path.moveTo(0, 500); path.lineTo(400, 500); path.lineTo(0, 500); path.close();
      }),
    ],
  });
  const bytes = new Uint8Array(font.toArrayBuffer());
  return loadFont(bytes, await fontIdOf(bytes), true);
}

const custom = await testFont();

const area = (contours: Vec2[][]) => contours.reduce((sum, ring) => sum + signedArea(ring), 0);

function topFace(): { workspace: Workspace; face: FaceWork } {
  const workspace: Workspace = { faces: [], activeFaceId: null, slots: [], sourceSlot: 1 };
  const face = addFace(workspace, selectFace(box, topTriangle));
  return { workspace, face };
}

async function bodyVolume(face: FaceWork): Promise<number> {
  const result = await generateBodies(box, [face]);
  expect(result.missing).toEqual([]);
  expect(result.bodies).toHaveLength(1);
  return Math.abs(signedVolume(result.bodies[0].mesh));
}

describe('glyph outlines become contours with holes', () => {
  it('keeps the counters of o, a and B as opposite-wound holes', () => {
    const { objects } = renderText(bundled, params('oaB'));
    expect(objects.map((object) => [object.name, object.contours.length])).toEqual([['o', 2], ['a', 2], ['B', 3]]);
    for (const object of objects) {
      const [outer, ...holes] = [...object.contours].sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
      for (const hole of holes) expect(Math.sign(signedArea(hole))).toBe(-Math.sign(signedArea(outer)));
      // One region per glyph, so glyphs union rather than cancel each other.
      expect(object.regions).toEqual([object.contours]);
    }
  });

  it('extrudes counters as holes: body volume is the net glyph area times depth', async () => {
    const { face } = topFace();
    const { group } = addText(face, bundled, params('oB'));
    group.depth = 2;
    const net = Math.abs(area(group.objects.flatMap((object) => object.contours)));
    const filled = group.objects.reduce((sum, object) => sum + Math.max(...object.contours.map((ring) => Math.abs(signedArea(ring)))), 0);
    expect(filled - net).toBeGreaterThan(10); // the counters are real area, not noise
    const volume = await bodyVolume(face);
    expect(volume / 2).toBeCloseTo(net, 0);
    // The same text regrouped under even-odd fills identically: no overlapping contours.
    group.fillRule = 'evenodd';
    expect((await bodyVolume(face)) / 2).toBeCloseTo(net, 0);
  });

  it('flattens cubic (CFF) outlines and keeps their counter', () => {
    const { objects } = renderText(custom, params('O', { fontId: custom.id, size: 7 }));
    // 7 mm cap height on a 700-unit cap: 1 mm per 100 units.
    const [ring] = objects;
    expect(ring.contours).toHaveLength(2);
    // Chords sit inside the curve by at most the 0.01 mm tolerance: well under 0.5% of the area.
    const exact = Math.PI * (3.5 ** 2 - 2 ** 2);
    expect(Math.abs(Math.abs(area(ring.contours)) - exact) / exact).toBeLessThan(0.005);
  });

  it('unions overlapping glyphs instead of cancelling them', async () => {
    const { face } = topFace();
    // Two 6 x 7 mm squares on a 5 mm advance overlap by 1 mm.
    const { group } = addText(face, custom, params('AA', { fontId: custom.id, size: 7 }));
    group.fillRule = 'evenodd';
    // A new group defaults to a negative (inward) depth; the body is the same
    // volume either way, so measure the area and multiply by the distance.
    group.depth = Math.abs(group.depth);
    expect(await bodyVolume(face)).toBeCloseTo(11 * 7 * Math.abs(group.depth), 1);
  });
});

describe('size and spacing', () => {
  const width = (text: string, spacing: number) => {
    const { objects } = renderText(bundled, params(text, { spacing }));
    return Math.max(...objects.map((o) => o.bounds.max[0])) - Math.min(...objects.map((o) => o.bounds.min[0]));
  };

  it('makes size the cap height in millimetres', () => {
    const [h] = renderText(bundled, params('H', { size: 12 })).objects;
    expect(h.bounds.max[1] - h.bounds.min[1]).toBeCloseTo(12, 1);
  });

  it('adds letter spacing between glyphs only, positive or negative', () => {
    const base = width('HHH', 0);
    expect(width('HHH', 1.5) - base).toBeCloseTo(3, 6);
    expect(width('HHH', -0.5) - base).toBeCloseTo(-1, 6);
  });

  it('centres the text and aligns lines', () => {
    const [h] = renderText(custom, params('H', { fontId: custom.id, size: 7 })).objects;
    expect(h.bounds.min[0]).toBeCloseTo(-h.bounds.max[0], 6);
    const lines = (align: TextParams['align']) => renderText(custom, params('HH\nH', { fontId: custom.id, size: 7, align })).objects;
    // Line 1 is 6 + 6 mm; line 2 is one 6 mm square: x of the single H per alignment.
    const single = (align: TextParams['align']) => lines(align)[2].bounds.min[0] - lines(align)[0].bounds.min[0];
    expect(single('left')).toBeCloseTo(0, 6);
    expect(single('center')).toBeCloseTo(3, 6);
    expect(single('right')).toBeCloseTo(6, 6);
  });

  it('rejects unusable parameters', () => {
    expect(() => renderText(bundled, params('  \n '))).toThrow('Type some text');
    expect(() => renderText(bundled, params('A', { size: 0 }))).toThrow('positive');
    expect(() => renderText(bundled, params('A', { spacing: Number.NaN }))).toThrow('spacing');
    expect(() => renderText(bundled, params('A', { fontId: custom.id }))).toThrow('cannot render');
  });
});

describe('degenerate glyphs', () => {
  it('drops a collapsed glyph or contour with a report, and still exports', async () => {
    const { face } = topFace();
    const { group, dropped } = addText(face, custom, params('AxyqA', { fontId: custom.id, size: 7 }));
    expect(group.objects.map((object) => object.name)).toEqual(['A', 'y', 'A 2']);
    expect(group.objects[1].contours).toHaveLength(1);
    expect(dropped).toEqual([
      '"q": not in Inlayr Test Regular',
      '"x": outline collapses to nothing',
      '"y": 1 degenerate contour left out',
    ]);
    const result = await generateBodies(box, [face]);
    expect(result.missing).toEqual([]);
    expect(result.bodies).toHaveLength(1);
  });

  it('refuses a text with nothing left to draw, leaving the face untouched', () => {
    const { face } = topFace();
    expect(() => addText(face, custom, params('x q', { fontId: custom.id }))).toThrow('Nothing to add');
    expect(face.objects).toEqual([]);
    expect(face.groups).toEqual([]);
    expect(face.texts).toEqual([]);
  });
});

describe('text on a face', () => {
  const blocks = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
    <g id="red"><rect x="-8" y="-8" width="6" height="6" fill="#ff0000"/></g>
  </svg>`;

  it('adds one group named after the text at true size beside existing artwork', () => {
    const { face } = topFace();
    importArtwork(face, blocks, 'blocks.svg', 'fill', options);
    const { group } = addText(face, bundled, params('Ruby\n42'));
    expect(face.groups.map((entry) => entry.name)).toEqual(['red', 'Ruby 42']);
    expect(face.selectedGroupIds).toEqual([group.id]);
    expect(group).toMatchObject({ depth: -0.5, direction: 'inward', fillRule: 'nonzero', color: '#000000' });
    // The face is fitted to the SVG, but the text renders in millimetres.
    expect(effectivePlacement(group.placement, face.shared).scaleX).toBeCloseTo(1, 9);
    expect(effectivePlacement(group.placement, face.shared).scaleY).toBeCloseTo(1, 9);
    expect(face.objects.slice(-group.objects.length)).toEqual(group.objects);
  });

  it('keeps a text group in place when the SVG is replaced', () => {
    const { face } = topFace();
    const { group } = addText(face, bundled, params('Ruby'));
    group.placement = { x: 3, y: -2, rotation: 15, scaleX: 1.5, scaleY: 1.5 };
    group.depth = 0.6;
    const before = effectivePlacement(group.placement, face.shared);
    importArtwork(face, blocks, 'blocks.svg', 'fill', options);
    const kept = face.groups.find((entry) => entry.name === 'Ruby')!;
    expect(kept.depth).toBe(0.6);
    const after = effectivePlacement(kept.placement, face.shared);
    for (const key of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) expect(after[key]).toBeCloseTo(before[key], 9);
    expect(face.texts).toHaveLength(1);
    expect(face.objects.slice(-kept.objects.length)).toEqual(kept.objects);
  });

  it('undoes an added text through a snapshot', () => {
    const { workspace, face } = topFace();
    const before = snapshot(workspace);
    addText(face, bundled, params('Ruby'));
    expect(before.faces[0].texts).toEqual([]);
    expect(before.faces[0].objects).toEqual([]);
    expect(before.faces[0].groups).toEqual([]);
  });
});

describe('project round-trip', () => {
  const model = { name: 'box.stl', bytes: new Uint8Array([7, 7, 7]) };
  const fonts = (id: string) => (id === bundled.id ? bundled : undefined);

  it('stores text parameters and the loaded font, then re-renders the same artwork', async () => {
    const { workspace, face } = topFace();
    importArtwork(face, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g id="dot"><circle cx="5" cy="5" r="4" fill="#808080"/></g></svg>`, 'dot.svg', 'fill', options);
    const name = addText(face, bundled, params('Ruby', { size: 6.5, spacing: 0.4, align: 'left' })).group;
    const mark = addText(face, custom, params('AO', { fontId: custom.id, size: 7 })).group;
    name.depth = -0.8; name.direction = 'inward'; name.color = '#ffd700';
    name.placement = { ...name.placement, x: 4, rotation: 90 };

    const text = await serialize({
      model, faces: workspace.faces, activeFaceId: workspace.activeFaceId,
      fonts: [{ id: custom.id, name: custom.name, bytes: custom.bytes! }, { id: 'sha256-unused', name: 'Unused', bytes: new Uint8Array([1]) }],
    });
    const saved = JSON.parse(text);
    expect(saved.faces[0].texts).toEqual([
      { text: 'Ruby', fontId: BUNDLED_FONT_ID, size: 6.5, spacing: 0.4, align: 'left' },
      { text: 'AO', fontId: custom.id, size: 7, spacing: 0, align: 'center' },
    ]);
    // The used loaded font is embedded; the bundled one and unused ones are not.
    expect(saved.fonts.map((font: { id: string }) => font.id)).toEqual([custom.id]);

    const parsed = await parse(text);
    const embedded = new Map(parsed.fonts.map((entry) => [entry.id, loadFont(entry.bytes, entry.id, true)]));
    const restored = restoreWorkspace(parsed.project, box, { ...options, fonts: (id) => fonts(id) ?? embedded.get(id) });
    const [again] = restored.faces;
    expect(again.groups.map((group) => group.name)).toEqual(['dot', 'Ruby', 'AO']);
    const ruby = again.groups[1];
    expect(ruby).toMatchObject({ depth: -0.8, direction: 'inward', color: '#ffd700', fillRule: 'nonzero' });
    for (const key of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) expect(ruby.placement[key]).toBeCloseTo(name.placement[key], 6);
    expect(ruby.objects.map((object) => object.contours)).toEqual(name.objects.map((object) => object.contours));
    expect(again.groups[2].objects.map((object) => object.contours)).toEqual(mark.objects.map((object) => object.contours));
    expect(again.texts.map((entry) => entry.params)).toEqual(face.texts.map((entry) => entry.params));
  });

  it('refuses a project whose text font is unavailable', async () => {
    const { workspace, face } = topFace();
    addText(face, custom, params('A', { fontId: custom.id }));
    const parsed = await parse(await serialize({ model, faces: workspace.faces, activeFaceId: null }));
    expect(() => restoreWorkspace(parsed.project, box, { ...options, fonts })).toThrow(
      'the font needed for text "A" is unavailable. Load the font and reopen the project.',
    );
  });

  it('opens a version 2 project, which has no texts', async () => {
    const { workspace } = topFace();
    const current = JSON.parse(await serialize({ model, faces: workspace.faces, activeFaceId: null }));
    delete current.fonts;
    delete current.faces[0].texts;
    const { project, fonts: embedded } = await parse(JSON.stringify({ ...current, version: 2 }));
    expect(project.faces[0].texts).toEqual([]);
    expect(embedded).toEqual([]);
    expect(restoreWorkspace(project, box, options).faces[0].texts).toEqual([]);
  });
});
