/**
 * Saved drawings an older reading got wrong stay as saved until Correct drawing (spec 0048).
 * The drawing projects were written by the code of v0.2.0 (reading 2), 43bf9c9 (reading 3)
 * and 1bc43b6 (reading 4).
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import { correctedMessage, misreadText } from '../src/app/import-notes';
import { kernelReady } from '../src/core/geometry';
import { createGroup, dominantColor, effectivePlacement, groupsByColor, placeContour } from '../src/core/groups';
import { selectFace } from '../src/core/faces';
import { assignSlots, paintColor, removeSlot, sourcePalette } from '../src/core/filaments';
import { applyColor } from '../src/core/group-colors';
import { signedVolume } from '../src/core/mesh';
import { openProject } from '../src/core/model-file';
import { newFiles } from '../src/core/new-files';
import { misreadDrawings } from '../src/core/old-drawings';
import { ARTWORK_PARSER } from '../src/core/svg-artwork';
import { parse, PROJECT_VERSION, serialize } from '../src/core/project';
import { correctDrawing, replaceArtwork } from '../src/core/replace-artwork';
import {
  addArtwork, addFace, generateBodies, importArtwork, prepareArtworkCopy, regroupObjects, snapshot,
} from '../src/core/workspace';
import type { FaceWork, Workspace } from '../src/core/workspace';
import { svg } from './import-fixtures';

await kernelReady;
const DOMParser = new JSDOM('').window.DOMParser as unknown as typeof globalThis.DOMParser;
const options = { DOMParser };
const RECORDED = ['v0.2.0', '43bf9c9'];
const file = (name: string) => readFileSync(new URL(`./project-${name}-drawing.inlayr`, import.meta.url), 'utf8');
const open = async (text: string) => openProject(await parse(text), { DOMParser, fonts: () => undefined });
const recorded = async (name: string) => (await open(file(name))).workspace;
/** The project opened, changed if asked, and saved again. */
async function save(text: string, change?: (workspace: Workspace) => void): Promise<string> {
  const { project, modelBytes } = await parse(text);
  const { workspace } = await open(text);
  change?.(workspace);
  return serialize({ ...workspace, model: { name: project.model.name, bytes: modelBytes }, fonts: [] });
}

const misread = (workspace: Workspace) => misreadDrawings(workspace.faces, options);
const correct = (workspace: Workspace) => {
  const [drawing] = misread(workspace);
  return correctDrawing(workspace, drawing, options);
};
const contents = (face: FaceWork) => face.groups.map((group) => [group.name, group.objects.map((object) => object.name)]);
const groupNamed = (face: FaceWork, name: string) => face.groups.find((group) => group.name === name)!;
/** Width and height of a shape on the face, along the drawing's own axes, in the file's units. */
function sizeOf(face: FaceWork, name: string): number[] {
  const { min, max } = face.objects.find((object) => object.name === name)!.bounds;
  return [max[0] - min[0], max[1] - min[1]].map((value) => Math.round(value * 1000) / 1000);
}
/** Every point of a shape where it stands on the face. */
const standing = (face: FaceWork, name: string) => face.groups.flatMap((group) => group.objects.filter((object) => object.name === name)
  .flatMap((object) => object.contours.flatMap((ring) => placeContour(ring, effectivePlacement(group.placement, face.shared)))));
function expectSamePlace(now: number[][], was: number[][]): void {
  expect(now).toHaveLength(was.length);
  now.forEach(([x, y], i) => expect(Math.hypot(x - was[i][0], y - was[i][1])).toBeLessThan(1e-6));
}

/** A face of the recorded box with one drawing on the given reading. */
async function drawn(text: string, parser?: number): Promise<{ workspace: Workspace; face: FaceWork }> {
  const { mesh, workspace } = await open(file('43bf9c9'));
  workspace.faces = [];
  const face = addFace(workspace, selectFace(mesh, 2));
  addArtwork(face, svg(text), 'art.svg', 'fill', { ...options, parser });
  return { workspace, face };
}

