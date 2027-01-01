/**
 * Spec 0009 AC5: where bodies overlap, a slicer prints the one later in the file, so the
 * exported file must list them in drawing order.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { output, overlapWarning } from '../src/app/export';
import { assignSlots, mergeSlot, sourcePalette } from '../src/core/filaments';
import { splitCovered } from '../src/core/fill-groups';
import { kernelReady, manifoldKernel } from '../src/core/geometry';
import {
  createGroup, effectivePlacement, groupsByColor, inDrawingOrder, mergeGroups, moveObjects, relativePlacement, type Group,
} from '../src/core/groups';
import { History } from '../src/core/history';
import type { MeshData } from '../src/core/mesh';
import { parse, serialize } from '../src/core/project';
import { parseStl } from '../src/core/stl';
import type { Artwork } from '../src/core/svg-artwork';
import { parse3mf, writeFilament3mf } from '../src/core/threemf';
import {
  addArtwork, createFace, generateBodies, importArtwork, prepareArtworkCopy, regroupObjects, removeArtwork,
  restoreWorkspace, snapshot, type FaceWork, type Workspace,
} from '../src/core/workspace';
import { boxSolid, FACE, FRAME, toMesh } from './fixtures';

await kernelReady;
const solid = boxSolid(manifoldKernel());
const box = toMesh(solid);
solid.delete();
const options = { DOMParser: new JSDOM().window.DOMParser as unknown as typeof globalThis.DOMParser };
const model = { name: 'box.stl', bytes: new Uint8Array([1]) };

const svg = (shapes: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${shapes}</svg>`;
const STAR = 'M50 15 L58 39 L84 39 L63 54 L71 78 L50 63 L29 78 L37 54 L16 39 L42 39 Z';
/** White shows more area than the dark rim, so it takes the first free slot on import. */
const flat = svg(`<circle cx="50" cy="50" r="50" fill="#111111"/><path d="${STAR}" fill="#ffffff"/>
  <circle cx="50" cy="50" r="42" fill="#ffffff"/>`);
/** The plate and the star share white's slot; the disc between them has the next one. */
const layered = svg(`<g id="plate"><rect width="100" height="100" fill="#ffffff"/></g>
  <g id="disc"><circle cx="50" cy="50" r="45" fill="#111111"/></g>
  <g id="star"><path d="${STAR}" fill="#ffffff"/></g>`);
/** One overlapping square per fill, each in the named group, in drawing order. */
const squares = (...shapes: [string, string?][]) => svg(shapes.map(([id, fill = '#ff0000'], i) =>
  `<g id="${id}"><rect x="${i * 5}" width="50" height="50" fill="${fill}"/></g>`).join(''));

function job(...faces: [label: string, text: string][]): Workspace {
  const workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
  for (const [label, text] of faces) {
    const face = createFace({ frame: FRAME, contours: FACE, triangles: [workspace.faces.length], picker: 2, balance: [0, 0] }, label);
    importArtwork(face, text, `${label}.svg`, 'fill', options);
    workspace.faces.push(face);
  }
  assignSlots(workspace);
  return workspace;
}

/** Body names as the slicer reads them, without the model. */
async function exported(workspace: Workspace, source: MeshData = box) {
  assignSlots(workspace);
  const { slots, sourceSlot } = workspace;
  const result = await generateBodies(source, workspace.faces, slots);
  const { bodies } = await output({ source, result, generated: true, mode: 'pocketed', stem: 'job', slots, sourceSlot });
  const [first, ...inserts] = parse3mf(writeFilament3mf(bodies, slots).bytes.buffer as ArrayBuffer);
  expect(first.name).toBe('Model');
  return inserts.map((body) => body.name);
}

/** By fill colour in the app, without its UI. */
const byColour = (face: FaceWork) => splitCovered(regroupObjects(face, groupsByColor), face.objects) as Group[];
const names = (groups: Group[]) => groups.map((group) => group.name);
const find = (face: FaceWork, name: string) => face.groups.find((group) => group.name === name)!;
/** The merge and move handlers in the app, without their UI. */
const merge = (face: FaceWork, ...chosen: string[]) =>
  inDrawingOrder(mergeGroups(face.groups, chosen.map((name) => find(face, name).id), 'Merged'), face.objects);
const move = (face: FaceWork, from: string, to: Group) => inDrawingOrder(
  moveObjects(face.groups.includes(to) ? face.groups : [...face.groups, to], to, find(face, from).objects), face.objects);

