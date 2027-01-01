import createManifold from 'manifold-3d';
import manifoldWasmUrl from 'manifold-3d/manifold.wasm?url';
import type { CrossSection, Manifold as Solid, ManifoldToplevel, Mat4, Rect, Vec2 } from 'manifold-3d';
import { sourceBodies } from './mesh';
import type { MeshData } from './mesh';
import { hasOutline } from './groups';
import type { ExportGroup, Group, Outline } from './groups';

export type Vec3 = [number, number, number];
export interface Frame { origin: Vec3; u: Vec3; v: Vec3; normal: Vec3 }
export interface Artwork {
  name: string;
  color: string;
  contours: Vec2[][];
  regions?: Vec2[][][];
  fillRule: 'evenodd' | 'nonzero';
  direction: 'inward' | 'outward';
  depth: number;
  /**
   * A section that needs no fill-rule interpretation and no clearance: oriented
   * polygons (positives are solid, negatives are holes), already offset. The
   * outline planner hands one to a cluster member it trimmed and to every band,
   * so the two cannot disagree about the shared edge.
   */
  prepared?: Vec2[][];
  /**
   * Clearance offset (mm) applied to the 2D section before extrusion.
   * Positive = loose (insert grows); negative = tight (insert shrinks).
   * Default 0 — zero is never passed to CrossSection.offset so the mesh
   * is byte-identical to the pre-clearance pipeline.
   */
  clearance?: number;
  /**
   * How far past the face plane this body starts, in millimetres (spec 0025).
   * 0 for an insert; an underprint layer starts where the band above it ends, so
   * two bands abut on a shared plane instead of overlapping. Default 0, and zero
   * is byte-identical to an artwork built before bands existed.
   */
  offset?: number;
}

const kernel = createManifold(typeof window === 'undefined' ? undefined : { locateFile: () => manifoldWasmUrl }).then((module) => { module.setup(); return module; });

/** The boolean kernel, once `kernelReady` resolves; the drag preview is synchronous. */
let kernelModule: ManifoldToplevel | null = null;

/** Resolves once the boolean kernel is loaded, for synchronous preview frames. */
export const kernelReady = kernel.then((module) => { kernelModule = module; });

/** True once the boolean kernel is loaded, so a caller can skip geometry work. */
export const kernelModuleReady = (): boolean => kernelModule !== null;

