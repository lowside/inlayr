import type { CrossSection, Manifold as Solid, ManifoldToplevel, Rect, Vec2 } from 'manifold-3d';
import type { CylinderWall, FoldLine } from './cylinder-wall';
import { SNAP, shareEdges } from './drawing-cells';
import { depthMagnitude, edgeCounts, sectionWithClearance, toMesh } from './geometry';
import type { Artwork, ClippedBand, PocketResult, Vec3 } from './geometry';
import type { MeshData } from './mesh';

/** How far a cutting tool starts above the wall, on top of the wall's own tolerance. */
const OVERSHOOT = 0.05;
/** Farthest a side wall may bow from the ideal one, in millimetres. */
const BOW = 0.005;
/**
 * How far artwork may run past the wall before it is trimmed, in millimetres.
 * Trimming exactly on the edge would leave a tool side coinciding with the
 * model's own end face, and slivers between the two.
 */
const EDGE_MARGIN = 0.01;
/** Area in mm² below which a 2D difference is rounding, not artwork. */
const AREA_TOLERANCE = 1e-3;
/** A point this close to a fold line, in millimetres, is on it. */
const ON_LINE = 1e-6;

export interface WrappedInlay {
  /** One entry per artwork in the order given; null where it misses the wall. */
  inserts: (ClippedBand | null)[];
  /** The part with every insert's pocket cut. */
  body: PocketResult;
  /** Artworks that share material, as places in the order given: the first loses it to the second. */
  overlaps: [number, number][];
}

interface Layer {
  art: Artwork;
  /** Place in the caller's list. */
  index: number;
  top: number;
  floor: number;
  section: CrossSection;
  trimmed: boolean;
}

/** Part of the drawing that the same layers cover throughout, in the caller's order. */
interface Cell { section: CrossSection; covers: number[] }

type Own = <T extends { delete(): void }>(value: T) => T;

/** Owner of material that no artwork claims. */
const PART = -1;

/**
 * Wraps inward artwork onto a cylinder wall: one insert per artwork, and the
 * part with their pockets.
 *
 * Bodies are saved in single precision. Two that meet on a face stay clear of
 * each other through that rounding only if the face has the same triangles in
 * both. So the drawing is first cut into cells no outline crosses, each depth of
 * each cell gets one owner, and every face between two owners is triangulated
 * once and given to both. The tools built this way are complete before they touch
 * the part, so no tool side ever runs along a pocket that is already there.
 *
 * Pass everything on a wall in one call, from every face picked on it. Neighbours
 * meet exactly only when they are bent by the same map, and the map depends on the
 * deepest artwork. A second cut would also find the material of the first gone.
 *
 * List it in drawing order: where two artworks share material the later one keeps
 * it, as it prints over the earlier on a flat face.
 *
 * `pocketed` is the part with the pockets of its other walls in it. Inserts are
 * still taken from the whole `solid`, so none goes short where two walls meet.
 */
export function wrapInlay(m: ManifoldToplevel, solid: Solid, wall: CylinderWall, artworks: Artwork[], pocketed = solid): WrappedInlay {
  const owned: { delete(): void }[] = [];
  const own: Own = (value) => { owned.push(value); return value; };
  try {
    const { layers, tools, all, overlaps } = toolsFor(m, own, wall, artworks);
    const inserts: (ClippedBand | null)[] = artworks.map(() => null);
    layers.forEach(({ art, index, trimmed }, i) => {
      const tool = tools[i];
      if (!tool) return;
      const insert = own(solid.intersect(tool));
      if (!insert.isEmpty()) inserts[index] = { mesh: closedMesh(insert, art.name), trimmed };
    });
    const body = all ? own(pocketed.subtract(all)) : pocketed;
    if (body.isEmpty()) throw new Error('Pocket cut removed the whole part; reduce insert depth');
    const parts = body.decompose().map(own);
    return { inserts, body: { mesh: closedMesh(body, 'Pocketed part'), pieces: parts.length }, overlaps };
  } finally {
    for (const value of owned) value.delete();
  }
}

/**
 * The bent shape of each artwork, for the preview: the tool `wrapInlay` cuts
 * with, before it meets the part. Null where artwork misses the wall. It reaches
 * slightly above the skin, so it shows through it.
 */