afterEach(() => { newFiles.svgAsDrawn = true; });

it('gives no notice for fewer points on the curves, which is no mistake in the saved drawing', async () => {
  // 0.2 units wide on a page of 100, so what fewer points cut off is over 1/1000 of its area.
  const speck = '<path d="M10 10.1C10 9.97 10.2 9.97 10.2 10.1C10.2 10.23 10 10.23 10 10.1Z"/>';
  const text = `${speck}<rect width="100" height="100" fill="#eee"/>`;
  const { workspace, face } = await drawn(text, 3);
  const now = await drawn(text);
  expect(now.face.objects[0].contours[0].length).toBeLessThan(face.objects[0].contours[0].length);
  expect(misread(workspace)).toEqual([]);
});

describe.each(RECORDED)('the drawing project from %s', (name) => {
  it('AC13: opens as it was saved and says what is wrong', async () => {
    const { mesh, workspace } = await open(file(name));
    for (const face of workspace.faces) {
      expect(contents(face)).toEqual([['Badge', ['badge']], ['Marks', ['polygon 1', 'dot']]]);
      expect(face.artworks[0].parser).toBe(name === 'v0.2.0' ? 2 : 3);
    }
    // The volumes that build made from it.
    const { bodies } = await generateBodies(mesh, workspace.faces);
    expect(bodies.map((body) => [body.name, signedVolume(body.mesh)])).toEqual([
      ['Top: Badge', expect.closeTo(22.449727, 4)], ['Top: Marks', expect.closeTo(17.622206, 4)],
      ['Left: Badge', expect.closeTo(10.064959, 4)], ['Left: Marks', expect.closeTo(2.439765, 4)],
    ]);
    expect(misread(workspace).map(misreadText)).toEqual([
      'logo.svg on Top and Left is not drawn as in the file: #badge and polygon 1 are wrong. It is kept as you saved it.',
    ]);
  });

  it('AC13: corrects every face that uses it, keeping settings and every right shape in place', async () => {
    const workspace = await recorded(name);
    const before = workspace.faces.map((face) => ({ marks: { ...groupNamed(face, 'Marks') }, right: standing(face, 'polygon 1'), dot: standing(face, 'dot') }));
    const done = correct(workspace);
    expect(workspace.faces).toHaveLength(2);
    workspace.faces.forEach((face, i) => {
      expect(contents(face)).toEqual([['Badge', ['badge']], ['Marks', ['polygon 1', 'polygon 2', 'dot']]]);
      expect(face.artworks).toHaveLength(1);
      expect(face.artworks[0]).toMatchObject({ name: 'logo.svg', parser: ARTWORK_PARSER, objectCount: 4, notes: [] });
      expect(sizeOf(face, 'badge')).toEqual([40, 10]);
      expect(sizeOf(face, 'polygon 1')).toEqual([10, 10]);
      const { id, color, slot, depth } = before[i].marks;
      expect(groupNamed(face, 'Marks')).toMatchObject({ id, color, slot, depth });
      // The triangle that was polygon 1 is polygon 2 now that the one before it is there.
      expectSamePlace(standing(face, 'polygon 2'), before[i].right);
      expectSamePlace(standing(face, 'dot'), before[i].dot);
    });
    expect(groupNamed(workspace.faces[0], 'Marks')).toMatchObject({ color: '#00aa00', depth: -1.2 });
    expect(misread(workspace)).toEqual([]);
    expect(correctedMessage('logo.svg', done)).toBe('logo.svg on Top and Left is now drawn as in the file.');
  });

  it('AC13: Undo brings back the drawing and the notice', async () => {
    const workspace = await recorded(name);
    const before = snapshot(workspace);
    const groups = workspace.faces.map(contents), text = misread(workspace).map(misreadText);
    correct(workspace);
    expect(before.faces.map(contents)).toEqual(groups);
    expect(misread(before).map(misreadText)).toEqual(text);
  });

  it('AC13: one group per shape keeps each shape its own settings and gives the new one defaults', async () => {
    const workspace = await recorded(name);
    const [top] = workspace.faces;
    top.groups = regroupObjects(top, (objects) => objects.map((object) => createGroup(object.name, [object], object.color)));
    groupNamed(top, 'badge').depth = -2;
    groupNamed(top, 'polygon 1').depth = -3;
    groupNamed(top, 'dot').depth = -4;
    correct(workspace);
    expect(top.groups.map((group) => [group.objects.map((object) => object.name), group.depth])).toEqual([
      [['badge'], -2], [['polygon 1'], createGroup('', [], '').depth], [['polygon 2'], -3], [['dot'], -4],
    ]);
  });

  it('AC13: a changed stroke mode and a copy to another face keep the old reading', async () => {
    const workspace = await recorded(name);
    const [top, left] = workspace.faces;
    const { text, parser } = top.artworks[0];
    importArtwork(top, text, 'logo.svg', 'stroke', { ...options, parser });
    expect(top.artworks[0]).toMatchObject({ strokeMode: 'stroke', parser });
    workspace.activeFaceId = top.id;
    const { replacement } = prepareArtworkCopy(workspace, left.id, undefined, options);
    expect(new Set(replacement.artworks.map((artwork) => artwork.parser))).toEqual(new Set([parser]));
    expect(misread({ ...workspace, faces: [top, replacement] })[0].faces).toHaveLength(2);
  });

  it('AC14: saves the old reading, and after correction the new one, each to the same bytes again', async () => {
    const readings = (text: string) => JSON.parse(text).faces.map((face: { artworks: { parser: number }[] }) => face.artworks[0].parser);
    const kept = await save(file(name));
    expect(readings(kept)).toEqual(name === 'v0.2.0' ? [2, 2] : [3, 3]);
    expect(await save(kept)).toBe(kept);
    const corrected = await save(kept, correct);
    expect(readings(corrected)).toEqual([ARTWORK_PARSER, ARTWORK_PARSER]);
    expect(JSON.parse(corrected).version).toBe(JSON.parse(kept).version);
    expect(await save(corrected)).toBe(corrected);
    expect(misread((await open(corrected)).workspace)).toEqual([]);
  });

  it('swapping in a corrected file needs no correction', async () => {
    const workspace = await recorded(name);
    const fixed = workspace.faces[0].artworks[0].text.replace('rx="20"', 'rx="5"').replace('2 ,20 12 ,20 7 ,30', '2,20 12,20 7,30');
    for (const face of workspace.faces) {
      replaceArtwork(face, 0, fixed, 'logo-fixed.svg', { ...options, slots: workspace.slots });
      expect(face.artworks[0]).toMatchObject({ name: 'logo-fixed.svg', parser: ARTWORK_PARSER });
      expect(sizeOf(face, 'badge')).toEqual([40, 10]);
    }
    expect(misread(workspace)).toEqual([]);
  });

  it('AC15: with the switch off shows nothing and exports the same', async () => {
    const volumes = async () => {
      const { mesh, workspace } = await open(file(name));
      return (await generateBodies(mesh, workspace.faces)).bodies.map((body) => signedVolume(body.mesh));
    };
    const on = await volumes();
    newFiles.svgAsDrawn = false;
    expect(await volumes()).toEqual(on);
    expect(misread(await recorded(name))).toEqual([]);
  });
});

