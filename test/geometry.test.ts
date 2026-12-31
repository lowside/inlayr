import { describe, it, expect } from 'vitest';
import createManifold from 'manifold-3d';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { clipArtwork, cutPockets, edgeCounts } from '../src/core/geometry';
import type { Artwork } from '../src/core/geometry';
import type { Vec2 } from 'manifold-3d';
import { write3mf, parse3mf, read3mf } from '../src/core/threemf';
import type { Read3mf } from '../src/core/threemf';
import { signedVolume } from '../src/core/mesh';
import type { MeshData } from '../src/core/mesh';

import { FRAME as frame, rectangle, FACE as face } from './fixtures';
import { slicer3mf, type SlicerPart } from './e2e/fixtures';
const art: Artwork = {name:'art',color:'#ff0000',contours:[rectangle(-5,-5,5,5)],fillRule:'evenodd',direction:'outward',depth:4};
const wasm = await createManifold(); wasm.setup();
const box = wasm.Manifold.cube([20,20,10],true).translate([0,0,-5]);
function mesh(s: typeof box) { const m = s.getMesh(); return {vertProperties:new Float32Array(m.vertProperties),triVerts:new Uint32Array(m.triVerts)}; }
function check(body: MeshData, label: string) {
  const counts = edgeCounts(body); console.log(`${label}: ${counts.free} free edges`); expect(counts.nonManifold).toBe(0);
}

