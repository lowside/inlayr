import { describe, expect, it } from 'vitest';
import createManifold from 'manifold-3d';
import { JSDOM } from 'jsdom';
import { edgeCounts, previewArtwork, solidFromMesh } from '../src/core/geometry';
import type { Frame } from '../src/core/geometry';
import { parseArtwork } from '../src/core/svg-artwork';
import { centerArtwork, flattenGroups, groupsFromSvg } from '../src/core/groups';
import { write3mf, parse3mf } from '../src/core/threemf';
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
