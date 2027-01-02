/** Editing a placed text in place (spec 0049). */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import createManifold from 'manifold-3d';
import { selectFace } from '../src/core/faces';
import { sourcePalette } from '../src/core/filaments';
import { effectivePlacement, localBounds, placeContour } from '../src/core/groups';
import type { Group } from '../src/core/groups';
import type { MeshData } from '../src/core/mesh';
import { kernelReady } from '../src/core/geometry';
import { parse, serialize } from '../src/core/project';
import { BUNDLED_FONT_ID, fontIdOf, loadFont, renderText } from '../src/core/text';
import type { TextFont, TextParams } from '../src/core/text';
import { addFace, addText, editText, restoreWorkspace, snapshot, textOfGroup, textRunsOffFace } from '../src/core/workspace';
import type { FaceWork, Workspace } from '../src/core/workspace';

const wasm = await createManifold();
wasm.setup();
await kernelReady;

function meshOf(solid: InstanceType<typeof wasm.Manifold>): MeshData {
  const raw = solid.getMesh();
  return { vertProperties: new Float32Array(raw.vertProperties), triVerts: new Uint32Array(raw.triVerts) };
}

/** First triangle of the z = 0 top face. */
function topTriangle(mesh: MeshData): number {
  const p = mesh.vertProperties, t = mesh.triVerts;
  for (let i = 0; i < t.length / 3; i++) {
    const [a, b, c] = [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]].map((v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
    if ([a, b, c].some((v) => Math.abs(v[2]) > 1e-6)) continue;
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) return i;
  }
  throw new Error('no top face');
}

const slab = wasm.Manifold.cube([80, 40, 10], true).translate([0, 0, -5]);
const box = meshOf(slab);
const holed = meshOf(slab.subtract(wasm.Manifold.cylinder(30, 4, 4, 32, true)));

const bundled = loadFont(new Uint8Array(readFileSync('src/assets/fonts/AtkinsonHyperlegible-Bold.ttf')), BUNDLED_FONT_ID, false);
const fonts = (id: string) => (id === bundled.id ? bundled : undefined);

const params = (text: string, over: Partial<TextParams> = {}): TextParams => ({
  text, fontId: BUNDLED_FONT_ID, size: 6, spacing: 0, align: 'center', ...over,
});

function workspaceWith(mesh = box): { workspace: Workspace; face: FaceWork } {
  const workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
  return { workspace, face: addFace(workspace, selectFace(mesh, topTriangle(mesh))) };
}

/** Where a point of the text's own frame lands on the face. */
function onFace(face: FaceWork, group: Group, point: [number, number]): [number, number] {
  return placeContour([point], effectivePlacement(group.placement, face.shared))[0] as [number, number];
}

/** The aligned edge and first baseline of a group's text, on the face. */
function anchorOnFace(face: FaceWork, group: Group): [number, number] {
  const text = textOfGroup(face, group);
  if (!text || typeof text === 'string') throw new Error(String(text));
  const { min, max } = localBounds(group);
  const x = text.params.align === 'left' ? min[0] : text.params.align === 'right' ? max[0] : (min[0] + max[0]) / 2;
  return onFace(face, group, [x, renderText(bundled, text.params).baseline]);
}

