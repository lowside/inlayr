/**
 * The zero of a face is the middle of its width and height (spec 0053, PR 1).
 *
 * `project-v16-plates.inlayr` was saved by the version before that change, and
 * `project-v16-plates.json` holds where that version drew its outlines and what
 * it generated. Five plates, each with one face: an L bracket, a tapered plate
 * tilted 25°, a plate with a window to one side, a knife scale and a rectangle.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import createManifold from 'manifold-3d';
import type { CrossSection, Vec2 } from 'manifold-3d';
import { describe, expect, it } from 'vitest';
import { centerGroups, fitGroups } from '../src/core/dimensions';
import { selectFace } from '../src/core/faces';
import { cutPockets } from '../src/core/geometry';
import { contoursBounds, effectivePlacement, placeContour, placedBounds } from '../src/core/groups';
import { bounds, signedVolume, triangleNormal } from '../src/core/mesh';
import { parse, serialize } from '../src/core/project';
import { parseStl } from '../src/core/stl';
import {
  addFace, captureLayout, generateBodies, importArtwork, pasteLayout, prepareArtworkCopy, restoreWorkspace,
} from '../src/core/workspace';
import type { FaceWork, Workspace } from '../src/core/workspace';

const wasm = await createManifold();
wasm.setup();
const options = { DOMParser: new JSDOM('').window.DOMParser as unknown as typeof globalThis.DOMParser };
const fixture = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

const saved = fixture('project-v16-plates.inlayr');
const before = JSON.parse(fixture('project-v16-plates.json')) as {
  outlines: Record<string, number[][][]>;
  bodies: { name: string; min: number[]; max: number[]; volume: number }[];
};
const { project, modelBytes } = await parse(saved);
const mesh = parseStl(modelBytes.slice().buffer as ArrayBuffer);
const reopen = () => restoreWorkspace(project, mesh, options);
const emptyWorkspace = (): Workspace => ({ faces: [], activeFaceId: null, slots: [], sourceSlot: 1 });

/** The middle of each plate's width and height, from how the plates were made. */
const MIDDLES: [string, number[]][] = [
  ['L', [50, 32.5, 6]],
  ['Tapered', [145, 21.0589, 11.7771]],
  ['Window', [70, 100, 6]],
  ['Knife', [197, 93.5, 6]],
  ['Rectangle', [45, 155, 6]],
];

/** Where the groups' outlines are, in face millimetres from the zero. */
const outlines = (face: FaceWork): Vec2[][] => face.groups.map((group) =>
  group.objects.flatMap((object) => object.contours.flatMap((ring) => placeContour(ring, effectivePlacement(group.placement, face.shared)))));

const middle = ({ min, max }: { min: Vec2; max: Vec2 }) => [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];

const near = (got: readonly number[], want: readonly number[], within: number) => {
  expect(got).toHaveLength(want.length);
  got.forEach((value, k) => expect(Math.abs(value - want[k])).toBeLessThanOrEqual(within));
};

describe('the zero of a face (spec 0053 AC1, AC2)', () => {
  it.each(MIDDLES)('is the middle of the box of %s', (label, at) => {
    const face = reopen().faces.find((entry) => entry.label === label)!;
    near(face.frame.origin, at, 0.001);
    near(middle(contoursBounds(face.contours)), [0, 0], 0.001);
  });

  it.each(MIDDLES)('is where new artwork, Centre and Fit put a drawing on %s', (label) => {
    const { triangles } = reopen().faces.find((entry) => entry.label === label)!;
    for (const [width, height] of [[200, 10], [10, 200], [30, 20]]) {
      const face = addFace(emptyWorkspace(), selectFace(mesh, triangles[0]));
      importArtwork(face, `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0H${width}V${height}Z"/></svg>`, 'a.svg', 'fill', options);
      const { min, max } = contoursBounds(face.contours);
      const fitted = fitGroups(face.shared, face.groups, { width: max[0] - min[0], height: max[1] - min[1] });
      for (const shared of [face.shared, centerGroups({ ...face.shared, x: 5, y: -3 }, face.groups), fitted]) {
        near([shared.x, shared.y], [0, 0], 1e-9);
        near(middle(placedBounds(face.groups, shared)), [0, 0], 0.001);
      }
      const box = placedBounds(face.groups, fitted);
      for (const k of [0, 1]) {
        expect(box.min[k]).toBeGreaterThanOrEqual(min[k]);
        expect(box.max[k]).toBeLessThanOrEqual(max[k]);
      }
    }
  });
});