describe('the drawing project from 1bc43b6, on reading 4', () => {
  it('AC21: opens with the artwork it was saved with and names what would come in differently', async () => {
    const { mesh, workspace } = await open(file('1bc43b6'));
    const [face] = workspace.faces;
    expect(face.artworks[0].parser).toBe(4);
    expect(['leaf', 'wave', 'tab'].map((name) => sizeOf(face, name))).toEqual([[36.038, 26.441], [40, 30], [35.433, 10]]);
    // The volumes that build made from it.
    const { bodies } = await generateBodies(mesh, workspace.faces);
    expect(bodies.map((body) => [body.name, signedVolume(body.mesh)])).toEqual([
      ['Top: Badge', expect.closeTo(5.587357, 5)], ['Top: Marks', expect.closeTo(31.940284, 5)],
    ]);
    // The rounded bar and the circle were right.
    expect(misread(workspace).map(misreadText)).toEqual([
      'logo.svg on Top is not drawn as in the file: #leaf, #wave and #tab are wrong. It is kept as you saved it.',
    ]);
  });

  it('AC21: Correct drawing leaves the right shapes where they are', async () => {
    const workspace = await recorded('1bc43b6');
    const [face] = workspace.faces;
    const before = { badge: standing(face, 'badge'), dot: standing(face, 'dot') };
    correct(workspace);
    expect(face.artworks[0].parser).toBe(ARTWORK_PARSER);
    expectSamePlace(standing(face, 'badge'), before.badge);
    expectSamePlace(standing(face, 'dot'), before.dot);
    expect(sizeOf(face, 'tab')).toEqual([37.795, 10]);
    expect(sizeOf(face, 'leaf')).not.toEqual([36.038, 26.441]);
    expect(misread(workspace)).toEqual([]);
  });
});

