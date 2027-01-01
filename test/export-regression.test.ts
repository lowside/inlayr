/** Spec 0002: inspect the meshes a slicer receives, not the preview or the 2D paths. */
import { readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { output, type ExportState } from '../src/app/export';
import { selectFace } from '../src/core/faces';
import type { FaceSelection } from '../src/core/faces';
import { edgeCounts, kernelReady, manifoldKernel, solidFromMesh } from '../src/core/geometry';
import { contoursBounds, defaultPlacement, fitScaleInBox } from '../src/core/groups';
import { bounds, signedVolume, sourceBodies, type MeshData } from '../src/core/mesh';
import { artworkOverlaps } from '../src/core/overlap';
import { parseStl } from '../src/core/stl';
import { assignSlots, sourcePalette } from '../src/core/filaments';
import { parse3mf, writeFilament3mf, type ImportedBody } from '../src/core/threemf';
import { BUNDLED_FONT_ID, loadFont, signedArea } from '../src/core/text';
import { addText, createFace, generateBodies, importArtwork, type FaceWork, type Generated } from '../src/core/workspace';
import type { Vec2 } from 'manifold-3d';
import { slicer3mf } from './e2e/fixtures';
import { boxSolid, FACE, FRAME, rectangle, toMesh } from './fixtures';

await kernelReady;
const kernel = manifoldKernel();
const solid = boxSolid(kernel);
const box = toMesh(solid);
solid.delete();
const dom = new JSDOM();
const options = { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser };
const measure = process.env.INLAYR_EXPORT_METRICS === '1';

/** Synthetic drawings use one SVG unit per millimetre and the default flush depth. */
function onBox(shapes: string, selection: FaceSelection = { frame: FRAME, contours: FACE, triangles: [0], picker: 2, balance: [0, 0] }, label = 'Top') {
  const face = createFace(selection, label);
  importArtwork(face, `<svg xmlns="http://www.w3.org/2000/svg">${shapes}</svg>`, 'test.svg', 'fill', options);
  face.shared = defaultPlacement();
  return face;
}

/** The face a click on the model selects: the first triangle whose normal points along `normal`. */
function pick(source: MeshData, normal: [number, number, number]) {
  for (let i = 0; i < source.triVerts.length / 3; i++) {
    const selection = selectFace(source, i);
    if (selection.frame.normal.every((value, axis) => Math.abs(value - normal[axis]) < 1e-6)) return selection;
  }
  throw new Error(`No face with normal ${normal}`);
}

/** One group per `[name, width, height, fill]`, each centred on the origin so its placement is its position. */
function centred(...groups: [string, number, number, string][]) {
  return onBox(groups.map(([name, width, height, fill]) =>
    `<g id="${name}"><rect x="${-width / 2}" y="${-height / 2}" width="${width}" height="${height}" fill="${fill}"/></g>`).join(''));
}

function place(face: FaceWork, index: number, x: number, y: number, rotation = 0) {
  face.groups[index].placement = { x, y, rotation, scaleX: 1, scaleY: 1 };
}

/** Area of the part of convex `subject` inside convex, counter-clockwise `window` (Sutherland-Hodgman). */
function clipPolygon(subject: Vec2[], window: Vec2[]): Vec2[] {
  return window.reduce((ring, a, i) => {
    const b = window[(i + 1) % window.length];
    const side = ([x, y]: Vec2) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    return ring.flatMap((p, j) => {
      const q = ring[(j + 1) % ring.length];
      const from = side(p), to = side(q);
      const kept: Vec2[] = from >= 0 ? [p] : [];
      if (from * to < 0) {
        const t = from / (from - to);
        kept.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
      return kept;
    });
  }, subject);
}

async function generate(source: MeshData, ...faces: FaceWork[]) {
  const palette = sourcePalette();
  assignSlots({ faces, ...palette });
  const result = await generateBodies(source, faces, palette.slots);
  return { source, result, ...palette };
}

type Job = Pick<ExportState, 'source' | 'sourceSlot' | 'slots'> & { result: Generated };
async function roundTrip(job: Job, mode: 'pocketed' | 'raw' = 'pocketed') {
  const { result } = job;
  const start = performance.now();
  const file = await output({ ...job, generated: true, mode, stem: 'test' });
  const assembled = performance.now();
  const { bytes } = writeFilament3mf(file.bodies, job.slots);
  const written = performance.now();
  const overlaps = artworkOverlaps(result.bodies);
  const checked = performance.now();
  const bodies = parse3mf(bytes.buffer as ArrayBuffer);
  if (measure) console.log('3MF', {
    mode, bodies: bodies.length, bytes: bytes.length, pocketMs: assembled - start, writeMs: written - assembled,
    diagnosticMs: checked - written, parseMs: performance.now() - checked,
  });
  // Edge incidence answers a different question from two closed solids sharing material.
  expect(bodies[0].name).toBe('Model');
  for (const { name, mesh } of bodies) {
    expect(edgeCounts(mesh), name).toEqual({ free: 0, nonManifold: 0 });
    expect(signedVolume(mesh), name).toBeGreaterThan(0);
  }
  return { bodies, overlaps };
}

function checkVolumes(bodies: ImportedBody[], expected: number[]) {
  expect(bodies).toHaveLength(expected.length);
  for (const [i, body] of bodies.entries()) {
    expect(Math.abs(signedVolume(body.mesh) - expected[i]), body.name).toBeLessThanOrEqual(1e-3);
  }
}

/** Exhaustive oracle: no bounding-box skips, includes Source, uses the serialized coordinates. */
function checkPairs(bodies: ImportedBody[], expected: (i: number, j: number) => number = () => 0, tolerance = 1e-6) {
  const solids = bodies.map(({ mesh }) => solidFromMesh(kernel, mesh));
  let max = 0;
  try {
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const pair = `${bodies[i].name} / ${bodies[j].name}`;
        const common = solids[i].intersect(solids[j]);
        try {
          expect(common.status(), pair).toBe('NoError');
          const volume = common.volume();
          max = Math.max(max, Math.abs(volume));
          expect(Math.abs(volume - expected(i, j)), pair).toBeLessThanOrEqual(tolerance);
        } finally { common.delete(); }
      }
    }
  } finally { for (const body of solids) body.delete(); }
  if (measure) console.log('Maximum pair intersection (mm³)', max);
}

