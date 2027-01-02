/**
 * Underprint layers — spec 0025.
 *
 * AC1  empty `underprint` is byte-identical geometry
 * AC2  a 10×10 inward group at −0.5 with one 0.4 mm layer exports three bodies,
 *      and the pocket removes the insert's plus the layer's volume
 * AC3  adjacent bands abut and never overlap; the bands sum to area × total
 * AC6  a band clips where the insert clips on a tapered face
 * AC7  an outward stack reaches 0.9 mm from the face plane; the insert 0.5 mm
 * AC8  each layer is its own colour volume, with its own `<base>` and colour
 * AC9  body names and order: insert, then its layers, then the next group
 * AC10 refusals change nothing; a third layer is refused at the cap
 * AC11 project round trip, and the version 6 → 7 hop
 * AC12 the device preset: prefill on first add, Use default, Save as default,
 *      and nothing applied on open
 * AC13 the card's lines name the total; preview bands keep their own colours
 */

import { describe, expect, it } from 'vitest';
import createManifold from 'manifold-3d';
import type { Vec2 } from 'manifold-3d';
import { JSDOM } from 'jsdom';
import { clipArtwork, cutPockets, previewArtwork, solidFromMesh } from '../src/core/geometry';
import type { Artwork as ClipArtwork } from '../src/core/geometry';
import type { Artwork } from '../src/core/svg-artwork';
import { signedVolume } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';
import {
  MAX_UNDERPRINT_LAYERS, bandsOf, createGroup, defaultPlacement, defaultUnderLayer, flattenGroups, stackDepth,
} from '../src/core/groups';
import type { Group } from '../src/core/groups';
import { bandName, generateBodies, importArtwork } from '../src/core/workspace';
import type { FaceWork, Workspace } from '../src/core/workspace';
import { selectFace } from '../src/core/faces';
import { parse, serialize, PROJECT_VERSION } from '../src/core/project';
import { parse3mf, write3mf } from '../src/core/threemf';
import { depthStatus, renderGroupRows, transformSummary, underprintLine, wallWarning } from '../src/app/group-rows';
import type { GroupRowContext } from '../src/app/group-rows';
import { createPreferencesStore } from '../src/app/preferences-store';
import type { PreferencesStore } from '../src/app/preferences-store';
import { PREFERENCES_KEY } from '../src/core/preferences';
import type { PreferenceStorage } from '../src/core/preferences';
import { FRAME as frame, FACE as face, rectangle, toMesh } from './fixtures';

const wasm = await createManifold();
wasm.setup();
const box = wasm.Manifold.cube([20, 20, 10], true).translate([0, 0, -5]);
const source = toMesh(box);

const square = rectangle(-5, -5, 5, 5);
const art = (over: Partial<ClipArtwork> = {}): ClipArtwork => ({
  name: 'ruby', color: '#ff0000', contours: [square], regions: [[square]],
  fillRule: 'evenodd', direction: 'inward', depth: 0.5, ...over,
});

/** A 10×10 square centred on the face origin, as the fixture artwork every case uses. */
const artwork = (): Artwork => ({
  name: 'ruby', color: '#ff0000', contours: [square], regions: [[square]],
  fillRule: 'evenodd', direction: 'inward', depth: 0.5, group: null,
  bounds: { min: [-5, -5], max: [5, 5] },
});

/** A group at `depth`, over a 10×10 square, with the layers given. */
function layered(depth: number, layers: Group['underprint'] = [], name = 'Ruby'): Group {
  const group = createGroup(name, [artwork()], '#ff0000');
  group.depth = depth;
  group.direction = depth < 0 ? 'inward' : 'outward';
  group.underprint = layers;
  return group;
}

/** A `localStorage` stand-in that counts writes, for spec 0022 AC8's one-write rule. */
class MapStorage implements PreferenceStorage {
  readonly map = new Map<string, string>();
  writes = 0;
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  setItem(key: string, value: string): void { this.writes++; this.map.set(key, value); }
  removeItem(key: string): void { this.map.delete(key); }
}

const bands = (group: Group) => flattenGroups([group], defaultPlacement());
const volume = (mesh: MeshData | null): number => Math.abs(signedVolume(mesh!));
/** The extreme the body reaches along the face normal; +Z for these fixtures. */
function extremeZ(mesh: MeshData, pick: 'min' | 'max'): number {
  let found = pick === 'min' ? Infinity : -Infinity;
  for (let i = 2; i < mesh.vertProperties.length; i += 3) {
    const z = mesh.vertProperties[i];
    found = pick === 'min' ? Math.min(found, z) : Math.max(found, z);
  }
  return found;
}

// ─── AC1 — the default is invisible ───────────────────────────────────────────