export function wrapPreview(m: ManifoldToplevel, wall: CylinderWall, artworks: Artwork[]): (MeshData | null)[] {
  const owned: { delete(): void }[] = [];
  const own: Own = (value) => { owned.push(value); return value; };
  try {
    const shapes: (MeshData | null)[] = artworks.map(() => null);
    const { layers, tools } = toolsFor(m, own, wall, artworks);
    layers.forEach(({ index }, i) => { const tool = tools[i]; if (tool) shapes[index] = toMesh(tool.getMesh()); });
    return shapes;
  } finally {
    for (const value of owned) value.delete();
  }
}

/** One tool per layer on the wall, and `all` of them as one. */
function toolsFor(m: ManifoldToplevel, own: Own, wall: CylinderWall, artworks: Artwork[]): { layers: Layer[]; tools: (Solid | null)[]; all: Solid | null; overlaps: [number, number][] } {
  const support = own(own(m.CrossSection.nonZero(wall.region)).offset(EDGE_MARGIN, 'Miter'));
  const layers = artworks.map((art, index): Layer => {
    if (art.direction !== 'inward') throw new Error(`${art.name}: only inlaid artwork can wrap onto a cylinder`);
    const top = art.offset ?? 0, floor = top + depthMagnitude(art);
    if (floor >= wall.apothem) throw new Error(`${art.name}: ${floor} mm is too deep for this cylinder`);
    const drawn = own(sectionWithClearance(m, art));
    if (drawn.isEmpty()) return { art, index, top, floor, section: drawn, trimmed: false };
    const box = drawn.bounds();
    if (box.max[0] - box.min[0] > wall.period + ON_LINE) throw new Error(`${art.name} is wider than one full turn`);
    const turns = shifts(box, support.bounds(), wall.period).map((x) => own(support.translate([x, 0])));
    const section = own(drawn.intersect(own(m.CrossSection.union(turns))));
    return { art, index, top, floor, section, trimmed: drawn.area() - section.area() > AREA_TOLERANCE };
  }).filter(({ section }) => !section.isEmpty());
  if (!layers.length) return { layers, tools: [], all: null, overlaps: [] };

  const bend = bendMap(wall, Math.max(...layers.map(({ floor }) => floor)), OVERSHOOT + wall.tolerance);
  const seam = foldX(bend, foldBefore(bend, Math.min(...layers.map(({ section }) => section.bounds().min[0]))));
  const cells = cellsOf(layers.map(({ section }) => oneTurn(m, own, section, seam, wall.period)), own);
  const floors = layers.map(({ floor }) => floor).sort((a, b) => a - b).filter((f, i, all) => i === 0 || f - all[i - 1] > ON_LINE);
  const { owners, overlaps } = claim(layers, cells, floors);
  const tools = bentTools(m, bend, cells, owners, floors, layers.length, seam);
  for (const tool of tools) if (tool) own(tool);
  return { layers, tools, all: tools[layers.length], overlaps };
}

function closedMesh(solid: Solid, name: string) {
  const mesh = toMesh(solid.getMesh()), edges = edgeCounts(mesh);
  if (edges.nonManifold) throw new Error(`${name}: ${edges.free} free edges, ${edges.nonManifold} non-manifold edges`);
  return mesh;
}

/** Whole turns, in millimetres, that bring `b` into X range of `a`. */
export function shifts(a: Rect, b: Rect, period: number): number[] {
  const first = Math.ceil((a.min[0] - b.max[0]) / period), last = Math.floor((a.max[0] - b.min[0]) / period);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, k) => (first + k) * period);
}

/** The section moved into the turn that starts at `seam`, cut there if it crosses. */
function oneTurn(m: ManifoldToplevel, own: Own, section: CrossSection, seam: number, period: number): CrossSection {
  const box = section.bounds();
  if (box.max[0] <= seam + period + ON_LINE) return section;
  const bottom = box.min[1] - 1, window = own(own(m.CrossSection.square([period, box.max[1] - bottom + 1])).translate([seam, bottom]));
  return own(m.CrossSection.union(shifts(window.bounds(), box, period).map((x) => own(own(section.translate([x, 0])).intersect(window)))));
}

