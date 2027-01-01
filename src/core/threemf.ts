/**
 * 3MF read/write.
 *
 * Reading: unzips the package, finds the root 3D model part, and flattens every
 * build item into one indexed mesh. Object colours are recovered from
 * basematerials / colorgroup so a round-trip keeps per-body colour.
 *
 * There are two readings. The plain one looks only at the root model part. A
 * file it rejects is read again the way Bambu Studio and OrcaSlicer write them
 * (see `read3mf`). Saved projects hold the model file and name faces by
 * triangle index, so a file the plain reading loads must keep its triangles and
 * their order: put new behaviour behind `slicer`. Both turn a mirrored object
 * the right way out (ADR-0043).
 *
 * Writing: one <object> per body. A single basematerials group lists the
 * filaments in use by name and colour, and each triangle points at its entry.
 * Each object points at a colour group of the same colour: OrcaSlicer reads
 * only those, one colour per group, and other readers may know only base
 * materials, which are core 3MF (spec 0009, tier A).
 */

import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import type { MeshData } from './mesh.js';
import { emptyMesh, signedVolume } from './mesh.js';
import { parseXml, localName, child, children, findByLocalName, escapeXml } from './xml.js';
import type { XNode } from './xml.js';
import { colorsNear, normalizeColor } from './color.js';

export interface ImportedBody {
  name: string;
  color: string; // #rrggbb
  mesh: MeshData;
}

/** A slicer modifier or support part that is not model material. */
export interface LeftOutPart {
  role: string; // e.g. modifier_part
  name: string;
}

/** Triangles `from` up to `to` of the merged model, read the other way round before version 15. */
export interface TurnedObject {
  name: string;
  from: number;
  to: number;
}

export interface Read3mf {
  bodies: ImportedBody[];
  leftOut: LeftOutPart[];
  /** True when a transform mirrors an object; two mirrors cancel. */
  mirrored: boolean;
  turned: TurnedObject[];
}

interface MaterialTable {
  /** resource id -> array of display colours indexed by pindex */
  byResource: Map<string, string[]>;
}

const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  maroon: '#800000',
  olive: '#808000',
  lime: '#00ff00',
  navy: '#000080',
  purple: '#800080',
  teal: '#008080',
  orange: '#ffa500',
  pink: '#ffc0cb',
  brown: '#a52a2a',
};

export function parseColor(input: string | undefined, fallback = '#ffffff'): string {
  if (!input) return fallback;
  const named = NAMED_COLORS[input.trim().toLowerCase()];
  if (named) return named;
  return normalizeColor(input, fallback);
}

function collectMaterials(model: XNode): MaterialTable {
  const table: MaterialTable = { byResource: new Map() };
  const walk = (node: XNode) => {
    const ln = localName(node.name);
    if (ln === 'basematerials') {
      const colors = children(node, 'base').map((b) => normalizeColor(b.attrs.displaycolor));
      table.byResource.set(node.attrs.id, colors);
    } else if (ln === 'colorgroup') {
      const colors = children(node, 'color').map((b) => normalizeColor(b.attrs.color));
      table.byResource.set(node.attrs.id, colors);
    }
    for (const c of node.children) walk(c);
  };
  walk(model);
  return table;
}

/** Consecutive triangles that went through the same transforms. */
interface Run {
  triangles: number;
  mirrored: boolean;
  /** Its winding is the reverse of the file's. */
  reversed: boolean;
}

interface Placed {
  mesh: MeshData;
  runs: Run[];
}

function transformMesh({ mesh, runs }: Placed, transform: string | undefined): Placed {
  if (!transform) return { mesh, runs };
  const parts = transform.trim().split(/\s+/).map(Number);
  if (parts.length !== 12 || parts.some((v) => !Number.isFinite(v))) return { mesh, runs };
  // 3MF stores a row-major 3x4 affine: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32
  // i.e. three rows of the 4x3 matrix, translation in the last row.
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22, m30, m31, m32] = parts;
  const src = mesh.vertProperties;
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    out[i] = m00 * x + m10 * y + m20 * z + m30;
    out[i + 1] = m01 * x + m11 * y + m21 * z + m31;
    out[i + 2] = m02 * x + m12 * y + m22 * z + m32;
  }
  const triVerts = Uint32Array.from(mesh.triVerts);
  const moved = { vertProperties: out, triVerts };
  if (m00 * (m11 * m22 - m12 * m21) - m01 * (m10 * m22 - m12 * m20) + m02 * (m10 * m21 - m11 * m20) >= 0) return { mesh: moved, runs };
  // A mirror turns a solid inside out, unless the program that wrote it had
  // already reversed its triangles.
  const reverse = signedVolume(moved) < 0;
  if (reverse) {
    for (let i = 0; i < triVerts.length; i += 3) {
      const second = triVerts[i + 1];
      triVerts[i + 1] = triVerts[i + 2];
      triVerts[i + 2] = second;
    }
  }
  return {
    mesh: moved,
    runs: runs.map((run) => ({ ...run, mirrored: !run.mirrored, reversed: run.reversed !== reverse })),
  };
}