/** Counts boundary edges and all edges that have invalid triangle incidence. */
export function edgeCounts(mesh: MeshData): { free: number; nonManifold: number } {
  const edges = new Map<string, number>();
  for (let i = 0; i < mesh.triVerts.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = mesh.triVerts[i + j], b = mesh.triVerts[i + (j + 1) % 3];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let free = 0, nonManifold = 0;
  for (const count of edges.values()) {
    if (count === 1) free++;
    if (count !== 2) nonManifold++;
  }
  return { free, nonManifold };
}

/**
 * Distance the artwork reaches from the face plane, always positive.
 *
 * A depth's sign means direction, and `flattenGroups` has already split the two,
 * so an absolute value here is a no-op for app callers. It keeps a directly
 * constructed artwork with a negative depth extruding instead of throwing.
 */
export function depthMagnitude(art: Artwork): number {
  const depth = Math.abs(art.depth);
  if (!(depth > 0) || !Number.isFinite(depth)) throw new Error('Depth must be a positive number');
  return depth;
}

/**
 * Frame-to-world matrix for a prism of `depth` millimetres at `offset` past the
 * face plane, with the given direction.
 *
 * At `offset: 0` an epsilon reaches a hair past the end that faces away from the
 * material, which keeps the prism from sharing a plane with the face exactly.
 * That epsilon is only safe for a band that starts at the face: a stacked band
 * has material on both sides, so it is extruded to its own length and abuts the
 * band above it on a shared plane, with no overlap for a slicer to double-count.
 */
function placeMatrix(
  frame: Frame, depth: number, direction: 'inward' | 'outward', offset = 0,
): { matrix: Mat4; height: number } {
  const epsilon = Math.max(1e-5, depth * 1e-6);
  const [u, v, n, o] = [frame.u, frame.v, frame.normal, frame.origin];
  const stacked = offset !== 0;
  const originOffset = stacked
    ? (direction === 'outward' ? offset : -(offset + depth))
    : (direction === 'outward' ? -epsilon : -depth);
  const matrix: Mat4 = [u[0],u[1],u[2],0, v[0],v[1],v[2],0, n[0],n[1],n[2],0, o[0]+n[0]*originOffset,o[1]+n[1]*originOffset,o[2]+n[2]*originOffset,1];
  return { matrix, height: depth + (stacked ? 0 : epsilon) };
}

function sectionOf(m: ManifoldToplevel, art: Artwork) {
  // A prepared section is final: oriented polygons, so re-reading them by a fill
  // rule would turn a hole's island into nothing (an even-odd depth of two).
  if (art.prepared) return new m.CrossSection(art.prepared);
  const sections = (art.regions ?? [art.contours]).map(contours => art.fillRule === 'evenodd' ? m.CrossSection.evenOdd(contours) : m.CrossSection.nonZero(contours));
  const section = m.CrossSection.union(sections);
  sections.forEach(value => value.delete());
  return section;
}

/**
 * Clearance to apply on top of an artwork's section, in millimetres.
 *
 * A prepared section (an outline plan's trim or band) already carries its
 * clearance, so applying it again would move one body's edge off the other's.
 */
function clearanceOf(art: Artwork): number {
  return art.prepared ? 0 : art.clearance ?? 0;
}

function extrudeSection(
  section: CrossSection, frame: Frame, depth: number, direction: 'inward' | 'outward', offset = 0,
): Solid {
  const { matrix, height } = placeMatrix(frame, depth, direction, offset);
  // `transform` returns a new solid and leaves the extrusion alive; free it or the
  // wasm heap grows on every exact preview re-clip.
  const raw = section.extrude(height);
  const prism = raw.transform(matrix);
  raw.delete();
  section.delete();
  return prism;
}

export function toMesh(result: { vertProperties: Float32Array; triVerts: Uint32Array }): MeshData {
  return { vertProperties: new Float32Array(result.vertProperties), triVerts: new Uint32Array(result.triVerts) };
}

/** Kernel accessor for callers that cache a solid across preview frames. */
export function manifoldKernel(): ManifoldToplevel {
  if (!kernelModule) throw new Error('Geometry kernel is still loading');
  return kernelModule;
}

/** Wraps a mesh as a Manifold once, so drag previews reuse it instead of rebuilding. */
export function solidFromMesh(m: ManifoldToplevel, mesh: MeshData): Solid {
  return new m.Manifold(new m.Mesh({ numProp: 3, vertProperties: mesh.vertProperties, triVerts: mesh.triVerts }));
}

export interface PreviewShape {
  /** The part of the artwork that survives clipping: what export will produce. */
  mesh: MeshData;
  /** The part cut away, drawn translucent so a drag shows what is being lost. */
  outside: MeshData;
}

export interface PreviewOptions {
  /** Keep positive clearance inside the picked support on a scoped raised band. */
  owningBody?: boolean;
  /**
   * Subtract the model solid from the extrusion. Exact, but a boolean against
   * the whole model per group per frame; during a drag pass false and the
   * preview stays a pure face-plane clip, then run one exact pass on release.
   */
  exact?: boolean;
  /**
   * Skip clipping altogether and return the plain extrusion plus its own
   * outline as the "outside" part. Draft mode: no intersection with the face
   * and no boolean with the model, so initial placement costs almost nothing.
   */
  draft?: boolean;
}

/**
 * Draft preview: the raw extrusion of the artwork and nothing else.
 *
 * No face clip and no model boolean, so it is cheap enough to run on every
 * frame while the artwork is being positioned. `outside` carries the extrusion
 * outline so the object still reads as a solid volume.
 */
export function draftArtwork(m: ManifoldToplevel, frame: Frame, art: Artwork): PreviewShape | null {
  const depth = depthMagnitude(art);
  const section = sectionOf(m, art);
  if (section.isEmpty()) { section.delete(); return null; }
  const solid = extrudeSection(section, frame, depth, art.direction, art.offset ?? 0);
  const mesh = toMesh(solid.getMesh());
  solid.delete();
  return { mesh, outside: { vertProperties: new Float32Array(0), triVerts: new Uint32Array(0) } };
}

/** Face support sections, keyed by the contour array the caller holds. */
const supports = new WeakMap<Vec2[][], CrossSection>();

function supportSection(m: ManifoldToplevel, faceContours: Vec2[][]): CrossSection {
  const cached = supports.get(faceContours);
  if (cached) return cached;
  const section = m.CrossSection.evenOdd(faceContours);
  supports.set(faceContours, section);
  return section;
}

/** True when any of the placed regions reaches past the face or into a hole in it. */
export function runsOffFace(faceContours: Vec2[][], regions: Vec2[][][]): boolean {
  const m = manifoldKernel();
  const sections = regions.map((contours) => m.CrossSection.nonZero(contours));
  const section = m.CrossSection.union(sections);
  const outside = section.subtract(supportSection(m, faceContours));
  // Slivers where a letter touches the edge exactly are not an overhang.
  const off = outside.area() > 0.01;
  for (const value of [...sections, section, outside]) value.delete();
  return off;
}

/** True when a placed group box cannot touch the face box; skips all boolean work. */
function offFace(contours: Vec2[][], faceContours: Vec2[][]): boolean {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of contours) for (const [x, y] of ring) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return true;
  let faceMinX = Infinity, faceMinY = Infinity, faceMaxX = -Infinity, faceMaxY = -Infinity;
  for (const ring of faceContours) for (const [x, y] of ring) {
    if (x < faceMinX) faceMinX = x; if (x > faceMaxX) faceMaxX = x;
    if (y < faceMinY) faceMinY = y; if (y > faceMaxY) faceMaxY = y;
  }
  return maxX < faceMinX || minX > faceMaxX || maxY < faceMinY || minY > faceMaxY;
}

