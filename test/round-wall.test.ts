/** Spec 0047: artwork that follows a round wall, from the picked triangle to the exported and saved file. */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import type { Manifold as Solid, Vec2 } from 'manifold-3d';
import { describe, expect, it } from 'vitest';
import { output } from '../src/app/export';
import { shallowHint, taperHint, wallWarning } from '../src/app/group-rows';
import { stopsShort, pickWall } from '../src/core/cylinder-pick';
import { wrapPreview } from '../src/core/cylinder-wrap';
import { selectFace } from '../src/core/faces';
import { assignSlots, sourcePalette } from '../src/core/filaments';
import { depthRisk, edgeCounts, kernelReady, manifoldKernel } from '../src/core/geometry';
import { createGroup, defaultPlacement, flattenGroups } from '../src/core/groups';
import { signedVolume, triangleCount } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';
import { openProject, settleWraps } from '../src/core/model-file';
import { artworkOverlaps } from '../src/core/overlap';
import { parse, PROJECT_VERSION, serialize, sha256 } from '../src/core/project';
import { knownWall, measureWall, onWall } from '../src/core/round-wall';
import type { MeasuredWall } from '../src/core/round-wall';
import { parseStl } from '../src/core/stl';
import { loadFont } from '../src/core/text';
import { parse3mf, writeFilament3mf } from '../src/core/threemf';
import { runsOffWall, wrapRisk } from '../src/core/wall-risk';
import { addFace, generateBodies, importArtwork } from '../src/core/workspace';
import type { FaceWork, Workspace } from '../src/core/workspace';
import { rectangle } from './fixtures';

await kernelReady;
const m = manifoldKernel();
const DOMParser = new JSDOM('').window.DOMParser as unknown as typeof globalThis.DOMParser;
const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url));

/** A solid as the STL a maker loads: 32-bit corners. */
function stl(solid: Solid): Uint8Array {
  const { vertProperties: p, triVerts: t, numProp } = solid.getMesh();
  const view = new DataView(new ArrayBuffer(84 + t.length / 3 * 50));
  view.setUint32(80, t.length / 3, true);
  t.forEach((vertex, i) => [0, 1, 2].forEach((k) => view.setFloat32(84 + Math.floor(i / 3) * 50 + 12 + i % 3 * 12 + k * 4, p[vertex * numProp + k], true)));
  solid.delete();
  return new Uint8Array(view.buffer);
}
const load = (bytes: Uint8Array): MeshData => parseStl(new Uint8Array(bytes).buffer);

/** A tube of 48 facets, 20 mm in radius outside and 40 mm high, with 3 mm of wall. */
const tube = stl(m.Manifold.cylinder(40, 20, 20, 48).subtract(m.Manifold.cylinder(40, 17, 17, 48)));
/** The same outside with its rings turned against each other, so no facet lines up with the axis. */
const twisted = stl(m.CrossSection.circle(20, 24).extrude(40, 8, 60));

/** The triangle facing +X highest up the radius, so on the outside. */
function outside(mesh: MeshData): number {
  let best = -1, far = -Infinity;
  for (let i = 0; i < triangleCount(mesh); i++) {
    const corners = [0, 1, 2].map((j) => mesh.triVerts[i * 3 + j] * 3).map((v) => [...mesh.vertProperties.subarray(v, v + 3)]);
    const middle = [0, 1, 2].map((k) => (corners[0][k] + corners[1][k] + corners[2][k]) / 3);
    const spread = Math.max(...corners.map(([, , z]) => z)) - Math.min(...corners.map(([, , z]) => z));
    if (spread > 1 && Math.abs(middle[1]) < 3 && middle[0] > far) { far = middle[0]; best = i; }
  }
  return best;
}

const badge = `<svg xmlns="http://www.w3.org/2000/svg">
  <g id="Ring"><path fill="#ff0000" fill-rule="evenodd" d="M0 0H30V16H0ZM8 4H22V12H8Z"/></g>
  <g id="Dot"><rect x="11" y="6" width="8" height="4" fill="#0000ff"/></g></svg>`;

/** A 30 × 16 mm badge at its own size on the clicked facet, 1 mm deep. */
function job(bytes: Uint8Array, { wrap = true, depth = -1, picked = outside(load(bytes)) } = {}) {
  const mesh = load(bytes), workspace: Workspace = { faces: [], activeFaceId: null, ...sourcePalette() };
  const face = addFace(workspace, selectFace(mesh, picked), picked);
  importArtwork(face, badge, 'badge.svg', 'fill', { DOMParser });
  face.shared = defaultPlacement();
  for (const group of face.groups) Object.assign(group, { wrap, depth });
  assignSlots(workspace);
  return { bytes, mesh, workspace, face };
}

