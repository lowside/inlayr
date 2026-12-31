/**
 * 3MF read/write.
 *
 * Reading: unzips the package, finds the root 3D model part, and flattens every
 * build item into one indexed mesh, following production-extension `p:path`
 * references into other model parts (where Bambu Studio and OrcaSlicer keep
 * their meshes). Object colours are recovered from basematerials / colorgroup
 * so a round-trip keeps per-body colour.
 *
 * Writing: one <object> per body, all materials in a single basematerials
 * group, keyed by colour or, for explicit filament assignments, by slot.
 */

import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import type { MeshData } from './mesh.js';
import { emptyMesh } from './mesh.js';
import { parseXml, localName, child, children, findByLocalName, escapeXml } from './xml.js';
import type { XNode } from './xml.js';
import { colorsNear, normalizeColor } from './color.js';

export interface ImportedBody {
  name: string;
  color: string; // #rrggbb
  mesh: MeshData;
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

/** `unit` is the millimetre factor of the model part that declares the transform. */
function transformMesh(
  mesh: MeshData,
  transform: string | undefined,
  unit: number,
): MeshData {
  if (!transform) return mesh;
  const parts = transform.trim().split(/\s+/).map(Number);
  if (parts.length !== 12 || parts.some((v) => !Number.isFinite(v))) return mesh;
  // 3MF stores a row-major 3x4 affine: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32
  // i.e. three rows of the 4x3 matrix, translation in the last row.
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = parts;
  const [m30, m31, m32] = parts.slice(9).map((v) => v * unit);
  const src = mesh.vertProperties;
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    out[i] = m00 * x + m10 * y + m20 * z + m30;
    out[i + 1] = m01 * x + m11 * y + m21 * z + m31;
    out[i + 2] = m02 * x + m12 * y + m22 * z + m32;
  }
  const triVerts = Uint32Array.from(mesh.triVerts);
  // A negative determinant mirrors the solid; reverse the winding so it stays outward.
  const det = m00 * (m11 * m22 - m12 * m21) - m01 * (m10 * m22 - m12 * m20) + m02 * (m10 * m21 - m11 * m20);
  if (det < 0) {
    for (let i = 0; i < triVerts.length; i += 3) {
      const second = triVerts[i + 1];
      triVerts[i + 1] = triVerts[i + 2];
      triVerts[i + 2] = second;
    }
  }
  return { vertProperties: out, triVerts };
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
  if (!modelNode) throw new Error(`3MF model part is malformed: ${path}`);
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

/** The production extension's `path` attribute, under whatever prefix the file binds. */
function productionPath(node: XNode): string | undefined {
  const key = Object.keys(node.attrs).find((name) => name.endsWith(':path'));
  return key === undefined ? undefined : node.attrs[key].replace(/^\//, '');
}

/** Bambu Studio and OrcaSlicer record each component's role (root object id, then
 * component object id); only `normal_part` is model material. */
function partRoles(config: Uint8Array | undefined): Map<string, Map<string, string>> {
  const roles = new Map<string, Map<string, string>>();
  const root = config && child(parseXml(strFromU8(config)), 'config');
  for (const obj of root ? children(root, 'object') : []) {
    roles.set(obj.attrs.id, new Map(children(obj, 'part').map((part) => [part.attrs.id, part.attrs.subtype])));
  }
  return roles;
}

function readObjectMesh(obj: XNode, factor: number): MeshData {
  const meshNode = child(obj, 'mesh');
  if (!meshNode) return emptyMesh();
  const vertsNode = child(meshNode, 'vertices');
  const trisNode = child(meshNode, 'triangles');
  if (!vertsNode || !trisNode) return emptyMesh();
  const verts: number[] = [];
  for (const v of children(vertsNode, 'vertex')) {
    verts.push(Number(v.attrs.x ?? 0) * factor, Number(v.attrs.y ?? 0) * factor, Number(v.attrs.z ?? 0) * factor);
  }
  const triangles = children(trisNode, 'triangle');
  const tris = new Uint32Array(triangles.length * 3);
  let t = 0;
  for (const tri of triangles) {
    tris[t++] = Number(tri.attrs.v1 ?? 0);
    tris[t++] = Number(tri.attrs.v2 ?? 0);
    tris[t++] = Number(tri.attrs.v3 ?? 0);
  }
  return { vertProperties: new Float32Array(verts), triVerts: tris };
}

function colorFor(part: ModelPart, obj: XNode): string {
  const pid = obj.attrs.pid;
  if (pid !== undefined) {
    const table = part.materials.byResource.get(pid);
    const idx = Number(obj.attrs.pindex ?? 0);
    if (table && table[idx]) return table[idx];
  }
  return '#ffffff';
}

export function parse3mf(buffer: ArrayBuffer): ImportedBody[] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buffer));
  } catch (err) {
    throw new Error(`Not a valid 3MF (zip) file: ${(err as Error).message}`);
  }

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
  const partAt = (path: string): ModelPart => {
    let part = parts.get(path);
    if (!part) {
      if (!files[path]) throw new Error(`3MF references missing model part ${path}`);
      part = readPart(path, files[path]);
      parts.set(path, part);
    }
    return part;
  };
  const roles = partRoles(files['Metadata/model_settings.config']);

  /** The object `id` of `part`, flattened into millimetres. */
  const resolveObject = (part: ModelPart, id: string, ancestors: Set<string>): { mesh: MeshData; color: string } => {
    const where = part === root ? '' : ` in ${part.path}`;
    const obj = part.objects.get(id);
    if (!obj) throw new Error(`3MF references missing object ${id}${where}`);
    const color = colorFor(part, obj);
    const components = child(obj, 'components');
    if (!components) return { mesh: readObjectMesh(obj, part.factor), color };
    const key = `${part.path}#${id}`;
    if (ancestors.has(key)) throw new Error(`3MF component cycle at object ${id}${where}`);
    ancestors.add(key);
    const meshes: MeshData[] = [];
    let inherited = color;
    for (const component of children(components, 'component')) {
      const target = component.attrs.objectid;
      const role = part === root ? roles.get(id)?.get(target) : undefined;
      // Merging a negative part would add the material it is meant to remove.
      if (role === 'negative_part') {
        throw new Error('3MF has a negative part, which inlayr cannot subtract. Apply or remove it in the slicer, then save again.');
      }
      // Modifiers and support blockers or enforcers are print settings, not material.
      if (role !== undefined && role !== 'normal_part') continue;
      const path = productionPath(component);
      const resolved = resolveObject(path === undefined ? part : partAt(path), target, ancestors);
      meshes.push(transformMesh(resolved.mesh, component.attrs.transform, part.factor));
      if (inherited === '#ffffff') inherited = resolved.color;
    }
    ancestors.delete(key);
    return { mesh: mergeMeshes(meshes), color: inherited };
  };

  const out: ImportedBody[] = [];
  const items = root.build ? children(root.build, 'item') : [];
  if (items.length === 0) {
    for (const [id, obj] of root.objects) {
      const mesh = readObjectMesh(obj, root.factor);
      if (mesh.triVerts.length > 0) out.push({ name: obj.attrs.name ?? `object ${id}`, color: colorFor(root, obj), mesh });
    }
    return out;
  }

  for (const item of items) {
    const id = item.attrs.objectid;
    const path = productionPath(item);
    const part = path === undefined ? root : partAt(path);
    const resolved = resolveObject(part, id, new Set());
    const merged = transformMesh(resolved.mesh, item.attrs.transform, root.factor);
    if (merged.triVerts.length === 0) continue;
    out.push({ name: part.objects.get(id)!.attrs.name ?? `object ${id}`, color: resolved.color, mesh: merged });
  }
  return out;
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
export function write3mf(bodies: ExportBody[], title = 'svg-to-3mf'): Uint8Array {
  const solid = bodies.filter((b) => b.mesh.triVerts.length > 0);

  // Deduplicate colours into a basematerials group; each object points at its index.
  const colorIndex = new Map<string, number>();
  const palette: Material[] = [];
  const objects = solid.map((body) => {
    const color = normalizeColor(body.color);
    let pindex = colorIndex.get(color);
    if (pindex === undefined) {
      pindex = palette.length;
      colorIndex.set(color, pindex);
      palette.push({ name: `color_${pindex}`, color });
    }
    return { body, pindex };
  });
  return serialize3mf(objects, palette, title);
}

