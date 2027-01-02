import { describe, expect, it } from 'vitest';
import { FACE_PICKER, selectFace } from '../src/core/faces';
import type { MeshData } from '../src/core/mesh';
import { parse, PROJECT_VERSION, serialize } from '../src/core/project';
import { parseStl } from '../src/core/stl';
import { addFace, restoreWorkspace } from '../src/core/workspace';
import type { Workspace } from '../src/core/workspace';
import { splitTopStl } from './e2e/fixtures';

const bytes = splitTopStl();
const box = parseStl(bytes.buffer as ArrayBuffer);
const TOP = [0, 1, 2, 3, 4, 5], SLIVER = 3;
const sorted = (triangles: number[]) => [...triangles].sort((a, b) => a - b);

/** Quads standing on y = 0..100, one per step in the x-z profile, two triangles each. */
function strip(profile: [x: number, z: number][]): MeshData {
  const vertProperties = new Float32Array(profile.flatMap(([x, z]) => [x, 0, z, x, 100, z]));
  const triVerts = new Uint32Array(profile.slice(1).flatMap((_, i) => [i * 2, i * 2 + 2, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 1]));
  return { vertProperties, triVerts };
}

describe('picking a flat face (spec 0004 AC7, AC8)', () => {
  it('selects the same triangles and frame from every triangle, slivers included', () => {
    const picks = TOP.map((triangle) => selectFace(box, triangle));
    expect(sorted(picks[0].triangles)).toEqual(TOP);
    for (const pick of picks) expect(pick).toEqual(picks[0]);
    expect(picks[0].frame.normal[2]).toBeCloseTo(1, 9);
    expect(picks[0].frame.origin[0]).toBeCloseTo(50, 3);
    expect(picks[0].frame.origin[1]).toBeCloseTo(50, 3);
  });

  it('leaves out a narrow bevel, a shallow slope and a fold', () => {
    // Every corner of the first two strips is within the 1 µm flatness limit, or close to it.
    const bevel = strip([[0, 0], [90.1234567, 0], [90.1734567, -0.0009]]);
    expect(sorted(selectFace(bevel, 0).triangles)).toEqual([0, 1]);
    expect(sorted(selectFace(bevel, 2).triangles)).toEqual([2, 3]);
    const slope = strip([[0, 0], [50.1234567, 0], [100, -0.1]]);
    expect(sorted(selectFace(slope, 0).triangles)).toEqual([0, 1]);
    const fold = strip([[0, 0], [90.1234567, 0], [50, 0]]);
    expect(sorted(selectFace(fold, 0).triangles)).toEqual([0, 1]);
  });

  it('reaches across a triangle without area, and does not select it', () => {
    const [x, y] = [100, 50];
    const mesh: MeshData = {
      vertProperties: new Float32Array([0, 0, 0, x, 0, 0, x, y, 0, 0, y, 0, x / 2, y, 0, x, 2 * y, 0, 0, 2 * y, 0]),
      // Front half to the edge 2-3; the back half meets that line at corner 4 too.
      triVerts: new Uint32Array([0, 1, 2, 0, 2, 3, 2, 4, 3, 2, 5, 4, 5, 6, 4, 6, 3, 4]),
    };
    expect(sorted(selectFace(mesh, 0).triangles)).toEqual([0, 1, 3, 4, 5]);
    expect(() => selectFace(mesh, 2)).toThrow('Degenerate face');
  });

  it('allows for the rounding of a file written with three decimals', () => {
    // A strip 2 µm wide and 1 µm down: one step of the last decimal.
    expect(sorted(selectFace(strip([[0, 0], [50.123, 0], [50.125, -0.001], [120, -0.001]]), 2).triangles)).toEqual([0, 1, 2, 3, 4, 5]);
    // The same corners in a file with more decimals are a step in the part.
    expect(sorted(selectFace(strip([[0, 0], [50.123, 0], [50.125, -0.001], [119.98765, -0.001]]), 0).triangles)).toEqual([0, 1]);
  });
});

describe('the area a saved face reopens with (spec 0004 AC9)', () => {
  const model = { name: 'split.stl', bytes };
  const job = (triangle: number): Workspace => {
    const workspace: Workspace = { faces: [], activeFaceId: null, slots: [], sourceSlot: 1 };
    addFace(workspace, selectFace(box, triangle));
    return workspace;
  };
  const reopen = async (text: string) => restoreWorkspace((await parse(text)).project, box);

  it('reopens a new face whole', async () => {
    const workspace = job(SLIVER), saved = await serialize({ ...workspace, model });
    const opened = await reopen(saved);
    expect(opened.faces[0]).toEqual(workspace.faces[0]);
    expect(await serialize({ ...opened, model })).toBe(saved);
  });

  // 13 is what 0.2.1 writes; 15 was the last without the rule.
  it.each([13, 15].flatMap((version) => [
    { version, triangle: SLIVER, patch: [SLIVER] }, { version, triangle: 0, patch: [0, 1, 2] }, { version, triangle: 5, patch: [4, 5] },
  ]))('keeps the patch version $version saved from triangle $triangle, also after saving again', async ({ version, triangle, patch }) => {
    const old = JSON.parse(await serialize({ ...job(triangle), model }));
    old.version = version;
    old.faces[0].triangle = triangle;
    delete old.faces[0].picker;
    const opened = await reopen(JSON.stringify(old));
    expect(opened.faces[0].triangles[0]).toBe(triangle);
    expect(sorted(opened.faces[0].triangles)).toEqual(patch);
    const saved = await serialize({ ...opened, model });
    expect(JSON.parse(saved)).toMatchObject({ version: PROJECT_VERSION, faces: [{ triangle, picker: 1 }] });
    const again = await reopen(saved);
    expect(again.faces[0]).toEqual(opened.faces[0]);
    expect(await serialize({ ...again, model })).toBe(saved);
  });

  it.each([undefined, 0, FACE_PICKER + 1])('refuses the unknown rule %s', async (picker) => {
    const file = JSON.parse(await serialize({ ...job(0), model }));
    file.faces[0].picker = picker;
    await expect(parse(JSON.stringify(file))).rejects.toThrow('unknown face selection rule');
  });
});