describe('AC1 — an empty stack is today’s geometry', () => {
  it('clipArtwork is byte-identical with `offset: 0` and with the field absent', async () => {
    const first = await clipArtwork(source, frame, face, art());
    const second = await clipArtwork(source, frame, face, { ...art(), offset: 0 });
    expect(first).not.toBeNull();
    expect(Array.from(second!.triVerts)).toEqual(Array.from(first!.triVerts));
    expect(Array.from(second!.vertProperties)).toEqual(Array.from(first!.vertProperties));
  });

  it('a group with no layers flattens to exactly one band at its own depth', () => {
    expect(bandsOf(layered(-0.5))).toEqual([{ layer: 0, offset: 0, length: 0.5, color: '#ff0000' }]);
    const flat = bands(layered(-0.5));
    expect(flat.map((entry) => [entry.layer, entry.offset, entry.depth])).toEqual([[0, 0, 0.5]]);
    expect(stackDepth(layered(-0.5))).toBe(0.5);
  });

  it('the same bodies write a byte-identical 3MF package', () => {
    const mesh = toMesh(wasm.Manifold.cube([1, 1, 1], true));
    const bodies = [{ name: 'Model', color: '#aab5c4', mesh }];
    expect(Array.from(write3mf(bodies))).toEqual(Array.from(write3mf(bodies)));
  });
});

// ─── AC2 — three bodies, and a pocket cut to the whole stack ──────────────────

describe('AC2 — the stack exports and pockets', () => {
  it('a 10×10 inward group at −0.5 with one 0.4 mm layer is the source plus two bodies', async () => {
    const flat = bands(layered(-0.5, [defaultUnderLayer()]));
    expect(flat.map((entry) => [entry.layer, entry.offset, entry.depth, entry.color])).toEqual([
      [0, 0, 0.5, '#ff0000'],
      [1, 0.5, 0.4, '#ffffff'],
    ]);
    const meshes = await Promise.all(flat.map((entry) => clipArtwork(source, frame, face, entry)));
    const three = parse3mf(write3mf([
      { name: 'Model', color: '#aab5c4', mesh: source },
      ...flat.map((entry, index) => ({ name: bandName({ label: 'Face 1' } as FaceWork, entry), color: entry.color, mesh: meshes[index]! })),
    ]).buffer as ArrayBuffer);
    expect(three.map((body) => body.name)).toEqual(['Model', 'Face 1: Ruby', 'Face 1: Ruby base 1']);
  });

  it('the pocketed source falls by the insert’s plus the layer’s volume', async () => {
    const flat = bands(layered(-0.5, [defaultUnderLayer()]));
    const meshes = await Promise.all(flat.map((entry) => clipArtwork(source, frame, face, entry)));
    const [pocketed] = await cutPockets(source, flat.map((entry, index) => ({ art: entry, mesh: meshes[index]! })));
    const removed = signedVolume(source) - signedVolume(pocketed.mesh);
    expect(removed).toBeCloseTo(meshes.reduce((total, mesh) => total + volume(mesh), 0), 1);
    // 100 mm² × (0.5 mm insert + 0.4 mm layer), with no seat allowance.
    expect(removed).toBeCloseTo(100 * 0.9, 1);
    expect(pocketed.pieces).toBe(1);
  });
});

// ─── AC3 — bands abut, never overlap ──────────────────────────────────────────

describe('AC3 — adjacent volumes never overlap', () => {
  const layers = [defaultUnderLayer(), { thickness: 0.3, color: '#e8e8e8' }];

  it('each band starts exactly where the one above it ends', () => {
    const flat = bands(layered(-0.5, layers));
    expect(flat.map((entry) => entry.offset)).toEqual([0, 0.5, 0.9]);
    for (let index = 0; index + 1 < flat.length; index++) {
      expect(flat[index].offset + flat[index].depth).toBeCloseTo(flat[index + 1].offset, 9);
    }
    expect(stackDepth(layered(-0.5, layers))).toBeCloseTo(1.2, 9);
  });

  it('the bands’ volumes sum to footprint area × the total, with no double-count', async () => {
    const flat = bands(layered(-0.5, layers));
    const meshes = await Promise.all(flat.map((entry) => clipArtwork(source, frame, face, entry)));
    const volumes = meshes.map(volume);
    volumes.forEach((measured, index) => expect(measured).toBeCloseTo(100 * flat[index].depth, 2));
    expect(volumes.reduce((total, measured) => total + measured, 0)).toBeCloseTo(100 * 1.2, 1);
  });

  it('the deepest band reaches exactly the stack’s total below the face', async () => {
    const flat = bands(layered(-0.5, layers));
    const last = await clipArtwork(source, frame, face, flat[2]);
    expect(extremeZ(last!, 'min')).toBeCloseTo(-1.2, 5);
    expect(extremeZ(last!, 'max')).toBeCloseTo(-0.9, 5);
  });
});

// ─── AC5 — a stack too deep for the material still generates ─────────────────

