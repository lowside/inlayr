import type { CrossSection, Manifold as Solid, ManifoldToplevel, Rect, Vec2 } from 'manifold-3d';
import type { CylinderWall, FoldLine } from './cylinder-wall';
import { depthMagnitude, edgeCounts, sectionWithClearance, toMesh } from './geometry';
import type { Artwork, ClippedBand, PocketResult, Vec3 } from './geometry';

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
  /** Places where two artworks claimed the same material. */
  notes: string[];
}

/**
 * Wraps inward artwork onto a cylinder wall: one insert per artwork, and the
 * part with their pockets.
 *
 * Each step splits what is left of the part, so an insert and its pocket share
 * one surface and no two bodies can hold the same material. Subtracting finished
 * inserts, as flat pockets do, would leave films here: the insert's skin
 * coincides with the part's own along every facet.
 *
 * Pass everything on a wall in one call. Neighbours meet exactly only when they
 * are bent by the same map, and the map depends on the deepest artwork.
 */
export function wrapInlay(m: ManifoldToplevel, solid: Solid, wall: CylinderWall, artworks: Artwork[]): WrappedInlay {
  const owned: { delete(): void }[] = [];
  const own = <T extends { delete(): void }>(value: T): T => { owned.push(value); return value; };
  try {
    const support = own(own(m.CrossSection.nonZero(wall.region)).offset(EDGE_MARGIN, 'Miter'));
    const layers = artworks.map((art, index) => {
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
    });

    const notes: string[] = [];
    const inserts: (ClippedBand | null)[] = artworks.map(() => null);
    const bend = bendMap(wall, Math.max(0, ...layers.map(({ floor }) => floor)), OVERSHOOT + wall.tolerance);
    // From the skin down, so whatever lies above a base layer has already gone
    // and every tool can start above the skin.
    const ordered = layers.filter(({ section }) => !section.isEmpty()).sort((a, b) => a.top - b.top);
    let body = solid;
    for (const [at, layer] of ordered.entries()) {
      const above = ordered.slice(0, at);
      if (layer.top > 0) {
        const bare = above.reduce((left, { section }) => own(without(left, section, wall.period)), layer.section);
        if (bare.area() > AREA_TOLERANCE) throw new Error(`${layer.art.name}: a base layer cannot reach past the artwork above it`);
      }
      for (const { art, floor, section } of above) {
        if (floor <= layer.top + ON_LINE) continue;
        const left = own(without(layer.section, section, wall.period));
        if (layer.section.area() - left.area() <= AREA_TOLERANCE) continue;
        notes.push(`${art.name} and ${layer.art.name} overlap; ${art.name} keeps the shared area`);
        // Nothing is left below it either. Cutting there again would only shave
        // films off the first pocket's floor.
        if (floor >= layer.floor - ON_LINE) layer.section = left;
      }
      if (layer.section.area() <= AREA_TOLERANCE) continue;
      const tool = own(bentPrism(m, bend, layer.section, layer.floor));
      const [insert, rest] = body.split(tool);
      own(insert); own(rest);
      body = rest;
      if (!insert.isEmpty()) inserts[layer.index] = { mesh: closedMesh(insert, layer.art.name), trimmed: layer.trimmed };
    }
    if (body.isEmpty()) throw new Error('Pocket cut removed the whole part; reduce insert depth');
    const parts = body.decompose().map(own);
    return { inserts, body: { mesh: closedMesh(body, 'Pocketed part'), pieces: parts.length }, notes };
  } finally {
    for (const value of owned) value.delete();
  }
}

function closedMesh(solid: Solid, name: string) {
  const mesh = toMesh(solid.getMesh()), edges = edgeCounts(mesh);
  if (edges.nonManifold) throw new Error(`${name}: ${edges.free} free edges, ${edges.nonManifold} non-manifold edges`);
  return mesh;
}

/** Whole turns, in millimetres, that bring `b` into X range of `a`. */
function shifts(a: Rect, b: Rect, period: number): number[] {
  const first = Math.ceil((a.min[0] - b.max[0]) / period), last = Math.floor((a.max[0] - b.min[0]) / period);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, k) => (first + k) * period);
}