/**
 * Clips artwork exactly like export does, and returns the discarded remainder.
 *
 * For **inward** artwork the exact path skips the 2D face-plane clip (same as
 * `clipArtwork`) so the insert covers the full material surface, including
 * curved/tapered regions that `faceContours` would exclude.
 * For **outward** artwork the 2D clip is kept: without it, artwork beyond the
 * face edge would produce floating geometry not bounded by the solid.
 *
 * During a drag (`exact: false`) both directions use the fast 2D clip as an
 * approximation; the exact result snaps in on release.
 *
 * Returns null when the artwork misses the face entirely.
 */
export function previewArtwork(
  m: ManifoldToplevel, solid: Solid, frame: Frame, faceContours: Vec2[][],
  art: Artwork, options: PreviewOptions = {},
): PreviewShape | null {
  if (options.draft) return draftArtwork(m, frame, art);
  const depth = depthMagnitude(art);
  const planar = options.exact === false || art.direction === 'outward';
  // Coplanar bounds are not a safe cull for exact inward clips: a prism may
  // meet a curved rim, or a whole-source insert may land on a neighbour alone.
  if (planar && clearanceOf(art) <= 0 && offFace(art.contours, faceContours)) return null;
  if (!planar) {
    const full = sectionWithClearance(m, art);
    if (full.isEmpty()) { full.delete(); return null; }
    const prism = extrudeSection(full, frame, depth, 'inward', art.offset ?? 0);
    const kept = prism.intersect(solid);
    if (kept.isEmpty()) { const lost = prism.subtract(solid); prism.delete(); kept.delete(); lost.delete(); return null; }
    const lost = prism.subtract(solid);
    prism.delete();
    const mesh = toMesh(kept.getMesh());
    const discarded = toMesh(lost.getMesh());
    kept.delete(); lost.delete();
    return { mesh, outside: discarded };
  }
  // A scoped footprint grows before the support clip. Whole-source faces
  // retain the old order, including raised artwork offset past the face edge.
  const section = options.owningBody ? sectionWithClearance(m, art) : sectionOf(m, art);
  if (section.isEmpty()) { section.delete(); return null; }
  const support = supportSection(m, faceContours);
  let inside = section.intersect(support);
  let outside = section.subtract(support);
  section.delete();
  const delta = options.owningBody ? 0 : clearanceOf(art);
  if (delta !== 0) {
    const insideOff = inside.offset(delta, 'Round', 2.0, 16);
    inside.delete();
    if (insideOff.isEmpty()) {
      insideOff.delete(); outside.delete();
      throw new Error(`${art.name}: clearance ${delta} mm causes a degenerate or self-intersecting body — reduce the magnitude`);
    }
    inside = insideOff;
    const outsideOff = outside.offset(delta, 'Round', 2.0, 16);
    outside.delete();
    outside = outsideOff;
  }
  if (options.exact === false) {
    const insideSolid = extrudeSection(inside, frame, depth, art.direction, art.offset ?? 0);
    const outsideSolid = extrudeSection(outside, frame, depth, art.direction, art.offset ?? 0);
    const mesh = toMesh(insideSolid.getMesh());
    const discarded = toMesh(outsideSolid.getMesh());
    insideSolid.delete(); outsideSolid.delete();
    return { mesh, outside: discarded };
  }
  const insideSolid = extrudeSection(inside, frame, depth, 'outward', art.offset ?? 0);
  const outsideSolid = extrudeSection(outside, frame, depth, 'outward', art.offset ?? 0);
  const kept = insideSolid.subtract(solid);
  const lost = outsideSolid.subtract(solid);
  insideSolid.delete(); outsideSolid.delete();
  const mesh = toMesh(kept.getMesh());
  const discarded = toMesh(lost.getMesh());
  kept.delete(); lost.delete();
  return { mesh, outside: discarded };
}

/** One result per source body, in source order, even when a cut divides it. */
export interface PocketResult {
  mesh: MeshData;
  pieces: number;
}

interface PocketInsert {
  art: Artwork;
  mesh: MeshData;
  /** Absent for whole-source inserts, which may span several bodies. */
  body?: number;
}

/**
 * One union and subtraction per source body across all faces, with no seat allowance.
 *
 * `wrapped` holds the bodies that wrapped artwork was already cut from, by body.
 * A wrapped insert must not come through `artworks`: it stops at the skin, and
 * subtracting it again leaves a film over the artwork.
 */
export async function cutPockets(source: MeshData, artworks: PocketInsert[], wrapped: ReadonlyMap<number, PocketResult> = new Map()): Promise<PocketResult[]> {
  const m = await kernel;
  const { meshes } = sourceBodies(source);
  const cuts = meshes.map(() => [] as Solid[]);
  const inserts: Solid[] = [];
  try {
    for (const { art, mesh, body } of artworks) {
      if (art.direction !== 'inward') continue;
      const insert = solidFromMesh(m, mesh);
      inserts.push(insert);
      if (body === undefined) {
        for (const cut of cuts) cut.push(insert);
      } else {
        cuts[body].push(insert);
      }
    }
    return meshes.map((mesh, id) => {
      const cut = cuts[id], start = wrapped.get(id) ?? { mesh, pieces: 1 };
      if (!cut.length) return start;
      const solid = solidFromMesh(m, start.mesh);
      const pockets = m.Manifold.union(cut);
      const result = solid.subtract(pockets);
      try {
        if (result.isEmpty()) throw new Error(`Pocket cut removed the whole ${meshes.length === 1 ? 'part' : `body ${id + 1}`}; reduce insert depth`);
        const parts = result.decompose();
        const pieces = parts.length;
        for (const part of parts) part.delete();
        return { mesh: toMesh(result.getMesh()), pieces };
      } finally {
        result.delete();
        pockets.delete();
        solid.delete();
      }
    });
  } finally {
    for (const insert of inserts) insert.delete();
  }
}

