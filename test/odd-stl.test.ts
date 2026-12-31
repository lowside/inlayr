/**
 * Whatever v0.2.0 opened still opens (spec 0048 AC20): projects around text STLs
 * written in odd ways, held against that release's own reader.
 */
import { JSDOM } from 'jsdom';
import { beforeAll, describe, expect, it } from 'vitest';
import { selectFace } from '../src/core/faces';
import { kernelReady, manifoldKernel, solidFromMesh } from '../src/core/geometry';
import type { MeshData } from '../src/core/mesh';
import { openProject, readNewModel } from '../src/core/model-file';
import type { OpenedProject } from '../src/core/model-file';
import { parse, serialize } from '../src/core/project';
import type { ClipScope } from '../src/core/project';
import { addArtwork, createFace, jobTarget } from '../src/core/workspace';
import { oneGroupSvg } from './e2e/fixtures';
import { oddStls } from './odd-stl-fixtures';

const DOMParser = new JSDOM('').window.DOMParser as unknown as typeof globalThis.DOMParser;
const quantize = (v: number) => Math.round(v * 1e6) / 1e6;

/** A copy of v0.2.0's `readAsciiStl`, which its projects opened with. */
function readAsV020(text: string): MeshData {
  const re = /vertex\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)/g;
  const map = new Map<string, number>();
  const verts: number[] = [], tris: number[] = [];
  let m: RegExpExecArray | null;
  let current: number[] = [];
  while ((m = re.exec(text)) !== null) {
    const x = quantize(parseFloat(m[1])), y = quantize(parseFloat(m[2])), z = quantize(parseFloat(m[3]));
    const key = `${x},${y},${z}`;
    let index = map.get(key);
    if (index === undefined) {
      index = verts.length / 3;
      map.set(key, index);
      verts.push(x, y, z);
    }
    current.push(index);
    if (current.length === 3) {
      tris.push(...current);
      current = [];
    }
  }
  return { vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tris) };
}

/** What a project from before version 15 with one face on `triangle` holds, or null when v0.2.0 refused it. */
async function savedByV020(text: string, triangle: number, scope: ClipScope): Promise<string | null> {
  const mesh = readAsV020(text);
  try {
    const face = createFace(selectFace(mesh, triangle), 'Top');
    face.scope = scope;
    addArtwork(face, oneGroupSvg, 'logo.svg', 'fill', { DOMParser });
    const workspace = { faces: [face], activeFaceId: face.id, slots: [], sourceSlot: 1 };
    solidFromMesh(manifoldKernel(), jobTarget(mesh, workspace)).delete();
    const project = JSON.parse(await serialize({ ...workspace, model: { name: 'box.stl', bytes: new TextEncoder().encode(text) }, fonts: [] }));
    return JSON.stringify({ ...project, version: 14 });
  } catch {
    return null;
  }
}

/** Opens a project as the app does: the job is refused unless its target is a solid. */
async function open(text: string): Promise<OpenedProject> {
  const opened = openProject(await parse(text), { DOMParser });
  solidFromMesh(manifoldKernel(), jobTarget(opened.mesh, opened.workspace)).delete();
  return opened;
}

async function save(text: string, { workspace, reading }: OpenedProject): Promise<string> {
  const { project, modelBytes, fonts } = await parse(text);
  return serialize({ ...workspace, model: { name: project.model.name, bytes: modelBytes, reading }, fonts });
}

const corners = ({ triVerts, vertProperties }: MeshData): number[] =>
  Array.from(triVerts).flatMap((i) => Array.from(vertProperties.subarray(3 * i, 3 * i + 3)));

beforeAll(() => kernelReady);

