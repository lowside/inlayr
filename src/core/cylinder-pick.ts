/**
 * Recognise the cylindrical wall under a click.
 *
 * A CAD export keeps every vertex of a wall on the true cylinder; only the
 * facets between them are flat. So a wall is found by its vertices, to a tight
 * tolerance, and never by how sharply its edges turn: a tangent fillet leaves
 * the wall more gently than the wall's own facets turn.
 *
 * Fitting a cylinder is not proof that there is one. A few facets of an ellipse,
 * a cone or a sphere fit one too. A region is only returned when every edge of
 * it shows that the cylinder really ends there; otherwise the answer is a
 * request for a second click, never a guess.
 */
import type { Vec3 } from './geometry';
import type { MeshData } from './mesh';

export interface CylinderSurface {
  kind: 'cylinder';
  /** The point of the axis level with the middle of the wall. */
  axisPoint: Vec3;
  /** Unit length, pointing up (+Z) unless the axis is level. */
  axisDir: Vec3;
  radius: number;
}

export type CylinderPick =
  | { status: 'selected'; surface: CylinderSurface; /** Ascending. */ triangles: number[] }
  /** Curved here, but one click does not prove which surface. Ask for another on the same wall. */
  | { status: 'second-click' }
  /** Not a cylinder: a flat face, or two clicks that no single wall explains. */
  | { status: 'none' };

/** Facets of one curved surface never turn by more than this; CAD exports default to 28.6 degrees or less. */
const MAX_TURN = Math.PI / 6;
/** An edge turning more than this was cut into the surface. */
const CUT_TURN = Math.PI * 5 / 18;
/** Facets turning less than this are one flat piece as far as finding an axis goes. */
const MIN_TURN = 5e-3;
/** A flat piece this many times wider than the wall's facets is a cut across the wall. */
const FLAT_CUT = 2;
/** Facets of one wall are equally wide, to this fraction, except beside a hole. */
const SAME_WIDTH = 0.02;
/** Where holes leave no two equal facets side by side, the widths still run on without a jump larger than this. */
const WIDTH_JUMP = 0.05;
/** A region reaching this far round its axis cannot be a patch of something curved both ways. */
const WIDE_ARC = Math.PI / 2;
/** Curvature must change by this fraction where the wall runs smoothly into something else. */
const CURVATURE_STEP = 0.3;
/** Groups of facets tried as the start of a fit before giving up. */
const MAX_SEEDS = 48;

/** What a region must show before it counts as a wall. `straight`: height over the depth of a neighbour. */
interface Proof { columns: number; straight: number }
const ONE_CLICK: Proof = { columns: 5, straight: 3 };
const TWO_CLICKS: Proof = { columns: 4, straight: 1.5 };

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
const turnOf = (a: Vec3, b: Vec3): number => { const c = cross(a, b); return Math.atan2(Math.hypot(c[0], c[1], c[2]), dot(a, b)); };

/** Connected coplanar triangles: one facet of a wall, or a whole flat face. */
interface Patch { triangles: number[]; vertices: number[]; normal: Vec3; area: number }

interface Topology {
  point(vertex: number): Vec3;
  tris: Uint32Array;
  /** Null for a triangle without area. */
  normals: (Vec3 | null)[];
  /** Triangles across each of the three edges, `-1` where the edge is open or shared by more than two. */
  across: Int32Array;
  patchOf: Int32Array;
  patches: Patch[];
  /** How far a vertex may sit from the plane of its flat piece. */
  flat: number;
  /** How far a vertex may sit from the surface it was exported from. */
  tolerance: number;
}

const topologies = new WeakMap<MeshData, Topology>();

