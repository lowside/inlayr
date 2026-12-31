import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { selectFace } from '../src/core/faces';
import { cutPockets, groupRisk, kernelReady, manifoldKernel, previewArtwork, solidFromMesh, wallFootprint } from '../src/core/geometry';
import { defaultPlacement, flattenGroups } from '../src/core/groups';
import { bounds, signedVolume, sourceBodies, translateMesh, type MeshData } from '../src/core/mesh';
import { parse, serialize, PROJECT_VERSION } from '../src/core/project';
import { sourcePalette } from '../src/core/filaments';
import { parseStl } from '../src/core/stl';
import { mergeMeshes, parse3mf, write3mf } from '../src/core/threemf';
import { addFace, createFace, faceTarget, generateBodies, importArtwork, restoreWorkspace, snapshot, type FaceWork } from '../src/core/workspace';
import { toMesh } from './fixtures';
import { boxStl, hollowBoxStl } from './e2e/fixtures';

await kernelReady;
const m = manifoldKernel();
const dom = new JSDOM();
const options = { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser };
// STL fixture has bottom triangles 0,1 and top triangles 2,3, in that order.
const box = parseStl(boxStl(20, 20, 10, [0, 0, 0]).buffer as ArrayBuffer);
const right = translateMesh(box, 30, 0, 0);
const pair = mergeMeshes([box, right]);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g id="stripe"><rect width="10" height="10" fill="red"/></g></svg>';

function stripe(source: MeshData, triangle: number, x = 15, width = 50): FaceWork {
  const face = createFace(selectFace(source, triangle), 'Scale');
  importArtwork(face, svg, 'stripe.svg', 'fill', options);
  face.shared = { ...defaultPlacement(), x, scaleX: width / 10, scaleY: 0.4 };
  face.groups[0].depth = -2;
  return face;
}

/** The same shells with inside and outside swapped. */
function insideOut(mesh: MeshData): MeshData {
  const triVerts = mesh.triVerts.slice();
  for (let i = 0; i < triVerts.length; i += 3) [triVerts[i], triVerts[i + 1]] = [triVerts[i + 1], triVerts[i]];
  return { vertProperties: mesh.vertProperties, triVerts };
}

function preview(source: MeshData, face: FaceWork) {
  const target = faceTarget(source, face);
  const solid = solidFromMesh(m, target.mesh);
  try {
    const [art] = flattenGroups(face.groups, face.shared);
    return previewArtwork(m, solid, face.frame, target.contours, art, { owningBody: target.body !== undefined });
  } finally {
    solid.delete();
  }
}

