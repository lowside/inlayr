/**
 * Projects whose model an earlier version read wrongly open corrected (spec 0048).
 * The v0.1.3 and v0.2.0 files were written by those releases' own code.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import { correctedName } from '../src/core/file-name';
import { cutPockets, kernelReady } from '../src/core/geometry';
import { bounds, signedVolume } from '../src/core/mesh';
import { openProject, readNewModel } from '../src/core/model-file';
import { newFiles } from '../src/core/new-files';
import type { OpenedProject } from '../src/core/model-file';
import { parse, PROJECT_VERSION, serialize, sha256 } from '../src/core/project';
import { loadFont } from '../src/core/text';
import { generateBodies } from '../src/core/workspace';
import { boxStl, hollowBoxStl } from './e2e/fixtures';

// openProject is synchronous and needs the kernel for a project saved before version 15.
await kernelReady;

const DOMParser = new JSDOM('').window.DOMParser as unknown as typeof globalThis.DOMParser;
const file = (name: string) => readFileSync(new URL(`./project-${name}.inlayr`, import.meta.url), 'utf8');

async function open(text: string): Promise<OpenedProject> {
  const parsed = await parse(text);
  const fonts = new Map(parsed.fonts.map((font) => [font.id, loadFont(font.bytes, font.id, true)]));
  return openProject(parsed, { DOMParser, fonts: (id) => fonts.get(id) });
}

/** Volumes of the bodies an export holds, the pocketed model first, then by group name. */
async function exported({ mesh, workspace }: OpenedProject): Promise<[string, number][]> {
  const { bodies, inserts } = await generateBodies(mesh, workspace.faces);
  const cut = await cutPockets(mesh, inserts.filter((entry) => entry.art.direction === 'inward'));
  return [...cut.map((part): [string, number] => ['Model', signedVolume(part.mesh)]), ...bodies.map((body): [string, number] => [body.name.replace(/^.*?: /, ''), signedVolume(body.mesh)])];
}

async function expectExport(opened: OpenedProject, expected: [string, number][]): Promise<void> {
  const bodies = await exported(opened);
  expect(bodies.map(([name]) => name)).toEqual(expected.map(([name]) => name));
  bodies.forEach(([, volume], i) => expect(volume).toBeCloseTo(expected[i][1], 2));
}

async function save(text: string, opened: OpenedProject): Promise<string> {
  const { project, modelBytes, fonts } = await parse(text);
  return serialize({ ...opened.workspace, model: { name: project.model.name, bytes: modelBytes }, fonts });
}

/** `text`, as a project in the current version standing on another model. */
async function onModel(text: string, name: string, bytes: Uint8Array): Promise<string> {
  const project = JSON.parse(await save(text, await open(text)));
  project.model = { name, data: Buffer.from(bytes).toString('base64'), sha256: await sha256(bytes) };
  return JSON.stringify(project);
}

/** An STL with every triangle written the other way round. */
function reversed(stl: Uint8Array): Uint8Array {
  const out = stl.slice();
  for (let at = 84; at < out.length; at += 50) out.copyWithin(at + 24, at + 36, at + 48), out.set(stl.subarray(at + 24, at + 36), at + 36);
  return out;
}

/** What v0.1.3 saved for a text STL: its project of the 20 mm plate, or of the three bodies with artwork on the first, holding other text. */
async function onText(name: 'v0.1.3-unit' | 'v0.1.3-bodies', edit: (stl: string) => string): Promise<string> {
  const project = JSON.parse(file(name));
  const stl = Buffer.from(project.model.data, 'base64').toString().replaceAll('5mm', '5').replaceAll('e-01', '');
  const bytes = new TextEncoder().encode(edit(stl));
  Object.assign(project.model, { data: Buffer.from(bytes).toString('base64'), sha256: await sha256(bytes) });
  project.faces.length = 1;
  return JSON.stringify(project);
}