/** Source meshes are immutable, so this is worked out once per model. */
function topologyOf(mesh: MeshData): Topology {
  const cached = topologies.get(mesh);
  if (cached) return cached;
  const p = mesh.vertProperties, tris = mesh.triVerts;
  const count = tris.length / 3, vertexCount = p.length / 3;
  const point = (v: number): Vec3 => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];

  let scale = 1;
  for (const coordinate of p) scale = Math.max(scale, Math.abs(coordinate));

  const normals: (Vec3 | null)[] = [];
  const areas = new Float64Array(count);
  const across = new Int32Array(count * 3).fill(-1);
  const edges = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const a = point(tris[i * 3]);
    const n = cross(sub(point(tris[i * 3 + 1]), a), sub(point(tris[i * 3 + 2]), a));
    areas[i] = Math.hypot(n[0], n[1], n[2]) / 2;
    normals.push(areas[i] > 1e-12 ? unit(n) : null);
    for (let j = 0; j < 3; j++) {
      const x = tris[i * 3 + j], y = tris[i * 3 + (j + 1) % 3];
      const key = x < y ? x * vertexCount + y : y * vertexCount + x;
      const other = edges.get(key);
      if (other === undefined) edges.set(key, i * 3 + j);
      else if (other >= 0) {
        across[other] = i;
        across[i * 3 + j] = Math.floor(other / 3);
        edges.set(key, -1 - other);
      } else {
        // A third triangle: no two of them are neighbours in particular.
        const first = -1 - other, second = across[first];
        if (second >= 0) for (let k = 0; k < 3; k++) if (across[second * 3 + k] === Math.floor(first / 3)) across[second * 3 + k] = -1;
        across[first] = -1;
      }
    }
  }

  // Largest first, so a flat piece takes its plane from its best-defined triangle.
  const patchOf = new Int32Array(count).fill(-1), patches: Patch[] = [];
  const flat = 5e-6 + scale * 1e-7;
  for (const seed of Array.from(areas.keys()).sort((a, b) => areas[b] - areas[a] || a - b)) {
    if (patchOf[seed] >= 0) continue;
    const normal = normals[seed], origin = point(tris[seed * 3]), triangles = [seed];
    patchOf[seed] = patches.length;
    let area = areas[seed];
    if (normal) for (const i of triangles) for (let j = 0; j < 3; j++) {
      const next = across[i * 3 + j];
      if (next < 0 || patchOf[next] >= 0) continue;
      const n = normals[next];
      if (!n || dot(n, normal) < 0.99) continue;
      if ([0, 1, 2].some((k) => Math.abs(dot(sub(point(tris[next * 3 + k]), origin), normal)) > flat)) continue;
      patchOf[next] = patches.length;
      triangles.push(next);
      area += areas[next];
    }
    const vertices = [...new Set(triangles.flatMap((i) => [tris[i * 3], tris[i * 3 + 1], tris[i * 3 + 2]]))];
    patches.push({ triangles, vertices, normal: normal ?? [0, 0, 0], area });
  }

  const topology = { point, tris, normals, across, patchOf, patches, flat, tolerance: 2e-5 + scale * 1e-6 };
  topologies.set(mesh, topology);
  return topology;
}

interface Edge { from: number; to: number; triangle: number; next: number }

/** Edges leaving a patch, with the triangle on each side. `next` is -1 on an open edge. */
function* edgesOf(topo: Topology, patch: number): Generator<Edge> {
  const { tris, across, patchOf, patches } = topo;
  for (const triangle of patches[patch].triangles) for (let j = 0; j < 3; j++) {
    const next = across[triangle * 3 + j];
    if (next >= 0 && patchOf[next] === patch) continue;
    yield { from: tris[triangle * 3 + j], to: tris[triangle * 3 + (j + 1) % 3], triangle, next };
  }
}

/** Neighbouring patches that carry on without a crease. */
function smoothNeighbours(topo: Topology, patch: number): number[] {
  const out = new Set<number>(), normal = topo.patches[patch].normal;
  for (const { next } of edgesOf(topo, patch)) {
    const n = next < 0 ? null : topo.normals[next];
    if (n && turnOf(n, normal) <= MAX_TURN) out.add(topo.patchOf[next]);
  }
  return [...out];
}

/** Vertices on an open edge of the patch, or on the edge of a cut. Not `MAX_TURN`: slivers inside a fillet exceed that. */
function cutVertices(topo: Topology, patch: number): Set<number> {
  const out = new Set<number>();
  for (const { from, to, next } of edgesOf(topo, patch)) {
    const n = next < 0 ? null : topo.normals[next];
    if (!n || turnOf(n, topo.patches[patch].normal) > CUT_TURN) out.add(from).add(to);
  }
  return out;
}

interface Fit { origin: Vec3; axis: Vec3; radius: number }

function radial(fit: Fit, q: Vec3): { height: number; out: Vec3; distance: number } {
  const d = sub(q, fit.origin), height = dot(d, fit.axis), out = along(d, fit.axis, -height);
  return { height, out, distance: Math.hypot(out[0], out[1], out[2]) };
}
const offset = (fit: Fit, q: Vec3): number => radial(fit, q).distance - fit.radius;

function sideways(axis: Vec3): [Vec3, Vec3] {
  const x = unit(cross(Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], axis));
  return [x, cross(axis, x)];
}