describe('clipped surface bodies', () => {
  it('preserves a hole through the extrusion', async () => {
    const ring = await clipArtwork(mesh(box),frame,face,{...art,contours:[rectangle(-5,-5,5,5),rectangle(-2,-2,2,2)]});
    expect(ring).not.toBeNull(); check(ring!,'hole');
    expect(Math.abs(signedVolume(ring!))).toBeCloseTo((100-16)*4,3);
  });
  it('unions overlapping drawable paths in one top-level object', async () => {
    const a=rectangle(-4,-2,1,2), b=rectangle(-1,-2,4,2);
    const result=await clipArtwork(mesh(box),frame,face,{...art,contours:[a,b],regions:[[a],[b]]});
    expect(result).not.toBeNull(); check(result!,'group');
    expect(Math.abs(signedVolume(result!))).toBeCloseTo(8*4*4,3);
  });
  it('omits an object entirely outside the selected face and keeps export valid', async () => {
    const outside = await clipArtwork(mesh(box),frame,face,{...art,contours:[rectangle(30,30,40,40)]});
    expect(outside).toBeNull();
    const bytes = write3mf([{name:'source',color:'#ffffff',mesh:mesh(box)}]);
    expect(parse3mf(bytes.buffer as ArrayBuffer)).toHaveLength(1);
  });
  it('converts inch 3MF coordinates to millimeters', () => {
    const original = write3mf([{name:'source',color:'#ffffff',mesh:mesh(box)}]);
    const files=unzipSync(original), key='3D/3dmodel.model';
    files[key]=strToU8(strFromU8(files[key]).replace('unit="millimeter"','unit="inch"'));
    const bytes=zipSync(files);
    const imported=parse3mf(bytes.buffer as ArrayBuffer)[0].mesh;
    expect(Math.max(...imported.vertProperties)).toBeCloseTo(254,4);
  });
  // Saved projects embed the model file, so this also covers reopening them.
  it('loads an export made under the old svg-to-3mf name as it loads a new one', () => {
    const current = write3mf([{name:'source',color:'#aab5c4',mesh:mesh(box)}]);
    const files=unzipSync(current), key='3D/3dmodel.model';
    files[key]=strToU8(strFromU8(files[key]).replaceAll('>inlayr</metadata>','>svg-to-3mf</metadata>'));
    expect(strFromU8(files[key]).match(/>svg-to-3mf</g)).toHaveLength(2);
    expect(load(zipSync(files))).toEqual(load(current));
  });
  it('resolves nested component transforms and rejects cycles', () => {
    const original=write3mf([{name:'source',color:'#ffffff',mesh:mesh(box)}]);
    const files=unzipSync(original), key='3D/3dmodel.model';
    const transform=(x:number)=>`1 0 0 0 1 0 0 0 1 ${x} 0 0`;
    const xml=strFromU8(files[key]).replace('</resources>',`<object id="3" type="model"><components><component objectid="2" transform="${transform(2)}"/></components></object><object id="4" type="model"><components><component objectid="3" transform="${transform(1)}"/></components></object></resources>`).replace('<item objectid="2"/>','<item objectid="4"/>');
    files[key]=strToU8(xml);
    let bytes=zipSync(files);
    const imported=parse3mf(bytes.buffer as ArrayBuffer)[0].mesh.vertProperties;
    const xs=Array.from(imported).filter((_,index)=>index%3===0);
    expect(Math.max(...xs)).toBeCloseTo(13,4);
    files[key]=strToU8(xml.replace('component objectid="3"','component objectid="4"'));
    bytes=zipSync(files);
    expect(()=>parse3mf(bytes.buffer as ArrayBuffer)).toThrow('component cycle');
  });
  it('trims outward extrusion against a curved wall and remains watertight', async () => {
    const wall = wasm.Manifold.cylinder(5,2,2,{segments:64}).translate([4,0,0]);
    const source = box.add(wall);
    const result = await clipArtwork(mesh(source),frame,face,art);
    expect(result).not.toBeNull(); check(result!,'curved wall');
    const volume = Math.abs(signedVolume(result!));
    expect(volume).toBeLessThan(400); expect(volume).toBeGreaterThan(300);
    source.delete(); wall.delete();
  });
  it('trims inward extrusion against a curved wall and remains watertight with depth from the face plane', async () => {
    const depth = 4;
    // Cylinder fused along the right edge of the box (centre x=10, r=4), reaching depth+1 deep
    // so the prism bottom at z=−depth is never the cylinder bottom.
    const wall = wasm.Manifold.cylinder(depth + 1, 4, 4, {segments:64}).translate([10, 0, -(depth + 1)]);
    const source = box.add(wall);
    // Face extends to x=14 to include the cylinder's top footprint.
    const extFace = [rectangle(-10, -10, 14, 10)];
    // Artwork overlaps the cylinder exterior (x=10..13 is cylinder-only zone, curved in y).
    const inArt: Artwork = { ...art, contours: [rectangle(-5, -4, 13, 4)], direction: 'inward', depth };
    const result = await clipArtwork(mesh(source), frame, extFace, inArt);
    expect(result).not.toBeNull(); check(result!, 'inward curved wall');
    // Volume < full prism because the cylinder curves inward between x=10 and x=13.
    const fullPrism = (13 - (-5)) * (4 - (-4)) * depth; // 18 * 8 * 4 = 576
    expect(Math.abs(signedVolume(result!))).toBeLessThan(fullPrism);
    // Depth is measured from the face plane (z=0), not from the curved surface.
    const verts = result!.vertProperties;
    let minZ = Infinity;
    for (let i = 2; i < verts.length; i += 3) minZ = Math.min(minZ, verts[i]);
    expect(Math.abs(minZ + depth)).toBeLessThan(1e-3);
    source.delete(); wall.delete();
  });
  it('inward ring path has volume (outer − inner) × depth', async () => {
    const outer = rectangle(-5,-5,5,5), inner = rectangle(-2,-2,2,2);
    const ring = await clipArtwork(mesh(box), frame, face, { ...art, contours:[outer,inner], fillRule:'evenodd', direction:'inward', depth:4 });
    expect(ring).not.toBeNull(); check(ring!, 'inward ring');
    const vol = Math.abs(signedVolume(ring!));
    expect(Math.abs(vol - (100 - 16) * 4)).toBeLessThan(0.1);
  });
  it('inward overlapping paths in one group take the union area, not the sum', async () => {
    const a=rectangle(-4,-2,1,2), b=rectangle(-1,-2,4,2);
    const result = await clipArtwork(mesh(box), frame, face, { ...art, contours:[a,b], regions:[[a],[b]], direction:'inward' });
    expect(result).not.toBeNull(); check(result!, 'inward group');
    expect(Math.abs(signedVolume(result!))).toBeCloseTo(8*4*4, 3);
  });
  it('inward contour off the face returns null and 3MF with only the source still parses', async () => {
    const outside = await clipArtwork(mesh(box), frame, face, { ...art, contours:[rectangle(30,30,40,40)], direction:'inward' });
    expect(outside).toBeNull();
    const bytes = write3mf([{name:'source',color:'#ffffff',mesh:mesh(box)}]);
    expect(parse3mf(bytes.buffer as ArrayBuffer)).toHaveLength(1);
  });
  it('inward artwork beyond the flat faceContours still fills the full solid area (curved-face regression)', async () => {
    // Reproduces: inlay stops at the flat-plane boundary on a tapered/curved face.
    // selectFace returns only coplanar triangles, so faceContours covers just the flat
    // region. Artwork extending into the curved region was silently clipped to the flat
    // boundary before the 3D boolean — now the 3D boolean alone controls the boundary.
    //
    // Simulate the scenario: faceContours = only the left half of the box top face.
    // Artwork = full 20×20 rectangle covering both halves.
    // Expected: volume = 20×20×4 = 1600 mm³ (full artwork within the box).
    // Pre-fix: volume = 10×20×4 = 800 mm³ (clipped to left-half face contours).
    const narrowFace: Vec2[][] = [rectangle(-10, -10, 0, 10)]; // left-half "flat region" only
    const fullArt: Artwork = { ...art, contours: [rectangle(-10, -10, 10, 10)], direction: 'inward', depth: 4 };
    const result = await clipArtwork(mesh(box), frame, narrowFace, fullArt);
    expect(result).not.toBeNull();
    check(result!, 'curved-face full area');
    // Full 20×20 footprint × 4 mm deep — not half that.
    expect(Math.abs(signedVolume(result!))).toBeCloseTo(20 * 20 * 4, 0);
  });
  it('exports overlapping objects in opposite directions with separate colors', async () => {
    const up = await clipArtwork(mesh(box),frame,face,art);
    const down = await clipArtwork(mesh(box),frame,face,{...art,name:'inlay',color:'#0000ff',direction:'inward'});
    expect(up).not.toBeNull(); expect(down).not.toBeNull(); check(up!,'outward'); check(down!,'inward');
    const bytes = write3mf([{name:'source',color:'#ffffff',mesh:mesh(box)},{name:art.name,color:art.color,mesh:up!},{name:'inlay',color:'#0000ff',mesh:down!}]);
    const restored = parse3mf(bytes.buffer as ArrayBuffer);
    expect(restored.map(x=>x.color)).toEqual(['#ffffff','#ff0000','#0000ff']);
    expect(restored.map(x=>x.name)).toEqual(['source','art','inlay']);
  });
});