/** Cuts the sections into cells that none of their outlines crosses. */
function cellsOf(sections: CrossSection[], own: Own): Cell[] {
  let cells: Cell[] = [];
  sections.forEach((section, index) => {
    const next: Cell[] = [], box = section.bounds();
    let rest = section;
    for (const cell of cells) {
      const other = cell.section.bounds();
      const apart = [0, 1].some((k) => other.min[k] >= box.max[k] || other.max[k] <= box.min[k]);
      const shared = apart ? null : own(cell.section.intersect(section));
      if (!shared || shared.isEmpty()) { next.push(cell); continue; }
      const left = own(cell.section.subtract(section));
      next.push({ section: shared, covers: [...cell.covers, index] });
      if (!left.isEmpty()) next.push({ section: left, covers: cell.covers });
      rest = own(rest.subtract(cell.section));
    }
    if (!rest.isEmpty()) next.push({ section: rest, covers: [index] });
    cells = next;
  });
  return cells;
}

/**
 * Gives every cell an owner at each depth, from the skin down to each of
 * `floors`: the last layer that covers it there.
 */
function claim(layers: Layer[], cells: Cell[], floors: number[]): { owners: number[][]; overlaps: [number, number][] } {
  const zeros = (): number[] => layers.map(() => 0);
  const bare = zeros(), taken = zeros(), shared = layers.map(zeros);
  const covering = (covers: number[], level: number): number[] => {
    const from = (level ? floors[level - 1] : 0) + ON_LINE;
    return covers.filter((i) => layers[i].top <= from && layers[i].floor > from);
  };
  for (const { section, covers } of cells) {
    const area = section.area();
    let level = 0;
    for (; level < floors.length; level++) {
      const here = covering(covers, level), last = here.pop();
      if (last === undefined) break;
      taken[last] += area;
      for (const i of here) shared[i][last] += area;
    }
    // Whatever reaches further down has the part's own material above it.
    const reached = (level ? floors[level - 1] : 0) + ON_LINE;
    for (const i of covers) if (layers[i].floor > reached) bare[i] += area;
  }
  const overlaps: [number, number][] = [];
  layers.forEach(({ art, index }, i) => {
    if (bare[i] > AREA_TOLERANCE) throw new Error(`${art.name}: a base layer cannot reach past the artwork above it`);
    shared[i].forEach((area, j) => { if (area > AREA_TOLERANCE) overlaps.push([index, layers[j].index]); });
  });
  // Rounding between two outlines drawn alike is not artwork, and nothing may be left under it.
  const owners = cells.map(({ covers }) => {
    const real = covers.filter((i) => taken[i] > AREA_TOLERANCE), owner = floors.map(() => PART);
    for (let level = 0; level < floors.length; level++) {
      const last = covering(real, level).pop();
      if (last === undefined) break;
      owner[level] = last;
    }
    return owner;
  });
  return { owners, overlaps };
}

/**
 * The map from drawing space to the part, linear within each half cell.
 *
 * A cell is the space between two fold lines, from `low` to `high`, halved along
 * its diagonal. A smooth bend would be curved between folds, so two artworks
 * sharing a slanted edge would each approximate it with their own triangles and
 * overlap. A piecewise linear map leaves nothing to approximate: once a mesh is
 * cut along the cells its image is exact, and shared edges stay shared. Heights
 * are exact everywhere; side walls bow by at most BOW between the skin and the floor.
 */
interface Bend {
  low: number;
  high: number;
  up: Vec3;
  period: number;
  folds: FoldLine[];
}

function bendMap(wall: CylinderWall, depth: number, high: number): Bend {
  const folds: FoldLine[] = [];
  const mix = (a: Vec3, b: Vec3, f: number): Vec3 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  for (let k = 0; k + 1 < wall.folds.length; k++) {
    const a = wall.folds[k], b = wall.folds[k + 1];
    const turn = Math.hypot(b.lift[0] - a.lift[0], b.lift[1] - a.lift[1], b.lift[2] - a.lift[2]);
    // The diagonal misses the smooth bend by a quarter of the cell's twist at most.
    const parts = Math.ceil((depth + high) * turn / (4 * BOW));
    for (let j = 0; j < parts; j++) {
      const f = j / parts;
      folds.push({ x: a.x + (b.x - a.x) * f, base: mix(a.base, b.base, f), lift: mix(a.lift, b.lift, f) });
    }
  }
  folds.push(wall.folds[wall.folds.length - 1]);
  return { low: -depth, high, up: wall.up, period: wall.period, folds };
}