export interface ClippedBand {
  mesh: MeshData;
  trimmed: boolean;
}

/** Clip against the caller's chosen solid, reused across all bands on a face. */
export function clipBand(
  m: ManifoldToplevel, solid: Solid, frame: Frame, faceContours: Vec2[][], art: Artwork, owningBody: boolean,
): ClippedBand | null {
  const depth = depthMagnitude(art);
  // Inward material can curve beyond the flat face. Raised bands, by contrast,
  // need planar support to keep a floating extrusion from surviving in air.
  let section: CrossSection;
  let requested = 0;
  if (!owningBody && art.direction === 'outward') {
    const raw = sectionOf(m, art);
    const inside = raw.intersect(supportSection(m, faceContours));
    raw.delete();
    section = applyClearance(inside, art);
  } else {
    section = sectionWithClearance(m, art);
    if (owningBody) requested = section.area() * depth;
    if (art.direction === 'outward') {
      const inside = section.intersect(supportSection(m, faceContours));
      section.delete();
      section = inside;
    }
  }
  if (section.isEmpty()) { section.delete(); return null; }
  const prism = extrudeSection(section, frame, depth, art.direction, art.offset ?? 0);
  const shape = art.direction === 'outward' ? prism.subtract(solid) : prism.intersect(solid);
  prism.delete();
  try {
    if (shape.isEmpty()) return null;
    const mesh = toMesh(shape.getMesh());
    const edges = edgeCounts(mesh);
    if (edges.nonManifold) throw new Error(`${art.name}: ${edges.free} free edges, ${edges.nonManifold} non-manifold edges`);
    // Compare to nominal volume, not the prism's epsilon past the face plane.
    // Tiny discrepancies from the boolean kernel are not lost artwork.
    const trimmed = owningBody && requested - shape.volume() > Math.max(1e-8, requested * 1e-5);
    return { mesh, trimmed };
  } finally {
    shape.delete();
  }
}

/** Clip one artwork against the supplied material, without a cached solid. */
export async function clipArtwork(source: MeshData, frame: Frame, faceContours: Vec2[][], art: Artwork): Promise<MeshData | null> {
  const m = await kernel;
  const solid = solidFromMesh(m, source);
  try {
    return clipBand(m, solid, frame, faceContours, art, false)?.mesh ?? null;
  } finally {
    solid.delete();
  }
}

/** Result of planning the outline bands of one face's exported groups (spec 0026). */
export interface OutlinePlan {
  /** Every exported body in group order, each cluster band right after its first member. */
  bodies: ExportGroup[];
  /** Problems an outline could not honour, naming the groups; generate reports them. */
  notes: string[];
  /**
   * The face's clusters of inserts, in group order; empty when no group asks for
   * an outline, since then nothing needs the touch test.
   */
  clusters: ExportGroup[][];
}

/**
 * Tolerance, in face-plane millimetres, for calling two group sections "touching".
 *
 * `1e-4` is a tenth of a micron: two regions drawn to share an edge — the common
 * case for a two-colour mark — count as touching even after placement rounding,
 * while any gap a maker can see stays two shapes with two bands (spec 0026).
 */
const TOUCH_TOLERANCE = 1e-4;

/** The group's section with its clearance applied — the edge a band is measured from. */
export function sectionWithClearance(m: ManifoldToplevel, art: Artwork): CrossSection {
  return applyClearance(sectionOf(m, art), art);
}

function applyClearance(section: CrossSection, art: Artwork): CrossSection {
  const delta = clearanceOf(art);
  if (delta === 0) return section;
  const offset = section.offset(delta, 'Round', 2.0, 16);
  section.delete();
  if (offset.isEmpty()) {
    offset.delete();
    throw new Error(`${art.name}: clearance ${delta} mm causes a degenerate or self-intersecting body — reduce the magnitude`);
  }
  return offset;
}

/** True when the two sections share area once one is grown by the touch tolerance. */
function sectionsTouch(a: CrossSection, b: CrossSection): boolean {
  const grown = a.offset(TOUCH_TOLERANCE, 'Round', 2.0, 16);
  const shared = grown.intersect(b);
  grown.delete();
  const touching = !shared.isEmpty();
  shared.delete();
  return touching;
}

/** True when two section boxes cannot come within the touch tolerance of each other. */
function boundsApart(a: Rect, b: Rect): boolean {
  const values = [a.min[0], a.min[1], a.max[0], a.max[1], b.min[0], b.min[1], b.max[0], b.max[1]];
  if (!values.every((value) => Number.isFinite(value))) return true;
  return a.max[0] + TOUCH_TOLERANCE < b.min[0] || b.max[0] + TOUCH_TOLERANCE < a.min[0]
    || a.max[1] + TOUCH_TOLERANCE < b.min[1] || b.max[1] + TOUCH_TOLERANCE < a.min[1];
}

