import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { parse, serialize, PROJECT_VERSION } from '../src/core/project';
import type { SerializeFace } from '../src/core/project';
import { createGroup } from '../src/core/groups';
import { mergeSlot } from '../src/core/filaments';
import { applyColor } from '../src/core/group-colors';
import type { Group, Placement } from '../src/core/groups';
import { ARTWORK_PARSER } from '../src/core/svg-artwork';
import type { Artwork } from '../src/core/svg-artwork';
import { selectFace } from '../src/core/faces';
import { parseStl } from '../src/core/stl';
import { addFace, importArtwork, prepareArtworkCopy, restoreWorkspace } from '../src/core/workspace';
import type { Workspace } from '../src/core/workspace';
import { boxStl } from './e2e/fixtures';
import { svg } from './import-fixtures';
import baseline from './import-baseline.json';

const placement = (over: Partial<Placement> = {}): Placement => ({ x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, ...over });
const art = (name: string): Artwork => ({
  name, color: '#ff0000', contours: [], regions: [], fillRule: 'evenodd',
  direction: 'outward', depth: 1, group: null, bounds: { min: [0, 0], max: [1, 1] },
});

const objects = [art('a'), art('b'), art('c')];
const model = { name: 'scales.stl', bytes: new Uint8Array([1, 2, 3, 4, 5]) };

const face = (groups: Group[], over: Partial<SerializeFace> = {}): SerializeFace => ({
  id: 'face-7', label: 'Left', scope: 'owning-body', triangles: [42, 43], picker: 2, wall: { triangle: 42, picker: 1 },
  artworks: [{ name: 'ruby.svg', text: '<svg/>', strokeMode: 'fill', parser: 3 }],
  shared: placement({ scaleX: 1.2, scaleY: 1.2 }), balance: [0, 0], objects, groups, texts: [], ...over,
});

const input = (groups: Group[]) => ({ model, faces: [face(groups)], activeFaceId: 'face-7' });