describe('AC5 — a stack deeper than the material', () => {
  const dom = new JSDOM('<!doctype html><html></html>');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
    <g id="deep"><rect x="-5" y="-5" width="10" height="10" fill="#ff0000"/></g>
  </svg>`;

  /** The box's top face (normal +Z, z = 0), which has all 10 mm of material under it. */
  function topTriangle(mesh: MeshData): number {
    const p = mesh.vertProperties, t = mesh.triVerts;
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = [t[i], t[i + 1], t[i + 2]].map((v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
      const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (nz > 0 && [a, b, c].every((vertex) => Math.abs(vertex[2]) < 1e-6)) return i / 3;
    }
    throw new Error('No top face on the fixture box');
  }

  it('exports the bands with material and reports the empty one, without throwing', async () => {
    const mesh = toMesh(box);
    const selection = selectFace(mesh, topTriangle(mesh));
    const only: FaceWork = {
      id: 'face-1', label: 'Face 1', scope: 'owning-body' as const, picker: 2, wall: { triangle: selection.triangles[0], picker: 1 }, triangles: selection.triangles, frame: selection.frame, contours: selection.contours, balance: selection.balance,
      objects: [], groups: [], shared: defaultPlacement(), artworks: [],
      texts: [], selectedGroupIds: [],
    };
    importArtwork(only, svg, 'a.svg', 'fill', { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser });
    const [group] = only.groups;
    // The box is 10 mm thick. A −10.5 insert exhausts the material, so the 0.4 mm
    // layer past it has nothing left to occupy: no body, and it is named as missing.
    group.depth = -10.5;
    group.direction = 'inward';
    group.underprint = [{ thickness: 0.4, color: '#ffffff' }];
    const generated = await generateBodies(mesh, [only]);
    expect(generated.bodies.map((body) => body.name)).toEqual(['Face 1: deep']);
    expect(generated.missing).toEqual(['Face 1: deep base 1']);
    // The insert is clamped by `prism ∩ solid`, not refused: asking for 10.5 mm of
    // material through a 10 mm part yields the same body as asking for exactly 10.
    const through = await clipArtwork(mesh, only.frame, only.contours, { ...flattenGroups([group], only.shared)[0], depth: 10 });
    expect(Math.abs(signedVolume(generated.bodies[0].mesh))).toBeCloseTo(Math.abs(signedVolume(through!)), 1);
  });
});

// ─── AC6 — a band clips where the insert clips ────────────────────────────────

describe('AC6 — clipping follows the insert', () => {
  // The wedge fixture from spec 0016: a flat face x ≤ 10 at z = 0, then a 45° ramp
  // from (10, 0) down to (14, −4). Artwork overhanging the face edge sits over
  // material that dips below the plane, so both bands thin and vanish on the ramp
  // exactly as the insert does — each at its own depth's intersection with it.
  const pentagon: Vec2[] = [[-10, 0], [10, 0], [14, 4], [14, 10], [-10, 10]];
  const wedge = toMesh(
    wasm.CrossSection.evenOdd([pentagon]).extrude(20).rotate([-90, 0, 0]).translate([0, -10, 0]),
  );
  const overhang = [rectangle(-8, -6, 12, 6)];
  const bandsFrom = (depth: number, layers: Group['underprint']) => {
    const group = layered(depth, layers);
    group.objects[0].contours = overhang;
    group.objects[0].regions = [overhang];
    return flattenGroups([group]);
  };

  /** Largest u any vertex reaches, i.e. how far outboard the band survives. */
  function extremeU(mesh: MeshData): number {
    let found = -Infinity;
    for (let i = 0; i < mesh.vertProperties.length; i += 3) found = Math.max(found, mesh.vertProperties[i]);
    return found;
  }

  /** True when every vertex past the face edge lies on the ramp plane within 0.05 mm. */
  function stopsOnRamp(mesh: MeshData): boolean {
    let checked = 0;
    for (let i = 0; i < mesh.vertProperties.length; i += 3) {
      const u = mesh.vertProperties[i];
      if (u <= 10.05) continue;
      checked++;
      // The ramp descends 1 mm per mm: surface z = −(u − 10).
      if (Math.abs(mesh.vertProperties[i + 2] + (u - 10)) > 0.05) return false;
    }
    return checked > 0;
  }

  it('the layer thins and stops on the material, exactly as the insert does', async () => {
    const flat = bandsFrom(-1, [{ thickness: 0.4, color: '#ffffff' }]);
    const insert = await clipArtwork(wedge, frame, face, flat[0]);
    const layer = await clipArtwork(wedge, frame, face, flat[1]);
    expect(layer).not.toBeNull();
    // 20 × 12 mm footprint × 0.4 mm is the unclipped volume; the ramp takes the rest.
    expect(volume(layer)).toBeLessThan(20 * 12 * 0.4);
    expect(volume(layer)).toBeGreaterThan(0);
    // Each band ends exactly where its own far plane meets the ramp, and no further.
    expect(extremeU(insert!)).toBeCloseTo(11, 1);
    expect(extremeU(layer!)).toBeCloseTo(11.4, 1);
    expect(stopsOnRamp(insert!)).toBe(true);
    expect(stopsOnRamp(layer!)).toBe(true);
  });
});

// ─── AC7 — an outward stack continues outward ────────────────────────────────

describe('AC7 — an outward stack continues outward', () => {
  it('the layer’s far end is 0.9 mm from the face plane; the insert stays 0.5 mm', async () => {
    const flat = bands(layered(0.5, [defaultUnderLayer()]));
    const insert = await clipArtwork(source, frame, face, flat[0]);
    const layer = await clipArtwork(source, frame, face, flat[1]);
    expect(extremeZ(insert!, 'max')).toBeCloseTo(0.5, 2);
    expect(extremeZ(layer!, 'max')).toBeCloseTo(0.9, 2);
    // The layer starts where the insert ends: no gap and no overlap.
    expect(extremeZ(layer!, 'min')).toBeCloseTo(0.5, 2);
  });
});

// ─── AC8 — every layer is its own colour volume ──────────────────────────────

describe('AC8 — each layer carries its own colour', () => {
  it('two greys give two `<base>` colours and the right colour per object', async () => {
    const flat = bands(layered(-0.5, [
      { thickness: 0.4, color: '#ffffff' },
      { thickness: 0.4, color: '#e8e8e8' },
    ]));
    const meshes = await Promise.all(flat.map((entry) => clipArtwork(source, frame, face, entry)));
    const restored = parse3mf(write3mf(flat.map((entry, index) => ({
      name: entry.name, color: entry.color, mesh: meshes[index]!,
    }))).buffer as ArrayBuffer);
    expect(restored.map((body) => body.color)).toEqual(['#ff0000', '#ffffff', '#e8e8e8']);
  });
});

// ─── AC9 — body names and order ───────────────────────────────────────────────

describe('AC9 — body names and order', () => {
  const dom = new JSDOM('<!doctype html><html></html>');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
    <g id="A"><rect x="-8" y="-8" width="5" height="5" fill="#ff0000"/></g>
    <g id="B"><rect x="2" y="2" width="5" height="5" fill="#00ff00"/></g>
  </svg>`;

  function workspace(svgText = svg): Workspace {
    const mesh = toMesh(box);
    const face = selectFace(mesh, 0);
    const only: FaceWork = { id: 'face-1', label: 'Face 1', scope: 'owning-body' as const, picker: 2, wall: { triangle: face.triangles[0], picker: 1 }, triangles: face.triangles, frame: face.frame, contours: face.contours, balance: face.balance, objects: [], groups: [], shared: defaultPlacement(), artworks: [], texts: [], selectedGroupIds: [] };
    importArtwork(only, svgText, 'a.svg', 'fill', { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser });
    return { faces: [only], activeFaceId: only.id, slots: [], sourceSlot: 1 };
  }

  it('lists a group’s insert, then its layers, before the next group', async () => {
    const state = workspace();
    const [first] = state.faces[0].groups;
    first.underprint = [defaultUnderLayer(), defaultUnderLayer()];
    for (const group of state.faces[0].groups) { group.depth = -1; group.direction = 'inward'; }
    const generated = await generateBodies(toMesh(box), state.faces);
    expect(generated.bodies.map((body) => body.name)).toEqual([
      'Face 1: A', 'Face 1: A base 1', 'Face 1: A base 2', 'Face 1: B',
    ]);
    expect(generated.bodies.map((body) => body.color)).toEqual(['#ff0000', '#ffffff', '#ffffff', '#00ff00']);
    // The pocket unions every band, so the base has a cavity to sit in.
    expect(generated.inserts).toHaveLength(4);
  });

  it('still suffixes a repeated name, with the band number before it', () => {
    const flat = flattenGroups([layered(-1, [defaultUnderLayer()], 'A')]);
    const names = flat.map((entry) => bandName({ label: 'Face 1' } as FaceWork, entry));
    expect(names).toEqual(['Face 1: A', 'Face 1: A base 1']);
  });
});