interface Material { name: string; color: string }
export interface AssignedBody extends ExportBody { slot: number; source?: boolean }
type Probe = 'triangles' | 'extruders';

/** The source objects precede all inserts. Slot numbers are one-based;
 * only the used slots receive dense, zero-based 3MF property indices. */
export function writeFilament3mf(
  bodies: readonly AssignedBody[],
  slots: readonly Material[],
  probe?: Probe,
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
  const objects: { body: AssignedBody; pindex: number }[] = [];
  let sourceCount = 0;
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
    for (const body of group) {
      if (body.source ?? body === bodies[0]) objects.splice(sourceCount++, 0, { body, pindex });
      else objects.push({ body, pindex });
    }
    for (let i = 0; i < pindex; i++) {
      if (colorsNear(palette[i].color, color)) {
        warnings.push(`Filament ${used[i]} and Filament ${slot} are close in colour. A slicer may map both to one filament.`);
      }
    }
  }
  const legend = sentences.join(' ');
  // Only the Node probe and tests may request experimental files. Vite strips
  // these branches, including the private archive part, from the browser build.
  const extruders = import.meta.env.SSR && probe === 'extruders' ? objects.map(({ body }) => body.slot) : undefined;
  const bytes = serialize3mf(objects, palette, 'svg-to-3mf', legend, import.meta.env.SSR && probe === 'triangles', extruders);
  return { bytes, legend, warnings };
}

function serialize3mf(
  objects: { body: ExportBody; pindex: number }[],
  palette: Material[],
  title: string,
  legend = '',
  triangles = false,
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
  const buildItems: string[] = [];
  objects.forEach(({ body, pindex }, index) => {
    const id = firstId + index;
    const { vertProperties, triVerts } = body.mesh;
    const vLines: string[] = [];
    for (let i = 0; i < vertProperties.length; i += 3) {
      vLines.push(
        `     <vertex x="${fmt(vertProperties[i])}" y="${fmt(vertProperties[i + 1])}" z="${fmt(vertProperties[i + 2])}"/>`,
      );
    }
    const tLines: string[] = [];
    const property = triangles ? ` pid="1" p1="${pindex}"` : '';
    for (let i = 0; i < triVerts.length; i += 3) {
      tLines.push(`     <triangle v1="${triVerts[i]}" v2="${triVerts[i + 1]}" v3="${triVerts[i + 2]}"${property}/>`);
    }
    resources.push(
      `  <object id="${id}" type="model" name="${escapeXml(body.name)}" pid="1" pindex="${pindex}">\n` +
        `   <mesh>\n    <vertices>\n${vLines.join('\n')}\n    </vertices>\n    <triangles>\n${tLines.join('\n')}\n    </triangles>\n   </mesh>\n` +
        `  </object>`,
    );
    buildItems.push(`  <item objectid="${id}"/>`);
  });

  const model =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n' +
    ` <metadata name="Title">${escapeXml(title)}</metadata>\n` +
    ' <metadata name="Application">svg-to-3mf</metadata>\n' +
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
