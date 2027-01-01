import { describe, expect, it } from 'vitest';
import createManifold from 'manifold-3d';
import { JSDOM } from 'jsdom';
import { edgeCounts, previewArtwork, solidFromMesh } from '../src/core/geometry';
import type { Frame } from '../src/core/geometry';
import { parseArtwork } from '../src/core/svg-artwork';
import { centerArtwork, flattenGroups, groupsFromSvg } from '../src/core/groups';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { selectFace } from '../src/core/faces';
import { assignSlots, mergeSlot, printSlot, sourcePalette } from '../src/core/filaments';
import { addFace, generateBodies, importArtwork } from '../src/core/workspace';
import type { Workspace } from '../src/core/workspace';
import { write3mf, writeFilament3mf, parse3mf } from '../src/core/threemf';
import { child, children, findByLocalName, parseXml } from '../src/core/xml';
import type { XNode } from '../src/core/xml';
import { signedVolume } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';

const wasm = await createManifold();
wasm.setup();
const box = wasm.Manifold.cube([20, 20, 10], true).translate([0, 0, -5]);
const toMesh = (solid: typeof box): MeshData => {
  const mesh = solid.getMesh();
  return { vertProperties: new Float32Array(mesh.vertProperties), triVerts: new Uint32Array(mesh.triVerts) };
};
const frame: Frame = { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1] };
import { FACE as face } from './fixtures';
const dom = new JSDOM('<!doctype html><html></html>');

/** A 10x10 red block in layer1 and a 10x10 green block in layer2, both centred. */
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
  <g id="layer1"><rect id="red" x="-5" y="-5" width="10" height="10" fill="#ff0000"/></g>
  <g id="layer2"><rect id="green" x="-5" y="-5" width="10" height="10" fill="#00ff00"/></g>
</svg>`;

/** The app recentres imported artwork on the face origin; tests do the same. */
function imported(text = svg) {
  const parsed = parseArtwork(text, { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser });
  centerArtwork(parsed.objects);
  return groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));
}

describe('group export and preview', () => {
  it('previews only the part of a group inside the face and reports the rest as outside', () => {
    const group = imported()[0];
    // An outward group: the piece cut away hangs off the face *and* off the part,
    // so it survives as real mesh. (An inward group's off-face remainder lies
    // outside the material, so intersecting it leaves nothing to report.)
    group.depth = 0.5;
    group.objects[0].contours = [group.objects[0].contours[0].map(([x, y]): [number, number] => [x + 8, y])];
    group.objects[0].regions = [group.objects[0].contours];
    const [flat] = flattenGroups([group]);
    const result = previewArtwork(wasm, solidFromMesh(wasm, toMesh(box)), frame, face, flat);
    expect(result).not.toBeNull();
    // Shifted 8 mm right, the 10 mm block keeps 7 mm of its width inside the face.
    expect(Math.abs(signedVolume(result!.mesh))).toBeCloseTo(7 * 10 * Math.abs(group.depth), 1);
    expect(signedVolume(result!.outside)).not.toBe(0);
    expect(edgeCounts(result!.mesh).nonManifold).toBe(0);
  });

  it('exports one body per group with the group colour and depth', async () => {
    const [first, second] = imported();
    first.depth = 2;
    // Negative depth is inward; the sign carries the direction now.
    second.depth = -4;
    const meshes = flattenGroups([first, second]).map((group) =>
      previewArtwork(wasm, solidFromMesh(wasm, toMesh(box)), frame, face, group)!.mesh);
    const bodies = [
      { name: 'source', color: '#ffffff', mesh: toMesh(box) },
      ...meshes.map((mesh, index) => ({ name: [first, second][index].name, color: [first, second][index].color, mesh })),
    ];
    const restored = parse3mf(write3mf(bodies).buffer as ArrayBuffer);
    expect(restored.map((body) => body.name)).toEqual(['source', 'layer1', 'layer2']);
    expect(restored.map((body) => body.color)).toEqual(['#ffffff', '#ff0000', '#00ff00']);
  });

  it('lists a group’s insert, then its base layers, before the next group (spec 0025 AC9)', () => {
    const [first, second] = imported();
    first.depth = -1;
    first.name = 'A';
    second.name = 'B';
    first.underprint = [
      { thickness: 0.4, color: '#ffffff' },
      { thickness: 0.4, color: '#e8e8e8' },
    ];
    const flat = flattenGroups([first, second]);
    expect(flat.map((entry) => [entry.name, entry.layer, entry.color])).toEqual([
      ['A', 0, '#ff0000'], ['A', 1, '#ffffff'], ['A', 2, '#e8e8e8'], ['B', 0, '#00ff00'],
    ]);
    // Nearest the insert first: each band's offset is the one above it, plus its length.
    expect(flat.slice(0, 3).map((entry) => entry.offset)).toEqual([0, 1, 1.4]);
  });

  it('leaves hidden and zero-depth groups out of the exported body list', () => {
    const [first, second] = imported();
    second.visible = false;
    const flat = flattenGroups([first, second]);
    expect(flat).toHaveLength(1);
    const bodies = flat.map((group) => ({ name: group.name, color: group.color, mesh: toMesh(box) }));
    expect(parse3mf(write3mf(bodies).buffer as ArrayBuffer).map((body) => body.name)).toEqual(['layer1']);
  });

  it('keeps a nested group from also exporting its parent body', () => {
    const list = imported(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
      <g id="outer"><rect id="a" x="-5" y="-5" width="4" height="4" fill="#ff0000"/>
      <g id="inner"><rect id="b" x="2" y="2" width="4" height="4" fill="#0000ff"/></g></g></svg>`);
    expect(list.map((group) => [group.name, group.objects.map((object) => object.name)])).toEqual([
      ['outer', ['a']], ['inner', ['b']],
    ]);
  });
});