describe('body order in the exported file', () => {
  it('prints a flat badge split by fill colour with its white star after the dark disc', async () => {
    const workspace = job(['Top', flat]);
    const [face] = workspace.faces;
    face.groups = byColour(face);
    expect(await exported(workspace)).toEqual(['Top: Color #111111', 'Top: White']);
    expect(face.groups.map((group) => group.slot)).toEqual([3, 2]);
  });

  it('prints a layered badge plate, disc, star, though plate and star share a filament', async () => {
    const workspace = job(['Top', layered]);
    expect(await exported(workspace)).toEqual(['Top: plate', 'Top: disc', 'Top: star']);
    const [face] = workspace.faces;
    expect(face.groups.map((group) => group.slot)).toEqual([2, 3, 2]);
    // By fill colour keeps the star on top too (spec 0056).
    face.groups = byColour(face);
    expect(await exported(workspace)).toEqual(['Top: White', 'Top: Color #111111', 'Top: White (2)']);
    expect(face.groups.map((group) => group.slot)).toEqual([2, 3, 2]);
  });

  it('warns that the body later in the file prints over the earlier one, whatever their slots', async () => {
    const workspace = job(['Top', layered]);
    const { bodies } = await generateBodies(box, workspace.faces, workspace.slots);
    expect(await overlapWarning({ bodies, overlaps: [] })).toBe('Top: disc prints over Top: plate; Top: star prints over Top: plate; ' +
      'Top: star prints over Top: disc. Check the shared areas in your slicer.');
  });

  it('keeps the order when overlapping artwork is merged onto one filament (spec 0038)', async () => {
    const workspace = job(['Top', squares(['a', '#ff0000'], ['b', '#00ff00'], ['c', '#0000ff'])]);
    const [face] = workspace.faces;
    // The top shape joins the bottom one's slot, so their slot numbers now come before the middle's.
    mergeSlot(workspace, 4, 2);
    expect(await exported(workspace)).toEqual(['Top: a', 'Top: b', 'Top: c']);
    expect(face.groups.map((group) => group.slot)).toEqual([2, 3, 2]);
    // A split goes by artwork colour again, on a new slot for the one merged away.
    face.groups = byColour(face);
    expect(await exported(workspace)).toHaveLength(3);
    expect(face.groups.map((group) => group.slot)).toEqual([2, 3, 4]);
    expect(workspace.slots.slice(1).map((slot) => slot.color)).toEqual(['#ff0000', '#00ff00', '#0000ff']);
  });

  it('gives no body or slot to a shape the file does not show, and keeps the rest in order (spec 0039)', async () => {
    const workspace = job(['Top', svg(`<rect width="60" height="60" fill="#00ff00" fill-opacity="0"/>
      <circle cx="50" cy="50" r="50" fill="#111111"/><rect width="60" height="60" fill="#0000ff" display="none"/>
      <path d="${STAR}" fill="#ffffff"/>`)]);
    const [face] = workspace.faces;
    face.groups = byColour(face);
    expect(await exported(workspace)).toEqual(['Top: Color #111111', 'Top: White']);
    expect(workspace.slots.slice(1).map((slot) => slot.color).sort()).toEqual(['#111111', '#ffffff']);
  });

  it('keeps the order through undo, save and reopen, and per face', async () => {
    const workspace = job(['Top', layered], ['Side', flat]);
    const [top, side] = workspace.faces;
    side.groups = byColour(side);
    const expected = ['Top: plate', 'Top: disc', 'Top: star', 'Side: Color #111111', 'Side: White'];
    expect(await exported(workspace)).toEqual(expected);

    const history = new History<Workspace>();
    history.record(() => snapshot(workspace));
    top.groups = merge(top, 'disc', 'star');
    expect(await exported(workspace)).toEqual(['Top: plate', 'Top: Merged', ...expected.slice(3)]);
    expect(await exported(history.undo(workspace)!)).toEqual(expected);

    const { project } = await parse(await serialize({ ...job(['Top', layered]), model }));
    expect(project.faces[0].groups.map((group) => group.name)).toEqual(['plate', 'disc', 'star']);
  });

  it('exports a project saved by 0.1.3 in the order 0.1.3 did, and only reorders it on a change', async () => {
    // 0.1.3 put the plate, moved to a new group, last: it exported disc, star, Group.
    const saved = readFileSync(new URL('./project-v0.1.3-badge.inlayr', import.meta.url), 'utf8');
    const { project, modelBytes } = await parse(saved);
    const source = parseStl(modelBytes.buffer as ArrayBuffer);
    const workspace = restoreWorkspace(project, source, options);
    expect(await exported(workspace, source)).toEqual(['Face 1: disc', 'Face 1: star', 'Face 1: Group']);
    addArtwork(workspace.faces[0], squares(['new']), 'new.svg', 'fill', options);
    expect(await exported(workspace, source)).toEqual(
      ['Face 1: Group', 'Face 1: disc', 'Face 1: star', 'Face 1: new']);
  });
});

