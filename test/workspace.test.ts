import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import createManifold from 'manifold-3d';
import { JSDOM } from 'jsdom';
import { selectFace } from '../src/core/faces';
import { cutPockets, solidFromMesh } from '../src/core/geometry';
import {
  createGroup, defaultOutline, defaultUnderLayer, deleteGroup, effectivePlacement, flattenGroups, groupsByColor, mergeGroups,
  placedBounds,
} from '../src/core/groups';
import { artworkDimensions, centerGroups, fitGroups, groupsBox, sizeGroups, widthToScale } from '../src/core/dimensions';
import { applyColor, paletteOf, replaceColor } from '../src/core/group-colors';
import { assignSlots, mergeSlot, printSlot, removeSlot, slotBodies, sourcePalette, useSlot } from '../src/core/filaments';
import { parse3mf, write3mf, writeFilament3mf } from '../src/core/threemf';
import { History } from '../src/core/history';
import { signedVolume } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';
import { parse, serialize } from '../src/core/project';
import {
  activeFace, addArtwork, addFace, captureLayout, faceAt, generateBodies, importArtwork, pasteLayout, prepareArtworkCopy, regroupObjects,
  removeArtwork, removeFace, resetAllPlacement, resetGroupPlacement, resetGroupPlacements, restoreWorkspace, sharpGroups, snapshot,
} from '../src/core/workspace';
import type { Workspace } from '../src/core/workspace';
import type { Artwork } from '../src/core/svg-artwork';
import { ARTWORK_PARSER } from '../src/core/svg-artwork';

const wasm = await createManifold();
wasm.setup();
// 20 x 20 x 10 box: top face at z = 0, bottom face at z = -10.
const solid = wasm.Manifold.cube([20, 20, 10], true).translate([0, 0, -5]);
const raw = solid.getMesh();
const box: MeshData = { vertProperties: new Float32Array(raw.vertProperties), triVerts: new Uint32Array(raw.triVerts) };
const dom = new JSDOM('<!doctype html><html></html>');
const options = { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser };

/** Triangles of the box whose normal points along `z`, in index order. */
function facing(z: 1 | -1): number[] {
  const p = box.vertProperties, t = box.triVerts;
  const found: number[] = [];
  for (let i = 0; i < t.length / 3; i++) {
    const [a, b, c] = [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]].map((v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.sign(nz) === z) found.push(i);
  }
  return found;
}
const top = facing(1), bottom = facing(-1);

const blocks = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
  <g id="red"><rect x="-8" y="-8" width="6" height="6" fill="#ff0000"/></g>
  <g id="green"><rect x="2" y="2" width="6" height="6" fill="#00ff00"/></g>
</svg>`;
const wolf = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
  <g id="wolf"><circle cx="5" cy="5" r="4" fill="#808080"/></g>
</svg>`;

/** Two faces: blocks on the top, a wolf on the bottom; bottom is active. */
function twoFaces(): Workspace {
  const workspace: Workspace = { faces: [], activeFaceId: null, slots: [], sourceSlot: 1 };
  importArtwork(addFace(workspace, selectFace(box, top[0])), blocks, 'blocks.svg', 'fill', options);
  importArtwork(addFace(workspace, selectFace(box, bottom[0])), wolf, 'wolf.svg', 'fill', options);
  return workspace;
}

const names = (workspace: Workspace) => workspace.faces.map((face) => [face.label, face.groups.map((group) => group.name)]);

it('prints the saved slots on both faces, including base and outline, independently of artwork fills', async () => {
  const workspace = twoFaces();
  workspace.slots = sourcePalette().slots;
  const mark = workspace.faces[1].groups[0];
  mark.underprint = [defaultUnderLayer()];
  mark.outline = defaultOutline();
  assignSlots(workspace);
  workspace.sourceSlot = 4;
  workspace.slots[1] = { color: '#113355', name: 'Ocean' };
  mark.slot = 2;
  mark.underprint[0].slot = 3;
  mark.outline.slot = 1;
  mark.color = '#abc123';
  const model = { name: 'pair.stl', bytes: new Uint8Array([1]) };
  const saved = await serialize({ ...workspace, model });
  const restored = restoreWorkspace((await parse(saved, '#998877')).project, box, options);
  expect(await serialize({ ...restored, model })).toBe(saved);
  expect(restored.sourceSlot).toBe(4);
  expect(restored.faces[1].groups[0].color).toBe('#abc123');
  const { bodies } = await generateBodies(box, restored.faces, restored.slots);
  expect(Object.fromEntries(bodies.map(({ name, color }) => [name, color]))).toEqual({
    'Face 1: red': '#113355', 'Face 1: green': '#00ff00', 'Face 2: wolf': '#113355',
    'Face 2: wolf base 1': '#00ff00', 'Face 2: wolf outline': '#aab5c4',
  });
});

describe('0029 — colours on real faces', () => {
  it('changes only three fills, skips missing bands by name and undoes each command once', () => {
    const workspace = twoFaces();
    const face = workspace.faces[0];
    face.groups.push(createGroup('Third', [], '#000080'));
    const [a, b] = face.groups;
    a.underprint = [defaultUnderLayer(), defaultUnderLayer()];
    b.outline = defaultOutline();
    const history = new History<Workspace>();
    const save = () => history.record(() => snapshot(workspace));
    const original = snapshot(workspace);
    applyColor(workspace, face.groups, 'fill', '#ff0000', save);
    const expected = snapshot(original);
    for (const group of expected.faces[0].groups) group.color = '#ff0000';
    expect(workspace).toEqual(expected);
    expect(history.depth).toBe(1);
    const result = applyColor(workspace, [a, b], 'base2', '#abcdef', save);
    expect(result.skipped.map((group) => group.name)).toEqual(['green']);
    expect(a.underprint.map((layer) => layer.color)).toEqual(['#ffffff', '#abcdef']);
    expect(b.underprint).toEqual([]);
    applyColor(workspace, [b], 'base1', '#123456', save);
    expect(history.depth).toBe(2);
    const fills = history.undo(workspace)!;
    expect(fills).toEqual(expected);
    expect(history.undo(fills)).toEqual(original);
  });

  it('derives body colours across faces, then unused artwork only on the active face, without changing exports', async () => {
    const workspace = twoFaces();
    const [topFace, bottomFace] = workspace.faces;
    const [red, green] = topFace.groups;
    red.underprint = [defaultUnderLayer()];
    green.visible = false;
    const wolf = bottomFace.groups[0];
    wolf.color = '#FFFFFF';
    wolf.outline = { ...defaultOutline(), color: '#000080' };
    const before = write3mf((await generateBodies(box, workspace.faces)).bodies);
    const palette = paletteOf(workspace, '#ff0000');
    expect([...palette.used]).toEqual([
      ['#ff0000', ['Face 1: red', 'Model']],
      ['#ffffff', ['Face 1: red base 1', 'Face 2: wolf']],
      ['#000080', ['Face 2: wolf outline']],
    ]);
    expect([...palette.artwork]).toEqual(['#808080']);
    expect(write3mf((await generateBodies(box, workspace.faces)).bodies)).toEqual(before);
    applyColor(workspace, [wolf], 'outline', '#ffffff', () => {});
    expect(paletteOf(workspace, '#ff0000').used.has('#000080')).toBe(false);
  });

  it('replaces exact hex on every face and restores independent snapshots, including the outline', () => {
    const workspace = twoFaces();
    const [red, green] = workspace.faces[0].groups;
    red.underprint = [{ ...defaultUnderLayer(), color: '#FF0000' }];
    green.color = '#ff0001';
    const wolf = workspace.faces[1].groups[0];
    wolf.outline = { ...defaultOutline(), color: '#ff0000' };
    const initial = snapshot(workspace);
    const history = new History<Workspace>();
    const save = () => history.record(() => snapshot(workspace));
    replaceColor(workspace, '#ff0000', '#123456', save);
    expect([red.color, red.underprint[0].color, wolf.outline.color]).toEqual(Array(3).fill('#123456'));
    expect(green.color).toBe('#ff0001');
    expect(red.objects[0].color).toBe('#ff0000');
    replaceColor(workspace, '#123456', '#123456', save);
    expect(history.depth).toBe(1);
    expect(history.undo(workspace)).toEqual(initial);
  });
});