// ─── AC10 — refusals change nothing ───────────────────────────────────────────

const dom = new JSDOM('<!doctype html><html><body></body></html>');
// group-rows builds real DOM, so the AC10 and AC12 blocks drive the rendered card.
globalThis.document = dom.window.document as unknown as Document;

function rendered(group: Group, preferences: PreferencesStore = createPreferencesStore(new MapStorage())): {
  list: HTMLElement; checkpoints: string[]; messages: string[];
} {
  const list = document.createElement('div');
  const checkpoints: string[] = [];
  const messages: string[] = [];
  const context: GroupRowContext = {
    face: { groups: [group], texts: [], shared: defaultPlacement(), label: 'Face 1', selectedGroupIds: [] } as unknown as FaceWork,
    checkpoint: (key?: string | null) => { checkpoints.push(key ?? ''); },
    editText: () => {},
    renderFaces: () => {},
    renderGroups: () => renderGroupRows(list, context),
    queuePreview: () => {},
    syncTransformInputs: () => {},
    chooseDepthForm: (group, form) => { group.depthForm = form; },
    updateHandleSummary: () => {},
    scope: 'group',
    summaryOnly: false,
    status: (message: string) => { messages.push(message); },
    outlineStatus: (_, message) => { messages.push(message); },
    activeGroup: () => group,
    applySelection: () => {},
    onHoverGroup: () => {},
    deleteGroup: (groups, id) => groups.filter((entry) => entry.id !== id),
    refreshWallWarnings: () => {},
    underprintPreset: () => preferences.getPreferences().underprintPreset,
    saveUnderprintPreset: (layers) => preferences.setPreference('underprintPreset', layers),
    renderSlots: () => {},
    slots: () => [],
    filaments: () => ({ faces: [], slots: [], sourceSlot: 1 }),
  };
  // main.ts re-renders on the store's change event; the test wires the same.
  preferences.onPreferencesChange(() => renderGroupRows(list, context));
  renderGroupRows(list, context);
  return { list, checkpoints, messages };
}