/** Solve a small symmetric system in place; null when it is singular. */
function solve(a: number[][]): number[] | null {
  const n = a.length;
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[pivot][i])) pivot = r;
    if (!(Math.abs(a[pivot][i]) > 1e-14)) return null;
    [a[i], a[pivot]] = [a[pivot], a[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = a[r][i] / a[i][i];
      for (let c = i; c <= n; c++) a[r][c] -= f * a[i][c];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

/** Circle through the points as seen along `axis`: the starting guess for `polish`. */
function circleAlong(axis: Vec3, points: Vec3[]): Fit | null {
  const [x, y] = sideways(axis), base = points[0];
  const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (const q of points) {
    const d = sub(q, base), row = [dot(d, x), dot(d, y), 1], z = row[0] ** 2 + row[1] ** 2;
    for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) m[r][c] += row[r] * row[c]; m[r][3] += row[r] * z; }
  }
  const s = solve(m);
  if (!s) return null;
  const radius = Math.sqrt(Math.max(0, s[2] + (s[0] ** 2 + s[1] ** 2) / 4));
  return { origin: along(along(base, x, s[0] / 2), y, s[1] / 2), axis, radius };
}

/** Least squares on the distance of the points from the surface. */
function polish(start: Fit, points: Vec3[]): Fit {
  let fit = start;
  // Heights are measured from the middle and scaled, so tilt and shift are comparable unknowns.
  let middle = 0;
  for (const q of points) middle += radial(fit, q).height / points.length;
  fit = { ...fit, origin: along(fit.origin, fit.axis, middle) };
  let reach = fit.radius;
  for (const q of points) reach = Math.max(reach, Math.abs(radial(fit, q).height));
  for (let round = 0; round < 12; round++) {
    const [x, y] = sideways(fit.axis);
    const m = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0, 0]);
    for (const q of points) {
      const { height, out, distance } = radial(fit, q);
      if (!distance) return fit;
      const cx = dot(out, x) / distance, cy = dot(out, y) / distance, h = height / reach;
      const row = [cx, cy, cx * h, cy * h, 1], error = distance - fit.radius;
      for (let r = 0; r < 5; r++) { for (let c = 0; c < 5; c++) m[r][c] += row[r] * row[c]; m[r][5] += row[r] * error; }
    }
    // Keeps an under-determined start near its guess, and vanishes as the error does.
    for (let r = 0; r < 5; r++) m[r][r] += 1e-9 * points.length;
    const s = solve(m);
    if (!s || !s.every(Number.isFinite)) return fit;
    fit = {
      origin: along(along(fit.origin, x, s[0]), y, s[1]),
      axis: unit(along(along(fit.axis, x, s[2] / reach), y, s[3] / reach)),
      radius: fit.radius + s[4],
    };
    if (Math.max(...s.map(Math.abs)) < 1e-10 * reach) break;
  }
  return fit;
}

const pointsOf = (topo: Topology, patches: Iterable<number>): Vec3[] => {
  const seen = new Set<number>();
  for (const id of patches) for (const v of topo.patches[id].vertices) seen.add(v);
  return Array.from(seen, topo.point);
};
const worst = (fit: Fit, points: Vec3[]): number => points.reduce((most, q) => Math.max(most, Math.abs(offset(fit, q))), 0);

/**
 * Fit a cylinder to two neighbouring facets, then to more, one at a time and
 * best first. A facet that does not belong breaks the fit and is left out; if
 * the start was wrong, nothing else fits and the seed dies here.
 */
function fitSeed(topo: Topology, a: number, b: number): Fit | null {
  const turn = cross(topo.patches[a].normal, topo.patches[b].normal);
  let points = pointsOf(topo, [a, b]);
  const guess = circleAlong(unit(turn), points);
  if (!guess) return null;
  let fit = polish(guess, points);
  if (worst(fit, points) > topo.tolerance) return null;

  const used = new Set([a, b]), blocked = new Set<number>(), frontier = new Set<number>();
  const open = (id: number) => { for (const next of smoothNeighbours(topo, id)) if (!used.has(next) && !blocked.has(next)) frontier.add(next); };
  open(a); open(b);
  while (used.size < 14 && frontier.size && blocked.size < 24) {
    let next = -1, least = Infinity;
    for (const id of frontier) {
      const error = topo.patches[id].vertices.reduce((most, v) => Math.max(most, Math.abs(offset(fit, topo.point(v)))), 0);
      if (error < least) { least = error; next = id; }
    }
    frontier.delete(next);
    const more = pointsOf(topo, [...used, next]);
    const tried: Fit = least <= topo.tolerance / 10 ? fit : polish(fit, more);
    if (!(worst(tried, more) <= topo.tolerance)) { blocked.add(next); continue; }
    fit = tried; points = more; used.add(next); open(next);
  }
  return used.size >= 4 && points.length >= 8 ? polish(fit, points) : null;
}

