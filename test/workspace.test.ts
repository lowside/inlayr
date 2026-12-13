import { describe, expect, it } from 'vitest';
import createManifold from 'manifold-3d';
import { JSDOM } from 'jsdom';
import { selectFace } from '../src/core/faces';
import { cutPockets } from '../src/core/geometry';
import { deleteGroup } from '../src/core/groups';
import { History } from '../src/core/history';
import { signedVolume } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';
import { parse, serialize } from '../src/core/project';
import {
  activeFace, addFace, faceAt, generateBodies, importArtwork, removeFace, restoreWorkspace, snapshot,
} from '../src/core/workspace';
import type { Workspace } from '../src/core/workspace';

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
  const workspace: Workspace = { faces: [], activeFaceId: null };
  importArtwork(addFace(workspace, selectFace(box, top[0])), blocks, 'blocks.svg', 'fill', options);
  importArtwork(addFace(workspace, selectFace(box, bottom[0])), wolf, 'wolf.svg', 'fill', options);
  return workspace;
}

const names = (workspace: Workspace) => workspace.faces.map((face) => [face.label, face.groups.map((group) => group.name)]);

describe('multi-face workspace', () => {
  it('keeps each face its own SVG, groups and fitted placement', () => {
    const workspace = twoFaces();
    expect(names(workspace)).toEqual([['Face 1', ['red', 'green']], ['Face 2', ['wolf']]]);
    const [first, second] = workspace.faces;
    expect([first.svgName, second.svgName]).toEqual(['blocks.svg', 'wolf.svg']);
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
    expect(workspace).toEqual({ faces: [], activeFaceId: null });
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
    const pocketed = await cutPockets(box, generated.inserts);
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