describe('AC10 — refusals change nothing', () => {
  const typeThickness = (list: HTMLElement, value: string) => {
    const input = list.querySelector<HTMLInputElement>('.layerThickness')!;
    input.value = value;
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  };

  it.each(['0', '-0.1', 'NaN', ''])('refuses thickness %j without a state change or an undo step', (value) => {
    const group = layered(-0.5, [defaultUnderLayer()]);
    const { list, checkpoints } = rendered(group);
    typeThickness(list, value);
    expect(group.underprint[0].thickness).toBe(0.4);
    expect(checkpoints).toEqual([]);
  });

  it('accepts a positive thickness as one undo step', () => {
    const group = layered(-0.5, [defaultUnderLayer()]);
    const { list, checkpoints } = rendered(group);
    typeThickness(list, '0.15');
    expect(group.underprint[0].thickness).toBe(0.15);
    // Each accepted commit is discrete, not coalesced with the previous edit.
    typeThickness(list, '0.25');
    expect(checkpoints).toEqual(['', '']);
    // The card states the new total, not the old one.
    expect(list.querySelector('.underprintLine')!.textContent).toContain('total 0.75 mm');
  });

  it('adds two layers, then refuses a third and disables the button', () => {
    const group = layered(-0.5);
    const { list } = rendered(group);
    const add = () => list.querySelector<HTMLButtonElement>('.addLayer')!.click();
    expect(group.underprint).toEqual([]);
    add();
    add();
    expect(group.underprint).toHaveLength(MAX_UNDERPRINT_LAYERS);
    const button = list.querySelector<HTMLButtonElement>('.addLayer')!;
    expect(button.disabled).toBe(true);
    add();
    expect(group.underprint).toHaveLength(MAX_UNDERPRINT_LAYERS);
  });

  it('removes a layer and leaves the other in place', () => {
    const group = layered(-0.5, [{ thickness: 0.4, color: '#ffffff' }, { thickness: 0.3, color: '#e8e8e8' }]);
    const { list } = rendered(group);
    list.querySelectorAll<HTMLButtonElement>('.layerRemove')[1].click();
    expect(group.underprint.map((layer) => layer.color)).toEqual(['#ffffff']);
  });
});

// ─── AC12 — the device preset ────────────────────────────────────────────────

describe('AC12 — the underprint preset on the card', () => {
  const preset = [
    { thickness: 0.3, color: '#fafafa', material: 'Matte white' },
    { thickness: 0.2, color: '#dddddd' },
  ];
  const withPreset = (layers = preset) => {
    const storage = new MapStorage();
    const store = createPreferencesStore(storage);
    if (layers.length) store.setPreference('underprintPreset', layers);
    storage.writes = 0;
    return { storage, store };
  };
  const button = (list: HTMLElement, name: string) => list.querySelector<HTMLButtonElement>(`.${name}`);

  it('hides Use default while the preset is empty, and still adds the 0.4 mm white layer', () => {
    const group = layered(-0.5);
    const { list } = rendered(group, withPreset([]).store);
    expect(button(list, 'useDefault')).toBeNull();
    button(list, 'addLayer')!.click();
    expect(group.underprint).toEqual([defaultUnderLayer()]);
  });

  it('prefills + Add layer from the preset, layer by layer', () => {
    const group = layered(-0.5);
    const { list } = rendered(group, withPreset().store);
    button(list, 'addLayer')!.click();
    expect(group.underprint).toEqual([preset[0]]);
    button(list, 'addLayer')!.click();
    expect(group.underprint).toEqual(preset);
    // A copy, not the preset's own objects: editing the group leaves the preset.
    expect(group.underprint[0]).not.toBe(preset[0]);
  });

  it('Use default replaces this group’s stack only, as one undo step', () => {
    const group = layered(-0.5, [defaultUnderLayer()]);
    const other = layered(-0.5, [], 'Other');
    const { store } = withPreset();
    const { list, checkpoints } = rendered(group, store);
    rendered(other, store);
    button(list, 'useDefault')!.click();
    expect(group.underprint).toEqual(preset);
    expect(other.underprint).toEqual([]);
    expect(checkpoints).toEqual(['']);
    // Applied, so the card no longer offers it.
    expect(button(list, 'useDefault')).toBeNull();
    group.underprint[0].thickness = 1;
    expect(store.getPreferences().underprintPreset).toEqual(preset);
  });

  it('Save as default writes one key once, takes no undo step and re-renders the card', () => {
    const group = layered(-0.5, preset.map((layer) => ({ ...layer })));
    const { storage, store } = withPreset([]);
    const { list, checkpoints } = rendered(group, store);
    expect(button(list, 'useDefault')).toBeNull();
    button(list, 'saveDefault')!.click();
    expect(storage.writes).toBe(1);
    expect([...storage.map.keys()]).toEqual([PREFERENCES_KEY]);
    expect(JSON.parse(storage.map.get(PREFERENCES_KEY)!).underprintPreset).toEqual(preset);
    expect(checkpoints).toEqual([]);
    // The change event re-rendered the card: the stack is the preset now.
    expect(button(list, 'saveDefault')).toBeNull();
    expect(button(list, 'useDefault')).toBeNull();
  });

  it('Clear default on an empty group empties the preset', () => {
    const group = layered(-0.5);
    const { store } = withPreset();
    const { list } = rendered(group, store);
    expect(button(list, 'saveDefault')!.textContent).toBe('Clear default');
    button(list, 'saveDefault')!.click();
    expect(store.getPreferences().underprintPreset).toEqual([]);
    expect(button(list, 'useDefault')).toBeNull();
  });

  it('opening a project applies the preset to nothing', async () => {
    withPreset();
    const text = await serialize({
      model: { name: 'box.stl', bytes: new Uint8Array([1, 2, 3, 4]) },
      faces: [{
        id: 'face-1', label: 'Left', scope: 'owning-body' as const, picker: 2, wall: { triangle: 0, picker: 1 }, triangles: [0],
        artworks: [{ name: 'a.svg', text: '<svg/>', strokeMode: 'fill' as const, parser: 3 }],
        shared: defaultPlacement(), balance: [0, 0], objects: [], groups: [layered(-0.5)], texts: [],
      }],
      activeFaceId: 'face-1',
    });
    const { project } = await parse(text);
    expect(project.faces[0].groups[0].underprint).toEqual([]);
  });
});

