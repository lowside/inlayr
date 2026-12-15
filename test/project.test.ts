import { describe, expect, it } from 'vitest';
import { parse, serialize, PROJECT_VERSION } from '../src/core/project';
import type { SerializeFace } from '../src/core/project';
import { createGroup } from '../src/core/groups';
import type { Group, Placement } from '../src/core/groups';
import type { Artwork } from '../src/core/svg-artwork';

const placement = (over: Partial<Placement> = {}): Placement => ({ x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, ...over });
const art = (name: string): Artwork => ({
  name, color: '#ff0000', contours: [], regions: [], fillRule: 'evenodd',
  direction: 'outward', depth: 1, group: null, bounds: { min: [0, 0], max: [1, 1] },
});

const objects = [art('a'), art('b'), art('c')];
const model = { name: 'scales.stl', bytes: new Uint8Array([1, 2, 3, 4, 5]) };

const face = (groups: Group[], over: Partial<SerializeFace> = {}): SerializeFace => ({
  id: 'face-7', label: 'Left', triangles: [42, 43], svgName: 'ruby.svg', svgText: '<svg/>',
  strokeMode: 'fill', shared: placement({ scaleX: 1.2, scaleY: 1.2 }), objects, groups, texts: [], ...over,
});

const input = (groups: Group[]) => ({ model, faces: [face(groups)], activeFaceId: 'face-7' });

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('project files', () => {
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
    expect(saved).toMatchObject({ id: 'face-7', label: 'Left', triangle: 42, strokeMode: 'fill' });
    expect(saved.shared.scaleX).toBe(1.2);
    expect(saved.shared.scaleY).toBe(1.2);
    expect(saved.artwork).toEqual({ name: 'ruby.svg', text: '<svg/>' });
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
    expect(project.faces[0]!.groups[0]!.outline).toEqual({ width: 0.45, color: '#e8e8e8', edges: 'both', material: 'White base' });
    expect(project.faces[0]!.groups[1]!.outline).toBeNull();
    // A second save of the same groups is byte-identical, so the field is
    // written in one form only.
    const resaved = (groups: typeof outlined[]) => serialize(input(groups));
    const strip = (text: string) => text.replace(/"id": "group-[^"]*"/g, '"id": "-"');
    expect(strip(await resaved([outlined, bare]))).toBe(strip(await resaved([outlined, bare])));
  });

  it('migrates a version 6 file to version 7, with no outline and no cluster stored', async () => {
    const text = await serialize(input([createGroup('Skin', [objects[0]], '#feb994')]));
    // Hand it back as the version this change started from.
    const v6 = JSON.parse(text);
    v6.version = 6;
    for (const group of v6.faces.flatMap((entry: { groups: unknown[] }) => entry.groups)) delete group.outline;
    const { project } = await parse(JSON.stringify(v6));
    expect(project.version).toBe(7);
    expect(project.faces[0]!.groups[0]!.outline).toBeNull();
    // The cluster is derived on every generate, never stored; the re-saved file
    // carries only what each group asks for.
    const saved = JSON.parse(await serialize(input([createGroup('Skin', [objects[0]], '#feb994')])));
    expect(Object.keys(saved.faces[0].groups[0])).not.toContain('cluster');
  });

  it('preserves a per-group layer height in v7 and leaves it absent in v6', async () => {
    const group = createGroup('Ruby', [objects[0]], '#ff0000');
    group.layerHeight = 0.12;
    const saved = JSON.parse(await serialize(input([group])));
    expect((await parse(JSON.stringify(saved))).project.faces[0].groups[0].layerHeight).toBe(0.12);
    saved.version = 6;
    delete saved.faces[0].groups[0].layerHeight;
    expect((await parse(JSON.stringify(saved))).project.faces[0].groups[0].layerHeight).toBeUndefined();
  });

  it('keeps every face with its own artwork, and a face that has none yet', async () => {
    const right = face([createGroup('Wolf', [objects[1]], '#00ff00')], { id: 'face-8', label: 'Right', triangles: [9], svgName: 'wolf.svg', svgText: '<svg id="w"/>', strokeMode: 'stroke' });
    const empty = face([], { id: 'face-9', label: 'Spine', triangles: [3], svgText: null });
    const { project } = await parse(await serialize({ model, faces: [face([]), right, empty], activeFaceId: 'face-8' }));
    expect(project.faces.map((saved) => [saved.label, saved.triangle, saved.artwork?.name ?? null, saved.strokeMode])).toEqual([
      ['Left', 42, 'ruby.svg', 'fill'], ['Right', 9, 'wolf.svg', 'stroke'], ['Spine', 3, null, 'fill'],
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
    const group = { ...stored, depth: -0.5, placement: { x: 2, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, underprint: [], outline: null };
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
      id: 'face-1', label: 'Face 1', triangle: 42, artwork: { name: 'ruby.svg', text: '<svg/>' },
      strokeMode: 'stroke', shared: placement({ scaleX: 0.4, scaleY: 0.4 }), groups: [group], texts: [],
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
    expect(project.faces[0].groups[0].underprint).toEqual(group.underprint);
    expect((await serialize(input([group]))).replace(/"id": "group-[^"]*"/, '')).toBe(saved.replace(/"id": "group-[^"]*"/, ''));

    // A version 6 file predates the field: it opens with no layers, and re-saves as 7.
    const stored = JSON.parse(saved);
    stored.version = 6;
    delete stored.faces[0].groups[0].underprint;
    const migrated = await parse(JSON.stringify(stored));
    expect(migrated.project.version).toBe(7);
    expect(migrated.project.faces[0].groups[0].underprint).toEqual([]);
  });

  it('is byte-identical for the same state, so files diff cleanly', async () => {
    const first = await serialize(input([createGroup('A', [objects[0]], '#ff0000')]));
    const second = await serialize(input([createGroup('A', [objects[0]], '#ff0000')]));
    // Group ids are process-unique, so compare everything except the id line.
    const strip = (text: string) => text.replace(/"id": "group-[^"]*"/, '"id": "-"');
    expect(strip(first)).toBe(strip(second));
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