const texts = (opened: OpenedProject) => opened.notices.map((notice) => notice.text);
const insideOut = 'A body in box.stl is inside out, so inlays in it come out empty. Repair it in your slicer or CAD program and load it with Replace. That starts a new job.';

afterEach(() => { newFiles.stlExponents = newFiles.mirrored3mf = true; });

describe('a project saved before version 15', () => {
  it('AC10: opens a plate at its true height with its faces and groups', async () => {
    const text = file('v0.1.3-plate');
    const opened = await open(text);
    expect(bounds(opened.mesh)).toEqual({ min: [0, 0, 0], max: [40, 30, Math.fround(0.8)] });
    expect(opened.notices).toEqual([{
      text: 'box.stl was read as 40 × 30 × 8 mm before. It is now read correctly, as 40 × 30 × 0.8 mm. Check placement and depth on Top and Left before you export.',
      face: expect.objectContaining({ label: 'Top' }),
    }]);
    expect(opened.corrected).toBe(false);
    const saved = JSON.parse(await save(text, opened)).faces, before = JSON.parse(text).faces;
    for (const [i, face] of saved.entries()) {
      expect(face).toMatchObject({ id: before[i].id, label: before[i].label, triangle: before[i].triangle, shared: before[i].shared });
      expect(face.groups).toMatchObject(before[i].groups);
    }
    const [[, model], [, top]] = await exported(opened);
    expect(top).toBeCloseTo(6 * 6 * 0.4, 2);
    expect(model).toBeLessThan(40 * 30 * 0.8 - 6 * 6 * 0.4 + 0.01);
  });

  it.each(['v0.1.3-mirrored', 'v0.2.0-mirrored', 'v0.2.0-turned'])('AC10: %s exports a pocket of the right volume', async (name) => {
    const opened = await open(file(name));
    expect(texts(opened)).toEqual(['Plate in box.3mf is mirrored, and was read inside out before. It is now read correctly, so artwork on Top has moved to the other side of that face. Check its placement and depth before you export.']);
    expect(opened.notices[0].face?.label).toBe('Top');
    await expectExport(opened, [['Model', 4000 - 72], ['logo', 72]]);
  });

  it('AC4: outward artwork on a mirrored object stands above the face', async () => {
    const project = JSON.parse(file('v0.1.3-mirrored'));
    Object.assign(project.faces[0].groups[0], { depth: 2, direction: 'outward' });
    const opened = await open(JSON.stringify(project));
    const { bodies } = await generateBodies(opened.mesh, opened.workspace.faces);
    expect(signedVolume(bodies[0].mesh)).toBeCloseTo(72, 2);
    expect(bounds(bodies[0].mesh).min[2]).toBeCloseTo(10, 5);
    expect(bounds(bodies[0].mesh).max[2]).toBeCloseTo(12, 5);
  });

  it('AC10: keeps the size a unit after a number gave, and names the line', async () => {
    const opened = await open(file('v0.1.3-unit'));
    expect(texts(opened)).toEqual([expect.stringMatching(/^box\.stl has a damaged number on line \d+, so its size or shape may be wrong\. Export it again as a binary STL and load it with Replace\. That starts a new job\.$/)]);
    await expectExport(opened, [['Model', 1985.6], ['logo', 14.4]]);
  });

  it.each([
    ['a comment under the name', (stl: string) => stl.replace('\n', '\n# 36 vertex records follow\n')],
    ['a count before the first facet', (stl: string) => stl.replace('\n', '\nvertex count 36\n')],
    ['a comment after the end', (stl: string) => `${stl}; vertex count: 8\n`],
    ['an uppercase SOLID name', (stl: string) => stl.replace('solid unit', 'SOLID low vertex part')],
    ['a comment that ends on the word, before a corner', (stl: string) => stl.replace('outer loop\n', 'outer loop\n# first vertex\n')],
    ['a comment with numbers and commas', (stl: string) => stl.replace('\n', '\n# vertex 8, 12, 6\n')],
  ])('AC18: the word vertex in %s changes nothing', async (_, edit) => {
    const opened = await open(await onText('v0.1.3-unit', edit));
    expect(opened.notices).toEqual([]);
    expect(opened.mesh).toEqual((await open(await onText('v0.1.3-unit', (stl) => stl))).mesh);
    await expectExport(opened, [['Model', 1985.6], ['logo', 14.4]]);
  });

  it.each([
    ['nan', (stl: string) => stl.replace(/10(\s+endloop\s+endfacet\s+endsolid bodies\s*)$/, 'nan$1')],
    ['inf', (stl: string) => stl.replace(/10(\s+endloop\s+endfacet\s+endsolid bodies\s*)$/, 'inf$1')],
    ['a doubled sign', (stl: string) => stl.replace(/10(\s+endloop\s+endfacet\s+endsolid bodies\s*)$/, '--5$1')],
    ['a file cut off inside a corner', (stl: string) => stl.replace(/ 10\s+endloop\s+endfacet\s+endsolid bodies\s*$/, '')],
  ])('AC18: a corner lost to %s opens as it was, with the notice', async (_, edit) => {
    const whole = await open(await onText('v0.1.3-bodies', (stl) => stl));
    const project = JSON.parse(await onText('v0.1.3-bodies', edit));
    const opened = await open(JSON.stringify(project));
    const stl = Buffer.from(project.model.data, 'base64').toString();
    const line = stl.slice(0, stl.lastIndexOf('vertex')).split('\n').length;
    expect(texts(opened)).toEqual([`box.stl has a damaged number on line ${line}, so its size or shape may be wrong. Export it again as a binary STL and load it with Replace. That starts a new job.`]);
    expect(opened.mesh.triVerts).toEqual(whole.mesh.triVerts.slice(0, -3));
    expect(opened.workspace.faces.map((face) => face.label)).toEqual(['Top']);
    // As in v0.2.0, an intact body exports once the face cuts only its own.
    opened.workspace.faces[0].scope = 'owning-body';
    const { bodies } = await generateBodies(opened.mesh, opened.workspace.faces);
    expect(signedVolume(bodies[0].mesh)).toBeCloseTo(14.4, 2);
  });

  // Volumes the release before this change exported.
  it.each<[string, [string, number][]]>([
    ['v0.1.3-badge', [['Model', 3959.5], ['disc', 25.691], ['star', 5.662], ['Group', 40.5]]],
    ['v0.1.3-hollow', [['Model', 6184], ['stripe', 200]]],
    ['v12', [['Model', 3993.388], ['left', 3.306], ['right', 3.306]]],
    ['v12-strokes', [['Model', 3999.354], ['lines', 0.646]]],
    ['v13', [['Model', 3959.5], ['art', 40.5], ['guides', 0.405], ['Ungrouped', 0.405]]],
  ])('AC10: %s exports the same bodies as before, without a notice', async (name, bodies) => {
    const opened = await open(file(name));
    expect(opened.notices).toEqual([]);
    await expectExport(opened, bodies);
  });

  it('AC11: keeps the first body\'s face and leaves out the one whose number moved', async () => {
    const text = file('v0.1.3-bodies');
    const opened = await open(text);
    expect(opened.corrected).toBe(true);
    expect(texts(opened)).toEqual([
      'box.stl was read with the wrong shape before. It is now read correctly. Check placement and depth on Top before you export.',
      'Side was left out with logo.svg, because that part of box.stl was misread before. Click the face on the model and add the artwork again. The project you opened is unchanged.',
    ]);
    expect(opened.notices[1].face).toBeUndefined();
    expect(opened.workspace.faces.map((face) => face.label)).toEqual(['Top']);
    expect(opened.workspace.activeFaceId).toBe(opened.workspace.faces[0].id);
    const [kept] = JSON.parse(await save(text, opened)).faces, [before] = JSON.parse(text).faces;
    expect(kept).toMatchObject({ triangle: before.triangle, shared: before.shared });
    await expectExport(opened, [['Model', 4000 - 14.4], ['Model', 0.6 * 20 * 10], ['Model', 4000], ['logo', 14.4]]);
  });

  it('AC11: names the corrected job within the length a file name keeps', () => {
    expect(correctedName('keycap')).toBe('keycap (corrected)');
    expect(correctedName('x'.repeat(200))).toMatch(/^x+ \(corrected\)$/);
    expect(correctedName('x'.repeat(200)).length).toBeLessThanOrEqual(100);
  });

  it.each(['v0.1.3-plate', 'v0.1.3-bodies', 'v0.1.3-mirrored', 'v0.2.0-turned'])('AC14: %s saves in the current version, then opens without that notice and saves the same bytes', async (name) => {
    const text = file(name);
    const saved = await save(text, await open(text));
    expect(JSON.parse(saved).version).toBe(PROJECT_VERSION);
    for (const face of JSON.parse(saved).faces) for (const artwork of face.artworks) expect(artwork.parser).toBe(name.startsWith('v0.2.0') ? 2 : 1);
    const again = await open(saved);
    expect(again.notices).toEqual([]);
    expect(await save(saved, again)).toBe(saved);
  });
});