// ─── AC11 — persistence ───────────────────────────────────────────────────────

describe('AC11 — project files', () => {
  const model = { name: 'box.stl', bytes: new Uint8Array([1, 2, 3, 4]) };
  const layerStack = [
    { thickness: 0.4, color: '#ffffff', material: 'White base' },
    { thickness: 0.25, color: '#e8e8e8' },
  ];

  const input = (groups: Group[]) => ({
    model,
    faces: [{
      id: 'face-1', label: 'Left', scope: 'owning-body' as const, picker: 2, wall: { triangle: 0, picker: 1 }, triangles: [0],
      artworks: [{ name: 'a.svg', text: '<svg/>', strokeMode: 'fill' as const, parser: 3 }],
      shared: defaultPlacement(), balance: [0, 0] as [number, number], objects: [], groups, texts: [],
    }],
    activeFaceId: 'face-1',
  });

  it('round-trips thickness, colour, material and order exactly', async () => {
    const group = layered(-0.5, layerStack);
    const { project } = await parse(await serialize(input([group])));
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.faces[0].groups[0].underprint).toEqual(layerStack.map((layer, i) => ({ ...layer, slot: i + 3 })));
    // A second save of that state is byte-identical (spec 0003 AC5).
    const first = await serialize(input([group]));
    const second = await serialize(input([group]));
    expect(second.replace(/"id": "group-[^"]*"/, '')).toBe(first.replace(/"id": "group-[^"]*"/, ''));
  });

  it('opens a version 6 file with no layers and re-saves it with an explicit empty stack', async () => {
    const text = await serialize(input([layered(-0.5)]));
    const stored = JSON.parse(text);
    stored.version = 6;
    // A version 6 file has no such field at all.
    delete stored.faces[0].groups[0].underprint;
    const { project } = await parse(JSON.stringify(stored));
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.faces[0].groups[0].underprint).toEqual([]);
    // Re-saving the migrated state writes the current version and the empty stack explicitly.
    const resaved = JSON.parse(await serialize(input([layered(-0.5)])));
    expect(resaved.version).toBe(PROJECT_VERSION);
    expect(resaved.faces[0].groups[0].underprint).toEqual([]);
  });

  it('omits `material` when it is not set, and keeps it when it is', async () => {
    const group = layered(-0.5, [{ thickness: 0.4, color: '#ffffff' }]);
    const { underprint } = JSON.parse(await serialize(input([group]))).faces[0].groups[0];
    expect(underprint).toEqual([{ thickness: 0.4, color: '#ffffff', slot: 3 }]);
  });
});

// ─── AC13 — the stack is visible before Generate ──────────────────────────────