/** Angle a patch spans round the axis, and how far its plane leans along it. */
function shapeOn(topo: Topology, fit: Fit, id: number): { span: number; lean: number } {
  const { vertices, normal } = topo.patches[id];
  const first = radial(fit, topo.point(vertices[0])).out;
  let low = 0, high = 0;
  for (const v of vertices) {
    const { out } = radial(fit, topo.point(v));
    const angle = Math.atan2(dot(cross(first, out), fit.axis), dot(first, out));
    low = Math.min(low, angle); high = Math.max(high, angle);
  }
  return { span: high - low, lean: Math.abs(Math.asin(Math.max(-1, Math.min(1, dot(normal, fit.axis))))) };
}

/** `step`: the angle the wall's own facets span. `doubtful`: some facet may be a flat, and nothing here can tell. */
interface Region { fit: Fit; patches: Set<number>; step: number; doubtful: boolean }

/** The usual span, by area so slivers beside a hole do not count. */
function usualSpan(topo: Topology, pieces: { patches: number[]; span: number }[]): number {
  const areaOf = ({ patches }: { patches: number[] }): number => patches.reduce((sum, id) => sum + topo.patches[id].area, 0);
  const byWidth = [...pieces].sort((a, b) => a.span - b.span);
  let half = byWidth.reduce((sum, piece) => sum + areaOf(piece), 0) / 2;
  for (const piece of byWidth) { half -= areaOf(piece); if (half <= 0) return piece.span; }
  return 0;
}

/** Does this edge run along the axis? */
function isAxial(topo: Topology, fit: Fit, { from, to }: Edge): boolean {
  const edge = sub(topo.point(to), topo.point(from)), rise = dot(edge, fit.axis), side = along(edge, fit.axis, -rise);
  return Math.hypot(side[0], side[1], side[2]) <= 4 * topo.tolerance && Math.abs(rise) > 200 * topo.tolerance;
}

/** Angle between the two lines where a facet's plane, parallel to the axis, meets the cylinder. */
const chordSpan = (topo: Topology, fit: Fit, { vertices, normal }: Patch): number =>
  2 * Math.acos(Math.min(1, Math.abs(dot(sub(topo.point(vertices[0]), fit.origin), normal)) / fit.radius));

/**
 * Where a hole was cut into the mesh rather than into the CAD shape, its corners
 * are on the flat facet, slightly inside the true surface. What is left still
 * reaches the cylinder along both sides, and only the cut itself runs inside.
 * The first facet of a tangent arc dips inside too, but reaches it on one side.
 */
function isCutFacet(topo: Topology, fit: Fit, id: number, step: number): boolean {
  const { vertices, normal, area } = topo.patches[id];
  if (!area) return false;
  const heights = vertices.map((v) => dot(sub(topo.point(v), fit.origin), fit.axis));
  // Parallel to the axis as exactly as the file can say.
  if (Math.abs(dot(normal, fit.axis)) * (Math.max(...heights) - Math.min(...heights)) > topo.flat) return false;
  if (chordSpan(topo, fit, topo.patches[id]) > step * (1 + SAME_WIDTH) + 4 * topo.tolerance / fit.radius) return false;
  const inside = new Set<number>();
  let left = false, right = false;
  for (const v of vertices) {
    const { out, distance } = radial(fit, topo.point(v));
    if (distance - fit.radius > topo.tolerance) return false;
    if (distance - fit.radius < -topo.tolerance) inside.add(v);
    else if (dot(cross(normal, out), fit.axis) > 0) left = true;
    else right = true;
  }
  if (!left || !right) return false;
  for (const { from, to, next } of edgesOf(topo, id)) {
    const n = next < 0 ? null : topo.normals[next];
    if (n && turnOf(n, normal) <= CUT_TURN && (inside.has(from) || inside.has(to))) return false;
  }
  return true;
}