/** What version 17 adds to an older file: the wall goes by the saved triangle, and nothing follows it (spec 0047). */
function addWalls(file: { faces: { triangle: number; wall?: object; groups: { wrap?: boolean }[] }[] }): void {
  for (const entry of file.faces) {
    entry.wall = { triangle: entry.triangle, picker: 1 };
    for (const group of entry.groups) group.wrap = false;
  }
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('project files', () => {
  it('saves and reopens a merged slot table at the same project version (spec 0038 AC10)', async () => {
    const group = createGroup('Navy', [objects[0]], '#000080');
    group.slot = 4;
    group.underprint = [{ color: '#ffffff', thickness: 0.4, slot: 2 }];
    group.outline = { width: 0.5, color: '#abcdef', edges: 'outer', slot: 3 };
    const slots = ['#111111', '#222222', '#333333', '#444444'].map((color, i) => ({ color, name: `Spool ${i + 1}` }));
    const job = { ...input([group]), slots, sourceSlot: 3 };
    const version = JSON.parse(await serialize(job)).version;
    mergeSlot({ slots, sourceSlot: 3, faces: job.faces }, 2, 4);
    job.sourceSlot = 2;
    const saved = await serialize(job);
    expect(JSON.parse(saved).version).toBe(version);
    expect(version).toBe(PROJECT_VERSION);
    const { project } = await parse(saved);
    const reopened = project.faces[0].groups[0];
    expect([reopened.slot, reopened.underprint![0].slot, reopened.outline!.slot, project.sourceSlot]).toEqual([3, 3, 2, 2]);
    expect(reopened.color).toBe('#000080');
    expect(project.slots).toEqual([slots[0], slots[1], slots[2]]);
  });

  it('keeps the original SVG and slot numbers through colour edits on a migrated group', async () => {
    const group = createGroup('Navy', [objects[0]], '#000080');
    group.underprint = [{ color: '#ffffff', thickness: 0.4 }];
    const job = input([group]);
    job.faces[0].artworks[0].text = '<svg><rect fill="#ff0000"/></svg>';
    const original = JSON.parse(await serialize(job));
    const legacy = structuredClone(original);
    legacy.version = 9;
    delete legacy.slots;
    delete legacy.sourceSlot;
    delete legacy.faces[0].groups[0].slot;
    delete legacy.faces[0].groups[0].underprint[0].slot;
    const { project } = await parse(JSON.stringify(legacy));
    const migrated = project.faces[0].groups[0];
    const restored = { ...group, ...migrated, objects: group.objects };
    job.faces[0].groups = [restored];
    const palette = { slots: project.slots, sourceSlot: project.sourceSlot, faces: job.faces };
    applyColor(palette, [restored], 'fill', '#008000', () => {});
    applyColor(palette, [restored], 'base1', '#123456', () => {});
    applyColor(palette, [restored], 'outline', '#abcdef', () => {});
    const saved = JSON.parse(await serialize({ ...job, slots: project.slots, sourceSlot: project.sourceSlot }));
    expect(saved.version).toBe(PROJECT_VERSION);
    Object.assign(original.faces[0].groups[0], { name: 'Green', color: '#008000' });
    original.faces[0].groups[0].underprint[0].color = '#123456';
    original.slots[1].color = '#008000';
    original.slots[2].color = '#123456';
    expect(saved).toEqual(original);
  });

  it('keeps artwork colours intact when a full palette requires a nearest match', async () => {
    const slots = Array.from({ length: 16 }, (_, i) => ({ name: `Spool ${i + 1}`, color: i === 15 ? '#0011ff' : '#ffff00' }));
    const group = createGroup('Ink', [objects[0]], '#0012fa');
    const { project } = await parse(await serialize({ ...input([group]), slots, sourceSlot: 3 }));
    expect(project.slots).toEqual(slots);
    expect(project.faces[0].groups[0]).toMatchObject({ color: '#0012fa', slot: 16 });
    await expect(parse(JSON.stringify({ ...project, slots: [...slots, slots[0]] }))).rejects.toThrow('Invalid filament palette');
  });

  it('round-trips every authoring field', async () => {
    const group = createGroup('Skin', [objects[0], objects[2]], '#feb994');
    group.depth = -0.55;
    group.direction = 'inward';
    group.visible = false;
    group.fillRule = 'nonzero';
    group.placement = placement({ x: 1.25, y: -2.5, rotation: 30, scaleX: 0.75, scaleY: 0.6 });
    const text = await serialize(input([group]));
    const { project, modelBytes } = await parse(text);

    expect(project.version).toBe(PROJECT_VERSION);
    expect([...modelBytes]).toEqual([1, 2, 3, 4, 5]);
    expect(project.activeFaceId).toBe('face-7');
    const [saved] = project.faces;
    expect(saved).toMatchObject({ id: 'face-7', label: 'Left', triangle: 42 });
    expect(saved.shared.scaleX).toBe(1.2);
    expect(saved.shared.scaleY).toBe(1.2);
    expect(saved.artworks).toEqual([{ name: 'ruby.svg', text: '<svg/>', strokeMode: 'fill', parser: 3 }]);
    expect(saved.groups[0]).toMatchObject({ name: 'Skin', color: '#feb994', depth: -0.55, direction: 'inward', visible: false, fillRule: 'nonzero' });
    expect(saved.groups[0].placement).toEqual({ x: 1.25, y: -2.5, rotation: 30, scaleX: 0.75, scaleY: 0.6 });
    // Objects are stored as indexes, not copies.
    expect(saved.groups[0].objectIndexes).toEqual([0, 2]);
    // No outline was set, so none is written and the file says so explicitly.
    expect(saved.groups[0].outline).toBeNull();
  });

  it('round-trips an outline exactly, and an absent one reads as null', async () => {
    const outlined = createGroup('Skin', [objects[0]], '#feb994');
    outlined.outline = { width: 0.45, color: '#e8e8e8', edges: 'both', material: 'White base' };
    const bare = createGroup('Fur', [objects[1]], '#00ff00');
    const { project } = await parse(await serialize(input([outlined, bare])));
    expect(project.faces[0]!.groups[0]!.outline).toEqual({ width: 0.45, color: '#e8e8e8', edges: 'both', material: 'White base', slot: 4 });
    expect(project.faces[0]!.groups[1]!.outline).toBeNull();
    // A second save of the same groups is byte-identical, so the field is
    // written in one form only.
    const resaved = (groups: typeof outlined[]) => serialize(input(groups));
    const strip = (text: string) => text.replace(/"id": "group-[^"]*"/g, '"id": "-"');
    expect(strip(await resaved([outlined, bare]))).toBe(strip(await resaved([outlined, bare])));
  });

  it('migrates a version 6 file with no outline and no cluster stored', async () => {
    const text = await serialize(input([createGroup('Skin', [objects[0]], '#feb994')]));
    // Hand it back as the version this change started from.
    const v6 = JSON.parse(text);
    v6.version = 6;
    // v6 faces used artwork/strokeMode; simulate by lifting current artworks[] back.
    for (const f of v6.faces) { f.artwork = f.artworks?.[0] ? { name: f.artworks[0].name, text: f.artworks[0].text } : null; f.strokeMode = 'fill'; delete f.artworks; }
    for (const group of v6.faces.flatMap((entry: { groups: unknown[] }) => entry.groups)) delete group.outline;
    const { project } = await parse(JSON.stringify(v6));
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.faces[0]!.groups[0]!.outline).toBeNull();
    // The cluster is derived on every generate, never stored; the re-saved file
    // carries only what each group asks for.
    const saved = JSON.parse(await serialize(input([createGroup('Skin', [objects[0]], '#feb994')])));
    expect(Object.keys(saved.faces[0].groups[0])).not.toContain('cluster');
  });

  it('preserves a per-group layer height and leaves it absent in v6', async () => {
    const group = createGroup('Ruby', [objects[0]], '#ff0000');
    group.layerHeight = 0.12;
    const saved = JSON.parse(await serialize(input([group])));
    expect((await parse(JSON.stringify(saved))).project.faces[0].groups[0].layerHeight).toBe(0.12);
    // Simulate v6: restore old artwork/strokeMode shape, remove artworks, remove layerHeight.
    saved.version = 6;
    for (const f of saved.faces) { f.artwork = f.artworks?.[0] ? { name: f.artworks[0].name, text: f.artworks[0].text } : null; f.strokeMode = 'fill'; delete f.artworks; }
    delete saved.faces[0].groups[0].layerHeight;
    expect((await parse(JSON.stringify(saved))).project.faces[0].groups[0].layerHeight).toBeUndefined();
  });

  it('keeps every face with its own artworks list, and a face that has none yet', async () => {
    const right = face([createGroup('Wolf', [objects[1]], '#00ff00')], { id: 'face-8', label: 'Right', triangles: [9], artworks: [{ name: 'wolf.svg', text: '<svg id="w"/>', strokeMode: 'stroke', parser: 3 }] });
    const empty = face([], { id: 'face-9', label: 'Spine', triangles: [3], artworks: [] });
    const { project } = await parse(await serialize({ model, faces: [face([]), right, empty], activeFaceId: 'face-8' }));
    expect(project.faces.map((saved) => [saved.label, saved.triangle, saved.artworks[0]?.name ?? null, saved.artworks[0]?.strokeMode ?? null])).toEqual([
      ['Left', 42, 'ruby.svg', 'fill'], ['Right', 9, 'wolf.svg', 'stroke'], ['Spine', 3, null, null],
    ]);
    expect(project.faces[1].groups[0].objectIndexes).toEqual([1]);
    expect(project.activeFaceId).toBe('face-8');
  });

  it('migrates a version 1 file into a single face', async () => {
    // Version 1 stored direction separately from an unsigned depth; the migration
    // has to sign it, or the group would open as an outward block.
    // Version 1 placements carry the old single `scale`.
    const stored = { id: 'group-3', name: 'Skin', color: '#feb994', depth: 0.5, direction: 'inward', visible: true, fillRule: 'evenodd', placement: { x: 2, y: 0, rotation: 0, scale: 1 }, objectIndexes: [0, 1], clearance: 0 };
    // Version 7 fills `underprint` and `outline`: a pre-0025 file opens with no
    // layers and no outline.
    const group = { ...stored, depth: -0.5, placement: { x: 2, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, underprint: [], outline: null, wrap: false, slot: 2 };
    const v1 = {
      version: 1,
      model: { name: model.name, data: btoa(String.fromCharCode(...model.bytes)), sha256: await sha256(model.bytes) },
      artwork: { name: 'ruby.svg', text: '<svg/>' },
      strokeMode: 'stroke',
      shared: { x: 0, y: 0, rotation: 0, scale: 0.4 },
      groups: [stored],
      face: 42,
    };
    const { project } = await parse(JSON.stringify(v1));
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.faces).toHaveLength(1);
    expect(project.faces[0]).toEqual({
      id: 'face-1', label: 'Face 1', scope: 'whole-source', triangle: 42, picker: 1, wall: { triangle: 42, picker: 1 },
      artworks: [{ name: 'ruby.svg', text: '<svg/>', strokeMode: 'stroke', parser: 1 }],
      shared: placement({ scaleX: 0.4, scaleY: 0.4 }), groups: [group], texts: [],
    });
    expect(project.activeFaceId).toBe('face-1');
    await expect(parse(JSON.stringify({ ...v1, face: null }))).rejects.toThrow('before a face was selected');
  });

  it('signs older unsigned depths on open, so an inward group stays a pocket', async () => {
    // Version 4 wrote direction beside an unsigned depth. The sign carries it now,
    // so a file that says "inward" has to open as a negative depth, not as a
    // positive one that would build a raised block on the wrong side.
    const bytes = new Uint8Array([1, 2, 3]);
    const stored = {
      version: 4,
      model: { name: model.name, data: btoa(String.fromCharCode(...bytes)), sha256: await sha256(bytes) },
      faces: [{
        id: 'face-1', label: 'Face 1', triangle: 42, artwork: null, strokeMode: 'fill',
        shared: { x: 0, y: 0, rotation: 0, scale: 1.5 },
        groups: [
          { id: 'a', name: 'raised', color: '#fff', depth: 2, direction: 'outward', visible: true, fillRule: 'evenodd', placement: { x: 0, y: 0, rotation: 0, scale: 0.5 }, objectIndexes: [], clearance: 0 },
          { id: 'b', name: 'pocket', color: '#fff', depth: 2, direction: 'inward', visible: true, fillRule: 'evenodd', placement: { x: 0, y: 0, rotation: 0, scale: 1 }, objectIndexes: [], clearance: 0 },
        ],
        texts: [],
      }],
      activeFaceId: 'face-1',
      fonts: [],
    };
    const { project } = await parse(JSON.stringify(stored));
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.faces[0].groups.map((group) => [group.name, group.depth])).toEqual([['raised', 2], ['pocket', -2]]);
  });

  it('splits a version 5 file’s single scale into per-axis scales', async () => {
    // Version 5 wrote one `scale` per placement. Opening it must land the same
    // value on both axes, or the artwork would change size on open.
    const bytes = new Uint8Array([1, 2, 3]);
    const stored = {
      version: 5,
      model: { name: model.name, data: btoa(String.fromCharCode(...bytes)), sha256: await sha256(bytes) },
      faces: [{
        id: 'face-1', label: 'Face 1', triangle: 42, artwork: null, strokeMode: 'fill',
        shared: { x: 1, y: 2, rotation: 10, scale: 0.8 },
        groups: [
          { id: 'a', name: 'art', color: '#fff', depth: -1, direction: 'inward', visible: true, fillRule: 'evenodd', placement: { x: 3, y: 4, rotation: 20, scale: 2 }, objectIndexes: [], clearance: 0 },
        ],
        texts: [],
      }],
      activeFaceId: 'face-1',
      fonts: [],
    };
    const { project } = await parse(JSON.stringify(stored));
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.faces[0].shared).toEqual({ x: 1, y: 2, rotation: 10, scaleX: 0.8, scaleY: 0.8 });
    expect(project.faces[0].groups[0].placement).toEqual({ x: 3, y: 4, rotation: 20, scaleX: 2, scaleY: 2 });
  });

  it('keeps underprint layers exactly, and migrates a version 6 file to an empty stack (spec 0025 AC11)', async () => {
    const group = createGroup('Ruby', [objects[0]], '#ff0000');
    group.depth = -0.5;
    group.underprint = [
      { thickness: 0.4, color: '#ffffff', material: 'White base' },
      { thickness: 0.25, color: '#e8e8e8' },
    ];
    const saved = await serialize(input([group]));
    const { project } = await parse(saved);
    // Order, thicknesses, colours and materials all survive, and a second save is
    // byte-identical to the first.
    expect(project.faces[0].groups[0].underprint).toEqual(group.underprint.map((layer, i) => ({ ...layer, slot: i + 3 })));
    expect((await serialize(input([group]))).replace(/"id": "group-[^"]*"/, '')).toBe(saved.replace(/"id": "group-[^"]*"/, ''));

    // A version 6 file predates the field: it opens with no layers.
    const stored = JSON.parse(saved);
    stored.version = 6;
    // v6 faces used artwork/strokeMode shape; simulate the downgrade.
    for (const f of stored.faces) { f.artwork = f.artworks?.[0] ? { name: f.artworks[0].name, text: f.artworks[0].text } : null; f.strokeMode = 'fill'; delete f.artworks; }
    delete stored.faces[0].groups[0].underprint;
    const migrated = await parse(JSON.stringify(stored));
    expect(migrated.project.version).toBe(PROJECT_VERSION);
    expect(migrated.project.faces[0].groups[0].underprint).toEqual([]);
  });

  it('is byte-identical for the same state, so files diff cleanly', async () => {
    const first = await serialize(input([createGroup('A', [objects[0]], '#ff0000')]));
    const second = await serialize(input([createGroup('A', [objects[0]], '#ff0000')]));
    // Group ids are process-unique, so compare everything except the id line.
    const strip = (text: string) => text.replace(/"id": "group-[^"]*"/, '"id": "-"');
    expect(strip(first)).toBe(strip(second));
  });

  it.each([7, 8, 9])('migrates version %i through scope, artwork and filament hops in order', async (version) => {
    const group = createGroup('Ruby', [objects[0]], '#ff0000');
    group.underprint = [{ thickness: 0.4, color: '#ffff00' }];
    group.outline = { width: 0.3, color: '#000000', edges: 'outer' };
    const legacy = JSON.parse(await serialize(input([group])));
    legacy.version = version;
    delete legacy.slots;
    delete legacy.sourceSlot;
    const face = legacy.faces[0];
    const stored = face.groups[0];
    delete stored.slot;
    delete stored.underprint[0].slot;
    delete stored.outline.slot;
    if (version < 8) delete face.scope;
    if (version < 9) {
      face.artwork = { name: 'ruby.svg', text: '<svg/>' };
      face.strokeMode = 'stroke';
      delete face.artworks;
    }
    const { project } = await parse(JSON.stringify(legacy), '#123456');
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.faces[0].scope).toBe(version === 7 ? 'whole-source' : 'owning-body');
    expect(project.faces[0].artworks).toEqual([{ name: 'ruby.svg', text: '<svg/>', strokeMode: version < 9 ? 'stroke' : 'fill', parser: 1 }]);
    expect(project.slots.map((s) => s.color)).toEqual(['#123456', '#ff0000', '#ffff00', '#000000']);
    expect(project.faces[0].groups[0]).toMatchObject({ objectIndexes: [0], slot: 2, underprint: [{ slot: 3 }], outline: { slot: 4 } });
  });

  it.each([0, 1.5, 3])('refuses out-of-range or fractional slot %s', async (slot) => {
    const doc = JSON.parse(await serialize(input([createGroup('Ruby', [objects[0]], '#ff0000')])));
    await expect(parse(JSON.stringify({ ...doc, sourceSlot: slot }))).rejects.toThrow('Invalid filament slot');
    doc.faces[0].groups[0].slot = slot;
    await expect(parse(JSON.stringify(doc))).rejects.toThrow('Invalid filament slot');
  });

  it('refuses a newer version instead of half-loading it', async () => {
    const text = (await serialize(input([]))).replace(`"version": ${PROJECT_VERSION}`, '"version": 99');
    await expect(parse(text)).rejects.toThrow('newer version');
  });

  it('refuses a model whose bytes do not match its hash', async () => {
    const text = await serialize(input([]));
    const tampered = text.replace(/"data": "[^"]*"/, `"data": "${btoa('\u0009\u0009\u0009\u0009\u0009')}"`);
    await expect(parse(tampered)).rejects.toThrow('does not match its recorded hash');
  });

  it('rejects malformed input with a clear message', async () => {
    await expect(parse('not json')).rejects.toThrow('Not a project file');
    await expect(parse('{}')).rejects.toThrow('no version');
    await expect(parse('{"version": 2}')).rejects.toThrow('missing the model or faces');
  });
});