/** X of fold line `i`, counted on through as many turns as needed. */
function foldX({ folds, period }: Bend, i: number): number {
  const count = folds.length - 1, turn = Math.floor(i / count);
  return turn * period + folds[i - turn * count].x;
}

/** The last fold line at or before `x`. */
function foldBefore({ folds, period }: Bend, x: number): number {
  const count = folds.length - 1, turn = Math.floor((x - folds[0].x) / period), at = x - turn * period;
  let low = 0, high = count - 1;
  while (low < high) { const mid = (low + high + 1) >> 1; if (folds[mid].x <= at) low = mid; else high = mid - 1; }
  return turn * count + low;
}

function place(bend: Bend, [x, y]: Vec2, w: number): Vec3 {
  const { folds, low, high, up } = bend, i = foldBefore(bend, x), from = foldX(bend, i);
  const count = folds.length - 1, k = i - Math.floor(i / count) * count, a = folds[k], b = folds[k + 1];
  const f = (x - from) / (b.x - a.x), h = (w - low) / (high - low);
  // Height shared between the two folds, linear on either side of the diagonal f = h.
  const [p, q] = f <= h ? [low * (1 - h) + high * (h - f), high * f] : [low * (1 - f), low * (f - h) + high * h];
  const at = (c: 0 | 1 | 2): number => a.base[c] + (b.base[c] - a.base[c]) * f + up[c] * y + a.lift[c] * p + b.lift[c] * q;
  return [at(0), at(1), at(2)];
}

/**
 * One closed solid per layer, from the top of the bend down through the depths it
 * owns, then one for all of them together. Null where nothing is owned.
 */
function bentTools(m: ManifoldToplevel, bend: Bend, cells: Cell[], owners: number[][], floors: number[], count: number, seam: number): (Solid | null)[] {
  const { points, twin, rings } = shareEdges(cells.map(({ section }) => section.toPolygons()), seam, bend.period);
  // Every point at every depth, the skin's side first, then whatever cutting adds.
  const flat = points.length, spots: Vec2[] = [], heights: number[] = [];
  for (const w of [bend.high, ...floors.map((f) => -f)]) for (const p of points) { spots.push(p); heights.push(w); }
  const fixed = spots.length, cut = cellCutter(bend, spots, heights);

  const meshes: number[][] = Array.from({ length: count + 1 }, () => []);
  /** Hands a triangle to the owner behind it, and reversed to the owner in front. */
  const face = (triangle: number[], behind: number, before: number): void => {
    if (behind === before) return;
    const pieces = cut(triangle);
    const add = (mesh: number[], turned: boolean): void => {
      for (let i = 0; i < pieces.length; i += 3) mesh.push(pieces[i], pieces[i + (turned ? 2 : 1)], pieces[i + (turned ? 1 : 2)]);
    };
    if (behind !== PART) add(meshes[behind], false);
    if (before !== PART) add(meshes[before], true);
    if (before === PART) add(meshes[count], false);
    if (behind === PART) add(meshes[count], true);
  };

  /** Cells on either side of an edge, keyed by its two points: 1 where it runs from the lower-numbered one, else -1. */
  const edges = new Map<number, { a: number; b: number; sides: [number, number][] }>();
  rings.forEach((cell, c) => {
    if (!cell.length) return;
    const ids = cell.flat();
    for (const triangle of m.triangulate(cell.map((ring) => ring.map((id) => points[id])), 2 * SNAP)) {
      const [i, j, k] = triangle.map((v) => ids[v]);
      for (let level = 0; level <= floors.length; level++) {
        const at = level * flat;
        face([i + at, j + at, k + at], owners[c][level] ?? PART, owners[c][level - 1] ?? PART);
      }
    }
    for (const ring of cell) ring.forEach((id, i) => {
      let p = id, q = ring[(i + 1) % ring.length];
      // An edge along the seam's right side is the one along its left.
      if (twin[p] !== p && twin[q] !== q) { p = twin[p]; q = twin[q]; }
      const a = Math.min(p, q), b = Math.max(p, q);
      const side: [number, number] = [c, p < q ? 1 : -1], known = edges.get(a * 2 ** 26 + b);
      if (known) known.sides.push(side); else edges.set(a * 2 ** 26 + b, { a, b, sides: [side] });
    });
  });
  for (const { a, b, sides } of edges.values()) for (let level = 0; level < floors.length; level++) {
    const behind = sides.filter(([, way]) => way > 0).map(([c]) => owners[c][level]), before: number[] = [];
    // An owner on both sides has no wall here.
    for (const [c, way] of sides) if (way < 0) { const at = behind.indexOf(owners[c][level]); if (at < 0) before.push(owners[c][level]); else behind.splice(at, 1); }
    const top = level * flat, floor = top + flat;
    for (let i = 0; i < Math.max(behind.length, before.length); i++) {
      face([a + floor, b + floor, b + top], behind[i] ?? PART, before[i] ?? PART);
      face([a + floor, b + top, a + top], behind[i] ?? PART, before[i] ?? PART);
    }
  }

  const local = new Int32Array(spots.length);
  return meshes.map((mesh) => {
    if (!mesh.length) return null;
    // Double precision, so that rounding happens once, to the finished bodies.
    const at: number[] = [], triVerts = new Uint32Array(mesh.length);
    local.fill(-1);
    mesh.forEach((spot, i) => {
      const v = spot < fixed ? spot - spot % flat + twin[spot % flat] : spot;
      if (local[v] < 0) { local[v] = at.length / 3; at.push(...place(bend, spots[v], heights[v])); }
      triVerts[i] = local[v];
    });
    // Its own face number for every triangle: the kernel re-triangulates flat runs
    // of one face after a cut, and would do it differently in each body.
    const faceID = Uint32Array.from({ length: mesh.length / 3 }, (_, i) => i);
    return new m.Manifold(new m.Mesh64({ numProp: 3, vertProperties: Float64Array.from(at), triVerts, faceID }));
  });
}