async function exported({ mesh, workspace }: { mesh: MeshData; workspace: Workspace }) {
  const { slots, sourceSlot, faces } = workspace;
  const result = await generateBodies(mesh, faces, slots);
  const file = await output({ source: mesh, result, generated: true, mode: 'pocketed', stem: 'job', slots, sourceSlot });
  const { bytes } = writeFilament3mf(file.bodies, slots);
  return { result, file, bytes, bodies: parse3mf(bytes.buffer as ArrayBuffer) };
}

const save = (bytes: Uint8Array, workspace: Workspace) => serialize({ ...workspace, model: { name: 'part.stl', bytes }, fonts: [] });
async function open(text: string) {
  const parsed = await parse(text);
  const fonts = new Map(parsed.fonts.map((font) => [font.id, loadFont(font.bytes, font.id, true)]));
  return openProject(parsed, { DOMParser, fonts: (id) => fonts.get(id) });
}

const radii = ({ vertProperties: p }: MeshData): number[] => Array.from({ length: p.length / 3 }, (_, v) => Math.hypot(p[v * 3], p[v * 3 + 1]));
const wallOf = (mesh: MeshData): MeasuredWall => measureWall(mesh, outside(mesh))!;
const placed = (face: FaceWork, wall: MeasuredWall) => flattenGroups(face.groups, face.shared).map((art) => onWall(art, face.frame, wall.wall));

describe('the wall under a click', () => {
  it('measures a round wall once, and answers nothing for a flat face', () => {
    const mesh = load(tube), side = outside(mesh);
    expect(knownWall(mesh, side)).toBeUndefined();
    const wall = measureWall(mesh, side)!;
    expect(wall.width).toBeCloseTo(48 * 2 * 20 * Math.sin(Math.PI / 48), 2);
    expect(wall.height).toBeCloseTo(40, 3);
    expect(wall.stopsShort).toBe(false);
    expect(wall.triangles).toHaveLength(96);
    expect(measureWall(mesh, side)).toBe(wall);

    const top = Array.from({ length: triangleCount(mesh) }, (_, i) => i).find((i) => selectFace(mesh, i).frame.normal[2] > 0.9)!;
    expect(measureWall(mesh, top)).toBeNull();
    expect(knownWall(mesh, top)).toBeNull();
  });

  it('takes an inside wall for a flat face, without an error', () => {
    const mesh = load(tube), p = mesh.vertProperties;
    const inside = Array.from({ length: triangleCount(mesh) }, (_, i) => i).find((i) => [0, 1, 2].every((j) => {
      const v = mesh.triVerts[i * 3 + j] * 3;
      return Math.hypot(p[v], p[v + 1]) < 17.01;
    }))!;
    expect(measureWall(mesh, inside)).toBeNull();
  });

  it('notices the slight cones it reads as round, and not the shapes that are', () => {
    const short = (mesh: MeshData): boolean | null => {
      for (let i = 0; i < triangleCount(mesh); i++) {
        const answer = pickWall(mesh, i);
        if (answer.kind === 'round') return stopsShort(mesh, answer);
      }
      return null;
    };
    for (const [radius, halfAngle, sides, height] of [[30, 0.25, 48, 40], [20, 0.25, 24, 40], [30, 0.5, 48, 10], [30, 0.95, 48, 6]]) {
      expect(short(load(stl(m.Manifold.cylinder(height, radius, radius - height * Math.tan(halfAngle * Math.PI / 180), sides)))), `${halfAngle} degrees`).toBe(true);
    }
    expect(short(load(read('cylinder-fixtures/draft.stl')))).toBe(true);
    for (const name of ['cylinder', 'cup', 'boss']) expect(short(load(read(`cylinder-fixtures/${name}.stl`))), name).toBe(false);
  });
});