/** Every connected facet whose vertices are on the cylinder, refitted until nothing changes. */
function growRegion(topo: Topology, seed: Fit, starts: number[]): Region | null {
  let fit = seed, region = new Set<number>(), step = 0;
  const pieces: { patches: number[]; span: number }[] = [];
  for (let round = 0; round < 8; round++) {
    pieces.length = 0;
    const fits = (id: number): boolean => {
      if (!topo.patches[id].vertices.every((v) => Math.abs(offset(fit, topo.point(v))) <= topo.tolerance)) return isCutFacet(topo, fit, id, step);
      if (!topo.patches[id].area) return true;
      const { span, lean } = shapeOn(topo, fit, id);
      // A plane cutting the wall at a slant also has every corner on the cylinder.
      if (span > 2 * MAX_TURN || lean > (topo.patches[id].triangles.length > 1 ? 0.01 : 0.15)) return false;
      pieces.push({ patches: [id], span });
      return true;
    };
    const next = new Set<number>(), seen = new Set(starts), queue = [...starts];
    for (const id of queue) {
      if (!fits(id)) continue;
      next.add(id);
      for (const other of smoothNeighbours(topo, id)) if (!seen.has(other)) { seen.add(other); queue.push(other); }
    }
    if (!next.size) return null;
    step = usualSpan(topo, pieces);
    const settled = next.size === region.size && [...next].every((id) => region.has(id));
    region = next;
    if (settled) break;
    fit = polish(fit, pointsOf(topo, region).filter((q) => Math.abs(offset(fit, q)) <= topo.tolerance));
  }

  const { flats, step: own, doubtful } = findFlats(topo, fit, region);
  if (!flats.size) return { fit, patches: region, step: own, doubtful };
  const start = starts.find((id) => region.has(id) && !flats.has(id));
  if (start === undefined) return null;
  const kept = new Set([start]);
  for (const id of kept) for (const other of smoothNeighbours(topo, id)) if (region.has(other) && !flats.has(other)) kept.add(other);
  const rest = findFlats(topo, fit, kept);
  return { fit, patches: kept, step: rest.step, doubtful: rest.doubtful || rest.flats.size > 0 };
}

/** Where round the axis the wall is open between its two ends. */
function holesIn(topo: Topology, fit: Fit, region: Set<number>, angleOf: (q: Vec3) => number, low: number, high: number): { middle: number; span: number }[] {
  const next = new Map<number, number[]>(), margin = 0.01 * (high - low);
  const between = (v: number): boolean => { const { height } = radial(fit, topo.point(v)); return height > low + margin && height < high - margin; };
  for (const id of region) for (const edge of edgesOf(topo, id)) {
    if (edge.next >= 0 && region.has(topo.patchOf[edge.next])) continue;
    if (!between(edge.from) || !between(edge.to)) continue;
    for (const [a, b] of [[edge.from, edge.to], [edge.to, edge.from]]) next.set(a, [...next.get(a) ?? [], b]);
  }
  const holes: { middle: number; span: number }[] = [], seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    // Followed from corner to corner, so a hole all the way round is measured in full.
    const at = new Map([[start, angleOf(topo.point(start))]]);
    for (const [v, angle] of at) for (const other of next.get(v)!) {
      if (seen.has(other)) continue;
      seen.add(other);
      const turn = angleOf(topo.point(other)) - angle;
      at.set(other, angle + Math.atan2(Math.sin(turn), Math.cos(turn)));
    }
    const angles = [...at.values()], from = Math.min(...angles), to = Math.max(...angles);
    holes.push({ middle: (from + to) / 2, span: to - from });
  }
  return holes;
}

/**
 * A flat milled along the wall has its edges on the cylinder, but is not wall.
 * One such facet looks like any other, so the wall has to show how wide its own
 * facets are: by two equal ones side by side. How much of the wall a width
 * covers says nothing; on a hexagonal bar the flats cover most of it.
 */