const UNIT_MM: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

/** One `.model` file in the package. Object and material ids are scoped to it. */
interface ModelPart {
  path: string;
  factor: number;
  materials: MaterialTable;
  objects: Map<string, XNode>;
  build: XNode | undefined;
}

function readPart(path: string, file: Uint8Array): ModelPart {
  const modelNode = child(parseXml(strFromU8(file)), 'model');
  if (!modelNode) throw new Error('3MF model part is malformed');
  const factor = UNIT_MM[modelNode.attrs.unit ?? 'millimeter'];
  if (factor === undefined) throw new Error(`Unsupported 3MF unit: ${modelNode.attrs.unit}`);
  const resources = findByLocalName(modelNode, 'resources');
  const materials = resources ? collectMaterials(resources) : { byResource: new Map() };
  const objects = new Map<string, XNode>();
  if (resources) {
    for (const obj of children(resources, 'object')) {
      if (obj.attrs.id) objects.set(obj.attrs.id, obj);
    }
  }
  return { path, factor, materials, objects, build: findByLocalName(modelNode, 'build') };
}

function scaleMesh(mesh: MeshData, factor: number): MeshData {
  if (factor !== 1) for (let i = 0; i < mesh.vertProperties.length; i++) mesh.vertProperties[i] *= factor;
  return mesh;
}

/** The production extension's `path` attribute, under whatever prefix the file binds. */
function productionPath(node: XNode): string | undefined {
  const key = Object.keys(node.attrs).find((name) => name.endsWith(':path'));
  return key === undefined ? undefined : node.attrs[key].replace(/^\//, '');
}

/** The `<part>` records of `Metadata/model_settings.config`, by root object id
 * then part id. Parts that share a mesh share an id, so each id keeps them all,
 * in the order of the object's components. */
function partSettings(config: Uint8Array | undefined): Map<string, Map<string, LeftOutPart[]>> {
  const settings = new Map<string, Map<string, LeftOutPart[]>>();
  const root = config && child(parseXml(strFromU8(config)), 'config');
  for (const obj of root ? children(root, 'object') : []) {
    const parts = new Map<string, LeftOutPart[]>();
    for (const part of children(obj, 'part')) {
      const name = children(part, 'metadata').find((entry) => entry.attrs.key === 'name')?.attrs.value ?? '';
      const record = { role: part.attrs.subtype ?? 'normal_part', name };
      const same = parts.get(part.attrs.id);
      if (same) same.push(record);
      else parts.set(part.attrs.id, [record]);
    }
    settings.set(obj.attrs.id, parts);
  }
  return settings;
}

export function parse3mf(buffer: ArrayBuffer): ImportedBody[] {
  return read3mf(buffer).bodies;
}

/**
 * Reads a package plainly; if that fails or finds no triangles, reads it again
 * as a slicer project: meshes in other model parts (`p:path`), and modifier and
 * support parts left out.
 */
export function read3mf(buffer: ArrayBuffer): Read3mf {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buffer));
  } catch (err) {
    throw new Error(`Not a valid 3MF (zip) file: ${(err as Error).message}`);
  }
  try {
    const plain = readModel(files, false);
    if (plain.bodies.length) return plain;
  } catch {
    // The slicer reading reports its own error, which knows more about the file.
  }
  return readModel(files, true);
}