/** `section` less `taken`, wherever round the wall each was drawn. */
function without(section: CrossSection, taken: CrossSection, period: number): CrossSection {
  let left = section.translate([0, 0]);
  if (left.isEmpty() || taken.isEmpty()) return left;
  for (const x of shifts(section.bounds(), taken.bounds(), period)) {
    const copy = taken.translate([x, 0]), next = left.subtract(copy);
    left.delete(); copy.delete();
    left = next;
  }
  return left;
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

/** The section as a closed solid from `floor` below the wall to the top of the bend. */
function bentPrism(m: ManifoldToplevel, bend: Bend, section: CrossSection, floor: number): Solid {
  const { min, max } = section.bounds();
  if (max[0] - min[0] > bend.period - EDGE_MARGIN) {
    // A full band meets itself along a whole side. Built as one mesh that would
    // be two coincident walls; as a union of two halves it is a ring.
    const middle = (min[0] + max[0]) / 2, tall = max[1] - min[1] + 2;
    const square = m.CrossSection.square([bend.period, tall]), right = square.translate([middle, min[1] - 1]);
    const halves = [section.subtract(right), section.intersect(right)];
    const solids = halves.map((part) => bentPrism(m, bend, part, floor));
    const ring = m.Manifold.union(solids);
    for (const value of [square, right, ...halves, ...solids]) value.delete();
    return ring;
  }
  const rings = section.toPolygons(), outline = rings.flat(), n = outline.length;
  const points: Vec2[] = [...outline, ...outline], heights = points.map((_, i) => i < n ? -floor : bend.high);
  const triangles: number[][] = m.triangulate(rings).flatMap(([a, b, c]) => [[c, b, a], [a + n, b + n, c + n]]);
  let first = 0;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = first + i, b = first + (i + 1) % ring.length;
      triangles.push([a, b, b + n], [a, b + n, a + n]);
    }
    first += ring.length;
  }
  const triVerts = Uint32Array.from(cutAlongCells(bend, points, heights, triangles));
  // Double precision: neighbours cut a shared edge in opposite directions, and
  // rounding those points to single leaves films between the bodies.
  const vertProperties = new Float64Array(points.length * 3);
  for (let i = 0; i < points.length; i++) vertProperties.set(place(bend, points[i], heights[i]), i * 3);
  return new m.Manifold(new m.Mesh64({ numProp: 3, vertProperties, triVerts }));
}

/** Cuts triangles until each lies in one half cell, adding points as it goes. Returns flat vertex indices. */
function cutAlongCells(bend: Bend, points: Vec2[], heights: number[], triangles: number[][]): number[] {
  // Keyed by edge, so the two triangles on an edge get the same new point and the
  // mesh cannot open. Both meet the same planes in the same order.
  const cuts = new Map<number, number>(), out: number[] = [];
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
  for (const triangle of triangles) {
    let rest = [triangle];
    for (let i = foldBefore(bend, Math.min(...triangle.map((v) => points[v][0]))); rest.length; i++) {
      const from = foldX(bend, i), slope = (foldX(bend, i + 1) - from) / (bend.high - bend.low);
      // The fold line, then the diagonal of the cell after it.
      for (const lean of [0, slope]) {
        const beyond: number[][] = [];
        for (const t of rest) {
          const d = t.map((v) => { const s = points[v][0] - from - lean * (heights[v] - bend.low); return Math.abs(s) < ON_LINE ? 0 : s; });
          if (d.every((s) => s <= 0)) { out.push(...t); continue; }
          if (d.every((s) => s >= 0)) { beyond.push(t); continue; }
          const near: number[] = [], far: number[] = [];
          for (let j = 0; j < 3; j++) {
            const k = (j + 1) % 3;
            if (d[j] <= 0) near.push(t[j]);
            if (d[j] >= 0) far.push(t[j]);
            if (d[j] * d[k] < 0) { const v = between(t[j], t[k], d[j], d[k]); near.push(v); far.push(v); }
          }
          for (let j = 2; j < near.length; j++) out.push(near[0], near[j - 1], near[j]);
          for (let j = 2; j < far.length; j++) beyond.push([far[0], far[j - 1], far[j]]);
        }
        rest = beyond;
      }
    }
  }
  return out;
}