function findFlats(topo: Topology, fit: Fit, region: Set<number>): { flats: Set<number>; step: number; doubtful: boolean } {
  const slack = 4 * topo.tolerance / fit.radius;
  let low = Infinity, high = -Infinity;
  for (const q of pointsOf(topo, region)) { const { height } = radial(fit, q); low = Math.min(low, height); high = Math.max(high, height); }

  const [x, y] = sideways(fit.axis);
  const bearing = (out: Vec3): number => Math.atan2(dot(out, y), dot(out, x));

  // Rounding in the file can split one flat piece; its parts are measured together.
  interface Panel { patches: number[]; middle: number; span: number; strip: boolean }
  const panels: Panel[] = [], panelOf = new Map<number, Panel>();
  for (const seed of region) {
    if (panelOf.has(seed) || !topo.patches[seed].area) continue;
    const panel: Panel = { patches: [seed], middle: 0, span: 0, strip: false };
    panelOf.set(seed, panel);
    const sides: number[] = [], first = radial(fit, topo.point(topo.patches[seed].vertices[0])).out;
    const angleOf = (v: number): number => { const { out } = radial(fit, topo.point(v)); return Math.atan2(dot(cross(first, out), fit.axis), dot(first, out)); };
    let from = Infinity, to = -Infinity;
    for (const id of panel.patches) {
      for (const v of topo.patches[id].vertices) {
        const angle = angleOf(v);
        from = Math.min(from, angle); to = Math.max(to, angle);
      }
      for (const edge of edgesOf(topo, id)) {
        if (isAxial(topo, fit, edge)) { sides.push(angleOf(edge.from)); continue; }
        const next = edge.next < 0 ? -1 : topo.patchOf[edge.next];
        if (next < 0 || !region.has(next) || panelOf.has(next) || !topo.patches[next].area || turnOf(topo.patches[id].normal, topo.patches[next].normal) > 1e-3) continue;
        panelOf.set(next, panel); panel.patches.push(next);
      }
    }
    panel.span = to - from;
    panel.strip = sides.some((a) => a - from <= slack) && sides.some((a) => to - a <= slack);
    panel.middle = bearing(first) + (from + to) / 2;
    panels.push(panel);
  }

  const same = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_WIDTH * Math.max(a, b) + slack;
  let step = 0;
  for (const panel of panels) if (panel.strip && panel.span > step) for (const id of panel.patches) for (const edge of edgesOf(topo, id)) {
    const other = edge.next < 0 ? undefined : panelOf.get(topo.patchOf[edge.next]);
    if (other && other !== panel && other.strip && same(other.span, panel.span) && isAxial(topo, fit, edge)) step = panel.span;
  }
  // The corners of a hole start narrower facets, but only beside it.
  const holes = holesIn(topo, fit, region, (q) => bearing(radial(fit, q).out), low, high);
  const besideHole = ({ middle, span }: Panel): boolean => holes.some((hole) => hole.span > span && !same(hole.span, span) &&
    Math.abs(Math.atan2(Math.sin(middle - hole.middle), Math.cos(middle - hole.middle))) < (hole.span + span) / 2 + step);
  // A flat has two sides along the axis, so its triangles come in pairs.
  const isLoneTriangle = ({ patches, span, strip }: Panel): boolean =>
    !strip && patches.length === 1 && topo.patches[patches[0]].vertices.length === 3 && span <= step * FLAT_CUT;
  const flats = new Set<number>();
  let doubtful = false;
  if (step) for (const panel of panels) {
    if (panel.strip && panel.span > step * FLAT_CUT) for (const id of panel.patches) flats.add(id);
    else if (same(panel.span, step) || besideHole(panel) && (panel.span < step || isLoneTriangle(panel))) continue;
    else if (panel.strip || panel.span > step) doubtful = true;
  } else {
    step = usualSpan(topo, panels);
    let widest = step;
    for (const { patches, span, strip } of [...panels].sort((a, b) => a.span - b.span)) {
      if (strip && span > step * FLAT_CUT) for (const id of patches) flats.add(id);
      else if (span > step * FLAT_CUT || strip && span > widest * (1 + WIDTH_JUMP) + slack) doubtful = true;
      else widest = Math.max(widest, span);
    }
  }
  return { flats, step, doubtful };
}

/** Could this facet be what is left of a wall facet after something was cut out of it? */
function isRemnant(topo: Topology, { fit, step }: Region, id: number): boolean {
  const { vertices, normal } = topo.patches[id];
  const deepest = -fit.radius * (1 - Math.cos(step / 2)) - topo.tolerance;
  return Math.abs(dot(normal, fit.axis)) < 0.15 && vertices.every((v) => { const d = offset(fit, topo.point(v)); return d <= topo.tolerance && d >= deepest; });
}