describe('the switches for new files', () => {
  const modelOf = (name: string) => {
    const { model } = JSON.parse(file(name));
    return { name: model.name as string, buffer: new Uint8Array(Buffer.from(model.data, 'base64')).buffer };
  };

  it.each(['v0.1.3-plate', 'v0.1.3-mirrored'])('AC15: off, they leave a saved %s alone', async (name) => {
    const text = file(name);
    const saved = await save(text, await open(text));
    const on = await exported(await open(saved));
    newFiles.stlExponents = newFiles.mirrored3mf = false;
    const opened = await open(saved);
    expect(opened.notices).toEqual([]);
    expect(await exported(opened)).toEqual(on);
  });

  it('AC15: off, they refuse new files of that kind only', () => {
    const plate = modelOf('v0.1.3-plate'), mirrored = modelOf('v0.1.3-mirrored');
    expect(bounds(readNewModel(plate.name, plate.buffer).mesh).max[2]).toBeCloseTo(0.8);
    expect(signedVolume(readNewModel(mirrored.name, mirrored.buffer).mesh)).toBeCloseTo(4000);
    newFiles.stlExponents = newFiles.mirrored3mf = false;
    expect(() => readNewModel(plate.name, plate.buffer)).toThrow('writes “8.000000e-01”, a negative exponent');
    expect(() => readNewModel(mirrored.name, mirrored.buffer)).toThrow(/Apply the mirror .* save it again/);
    expect(readNewModel('box.stl', boxStl().slice().buffer).notices).toEqual([]);
  });
});

describe('a model with a fault of its own', () => {
  it('AC5: a new inside-out STL loads with its notice; a cavity is no fault', () => {
    const load = (stl: Uint8Array) => readNewModel('box.stl', stl.slice().buffer).notices;
    expect(load(reversed(boxStl()))).toEqual([{ text: insideOut }]);
    expect(load(boxStl())).toEqual([]);
    expect(load(hollowBoxStl())).toEqual([]);
    expect(load(hollowBoxStl(true))).toEqual([]);
  });

  it('AC17: a project in the current version says so on every open', async () => {
    const unit = file('v0.1.3-unit');
    const again = await save(unit, await open(unit));
    expect(texts(await open(again))).toEqual([expect.stringContaining('has a damaged number on line')]);
    expect(texts(await open(await onModel(unit, 'box.stl', reversed(boxStl(20, 20, 5, [0, 0, 0])))))).toEqual([insideOut]);
  });
});