/**
 * The face's clusters: the transitive closure of "sections touch or intersect"
 * over its exported groups. A group that touches nobody is a cluster of one.
 *
 * Nothing but geometry joins a cluster — not a shared colour, not a bounding-box
 * overlap, not row order — because the outline follows what the print shows.
 */
export function outlineClusters(flat: ExportGroup[]): ExportGroup[][] {
  if (flat.length < 2) return flat.length ? [flat] : [];
  const m = manifoldKernel();
  const sections = flat.map((art) => sectionWithClearance(m, art));
  try {
    const parent = flat.map((_, index) => index);
    const find = (index: number): number => {
      let root = index;
      while (parent[root] !== root) root = parent[root]!;
      let walk = index;
      while (parent[walk] !== root) { const next = parent[walk]!; parent[walk] = root; walk = next; }
      return root;
    };
    const boxes = sections.map((section) => section.bounds());
    for (let i = 0; i < flat.length; i++) {
      for (let j = i + 1; j < flat.length; j++) {
        if (find(i) === find(j) || boundsApart(boxes[i]!, boxes[j]!)) continue;
        if (sectionsTouch(sections[i]!, sections[j]!)) parent[find(j)] = find(i);
      }
    }
    const clusters = new Map<number, ExportGroup[]>();
    for (const [index, art] of flat.entries()) {
      const root = find(index);
      const list = clusters.get(root);
      if (list) list.push(art); else clusters.set(root, [art]);
    }
    return [...clusters.values()];
  } finally {
    for (const section of sections) section.delete();
  }
}

/** The artwork with a final section: oriented polygons, no fill rule, no clearance. */
function finalized(art: ExportGroup, section: CrossSection): ExportGroup {
  return withSection(art, section.toPolygons());
}

function withSection(art: ExportGroup, polygons: Vec2[][]): ExportGroup {
  return {
    ...art, prepared: polygons, contours: polygons, regions: [polygons],
    fillRule: 'nonzero', clearance: 0,
  };
}

/**
 * The refusal a cluster earns when its members' outline settings disagree, or
 * null when they match. The band is one body with one colour, one edge choice and
 * one width, so a cluster cannot take one member's numbers and stay honest.
 */
function outlineConflict(cluster: ExportGroup[]): string | null {
  // The first member that asks for an outline, which need not be the cluster's first.
  const first = cluster.find((art) => hasOutline(art.group.outline))!;
  const outline = first.group.outline!;
  const rest = cluster.filter((art) => art !== first);
  const missing = rest.filter((art) => !hasOutline(art.group.outline));
  if (missing.length) {
    const names = missing.map((art) => art.name).join(' and ');
    return `${first.name} has a ${outline.width} mm outline but ${names} has none; both are one shape, so the outlines must match`;
  }
  const byWidth = rest.find((art) => art.group.outline!.width !== outline.width);
  if (byWidth) return `${first.name} has a ${outline.width} mm outline but ${byWidth.name} has ${byWidth.group.outline!.width} mm; both are one shape, so the outlines must match`;
  const byColor = rest.find((art) => art.group.outline!.color !== outline.color);
  if (byColor) return `${first.name} has outline colour ${outline.color} but ${byColor.name} has ${byColor.group.outline!.color}; both are one shape, so the outlines must match`;
  const bySlot = rest.find((art) => art.group.outline!.slot !== outline.slot);
  if (bySlot) return `${first.name} and ${bySlot.name} belong to one shape, so their outline print slots must match`;
  const byEdges = rest.find((art) => art.group.outline!.edges !== outline.edges);
  if (byEdges) return `${first.name} has ${outline.edges} edges but ${byEdges.name} has ${byEdges.group.outline!.edges}; both are one shape, so the outlines must match`;
  const byMaterial = rest.find((art) => (art.group.outline!.material ?? '') !== (outline.material ?? ''));
  if (byMaterial) {
    const firstMaterial = outline.material ?? 'none';
    const other = byMaterial.group.outline!.material ?? 'none';
    return `${first.name} has outline material ${firstMaterial} but ${byMaterial.name} has ${other}; both are one shape, so the outlines must match`;
  }
  return null;
}

/**
 * Gives every cluster of touching or intersecting groups **one** outline band
 * around the union silhouette (spec 0026).
 *
 * A cluster is the transitive set of a face's exported groups whose sections
 * touch or intersect; a group that touches nothing is a cluster of one, so the
 * isolated case needs no separate rule. The band's values come from the groups
 * in the cluster that ask for one, and they must **agree** — on width, colour,
 * edges and material among themselves, and on depth sign and magnitude across the
 * whole cluster, because one band body has one colour and one depth. Disagreement
 * is refused by name and the cluster exports exactly what it would without an
 * outline: a band that silently took one group's numbers would be a wrong part.
 *
 * `outer` grows the union `U` and leaves every body byte-identical; `inner` cuts
 * the band out of `U`'s rim and trims every member by it; `both` does one of each,
 * `width` on each side. The band lies only on `U`'s boundary, so the interior seam
 * between two clustered groups never gets a band, and holes keep their rims.
 *
 * Costs one offset per candidate pair, skipped by bounding box, and two offsets
 * per cluster. With no outline anywhere it returns the input untouched and does
 * no kernel work at all.
 */