describe('a project saved before the current version', () => {
  /** The project from 43bf9c9 as version 15 wrote it, which was the first to record each reading. */
  function version15(): string {
    const project = JSON.parse(file('43bf9c9'));
    project.version = 15;
    for (const face of project.faces) for (const artwork of face.artworks) artwork.parser = 3;
    return JSON.stringify(project, null, 2);
  }

  it.each([
    [15, version15(), 'logo.svg on Top and Left is not drawn as in the file: #badge and polygon 1 are wrong. It is kept as you saved it.'],
    [16, file('1bc43b6'), 'logo.svg on Top is not drawn as in the file: #leaf, #wave and #tab are wrong. It is kept as you saved it.'],
  ])('AC14, AC21: version %i keeps its drawing and its notice when saved and opened again', async (version, text, notice) => {
    // All the first save may change: the version, and what versions 16 and 17 added, at what it was until then.
    const expected = JSON.parse(text);
    expect(expected.version).toBe(version);
    expected.version = PROJECT_VERSION;
    for (const face of expected.faces) {
      face.picker ??= 1;
      face.wall = { triangle: face.triangle, picker: 1 };
      for (const group of face.groups) group.wrap = false;
    }
    const saved = await save(text);
    expect(JSON.parse(saved)).toEqual(expected);
    expect(await save(saved)).toBe(saved);

    const before = (await open(text)).workspace, after = (await open(saved)).workspace;
    const artwork = ({ faces }: Workspace) => faces.map((face) => face.groups.map((group) => [group.name, group.objects.map(({ name, contours }) => [name, contours])]));
    expect(artwork(after)).toEqual(artwork(before));
    for (const workspace of [before, after]) expect(misread(workspace).map(misreadText)).toEqual([notice]);
  });
});