/** Cuts triangles until each lies in one half cell of the bend, adding points as it goes. Returns flat vertex indices. */
function cellCutter(bend: Bend, points: Vec2[], heights: number[]): (triangle: number[]) => number[] {
  // Keyed by edge, so the two triangles on an edge get the same new point and the
  // mesh cannot open. Both meet the same planes in the same order.
  const cuts = new Map<number, number>();
  const between = (a: number, b: number, da: number, db: number): number => {
    if (a > b) return between(b, a, db, da);
    const key = a * 2 ** 26 + b;
    let v = cuts.get(key);
    if (v === undefined) {
      const f = da / (da - db), p = points[a], q = points[b];
      v = points.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]) - 1;
      heights.push(heights[a] + (heights[b] - heights[a]) * f);
      cuts.set(key, v);
    }
    return v;
  };
  return (triangle) => {
    // Whole pieces are kept until they are done; cutting them as triangles would
    // multiply those at every line.
    const out: number[] = [];
    let rest = triangle;
    for (let i = foldBefore(bend, Math.min(...triangle.map((v) => points[v][0]))); rest.length; i++) {
      const from = foldX(bend, i), slope = (foldX(bend, i + 1) - from) / (bend.high - bend.low);
      // The fold line, then the diagonal of the cell after it.
      for (const lean of [0, slope]) {
        const d = rest.map((v) => { const s = points[v][0] - from - lean * (heights[v] - bend.low); return Math.abs(s) < ON_LINE ? 0 : s; });
        if (d.every((s) => s >= 0) && d.some((s) => s > 0)) continue;
        const near: number[] = [], far: number[] = [];
        for (let j = 0; j < rest.length; j++) {
          const k = (j + 1) % rest.length;
          if (d[j] <= 0) near.push(rest[j]);
          if (d[j] >= 0) far.push(rest[j]);
          if (d[j] * d[k] < 0) { const v = between(rest[j], rest[k], d[j], d[k]); near.push(v); far.push(v); }
        }
        for (let j = 2; j < near.length; j++) out.push(near[0], near[j - 1], near[j]);
        rest = d.some((s) => s > 0) ? far : [];
        if (!rest.length) break;
      }
    }
    return out;
  };
}