describe('artwork that follows the wall', () => {
  it('exports the same bodies as straight artwork, each at its depth under the curve', async () => {
    const bent = await exported(job(tube)), straight = await exported(job(tube, { wrap: false }));
    expect(bent.bodies.map(({ name, color }) => [name, color])).toEqual(straight.bodies.map(({ name, color }) => [name, color]));
    expect({ ...bent.file, bodies: null }).toEqual({ ...straight.file, bodies: null });
    for (const { name, mesh } of bent.bodies) expect(edgeCounts(mesh), name).toEqual({ free: 0, nonManifold: 0 });

    // A facet's middle is 0.04 mm inside the circle its corners are on.
    const sag = 20 * (1 - Math.cos(Math.PI / 48));
    const [model, ...inserts] = bent.bodies;
    for (const { name, mesh } of inserts) {
      const all = radii(mesh);
      expect(Math.max(...all), name).toBeCloseTo(20, 2);
      expect(Math.min(...all), name).toBeGreaterThan(19 - sag - 0.01);
      expect(Math.min(...all), name).toBeLessThan(19.01);
    }
    // 30 mm goes that far around the wall. Straight in, the same badge is 30 mm across.
    const around = ({ vertProperties: p }: MeshData) => { const at = Array.from({ length: p.length / 3 }, (_, v) => Math.atan2(p[v * 3 + 1], p[v * 3])); return Math.max(...at) - Math.min(...at); };
    expect(around(inserts[0].mesh) * 20).toBeCloseTo(30, 1);

    const removed = signedVolume(load(tube)) - signedVolume(model.mesh);
    expect(inserts.reduce((sum, { mesh }) => sum + signedVolume(mesh), 0)).toBeCloseTo(removed, 2);
    expect(artworkOverlaps(bent.result.bodies)).toEqual([]);
    expect(bent.result.missing).toEqual([]);
  });

  it('cuts straight and wrapped artwork of one face into one body', async () => {
    const mixed = job(tube);
    mixed.face.groups.find((group) => group.name === 'Dot')!.wrap = false;
    const { bodies, result, file } = await exported(mixed);
    expect(bodies.map(({ name }) => name)).toHaveLength(3);
    expect(bodies[0].name).toBe('Model');
    expect(edgeCounts(bodies[0].mesh)).toEqual({ free: 0, nonManifold: 0 });
    const removed = signedVolume(load(tube)) - signedVolume(bodies[0].mesh);
    expect(bodies.slice(1).reduce((sum, { mesh }) => sum + signedVolume(mesh), 0)).toBeCloseTo(removed, 2);
    expect(result.inserts.map((entry) => entry.wrapped ?? false).sort()).toEqual([false, true]);
    expect(file.bodies).toHaveLength(3);
  });

  it('previews the body that is exported, where it is exported', async () => {
    const { mesh, face, workspace } = job(tube), wall = wallOf(mesh);
    const shown = wrapPreview(m, wall.wall, placed(face, wall));
    const { bodies } = await generateBodies(mesh, workspace.faces, workspace.slots);
    shown.forEach((shape, i) => {
      // The preview starts a hair above the wall, where the body ends on it.
      const a = signedVolume(shape!), b = signedVolume(bodies[i].mesh);
      expect(a / b, bodies[i].name).toBeGreaterThan(0.99);
      expect(a / b, bodies[i].name).toBeLessThan(1.15);
    });
  });

  it('keeps raised artwork straight', async () => {
    const raised = job(tube, { depth: 1 });
    const { result } = await exported(raised);
    expect(result.wrapped.size).toBe(0);
    expect(result.inserts.some((entry) => entry.wrapped)).toBe(false);
  });
});

describe('what to warn about before the cut', () => {
  const group = createGroup('Logo', [], '#ff0000');
  const risk = (bytes: Uint8Array) => {
    const { mesh, face } = job(bytes), wall = wallOf(mesh);
    return wrapRisk(m, mesh, wall, placed(face, wall)[0]);
  };

  it('says that a pocket goes through a thin wall', () => {
    const { material, shallower } = risk(tube);
    expect(material).toBeCloseTo(3, 1);
    expect(shallower).toBe(0);
    expect(depthRisk(material, 1, 0.8)).toBeNull();
    expect(depthRisk(material, 2.5, 0.8)!.floor).toBeCloseTo(0.5, 1);
    expect(depthRisk(material, 3.2, 0.8)).toEqual({ wall: material });
    expect(wallWarning('Face 1', group, 3.2, material)).toContain('Logo');
  });

  it('says how much shallower a pocket comes out where facets do not line up with the axis', () => {
    const { shallower } = risk(twisted);
    expect(shallower).toBeGreaterThan(0.05);
    // No facet is further inside the circle than the middle of a 24-sided one, turned a little.
    expect(shallower).toBeLessThan(0.3);
    expect(shallowHint('Face 1', group, 1, 0.17)).toBe('Face 1: Logo comes out up to 0.17 mm shallower than its 1.0 mm in places. Depth is measured from the fitted circle, and the facets of this wall do not line up with its axis.');
    expect(taperHint('Face 1', group)).toContain('Logo is on a wall that is not evenly round, so the wall may end partway across the part.');
  });

  it('knows when artwork reaches past the wall, all the way round it or off its end', () => {
    const { mesh, face } = job(tube), wall = wallOf(mesh);
    const off = (ring: Vec2[]) => runsOffWall(m, wall, face.frame, [[ring]]);
    expect(off(rectangle(-50, -15, 50, 15))).toBe(false);
    expect(off(rectangle(-5, -15, 5, 25))).toBe(true);
  });
});