describe('group order follows the drawing', () => {
  const face = (text: string) => job(['Top', text]).faces[0];

  it('imports a loose background before the groups on it, and an inner group before its outer', () => {
    expect(names(face(svg('<rect width="9" height="9"/><g id="mark"><circle r="4"/></g>')).groups))
      .toEqual(['Ungrouped', 'mark']);
    expect(names(face(svg('<g id="outer"><g id="inner"><circle r="4"/></g><rect width="9" height="9"/></g>')).groups))
      .toEqual(['inner', 'outer']);
  });

  it('places merged, new and changed groups where their artwork is drawn', () => {
    const target = face(squares(['a'], ['b'], ['c'], ['d']));
    expect(names(merge(target, 'c', 'd'))).toEqual(['a', 'b', 'Merged']);
    expect(names(merge(target, 'b', 'c'))).toEqual(['a', 'Merged', 'd']);
    expect(names(move(target, 'a', createGroup('New', [], '#ff0000')))).toEqual(['New', 'b', 'c', 'd']);
    expect(names(move(target, 'c', find(target, 'd')))).toEqual(['a', 'b', 'd']);
  });

  it('keeps the 0.1.3 order where groups interleave', () => {
    // Merged goes to the front of what it interleaves with; a move leaves the destination in place.
    const target = face(squares(['a'], ['b'], ['c'], ['d']));
    expect(names(merge(target, 'b', 'd'))).toEqual(['a', 'Merged', 'c']);
    expect(names(move(target, 'a', find(target, 'c')))).toEqual(['b', 'c', 'd']);
    // Loose shapes below and above a group stay after it; an outer around an inner stays before it.
    expect(names(face(svg('<rect width="9" height="9"/><g id="mark"><circle r="4"/></g><circle r="2"/>')).groups))
      .toEqual(['mark', 'Ungrouped']);
    expect(names(face(svg(
      '<g id="outer"><rect width="9" height="9"/><g id="inner"><circle r="4"/></g><circle r="2"/></g>')).groups))
      .toEqual(['outer', 'inner']);
    // By fill colour goes by the first shape of each colour, unless a later one covers another colour.
    const apart = (...fills: string[]) => svg(fills.map((fill, i) => `<rect x="${i * 20}" width="9" height="9" fill="${fill}"/>`).join(''));
    expect(byColour(face(apart('#ff0000', '#0000ff', '#ff0000'))).map((group) => group.color)).toEqual(['#ff0000', '#0000ff']);
    expect(byColour(face(squares(['a', '#ff0000'], ['b', '#0000ff'], ['c', '#ff0000']))).map((group) => group.color))
      .toEqual(['#ff0000', '#0000ff', '#ff0000']);
  });

  it('regroups by first shape when groups have different scales', () => {
    const target = face(squares(['a', '#ff0000'], ['b', '#00ff00'], ['c', '#0000ff']));
    const each = (objects: Artwork[]) => objects.map((object) => createGroup(object.name, [object], object.color));
    const { shared } = target;
    const middle = find(target, 'b');
    const placed = effectivePlacement(middle.placement, shared);
    middle.placement = relativePlacement({ ...placed, scaleX: placed.scaleX * 2, scaleY: placed.scaleY * 2 }, shared);
    for (const build of [groupsByColor, each]) {
      expect(regroupObjects(target, build).map((group) => group.color)).toEqual(['#ff0000', '#00ff00', '#0000ff']);
    }
  });

  it('keeps it when an SVG is added, replaced, removed or applied to another face', () => {
    const workspace = job(['Top', squares(['a'], ['b'])], ['Side', squares(['x'])]);
    const [top, side] = workspace.faces;
    addArtwork(top, squares(['c'], ['d']), 'second.svg', 'fill', options);
    expect(names(top.groups)).toEqual(['a', 'b', 'c', 'd']);
    // Merged (b and d) interleaves with c. Reversed, as a list saved out of order would be.
    top.groups = merge(top, 'b', 'd').reverse();
    workspace.activeFaceId = top.id;
    expect(names(prepareArtworkCopy(workspace, side.id, undefined, options).replacement.groups)).toEqual(['a', 'c', 'Merged']);
    removeArtwork(top, 1);
    expect(names(top.groups)).toEqual(['a', 'Merged']);
    importArtwork(top, squares(['e'], ['f']), 'third.svg', 'fill', options);
    expect(names(top.groups)).toEqual(['e', 'f']);
  });
});