export function planOutlines(flat: ExportGroup[]): OutlinePlan {
  const notes: string[] = [];
  // Clusters are found from the inserts alone: an underprint layer has its
  // group's exact footprint (ADR-0026), so it can neither join nor split a shape.
  const inserts = flat.filter((art) => art.layer === 0 && !art.outlineBand);
  if (!inserts.some((art) => hasOutline(art.group.outline))) {
    return { bodies: flat, notes, clusters: [] };
  }
  const clusters = outlineClusters(inserts);
  const m = manifoldKernel();
  // Per group: the narrowed section its insert and layers are built from, and
  // the band to emit after its last body.
  const narrowed = new Map<Group, Vec2[][]>();
  const bandAfter = new Map<Group, ExportGroup>();
  for (const cluster of clusters) {
    const owned: CrossSection[] = [];
    try {
      const bandArt = planCluster(m, cluster, notes, owned);
      if (!bandArt) continue;
      // The band is named after the cluster's earliest group, so a single-group
      // cluster still reads `Face 1: A outline` and repeats stay suffixable.
      bandAfter.set(cluster[0]!.group, bandArt);
      for (const [index, section] of owned.entries()) narrowed.set(cluster[index]!.group, section.toPolygons());
    } finally {
      for (const section of owned) section.delete();
    }
  }
  const bodies: ExportGroup[] = [];
  for (const [index, art] of flat.entries()) {
    const polygons = narrowed.get(art.group);
    bodies.push(polygons ? withSection(art, polygons) : art);
    const band = bandAfter.get(art.group);
    if (band && flat[index + 1]?.group !== art.group) bodies.push(band);
  }
  return { bodies, notes, clusters };
}

/**
 * Whether `outline` on the group would erase its shape or one of its members:
 * the input-time half of spec 0026's "width at or above the half-width" rule.
 *
 * Probes the group's current cluster as if every member already agreed on this
 * outline and depth, so a mid-edit disagreement does not hide the answer. The
 * limit is the *cluster's* thinnest limb, which is why a neighbour's neck can
 * refuse a width this group alone would take. `outer` never erases anything.
 */
export function outlineErases(flat: ExportGroup[], groupId: string, outline: Outline): boolean {
  if (outline.edges === 'outer' || !hasOutline(outline)) return false;
  const inserts = flat.filter((art) => art.layer === 0 && !art.outlineBand);
  const cluster = outlineClusters(inserts).find((members) => members.some((art) => art.group.id === groupId));
  if (!cluster) return false;
  const depth = cluster[0]!.group.depth;
  const probe = cluster.map((art) => ({ ...art, group: { ...art.group, outline, depth } }));
  const notes: string[] = [];
  const owned: CrossSection[] = [];
  try {
    return planCluster(manifoldKernel(), probe, notes, owned) === null;
  } finally {
    for (const section of owned) section.delete();
  }
}

/**
 * Plans one cluster: its band artwork, or null when the cluster exports no band.
 *
 * Fills `owned` with the narrowed sections the members' bodies are built from, in
 * cluster order, when the band is `inner`/`both`; leaves it empty for `outer`, whose
 * bodies are byte-identical to the no-outline path. Every section the call created
 * is either handed to `owned` or deleted here.
 */
