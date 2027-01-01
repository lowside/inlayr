/**
 * Saved drawings an older reading got wrong stay as saved until Correct drawing (spec 0048).
 * The drawing projects were written by the code of v0.2.0 (reading 2) and 43bf9c9 (reading 3).
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import { correctedMessage, misreadText } from '../src/app/import-notes';
import { kernelReady } from '../src/core/geometry';
import { createGroup, effectivePlacement, groupsByColor, placeContour } from '../src/core/groups';
import { selectFace } from '../src/core/faces';
import { assignSlots } from '../src/core/filaments';
import { signedVolume } from '../src/core/mesh';
import { openProject } from '../src/core/model-file';
import { newFiles } from '../src/core/new-files';
import { misreadDrawings } from '../src/core/old-drawings';
import { parse, serialize } from '../src/core/project';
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

const misread = (workspace: Workspace) => misreadDrawings(workspace.faces, options);
const correct = (workspace: Workspace) => {
  const [drawing] = misread(workspace);
  return correctDrawing(workspace.faces, drawing, { ...options, slots: workspace.slots });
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
      expect(face.artworks[0]).toMatchObject({ name: 'logo.svg', parser: 4, objectCount: 4, notes: [] });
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

  it('AC14: saves the old reading, and after correction reading 4, each to the same bytes again', async () => {
    const save = async (text: string, change?: (workspace: Workspace) => void) => {
      const { project, modelBytes } = await parse(text);
      const { workspace } = await open(text);
      change?.(workspace);
      return serialize({ ...workspace, model: { name: project.model.name, bytes: modelBytes }, fonts: [] });
    };
    const readings = (text: string) => JSON.parse(text).faces.map((face: { artworks: { parser: number }[] }) => face.artworks[0].parser);
    const kept = await save(file(name));
    expect(readings(kept)).toEqual(name === 'v0.2.0' ? [2, 2] : [3, 3]);
    expect(await save(kept)).toBe(kept);
    const corrected = await save(kept, correct);
    expect(readings(corrected)).toEqual([4, 4]);
    expect(JSON.parse(corrected).version).toBe(JSON.parse(kept).version);
    expect(await save(corrected)).toBe(corrected);
    expect(misread((await open(corrected)).workspace)).toEqual([]);
  });

  it('swapping in a corrected file needs no correction', async () => {
    const workspace = await recorded(name);
    const fixed = workspace.faces[0].artworks[0].text.replace('rx="20"', 'rx="5"').replace('2 ,20 12 ,20 7 ,30', '2,20 12,20 7,30');
    for (const face of workspace.faces) {
      replaceArtwork(face, 0, fixed, 'logo-fixed.svg', { ...options, slots: workspace.slots });
      expect(face.artworks[0]).toMatchObject({ name: 'logo-fixed.svg', parser: 4 });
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
    const [{ report }] = correct(painted.workspace);
    expect(painted.face.groups.map((group) => group.color)).toEqual(['#123456']);
    expect(report.recoloured).toBe(true);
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

  it('with the switch off, reads new files as before and leaves drawings on reading 4 there', async () => {
    const { workspace, face } = await drawn(STAR);
    expect(face.artworks[0].parser).toBe(4);
    newFiles.svgAsDrawn = false;
    addArtwork(face, svg(STAR), 'later.svg', 'fill', options);
    expect(face.artworks.map((artwork) => artwork.parser)).toEqual([4, 3]);
    expect(face.objects[1].contours).not.toEqual(face.objects[0].contours);
    expect(misread(workspace)).toEqual([]);
  });
});