describe('depth formulation and restoration (spec 0042 §3, AC8)', () => {
  it('round-trips a signed product and its original ruler without rounding', async () => {
    const group = createGroup('Ruby', [objects[0]], '#cc0000');
    group.depth = 0;
    group.direction = 'inward';
    group.depthForm = 'distance';
    group.layerHeight = 0.25;
    group.restoredDepth = -3 * 0.123456789;
    group.restoredForm = 'printer-layers';
    group.restoredLayerHeight = 0.123456789;
    const { project } = await parse(await serialize(input([group])));
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.faces[0]!.groups[0]).toMatchObject({
      depth: 0,
      depthForm: 'distance', layerHeight: 0.25,
      restoredDepth: -3 * 0.123456789,
      restoredForm: 'printer-layers', restoredLayerHeight: 0.123456789,
    });
  });

  it('migrates a v11 layer exclusion only when its ruler was recorded', async () => {
    const group = createGroup('Rose', [objects[0]], '#cc0000');
    group.depth = 0;
    const file = JSON.parse(await serialize(input([group])));
    file.version = 11;
    const stored = file.faces[0].groups[0];
    Object.assign(stored, { restoredDepth: 0.625, restoredForm: 'printer-layers', layerHeight: 0.125 });
    const open = async () => (await parse(JSON.stringify(file))).project.faces[0].groups[0];
    expect(await open()).toMatchObject({ depthForm: 'printer-layers', restoredDepth: 0.625, restoredLayerHeight: 0.125 });
    delete stored.layerHeight;
    expect((await open()).restoredDepth).toBeUndefined();
  });

  it.each([
    { restoredDepth: 101 }, { restoredDepth: 0 }, { restoredDepth: '1' }, { restoredForm: null },
    { restoredForm: 'printer-layers' }, { restoredLayerHeight: -1 },
  ])('requires re-entry for invalid restoration %j', async (bad) => {
    const group = createGroup('Rose', [objects[0]], '#cc0000');
    group.depth = 0;
    const file = JSON.parse(await serialize(input([group])));
    Object.assign(file.faces[0].groups[0], { restoredDepth: -2, restoredForm: 'distance' }, bad);
    const { project } = await parse(JSON.stringify(file));
    expect(project.faces[0].groups[0].restoredDepth).toBeUndefined();
    expect(project.faces[0].groups[0].depth).toBe(0);
  });

  it('omits restoration fields when not set', async () => {
    const group = createGroup('Ruby', [objects[0]], '#cc0000');
    const { project } = await parse(await serialize(input([group])));
    const stored = project.faces[0]!.groups[0]!;
    expect(stored.restoredDepth).toBeUndefined();
    expect(stored.restoredForm).toBeUndefined();
  });

  it('migrates a v10 file: absent restoration fields become undefined (no guessed default)', async () => {
    const group = createGroup('Ruby', [objects[0]], '#cc0000');
    group.depth = 0;
    group.direction = 'inward';
    const v10 = JSON.parse(await serialize(input([group])));
    v10.version = 10;
    delete v10.faces[0].groups[0].restoredDepth;
    delete v10.faces[0].groups[0].restoredForm;
    const { project } = await parse(JSON.stringify(v10));
    expect(project.version).toBe(PROJECT_VERSION);
    // No restoration data: "no saved depth" path, never a guessed default.
    const stored = project.faces[0]!.groups[0]!;
    expect(stored.restoredDepth).toBeUndefined();
    expect(stored.restoredForm).toBeUndefined();
  });

  it('a second save of groups with restoration data is byte-identical', async () => {
    const group = createGroup('Ruby', [objects[0]], '#cc0000');
    group.depth = 0;
    group.restoredDepth = -0.5;
    group.restoredForm = 'distance';
    const first = await serialize(input([group]));
    const { project } = await parse(first);
    const restored = { ...group, ...project.faces[0]!.groups[0]!, objects: group.objects };
    const second = await serialize({ model, faces: [face([restored])], activeFaceId: 'face-7', slots: project.slots, sourceSlot: project.sourceSlot });
    expect(first).toBe(second);
  });
});