function planCluster(m: ManifoldToplevel, cluster: ExportGroup[], notes: string[], owned: CrossSection[]): ExportGroup | null {
  const outlined = cluster.filter((art) => hasOutline(art.group.outline));
  if (!outlined.length) return null;
  // One band body has one depth, one colour and one width, so the whole cluster
  // must agree; a disagreement is refused rather than resolved in one group's
  // favour, because a band that quietly took one group's numbers is a wrong part.
  const depth = cluster[0]!.group.depth;
  const depthOther = cluster.find((art) => art.group.depth !== depth);
  if (depthOther) {
    notes.push(`${cluster[0]!.name} is ${depth} mm deep but ${depthOther.name} is ${depthOther.group.depth} mm; both are one shape, so the outline needs one depth`);
    return null;
  }
  const conflict = outlineConflict(cluster);
  if (conflict) {
    notes.push(conflict);
    return null;
  }
  const outline = outlined[0]!.group.outline!;
  const sections = cluster.map((art) => sectionWithClearance(m, art));
  let union: CrossSection | null = null;
  let grown: CrossSection | null = null;
  let shrunk: CrossSection | null = null;
  let band: CrossSection | null = null;
  try {
    union = m.CrossSection.union(sections);
    grown = union.offset(outline.width, 'Round', 2.0, 16);
    shrunk = outline.edges === 'outer' ? null : union.offset(-outline.width, 'Round', 2.0, 16);
    if (shrunk?.isEmpty()) {
      // An inner/both band this wide would erase the shape: say so and leave every
      // body as it was, rather than export a band with nothing inside it.
      notes.push(`${cluster[0]!.name}: a ${outline.width} mm ${outline.edges} outline would erase the shape; left out, bodies unchanged`);
      return null;
    }
    band = outline.edges === 'outer'
      ? grown.subtract(union)
      : outline.edges === 'inner'
        ? union.subtract(shrunk!)
        : grown.subtract(shrunk!);
    if (band.isEmpty()) {
      notes.push(`${cluster[0]!.name}: the ${outline.width} mm outline band came out empty; check the artwork for zero-area slivers`);
      return null;
    }
    if (outline.edges !== 'outer') {
      // Narrowed bodies: each member's own section minus the band, so band and
      // body meet on one surface and no rim is covered twice. A band that would
      // erase a member is refused, so no body silently vanishes.
      for (const [index, section] of sections.entries()) {
        const cut = section.subtract(band);
        if (cut.isEmpty()) {
          cut.delete();
          notes.push(`${cluster[index]!.name}: a ${outline.width} mm ${outline.edges} outline would erase this group; left out, bodies unchanged`);
          owned.splice(0, owned.length).forEach((narrowed) => narrowed.delete());
          return null;
        }
        owned.push(cut);
      }
    }
    return finalized({
      ...cluster[0]!, name: `${cluster[0]!.name} outline`, color: outline.color,
      id: `${cluster[0]!.group.id}:outline`, outlineBand: true, layer: 0, offset: 0,
    }, band);
  } finally {
    band?.delete();
    grown?.delete();
    shrunk?.delete();
    union?.delete();
    for (const section of sections) section.delete();
  }
}

// --- Synchronous wall-thickness helpers (no Manifold kernel) ---

type V3 = [number, number, number];
const v3sub = (a: V3, b: V3): V3 => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const v3dot = (a: V3, b: V3): number => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const v3cross = (a: V3, b: V3): V3 => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];

/** Möller–Trumbore double-sided ray-triangle test. Returns t along ray, or -1 on miss. */
function rayTri(o: V3, d: V3, a: V3, b: V3, c: V3): number {
  const EPS = 1e-10;
  const e1 = v3sub(b, a), e2 = v3sub(c, a);
  const h = v3cross(d, e2);
  const det = v3dot(e1, h);
  if (Math.abs(det) < EPS) return -1;
  const inv = 1 / det;
  const s = v3sub(o, a);
  const u = v3dot(s, h) * inv;
  if (u < 0 || u > 1) return -1;
  const q = v3cross(s, e1);
  const v = v3dot(d, q) * inv;
  if (v < 0 || u + v > 1) return -1;
  return v3dot(e2, q) * inv;
}

/** Measure the footprint after clearance. A collapsed offset has no wall
 * samples; the clipper reports the clearance error at generate time. */
export function wallFootprint(art: Artwork): Vec2[][] {
  const delta = clearanceOf(art);
  if (delta === 0) return art.prepared ?? art.contours;
  const section = sectionOf(manifoldKernel(), art);
  const offset = section.offset(delta, 'Round', 2.0, 16);
  section.delete();
  const contours = offset.toPolygons();
  offset.delete();
  return contours;
}

/** All ray-mesh intersection t values where t ≥ 0, sorted ascending. */
function castRay(mesh: MeshData, o: V3, d: V3): number[] {
  const p = mesh.vertProperties, t = mesh.triVerts;
  const hits: number[] = [];
  for (let i = 0; i < t.length; i += 3) {
    const ai = t[i]*3, bi = t[i+1]*3, ci = t[i+2]*3;
    const hit = rayTri(o, d,
      [p[ai], p[ai+1], p[ai+2]] as V3,
      [p[bi], p[bi+1], p[bi+2]] as V3,
      [p[ci], p[ci+1], p[ci+2]] as V3);
    if (hit >= 0) hits.push(hit);
  }
  return hits.sort((a, b) => a - b);
}

/**
 * Triangles of `mesh` that lie in the face plane, projected into the face-local
 * 2-D frame — the flat region `selectFace` picked, re-derived synchronously from
 * the frame so callers need not thread `faceContours` through. Samples outside
 * it hang off the face edge: below them the surface curves away just under the
 * plane, so a ray grazes a fillet or chamfer at a fraction of a millimetre and
 * reads a spurious "wall" that the exported body (bounded by `prism ∩ solid`)
 * never punches through.
 */
function facePlaneRegion(mesh: MeshData, frame: Frame): Vec2[][] {
  const p = mesh.vertProperties, t = mesh.triVerts;
  let scale = 1;
  for (let i = 0; i < p.length; i++) if (Math.abs(p[i]) > scale) scale = Math.abs(p[i]);
  const tol = scale * 1e-5; // same coplanarity tolerance as selectFace
  const tris: Vec2[][] = [];
  for (let i = 0; i < t.length; i += 3) {
    const tri: Vec2[] = [];
    let coplanar = true;
    for (let j = 0; j < 3; j++) {
      const k = t[i + j] * 3;
      const d: V3 = [p[k] - frame.origin[0], p[k+1] - frame.origin[1], p[k+2] - frame.origin[2]];
      if (Math.abs(v3dot(d, frame.normal)) > tol) { coplanar = false; break; }
      tri.push([v3dot(d, frame.u), v3dot(d, frame.v)]);
    }
    if (coplanar) tris.push(tri);
  }
  return tris;
}