describe('AC13 — the stack reads on the card before Generate', () => {
  it('every band of a layered group carries its own colour into the preview', () => {
    const flat = flattenGroups([layered(-0.5, [
      { thickness: 0.4, color: '#ffffff' },
      { thickness: 0.3, color: '#e8e8e8' },
    ])]);
    expect(flat.map((entry) => entry.color)).toEqual(['#ff0000', '#ffffff', '#e8e8e8']);
    // Distinct ids, so the viewport draws three meshes, not one.
    expect(new Set(flat.map((entry) => entry.id)).size).toBe(3);
  });

  it('the depth status names the total only when there are layers', () => {
    expect(depthStatus(layered(-0.5))).toBe('-0.50 mm inward');
    expect(depthStatus(layered(-0.5, [defaultUnderLayer(), defaultUnderLayer()])))
      .toBe('-0.50 mm inward, total 1.30 mm with 2 layers');
  });

  it('the card’s summary line and underprint line state the total', () => {
    const layeredGroup = layered(-0.5, [defaultUnderLayer(), defaultUnderLayer()]);
    expect(transformSummary(layeredGroup, defaultPlacement())).toContain('total 1.30 mm');
    expect(transformSummary(layered(-0.5), defaultPlacement())).not.toContain('total');
    expect(underprintLine(layeredGroup)).toBe('Underprint · 2 layers · 0.80 mm · total 1.30 mm');
    expect(underprintLine(layered(-0.5))).toBe('Underprint · none');
  });

  it('finding 19 — excluded group (depth 0) shows "excluded" in transformSummary, not "0.0 mm"', () => {
    const group = layered(0);
    expect(transformSummary(group, defaultPlacement())).toContain('excluded');
    expect(transformSummary(group, defaultPlacement())).not.toContain('0.0 mm');
    expect(transformSummary(group, defaultPlacement())).not.toContain('0.00 mm');
  });

  it('the wall warning states the breakdown it judges', () => {
    const group = layered(-0.5, [defaultUnderLayer(), defaultUnderLayer()]);
    expect(wallWarning('Face 1', group, stackDepth(group), 1))
      .toBe('Face 1: Ruby cuts through the part: 1.3 mm deep (0.5 mm insert + 2 × 0.4 mm underprint), 1.0 mm of material at its thinnest.');
    expect(wallWarning('Face 1', layered(-0.5), 0.5, 0.2))
      .toBe('Face 1: Ruby cuts through the part: 0.5 mm deep, 0.2 mm of material at its thinnest.');
  });

  it('a draft band previews at its own offset, not the insert’s', () => {
    const flat = bands(layered(-0.5, [defaultUnderLayer()]));
    const draft = previewArtwork(wasm, solidFromMesh(wasm, source), frame, face, flat[1], { draft: true });
    expect(draft).not.toBeNull();
    // A draft band is the raw band: 10 × 10 × 0.4, from z = −0.9 to z = −0.5.
    expect(volume(draft!.mesh)).toBeCloseTo(100 * 0.4, 2);
    expect(extremeZ(draft!.mesh, 'min')).toBeCloseTo(-0.9, 5);
  });
});

// ─── Spec 0011 AC15 — card ranks and keyboard focus identity ──────────────────

describe('AC15 — the card carries the right rank and keeps the exact control', () => {
  /**
   * Two groups on one face, rendered the way `main.ts` renders them, with a
   * `renderGroups` that re-renders in place so a click or a focus move behaves as it
   * does in the app.
   */
  function twoGroups(selected: string[]) {
    const groups = [layered(-0.5, [], 'Alpha'), layered(-0.5, [], 'Beta')];
    const face_: FaceWork = {
      groups, texts: [], shared: defaultPlacement(), label: 'Face 1', selectedGroupIds: selected,
    } as unknown as FaceWork;
    const list = document.createElement('div');
    const context = {
      face: face_,
      checkpoint: () => {},
      renderFaces: () => {},
      renderGroups: () => renderGroupRows(list, context),
      queuePreview: () => {},
      syncTransformInputs: () => {},
      updateHandleSummary: () => {},
      scope: 'group',
      summaryOnly: false,
      status: () => {},
      // Mirrors main.ts: the first explicitly selected id, or null when nothing is
      // selected (clear-selection Dec 2026). Export/depth still use the fallback but
      // the card rank does not.
      activeGroup: () => groups.find((entry) => entry.id === face_.selectedGroupIds[0]) ?? null,
      applySelection: (ids: string[]) => { face_.selectedGroupIds = ids; },
      onHoverGroup: () => {},
      deleteGroup: (entries: Group[], id: string) => entries.filter((entry) => entry.id !== id),
      refreshWallWarnings: () => {},
      underprintPreset: () => [],
      saveUnderprintPreset: () => {},
      slots: () => [],
      filaments: () => ({ faces: [], slots: [], sourceSlot: 1 }),
    } as unknown as GroupRowContext;
    renderGroupRows(list, context);
    const card = (id: string) => list.querySelector<HTMLElement>(`fieldset[data-id="${id}"]`)!;
    /** Selects `ids` and re-renders, exactly as `applySelection` + `renderGroups` do. */
    const select = (ids: string[]) => { face_.selectedGroupIds = ids; renderGroupRows(list, context); };
    return { list, groups, card, select };
  }

  it('all cards are idle when the selection is empty (clear-selection Dec 2026)', () => {
    const { groups, card } = twoGroups([]);
    // Empty selectedGroupIds → no card carries the active rank. The activeGroup()
    // fallback still applies to export and depth but no longer drives the visual state.
    expect(card(groups[0]!.id).classList.contains('active')).toBe(false);
    expect(card(groups[0]!.id).dataset.rank).toBe('idle');
    expect(card(groups[1]!.id).dataset.rank).toBe('idle');
  });

  it('gives a two-group selection exactly one active card and one dashed card', () => {
    const { groups, card, select } = twoGroups([]);
    select([groups[0]!.id, groups[1]!.id]);
    expect(card(groups[0]!.id).dataset.rank).toBe('active');
    expect(card(groups[1]!.id).dataset.rank).toBe('selected');
    expect(card(groups[1]!.id).classList.contains('active')).toBe(false);
    expect(card(groups[1]!.id).querySelector('.activeTag')?.textContent).toContain('Also selected');
  });

  it('all cards return to idle when the selection empties again', () => {
    const { groups, card, select } = twoGroups([]);
    select([groups[0]!.id, groups[1]!.id]);
    select([]);
    expect(card(groups[0]!.id).dataset.rank).toBe('idle');
    expect(card(groups[1]!.id).dataset.rank).toBe('idle');
  });

  it('restores focus to the exact underprint control, not a sibling layer\'s', () => {
    const layers_ = [{ thickness: 0.4, color: '#ffffff' }, { thickness: 0.3, color: '#e8e8e8' }];
    const group = layered(-0.5, layers_);
    const list = document.createElement('div');
    // jsdom only moves activeElement to a node that is in the document.
    dom.window.document.body.appendChild(list);
    const face_: FaceWork = {
      groups: [group], texts: [], shared: defaultPlacement(), label: 'Face 1', selectedGroupIds: [group.id],
    } as unknown as FaceWork;
    const context = {
      face: face_,
      checkpoint: () => {},
      renderFaces: () => {},
      renderGroups: () => renderGroupRows(list, context),
      queuePreview: () => {},
      syncTransformInputs: () => {},
      updateHandleSummary: () => {},
      scope: 'group',
      summaryOnly: false,
      status: () => {},
      activeGroup: () => group,
      applySelection: () => {},
      onHoverGroup: () => {},
      deleteGroup: (entries: Group[], id: string) => entries.filter((entry) => entry.id !== id),
      refreshWallWarnings: () => {},
      underprintPreset: () => [],
      saveUnderprintPreset: () => {},
      slots: () => [],
      filaments: () => ({ faces: [], slots: [], sourceSlot: 1 }),
    } as unknown as GroupRowContext;
    renderGroupRows(list, context);

    // Focus the SECOND layer's colour field: the one a first-class-match lookup
    // would have silently replaced with the first layer's.
    const secondLayer = list.querySelectorAll<HTMLElement>('.layer')[1]!;
    const target = secondLayer.querySelector<HTMLInputElement>('.layerColor')!;
    target.focus();
    expect(dom.window.document.activeElement).toBe(target);

    // A re-render replaces every node; focus must land on the equivalent control in
    // the same layer row, not on layer 1 and not on the card.
    renderGroupRows(list, context);
    const restored = dom.window.document.activeElement as HTMLElement;
    expect(restored).not.toBe(target);
    expect(restored.className).toContain('layerColor');
    expect(restored.closest('.layer')).not.toBeNull();
    expect([...list.querySelectorAll<HTMLElement>('.layer')].indexOf(restored.closest<HTMLElement>('.layer')!)).toBe(1);
  });
});