describe('explicit filament materials (spec 0009)', () => {
  const mesh = toMesh(box);
  const slots = [
    { name: 'Unused', color: '#ff0000' },
    { name: 'Red & gold', color: '#ff0000' },
    { name: 'Blue', color: '#0000ff' },
    { name: 'Grey', color: '#aab5c4' },
  ];
  const bodies = [
    { mesh, name: 'Model', slot: 4, color: '#aaaaaa' },
    { mesh, name: 'Border', slot: 3, color: '#000000' },
    { mesh, name: 'Left: <Skin>', slot: 2, color: '#ffffff' },
    { mesh, name: 'Right: Skin', slot: 2, color: '#00ff00' },
    { mesh: { ...mesh, triVerts: new Uint32Array() }, name: 'Empty', slot: 1, color: '#ff0000' },
  ];

  function inspect(bytes: Uint8Array) {
    const files = unzipSync(bytes);
    const xml = strFromU8(files['3D/3dmodel.model']);
    const resources = findByLocalName(parseXml(xml), 'resources')!;
    const bases = children(child(resources, 'basematerials')!, 'base').map((base) => base.attrs);
    const groups = children(resources, 'colorgroup').map((group) => [group.attrs.id, ...children(group, 'color').map((color) => color.attrs.color)]);
    return { files, xml, bases, groups, objects: children(resources, 'object') };
  }

  /** Per object, the distinct material references of its triangles. */
  const triangleMaterials = (objects: XNode[]) => objects.map((object) => {
    const faces = children(findByLocalName(object, 'triangles')!, 'triangle');
    expect(faces).toHaveLength(mesh.triVerts.length / 3);
    return [...new Set(faces.map(({ attrs }) => `${attrs.pid}/${attrs.p1}`))];
  });

  it('indexes used slots, not artwork colours, and keeps the source first and inserts in the order given', () => {
    const { bytes, legend, warnings } = writeFilament3mf(bodies, slots);
    const { bases, groups, objects, xml, files } = inspect(bytes);
    expect(bases).toEqual([
      { name: 'Filament 2 · Red & gold', displaycolor: '#FF0000FF' },
      { name: 'Filament 3 · Blue', displaycolor: '#0000FFFF' },
      { name: 'Filament 4 · Grey', displaycolor: '#AAB5C4FF' },
    ]);
    expect(objects.map(({ attrs }) => [attrs.name, attrs.pid, attrs.pindex])).toEqual([
      ['Model', '9', '0'], ['Border', '8', '0'], ['Left: <Skin>', '7', '0'], ['Right: Skin', '7', '0'],
    ]);
    // OrcaSlicer counts the groups, so unused slot 1 keeps its place, and reads only the `m:` prefix.
    expect(groups).toEqual([['6', '#FF0000FF'], ['7', '#FF0000FF'], ['8', '#0000FFFF'], ['9', '#AAB5C4FF']]);
    expect(xml.match(/<m:colorgroup id="\d+">\s*<m:color /g)).toHaveLength(4);
    // AC3: source body is "Model"; AC4: custom slot names still shown in parens.
    expect(legend).toBe('Filament 2 (Red & gold): Left: <Skin>, Right: Skin · #ff0000. Filament 3 (Blue): Border · #0000ff. Filament 4 (Grey): Model · #aab5c4.');
    expect(xml).toContain(`<metadata name="Description">${legend.replace('&', '&amp;').replace('<Skin>', '&lt;Skin&gt;')}</metadata>`);
    expect(warnings).toEqual([]);
    expect(files['Metadata/model_settings.config']).toBeUndefined();
    // Readers without the colour group extension find the base material on the triangles.
    expect(triangleMaterials(objects)).toEqual([['1/2'], ['1/1'], ['1/0'], ['1/0']]);
    expect(parse3mf(bytes.buffer as ArrayBuffer).map(({ name, color }) => [name, color])).toEqual([
      ['Model', '#aab5c4'], ['Border', '#0000ff'], ['Left: <Skin>', '#ff0000'], ['Right: Skin', '#ff0000'],
    ]);
    expect(writeFilament3mf(bodies, slots).bytes).toEqual(bytes);
  });

  it('reads the same bodies and colours from an export that has only base materials', () => {
    const { bytes } = writeFilament3mf(bodies, slots);
    const { files, xml } = inspect(bytes);
    // Every release before this one wrote the index of the base material on the object.
    const older = xml.replace(/ *<m:colorgroup[\s\S]*?<\/m:colorgroup>\n/g, '')
      .replace(/ pid="1" p1="\d+"/g, '')
      .replace(/pid="(\d+)" pindex="0"/g, (_, pid) => `pid="1" pindex="${Number(pid) - 7}"`);
    expect(older).not.toMatch(/<m:| p1=/);
    const parsed = parse3mf(zipSync({ ...files, '3D/3dmodel.model': strToU8(older) }).buffer as ArrayBuffer);
    expect(parsed).toEqual(parse3mf(bytes.buffer as ArrayBuffer));
  });

  it('omits (name) in the legend when the slot name is the default "Filament N" (AC4, spec 0045)', () => {
    const defaultSlots = [{ name: 'Filament 1', color: '#ff0000' }, { name: 'Custom', color: '#0000ff' }];
    const defaultBodies = [
      { mesh, name: 'Model', slot: 1, color: '#ff0000' },
      { mesh, name: 'A', slot: 2, color: '#0000ff' },
    ];
    const { bytes, legend } = writeFilament3mf(defaultBodies, defaultSlots);
    // Default name: no parens. Custom name: parens retained.
    expect(legend).toBe('Filament 1: Model · #ff0000. Filament 2 (Custom): A · #0000ff.');
    // The file says the same as the screen: object names and Description.
    const xml = strFromU8(unzipSync(bytes)['3D/3dmodel.model']);
    expect([...xml.matchAll(/<object[^>]*name="([^"]*)"/g)].map((match) => match[1])).toEqual(['Model', 'A']);
    expect(xml).toContain(`<metadata name="Description">${legend}</metadata>`);
  });

  it('retains the legacy colour set with default assignments seeded from a custom source colour', () => {
    const defaults = [
      { mesh, name: 'Model', color: '#123456', slot: 1 },
      { mesh, name: 'A', color: '#ff0000', slot: 2 },
      { mesh, name: 'B', color: '#ff0000', slot: 2 },
    ];
    const legacy = inspect(write3mf(defaults));
    const assigned = inspect(writeFilament3mf(defaults, defaults.slice(0, 2)).bytes);
    expect(assigned.bases.map((b) => b.displaycolor)).toEqual(legacy.bases.map((b) => b.displaycolor));
    expect(legacy.bases.map((b) => b.name)).toEqual(['color_0', 'color_1']);
    expect(legacy.xml).not.toContain('Description');
    for (const { objects } of [legacy, assigned]) expect(triangleMaterials(objects)).toEqual([['1/0'], ['1/1'], ['1/1']]);
  });

  it.each([['#ff0000', true], ['#ff001f', true], ['#ff0020', false], ['#ff1818', false]] as const)(
    'keeps distinct slots and warns only below RGB distance 32: %s versus red', (color, warn) => {
      const { bytes, warnings } = writeFilament3mf(bodies, slots.map((s, i) => i === 2 ? { ...s, color } : s));
      const { bases, objects } = inspect(bytes);
      expect(bases.map((b) => b.displaycolor)).toEqual(['#FF0000FF', `${color.toUpperCase()}FF`, '#AAB5C4FF']);
      expect(objects.map((o) => o.attrs.pid)).toEqual(['9', '8', '7', '7']);
      expect(warnings).toEqual(warn ? [expect.stringMatching(/Filament 2 and Filament 3/)] : []);
    },
  );

  it('isolates private one-based extruders in a separate probe', () => {
    const { files, xml } = inspect(writeFilament3mf(bodies, slots, 'extruders').bytes);
    expect(xml).toBe(inspect(writeFilament3mf(bodies, slots).bytes).xml);
    expect(xml).toContain('<metadata name="Title">inlayr</metadata>');
    expect(xml).toContain('<metadata name="Application">inlayr</metadata>');
    const config = child(parseXml(strFromU8(files['Metadata/model_settings.config'])), 'config')!;
    expect(children(config, 'object').map((o) => {
      const { key, value } = child(o, 'metadata')!.attrs;
      return [o.attrs.id, key, value];
    })).toEqual([['2', 'extruder', '4'], ['3', 'extruder', '3'], ['4', 'extruder', '2'], ['5', 'extruder', '2']]);
  });
});

describe('draft preview', () => {
  it('skips the face clip and the model boolean, returning the plain extrusion', () => {
    const group = imported()[0];
    const flat = flattenGroups([group])[0];
    const draft = previewArtwork(wasm, solidFromMesh(wasm, toMesh(box)), frame, face, flat, { draft: true });
    const exact = previewArtwork(wasm, solidFromMesh(wasm, toMesh(box)), frame, face, flat);
    expect(draft).not.toBeNull();
    expect(exact).not.toBeNull();
    // Draft keeps the whole 10x10x1 extrusion even where it misses the face.
    expect(Math.abs(signedVolume(draft!.mesh))).toBeCloseTo(10 * 10 * Math.abs(group.depth), 1);
    expect(draft!.outside.triVerts.length).toBe(0);
    expect(Math.abs(signedVolume(exact!.mesh))).toBeLessThanOrEqual(Math.abs(signedVolume(draft!.mesh)));
  });

  it('draws artwork well outside the face in draft mode', () => {
    const group = imported()[0];
    group.placement.x = 500;
    const flat = flattenGroups([group])[0];
    const draft = previewArtwork(wasm, solidFromMesh(wasm, toMesh(box)), frame, face, flat, { draft: true });
    const exact = previewArtwork(wasm, solidFromMesh(wasm, toMesh(box)), frame, face, flat);
    expect(draft).not.toBeNull();
    expect(Math.abs(signedVolume(draft!.mesh))).toBeCloseTo(10 * 10 * Math.abs(group.depth), 1);
    expect(exact).toBeNull();
  });
});

it('changes only materials and order when a slot is merged away (spec 0038 AC2)', async () => {
  const workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
  const p = box.getMesh();
  const mesh = toMesh(box);
  // The first triangle of the box top: all three vertices at z = 0.
  const top = Array.from({ length: p.triVerts.length / 3 }, (_, i) => i)
    .find((i) => [0, 1, 2].every((k) => mesh.vertProperties[mesh.triVerts[i * 3 + k] * 3 + 2] === 0))!;
  importArtwork(addFace(workspace, selectFace(mesh, top)), readFileSync('public/examples/inlayr-lockup.svg', 'utf8'),
    'inlayr-lockup.svg', 'fill', { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser });
  assignSlots(workspace);

  const exported = async () => {
    const { inserts, bodies } = await generateBodies(mesh, workspace.faces, workspace.slots);
    const { bytes } = writeFilament3mf(inserts.map(({ art }, i) => ({ ...bodies[i], slot: printSlot(art) })), workspace.slots);
    const resources = findByLocalName(parseXml(strFromU8(unzipSync(bytes)['3D/3dmodel.model'])), 'resources')!;
    const objects = children(resources, 'object').map((object) => ({
      name: object.attrs.name,
      pid: object.attrs.pid,
      geometry: [
        children(findByLocalName(object, 'vertices')!, 'vertex').map(({ attrs }) => attrs),
        children(findByLocalName(object, 'triangles')!, 'triangle').map(({ attrs: { v1, v2, v3 } }) => [v1, v2, v3]),
      ],
    }));
    return { bases: children(child(resources, 'basematerials')!, 'base').length, objects };
  };
  const before = await exported();
  const [sixth, seventh] = workspace.faces[0].groups.slice(-2);
  mergeSlot(workspace, 7, 6);
  const after = await exported();

  expect(before.objects).toHaveLength(6);
  const byName = (objects: typeof before.objects) => Object.fromEntries(objects.map(({ name, geometry }) => [name, geometry]));
  expect(byName(after.objects)).toEqual(byName(before.objects));
  expect(after.bases).toBe(before.bases - 1);
  const pid = (name: string) => after.objects.find((object) => object.name.endsWith(name))!.pid;
  expect(pid(seventh.name)).toBe(pid(sixth.name));
});