/** True when the face-local point lies on (boundary-inclusive) a region triangle. */
function overRegion(region: Vec2[][], px: number, py: number): boolean {
  for (const [a, b, c] of region) {
    const area2 = (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);
    if (!area2) continue; // degenerate sliver: covers no area
    const d1 = (b[0]-a[0])*(py-a[1]) - (b[1]-a[1])*(px-a[0]);
    if (d1 !== 0 && ((d1 > 0) !== (area2 > 0))) continue;
    const d2 = (c[0]-b[0])*(py-b[1]) - (c[1]-b[1])*(px-b[0]);
    if (d2 !== 0 && ((d2 > 0) !== (area2 > 0))) continue;
    const d3 = (a[0]-c[0])*(py-c[1]) - (a[1]-c[1])*(px-c[0]);
    if (d3 !== 0 && ((d3 > 0) !== (area2 > 0))) continue;
    return true;
  }
  return false;
}

/** 1 µm. Mesh coordinates are float32, so distances this close to the same surface are equal. */
const SURFACE_TOLERANCE = 1e-3;

/** From outside the part: the distance at which a ray enters it, and at which it first leaves again. */
export function throughPart(mesh: MeshData, from: Vec3, direction: Vec3): { enters: number; leaves: number } | null {
  const hits = castRay(mesh, from, direction);
  if (!hits.length) return null;
  return { enters: hits[0], leaves: hits.find((t) => t > hits[0] + SURFACE_TOLERANCE) ?? Infinity };
}

/** Distance from the face plane to the far side of the mesh under a 2-D artwork point. */
function wallThicknessAt(mesh: MeshData, frame: Frame, uv: Vec2): number {
  const [fu, fv] = uv;
  const o: V3 = [
    frame.origin[0] + fu*frame.u[0] + fv*frame.v[0],
    frame.origin[1] + fu*frame.u[1] + fv*frame.v[1],
    frame.origin[2] + fu*frame.u[2] + fv*frame.v[2],
  ];
  const d: V3 = [-frame.normal[0], -frame.normal[1], -frame.normal[2]];
  const hits = castRay(mesh, o, d);
  for (const t of hits) if (t > SURFACE_TOLERANCE) return t;
  return Infinity;
}

/**
 * Minimum wall thickness sampled under any point within the artwork contours.
 * Contours must be in the face-local 2-D coordinate system of `frame`.
 */
export function minWallUnderArt(mesh: MeshData, frame: Frame, contours: Vec2[][]): number {
  const samples = wallSamples(contours);
  // Only points over the flat face have meaningful material directly beneath them;
  // artwork overhanging the face edge is clamped by the 3D boolean, not measured.
  const region = facePlaneRegion(mesh, frame);
  let minWall = Infinity;
  for (const uv of samples) {
    if (!overRegion(region, uv[0], uv[1])) continue;
    const w = wallThicknessAt(mesh, frame, uv);
    if (w < minWall) minWall = w;
  }
  return minWall;
}

/** Where to measure the material under artwork: points along every outline, and their middles. */
export function wallSamples(contours: Vec2[][]): Vec2[] {
  const samples: Vec2[] = [];
  for (const ring of contours) {
    const stride = Math.max(1, Math.floor(ring.length / 8));
    let sx = 0, sy = 0;
    for (let i = 0; i < ring.length; i++) {
      sx += ring[i][0]; sy += ring[i][1];
      if (i % stride === 0) samples.push(ring[i]);
    }
    if (ring.length) samples.push([sx / ring.length, sy / ring.length] as Vec2);
  }
  if (!samples.length) return samples;
  let sx = 0, sy = 0;
  for (const p of samples) { sx += p[0]; sy += p[1]; }
  samples.push([sx / samples.length, sy / samples.length] as Vec2);
  return samples;
}

/**
 * Returns `{ wall }` when an inward group at `depth` reaches or exceeds the material
 * thickness beneath its contour footprint, `{ wall, floor }` when it leaves only
 * `floor` millimetres, under `minFloor` (spec 0037 Part A), and `null` otherwise
 * or for outward artwork.
 * `contours` must already be in the face-local 2-D coordinate system.
 */
export function groupRisk(
  source: MeshData,
  frame: Frame,
  contours: Vec2[][],
  depth: number,
  direction: 'inward' | 'outward',
  minFloor = 0,
): { wall: number; floor?: number } | null {
  return direction === 'inward' ? depthRisk(minWallUnderArt(source, frame, contours), depth, minFloor) : null;
}

/** What a pocket `depth` deep does to material `wall` thick, as `groupRisk` reports it. */
export function depthRisk(wall: number, depth: number, minFloor = 0): { wall: number; floor?: number } | null {
  if (Math.abs(depth) >= wall - SURFACE_TOLERANCE) return { wall };
  const floor = wall - Math.abs(depth);
  return floor < minFloor - SURFACE_TOLERANCE ? { wall, floor } : null;
}