describe('a saved project with an odd text STL', () => {
  it('AC20: opens whenever v0.2.0 opened it, and reads the same where that was right', async () => {
    const wrong: string[] = [];
    let opens = 0, right = 0, kept = 0;
    for (const { text, meant, damaged } of oddStls(400, 48)) {
      const old = corners(readAsV020(text));
      const wasRight = old.length === meant.length && meant.every((value, i) => Math.fround(value) === old[i]);
      // A face on the first body and one on the last, each cutting its body or the whole model.
      for (const [triangle, scope] of [[2, 'owning-body'], [old.length / 9 - 1, 'whole-source']] as const) {
        const project = await savedByV020(text, triangle, scope);
        if (!project) continue;
        opens++;
        try {
          const opened = await open(project);
          if (opened.reading) kept++;
          if (wasRight) {
            right++;
            expect(corners(opened.mesh)).toEqual(old);
            expect(opened.workspace.faces[0].triangles[0]).toBe(JSON.parse(project).faces[0].triangle);
            if (!damaged) expect(opened.notices).toEqual([]);
          }
          const saved = await save(project, opened);
          const again = await open(saved);
          expect(corners(again.mesh)).toEqual(corners(opened.mesh));
          expect(await save(saved, again)).toBe(saved);
        } catch (error) {
          wrong.push(`${error}\n${text}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    // The set reaches every way through: opened, read right, and kept as v0.2.0 read it.
    expect(opens).toBeGreaterThan(300);
    expect(right).toBeGreaterThan(200);
    expect(kept).toBeGreaterThan(10);
  }, 60_000);

  const [open1, loop, endLoop, end] = ['facet normal 0 0 1', 'outer loop', 'endloop', 'endfacet'];
  /** Two boxes, 50 mm apart; `second` changes the corners of the second. */
  function boxes(second: (corner: string, index: number) => string, words = [open1, loop, endLoop, end]): string {
    const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    let index = 0;
    const lines = [0, 50].flatMap((x) => {
      const v = [[x, 0, 0], [x + 20, 0, 0], [x + 20, 20, 0], [x, 20, 0], [x, 0, 5], [x + 20, 0, 5], [x + 20, 20, 5], [x, 20, 5]];
      return faces.flatMap((face) => [words[0], words[1], ...face.map((i) => {
        const corner = `vertex ${v[i].join(' ')}`;
        return x ? second(corner, index++) : corner;
      }), words[2], words[3]]);
    });
    return ['solid part', ...lines.filter(Boolean), 'endsolid part', ''].join('\n');
  }
  const damagedLine = (text: string, corner: RegExp) => text.split('\n').findIndex((line) => corner.test(line)) + 1;
  const notice = (line: number) => `box.stl has a damaged number on line ${line}, so its size or shape may be wrong. Export it again as a binary STL and load it with Replace. That starts a new job.`;

  it.each([
    ['end loop and end facet', [open1, loop, 'end loop', 'end facet']],
    ['end_loop and end_facet', [open1, loop, 'end_loop', 'end_facet']],
    ['no end words', [open1, loop, '', '']],
    ['outerloop', [open1, 'outerloop', endLoop, end]],
    ['facet and loop alone', ['facet', 'loop', endLoop, end]],
  ])('AC20: reads a unit after a number in a file with %s', async (_, words) => {
    const text = boxes((corner, i) => (i === 0 ? `${corner}mm` : corner), words);
    for (const scope of ['whole-source', 'owning-body'] as const) {
      const opened = await open((await savedByV020(text, 2, scope))!);
      expect(corners(opened.mesh)).toEqual(corners(readAsV020(text)));
      expect(opened.notices.map((entry) => entry.text)).toEqual([notice(damagedLine(text, /mm$/))]);
      expect(opened.reading).toBeUndefined();
    }
    expect(() => readNewModel('box.stl', new TextEncoder().encode(text).buffer)).toThrow('was not loaded');
  });

  it.each([
    ['nothing after it', (corner: string) => corner.replace(/ \S+$/, '')],
    ['only an exponent', (corner: string) => corner.replace(/\S+$/, 'e5')],
  ])('AC20: a corner with %s keeps the place v0.2.0 gave it', async (_, edit) => {
    const text = boxes((corner, i) => (i === 4 ? edit(corner) : corner));
    const opened = await open((await savedByV020(text, 2, 'owning-body'))!);
    expect(corners(opened.mesh)).toEqual(corners(readAsV020(text)));
    expect(opened.notices.map((entry) => entry.text)).toEqual([notice(damagedLine(text, /^vertex( \d+){2}( e5)?$/))]);
  });

  it.each(['whole-source', 'owning-body'] as const)('AC20: keeps v0.2.0\'s reading, for good, when the corrected one is not a solid (%s)', async (scope) => {
    // Read as written, this corner of the second box stands 4.5 mm off the others.
    const text = boxes((corner, i) => (i === 6 ? corner.replace(/5$/, '5e-1') : corner));
    const project = (await savedByV020(text, 2, scope))!;
    const opened = await open(project);
    expect(opened.reading).toBe('v0.2.0');
    expect(opened.corrected).toBe(false);
    expect(opened.workspace.faces).toHaveLength(1);
    expect(corners(opened.mesh)).toEqual(corners(readAsV020(text)));
    expect(opened.notices.map((entry) => entry.text)).toEqual([notice(damagedLine(text, /e-1$/))]);

    const saved = await save(project, opened);
    expect(JSON.parse(saved)).toMatchObject({ version: 15, model: { reading: 'v0.2.0' } });
    // Another face, or none, does not change how the model is read.
    const again = await open(JSON.stringify({ ...JSON.parse(saved), faces: [], activeFaceId: null }));
    expect(again).toMatchObject({ mesh: opened.mesh, notices: opened.notices, reading: 'v0.2.0' });
    await expect(parse(JSON.stringify({ ...JSON.parse(saved), model: { ...JSON.parse(saved).model, reading: 'v9' } }))).rejects.toThrow('saved by a newer inlayr');
  });
});