/** Does the cylinder end, visibly, at every edge of the region? */
function proven(topo: Topology, region: Region, proof: Proof): boolean {
  const { fit, patches, step } = region, { point, tolerance } = topo;
  if (region.doubtful || !(step > 0)) return false;

  let low = Infinity, high = -Infinity;
  const angles: number[] = [], [x, y] = sideways(fit.axis);
  for (const q of pointsOf(topo, patches)) {
    const { height, out } = radial(fit, q);
    low = Math.min(low, height); high = Math.max(high, height);
    angles.push(Math.atan2(dot(out, y), dot(out, x)));
  }
  // Three positions round the axis always fit a circle; more are evidence.
  angles.sort((a, b) => a - b);
  let columns = 0, last = -Infinity;
  for (const angle of angles) if (angle - last > step / 2) { columns++; last = angle; }
  if (columns < proof.columns) return false;
  let gap = angles[0] + 2 * Math.PI - angles[angles.length - 1];
  for (let i = 1; i < angles.length; i++) gap = Math.max(gap, angles[i] - angles[i - 1]);
  const wideArc = 2 * Math.PI - gap >= WIDE_ARC;

  // The remnant of a slanted facet with a hole cut in it is still wall. The first
  // facet of a fillet or a tangent arc can lie as close, but it carries on: past an
  // edge along the axis that is inside the cylinder, or smoothly to well below it.
  const departs = (start: number): boolean => {
    const close = new Set([start]);
    let leaves = false, cut = false;
    for (const id of close) {
      cut ||= cutVertices(topo, id).size > 0;
      for (const edge of edgesOf(topo, id)) {
        const n = edge.next < 0 ? null : topo.normals[edge.next];
        if (!n || turnOf(n, topo.patches[id].normal) > MAX_TURN) continue;
        if (offset(fit, point(edge.from)) < -tolerance && offset(fit, point(edge.to)) < -tolerance && isAxial(topo, fit, edge)) return true;
        const other = topo.patchOf[edge.next];
        if (patches.has(other)) continue;
        if (isRemnant(topo, region, other)) close.add(other);
        else leaves = true;
      }
    }
    return leaves && !cut;
  };

  for (const id of patches) for (const edge of edgesOf(topo, id)) {
    const { from, to, triangle, next } = edge;
    if (next < 0 || patches.has(topo.patchOf[next])) continue;
    const mine = topo.normals[triangle], theirs = topo.normals[next];
    if (!theirs) return false;
    if (!mine) continue;
    if (turnOf(mine, theirs) > MAX_TURN) {
      // A face further from the axis than this facet, yet with every corner on the cylinder, is the shelf where a short flat ends.
      const corners = topo.patches[topo.patchOf[next]].vertices.map(point), start = point(from);
      const outward = Math.sign(dot(radial(fit, start).out, mine));
      if (corners.every((q) => Math.abs(offset(fit, q)) <= tolerance) && corners.some((q) => dot(sub(q, start), mine) * outward > tolerance)) return false;
      continue;
    }
    // Smooth: the neighbour must bend differently, by more than the mesh could hide.
    const tip = topo.tris.subarray(next * 3, next * 3 + 3).find((v) => v !== from && v !== to)!;
    if (topo.patches[topo.patchOf[next]].vertices.every((v) => Math.abs(offset(fit, point(v))) <= tolerance)) {
      // Every corner on the cylinder and still left out: a cut, if it is wide enough to be one.
      if (shapeOn(topo, fit, topo.patchOf[next]).span < step * FLAT_CUT) return false;
      continue;
    }
    if (isRemnant(topo, region, topo.patchOf[next]) && !departs(topo.patchOf[next])) return false;
    const start = point(from), { height: level } = radial(fit, start);
    const line = unit(sub(point(to), start)), side = sub(point(tip), start);
    const away = along(side, line, -dot(side, line)), depth = Math.hypot(away[0], away[1], away[2]);
    const rise = dot(away, fit.axis);
    // A wall runs out along its axis or level round it. A small patch of a barrel
    // can fit a cylinder at some odd angle, but its edges do not.
    const isRing = Math.abs(radial(fit, point(to)).height - level) <= 4 * tolerance;
    if (!wideArc && !isRing && !isAxial(topo, fit, edge)) return false;
    // A facet this shallow would seem to be on the cylinder even if it belonged to the neighbour.
    const depthHere = Math.max(...topo.patches[id].vertices.map((v) => { const d = sub(point(v), start), a = along(d, line, -dot(d, line)); return Math.hypot(a[0], a[1], a[2]); }));
    if (Math.abs(offset(fit, point(tip))) * (depthHere / depth) ** 2 < 2 * tolerance) return false;
    if (Math.abs(rise) > depth * Math.SQRT1_2) {
      // Along the axis. One ring of a sphere is a cylinder too, as tall as the
      // next ring is deep; a wall is straight for longer than that.
      // Measured over every facet at this edge: one sliver says nothing.
      const behind = rise > 0 ? level - low : high - level, fan = new Set([topo.patchOf[next]]);
      let reach = 0;
      for (const id of fan) {
        const { vertices } = topo.patches[id];
        if (!vertices.includes(from) && !vertices.includes(to)) continue;
        for (const v of vertices) reach = Math.max(reach, (radial(fit, point(v)).height - level) * Math.sign(rise));
        for (const other of smoothNeighbours(topo, id)) if (!patches.has(other)) fan.add(other);
      }
      if (behind < reach * proof.straight) return false;
    } else {
      // Round the axis. An ellipse drifts off the circle; a flat or a fillet leaves it.
      const tangent = Math.hypot(fit.radius, depth) - fit.radius;
      if (Math.abs(offset(fit, point(tip))) - tolerance < tangent * CURVATURE_STEP) return false;
    }
  }
  return true;
}