describe('editText', () => {
  it('replaces the letters in place and keeps the group', () => {
    const { face } = workspaceWith();
    const first = addText(face, bundled, params('AB')).group;
    const { group } = addText(face, bundled, params('CD'));
    const last = addText(face, bundled, params('EF')).group;
    Object.assign(group, { color: '#ff0000', slot: 2, depth: 0.8, clearance: 0.1, visible: false, outline: { width: 0.4, edges: 'outer', color: '#ffffff' } });
    group.underprint = [{ thickness: 0.4, color: '#ffffff' }];
    Object.assign(group.placement, { x: 3, y: -4, rotation: 30, scaleX: 1.5, scaleY: 1.5 });
    const { objects: _objects, name: _name, placement, ...kept } = group;

    const edited = editText(face, group.id, fonts, params('Gary', { size: 7, spacing: 0.5 })).group;

    const { objects, name, placement: next, ...after } = edited;
    expect(after).toEqual(kept);
    expect(name).toBe('Gary');
    expect([next.rotation, next.scaleX, next.scaleY]).toEqual([placement.rotation, placement.scaleX, placement.scaleY]);
    expect(objects.map((object) => object.name)).toEqual(['G', 'a', 'r', 'y']);
    expect(face.groups.map((entry) => entry.id)).toEqual([first.id, group.id, last.id]);
    expect(face.objects).toEqual([...first.objects, ...objects, ...last.objects]);
    expect(face.texts.map((entry) => entry.params.text)).toEqual(['AB', 'Gary', 'EF']);
  });

  it.each(['left', 'center', 'right'] as const)('keeps the aligned edge and first baseline: %s', (align) => {
    const { face } = workspaceWith();
    face.shared = { x: 2, y: 1, rotation: 15, scaleX: 2, scaleY: 1.25 };
    const { group } = addText(face, bundled, params('MO', { align }));
    Object.assign(group.placement, { x: 4, y: 2, rotation: 40, scaleX: 0.8, scaleY: 0.5 });
    const before = anchorOnFace(face, group);

    // Longer, with a descender and a second line, and larger.
    const edited = editText(face, group.id, fonts, params('Morgany\nJones', { align, size: 9 })).group;

    const after = anchorOnFace(face, edited);
    expect(after[0]).toBeCloseTo(before[0], 2);
    expect(after[1]).toBeCloseTo(before[1], 2);
  });

  it('keeps a name the user chose', () => {
    const { face } = workspaceWith();
    const { group } = addText(face, bundled, params('AB'));
    group.name = 'Badge';
    expect(editText(face, group.id, fonts, params('CD')).group.name).toBe('Badge');
  });

  it('refuses merged and split letters', () => {
    const { face } = workspaceWith();
    const one = addText(face, bundled, params('AB')).group;
    const two = addText(face, bundled, params('CD')).group;
    two.objects = [...two.objects, one.objects[1]];
    one.objects = [one.objects[0]];
    expect(textOfGroup(face, two)).toMatch(/merged/);
    expect(textOfGroup(face, one)).toMatch(/another group or deleted/);
    expect(() => editText(face, one.id, fonts, params('XY'))).toThrow(/another group or deleted/);
    expect(face.texts.map((entry) => entry.params.text)).toEqual(['AB', 'CD']);
  });

  it('leaves the text alone when the edit fails', () => {
    const { face } = workspaceWith();
    const { group } = addText(face, bundled, params('AB'));
    const { objects, texts, groups } = face;
    expect(() => editText(face, group.id, fonts, params('   '))).toThrow('Type some text first');
    expect(() => editText(face, group.id, fonts, params('AB', { size: NaN }))).toThrow('Text size');
    expect(() => editText(face, group.id, () => undefined, params('CD'))).toThrow('not loaded');
    expect(face.objects).toBe(objects);
    expect(face.texts).toBe(texts);
    expect(face.groups).toBe(groups);
  });

  it('keeps the earlier snapshot for undo', () => {
    const { workspace, face } = workspaceWith();
    const { group } = addText(face, bundled, params('AB'));
    const before = snapshot(workspace).faces[0];
    editText(face, group.id, fonts, params('LONGER'));
    expect(before.texts[0].params.text).toBe('AB');
    expect(before.groups[0].name).toBe('AB');
    expect(before.groups[0].objects).toEqual(before.texts[0].objects);
    expect(before.objects).toEqual(before.texts[0].objects);
    expect(textOfGroup(before, before.groups[0])).toBe(before.texts[0]);
  });

  async function reopen(workspace: Workspace, font: TextFont, version?: number): Promise<FaceWork> {
    const saved: { version: number } = JSON.parse(await serialize({
      model: { name: 'box.stl', bytes: new Uint8Array([1]) }, ...workspace,
      fonts: font.bytes ? [{ id: font.id, name: font.name, bytes: font.bytes }] : [],
    }));
    if (version) saved.version = version;
    const { project, fonts: embedded } = await parse(JSON.stringify(saved));
    const loaded = new Map(embedded.map((entry) => [entry.id, loadFont(entry.bytes, entry.id, true)]));
    return restoreWorkspace(project, box, { fonts: (id) => loaded.get(id) ?? fonts(id) }).faces[0];
  }

  it('saves and reopens an edit in a loaded font', async () => {
    const bytes = new Uint8Array(readFileSync('src/assets/fonts/AtkinsonHyperlegible-Bold.ttf'));
    const own = loadFont(bytes, await fontIdOf(bytes), true);
    const lookup = (id: string) => (id === own.id ? own : fonts(id));
    const { workspace, face } = workspaceWith();
    const { group } = addText(face, bundled, params('AB'));
    const edited = editText(face, group.id, lookup, params('Gary', { fontId: own.id, align: 'left' })).group;

    const reopened = await reopen(workspace, own);
    expect(reopened.texts[0].params).toEqual(params('Gary', { fontId: own.id, align: 'left' }));
    expect(reopened.groups[0].placement.x).toBeCloseTo(edited.placement.x, 5);
    expect(reopened.groups[0].placement.y).toBeCloseTo(edited.placement.y, 5);
    expect(reopened.groups[0].objects).toEqual(reopened.texts[0].objects);
  });

  it('edits a text from an older project', async () => {
    const { workspace, face } = workspaceWith();
    addText(face, bundled, params('AB'));
    const reopened = await reopen(workspace, bundled, 13);
    const before = anchorOnFace(reopened, reopened.groups[0]);
    const edited = editText(reopened, reopened.groups[0].id, fonts, params('Gary')).group;
    expect(edited.name).toBe('Gary');
    expect(anchorOnFace(reopened, edited)[0]).toBeCloseTo(before[0], 2);
  });

  it('leaves a copy on another face alone', () => {
    const { workspace, face } = workspaceWith();
    const other = addFace(workspace, selectFace(box, topTriangle(box)));
    const { group } = addText(face, bundled, params('AB'));
    addText(other, bundled, params('AB'));
    const { objects, texts, groups } = other;
    editText(face, group.id, fonts, params('CD'));
    expect([other.objects, other.texts, other.groups]).toEqual([objects, texts, groups]);
    expect(other.texts[0].params.text).toBe('AB');
  });

  it('reports letters that leave the face', () => {
    const { face } = workspaceWith();
    const { group } = addText(face, bundled, params('AB'));
    expect(textRunsOffFace(box, face, group)).toBe(false);
    expect(textRunsOffFace(box, face, editText(face, group.id, fonts, params('A VERY LONG NAME INDEED')).group)).toBe(true);

    const pierced = workspaceWith(holed).face;
    const name = addText(pierced, bundled, params('MORGAN')).group;
    expect(textRunsOffFace(holed, pierced, name)).toBe(true);
    name.placement.y += 10;
    expect(textRunsOffFace(holed, pierced, name)).toBe(false);
  });
});