function checkFlush(source: MeshData, bodies: ImportedBody[]) {
  const original = signedVolume(source);
  const removed = original - signedVolume(bodies[0].mesh);
  const inserts = bodies.slice(1).reduce((sum, body) => sum + signedVolume(body.mesh), 0);
  if (measure) console.log('Flush volumes (mm³)', { original, removed, inserts, error: inserts - removed });
  expect(Math.abs(inserts - removed)).toBeLessThanOrEqual(Math.min(1e-3, inserts * 0.01));
  checkPairs(bodies);
}

describe('exported 3MF solids', () => {
  it('keeps both watertight colours intact but detects their shared 12 mm³ in either mode', async () => {
    const face = onBox(`
      <g id="Ruby"><rect width="8" height="6" fill="#ff0000"/></g>
      <g id="Jade"><rect x="4" width="8" height="6" fill="#00ff00"/></g>`);
    const job = await generate(box, face);
    const pocketed = await roundTrip(job);
    const raw = await roundTrip(job, 'raw');
    expect(pocketed.bodies.map(({ name, color }) => [name, color])).toEqual([
      ['Model', '#aab5c4'], ['Top: Ruby', '#ff0000'], ['Top: Jade', '#00ff00'],
    ]);
    expect(pocketed.overlaps).toEqual([['Top: Ruby', 'Top: Jade']]);
    expect(raw.overlaps).toEqual(pocketed.overlaps);
    // The union cuts 36 mm³, not 48. Neither insert is trimmed by paint order.
    checkVolumes(pocketed.bodies, [4000 - 36, 24, 24]);
    checkPairs(pocketed.bodies, (i) => i === 0 ? 0 : 12);
    expect(raw.bodies[0].mesh).toEqual(box);
    expect(raw.bodies.slice(1)).toEqual(pocketed.bodies.slice(1));
    checkPairs(raw.bodies, (i) => i === 0 ? 24 : 12);
  });

  it('partitions the bundled slab into the pocketed source and all six fitted lockup colours', async () => {
    const bytes = readFileSync(new URL('../public/examples/slab.stl', import.meta.url));
    const source = parseStl(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const z = bounds(source).max[2];
    const top = source.triVerts.findIndex((_, i, indices) => i % 3 === 0 &&
      [0, 1, 2].every((k) => source.vertProperties[indices[i + k] * 3 + 2] === z));
    const face = createFace(selectFace(source, top / 3), 'Face 1');
    const svg = readFileSync(new URL('../public/examples/inlayr-lockup.svg', import.meta.url), 'utf8');
    importArtwork(face, svg, 'inlayr-lockup.svg', 'fill', options);
    const { min, max } = contoursBounds(face.contours);
    face.shared.scaleX = face.shared.scaleY = fitScaleInBox(face.objects, { width: max[0] - min[0], height: max[1] - min[1] });
    const { bodies, overlaps } = await roundTrip(await generate(source, face));
    expect(bodies.map((body) => body.name)).toEqual([
      'Model', 'Face 1: cube-top', 'Face 1: cube-left', 'Face 1: cube-right',
      'Face 1: inlay-top', 'Face 1: inlay-side', 'Face 1: wordmark',
    ]);
    expect(overlaps).toEqual([]);
    checkFlush(source, bodies);
  });

  it('preserves a hole around another colour even though their bounds overlap', async () => {
    const face = onBox(`
      <g id="Ring"><path fill-rule="evenodd" d="M0 0H10V10H0Z M3 3H7V7H3Z"/></g>
      <g id="Dot"><rect x="4" y="4" width="2" height="2" fill="#ff0000"/></g>`);
    const { bodies, overlaps } = await roundTrip(await generate(box, face));
    checkVolumes(bodies, [3956, 42, 2]);
    expect(overlaps).toEqual([]);
    checkFlush(box, bodies);
  });

  it('clips a pair at the box edge and accepts the shared vertical wall', async () => {
    const face = onBox(`
      <g id="Left"><rect width="8" height="6"/></g>
      <g id="Right"><rect x="8" width="8" height="6" fill="#ff0000"/></g>`);
    face.shared.x = 4; // [-4, 4] and [4, 12]; the rightmost 2 mm hang off the box.
    const { bodies, overlaps } = await roundTrip(await generate(box, face));
    checkVolumes(bodies, [3958, 24, 18]);
    expect(bounds(bodies[2].mesh).max[0]).toBe(10);
    expect(overlaps).toEqual([]);
    checkFlush(box, bodies);
  });

  it('cuts to the last underprint band, with a shared plane at each layer and a separate rim', async () => {
    const face = onBox('<g id="Mark"><rect width="10" height="10"/></g>');
    face.groups[0].underprint = [{ thickness: 0.4, color: '#ffffff' }, { thickness: 0.4, color: '#eeeeee' }];
    face.groups[0].outline = { edges: 'inner', width: 0.5, color: '#ff0000' };
    const { bodies, overlaps } = await roundTrip(await generate(box, face));
    expect(bodies.map((body) => body.name)).toEqual([
      'Model', 'Top: Mark', 'Top: Mark base 1', 'Top: Mark base 2', 'Top: Mark outline',
    ]);
    const [insert, first, second] = bodies.slice(1).map(({ mesh }) => bounds(mesh));
    expect(first.max[2]).toBe(insert.min[2]);
    expect(second.max[2]).toBe(first.min[2]);
    expect(second.min[2]).toBeCloseTo(-1.3, 3);
    expect(signedVolume(box) - signedVolume(bodies[0].mesh)).toBeCloseTo(100 * 0.5 + 81 * 0.8, 3);
    expect(overlaps).toEqual([]);
    checkFlush(box, bodies);
  });

  it('exports a dense grid of 400 islands with interleaved group bounds', async () => {
    const groups = Array.from({ length: 16 }, () => '');
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
      groups[x % 4 + 4 * (y % 4)] += `<rect x="${x}" y="${y}" width="0.5" height="0.5"/>`;
    }
    const svg = groups.map((shapes, i) => `<g id="tiles-${i}">${shapes}</g>`).join('');
    const start = performance.now();
    const face = onBox(svg);
    const imported = performance.now();
    const job = await generate(box, face);
    if (measure) console.log('400 islands', { importMs: imported - start, generateMs: performance.now() - imported });
    const { bodies, overlaps } = await roundTrip(job);
    expect(bodies).toHaveLength(17);
    expect(signedVolume(bodies[0].mesh)).toBeCloseTo(4000 - 400 * 0.5 ** 3, 3);
    expect(overlaps).toEqual([]);
  });

  it('grows and shrinks insert and pocket together by each group’s clearance', async () => {
    const face = centred(['Loose', 8, 6, '#ff0000'], ['Tight', 8, 6, '#00ff00']);
    place(face, 0, -5, 0);
    place(face, 1, 5, 0);
    face.groups[0].clearance = 0.2;
    face.groups[1].clearance = -0.2;
    const { bodies, overlaps } = await roundTrip(await generate(box, face));
    // A grown rectangle gains a strip per side and round corners, 16 segments to the circle.
    const grown = 8 * 6 + 2 * (8 + 6) * 0.2 + 8 * 0.2 ** 2 * Math.sin(Math.PI / 8);
    const loose = grown * 0.5, tight = 7.6 * 5.6 * 0.5;
    checkVolumes(bodies, [4000 - loose - tight, loose, tight]);
    expect(bounds(bodies[1].mesh).min[0]).toBeCloseTo(-9.2, 5);
    expect(bounds(bodies[2].mesh).min[0]).toBeCloseTo(1.2, 5);
    expect(overlaps).toEqual([]);
    checkFlush(box, bodies);
  });

  it('keeps the counters of typed text open in the inserts and solid in the model', async () => {
    const font = loadFont(new Uint8Array(readFileSync(new URL('../src/assets/fonts/AtkinsonHyperlegible-Bold.ttf', import.meta.url))), BUNDLED_FONT_ID, false);
    const face = createFace({ frame: FRAME, contours: FACE, triangles: [0], picker: 2, balance: [0, 0] }, 'Top');
    const { group, dropped } = addText(face, font, { text: 'oB', fontId: BUNDLED_FONT_ID, size: 6, spacing: 0, align: 'center' });
    expect(dropped).toEqual([]);
    // Counters wind against their outline, so the signed areas sum to the inked area.
    const inked = group.objects.reduce((sum, glyph) => sum + Math.abs(glyph.contours.reduce((area, ring) => area + signedArea(ring), 0)), 0);
    expect(group.objects.map((glyph) => glyph.contours.length)).toEqual([2, 3]);
    const { bodies, overlaps } = await roundTrip(await generate(box, face));
    expect(bodies.map((body) => body.name)).toEqual(['Model', 'Top: oB']);
    checkVolumes(bodies, [4000 - inked * 0.5, inked * 0.5]);
    expect(overlaps).toEqual([]);
    checkFlush(box, bodies);
  });

  it('trims an insert and its pocket to a curved shoulder', async () => {
    // Flat top for x in [-6, 6], then a faceted 4 mm radius down each side; z = 0 on top.
    const shoulder = Array.from({ length: 19 }, (_, i): Vec2 => {
      const angle = (90 - i * 5) * Math.PI / 180;
      return [6 + 4 * Math.cos(angle), -4 + 4 * Math.sin(angle)];
    });
    const profile: Vec2[] = [[-10, -10], [10, -10], ...shoulder.slice().reverse(), ...shoulder.map(([x, z]): Vec2 => [-x, z])];
    const section = new kernel.CrossSection(profile);
    const upright = section.extrude(20);
    const turned = upright.rotate([90, 0, 0]);
    const placed = turned.translate([0, 10, 0]);
    const source = toMesh(placed);
    const volume = placed.volume();
    for (const item of [section, upright, turned, placed]) item.delete();

    const face = onBox('<g id="Band"><rect width="16" height="6"/></g>', pick(source, [0, 0, 1]));
    face.groups[0].depth = -2;
    const job = await generate(source, face);
    expect(job.result.trimmed).toEqual(['Top: Band']);
    const { bodies, overlaps } = await roundTrip(job);
    // Cross-section of the insert: 2 mm deep over the flat, then down to the facets as far as x = 8.
    let side = 0;
    for (let i = 0; i < 6; i++) {
      const [x0, z0] = shoulder[i], [x1, z1] = shoulder[i + 1];
      side += (x1 - x0) * (2 + (z0 + z1) / 2);
    }
    expect(shoulder[6][0]).toBeCloseTo(8, 9);
    const insert = (12 * 2 + 2 * side) * 6;
    checkVolumes(bodies, [volume - insert, insert]);
    expect(overlaps).toEqual([]);
    checkFlush(source, bodies);
  });

  it('sits outward inserts on an uncut model and clips them at the face edge', async () => {
    const face = centred(['Badge', 8, 6, '#ff0000'], ['Tab', 8, 6, '#00ff00']);
    place(face, 0, -5, 0);
    place(face, 1, 10, 0); // Half of it hangs past x = 10.
    for (const group of face.groups) { group.depth = 1; group.direction = 'outward'; }
    const { bodies, overlaps } = await roundTrip(await generate(box, face));
    checkVolumes(bodies, [4000, 48, 24]);
    expect([bounds(bodies[1].mesh).min[2], bounds(bodies[1].mesh).max[2]]).toEqual([0, 1]);
    expect(bounds(bodies[2].mesh).max[0]).toBe(10);
    expect(overlaps).toEqual([]);
    checkPairs(bodies);
  });

  it('cuts two faces into one model and names inserts that collide inside the shared edge', async () => {
    const top = onBox('<g id="Lid"><rect width="4" height="6"/></g>', pick(box, [0, 0, 1]));
    const side = onBox('<g id="Wall"><rect width="6" height="4" fill="#ff0000"/></g>', pick(box, [1, 0, 0]), 'Side');
    for (const face of [top, side]) face.groups[0].depth = -1;
    top.shared.x = 8; // x in [6, 10].
    side.shared.y = 3; // The side face is centred at z = -5, so this is z in [-4, 0].
    const { bodies, overlaps } = await roundTrip(await generate(box, top, side));
    expect(bodies.map((body) => body.name)).toEqual(['Model', 'Top: Lid', 'Side: Wall']);
    // Both claim x in [9, 10], y in [-3, 3], z in [-1, 0]; the model loses it once.
    checkVolumes(bodies, [4000 - (24 + 24 - 6), 24, 24]);
    expect(overlaps).toEqual([['Top: Lid', 'Side: Wall']]);
    checkPairs(bodies, (i) => i === 0 ? 0 : 6);
  });

  it('cuts the expected pocket into a mirrored 3MF model', async () => {
    const files = unzipSync(slicer3mf([{ object: 2, id: 1, file: 'object_1.model', size: [20, 20, 10], at: [11, 0, -5] }]));
    const key = '3D/3dmodel.model';
    files[key] = strToU8(strFromU8(files[key]).replace('printable="1"', 'printable="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"'));
    const [{ mesh: source }] = parse3mf(zipSync(files).slice().buffer);
    const face = onBox('<g id="Mark"><rect width="8" height="6"/></g>', pick(source, [0, 0, 1]));
    face.groups[0].depth = -2;
    const { bodies, overlaps } = await roundTrip(await generate(source, face));
    checkVolumes(bodies, [4000 - 96, 96]);
    expect(bounds(bodies[0].mesh).min[0]).toBe(-21);
    expect(overlaps).toEqual([]);
    checkFlush(source, bodies);
  });

  it('keeps material balanced for seeded random placements', async () => {
    const seed = Number(process.env.INLAYR_SEED ?? 20261231);
    console.log(`Random placements: INLAYR_SEED=${seed}`);
    let state = seed >>> 0;
    // Mulberry32: small, and identical on every platform.
    const random = (from: number, to: number) => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), state | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return from + (to - from) * (((t ^ (t >>> 14)) >>> 0) / 2 ** 32);
    };
    expect(sourceBodies(box).meshes).toHaveLength(1);
    for (let run = 0; run < 12; run++) {
      const shapes = ['#ff0000', '#00ff00'].map((fill) => ({
        fill, width: random(2, 12), height: random(2, 12), depth: random(0.2, 3),
        // The centre stays on the face, so every shape leaves a body; the rest may hang off.
        x: random(-9, 9), y: random(-9, 9), rotation: random(0, 360),
      }));
      const context = `INLAYR_SEED=${seed} run ${run} ${JSON.stringify(shapes)}`;
      const face = centred(['A', shapes[0].width, shapes[0].height, shapes[0].fill], ['B', shapes[1].width, shapes[1].height, shapes[1].fill]);
      const onFace = shapes.map(({ width, height, depth, x, y, rotation }, i) => {
        place(face, i, x, y, rotation);
        face.groups[i].depth = -depth;
        const angle = rotation * Math.PI / 180;
        const corners = rectangle(-width / 2, -height / 2, width / 2, height / 2)
          .map(([u, v]): Vec2 => [x + u * Math.cos(angle) - v * Math.sin(angle), y + u * Math.sin(angle) + v * Math.cos(angle)]);
        return clipPolygon(corners, FACE[0]);
      });
      const [a, b] = onFace.map((ring, i) => Math.abs(signedArea(ring)) * shapes[i].depth);
      const common = Math.abs(signedArea(clipPolygon(onFace[0], onFace[1]))) * Math.min(shapes[0].depth, shapes[1].depth);
      const { bodies, overlaps } = await roundTrip(await generate(box, face));
      const measured = bodies.map((body) => signedVolume(body.mesh));
      for (const [i, expected] of [4000 - (a + b - common), a, b].entries()) {
        expect(Math.abs(measured[i] - expected), context).toBeLessThanOrEqual(1e-2);
      }
      checkPairs(bodies, (i) => i === 0 ? 0 : common, 1e-2);
      // A sliver at the diagnostic's own threshold may go either way.
      if (common === 0) expect(overlaps, context).toEqual([]);
      else if (common > 1e-2) expect(overlaps, context).toEqual([['Top: A', 'Top: B']]);
    }
  });
});