function readModel(files: Record<string, Uint8Array>, slicer: boolean): Read3mf {
  let modelPath = '3D/3dmodel.model';
  const rels = files['_rels/.rels'];
  if (rels) {
    const relsXml = parseXml(strFromU8(rels));
    const findRel = (node: XNode): XNode | undefined => {
      if (localName(node.name) === 'Relationship' && /3dmodel/i.test(node.attrs.Type ?? '')) return node;
      for (const c of node.children) {
        const found = findRel(c);
        if (found) return found;
      }
      return undefined;
    };
    const rel = findRel(relsXml);
    if (rel?.attrs.Target) modelPath = rel.attrs.Target.replace(/^\//, '');
  }
  if (!files[modelPath]) modelPath = '3D/3dmodel.model';
  if (!files[modelPath]) throw new Error('3MF has no 3D model part');

  const root = readPart(modelPath, files[modelPath]);
  const parts = new Map([[root.path, root]]);
  /** The part a component or build item points into; only slicer reading looks outside the root. */
  const partFor = (from: ModelPart, node: XNode): ModelPart => {
    const path = slicer ? productionPath(node) : undefined;
    if (path === undefined) return from;
    let part = parts.get(path);
    if (!part) {
      if (!files[path]) throw new Error(`3MF references missing model part ${path}`);
      part = readPart(path, files[path]);
      parts.set(path, part);
    }
    return part;
  };
  const settings = slicer ? partSettings(files['Metadata/model_settings.config']) : undefined;
  const leftOut = new Map<string, LeftOutPart>();

  const readObjectMesh = (obj: XNode): MeshData => {
    const meshNode = child(obj, 'mesh');
    if (!meshNode) return emptyMesh();
    const vertsNode = child(meshNode, 'vertices');
    const trisNode = child(meshNode, 'triangles');
    if (!vertsNode || !trisNode) return emptyMesh();
    const verts: number[] = [];
    for (const v of children(vertsNode, 'vertex')) {
      verts.push(Number(v.attrs.x ?? 0), Number(v.attrs.y ?? 0), Number(v.attrs.z ?? 0));
    }
    const tris = new Uint32Array(children(trisNode, 'triangle').length * 3);
    let t = 0;
    for (const tri of children(trisNode, 'triangle')) {
      tris[t++] = Number(tri.attrs.v1 ?? 0);
      tris[t++] = Number(tri.attrs.v2 ?? 0);
      tris[t++] = Number(tri.attrs.v3 ?? 0);
    }
    return { vertProperties: new Float32Array(verts), triVerts: tris };
  };

  const colorFor = (part: ModelPart, obj: XNode): string => {
    const pid = obj.attrs.pid;
    if (pid !== undefined) {
      const table = part.materials.byResource.get(pid);
      const idx = Number(obj.attrs.pindex ?? 0);
      if (table && table[idx]) return table[idx];
    }
    return '#ffffff';
  };
  /** An object flattened in the units of the part that holds it. */
  const resolveObject = (part: ModelPart, id: string, ancestors: Set<string>): Placed & { color: string } => {
    const where = part === root ? '' : ` in ${part.path}`;
    const obj = part.objects.get(id);
    if (!obj) throw new Error(`3MF references missing object ${id}${where}`);
    const key = `${part.path}#${id}`;
    if (ancestors.has(key)) throw new Error(`3MF component cycle at object ${id}${where}`);
    const components = child(obj, 'components');
    if (!components) {
      const mesh = readObjectMesh(obj);
      return { mesh, runs: [{ triangles: mesh.triVerts.length / 3, mirrored: false, reversed: false }], color: colorFor(part, obj) };
    }
    ancestors.add(key);
    const placed: Placed[] = [];
    let color = colorFor(part, obj);
    const records = part === root ? settings?.get(id) : undefined;
    const seen = new Map<string, number>();
    for (const component of children(components, 'component')) {
      const target = component.attrs.objectid;
      // The nth component using a mesh is the nth part record with its id.
      const nth = seen.get(target) ?? 0;
      seen.set(target, nth + 1);
      const record = records?.get(target)?.[nth];
      // Merging a negative part would add the material it is meant to remove.
      if (record?.role === 'negative_part') {
        throw new Error('3MF has a negative part, which inlayr cannot subtract. Apply or remove it in the slicer, then save again.');
      }
      // Modifiers and support blockers or enforcers are print settings, not material.
      if (record && record.role !== 'normal_part') {
        leftOut.set(`${id}/${target}/${nth}`, record);
        continue;
      }
      const from = partFor(part, component);
      const resolved = resolveObject(from, target, ancestors);
      scaleMesh(resolved.mesh, from.factor / part.factor);
      placed.push(transformMesh(resolved, component.attrs.transform));
      if (color === '#ffffff') color = resolved.color;
    }
    ancestors.delete(key);
    return { mesh: mergeMeshes(placed.map(({ mesh }) => mesh)), runs: placed.flatMap(({ runs }) => runs), color };
  };

  const out: ImportedBody[] = [];
  const items = root.build ? children(root.build, 'item') : [];
  if (items.length === 0) {
    for (const [id, obj] of root.objects) {
      const mesh = readObjectMesh(obj);
      if (mesh.triVerts.length > 0) out.push({ name: obj.attrs.name ?? `object ${id}`, color: colorFor(root, obj), mesh: scaleMesh(mesh, root.factor) });
    }
    return { bodies: out, leftOut: [], mirrored: false, turned: [] };
  }

  const turned: TurnedObject[] = [];
  let mirrored = false;
  let from = 0;

  for (const [i, item] of items.entries()) {
    const id = item.attrs.objectid;
    const part = partFor(root, item);
    const obj = id ? part.objects.get(id) : undefined;
    // The plain reading skips a dangling item; a slicer file that has one is refused.
    if (!obj && !slicer) continue;
    const resolved = resolveObject(part, id, new Set());
    scaleMesh(resolved.mesh, part.factor / root.factor);
    const { mesh, runs } = transformMesh(resolved, item.attrs.transform);
    if (mesh.triVerts.length === 0) continue;
    out.push({ name: obj?.attrs.name ?? `object ${id ?? i}`, color: resolved.color, mesh: scaleMesh(mesh, root.factor) });
    for (const run of runs) {
      const to = from + run.triangles;
      if (run.mirrored) mirrored = true;
      // Before version 15 the plain reading reversed nothing, and the slicer reading every mirror.
      if (run.reversed !== (slicer && run.mirrored)) turned.push({ name: obj?.attrs.name || `Object ${id}`, from, to });
      from = to;
    }
  }
  return { bodies: out, leftOut: [...leftOut.values()], mirrored, turned };
}

export function mergeMeshes(meshes: MeshData[]): MeshData {
  const live = meshes.filter((m) => m.triVerts.length > 0);
  if (live.length === 0) return emptyMesh();
  let vTotal = 0;
  let tTotal = 0;
  for (const m of live) {
    vTotal += m.vertProperties.length;
    tTotal += m.triVerts.length;
  }
  const verts = new Float32Array(vTotal);
  const tris = new Uint32Array(tTotal);
  let vo = 0;
  let to = 0;
  let base = 0;
  for (const m of live) {
    verts.set(m.vertProperties, vo);
    for (let i = 0; i < m.triVerts.length; i++) tris[to + i] = m.triVerts[i] + base;
    vo += m.vertProperties.length;
    to += m.triVerts.length;
    base += m.vertProperties.length / 3;
  }
  return { vertProperties: verts, triVerts: tris };
}

export interface ExportBody {
  name: string;
  color: string;
  mesh: MeshData;
}

/** Serialises bodies into a 3MF package with one object per body and one material per colour. */
export function write3mf(bodies: ExportBody[]): Uint8Array {
  const solid = bodies.filter((b) => b.mesh.triVerts.length > 0);

  // One material per distinct colour, in first-seen order.
  const colorIndex = new Map<string, number>();
  const palette: Material[] = [];
  const objects = solid.map((body) => {
    const color = normalizeColor(body.color);
    let material = colorIndex.get(color);
    if (material === undefined) {
      material = palette.length;
      colorIndex.set(color, material);
      palette.push({ name: `color_${material}`, color });
    }
    return { body, material, group: material };
  });
  return serialize3mf(objects, palette, palette.map(({ color }) => color));
}

interface Material { name: string; color: string }
export interface AssignedBody extends ExportBody { slot: number; source?: boolean }

/** The source objects come first, then inserts in the order given: slicers print the
 * later of two bodies that overlap (spec 0009). Slot numbers are one-based.
 * Only the used slots are listed as materials, but every slot up to the last
 * used one gets a colour group: OrcaSlicer numbers filaments by counting them. */
export function writeFilament3mf(
  bodies: readonly AssignedBody[],
  slots: readonly Material[],
  probe?: 'extruders',
) {
  const grouped = new Map<number, AssignedBody[]>();
  for (const body of bodies) {
    if (!body.mesh.triVerts.length) continue;
    if (!slots[body.slot - 1]) throw new Error(`Unknown filament ${body.slot} for ${body.name}`);
    const group = grouped.get(body.slot);
    if (group) group.push(body);
    else grouped.set(body.slot, [body]);
  }

  const palette: Material[] = [];
  const sentences: string[] = [];
  const warnings: string[] = [];
  const used = [...grouped.keys()].sort((a, b) => a - b);
  for (const [pindex, slot] of used.entries()) {
    const { name, color } = slots[slot - 1];
    const group = grouped.get(slot)!;
    palette.push({ name: `Filament ${slot} · ${name}`, color: normalizeColor(color) });
    // AC4 (spec 0045): omit (name) when it is the default "Filament N".
    const nameLabel = name === `Filament ${slot}` ? '' : ` (${name})`;
    sentences.push(`Filament ${slot}${nameLabel}: ${group.map((body) => body.name).join(', ')} · ${palette[pindex].color}.`);
    for (let i = 0; i < pindex; i++) {
      if (colorsNear(palette[i].color, color)) {
        warnings.push(`Filament ${used[i]} and Filament ${slot} are close in colour. A slicer may map both to one filament.`);
      }
    }
  }
  const objects: { body: AssignedBody; material: number; group: number }[] = [];
  let sourceCount = 0;
  for (const body of bodies) {
    if (!body.mesh.triVerts.length) continue;
    const object = { body, material: used.indexOf(body.slot), group: body.slot - 1 };
    if (body.source ?? body === bodies[0]) objects.splice(sourceCount++, 0, object);
    else objects.push(object);
  }
  const legend = sentences.join(' ');
  const colors = slots.slice(0, Math.max(0, ...used)).map(({ color }) => normalizeColor(color));
  // Only the Node probe and tests may request the experimental file. Vite strips
  // this branch, including the private archive part, from the browser build.
  const extruders = import.meta.env.SSR && probe === 'extruders' ? objects.map(({ body }) => body.slot) : undefined;
  const bytes = serialize3mf(objects, palette, colors, legend, extruders);
  return { bytes, legend, warnings };
}

function serialize3mf(
  objects: { body: ExportBody; material: number; group: number }[],
  palette: Material[],
  colors: string[],
  legend = '',
  extruders?: number[],
): Uint8Array {

  const resources: string[] = [];
  if (palette.length > 0) {
    const entries = palette
      .map(({ name, color }) => `   <base name="${escapeXml(name)}" displaycolor="${color.toUpperCase()}FF"/>`)
      .join('\n');
    resources.push(`  <basematerials id="1">\n${entries}\n  </basematerials>`);
  }

  const firstId = 2;
  // OrcaSlicer matches the literal `m:` prefix, keeps one colour per group and
  // numbers filaments by ascending group id.
  const firstGroup = firstId + objects.length;
  colors.forEach((color, i) => resources.push(
    `  <m:colorgroup id="${firstGroup + i}">\n   <m:color color="${color.toUpperCase()}FF"/>\n  </m:colorgroup>`,
  ));
  const buildItems: string[] = [];
  objects.forEach(({ body, material, group }, index) => {
    const id = firstId + index;
    const { vertProperties, triVerts } = body.mesh;
    const vLines: string[] = [];
    for (let i = 0; i < vertProperties.length; i += 3) {
      vLines.push(
        `     <vertex x="${fmt(vertProperties[i])}" y="${fmt(vertProperties[i + 1])}" z="${fmt(vertProperties[i + 2])}"/>`,
      );
    }
    const tLines: string[] = [];
    for (let i = 0; i < triVerts.length; i += 3) {
      tLines.push(`     <triangle v1="${triVerts[i]}" v2="${triVerts[i + 1]}" v3="${triVerts[i + 2]}" pid="1" p1="${material}"/>`);
    }
    resources.push(
      `  <object id="${id}" type="model" name="${escapeXml(body.name)}" pid="${firstGroup + group}" pindex="0">\n` +
        `   <mesh>\n    <vertices>\n${vLines.join('\n')}\n    </vertices>\n    <triangles>\n${tLines.join('\n')}\n    </triangles>\n   </mesh>\n` +
        `  </object>`,
    );
    buildItems.push(`  <item objectid="${id}"/>`);
  });

  const model =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">\n' +
    ' <metadata name="Title">inlayr</metadata>\n' +
    ' <metadata name="Application">inlayr</metadata>\n' +
    (legend ? ` <metadata name="Description">${escapeXml(legend)}</metadata>\n` : '') +
    ' <resources>\n' +
    resources.join('\n') +
    '\n </resources>\n' +
    ' <build>\n' +
    buildItems.join('\n') +
    '\n </build>\n' +
    '</model>\n';

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n' +
    ' <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n' +
    ' <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n' +
    (import.meta.env.SSR && extruders ? ' <Default Extension="config" ContentType="application/xml"/>\n' : '') +
    '</Types>\n';

  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n' +
    ' <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n' +
    '</Relationships>\n';

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(model),
  };
  if (import.meta.env.SSR && extruders) {
    const settings = extruders.map((slot, i) =>
      ` <object id="${firstId + i}"><metadata key="extruder" value="${slot}"/></object>`).join('\n');
    files['Metadata/model_settings.config'] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${settings}\n</config>\n`);
  }
  return zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
}

function fmt(n: number): string {
  // 6 decimals is 1 nanometre at mm scale; trims trailing zeros for size.
  return Number.isFinite(n) ? String(Number(n.toFixed(6))) : '0';
}