describe('0009 — a chosen colour is what prints', () => {
  /** Source 1, red 2, green 3 and grey wolf 4, as an import assigns them. */
  function slotted() {
    const workspace = twoFaces();
    workspace.slots = sourcePalette().slots;
    assignSlots(workspace);
    const [red, green] = workspace.faces[0].groups;
    const history = new History<Workspace>();
    const save = () => history.record(() => snapshot(workspace));
    return { workspace, red, green, wolf: workspace.faces[1].groups[0], history, save };
  }

  it('takes a new slot instead of recolouring a group on the same one, and undoes both', async () => {
    const { workspace, red, green, history, save } = slotted();
    green.slot = 2;
    const before = snapshot(workspace);
    applyColor(workspace, [red], 'fill', '#008080', save);
    expect([red.slot, green.slot]).toEqual([5, 2]);
    const { bodies } = await generateBodies(box, workspace.faces, workspace.slots);
    expect(bodies.map((body) => body.color)).toEqual(['#008080', '#ff0000', '#808080']);
    expect(history.undo(workspace)).toEqual(before);
  });

  it('uses the slot that already has the colour, on any face', () => {
    const { workspace, red, save } = slotted();
    applyColor(workspace, [red], 'fill', '#808080', save);
    // Red's own slot emptied and went, so grey moved up to 3.
    expect(red.slot).toBe(3);
    expect(workspace.slots.map((slot) => slot.color)).toEqual(['#aab5c4', '#00ff00', '#808080']);
  });

  it('takes away the slots changes empty, renumbers the rest and exports only what is left', async () => {
    const { workspace, red, green, wolf, history, save } = slotted();
    const before = snapshot(workspace);
    replaceColor(workspace, '#ff0000', '#00ff00', save);
    applyColor(workspace, [wolf], 'fill', '#00ff00', save);
    expect(workspace.slots).toEqual([before.slots[0], { color: '#00ff00', name: 'Filament 2' }]);
    expect([red.slot, green.slot, wolf.slot]).toEqual([2, 2, 2]);
    const { bodies, inserts } = await generateBodies(box, workspace.faces, workspace.slots);
    const assigned = bodies.map((body, i) => ({ ...body, slot: printSlot(inserts[i].art) }));
    const { bytes, legend } = writeFilament3mf(assigned, workspace.slots);
    // Two filaments: the model's and the one every body now shares.
    expect(legend).toContain('Filament 2: Face 1: red');
    expect(legend).not.toContain('Filament 3');
    expect([...new Set(parse3mf(bytes.buffer as ArrayBuffer).map((body) => body.color))]).toEqual(['#00ff00']);
    expect(history.undo(history.undo(workspace)!)).toEqual(before);
  });

  it('leaves no slot behind when a drag passes over other slots\u2019 colours', () => {
    const { workspace, red, green, wolf, save } = slotted();
    for (const step of ['#111111', '#00ff00', '#222222', '#808080', '#333333']) applyColor(workspace, [red], 'fill', step, save);
    expect(workspace.slots.slice(1)).toEqual([
      { color: '#00ff00', name: 'Filament 2' }, { color: '#808080', name: 'Filament 3' },
      { color: '#333333', name: 'Filament 4' },
    ]);
    expect([green.slot, wolf.slot, red.slot]).toEqual([2, 3, 4]);
  });

  it('keeps the maker\u2019s slots when emptied, before and after reopening', async () => {
    const { workspace, red, green, save } = slotted();
    // An added slot with red on it, and a spool colour given to green's slot.
    workspace.slots.push({ color: '#888888', name: 'Filament 5', byMaker: true });
    useSlot(workspace, [red], 5);
    workspace.slots[2] = { color: '#228822', name: 'Filament 3', byMaker: true };
    // Picking that colour puts a body storing it beside one that does not.
    green.underprint = [{ ...defaultUnderLayer(), color: '#228822', slot: 3 }];
    const model = { name: 'box.stl', bytes: new Uint8Array([1]) };
    const { project } = await parse(await serialize({ model, ...workspace }));
    const reopened = restoreWorkspace(project, box, options);
    for (const job of [workspace, reopened]) {
      const groups = job.faces.flatMap((face) => face.groups);
      applyColor(job, groups, 'fill', '#aab5c4', save);
      applyColor(job, groups, 'base1', '#aab5c4', save);
      // Red's first slot was already empty, so no change emptied it; grey's was automatic.
      expect(job.slots.map((slot) => slot.color)).toEqual(['#aab5c4', '#ff0000', '#228822', '#888888']);
    }
  });

  it('adds no slot per step of a drag, and drops the one a drag leaves behind', () => {
    const { workspace, red, green, save } = slotted();
    green.slot = 2;
    for (const step of ['#111111', '#222222', '#333333']) applyColor(workspace, [red], 'fill', step, save);
    expect(workspace.slots.slice(4)).toEqual([{ color: '#333333', name: 'Filament 5' }]);
    applyColor(workspace, [red], 'fill', '#ff0000', save);
    expect(red.slot).toBe(2);
    expect(workspace.slots).toHaveLength(4);
  });

  it('never recolours the source or a slot the maker named', () => {
    const { workspace, red, green, save } = slotted();
    red.slot = 1;
    workspace.slots[2].name = 'Ocean';
    const kept = structuredClone(workspace.slots);
    applyColor(workspace, [red], 'fill', '#111111', save);
    applyColor(workspace, [green], 'fill', '#222222', save);
    expect(workspace.slots.slice(0, 4)).toEqual(kept);
    expect([red.slot, green.slot]).toEqual([5, 6]);
  });

  it('counts a typed Filament N as a name, unless N is the slot\'s own number (issue 114)', () => {
    const { workspace, red, save } = slotted();
    workspace.slots[1].name = 'Filament 4';
    applyColor(workspace, [red], 'fill', '#123456', save);
    expect(workspace.slots[1]).toEqual({ color: '#ff0000', name: 'Filament 4' });
    expect(workspace.slots[4]).toEqual({ color: '#123456', name: 'Filament 5' });
    expect(red.slot).toBe(5);
    // Nor is the last slot dropped when a choice strands it, while its name is typed.
    workspace.slots[4].name = 'Filament 2';
    applyColor(workspace, [red], 'fill', '#ff0000', save);
    expect(red.slot).toBe(2);
    expect(workspace.slots[4]).toEqual({ color: '#123456', name: 'Filament 2' });
  });

  it('keeps every slot name on project open', async () => {
    const { workspace } = slotted();
    workspace.slots[1].name = 'Filament 3';
    workspace.slots[3].name = 'Filament 3';
    const model = { name: 'box.stl', bytes: new Uint8Array([1]) };
    const restored = restoreWorkspace((await parse(await serialize({ model, ...workspace }))).project, box, options);
    // Opening also marks slots as the maker's, which the file does not hold.
    expect(restored.slots).toMatchObject(workspace.slots);
  });

  it('removes a slot: its bodies go to the source, default names follow their numbers and typed ones stay', () => {
    const { workspace, red, green, wolf, save } = slotted();
    workspace.slots.push({ color: '#0000ff', name: 'Filament 3' });
    removeSlot(workspace, 2);
    expect([red.slot, green.slot, wolf.slot]).toEqual([1, 2, 3]);
    expect(workspace.slots.map((slot) => slot.name)).toEqual(['Filament 1', 'Filament 2', 'Filament 3', 'Filament 3']);
    // A slot that moved is still unnamed, so a new colour changes it instead of adding one.
    applyColor(workspace, [green], 'fill', '#123456', save);
    expect(workspace.slots[1]).toEqual({ color: '#123456', name: 'Filament 2' });
    expect(workspace.slots).toHaveLength(4);
  });

  it('changes nothing when all 16 slots are taken, but still recolours a slot of its own', () => {
    const { workspace, red, green, wolf, history, save } = slotted();
    while (workspace.slots.length < 16) workspace.slots.push({ color: '#000000', name: 'Spool' });
    green.slot = 2;
    const before = snapshot(workspace);
    expect(applyColor(workspace, [red], 'fill', '#008080', save)).toMatchObject({ changed: false, full: true });
    expect(replaceColor(workspace, '#aab5c4', '#008080', save)).toMatchObject({ changed: false, full: false });
    expect(workspace).toEqual(before);
    expect(history.depth).toBe(0);
    workspace.slots[3].name = 'Wolf grey';
    applyColor(workspace, [wolf], 'fill', '#008080', save);
    expect([wolf.slot, workspace.slots[3].color]).toEqual([4, '#008080']);
  });

  it('replaces what prints, not the artwork colour under it', () => {
    const { workspace, red, green, wolf, save } = slotted();
    wolf.slot = 2;
    red.color = '#123456';
    const { touched } = replaceColor(workspace, '#ff0000', '#008080', save);
    expect([...touched]).toEqual([red, wolf]);
    expect(workspace.slots[red.slot! - 1].color).toBe('#008080');
    expect([wolf.slot, green.slot]).toEqual([red.slot, 3]);
  });

  it('keeps outlines on one slot in one stored colour, so their shared band still builds', () => {
    const { workspace, red, green, save } = slotted();
    red.outline = defaultOutline();
    green.outline = { ...defaultOutline(), color: '#123456' };
    assignSlots(workspace);
    useSlot(workspace, [red.outline], green.outline.slot!);
    expect(red.outline.color).toBe('#123456');
    applyColor(workspace, [red, green], 'outline', '#008080', save);
    expect(green.outline).toEqual(red.outline);
  });
});