describe('object-scoped inlay (0032)', () => {
  it('clips and pockets the picked box only, names partial and full losses, and allows a deliberate two-shell insert', async () => {
    const face = stripe(pair, 3);
    const job = { faces: [face], activeFaceId: face.id, ...sourcePalette() };
    const before = snapshot(job);
    const scoped = await generateBodies(pair, job.faces);
    expect(scoped.bodies.map(({ name }) => name)).toEqual(['Scale: stripe']);
    expect(scoped.trimmed).toEqual(['Scale: stripe']);
    expect(scoped.missing).toEqual([]);
    expect(signedVolume(scoped.bodies[0].mesh)).toBeCloseTo(160);
    expect(signedVolume(preview(pair, face)!.mesh)).toBeCloseTo(160);
    const cut = await cutPockets(pair, scoped.inserts);
    expect(cut.map(({ pieces }) => pieces)).toEqual([1, 1]);
    expect(signedVolume(cut[0].mesh)).toBeCloseTo(3840);
    expect(cut[1].mesh).toBe(sourceBodies(pair).meshes[1]);
    expect(signedVolume(cut[1].mesh)).toBeCloseTo(4000);

    face.scope = 'whole-source';
    expect(before.faces[0].scope).toBe('owning-body');
    const all = await generateBodies(pair, job.faces);
    expect(sourceBodies(all.bodies[0].mesh).meshes).toHaveLength(2);
    expect(signedVolume(all.bodies[0].mesh)).toBeCloseTo(320);
    expect(signedVolume(preview(pair, face)!.mesh)).toBeCloseTo(320);
    const both = await cutPockets(pair, all.inserts);
    for (const body of both) expect(signedVolume(body.mesh)).toBeCloseTo(3840);

    const overNeighbour = stripe(pair, 2, 30, 10);
    expect((await generateBodies(pair, [overNeighbour])).missing).toEqual(['Scale: stripe']);
    overNeighbour.scope = 'whole-source';
    expect(signedVolume(preview(pair, overNeighbour)!.mesh)).toBeCloseTo(80);
  });

  it('keeps the picked triangle authoritative even if a region includes another coplanar shell', async () => {
    const face = stripe(pair, 14, -15);
    face.groups[0].depth = 2;
    // Project the first box into the picked second box’s frame.
    face.triangles.push(2, 3);
    face.contours.push(...selectFace(pair, 2).contours.map((ring) => ring.map(([x, y]): [number, number] => [x - 30, y])));
    const result = await generateBodies(pair, [face]);
    expect(bounds(result.bodies[0].mesh).min[0]).toBeCloseTo(20);
    expect(signedVolume(result.bodies[0].mesh)).toBeCloseTo(160);
    expect(result.trimmed).toEqual(['Scale: stripe']);
  });

  it('unions opposite faces of one body into one through-cut and counts only that split', async () => {
    const faces = [stripe(pair, 14, 0, 22), stripe(pair, 12, 0, 22)];
    for (const face of faces) face.groups[0].depth = -6;
    const result = await generateBodies(pair, faces);
    expect(result.bodies.map(({ name }) => name)).toEqual(['Scale: stripe', 'Scale: stripe (2)']);
    const cut = await cutPockets(pair, result.inserts);
    expect(cut.map(({ pieces }) => pieces)).toEqual([1, 2]);
    expect(signedVolume(cut[0].mesh)).toBeCloseTo(4000);
    // The overlapping 2 mm band is removed once, not once per face.
    expect(signedVolume(cut[1].mesh)).toBeCloseTo(4000 - 20 * 4 * 10);
  });

  it('does not cut a separate overlapping body, even when it lies inside the insert', async () => {
    const inside = parseStl(boxStl(2, 2, 1, [0, 0, -0.5]).buffer as ArrayBuffer);
    const stacked = mergeMeshes([box, inside]);
    const face = stripe(stacked, 2, 0, 8);
    const [art] = flattenGroups(face.groups, face.shared);
    expect(groupRisk(stacked, face.frame, art.contours, 2, 'inward')?.wall).toBeCloseTo(0.5);
    expect(groupRisk(faceTarget(stacked, face).mesh, face.frame, art.contours, 2, 'inward')).toBeNull();
    const result = await generateBodies(stacked, [face]);
    expect(result.trimmed).toEqual([]);
    const cut = await cutPockets(stacked, result.inserts);
    expect(signedVolume(cut[1].mesh)).toBeCloseTo(4);
  });

  it('scopes clearance growth, planar support and wall samples at a thin coplanar neighbour', async () => {
    const thin = parseStl(boxStl(20, 20, 1, [20.25, 0, 0]).buffer as ArrayBuffer);
    const source = mergeMeshes([box, thin]);
    const face = stripe(source, 2, 8, 4);
    face.groups[0].clearance = 1;
    const [art] = flattenGroups(face.groups, face.shared);
    const footprint = wallFootprint(art);
    expect(groupRisk(source, face.frame, footprint, 2, 'inward')?.wall).toBeCloseTo(1);
    expect(groupRisk(faceTarget(source, face).mesh, face.frame, footprint, 2, 'inward')).toBeNull();
    for (const depth of [-2, 2]) {
      face.groups[0].depth = depth;
      const result = await generateBodies(source, [face]);
      expect(bounds(result.bodies[0].mesh).max[0]).toBeCloseTo(10);
      expect(bounds(result.bodies[0].mesh).min[0]).toBeCloseTo(5);
      expect(result.trimmed).toEqual(['Scale: stripe']);
      expect(signedVolume(preview(source, face)!.mesh)).toBeCloseTo(signedVolume(result.bodies[0].mesh));
    }
  });

  it('keeps inward material on a curved rim beyond the flat support in exact preview and export', async () => {
    const base = solidFromMesh(m, box);
    const rim = m.Manifold.cylinder(8, 4, 4, 64).translate([10, 0, -9]);
    const rounded = base.add(rim);
    const mesh = toMesh(rounded);
    rounded.delete(); rim.delete(); base.delete();
    const source = mergeMeshes([mesh, right]);
    const p = mesh.vertProperties;
    const top = mesh.triVerts.findIndex((_, i, t) => i % 3 === 0 && [0, 1, 2].every((j) => p[3 * t[i + j] + 2] === 0)) / 3;
    const face = stripe(source, top, 12.5, 4);
    expect(face.frame.origin[0]).toBeCloseTo(0);
    const result = await generateBodies(source, [face]);
    const volume = signedVolume(result.bodies[0].mesh);
    expect(volume).toBeGreaterThan(0);
    expect(volume).toBeLessThan(4 * 4);
    expect(signedVolume(preview(source, face)!.mesh)).toBeCloseTo(volume);
    const [cut] = await cutPockets(source, result.inserts);
    expect(signedVolume(mesh) - signedVolume(cut.mesh)).toBeCloseTo(volume, 2);
  });

  it('orders by first triangle, not position, object order or vertex index, and respects STL welding', () => {
    const interleaved = mergeMeshes([box, right]);
    const t = interleaved.triVerts;
    const first = t.slice(0, 3);
    t.copyWithin(0, 36, 39);
    t.set(first, 36);
    const bodies = sourceBodies(interleaved);
    expect([...bodies.byTriangle.slice(0, 3)]).toEqual([0, 1, 1]);
    expect(bodies.meshes.map((mesh) => bounds(mesh).min[0])).toEqual([20, -10]);

    const touching = mergeMeshes([box, translateMesh(box, 20, 0, 0)]);
    expect(sourceBodies(touching).meshes).toHaveLength(2);
    const a = boxStl(20, 20, 10, [0, 0, 0]);
    const b = boxStl(20, 20, 10, [20, 0, 0]);
    const stl = new Uint8Array(a.length + b.length - 84);
    stl.set(a); stl.set(b.subarray(84), a.length);
    new DataView(stl.buffer).setUint32(80, 24, true);
    expect(sourceBodies(parseStl(stl.buffer)).meshes).toHaveLength(1);
  });

  describe('sealed cavities', () => {
    // 40x30x10 with 2 mm walls around a 36x26x6 cavity.
    const HOLLOW = 40 * 30 * 10 - 36 * 26 * 6;
    const hollow = parseStl(hollowBoxStl().buffer as ArrayBuffer);

    it('keeps a hollow box one hollow body, and cuts a shallow pocket in its wall only', async () => {
      const bodies = sourceBodies(hollow);
      expect(bodies.meshes).toEqual([hollow]);
      const face = stripe(hollow, 2, 0, 10);
      face.groups[0].depth = -1;
      const result = await generateBodies(hollow, [face]);
      expect(result.trimmed).toEqual([]);
      const [cut, ...rest] = await cutPockets(hollow, result.inserts);
      expect(rest).toEqual([]);
      expect(cut.pieces).toBe(1);
      expect(signedVolume(cut.mesh)).toBeCloseTo(HOLLOW - 10 * 4, 2);
      expect(parse3mf(write3mf([{ name: 'Model', color: '#ff0000', mesh: cut.mesh }]).buffer as ArrayBuffer)
        .map(({ mesh }) => Math.round(signedVolume(mesh)))).toEqual([HOLLOW - 40]);
    });

    it('stops deep artwork at the cavity in preview, export and the wall warning', async () => {
      const face = stripe(hollow, 2, 0, 10);
      face.groups[0].depth = -3;
      const [art] = flattenGroups(face.groups, face.shared);
      expect(groupRisk(faceTarget(hollow, face).mesh, face.frame, art.contours, 3, 'inward')?.wall).toBeCloseTo(2);
      const result = await generateBodies(hollow, [face]);
      expect(signedVolume(result.bodies[0].mesh)).toBeCloseTo(10 * 4 * 2, 2);
      expect(signedVolume(preview(hollow, face)!.mesh)).toBeCloseTo(10 * 4 * 2, 2);
      expect(result.trimmed).toEqual(['Scale: stripe']);
      const [cut] = await cutPockets(hollow, result.inserts);
      expect(signedVolume(cut.mesh)).toBeCloseTo(HOLLOW - 10 * 4 * 2, 2);
      expect(cut.pieces).toBe(1);
    });

    it('exports a hollow project saved by v0.1.3 as v0.1.3 did', async () => {
      // Written by v0.1.3, which exported a 100 x 2 mm insert and one 6,184 mm³ model from it.
      const saved = readFileSync(new URL('./project-v0.1.3-hollow.inlayr', import.meta.url), 'utf8');
      const { project, modelBytes } = await parse(saved);
      const source = parseStl(modelBytes.buffer as ArrayBuffer);
      const { faces } = restoreWorkspace(project, source, options);
      expect(faces[0].scope).toBe('whole-source');
      const result = await generateBodies(source, faces);
      expect(result.bodies.map(({ mesh }) => Math.round(signedVolume(mesh)))).toEqual([200]);
      const cut = await cutPockets(source, result.inserts);
      expect(cut.map(({ mesh }) => Math.round(signedVolume(mesh)))).toEqual([HOLLOW - 200]);
    });

    it('keeps a separate solid inside the cavity as its own uncut body', async () => {
      const source = parseStl(hollowBoxStl(true).buffer as ArrayBuffer);
      const bodies = sourceBodies(source);
      expect(bodies.meshes.map((mesh) => Math.round(signedVolume(mesh)))).toEqual([HOLLOW, 200]);
      const face = stripe(source, 2, 0, 10);
      // Deep enough to reach through the wall and the loose solid.
      face.groups[0].depth = -7;
      const result = await generateBodies(source, [face]);
      expect(signedVolume(result.bodies[0].mesh)).toBeCloseTo(10 * 4 * 2, 2);
      const cut = await cutPockets(source, result.inserts);
      expect(signedVolume(cut[0].mesh)).toBeCloseTo(HOLLOW - 80, 2);
      expect(cut[1]).toEqual({ mesh: bodies.meshes[1], pieces: 1 });
    });

    it.each([
      ['resting on the cavity floor', boxStl(20, 16, 2, [40, 25, 1])],
      ['filling the cavity exactly', boxStl(36, 26, 6, [40, 25, 5])],
      ['crossing the cavity as a pillar', boxStl(20, 16, 8, [40, 25, 6])],
    ])('keeps the model hollow around a separate part %s', async (_, stl) => {
      const part = parseStl(stl.buffer as ArrayBuffer);
      const source = mergeMeshes([hollow, part]);
      expect(sourceBodies(source).meshes.map((mesh) => Math.round(signedVolume(mesh)))).toEqual([HOLLOW, Math.round(signedVolume(part))]);
      const face = stripe(source, 2, 0, 10);
      face.groups[0].depth = -1;
      const result = await generateBodies(source, [face]);
      const cut = await cutPockets(source, result.inserts);
      expect(signedVolume(cut[0].mesh)).toBeCloseTo(HOLLOW - 40, 2);
      expect(signedVolume(cut[1].mesh)).toBeCloseTo(signedVolume(part), 2);
    });

    it('keeps the model hollow around a slanted rod whose bounds hold the whole cavity', () => {
      const cube = m.Manifold.cube([24, 24, 18], true), space = m.Manifold.cube([14, 14, 8], true);
      const bar = m.Manifold.cube([10, 10, 60], true), rod = bar.rotate([15, 15, 0]);
      const block = cube.subtract(space);
      const source = mergeMeshes([toMesh(block), toMesh(rod)]);
      const { min, max } = bounds(toMesh(rod));
      expect(Math.max(...min)).toBeLessThan(-7);
      expect(Math.min(...max)).toBeGreaterThan(7);
      expect(sourceBodies(source).meshes.map((mesh) => Math.round(signedVolume(mesh)))).toEqual([24 * 24 * 18 - 14 * 14 * 8, 10 * 10 * 60]);
      for (const solid of [cube, space, bar, rod, block]) solid.delete();
    });

    it('gives a cavity to the part standing in another cavity, not to the part around both', () => {
      // A hollow 20x16x4 part on the floor of the outer cavity.
      const standing = mergeMeshes([
        parseStl(boxStl(20, 16, 4, [40, 25, 3]).buffer as ArrayBuffer),
        insideOut(parseStl(boxStl(18, 14, 2, [40, 25, 2]).buffer as ArrayBuffer)),
      ]);
      expect(sourceBodies(mergeMeshes([hollow, standing])).meshes.map((mesh) => Math.round(signedVolume(mesh))))
        .toEqual([HOLLOW, 20 * 16 * 4 - 18 * 14 * 2]);
    });

    it('gives each cavity to the innermost body around it, wherever its triangles sit in the file', () => {
      const nested = parseStl(boxStl(10, 10, 4, [40, 25, 4]).buffer as ArrayBuffer);
      const bubble = insideOut(parseStl(boxStl(4, 4, 2, [40, 25, 3]).buffer as ArrayBuffer));
      const beside = translateMesh(bubble, 100, 0, 0);
      // Bubble first; the last shell faces inward but nothing encloses it.
      const { byTriangle, meshes } = sourceBodies(mergeMeshes([bubble, hollow, nested, beside]));
      expect(meshes.map((mesh) => Math.round(signedVolume(mesh)))).toEqual([400 - 32, HOLLOW, -32]);
      expect([0, 12, 24, 36, 48].map((triangle) => byTriangle[triangle])).toEqual([0, 1, 1, 0, 2]);
    });

    it('leaves an open inward shell apart, so it cannot spoil the body around it', () => {
      const torn = insideOut(parseStl(boxStl(4, 4, 2, [0, 0, -3]).buffer as ArrayBuffer));
      const source = mergeMeshes([box, { ...torn, triVerts: torn.triVerts.slice(3) }]);
      expect(sourceBodies(source).meshes.map(({ triVerts }) => triVerts.length / 3)).toEqual([12, 11]);
    });
  });

  it('round-trips the workspace byte-for-byte; v7 keeps its old output on pre-existing faces only', async () => {
    const bytes = write3mf([{ name: 'ignored', color: '#ff0000', mesh: pair }]);
    const model = { name: 'pair.3mf', bytes };
    const faces = [stripe(pair, 15, -15), stripe(pair, 2)];
    faces[1].scope = 'whole-source';
    const saved = await serialize({ model, faces, activeFaceId: faces[0].id });
    const parsed = await parse(saved);
    expect(parsed.project.version).toBe(PROJECT_VERSION);
    expect(parsed.project.faces[0]).not.toHaveProperty('bodyId');
    const source = mergeMeshes(parse3mf(parsed.modelBytes.buffer as ArrayBuffer).map(({ mesh }) => mesh));
    const restored = restoreWorkspace(parsed.project, source, options);
    expect(restored.faces.map((face) => faceTarget(source, face).body)).toEqual([1, undefined]);
    expect(await serialize({ model, ...restored })).toBe(saved);

    const old = JSON.parse(saved);
    old.version = 7;
    for (const face of old.faces) {
      delete face.scope;
      const [{ name, text, strokeMode }] = face.artworks;
      Object.assign(face, { artwork: { name, text }, strokeMode });
      delete face.artworks;
    }
    const migrated = restoreWorkspace((await parse(JSON.stringify(old))).project, source, options);
    const generated = await generateBodies(source, migrated.faces);
    for (const body of generated.bodies) expect(signedVolume(body.mesh)).toBeCloseTo(320);
    const added = addFace(migrated, selectFace(source, 0));
    expect(migrated.faces.map((face) => face.scope)).toEqual(['whole-source', 'whole-source', 'owning-body']);
    expect(migrated.faces.slice(0, 2).map((face) => face.id)).not.toContain(added.id);
    old.version = 8;
    await expect(parse(JSON.stringify(old))).rejects.toThrow('invalid clipping scope');
  });
});