/** Pairs of neighbouring facets to start from: around the click first, then the largest within reach. */
function* seedsNear(topo: Topology, start: number): Generator<[number, number]> {
  const seen = new Set([start]), reached: number[] = [], tried = new Set<string>();
  let id = start;
  for (;;) {
    for (const next of smoothNeighbours(topo, id)) {
      if (!seen.has(next)) { seen.add(next); reached.push(next); }
      const key = id < next ? `${id}:${next}` : `${next}:${id}`;
      if (tried.has(key) || turnOf(topo.patches[id].normal, topo.patches[next].normal) < MIN_TURN) continue;
      tried.add(key);
      yield [id, next];
    }
    if (!reached.length) return;
    let largest = 0;
    for (let i = 1; i < reached.length; i++) if (topo.patches[reached[i]].area > topo.patches[reached[largest]].area) largest = i;
    [id] = reached.splice(largest, 1);
  }
}

/** A flat face with rounded edges, rather than one facet of something curved. */
function isFlatFace(topo: Topology, clicked: number): boolean {
  // Rounding in the file can split slivers off a flat face; they are judged with it.
  const inPlane = (v: number, { normal, vertices }: Patch): boolean => Math.abs(dot(sub(topo.point(v), topo.point(vertices[0])), normal)) <= 4 * topo.flat;
  let face = topo.patches[clicked];
  for (const { next } of edgesOf(topo, clicked)) {
    const other = next < 0 ? face : topo.patches[topo.patchOf[next]];
    if (other.area > face.area && topo.patches[clicked].vertices.every((v) => inPlane(v, other))) face = other;
  }
  const { vertices, normal } = face, id = topo.patchOf[face.triangles[0]];
  for (const { from, to, next } of edgesOf(topo, id)) {
    const theirs = next < 0 ? null : topo.normals[next];
    if (!theirs || turnOf(theirs, normal) > MAX_TURN) continue;
    const start = topo.point(from), edge = unit(sub(topo.point(to), start)), inward = cross(normal, edge);
    const mine = Math.max(...vertices.map((v) => dot(sub(topo.point(v), start), inward)));
    const tip = topo.tris.subarray(next * 3, next * 3 + 3).find((v) => v !== from && v !== to)!;
    if (inPlane(tip, face)) continue;
    const side = sub(topo.point(tip), start), away = along(side, edge, -dot(side, edge));
    if (mine < Math.hypot(away[0], away[1], away[2]) * ONE_CLICK.straight) return false;
  }
  return true;
}

/**
 * The whole cylindrical wall under `picked`, or under both clicks when `second`
 * is given. Flat faces are `selectFace`'s business and come back as `none`.
 */
export function pickCylinder(mesh: MeshData, picked: number, second?: number): CylinderPick {
  const topo = topologyOf(mesh);
  for (const i of [picked, second ?? picked]) if (!(Number.isInteger(i) && i >= 0 && i * 3 < mesh.triVerts.length)) throw new Error('Invalid face index');
  const clicks = [...new Set([picked, second ?? picked].map((i) => topo.patchOf[i]))];
  // Two clicks on one facet say no more than one.
  const proof = clicks.length > 1 ? TWO_CLICKS : ONE_CLICK;

  const rejected: Set<number>[] = [];
  let curved = false;
  for (const start of clicks) {
    let tries = 0;
    for (const [a, b] of seedsNear(topo, start)) {
      if (++tries > MAX_SEEDS) break;
      // The same two facets would only grow the same region again.
      if (rejected.some((region) => region.has(a) && region.has(b))) continue;
      const fit = fitSeed(topo, a, b);
      const region = fit && growRegion(topo, fit, [a, b]);
      if (!region) continue;
      const covers = clicks.every((id) => region.patches.has(id));
      if (!covers || !proven(topo, region, proof)) {
        rejected.push(region.patches);
        curved ||= covers || clicks.every((id) => region.patches.has(id) || isRemnant(topo, region, id));
        continue;
      }
      return { status: 'selected', ...describe(topo, region) };
    }
  }
  return { status: second === undefined && (curved || !isFlatFace(topo, clicks[0])) ? 'second-click' : 'none' };
}

/** The same wall reads the same whichever facet was clicked. */
function describe(topo: Topology, { fit, patches }: Region): { surface: CylinderSurface; triangles: number[] } {
  const [x, y, z] = fit.axis;
  const lead = Math.abs(z) > 1e-6 ? z : Math.abs(y) > 1e-6 ? y : x;
  const axisDir: Vec3 = lead < 0 ? [-x, -y, -z] : fit.axis;
  let low = Infinity, high = -Infinity;
  for (const q of pointsOf(topo, patches)) { const { height } = radial(fit, q); low = Math.min(low, height); high = Math.max(high, height); }
  return {
    surface: { kind: 'cylinder', axisPoint: along(fit.origin, fit.axis, (low + high) / 2), axisDir, radius: fit.radius },
    triangles: Array.from(patches).flatMap((id) => topo.patches[id].triangles).sort((a, b) => a - b),
  };
}