describe('multi-face workspace', () => {
  it('keeps each face its own SVG, groups and fitted placement', () => {
    const workspace = twoFaces();
    expect(names(workspace)).toEqual([['Face 1', ['red', 'green']], ['Face 2', ['wolf']]]);
    const [first, second] = workspace.faces;
    expect([first.artworks[0].name, second.artworks[0].name]).toEqual(['blocks.svg', 'wolf.svg']);
    // Each import fitted its own face; the wolf's 8-unit circle fits at a larger scale.
    expect(first.shared.scaleX).not.toBeCloseTo(second.shared.scaleX, 3);
    expect(first.shared.scaleY).not.toBeCloseTo(second.shared.scaleY, 3);
    // Re-importing onto the active face leaves the other face untouched.
    importArtwork(activeFace(workspace)!, blocks, 'blocks.svg', 'fill', options);
    expect(names(workspace)).toEqual([['Face 1', ['red', 'green']], ['Face 2', ['red', 'green']]]);
    expect(first.groups[0]).not.toBe(second.groups[0]);
  });

  it('finds an already listed face from any of its triangles instead of adding it again', () => {
    const workspace = twoFaces();
    // Both triangles of the top square belong to the same face.
    expect(top).toHaveLength(2);
    for (const triangle of top) expect(faceAt(workspace, triangle)?.id).toBe(workspace.faces[0].id);
    expect(faceAt(workspace, bottom[1])?.id).toBe(workspace.faces[1].id);
    expect(workspace.faces).toHaveLength(2);
  });

  it('removes a deleted face and its bodies from export, handing activity to a neighbour', async () => {
    const workspace = twoFaces();
    const before = await generateBodies(box, workspace.faces);
    expect(before.bodies.map((body) => body.name)).toEqual(['Face 1: red', 'Face 1: green', 'Face 2: wolf']);
    removeFace(workspace, workspace.faces[1].id);
    expect(workspace.activeFaceId).toBe(workspace.faces[0].id);
    const after = await generateBodies(box, workspace.faces);
    expect(after.bodies.map((body) => body.name)).toEqual(['Face 1: red', 'Face 1: green']);
    removeFace(workspace, workspace.faces[0].id);
    expect(workspace).toEqual({ faces: [], activeFaceId: null, slots: [], sourceSlot: 1 });
  });

  it('names bodies uniquely across faces, even with the same artwork and label', async () => {
    const workspace = twoFaces();
    importArtwork(workspace.faces[1], blocks, 'blocks.svg', 'fill', options);
    workspace.faces[0].label = 'Left';
    workspace.faces[1].label = 'Right';
    let generated = await generateBodies(box, workspace.faces);
    expect(generated.bodies.map((body) => body.name)).toEqual(['Left: red', 'Left: green', 'Right: red', 'Right: green']);
    workspace.faces[1].label = 'Left';
    generated = await generateBodies(box, workspace.faces);
    expect(new Set(generated.bodies.map((body) => body.name)).size).toBe(4);
    expect(generated.bodies.map((body) => body.name)).toEqual(['Left: red', 'Left: green', 'Left: red (2)', 'Left: green (2)']);
  });

  it('cuts every face\'s inward pockets from the one source', async () => {
    const workspace = twoFaces();
    for (const face of workspace.faces) for (const group of face.groups) { group.depth = -2; group.direction = 'inward'; }
    workspace.faces[0].groups[1].visible = false;
    const generated = await generateBodies(box, workspace.faces);
    expect(generated.excluded.map((entry) => entry.name)).toEqual(['Face 1: green']);
    const [pocketed] = await cutPockets(box, generated.inserts);
    const inserted = generated.inserts.reduce((total, entry) => total + Math.abs(signedVolume(entry.mesh)), 0);
    expect(generated.inserts).toHaveLength(2);
    expect(signedVolume(box) - signedVolume(pocketed.mesh)).toBeCloseTo(inserted, 1);
    expect(pocketed.pieces).toBe(1);
  });

  it('round-trips every face and the active face through a project file', async () => {
    const workspace = twoFaces();
    workspace.faces[0].label = 'Left';
    workspace.faces[0].groups[1].placement.x = 3;
    workspace.faces[1].shared.rotation = 45;
    workspace.activeFaceId = workspace.faces[0].id;
    const { project } = await parse(await serialize({ model: { name: 'box.stl', bytes: new Uint8Array([1]) }, ...workspace }));
    const restored = restoreWorkspace(project, box, options);
    expect(names(restored)).toEqual([['Left', ['red', 'green']], ['Face 2', ['wolf']]]);
    expect(activeFace(restored)?.label).toBe('Left');
    expect(restored.faces[0].groups[1].placement.x).toBe(3);
    expect(restored.faces[1].shared.rotation).toBe(45);
    expect(restored.faces[1].triangles.sort()).toEqual([...bottom].sort());
    expect(restored.faces[0].groups[0].objects[0]).toBe(restored.faces[0].objects[0]);
  });
});

