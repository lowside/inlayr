import { strToU8, zipSync } from 'fflate';

/**
 * Binary STL writer for e2e fixtures.
 *
 * The box is deliberately **offset from the world origin**. A box centred on the
 * origin has an identity face basis on its top face, which hid five real bugs in
 * the placement maths: a double-subtracted face origin, a missing inverse in the
 * draft matrix, and drag deltas converted in the wrong units all pass with an
 * identity basis and fail on a real model.
 */

export const BOX_OFFSET: [number, number, number] = [40, 25, 7];

export function boxStl(width = 20, depth = 20, height = 10, offset: [number, number, number] = BOX_OFFSET): Uint8Array {
  const hx = width / 2, hy = depth / 2;
  // z from -height to 0 before the offset, so the top face sits on z = offset[2].
  const v = [
    [-hx, -hy, -height], [hx, -hy, -height], [hx, hy, -height], [-hx, hy, -height],
    [-hx, -hy, 0], [hx, -hy, 0], [hx, hy, 0], [-hx, hy, 0],
  ].map(([x, y, z]) => [x + offset[0], y + offset[1], z + offset[2]]);
  const faces: [number, number, number][] = [
    [0, 2, 1], [0, 3, 2], // bottom
    [4, 5, 6], [4, 6, 7], // top
    [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
    [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
  ];
  const buffer = new ArrayBuffer(84 + faces.length * 50);
  const view = new DataView(buffer);
  view.setUint32(80, faces.length, true);
  faces.forEach((face, index) => {
    let at = 84 + index * 50 + 12;
    for (const vertex of face) {
      for (let axis = 0; axis < 3; axis++) {
        view.setFloat32(at, v[vertex][axis], true);
        at += 4;
      }
    }
  });
  return new Uint8Array(buffer);
}

/**
 * An L-shaped bracket, 60 x 45 x 6 mm with arms 15 mm wide, its top on z = `offset[2]` and its outer
 * corner at `offset`. The middle of the top is (30, 22.5) from that corner and lies off the material;
 * the balance point is (22.5, 15).
 */
export function lShapeStl([x, y, z] = BOX_OFFSET): Uint8Array {
  const outline = [[0, 0], [60, 0], [60, 15], [15, 15], [15, 45], [0, 45]];
  const at = (i: number, height: number) => [outline[i % 6][0] + x, outline[i % 6][1] + y, height + z];
  const triangles = [
    ...[1, 2, 3, 4].flatMap((i) => [[at(0, 0), at(i, 0), at(i + 1, 0)], [at(0, -6), at(i + 1, -6), at(i, -6)]]),
    ...outline.flatMap((_, i) => [[at(i, -6), at(i + 1, -6), at(i + 1, 0)], [at(i, -6), at(i + 1, 0), at(i, 0)]]),
  ];
  const stl = new Uint8Array(84 + triangles.length * 50), view = new DataView(stl.buffer);
  view.setUint32(80, triangles.length, true);
  triangles.forEach((triangle, i) => triangle.flat().forEach((value, k) => view.setFloat32(84 + i * 50 + 12 + k * 4, value, true)));
  return stl;
}

/**
 * A 100x100x10 box, corner at the origin, whose top is flat but split across the middle by two triangles
 * 0.12 µm high. One corner is rounded up 0.01 µm, which turns the second one by degrees.
 */
export function splitTopStl(): Uint8Array {
  const y = 50 + 2 ** -13;
  const vertices = [
    [0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 100, 0],
    [0, 0, 10], [100, 0, 10], [100, 100, 10], [0, 100, 10],
    [0, 50, 10], [100, 50, 10], [0, y, 10.00001], [100, y, 10],
  ];
  const faces = [
    [4, 5, 9], [4, 9, 8], [8, 9, 11], [8, 11, 10], [10, 11, 6], [10, 6, 7], // top: front half, slivers, back half
    [0, 2, 1], [0, 3, 2], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
    [1, 2, 6], [1, 6, 11], [1, 11, 9], [1, 9, 5],
    [0, 7, 3], [0, 10, 7], [0, 8, 10], [0, 4, 8],
  ];
  const stl = new Uint8Array(84 + faces.length * 50), view = new DataView(stl.buffer);
  view.setUint32(80, faces.length, true);
  faces.forEach((face, i) => face.forEach((vertex, corner) => vertices[vertex].forEach((value, axis) =>
    view.setFloat32(84 + i * 50 + 12 + (corner * 3 + axis) * 4, value, true))));
  return stl;
}

/** A 40x30x10 box with a sealed 36x26x6 cavity (2 mm walls), and optionally a loose 10x10x2 solid in it. */
export function hollowBoxStl(core = false, [x, y, z] = BOX_OFFSET): Uint8Array {
  const cavity = boxStl(36, 26, 6, [x, y, z - 2]);
  // Swap two corners of every triangle, so the cavity wall faces the empty space.
  for (let at = 84; at < cavity.length; at += 50) {
    const corner = cavity.slice(at + 12, at + 24);
    cavity.copyWithin(at + 12, at + 24, at + 36);
    cavity.set(corner, at + 24);
  }
  const shells = [boxStl(40, 30, 10, [x, y, z]), cavity, ...(core ? [boxStl(10, 10, 2, [x, y, z - 4])] : [])];
  const stl = new Uint8Array(84 + shells.reduce((sum, shell) => sum + shell.length - 84, 0));
  let at = 84;
  for (const shell of shells) {
    stl.set(shell.subarray(84), at);
    at += shell.length - 84;
  }
  new DataView(stl.buffer).setUint32(80, (stl.length - 84) / 50, true);
  return stl;
}

export const twoGroupsSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
  <g id="red"><rect x="-8" y="-8" width="6" height="6" fill="#ff0000"/></g>
  <g id="green"><rect x="2" y="2" width="6" height="6" fill="#00ff00"/></g>
</svg>`;

/**
 * Three overlapping groups for the picker and hover specs (spec 0011).
 *
 * A is drawn first and C last, so at the shared centre the topmost group is C and
 * the picker must offer C, B, A in that order. Each rectangle is a distinct colour
 * so a screenshot check can tell them apart.
 */
export const overlappingGroupsSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 24 24">
  <g id="A"><rect x="-7" y="-7" width="8" height="8" fill="#ff0000"/></g>
  <g id="B"><rect x="-4" y="-4" width="8" height="8" fill="#00ff00"/></g>
  <g id="C"><rect x="-1" y="-1" width="6" height="6" fill="#0000ff"/></g>
</svg>`;

export const oneGroupSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 20 20">
  <g id="wolf"><circle cx="0" cy="0" r="5" fill="#808080"/></g>
</svg>`;

/**
 * Imports as two shapes in one group with one difference (spec 0039): the picture
 * is left out. The unpainted background was a solid until reading 3 (Part 2).
 */
export const mixedSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="art">
  <rect id="background" width="100" height="100" fill="none"/>
  <rect id="square" x="20" y="20" width="30" height="30" fill="#ff0000"/>
  <line id="rule" x1="10" y1="80" x2="90" y2="80" stroke="#0000ff" stroke-width="4"/>
  <image id="photo" x="60" y="20" width="20" height="20" href="data:image/gif;base64,R0lGODlhAQABAAAAACw="/>
</g></svg>`;

export interface SlicerPart {
  /** Object id inside its own model file; Bambu Studio and OrcaSlicer repeat it as the part id. */
  id: number;
  file: string;
  size: [number, number, number];
  /** Where the component puts the centred box inside its object. */
  at?: [number, number, number];
  /** Root object this part belongs to; parts that share one are one plate object. */
  object: number;
  subtype?: string;
  name?: string;
}

/**
 * The package layout Bambu Studio 2.9 and OrcaSlicer 2.5 save: a root model whose
 * objects only hold `p:path` components, one mesh file per part, and
 * `Metadata/model_settings.config` naming each part's role.
 */
export function slicer3mf(parts: SlicerPart[]): Uint8Array {
  const ns = 'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" ' +
    'xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"';
  const model = (resources: string, build: string) => strToU8(
    `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" ${ns}>\n <resources>\n${resources}\n </resources>\n ${build}\n</model>\n`);
  const move = (at: [number, number, number]) => `1 0 0 0 1 0 0 0 1 ${at.join(' ')}`;
  const files: Record<string, Uint8Array> = {};
  for (const part of parts) {
    const [w, d, h] = part.size.map((n) => n / 2);
    const vertices = [[-w, -d, -h], [w, -d, -h], [w, d, -h], [-w, d, -h], [-w, -d, h], [w, -d, h], [w, d, h], [-w, d, h]]
      .map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('');
    const triangles = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
      .map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('');
    files[`3D/Objects/${part.file}`] = model(
      `  <object id="${part.id}" type="model"><mesh><vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh></object>`, '<build/>');
  }
  const objects = [...new Set(parts.map((part) => part.object))];
  const of = (object: number) => parts.filter((part) => part.object === object);
  files['3D/3dmodel.model'] = model(
    objects.map((object) => `  <object id="${object}" type="model"><components>${of(object).map((part) =>
      `<component p:path="/3D/Objects/${part.file}" objectid="${part.id}" transform="${move(part.at ?? [0, 0, 0])}"/>`).join('')}</components></object>`).join('\n'),
    `<build>${objects.map((object) => `<item objectid="${object}" printable="1"/>`).join('')}</build>`);
  files['Metadata/model_settings.config'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${objects.map((object) =>
    `  <object id="${object}">\n    <metadata key="name" value="part"/>\n${of(object).map((part) =>
      `    <part id="${part.id}" subtype="${part.subtype ?? 'normal_part'}">\n      <metadata key="name" value="${part.name ?? 'part'}"/>\n    </part>`).join('\n')}\n  </object>`).join('\n')}\n</config>\n`);
  files['_rels/.rels'] = strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>');
  return zipSync(files);
}

/**
 * A 20 mm block whose top curves gently at the middle and steeply at the rim, in strips of uneven
 * width: flat faces with many triangles, and regions that differ with the triangle they start from.
 */
export function domeStl(): Uint8Array {
  const xs = [0];
  for (let i = 1; xs[i - 1]! < 20; i++) xs.push(Math.min(20, xs[i - 1]! + (i % 7 === 0 ? 1.5 : 0.04 * (1 + i % 5))));
  const z = (x: number) => 10 - 6 * ((x - 10) / 10) ** 4;
  const quads: number[][][] = [];
  // Corners run counter-clockwise seen from outside.
  quads.push([[0, 0, 0], [0, 0, z(0)], [0, 20, z(0)], [0, 20, 0]]);
  quads.push([[20, 0, 0], [20, 20, 0], [20, 20, z(20)], [20, 0, z(20)]]);
  xs.slice(1).forEach((b, i) => {
    const a = xs[i]!;
    quads.push([[a, 0, z(a)], [b, 0, z(b)], [b, 20, z(b)], [a, 20, z(a)]]);
    quads.push([[a, 0, 0], [a, 20, 0], [b, 20, 0], [b, 0, 0]]);
    quads.push([[a, 0, 0], [b, 0, 0], [b, 0, z(b)], [a, 0, z(a)]]);
    quads.push([[a, 20, 0], [a, 20, z(a)], [b, 20, z(b)], [b, 20, 0]]);
  });
  const triangles = quads.flatMap(([a, b, c, d]) => [[a!, b!, c!], [a!, c!, d!]]);
  const stl = new Uint8Array(84 + triangles.length * 50), view = new DataView(stl.buffer);
  view.setUint32(80, triangles.length, true);
  triangles.forEach((triangle, i) => triangle.forEach((vertex, corner) => vertex.forEach((value, axis) =>
    view.setFloat32(84 + i * 50 + 12 + (corner * 3 + axis) * 4, value, true))));
  return stl;
}
