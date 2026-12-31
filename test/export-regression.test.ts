/** Spec 0002: inspect the meshes a slicer receives, not the preview or the 2D paths. */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { output, type ExportState } from '../src/app/export';
import { selectFace } from '../src/core/faces';
import { edgeCounts, kernelReady, manifoldKernel, solidFromMesh } from '../src/core/geometry';
import { contoursBounds, defaultPlacement, fitScaleInBox } from '../src/core/groups';
import { bounds, signedVolume, type MeshData } from '../src/core/mesh';
import { artworkOverlaps } from '../src/core/overlap';
import { parseStl } from '../src/core/stl';
import { assignSlots, sourcePalette } from '../src/core/filaments';
import { parse3mf, writeFilament3mf, type ImportedBody } from '../src/core/threemf';
import { createFace, generateBodies, importArtwork, type FaceWork, type Generated } from '../src/core/workspace';
import { boxSolid, FACE, FRAME, toMesh } from './fixtures';

await kernelReady;
const kernel = manifoldKernel();
const solid = boxSolid(kernel);
const box = toMesh(solid);
solid.delete();
const dom = new JSDOM();
const options = { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser };
const measure = process.env.INLAYR_EXPORT_METRICS === '1';

/** Synthetic drawings use one SVG unit per millimetre and the default flush depth. */
function onBox(shapes: string) {
  const face = createFace({ frame: FRAME, contours: FACE, triangles: [0] }, 'Top');
  importArtwork(face, `<svg xmlns="http://www.w3.org/2000/svg">${shapes}</svg>`, 'test.svg', 'fill', options);
  face.shared = defaultPlacement();
  return face;
}

async function generate(source: MeshData, face: FaceWork) {
  const palette = sourcePalette();
  assignSlots({ faces: [face], ...palette });
  const result = await generateBodies(source, [face], palette.slots);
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
function checkPairs(bodies: ImportedBody[], expected: (i: number, j: number) => number = () => 0) {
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
          expect(Math.abs(volume - expected(i, j)), pair).toBeLessThanOrEqual(1e-6);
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
});