describe('a saved job', () => {
  it('reopens with the same wall, switch and export', async () => {
    const { bytes, workspace, mesh, face } = job(tube);
    face.groups[1].wrap = false;
    const saved = await save(bytes, workspace);
    expect(JSON.parse(saved).version).toBe(PROJECT_VERSION);
    const opened = await open(saved);
    settleWraps(opened);
    expect(opened.notices).toEqual([]);
    const [again] = opened.workspace.faces;
    expect(again.wall).toEqual({ triangle: outside(mesh), picker: 1 });
    expect(again.groups.map((group) => group.wrap)).toEqual([true, false]);
    expect(await save(bytes, opened.workspace)).toBe(saved);
    expect(await sha256((await exported(opened)).bytes)).toBe(await sha256((await exported({ mesh, workspace })).bytes));
  });

  it('opens cut straight, with its artwork and a note, when the wall is no longer round', async () => {
    const file = JSON.parse(await save(tube, job(tube).workspace)), mesh = load(tube);
    file.faces[0].wall.triangle = Array.from({ length: triangleCount(mesh) }, (_, i) => i).find((i) => selectFace(mesh, i).frame.normal[2] > 0.9);
    const opened = await open(JSON.stringify(file));
    settleWraps(opened);
    const [face] = opened.workspace.faces;
    expect(face.groups.map(({ name, wrap, objects }) => [name, wrap, objects.length])).toEqual([['Ring', false, 1], ['Dot', false, 1]]);
    expect(opened.notices.map(({ text }) => text)).toEqual(['Face 1 is no longer recognised as a round wall, so Ring and Dot are cut straight in. Check placement and depth before you export.']);
    expect(await sha256((await exported(opened)).bytes)).toBe(await sha256((await exported(job(tube, { wrap: false }))).bytes));
  });

  it('refuses a wall rule or switch it cannot read', async () => {
    const file = JSON.parse(await save(tube, job(tube).workspace));
    await expect(parse(JSON.stringify({ ...file, faces: [{ ...file.faces[0], wall: { triangle: 0, picker: 99 } }] }))).rejects.toThrow('unknown round wall rule');
    delete file.faces[0].groups[0].wrap;
    await expect(parse(JSON.stringify(file))).rejects.toThrow('does not say whether it follows the surface');
  });

  /** Saved and exported by 1910d52, the version before artwork could follow a wall. */
  it.each([
    ['v16-cup', 'ee4a9eb97cc72c8874b17e21a523148d45485471f2661a80ee8d9c8b4fc3c566'],
    ['v16-plates', '6d1020b1ff7791b8009c8c57b05fc528fad420f33b6c563cf30e27ebbb8172c7'],
    ['v13', '411bcdb37e4aef8c49b9843fd6d8fd7ab89f2bcf001989cf382f41f050ff6237'],
    ['v12', '903fe218afb22a4e9e7af50051cb8a4991ef415415d8cf1b23c2bac941b4c9b9'],
  ])('exports an older project byte for byte as before: %s', async (name, hash) => {
    const text = read(`project-${name}.inlayr`).toString(), opened = await open(text);
    settleWraps(opened);
    expect(opened.workspace.faces.flatMap((face) => face.groups).some((group) => group.wrap)).toBe(false);
    expect(await sha256((await exported(opened)).bytes)).toBe(hash);

    const { project, modelBytes, fonts } = await parse(text);
    const again = (workspace: Workspace) => serialize({ ...workspace, model: { name: project.model.name, bytes: modelBytes }, fonts });
    const saved = await again(opened.workspace), file = JSON.parse(saved);
    expect(file.version).toBe(17);
    expect(file.faces.map((face: { triangle: number; wall: object }) => face.wall)).toEqual(file.faces.map((face: { triangle: number }) => ({ triangle: face.triangle, picker: 1 })));
    expect(await again((await open(saved)).workspace)).toBe(saved);
  });
});