describe('Correct drawing', () => {
  const STAR = '<polygon id="star" points="50,5 76,86 7,36 93,36 24,86"/>';

  it('fills the middle of a saved star only when asked', async () => {
    const { workspace, face } = await drawn(STAR, 3);
    const rings = face.objects[0].contours;
    expect(misread(workspace)[0].shapes).toEqual(['#star']);
    expect(face.objects[0].contours).toBe(rings);
    correct(workspace);
    expect(face.objects[0].contours).not.toEqual(rings);
    expect(face.objects[0].contours).toHaveLength(1);
    expect(misread(workspace)).toEqual([]);
  });

  it('says nothing for a drawing both readings draw alike', async () => {
    const { workspace } = await drawn('<rect width="10" height="10"/><circle r="4"/>', 3);
    expect(misread(workspace)).toEqual([]);
  });

  it('names three shapes, then counts', async () => {
    const pills = [1, 2, 3, 4, 5].map((i) => `<rect id="p${i}" y="${i * 20}" width="40" height="10" rx="20"/>`).join('');
    const { workspace } = await drawn(pills, 3);
    expect(misread(workspace).map(misreadText)).toEqual(['art.svg on Face 1 is not drawn as in the file: #p1, #p2, #p3 and 2 more are wrong. It is kept as you saved it.']);
  });

  it('corrects a colour nobody chose, and keeps one that was', async () => {
    const body = '<g color="#00aa00"><rect width="10" height="10" fill="currentColor"/></g>';
    const untouched = await drawn(body, 3);
    untouched.face.groups = regroupObjects(untouched.face, groupsByColor);
    assignSlots(untouched.workspace);
    correct(untouched.workspace);
    expect(untouched.face.groups.map((group) => group.color)).toEqual(['#00aa00']);

    const painted = await drawn(body, 3);
    Object.assign(painted.face.groups[0], { color: '#123456', slot: undefined });
    const done = correct(painted.workspace);
    expect(painted.face.groups.map((group) => group.color)).toEqual(['#123456']);
    expect(done).toMatchObject({ took: [], kept: [{ group: { color: '#123456' } }] });
  });

  it('leaves a deleted shape deleted, and other artwork on the face alone', async () => {
    const { workspace, face } = await drawn(`<g id="a">${STAR}</g><g id="b"><rect width="10" height="10"/></g>`, 3);
    addArtwork(face, svg('<rect id="other" x="20" width="10" height="10"/>'), 'other.svg', 'fill', options);
    face.groups = face.groups.filter((group) => group.name !== 'b');
    const other = face.groups.find((group) => group.objects[0].name === 'other')!;
    const was = standing(face, 'other');
    correct(workspace);
    expect(face.groups.map((group) => group.objects.map((object) => object.name))).toEqual([['star'], ['other']]);
    expect(face.groups[1].id).toBe(other.id);
    expectSamePlace(standing(face, 'other'), was);
    expect(face.objects.map((object) => object.name)).toEqual(['star', 'rect 1', 'other']);
  });

  it('with the switch off, reads new files as before and leaves drawings on the new reading there', async () => {
    const { workspace, face } = await drawn(STAR);
    expect(face.artworks[0].parser).toBe(ARTWORK_PARSER);
    newFiles.svgAsDrawn = false;
    addArtwork(face, svg(STAR), 'later.svg', 'fill', options);
    expect(face.artworks.map((artwork) => artwork.parser)).toEqual([ARTWORK_PARSER, 3]);
    expect(face.objects[1].contours).not.toEqual(face.objects[0].contours);
    expect(misread(workspace)).toEqual([]);
  });
});