describe('the SVG reading a project was saved with (spec 0039 AC14, AC15, B2, B4)', () => {
  const options = { DOMParser: new JSDOM('').window.DOMParser as unknown as typeof globalThis.DOMParser };
  const bytes = boxStl();
  const box = parseStl(bytes.buffer as ArrayBuffer);
  const boxModel = { name: 'box.stl', bytes };
  // Written by c07ac9d: two squares around a straight line that build dropped.
  const old = readFileSync(new URL('./project-v12.inlayr', import.meta.url), 'utf8');
  const open = async (text: string) => restoreWorkspace((await parse(text)).project, box, options);
  const save = (workspace: Workspace) => serialize({ ...workspace, model: boxModel });
  const members = (workspace: Workspace) => workspace.faces.map((entry) => entry.groups.map((group) => [group.name, group.objects.map((object) => object.name)]));

  it('AC14: reopens a version 12 project as saved, reports the lost line, and pins that reading', async () => {
    expect(JSON.parse(old).version).toBe(12);
    const opened = await open(old);
    expect(members(opened)).toEqual([[['left', ['a']], ['right', ['b']]]]);
    expect(opened.faces[0].objects.map((object) => object.name)).toEqual(['a', 'b']);
    expect(opened.faces[0].artworks[0]).toMatchObject({
      parser: 1, affected: 1, notes: [{ code: 'stroke-lost', count: 1, names: ['#rule'] }],
    });

    const saved = await save(opened);
    const file = JSON.parse(saved), before = JSON.parse(old);
    before.version = PROJECT_VERSION;
    before.faces[0].picker = 1;
    before.faces[0].artworks[0].parser = 1;
    addWalls(before);
    expect(file).toEqual(before);
    const again = await open(saved);
    expect(members(again)).toEqual(members(opened));
    expect(await save(again)).toBe(saved);
  });

  it('AC16: reopens version 12 strokes with the exact rings they were saved with', async () => {
    // Written by c07ac9d, whose own reopened rings are the baseline.
    const strokes = readFileSync(new URL('./project-v12-strokes.inlayr', import.meta.url), 'utf8');
    expect(JSON.parse(strokes).version).toBe(12);
    const rings = (workspace: Workspace) =>
      JSON.stringify(workspace.faces[0].objects.map(({ name, color, contours }) => ({ name, color, contours })));
    const opened = await open(strokes);
    expect(rings(opened)).toBe(JSON.stringify(baseline.project));
    const saved = await save(opened);
    const pinned = JSON.parse(strokes);
    pinned.version = PROJECT_VERSION;
    pinned.faces[0].picker = 1;
    pinned.faces[0].artworks[0].parser = 1;
    addWalls(pinned);
    expect(JSON.parse(saved)).toEqual(pinned);
    const again = await open(saved);
    expect(rings(again)).toBe(rings(opened));
    expect(await save(again)).toBe(saved);

    // The same file imported now takes the corrected reading, object for object.
    const fresh: Workspace = { faces: [], activeFaceId: null, slots: [], sourceSlot: 1 };
    const { text, name } = pinned.faces[0].artworks[0];
    importArtwork(addFace(fresh, selectFace(box, 2)), text, name, 'stroke', options);
    expect(members(fresh)).toEqual(members(opened));
    expect(rings(fresh)).not.toBe(rings(opened));
  });

  it('B2, B4: reopens a version 13 project with every body and flag it was saved with, and pins reading 2', async () => {
    // Written by 95fc004, whose own reopened rings are the baseline. Its hidden groups
    // came in visible; the maker then turned `memo` off.
    const invisible = readFileSync(new URL('./project-v13.inlayr', import.meta.url), 'utf8');
    const file = JSON.parse(invisible);
    expect(file.version).toBe(13);
    expect(file.faces[0].artworks[0]).not.toHaveProperty('parser');
    const opened = await open(invisible);
    const [front] = opened.faces;
    expect(front.groups.map((group) => [group.name, group.visible, group.objects.map((object) => object.name)])).toEqual([
      ['art', true, ['background', 'square', 'rule']], ['guides', true, ['guide']], ['memo', false, ['scribble']], ['Ungrouped', true, ['fogged']],
    ]);
    expect(JSON.stringify(front.objects.map(({ name, color, contours }) => ({ name, color, contours })))).toBe(JSON.stringify(baseline.project13));
    expect(front.artworks[0]).toMatchObject({
      parser: 2, affected: 5, notes: [
        { code: 'image', count: 1, names: ['#photo'] },
        { code: 'hidden', count: 2, names: ['#guide', '#scribble'] },
        { code: 'unpainted', count: 1, names: ['#background'] },
        { code: 'definition', count: 1, names: ['#fogged'] },
      ],
    });

    const saved = await save(opened);
    file.version = PROJECT_VERSION;
    file.faces[0].picker = 1;
    file.faces[0].artworks[0].parser = 2;
    addWalls(file);
    expect(JSON.parse(saved)).toEqual(file);
    const again = await open(saved);
    expect(members(again)).toEqual(members(opened));
    expect(await save(again)).toBe(saved);

    // Loading the same SVG again is what drops them.
    const { text, name } = file.faces[0].artworks[0];
    importArtwork(front, text, name, 'fill', options);
    expect(members(opened)).toEqual([[['art', ['square', 'rule']]]]);
    expect(front.artworks[0].parser).toBe(ARTWORK_PARSER);
  });

  it('keeps reading 1 when a version 13 file already pinned it', async () => {
    const file = JSON.parse(await save(await open(old)));
    file.version = 13;
    expect((await parse(JSON.stringify(file))).project.faces[0].artworks[0].parser).toBe(1);
  });

  it('AC14: keeps the pin through a stroke mode change and a copy to another face', async () => {
    const workspace = await open(old);
    const [front] = workspace.faces;
    const [{ text, name, parser }] = front.artworks;
    importArtwork(front, text, name, 'stroke', { ...options, parser });
    expect(front.artworks[0]).toMatchObject({ strokeMode: 'stroke', parser: 1, objectCount: 2 });
    const back = addFace(workspace, selectFace(box, 0));
    importArtwork(back, svg('<circle r="5"/>'), 'dot.svg', 'fill', options);
    expect(back.artworks[0].parser).toBe(ARTWORK_PARSER);
    workspace.activeFaceId = front.id;
    const { replacement } = prepareArtworkCopy(workspace, back.id, undefined, options);
    expect(replacement.artworks[0]).toMatchObject({ parser: 1, notes: front.artworks[0].notes });
    expect(replacement.groups.map((group) => group.objects.map((object) => object.name))).toEqual([['a'], ['b']]);
  });

  it('AC14, AC15: a new project stores its parser, keeps the line and round-trips byte for byte', async () => {
    const text = JSON.parse(old).faces[0].artworks[0].text;
    const workspace: Workspace = { faces: [], activeFaceId: null, slots: [], sourceSlot: 1 };
    importArtwork(addFace(workspace, selectFace(box, 2)), text, 'ruled.svg', 'fill', options);
    const saved = await save(workspace);
    expect(JSON.parse(saved).faces[0].artworks).toEqual([{ name: 'ruled.svg', text, strokeMode: 'fill', parser: ARTWORK_PARSER }]);
    const reopened = await open(saved);
    expect(reopened.faces[0].objects.map((object) => object.name)).toEqual(['a', 'rule', 'b']);
    expect(await save(reopened)).toBe(saved);
  });

  it('spec 0048 AC14: a version 14 file that left the reading out keeps the one it had', async () => {
    const file = JSON.parse(await save(await open(old)));
    file.version = 14;
    delete file.faces[0].artworks[0].parser;
    file.faces[0].groups = [];
    const workspace = await open(JSON.stringify(file));
    expect(workspace.faces[0].artworks[0].parser).toBe(3);
    const saved = await save(workspace);
    expect(JSON.parse(saved)).toMatchObject({ version: PROJECT_VERSION, faces: [{ artworks: [{ parser: 3 }] }] });
    expect(await save(await open(saved))).toBe(saved);
  });

  it.each([undefined, null, 0, 1.5, '1', ARTWORK_PARSER + 1])('refuses an unknown reading %j instead of guessing', async (parser) => {
    const file = JSON.parse(await save(await open(old)));
    file.faces[0].artworks[0].parser = parser;
    await expect(parse(JSON.stringify(file))).rejects.toThrow('ruled.svg');
  });
});