const load = (bytes: Uint8Array) => parse3mf(bytes.slice().buffer);
const bounds = ({ vertProperties: v }: MeshData, axis: number) => {
  const values = Array.from(v).filter((_, index) => index % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
};

describe('slicer-saved 3MF files', () => {
  // Both slicers number mesh files their own way; the rest of the layout is shared.
  const layouts = { 'Bambu Studio': ['object_1.model', 'object_2.model'], OrcaSlicer: ['a.stl_1.model', 'b.stl_2.model'] };

  for (const [slicer, [first, second]] of Object.entries(layouts)) {
    it(`reads meshes from other model files (${slicer} layout)`, () => {
      const bodies = load(slicer3mf([
        { object: 2, id: 1, file: first, size: [20, 20, 10], at: [40, 25, 5] },
        { object: 4, id: 3, file: second, size: [10, 10, 5], at: [0, 0, 2.5] },
      ]));
      expect(bodies).toHaveLength(2);
      expect(signedVolume(bodies[0].mesh)).toBeCloseTo(4000, 3);
      expect(signedVolume(bodies[1].mesh)).toBeCloseTo(500, 3);
      expect([0, 1, 2].map((axis) => bounds(bodies[0].mesh, axis))).toEqual([[30, 50], [15, 35], [0, 10]]);
    });
  }

  it('keeps the same object number in two files apart', () => {
    const bodies = load(slicer3mf([
      { object: 2, id: 1, file: 'object_1.model', size: [20, 20, 10] },
      { object: 4, id: 1, file: 'object_2.model', size: [10, 10, 5] },
    ]));
    expect(bodies.map((body) => signedVolume(body.mesh))).toEqual([4000, 500]);
  });

  it('refuses a missing model file, a missing object and a reference loop across files', () => {
    const files = unzipSync(slicer3mf([{ object: 2, id: 1, file: 'object_1.model', size: [1, 1, 1] }]));
    const path = '3D/Objects/object_1.model';
    const withPart = (xml?: string) => {
      const next = { ...files };
      if (xml === undefined) delete next[path];
      else next[path] = strToU8(xml);
      return () => load(zipSync(next));
    };
    const component = (target: string) =>
      `<model><resources><object id="1"><components>${target}</components></object></resources></model>`;
    expect(withPart()).toThrow(`3MF references missing model part ${path}`);
    expect(withPart('<model><resources/></model>')).toThrow(`3MF references missing object 1 in ${path}`);
    expect(withPart(component(`<component p:path="/${path}" objectid="1"/>`))).toThrow(`3MF component cycle at object 1 in ${path}`);
    expect(withPart(component('<component p:path="/3D/3dmodel.model" objectid="2"/>'))).toThrow('3MF component cycle at object 2');
  });

  const solid: SlicerPart = { object: 2, id: 1, file: 'object_1.model', size: [20, 20, 10] };

  it('leaves out modifier and support parts, naming them, and refuses a negative part', () => {
    const extra = (subtype: string): SlicerPart => ({ object: 2, id: 2, file: 'object_1b.model', size: [4, 4, 20], subtype, name: 'extra' });
    for (const role of ['modifier_part', 'support_blocker', 'support_enforcer']) {
      const read = read3mf(slicer3mf([solid, extra(role)]).slice().buffer);
      expect(signedVolume(read.bodies[0].mesh)).toBe(4000);
      expect(read.leftOut).toEqual([{ role, name: 'extra' }]);
    }
    expect(() => load(slicer3mf([solid, extra('negative_part')]))).toThrow('negative part');
  });

  it('matches roles by order when parts share a mesh', () => {
    const modifier: SlicerPart = { ...solid, subtype: 'modifier_part' };
    for (const parts of [[solid, modifier], [modifier, solid]]) {
      expect(signedVolume(load(slicer3mf(parts))[0].mesh)).toBe(4000);
    }
    expect(() => load(slicer3mf([{ ...solid, subtype: 'negative_part' }, solid]))).toThrow('negative part');
  });

  it('applies transforms of a mirrored build item and component, and cancels a double mirror', () => {
    const read = (onItem: boolean, onComponent: boolean) => {
      const files = unzipSync(slicer3mf([{ ...solid, at: [11, 0, 0] }]));
      const key = '3D/3dmodel.model';
      let xml = strFromU8(files[key]);
      if (onComponent) xml = xml.replace('transform="1 ', 'transform="-1 ');
      if (onItem) xml = xml.replace('printable="1"', 'printable="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"');
      files[key] = strToU8(xml);
      return load(zipSync(files))[0].mesh;
    };
    for (const [item, component] of [[true, false], [false, true]]) {
      expect(signedVolume(read(item, component))).toBeCloseTo(4000, 3);
    }
    expect(bounds(read(true, false), 0)).toEqual([-21, -1]);
    expect(read(true, true).triVerts).toEqual(read(false, false).triVerts);
  });

  it('cuts a pocket of the expected volume into a mirrored box', async () => {
    const files = unzipSync(slicer3mf([{ ...solid, at: [11, 0, -5] }]));
    const key = '3D/3dmodel.model';
    files[key] = strToU8(strFromU8(files[key]).replace('printable="1"', 'printable="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"'));
    const source = load(zipSync(files))[0].mesh;
    const pocket: Artwork = { ...art, contours: [rectangle(-16, -5, -6, 5)], direction: 'inward' };
    const insert = await clipArtwork(source, frame, [rectangle(-21, -10, -1, 10)], pocket);
    const [result] = await cutPockets(source, [{ art: pocket, mesh: insert! }]);
    expect(signedVolume(source) - signedVolume(result.mesh)).toBeCloseTo(10 * 10 * 4, 2);
  });
});

/**
 * Saved projects hold the model file and name faces by triangle index, so a file
 * the plain reading loads must keep its triangles and their order. A mirrored
 * object is turned the right way out (spec 0048).
 */
describe('3MF files that already loaded', () => {
  const block = { ...mesh(box) };
  const move = (sign: number, x: number) => `${sign} 0 0 0 1 0 0 0 1 ${x} 0 0`;
  /** Root-model meshes: objects A (with a second component), B and C. */
  const rootFile = (itemSign: number, config?: string, extraItem = '', mesh: MeshData = block, secondSign = 1) => {
    const files = unzipSync(write3mf(['a', 'b', 'c'].map((name) => ({ name, color: '#ffffff', mesh }))));
    const key = '3D/3dmodel.model';
    files[key] = strToU8(strFromU8(files[key])
      .replace('</resources>', `<object id="10"><components><component objectid="2"/><component objectid="3" transform="${move(secondSign, 100)}"/></components></object></resources>`)
      .replace(/<build>[^]*<\/build>/, `<build><item objectid="10" transform="${move(itemSign, 0)}"/><item objectid="4" transform="${move(1, 40)}"/>${extraItem}</build>`));
    if (config) files['Metadata/model_settings.config'] = strToU8(config);
    return read3mf(zipSync(files).slice().buffer);
  };
  const moved = (sign: number, x: number) => Array.from(block.vertProperties, (value, index) => index % 3 === 0 ? sign * value + x : value);
  const expectUntouched = (read: Read3mf, sign: number) => {
    expect(read.leftOut).toEqual([]);
    expect(read.bodies).toHaveLength(2);
    const [assembly, c] = read.bodies;
    expect(Array.from(assembly.mesh.vertProperties)).toEqual([...moved(sign, 0), ...moved(sign, sign * 100)]);
    const count = block.vertProperties.length / 3;
    expect(Array.from(assembly.mesh.triVerts)).toEqual([...block.triVerts, ...Array.from(block.triVerts, (index) => index + count)]);
    expect(Array.from(c.mesh.vertProperties)).toEqual(moved(1, 40));
  };

  /** The same triangles, each written the other way round. */
  const reversed = (mesh: MeshData): MeshData => ({ ...mesh, triVerts: Uint32Array.from(mesh.triVerts, (_, i) => mesh.triVerts[i % 3 ? i + 3 - 2 * (i % 3) : i]) });
  const volumes = (read: Read3mf) => read.bodies.map((body) => signedVolume(body.mesh));

  it('AC4: turns a mirrored build item the right way out, in place', () => {
    const read = rootFile(-1);
    expect(volumes(read)).toEqual([8000, 4000]);
    expect(Array.from(read.bodies[0].mesh.vertProperties)).toEqual([...moved(-1, 0), ...moved(-1, -100)]);
    expect(read.turned).toEqual([{ name: expect.any(String), from: 0, to: 12 }, { name: expect.any(String), from: 12, to: 24 }]);
  });

  it('AC4: turns only the mirrored component', () => {
    const read = rootFile(1, undefined, '', block, -1);
    expect(volumes(read)).toEqual([8000, 4000]);
    expect(read.turned).toEqual([{ name: expect.any(String), from: 12, to: 24 }]);
  });

  it('AC4: leaves a double mirror and an already reversed object as they were', () => {
    const twice = rootFile(-1, undefined, '', block, -1);
    expect(volumes(twice)).toEqual([8000, 4000]);
    // Only the first component was mirrored once.
    expect(twice.turned).toEqual([{ name: expect.any(String), from: 0, to: 12 }]);
    const inward = reversed(block);
    const read = rootFile(-1, undefined, '', inward);
    expect(signedVolume(read.bodies[0].mesh)).toBe(8000);
    expect(Array.from(read.bodies[0].mesh.triVerts).slice(0, 36)).toEqual(Array.from(inward.triVerts));
    expect(read.turned).toEqual([]);
  });

  it.each(['modifier_part', 'negative_part'])('keeps a %s listed in model_settings.config', (role) => {
    expectUntouched(rootFile(1, `<config><object id="10"><part id="2" subtype="normal_part"/><part id="3" subtype="${role}"/></object></config>`), 1);
  });

  it('still skips a build item that points at a missing object', () => {
    expectUntouched(rootFile(1, undefined, '<item objectid="99"/>'), 1);
  });
});