describe('the filament slots and the message of Correct drawing', () => {
  const IS = 'art.svg on Face 1 is now drawn as in the file.';
  const FULL = 'All 16 print slots are in use, so';
  const ADVICE = 'Choose a colour a slot already has, or free a slot in Settings and choose Use artwork colour.';
  /** A group older readings draw white, from `currentColor`, and one they draw black, from a link. */
  const white = (id: string, color: string, x = 0) => `<g id="${id}" color="${color}"><rect x="${x}" width="9" height="9" fill="currentColor"/></g>`;
  const black = (id: string, color: string, x = 0) => `<g id="${id}"><a fill="${color}"><rect x="${x}" y="20" width="9" height="9"/></a></g>`;

  /** `body` on reading 3, with other artwork on the face that brings the slots in use to `used`. */
  async function beside(body: string, used: number, prepare: (face: FaceWork) => void = () => {}) {
    const { workspace, face } = await drawn(body, 3);
    Object.assign(workspace, sourcePalette());
    prepare(face);
    assignSlots(workspace);
    const others = Array.from({ length: used - workspace.slots.length }, (_, i) =>
      `<g id="other${i}"><rect x="${i * 6}" y="60" width="5" height="5" fill="#${(0x204060 + i * 0x0b0703).toString(16)}"/></g>`);
    addArtwork(face, svg(others.join('')), 'others.svg', 'fill', options);
    assignSlots(workspace);
    expect(workspace.slots).toHaveLength(used);
    const printed = (name: string) => paintColor(workspace.slots, groupNamed(face, name));
    const rest = () => face.groups.filter((group) => group.name.startsWith('other')).map((group) => printed(group.name));
    const was = rest();
    return { workspace, face, printed, expectRestUnchanged: () => expect(rest()).toEqual(was) };
  }
  const message = (workspace: Workspace) => correctedMessage('art.svg', correct(workspace));

  it.each([16, 9])('gives a corrected group its own emptied slot, with %i in use', async (used) => {
    const { workspace, face, printed, expectRestUnchanged } = await beside(white('Leaf', '#00aa00'), used);
    const { slot } = groupNamed(face, 'Leaf');
    expect(printed('Leaf')).toBe('#ffffff');
    expect(message(workspace)).toBe(`${IS} 1 group took the corrected colour: Leaf.`);
    expect(printed('Leaf')).toBe('#00aa00');
    expect(groupNamed(face, 'Leaf')).toMatchObject({ slot, color: '#00aa00' });
    expect(workspace.slots).toHaveLength(used);
    expectRestUnchanged();
  });

  it('removes the emptied slot when another has the corrected colour', async () => {
    const { workspace, printed, expectRestUnchanged } = await beside(white('Leaf', '#204060'), 16);
    correct(workspace);
    expect(printed('Leaf')).toBe('#204060');
    expect(workspace.slots).toHaveLength(15);
    expectRestUnchanged();
  });

  it('corrects groups that share their slots when only together they leave room', async () => {
    const body = black('A', '#ff00aa') + black('B', '#00aa00', 20) + white('C', '#ff00aa') + white('D', '#00aa00', 20);
    const { workspace, printed, expectRestUnchanged } = await beside(body, 16);
    expect(correct(workspace)).toMatchObject({ full: [], kept: [] });
    expect(['A', 'B', 'C', 'D'].map(printed)).toEqual(['#ff00aa', '#00aa00', '#ff00aa', '#00aa00']);
    expect(workspace.slots).toHaveLength(16);
    expectRestUnchanged();
  });

  it('leaves a group as it was and says so when no slot can take its colour, and Use artwork colour works once one can', async () => {
    const { workspace, face, printed, expectRestUnchanged } = await beside(white('Leaf', '#00aa00') + '<g id="Snow"><rect x="40" width="9" height="9" fill="#ffffff"/></g>', 16);
    const before = { ...groupNamed(face, 'Leaf') };
    expect(groupNamed(face, 'Snow').slot).toBe(before.slot);
    const slots = structuredClone(workspace.slots);
    expect(message(workspace)).toBe(`${IS} ${FULL} Leaf still has the wrong colour. ${ADVICE}`);
    expect(groupNamed(face, 'Leaf')).toMatchObject({ slot: before.slot, color: '#ffffff' });
    expect(workspace.slots).toEqual(slots);
    expectRestUnchanged();

    removeSlot(workspace, 16);
    applyColor(workspace, [groupNamed(face, 'Leaf')], 'fill', dominantColor(groupNamed(face, 'Leaf').objects), () => {});
    expect([printed('Leaf'), printed('Snow')]).toEqual(['#00aa00', '#ffffff']);
  });

  it('corrects what fits when not everything does', async () => {
    // Leaf and Rose share one slot; Night's is its own.
    const { workspace, printed, expectRestUnchanged } = await beside(white('Leaf', '#00aa00') + white('Rose', '#ff00aa', 20) + black('Night', '#0066ff'), 16);
    expect(message(workspace)).toBe(`${IS} 1 group took the corrected colour: Night. ${FULL} Leaf and Rose still have the wrong colour. ${ADVICE}`);
    expect(['Leaf', 'Rose', 'Night'].map(printed)).toEqual(['#ffffff', '#ffffff', '#0066ff']);
    expectRestUnchanged();
  });

  it('does not recolour a slot the maker named', async () => {
    const { workspace, face, printed } = await beside(white('Leaf', '#00aa00'), 16);
    const slot = workspace.slots[groupNamed(face, 'Leaf').slot! - 1];
    slot.name = 'PLA White';
    expect(correct(workspace).full.map(({ group }) => group.name)).toEqual(['Leaf']);
    expect(slot).toMatchObject({ name: 'PLA White', color: '#ffffff' });
    expect(printed('Leaf')).toBe('#ffffff');
  });

  // Readings 1 to 3 drop a polygon written this way.
  const MISSED = '<g id="Kite"><polygon points="2 ,40 12 ,40 7 ,50" fill="#aa5500"/></g><g id="Far"><rect x="40" y="60" width="9" height="9" fill="#123456"/></g>';

  it('gives a new group the slot a corrected one left', async () => {
    const { workspace, printed, expectRestUnchanged } = await beside(white('Leaf', '#204060') + MISSED, 16);
    expect(message(workspace)).toBe(`${IS} New groups: Kite. 1 group took the corrected colour: Leaf.`);
    expect([printed('Leaf'), printed('Kite')]).toEqual(['#204060', '#aa5500']);
    expectRestUnchanged();
  });

  it('says when a new group prints in the closest slot colour', async () => {
    const { workspace, printed } = await beside(white('Leaf', '#00aa00') + MISSED, 16);
    expect(message(workspace)).toBe(`${IS} New groups: Kite. 1 group took the corrected colour: Leaf. ${FULL} Kite will print in the closest slot colour. ${ADVICE}`);
    expect(printed('Leaf')).toBe('#00aa00');
    expect(printed('Kite')).not.toBe('#aa5500');
  });

  it('says a mixed group nobody coloured took the corrected colour', async () => {
    const link = (color: string, x: number) => `<a fill="${color}"><rect x="${x}" y="35" width="15" height="15"/></a>`;
    const { workspace, printed } = await beside(`<g id="Mixed">${link('#0066ff', 4)}${link('#0066ff', 24)}${link('#ff00aa', 44)}</g>`, 9);
    expect(printed('Mixed')).toBe('#000000');
    expect(message(workspace)).toBe(`${IS} 1 group took the corrected colour: Mixed.`);
    expect(printed('Mixed')).toBe('#0066ff');
  });

  it('counts the groups that took the corrected colour and those that kept theirs, on each face', async () => {
    const body = white('Leaf', '#00aa00') + white('Rose', '#ff00aa', 20) + '<g id="Plain"><rect x="40" width="9" height="9" fill="#123456"/></g>';
    const choose = (face: FaceWork) => { groupNamed(face, 'Rose').color = '#ff8800'; groupNamed(face, 'Plain').color = '#ffcc00'; };
    const { workspace, printed } = await beside(body, 9, choose);
    expect(message(workspace)).toBe(`${IS} 1 group took the corrected colour: Leaf. 1 group keeps the colour it had, not the corrected one: Rose.`);
    expect(['Leaf', 'Rose', 'Plain'].map(printed)).toEqual(['#00aa00', '#ff8800', '#ffcc00']);

    const two = await beside(body, 9, choose);
    const { mesh } = await open(file('43bf9c9'));
    const side = addFace(two.workspace, selectFace(mesh, 10));
    addArtwork(side, svg(body), 'art.svg', 'fill', { ...options, parser: 3 });
    groupNamed(side, 'Rose').color = '#ff8800';
    assignSlots(two.workspace);
    expect(message(two.workspace)).toBe('art.svg on Face 1 and Face 2 is now drawn as in the file. '
      + '2 groups took the corrected colour: Leaf on Face 1 and Leaf on Face 2. '
      + '2 groups keep the colours they had, not the corrected ones: Rose on Face 1 and Rose on Face 2.');
    expect(paintColor(two.workspace.slots, groupNamed(side, 'Leaf'))).toBe('#00aa00');
    expect(groupNamed(side, 'Leaf').slot).toBe(groupNamed(two.face, 'Leaf').slot);
  });
});