describe('each SVG keeps its own scale (0034)', () => {
  const sized = (size: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="#ff0000"/></svg>`;
  const face = () => {
    const workspace: Workspace = { faces: [], activeFaceId: null, slots: [], sourceSlot: 1 };
    return { workspace, face: addFace(workspace, selectFace(box, top[0])) };
  };
  /** Placed width of each group, in face millimetres. */
  const widths = (target: Workspace['faces'][number]) => target.groups.map((group) => {
    const { min, max } = placedBounds([group], target.shared);
    return max[0] - min[0];
  });
  /** A 20 mm face: the default rule is 0.9 of the 10 mm contour radius. */
  const fitted = 9;

  it.each([[20, 600], [600, 20]])('fits a %i then a %i unit SVG, moving neither', (first, second) => {
    const { face: target } = face();
    addArtwork(target, sized(first), 'a.svg', 'fill', options);
    Object.assign(target.shared, { x: 3, rotation: 90 });
    const shared = { ...target.shared };
    addArtwork(target, sized(second), 'b.svg', 'fill', options);
    expect(target.shared).toEqual(shared);
    for (const width of widths(target)) expect(width).toBeCloseTo(fitted);
  });

  it('fits a file that replaces the first of several, as multi-file import does', () => {
    const { face: target } = face();
    addArtwork(target, sized(20), 'a.svg', 'fill', options);
    addArtwork(target, sized(20), 'b.svg', 'fill', options);
    importArtwork(target, sized(600), 'c.svg', 'fill', options);
    expect(widths(target)).toHaveLength(2);
    for (const width of widths(target)) expect(width).toBeCloseTo(fitted);
  });

  it('reopens stored scales unchanged, both its own and the inherited ones saved before', async () => {
    for (const inherited of [false, true]) {
      const { workspace, face: target } = face();
      addArtwork(target, sized(20), 'a.svg', 'fill', options);
      addArtwork(target, sized(600), 'b.svg', 'fill', options);
      if (inherited) target.groups[1].placement = { ...target.groups[0].placement };
      const saved = await serialize({ model: { name: 'box.stl', bytes: new Uint8Array([1]) }, ...workspace });
      const restored = restoreWorkspace((await parse(saved)).project, box, options);
      const [first, second] = widths(restored.faces[0]);
      expect(first).toBeCloseTo(fitted);
      expect(second).toBeCloseTo(inherited ? fitted * 30 : fitted, 1);
      expect(await serialize({ model: { name: 'box.stl', bytes: new Uint8Array([1]) }, ...restored })).toBe(saved);
    }
  });

  it('keeps version 13 sizes when the current reading would fit the same SVG differently (0039 Part 2)', async () => {
    // Reading 2 imports and measures the unpainted 600 unit background; reading 3 leaves it out.
    const backed = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600"><rect width="600" height="600" fill="none"/><rect x="200" y="200" width="200" height="200" fill="#ff0000"/></svg>';
    const old = face();
    addArtwork(old.face, sized(20), 'a.svg', 'fill', { ...options, parser: 2 });
    addArtwork(old.face, backed, 'b.svg', 'fill', { ...options, parser: 2 });
    const file = JSON.parse(await serialize({ model: { name: 'box.stl', bytes: new Uint8Array([1]) }, ...old.workspace }));
    file.version = 13;
    for (const artwork of file.faces[0].artworks) delete artwork.parser;

    const [restored] = restoreWorkspace((await parse(JSON.stringify(file))).project, box, options).faces;
    expect(restored.artworks.map(({ parser, objectCount }) => [parser, objectCount])).toEqual([[2, 1], [2, 2]]);
    for (const width of widths(restored)) expect(width).toBeCloseTo(fitted, 3);
    // Reset and a stroke-mode switch stay with the pinned reading's own scale.
    importArtwork(restored, backed, 'b.svg', 'stroke', { ...options, parser: 2 }, 1);
    for (const group of restored.groups) group.placement = resetGroupPlacement(restored, group);
    for (const width of widths(restored)) expect(width).toBeCloseTo(fitted, 3);

    // Loaded again, only what the file shows is measured and fitted.
    addArtwork(restored, backed, 'b.svg', 'fill', options);
    expect(restored.artworks[2]).toMatchObject({ objectCount: 1, parser: ARTWORK_PARSER });
    expect(widths(restored).at(-1)).toBeCloseTo(fitted, 3);
  });

  it('shades flat only the groups made wholly from SVGs of reading 4 or later', () => {
    const { face: target } = face();
    const sharp = () => sharpGroups(target).map((group) => target.groups.indexOf(group));
    addArtwork(target, blocks, 'old.svg', 'fill', { ...options, parser: 3 });
    addArtwork(target, blocks, 'new.svg', 'fill', options);
    target.groups.push(createGroup('Empty', [], '#000080'));
    expect(target.groups.map((group) => group.objects.length)).toEqual([1, 1, 1, 1, 0]);
    expect(sharp()).toEqual([2, 3]);

    // Merged with an old shape, a new one is shaded as the old one was.
    target.groups[2].objects.push(...target.groups[0].objects.splice(0));
    expect(sharp()).toEqual([3]);
    removeArtwork(target, 0);
    expect(sharpGroups(target)).toEqual(target.groups.filter((group) => group.objects.length));
  });

  it('regroups by colour without resizing, splitting a fill used at two scales', () => {
    const { face: target } = face();
    addArtwork(target, sized(20), 'a.svg', 'fill', options);
    addArtwork(target, sized(600), 'b.svg', 'fill', options);
    target.groups = regroupObjects(target, groupsByColor);
    expect(target.groups.map((group) => group.color)).toEqual(['#ff0000', '#ff0000']);
    for (const width of widths(target)) expect(width).toBeCloseTo(fitted);
  });

  /** A face with the two SVGs on it, in the given order. */
  const pair = (first: number, second: number) => {
    const { workspace, face: target } = face();
    addArtwork(target, sized(first), 'a.svg', 'fill', options);
    addArtwork(target, sized(second), 'b.svg', 'fill', options);
    return { workspace, face: target };
  };
  const faceBox = { width: 20, height: 20 };

  it.each([[20, 600], [600, 20]])('All groups measures, resizes and fits the placed %i and %i unit SVGs', (first, second) => {
    const { face: target } = pair(first, second);
    const measure = () => artworkDimensions(target.shared, groupsBox(target.groups, target.shared));
    expect(measure().width).toBeCloseTo(fitted);
    expect(measure().height).toBeCloseTo(fitted);

    Object.assign(target.shared, widthToScale(groupsBox(target.groups, target.shared), 4.5, target.shared.scaleX, target.shared.scaleY, true));
    for (const width of widths(target)) expect(width).toBeCloseTo(4.5);

    // A moved, half-size group and a turned face layer: Fit keeps both relations.
    Object.assign(target.groups[1].placement, {
      x: 40, scaleX: target.groups[1].placement.scaleX / 2, scaleY: target.groups[1].placement.scaleY / 2,
    });
    Object.assign(target.shared, { rotation: 90, x: 7, scaleX: -target.shared.scaleX });
    target.shared = fitGroups(target.shared, target.groups, faceBox);
    expect(measure().width).toBeCloseTo(18);
    expect(target.shared.scaleX).toBeLessThan(0);
    const [a, b] = widths(target);
    expect(b).toBeCloseTo(a / 2);
    const { min, max } = placedBounds(target.groups, target.shared);
    expect(min[0] + max[0]).toBeCloseTo(0);
    expect(min[1] + max[1]).toBeCloseTo(0);

    // Centre agrees with Fit, and finds the same place again after a move.
    expect(centerGroups(target.shared, target.groups)).toEqual(target.shared);
    expect(centerGroups({ ...target.shared, x: 7, y: -3 }, target.groups)).toEqual(target.shared);
    expect(centerGroups({ ...target.shared, x: 7 }, [])).toMatchObject({ x: 0, y: 0 });
  });

  it.each([[20, 600], [600, 20]])('Reset placement keeps each of the %i and %i unit SVGs at its own size', (first, second) => {
    const { face: target } = pair(first, second);
    for (const group of target.groups) {
      Object.assign(group.placement, { x: 5, rotation: 30, scaleX: group.placement.scaleX * 2, scaleY: group.placement.scaleY * 2 });
      group.placement = resetGroupPlacement(target, group);
      expect(group.placement).toMatchObject({ x: 0, y: 0, rotation: 0 });
    }
    for (const width of widths(target)) expect(width).toBeCloseTo(fitted);

    // All groups: both stay at the size they were added.
    resetAllPlacement(target);
    for (const width of widths(target)) expect(width).toBeCloseTo(fitted);
  });

  it('Reset placement still finds the own size after the first SVG is removed or replaced', () => {
    for (const change of ['remove', 'replace'] as const) {
      const { face: target } = pair(20, 600);
      if (change === 'remove') removeArtwork(target, 0);
      else importArtwork(target, sized(100), 'c.svg', 'fill', options);
      for (const width of widths(target)) expect(width).toBeCloseTo(fitted);
      for (const group of target.groups) group.placement = resetGroupPlacement(target, group);
      for (const width of widths(target)) expect(width).toBeCloseTo(fitted);
    }
  });

  it.each([[20, 600], [600, 20]])('From selection resizes neither the %i nor the %i unit SVG', (first, second) => {
    const { face: target } = pair(first, second);
    target.groups = mergeGroups(target.groups, target.groups.map((group) => group.id), 'Badge');
    expect(target.groups.map((group) => group.name)).toEqual(['Badge', 'Badge']);
    expect(new Set(target.groups.map((group) => group.id)).size).toBe(2);
    expect(target.groups[0].underprint).not.toBe(target.groups[1].underprint);
    for (const width of widths(target)) expect(width).toBeCloseTo(fitted);
  });

  it('From selection makes one group of same-sized SVGs, and Reset keeps a mixed group’s scale', () => {
    const { face: target } = pair(20, 20);
    target.groups = mergeGroups(target.groups, target.groups.map((group) => group.id), 'Badge');
    expect(target.groups).toHaveLength(1);

    const mixed = pair(20, 600).face;
    const [small, big] = mixed.groups;
    mixed.groups = [{ ...small, objects: [...small.objects, ...big.objects] }];
    mixed.groups[0].placement.scaleX = 0.5;
    expect(resetGroupPlacement(mixed, mixed.groups[0]).scaleX).toBe(0.5);
  });

  /** Two groups in one file, `size` units across. */
  const twoPart = (size: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
    <g id="left ${size}"><rect width="${size / 4}" height="${size}" fill="#ff0000"/></g>
    <g id="right ${size}"><rect x="${size / 2}" width="${size / 2}" height="${size}" fill="#0000ff"/></g></svg>`;
  const thick = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 8"><path d="M1 1h10v6h-10z" fill="#00ff00" stroke="#000000" stroke-width="4"/></svg>';
  const reopen = async (workspace: Workspace) => restoreWorkspace(
    (await parse(await serialize({ model: { name: 'box.stl', bytes: new Uint8Array([1]) }, ...workspace }))).project, box, options);
  type Face = Workspace['faces'][number];
  /** Resets every group and expects each to keep its size. */
  const expectResetSizes = (target: Face) => {
    const before = widths(target);
    widths({ ...target, groups: target.groups.map((group) => ({ ...group, placement: resetGroupPlacement(target, group) })) })
      .forEach((width, i) => expect(width).toBeCloseTo(before[i], 6));
  };
  const expectResetKeepsSize = (target: Face) => {
    for (const group of target.groups) {
      const before = effectivePlacement(group.placement, target.shared);
      const after = effectivePlacement(resetGroupPlacement(target, group), target.shared);
      expect(after.scaleX).toBeCloseTo(before.scaleX, 9);
      expect(after.scaleY).toBeCloseTo(before.scaleY, 9);
    }
  };
  /** Resets every group and expects none of them to change on the face. */
  const expectResetKeeps = (target: Face) => {
    for (const group of target.groups) {
      const before = effectivePlacement(group.placement, target.shared);
      const after = effectivePlacement(resetGroupPlacement(target, group), target.shared);
      for (const key of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) expect(after[key]).toBeCloseTo(before[key], 9);
    }
  };

  it.each<[string, (target: Face) => void]>([
    ['All groups Fit to face', (target) => { target.shared = fitGroups(target.shared, target.groups, faceBox); }],
    ['a typed All groups width', (target) => { Object.assign(target.shared, sizeGroups(target.shared, target.groups, 0, 4, true)); }],
    ['a paste mirrored on X', (target) => { pasteLayout(target, captureLayout(target), 'x'); }],
  ])('Reset placement leaves untouched groups alone when an SVG is added after %s', async (_, change) => {
    const { workspace, face: target } = face();
    addArtwork(target, twoPart(12), 'a.svg', 'fill', options);
    addArtwork(target, twoPart(300), 'b.svg', 'fill', options);
    change(target);
    addArtwork(target, twoPart(4000), 'c.svg', 'fill', options);
    // The newcomer has its own size and reads the right way round.
    const added = effectivePlacement(target.groups[4].placement, target.shared);
    expect(added.scaleX).toBeCloseTo(fitted / 4000, 9);
    expect(added.scaleY).toBeCloseTo(fitted / 4000, 9);
    expectResetKeeps(target);
    expectResetKeeps((await reopen(workspace)).faces[0]);
    importArtwork(target, sized(50), 'd.svg', 'fill', options);
    expectResetKeeps(target);
    removeArtwork(target, 0);
    expectResetKeeps(target);
    expectResetKeeps((await reopen(workspace)).faces[0]);
  });

  it('Reset placement leaves untouched groups alone after the first SVG switches to its outline', async () => {
    const { workspace, face: target } = face();
    addArtwork(target, thick, 'thick.svg', 'fill', options);
    addArtwork(target, twoPart(4000), 'b.svg', 'fill', options);
    importArtwork(target, thick, 'thick.svg', 'stroke', options);
    expectResetKeeps(target);
    expectResetKeeps((await reopen(workspace)).faces[0]);
  });

  it('Reset placement leaves the groups of an applied or pasted layout alone', () => {
    const workspace = twoFaces();
    const [target, source] = workspace.faces;
    source.shared = fitGroups(source.shared, source.groups, faceBox);
    addArtwork(source, twoPart(4000), 'b.svg', 'fill', options);
    expectResetKeeps(prepareArtworkCopy(workspace, target.id, 'x', options).replacement);
    importArtwork(target, wolf, 'wolf.svg', 'fill', options);
    addArtwork(target, twoPart(4000), 'b.svg', 'fill', options);
    pasteLayout(target, captureLayout(source));
    expectResetKeeps(target);
  });

  it.each([['By fill colour', groupsByColor], ['One per object', (objects: Artwork[]) => objects.map((object) => createGroup(object.name, [object], object.color))]] as const)(
    '%s brings a deleted later SVG back at its own scale, also after Fit and a reopen', async (_, build) => {
      const { workspace, face: target } = pair(20, 600);
      const regrouped = (from: Face) => widths({ ...from, groups: regroupObjects(from, build) });
      target.groups = deleteGroup(target.groups, target.groups[1].id);
      for (const width of regrouped(target)) expect(width).toBeCloseTo(fitted);
      expect(regrouped(target)).toHaveLength(2);
      for (const width of regrouped((await reopen(workspace)).faces[0])) expect(width).toBeCloseTo(fitted);

      target.shared = { ...target.shared, scaleX: -target.shared.scaleX * 2, scaleY: target.shared.scaleY * 2 };
      for (const width of regrouped(target)) expect(width).toBeCloseTo(fitted * 2);
      removeArtwork(target, 0);
      for (const width of regrouped(target)) expect(width).toBeCloseTo(fitted * 2);
    });

  it('a deleted SVG comes back at its size even when the reopened file left its own scale open', async () => {
    const { workspace, face: target } = face();
    addArtwork(target, sized(20), 'a.svg', 'fill', options);
    addArtwork(target, twoPart(4000), 'b.svg', 'fill', options);
    target.groups[1].placement.scaleX *= 2;
    target.groups[2].placement.scaleX *= 3;
    const [restored] = (await reopen(workspace)).faces;
    restored.groups = [restored.groups[0]];
    restored.groups = regroupObjects(restored, groupsByColor);
    const { min, max } = placedBounds(restored.groups.slice(1), restored.shared);
    expect(max[0] - min[0]).toBeCloseTo(fitted, 3);
  });

  /** Two faces, each with the plain SVGs of the given sizes; every group is called Ungrouped. */
  const facesOf = (from: number[], onto: number[]) => {
    const workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
    return [from, onto].map((sizes) => {
      const target = addFace(workspace, selectFace(box, top[0]));
      for (const size of sizes) addArtwork(target, sized(size), `${size}.svg`, 'fill', options);
      return target;
    });
  };

  it.each([
    [[20, 600], [20, 600]], [[20, 600], [600, 20]], [[600, 20], [20, 600]], [[20, 600], [600]], [[20, 600], [20]],
    [[20], [20, 600]], [[20, 600], [4000, 600]], [[20, 600], [600, 4000, 20]], [[20, 20, 600], [600, 20, 20]],
  ])('Paste layout from SVGs of %j units onto %j never mixes the scales of same-named groups', async (from, onto) => {
    const [source, target] = facesOf(from, onto);
    expect(new Set([...source.groups, ...target.groups].map((group) => group.name)).size).toBe(1);
    source.groups.forEach((group, i) => { group.placement.x = i; group.depth = -1 - i; });
    for (const mirror of [undefined, 'x'] as const) {
      pasteLayout(target, captureLayout(source), mirror);
      for (const width of widths(target)) expect(width).toBeCloseTo(fitted);
      expect(target.shared.scaleX < 0).toBe(mirror === 'x');
      expectResetSizes(target);
      // A group of an SVG on both faces takes that SVG's settings.
      onto.forEach((size, i) => {
        if (from.filter((other) => other === size).length === 1) expect(target.groups[i].depth).toBe(-1 - from.indexOf(size));
      });
    }
  });

  it('Paste layout carries a resize made on the copied face, for a group and for All groups', () => {
    const [source, target] = facesOf([20, 600], [600, 20]);
    const [small, big] = source.groups;
    Object.assign(big.placement, { scaleX: big.placement.scaleX * 2, scaleY: big.placement.scaleY * 2, x: 3 });
    Object.assign(source.shared, { scaleX: source.shared.scaleX / 3, scaleY: source.shared.scaleY / 3 });
    pasteLayout(target, captureLayout(source));
    expect(widths(target)).toEqual([expect.closeTo(fitted * 2 / 3), expect.closeTo(fitted / 3)]);
    for (const [group, copied] of [[target.groups[0], big], [target.groups[1], small]] as const) {
      const placed = effectivePlacement(group.placement, target.shared), wanted = effectivePlacement(copied.placement, source.shared);
      for (const key of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) expect(placed[key]).toBeCloseTo(wanted[key], 9);
    }
    target.groups[0].placement = resetGroupPlacement(target, target.groups[0]);
    for (const width of widths(target)) expect(width).toBeCloseTo(fitted / 3);
  });

  it('From selection makes one group of one SVG’s groups after a save, reopen and Reset', async () => {
    const { workspace, face: target } = face();
    addArtwork(target, sized(4000), 'a.svg', 'fill', options);
    addArtwork(target, twoPart(12), 'b.svg', 'fill', options);
    // A resized group resets to the scale its untouched sibling still has.
    target.groups[1].placement.scaleX *= 2;
    const [restored] = (await reopen(workspace)).faces;
    const [, left, right] = restored.groups;
    left.placement = resetGroupPlacement(restored, left);
    expect(left.placement.scaleX).toBeCloseTo(right.placement.scaleX, 6);
    expect(mergeGroups(restored.groups, [left.id, right.id], 'Badge')).toHaveLength(2);

    // Scales a file cannot tell apart are one scale, wherever the difference came from.
    left.placement.scaleX += 1e-9;
    expect(mergeGroups(restored.groups, [left.id, right.id], 'Badge')).toHaveLength(2);
  });

  it('Reset placement restores a resized first SVG after a reopen, and never guesses for a later one', async () => {
    const { workspace, face: target } = pair(20, 600);
    target.shared = fitGroups(target.shared, target.groups, faceBox);
    addArtwork(target, twoPart(4000), 'c.svg', 'fill', options);
    for (const group of [target.groups[0], target.groups[2]]) Object.assign(group.placement, { scaleX: group.placement.scaleX * 2 });
    const [restored] = (await reopen(workspace)).faces;
    expect(resetGroupPlacement(restored, restored.groups[0]).scaleX).toBe(1);
    // Neither group of c.svg is at a known scale, so the untouched one must not move.
    expect(resetGroupPlacement(restored, restored.groups[3]).scaleX).toBe(restored.groups[3].placement.scaleX);
  });

  it('Reset placement for several is what each gets alone, and keeps a drawing of unknown size whole (0051 AC11)', async () => {
    const { workspace, face: target } = pair(20, 600);
    addArtwork(target, twoPart(4000), 'c.svg', 'fill', options);
    const moved = { x: 4, y: -3, rotation: 25 };
    for (const [i, group] of target.groups.entries()) {
      Object.assign(group.placement, moved, { scaleX: group.placement.scaleX * (i + 2), scaleY: group.placement.scaleY * (i + 2) });
    }
    // Every size is known in the session it was added in.
    expect(resetGroupPlacements(target, target.groups)).toEqual(target.groups.map((group) => resetGroupPlacement(target, group)));

    // After a reopen nothing says what size c.svg was added at: its first listed group leads.
    const [restored] = (await reopen(workspace)).faces;
    const [first, , left, right] = restored.groups;
    const alone = [left, right].map((group) => resetGroupPlacement(restored, group));
    expect(alone[0].scaleX).not.toBeCloseTo(alone[1].scaleX, 6);
    expect(resetGroupPlacements(restored, [first, left, right])).toEqual([resetGroupPlacement(restored, first), alone[0], alone[0]]);
    expect(alone[0]).toMatchObject({ x: 0, y: 0, rotation: 0 });
  });

  it.each<[string, string[]]>([
    ['one group', [sized(4000)]],
    ['several colours', [twoPart(4000)]],
    ['several SVGs', [twoPart(12), sized(600)]],
  ])('All groups Reset returns the outlines of %s to those first loaded (#113)', async (_, files) => {
    const outlines = (from: Face) => flattenGroups(from.groups, from.shared).map((group) => group.contours.flat(2));
    const clean = face().face;
    for (const [i, file] of files.entries()) addArtwork(clean, file, `${i}.svg`, 'fill', options);
    const loaded = outlines(clean).map((points) => points.map((value) => expect.closeTo(value, 9)));

    const { workspace, face: target } = face();
    for (const [i, file] of files.entries()) {
      addArtwork(target, file, `${i}.svg`, 'fill', options);
      // A later SVG arrives on a face that All groups has already resized, mirrored, turned and moved.
      Object.assign(target.shared, { scaleX: target.shared.scaleX * 3, scaleY: -target.shared.scaleY * 2, rotation: 30, x: 4 });
    }
    const resetsToLoaded = (from: Face) => {
      resetAllPlacement(from);
      expect(outlines(from)).toEqual(loaded);
    };
    const disturb = (from: Face) => {
      Object.assign(from.groups[0].placement, { x: 3, y: -2, rotation: 35, scaleX: from.groups[0].placement.scaleX * 5 });
    };
    disturb(target);
    resetsToLoaded(target);
    // Again changes nothing.
    resetsToLoaded(target);
    target.shared.rotation = 90;
    resetsToLoaded(target);
    disturb(target);
    resetsToLoaded(target);

    disturb(target);
    target.shared.rotation = -45;
    const [restored] = (await reopen(workspace)).faces;
    resetsToLoaded(restored);
    // A group Reset afterwards resizes nothing.
    expectResetKeepsSize(restored);
  });

  it('All groups Reset keeps the size of a group merged from drawings added at different sizes', () => {
    const { face: target } = pair(20, 600);
    const [small, big] = target.groups;
    target.groups = [{ ...small, objects: [...small.objects, ...big.objects] }];
    target.shared = { ...target.shared, scaleX: target.shared.scaleX * 2, scaleY: target.shared.scaleY * 2, rotation: 30 };
    Object.assign(target.groups[0].placement, { x: 3, rotation: 20 });
    const before = effectivePlacement(target.groups[0].placement, target.shared).scaleX;
    for (let press = 0; press < 2; press++) {
      resetAllPlacement(target);
      expect(effectivePlacement(target.groups[0].placement, target.shared))
        .toMatchObject({ x: 0, y: 0, rotation: 0, scaleX: expect.closeTo(before, 9) });
    }
  });

  it('an unlocked All groups width or height reaches the typed value with a rotated group', () => {
    const { face: target } = pair(20, 600);
    Object.assign(target.groups[1].placement, { rotation: 35, x: 4 });
    Object.assign(target.shared, { rotation: 20, scaleX: -target.shared.scaleX });
    const measure = () => artworkDimensions(target.shared, groupsBox(target.groups, target.shared));
    for (const [axis, key] of [[0, 'width'], [1, 'height'], [0, 'width']] as const) {
      for (const size of [30, 12]) {
        const other = axis === 0 ? target.shared.scaleY : target.shared.scaleX;
        Object.assign(target.shared, sizeGroups(target.shared, target.groups, axis, size, false));
        expect(measure()[key]).toBeCloseTo(size, 6);
        expect(axis === 0 ? target.shared.scaleY : target.shared.scaleX).toBe(other);
      }
    }
    expect(target.shared.scaleX).toBeLessThan(0);
    // The rotated group's height alone is wider than this, whatever scaleX is.
    expect(sizeGroups(target.shared, target.groups, 0, 1, false)).toBeNull();
    Object.assign(target.shared, sizeGroups(target.shared, target.groups, 0, 1, true));
    expect(measure().width).toBeCloseTo(1, 6);
  });
});

describe('apply artwork to another face (0033)', () => {
  it('rebinds a renamed merge, keeps target colour and allows independent edits in either direction', () => {
    const workspace = twoFaces();
    const [source, target] = workspace.faces;
    workspace.activeFaceId = source.id;
    importArtwork(source, blocks, 'pair.svg', 'stroke', options);
    source.groups = mergeGroups(source.groups, source.groups.map((group) => group.id), 'Badge');
    Object.assign(source.groups[0], { depth: 1, direction: 'outward', clearance: 0.2, visible: false, fillRule: 'nonzero', color: '#abcdef' });
    source.groups[0].placement.x = 4;
    source.shared.scaleX = 0.25;
    target.groups[0].color = '#123456';
    const before = snapshot(workspace);
    const { replacement, count } = prepareArtworkCopy(workspace, target.id, undefined, options);
    Object.assign(target, replacement);
    expect(count).toBe(1);
    expect(source).toEqual(before.faces[0]);
    expect(target).toMatchObject({ artworks: [{ text: blocks, name: 'pair.svg', strokeMode: 'stroke' }], shared: source.shared });
    expect(target.groups).toMatchObject([{
      name: 'Badge', color: '#123456', placement: { x: 4 }, depth: 1, direction: 'outward',
      clearance: 0.2, visible: false, fillRule: 'nonzero',
    }]);
    expect(target.groups[0].objects).toEqual(target.objects);
    expect(target.objects[0]).not.toBe(source.objects[0]);
    expect(target.selectedGroupIds).toEqual([target.groups[0].id]);
    expect(target.groups[0].id).not.toBe(source.groups[0].id);

    target.groups[0].placement.x = 10;
    target.groups[0].objects.pop();
    target.shared.scaleX = 3;
    expect(source).toEqual(before.faces[0]);
    source.groups[0].placement.x = 7;
    importArtwork(source, wolf, 'new.svg', 'fill', options);
    expect(target.groups[0].placement.x).toBe(10);
    expect(target.groups[0].objects).toHaveLength(1);
    expect(target.artworks[0].text).toBe(blocks);
    expect(target.shared.scaleX).toBe(3);
    importArtwork(target, blocks, 'another.svg', 'fill', options);
    expect(source.artworks[0].text).toBe(wolf);
  });

  it('reserves target colours by name before assigning spare colours to renamed groups', () => {
    const workspace = twoFaces();
    const [target, source] = workspace.faces;
    importArtwork(source, blocks, 'blocks.svg', 'fill', options);
    source.groups.reverse();
    source.groups[0].name = 'Leaf';
    target.groups[0].color = '#123456';
    target.groups[1].color = '#654321';
    const { replacement } = prepareArtworkCopy(workspace, target.id, undefined, options);
    expect(replacement.groups.map(({ name, color }) => [name, color])).toEqual([
      ['red', '#123456'], ['Leaf', '#654321'],
    ]);
    expect(replacement.groups[1].objects[0]).toBe(replacement.objects[1]);
  });

  it('reports only the groups that took a colour from the target', () => {
    const workspace = twoFaces();
    const [target, source] = workspace.faces;
    importArtwork(source, blocks, 'blocks.svg', 'fill', options);
    importArtwork(target, wolf, 'wolf.svg', 'fill', options);
    // Both source groups share a name, and the second was recoloured away from its SVG fill.
    for (const group of source.groups) group.name = 'Badge';
    source.groups[1].color = '#0000ff';
    const spare = target.groups[0].color;
    const { replacement, recoloured } = prepareArtworkCopy(workspace, target.id, undefined, options);
    // The extra group has no target colour to take, so it keeps the one chosen on the source.
    expect(replacement.groups.map((group) => group.color)).toEqual([spare, '#0000ff']);
    expect(recoloured).toEqual(['Badge']);

    source.groups[0].color = spare;
    expect(prepareArtworkCopy(workspace, target.id, undefined, options).recoloured).toEqual([]);
  });

  it('refuses missing, same and empty targets without changing the workspace', () => {
    const workspace = twoFaces();
    const [target, source] = workspace.faces;
    target.groups = [];
    const before = snapshot(workspace);
    for (const id of ['missing', source.id, target.id]) {
      expect(() => prepareArtworkCopy(workspace, id, 'x', options)).toThrow(/another face|no groups/);
      expect(workspace).toEqual(before);
    }
  });

  it('mirrors a group that has its own angle', () => {
    const workspace = twoFaces();
    const [target, source] = workspace.faces;
    Object.assign(source.shared, { x: 1, y: 2, rotation: 25 });
    Object.assign(source.groups[0].placement, { x: 3, rotation: 30 });
    const outline = (face: typeof source) => flattenGroups(face.groups, face.shared)[0].contours.flat();
    const before = outline(source);
    for (const axis of ['x', 'y'] as const) {
      const after = outline(prepareArtworkCopy(workspace, target.id, axis, options).replacement);
      expect(after).toHaveLength(before.length);
      after.forEach(([u, v], i) => {
        expect(u).toBeCloseTo(axis === 'x' ? -before[i][0] : before[i][0], 6);
        expect(v).toBeCloseTo(axis === 'y' ? -before[i][1] : before[i][1], 6);
      });
    }
    expect(source.groups[0].placement.rotation).toBe(30);
  });

  it.each(['evenodd', 'nonzero'] as const)('round-trips signed scales and exports a through-hole under %s', async (rule) => {
    const workspace = twoFaces();
    const [target, source] = workspace.faces;
    const ring = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
      <path d="M0 0H10V10H0Z M3 3V7H7V3Z"/></svg>`;
    importArtwork(source, ring, 'ring.svg', 'fill', options);
    Object.assign(source.shared, { x: 1, y: 2, scaleX: 1, scaleY: 0.5 });
    source.groups[0].fillRule = rule;
    source.groups[0].name = 'Frame';
    for (const axis of ['x', 'y'] as const) {
      Object.assign(target, prepareArtworkCopy(workspace, target.id, axis, options).replacement);
      const { project } = await parse(await serialize({ model: { name: 'box.stl', bytes: new Uint8Array([1]) }, ...workspace }));
      const restored = restoreWorkspace(project, box, options);
      expect(restored.faces[0].shared).toMatchObject({
        scaleX: axis === 'x' ? -1 : 1, scaleY: axis === 'y' ? -0.5 : 0.5,
      });
      const { bodies } = await generateBodies(box, restored.faces);
      expect(bodies).toHaveLength(2);
      for (const { mesh } of bodies) {
        expect(Math.abs(signedVolume(mesh))).toBeCloseTo((100 - 16) * 0.5 * 0.5, 3);
        const body = solidFromMesh(wasm, mesh);
        try { expect(body.genus()).toBe(1); } finally { body.delete(); }
      }
    }
  });
});

describe('undo and redo', () => {
  it('undoes and redoes a group delete', () => {
    let workspace = twoFaces();
    const history = new History<Workspace>();
    const face = workspace.faces[0];
    history.record(() => snapshot(workspace));
    face.groups = deleteGroup(face.groups, face.groups[0].id);
    expect(names(workspace)[0]).toEqual(['Face 1', ['green']]);

    workspace = history.undo(workspace)!;
    expect(names(workspace)[0]).toEqual(['Face 1', ['red', 'green']]);
    // The restored group still points at the face's own objects.
    expect(workspace.faces[0].objects).toContain(workspace.faces[0].groups[0].objects[0]);
    expect(history.canRedo).toBe(true);

    workspace = history.redo(workspace)!;
    expect(names(workspace)[0]).toEqual(['Face 1', ['green']]);
    expect(history.redo(workspace)).toBeNull();
  });

  it('turns a whole drag into one placement step, and restores it exactly', () => {
    let workspace = twoFaces();
    const history = new History<Workspace>();
    const start = { ...workspace.faces[0].shared };
    for (let move = 0; move < 30; move++) {
      history.record(() => snapshot(workspace), 'drag');
      workspace.faces[0].shared.x += 0.5;
    }
    history.seal();
    history.record(() => snapshot(workspace), 'drag');
    workspace.faces[0].shared.rotation = 90;

    workspace = history.undo(workspace)!;
    expect(workspace.faces[0].shared).toEqual({ ...start, x: start.x + 15 });
    workspace = history.undo(workspace)!;
    expect(workspace.faces[0].shared).toEqual(start);
    expect(history.canUndo).toBe(false);
    // The other face's placement never moved.
    expect(workspace.faces[1].shared.x).toBe(0);
  });

  it('keeps only the newest entries and drops redo after a new edit', () => {
    const history = new History<number>(3);
    for (let value = 0; value < 5; value++) history.record(() => value);
    const seen: number[] = [];
    for (let next = history.undo(5); next !== null; next = history.undo(next)) seen.push(next);
    expect(seen).toEqual([4, 3, 2]);
    expect(history.canRedo).toBe(true);
    history.record(() => 2);
    expect(history.canRedo).toBe(false);
  });
});

describe('merge a filament slot (0038)', () => {
  /** The bundled Logo inlay: one group per fill, on slots 2–7. */
  function logo(): Workspace {
    const workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
    importArtwork(addFace(workspace, selectFace(box, top[0])), readFileSync('public/examples/inlayr-lockup.svg', 'utf8'), 'inlayr-lockup.svg', 'fill', options);
    assignSlots(workspace);
    return workspace;
  }
  const assigned = (workspace: Workspace) => workspace.faces[0].groups.map((group) => group.slot);

  it('AC1 moves the assignments and renumbers only later slots on the Logo inlay', () => {
    const workspace = logo();
    expect(assigned(workspace)).toEqual([2, 3, 4, 5, 6, 7]);
    const before = workspace.slots.map((slot) => ({ ...slot }));
    mergeSlot(workspace, 7, 6);
    expect(assigned(workspace)).toEqual([2, 3, 4, 5, 6, 6]);
    expect(workspace.slots).toEqual(before.slice(0, 6));

    const other = logo();
    mergeSlot(other, 3, 2);
    expect(assigned(other)).toEqual([2, 2, 3, 4, 5, 6]);
    expect(other.slots).toEqual([...before.slice(0, 2), ...before.slice(3).map(({ color }, i) => ({ color, name: `Filament ${i + 3}` }))]);
  });

  it('keeps typed names, renumbers default ones and returns the target\'s new number', () => {
    const workspace = logo();
    workspace.slots[4].name = 'Ocean';
    expect(mergeSlot(workspace, 2, 5)).toBe(4);
    expect(workspace.slots.map((slot) => slot.name)).toEqual(['Filament 1', 'Filament 2', 'Filament 3', 'Ocean', 'Filament 5', 'Filament 6']);
  });

  it('never changes a typed Filament N, on project open or when its number moves', async () => {
    const workspace = logo();
    workspace.slots[1].name = 'Filament 3';
    workspace.slots[4].name = 'Filament 3';
    const names = workspace.slots.map((slot) => slot.name);
    const model = { name: 'box.stl', bytes: new Uint8Array([1]) };
    const restored = restoreWorkspace((await parse(await serialize({ model, ...workspace }))).project, box, options);
    expect(restored.slots.map((slot) => slot.name)).toEqual(names);
    expect(assigned(restored)).toEqual(assigned(workspace));
    mergeSlot(restored, 3, 4);
    expect(restored.slots.map((slot) => slot.name)).toEqual(['Filament 1', 'Filament 3', 'Filament 3', 'Filament 3', 'Filament 5', 'Filament 6']);
  });

  it('names the slots By fill colour creates for their numbers, through merge and Undo, and leaves typed names', () => {
    const workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
    const face = addFace(workspace, selectFace(box, top[0]));
    importArtwork(face, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 2"><g id="mark">
      <rect width="4" height="2" fill="#ff0000"/><rect x="4" width="2" height="2" fill="#00ff00"/><rect x="6" width="2" height="2" fill="#0000ff"/>
    </g></svg>`, 'mark.svg', 'fill', options);
    assignSlots(workspace);
    // A later slot's default name, typed.
    workspace.slots[1].name = 'Filament 4';
    face.groups = regroupObjects(face, groupsByColor);
    assignSlots(workspace);
    const names = () => workspace.slots.map((slot) => slot.name);
    const split = ['Filament 1', 'Filament 4', 'Filament 3', 'Filament 4'];
    expect(face.groups.map((group) => group.slot)).toEqual([2, 3, 4]);
    expect(names()).toEqual(split);

    const history = new History<Workspace>();
    history.record(() => snapshot(workspace));
    expect(mergeSlot(workspace, 3, 2)).toBe(2);
    expect(names()).toEqual(['Filament 1', 'Filament 4', 'Filament 3']);
    expect(workspace.slots[2].color).toBe('#0000ff');
    const restored = history.undo(workspace)!;
    expect(restored.slots.map((slot) => slot.name)).toEqual(split);
    expect(restored.faces[0].groups.map((group) => group.slot)).toEqual([2, 3, 4]);

    // A new colour does not take over the typed spool, though nothing else uses it.
    const [red] = face.groups = regroupObjects(face, groupsByColor);
    assignSlots(workspace);
    red.slot = 2;
    applyColor(workspace, [red], 'fill', '#123456', () => {});
    expect(workspace.slots[1]).toEqual({ color: '#ff0000', name: 'Filament 4' });
    expect(workspace.slots[red.slot! - 1].color).toBe('#123456');
    // Nor is the last slot dropped when a choice strands it, while its name is typed.
    const last = red.slot!;
    workspace.slots[last - 1].name = 'Filament 2';
    applyColor(workspace, [red], 'fill', '#ff0000', () => {});
    expect(red.slot).toBe(2);
    expect(workspace.slots[last - 1]).toEqual({ color: '#123456', name: 'Filament 2' });
  });

  it('AC3 names and moves fills, base layers, outlines, hidden and excluded groups on every face', () => {
    const workspace = twoFaces();
    const [first, second] = workspace.faces;
    const [yellow, frame] = first.groups;
    const [star] = second.groups;
    const moon = createGroup('moon', [], '#000080');
    second.groups.push(moon);
    Object.assign(yellow, { name: 'Yellow', slot: 3, underprint: [{ ...defaultUnderLayer(), slot: 3 }] });
    Object.assign(frame, { name: 'Frame', slot: 2, outline: { ...defaultOutline(), slot: 3 } });
    Object.assign(star, { name: 'Star', slot: 3, visible: false });
    Object.assign(moon, { slot: 3, depth: 0 });
    workspace.slots = sourcePalette().slots.concat(['#111111', '#222222', '#333333'].map((color, i) => ({ color, name: `Filament ${i + 2}` })));

    expect(slotBodies(workspace.faces, 3)).toEqual([
      'Face 1: Yellow', 'Face 1: Yellow base 1', 'Face 1: Frame outline', 'Face 2: Star (hidden)', 'Face 2: moon (excluded)',
    ]);
    const stays = workspace.slots[frame.slot! - 1];
    mergeSlot(workspace, 3, 4);
    expect([yellow.slot, yellow.underprint[0].slot, frame.outline!.slot, star.slot, moon.slot]).toEqual(Array(5).fill(3));
    expect(workspace.slots[frame.slot! - 1]).toBe(stays);
    expect(workspace.slots.map((slot) => slot.color).slice(1)).toEqual(['#111111', '#333333']);
    expect(slotBodies(workspace.faces, 3)).toHaveLength(5);
  });

  it('AC5/AC6 keeps the source on its filament, and one Undo and Redo restore the whole state', () => {
    const workspace = logo();
    workspace.sourceSlot = 4;
    workspace.slots[1] = { color: '#113355', name: 'Ocean' };
    workspace.faces[0].groups[0].outline = { ...defaultOutline(), slot: 7 };
    const source = workspace.slots[3];
    const original = snapshot(workspace);
    const history = new History<Workspace>();
    history.record(() => snapshot(workspace));
    mergeSlot(workspace, 2, 5);
    expect(workspace.sourceSlot).toBe(3);
    expect(workspace.slots[workspace.sourceSlot - 1]).toBe(source);
    const merged = snapshot(workspace);
    const undone = history.undo(workspace)!;
    expect(undone).toEqual(original);
    expect(history.redo(undone)).toEqual(merged);
  });

  it('AC10 leaves artwork colours alone and exports the target slot colour', async () => {
    const workspace = twoFaces();
    const [red, green] = workspace.faces[0].groups;
    red.underprint = [defaultUnderLayer()];
    green.outline = defaultOutline();
    assignSlots(workspace);
    const colours = () => [red.color, green.color, red.underprint[0].color, green.outline!.color];
    const before = colours();
    mergeSlot(workspace, green.slot!, red.slot!);
    expect(colours()).toEqual(before);
    const { bodies } = await generateBodies(box, workspace.faces, workspace.slots);
    const color = (name: string) => bodies.find((body) => body.name === name)!.color;
    expect(color('Face 1: green')).toBe(color('Face 1: red'));
    expect(color('Face 1: green')).toBe(workspace.slots[red.slot! - 1].color);
  });
});