// ─── Spec 0011 AC16 — the picker is a real menu, not an inert activedescendant ─

describe('AC16 — the picker takes focus so its activedescendant is a real pointer', () => {
  it('is a focused menu whose named row resolves, and returns focus on close', async () => {
    const { createGroupPicker } = await import('../src/app/group-picker');
    const host = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(host);
    const opener = dom.window.document.createElement('button');
    opener.textContent = 'opener';
    dom.window.document.body.appendChild(opener);
    opener.focus();

    const picker = createGroupPicker(host);
    const groups = [layered(-0.5, [], 'Alpha'), layered(-0.5, [], 'Beta')];
    picker.open(groups, { x: 10, y: 10 }, () => {}, () => {}, groups[0]!.id, [groups[0]!.id]);

    const menu = host.querySelector<HTMLElement>('.group-picker')!;
    const named = menu.getAttribute('aria-activedescendant');
    // A listbox whose element never holds focus makes activedescendant inert in some
    // screen readers; a menu that holds focus and names an item inside it is honest.
    expect(menu.getAttribute('role')).toBe('menu');
    expect([...menu.querySelectorAll('[role]')].map((node) => node.getAttribute('role')))
      .toEqual(['menuitem', 'menuitem']);
    expect(dom.window.document.activeElement).toBe(menu);
    expect(named).toBeTruthy();
    expect(menu.querySelector(`#${named}`)).not.toBeNull();
    // Only the primary row is active.
    expect([...menu.querySelectorAll<HTMLElement>('.row')].map((row) => row.dataset.current))
      .toEqual(['true', 'false']);

    picker.close();
    expect(dom.window.document.activeElement).toBe(opener);
  });

  it('badges only the primary "active" and the other chosen rows "selected"', async () => {
    const { createGroupPicker } = await import('../src/app/group-picker');
    const host = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(host);
    const picker = createGroupPicker(host);
    const groups = [layered(-0.5, [], 'Alpha'), layered(-0.5, [], 'Beta'), layered(-0.5, [], 'Gamma')];
    // A two-group selection: Alpha is primary, Gamma is only also selected, Beta is
    // under the pointer but not chosen.
    picker.open(groups, { x: 10, y: 10 }, () => {}, () => {}, groups[0]!.id, [groups[0]!.id, groups[2]!.id]);
    const rows = [...host.querySelectorAll<HTMLElement>('.group-picker .row')];
    expect(rows.map((row) => row.querySelector('.name')!.textContent)).toEqual(['Alpha', 'Beta', 'Gamma']);
    // Exactly one row can call itself active, and the extra one is one rank down in
    // words as well as in `data-selected`, so a multi-selection never presents
    // several rows as the group the Placement fields would edit.
    expect(rows.map((row) => row.querySelector('.currentBadge')?.textContent ?? null))
      .toEqual(['active', null, 'selected']);
    expect(rows.map((row) => [row.dataset.current, row.dataset.selected]))
      .toEqual([['true', 'false'], ['false', 'false'], ['false', 'true']]);
    picker.close();
  });
});