describe('a project saved before the zero moved (spec 0053 AC3, AC4)', () => {
  it('opens with its artwork in the same place', () => {
    const { faces } = reopen();
    expect(faces.map((face) => face.label)).toEqual(Object.keys(before.outlines));
    for (const face of faces) {
      const { origin, u, v } = face.frame;
      outlines(face).forEach((points, group) => {
        const was = before.outlines[face.label][group];
        expect(points).toHaveLength(was.length);
        points.forEach(([x, y], i) => near([0, 1, 2].map((k) => origin[k] + u[k] * x + v[k] * y), was[i], 0.001));
      });
    }
  });

  it('generates the same bodies', async () => {
    const { bodies, inserts } = await generateBodies(mesh, reopen().faces);
    const cut = await cutPockets(mesh, inserts.filter(({ art }) => art.direction === 'inward'));
    const now = [...cut.map((part, i) => ({ name: `Model ${i + 1}`, mesh: part.mesh })), ...bodies];
    expect(now.map(({ name }) => name)).toEqual(before.bodies.map(({ name }) => name));
    now.forEach((body, i) => {
      const was = before.bodies[i], { min, max } = bounds(body.mesh);
      near([...min, ...max], [...was.min, ...was.max], 0.001);
      near([signedVolume(body.mesh)], [was.volume], was.volume * 1e-4);
    });
  }, 60_000);

  it('saves the same numbers again', async () => {
    const again = await serialize({ ...reopen(), model: { name: project.model.name, bytes: modelBytes } });
    // Version 17 adds which wall a face is on and whether a group follows it (spec 0047).
    type Saved = { triangle: number; groups: object[] }[];
    expect(JSON.parse(again).faces).toEqual((JSON.parse(saved).faces as Saved).map((face) => ({
      ...face, wall: { triangle: face.triangle, picker: 1 }, groups: face.groups.map((group) => ({ ...group, wrap: false })),
    })));
  });
});

describe('copying between knife scales (spec 0053 AC8)', () => {
  const WIDTH = 114, HEIGHT = 27;
  const disc = (x: number, y: number, r: number) => wasm.CrossSection.circle(r, 32).translate([x, y]);
  const scale = wasm.CrossSection.square([WIDTH, HEIGHT]).subtract(disc(12, 20, 4)).subtract(disc(100, 7, 3));
  // Every target has a slot the source lacks, which moves its balance point.
  const slot = wasm.CrossSection.square([30, 6]).translate([40, 3]);

  /** The top of a plate with this outline, its corner at 0, 0. */
  const addTop = (workspace: Workspace, outline: CrossSection) => {
    const { vertProperties, triVerts } = outline.extrude(6).getMesh();
    let triangle = 0;
    while (triangleNormal(vertProperties, triVerts, triangle)[2] < 0.9) triangle++;
    const face = addFace(workspace, selectFace({ vertProperties, triVerts }, triangle));
    importArtwork(face, project.faces[0].artworks[0].text, 'marks.svg', 'fill', options);
    return face;
  };
  const fromCorner = (face: FaceWork) => outlines(face).map((points) =>
    points.map(([x, y]) => [x + face.frame.origin[0], y + face.frame.origin[1]]));

  const targets: [string, 'x' | 'y' | undefined, CrossSection, (point: number[]) => number[]][] = [
    ['a plain copy', undefined, scale, (point) => point],
    ['Mirror X', 'x', scale.mirror([1, 0]).translate([WIDTH, 0]), ([x, y]) => [WIDTH - x, y]],
    ['Mirror Y', 'y', scale.mirror([0, 1]).translate([0, HEIGHT]), ([x, y]) => [x, HEIGHT - y]],
  ];

  it.each(targets)('%s lines up on the holes', (_, mirror, outline, matching) => {
    const workspace = emptyWorkspace();
    const source = addTop(workspace, scale), target = addTop(workspace, outline.subtract(slot));
    workspace.activeFaceId = source.id;
    Object.assign(source.shared, { x: -38, y: 5, rotation: 20 });
    Object.assign(source.groups[1].placement, { x: 2, rotation: 15, scaleX: 1.2 });
    const want = fromCorner(source).map((points) => points.map(matching));

    const { replacement } = prepareArtworkCopy(workspace, target.id, mirror, options);
    pasteLayout(target, captureLayout(source), mirror);
    for (const copy of [replacement, target]) {
      fromCorner(copy).forEach((points, group) => points.forEach((point, i) => near(point, want[group][i], 0.01)));
    }
  });
});
