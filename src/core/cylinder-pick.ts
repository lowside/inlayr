/**
 * Recognise the cylindrical wall under a click.
 *
 * A CAD export keeps every vertex of a wall on the true cylinder; only the
 * facets between them are flat. So a wall is the connected set of facets whose
 * vertices lie on one cylinder, to a tight tolerance.
 *
 * A flat or a filled recess can have all its vertices there too. What tells it
 * apart is the error the mesh itself makes: the exporter splits an arc evenly,
 * so the run of equal chords along the edge of a wall shows how far its facets
 * stray from the true surface. A facet whose own chord strays further than that
 * was not made by faceting the wall.
 */
import type { CylinderSurface } from './cylinder-wall';
import type { Vec3 } from './geometry';
import type { MeshData } from './mesh';

export interface CylinderPick {
  /** `axisPoint` is level with the middle of the wall, and `axisDir` points up (+Z) unless the axis is level. */
  surface: CylinderSurface;
  /** Ascending. */
  triangles: number[];
}

/** Facets of one curved surface never turn by more than this. CAD exports turn 28.65 degrees at most, and a polygon with 12 sides 30. */
const MAX_TURN = 29 * Math.PI / 180;
/** Facets turning less than this are one flat piece as far as finding an axis goes. */
const MIN_TURN = 5e-3;
/** Chords of one even run are equally wide to this fraction. */
const EVEN = 0.05;
/** The error of a chord goes with the square of its width. */
const DEEPER = (1 + EVEN) ** 2;
/** A single chord this many times deeper than the mesh's own error is a flat. */
const FLAT = 3;
/** Vertices seen from the end of the axis that a wall needs at least: any four lie close to some cylinder. */
const MIN_COLUMNS = 5;
/** How many times higher than its neighbour's facets a wall must be where it runs smoothly into something else at both ends; half that at one end. */
const STRAIGHT = 3;
/** A region reaching this far round its axis cannot be a patch of an ellipse or a spline. */
const WIDE_ARC = Math.PI / 2;
/** What lies beside a region must leave the cylinder at once by this many times what the region is off. */
const CLEAR = 20;
/** In tolerances: a triangle thinner than this may face any way. */
const NEEDLE = 10;
/** Pairs of facets tried as the start of a fit before giving up. */
const MAX_SEEDS = 48;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
const turnOf = (a: Vec3, b: Vec3): number => { const c = cross(a, b); return Math.atan2(Math.hypot(c[0], c[1], c[2]), dot(a, b)); };

interface Topology {
  point(vertex: number): Vec3;
  tris: Uint32Array;
  /** Null for a needle too thin to tell which way it faces. */
  normals: (Vec3 | null)[];
  areas: Float64Array;
  /** Per triangle edge, the next triangle edge between the same two corners; itself when there is no other. */
  ring: Int32Array;
  /** How far a vertex may sit from the surface it was exported from. */
  tolerance: number;
}

const topologies = new WeakMap<MeshData, Topology>();

/** Some programs write 6 digits, or a few decimals. The step between the numbers they can write, or 0 when they wrote all. */
function writtenStep(coordinates: Float32Array, scale: number): number {
  const values = new Set<number>(), stride = Math.ceil(coordinates.length / 6000);
  for (let i = 0; i < coordinates.length; i += stride) values.add(coordinates[i]);
  const survive = (write: (value: number) => string) => {
    let kept = 0;
    for (const value of values) if (Math.fround(Number(write(value))) === value) kept++;
    return kept > values.size * 0.9;
  };
  if (survive((value) => value.toFixed(3))) return 1e-3;
  return survive((value) => value.toPrecision(6)) ? 10 ** (Math.floor(Math.log10(scale)) - 5) : 0;
}

/** Source meshes are immutable, so this is worked out once per model. */
function topologyOf(mesh: MeshData): Topology {
  const known = topologies.get(mesh);
  if (known) return known;
  const p = mesh.vertProperties, tris = mesh.triVerts;
  const count = tris.length / 3, vertexCount = p.length / 3;
  const point = (v: number): Vec3 => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];

  let scale = 1;
  for (const coordinate of p) scale = Math.max(scale, Math.abs(coordinate));
  const tolerance = 2e-5 + scale * 1e-6 + writtenStep(p, scale) * 0.75;

  const normals: (Vec3 | null)[] = [], areas = new Float64Array(count), ring = new Int32Array(count * 3);
  const edges = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const a = point(tris[i * 3]), ab = sub(point(tris[i * 3 + 1]), a), ac = sub(point(tris[i * 3 + 2]), a);
    const n = cross(ab, ac), longest = Math.sqrt(Math.max(dot(ab, ab), dot(ac, ac), dot(sub(ab, ac), sub(ab, ac))));
    areas[i] = Math.hypot(n[0], n[1], n[2]) / 2;
    normals.push(areas[i] * 2 > NEEDLE * tolerance * longest ? unit(n) : null);
    for (let j = i * 3; j < i * 3 + 3; j++) {
      const x = tris[j], y = tris[j % 3 === 2 ? j - 2 : j + 1];
      const key = x < y ? x * vertexCount + y : y * vertexCount + x, other = edges.get(key);
      ring[j] = j;
      if (other === undefined) edges.set(key, j);
      else { ring[j] = ring[other]; ring[other] = j; }
    }
  }
  const topo = { point, tris, normals, areas, ring, tolerance };
  topologies.set(mesh, topo);
  return topo;
}

interface Edge { from: number; to: number; triangle: number; /** The triangles across it, which run along it the other way: none where the mesh is open, several where parts touch. */ beyond: number[] }

function edgeOf({ tris, ring }: Topology, triangle: number, corner: number): Edge {
  const start = triangle * 3 + corner, beyond: number[] = [];
  for (let edge = ring[start]; edge !== start; edge = ring[edge]) if (tris[edge] !== tris[start]) beyond.push(Math.floor(edge / 3));
  return { from: tris[start], to: tris[triangle * 3 + (corner + 1) % 3], triangle, beyond };
}

const edgesOf = (topo: Topology, triangle: number): Edge[] => [edgeOf(topo, triangle, 0), edgeOf(topo, triangle, 1), edgeOf(topo, triangle, 2)];

const cornersOf = ({ tris }: Topology, triangle: number): number[] => [tris[triangle * 3], tris[triangle * 3 + 1], tris[triangle * 3 + 2]];

const pointsOf = (topo: Topology, triangles: Iterable<number>): Vec3[] => {
  const seen = new Set<number>();
  for (const triangle of triangles) for (const v of cornersOf(topo, triangle)) seen.add(v);
  return Array.from(seen, topo.point);
};

/** Whether the surface carries on from one facet to the next without a crease. A needle does not say. */
const smooth = (a: Vec3 | null, b: Vec3 | null): boolean => !a || !b || turnOf(a, b) <= MAX_TURN;

function smoothNeighbours({ normals, ring, tris }: Topology, triangle: number): number[] {
  const out: number[] = [];
  for (let start = triangle * 3; start < triangle * 3 + 3; start++) {
    for (let edge = ring[start]; edge !== start; edge = ring[edge]) {
      const next = Math.floor(edge / 3);
      if (tris[edge] !== tris[start] && smooth(normals[triangle], normals[next])) out.push(next);
    }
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

const worst = (fit: Fit, points: Vec3[]): number => points.reduce((most, q) => Math.max(most, Math.abs(offset(fit, q))), 0);
/** Angle between two points as seen from the axis. */
const spanOf = (fit: Fit, a: Vec3, b: Vec3): number => turnOf(radial(fit, a).out, radial(fit, b).out);

/** How far inside the cylinder the straight line between two points runs. */
function depthOf(fit: Fit, a: Vec3, b: Vec3): number {
  const p = radial(fit, a).out, d = sub(radial(fit, b).out, p), l = dot(d, d);
  const s = l > 0 ? Math.max(0, Math.min(1, -dot(p, d) / l)) : 0, m = along(p, d, s);
  return fit.radius - Math.hypot(m[0], m[1], m[2]);
}

/**
 * Fit a cylinder to two neighbouring facets, then to more, one at a time and
 * best first. A facet that does not belong breaks the fit and is left out; if
 * the start was wrong, nothing else fits and the seed dies here.
 */
function fitSeed(topo: Topology, a: number, b: number): Fit | null {
  let points = pointsOf(topo, [a, b]);
  const guess = circleAlong(unit(cross(topo.normals[a]!, topo.normals[b]!)), points);
  if (!guess) return null;
  let fit = polish(guess, points);
  if (worst(fit, points) > topo.tolerance) return null;

  const used = new Set([a, b]), blocked = new Set<number>(), frontier = new Set<number>();
  const open = (triangle: number) => { for (const next of smoothNeighbours(topo, triangle)) if (!used.has(next) && !blocked.has(next)) frontier.add(next); };
  open(a); open(b);
  while (used.size < 28 && frontier.size && blocked.size < 24) {
    let next = -1, least = Infinity;
    for (const triangle of frontier) {
      const error = worst(fit, pointsOf(topo, [triangle]));
      if (error < least) { least = error; next = triangle; }
    }
    frontier.delete(next);
    const more = pointsOf(topo, [...used, next]);
    const tried: Fit = least <= topo.tolerance / 10 ? fit : polish(fit, more);
    if (!(worst(tried, more) <= topo.tolerance)) { blocked.add(next); continue; }
    fit = tried; points = more; used.add(next); open(next);
  }
  return points.length >= 8 ? polish(fit, points) : null;
}

/** Pairs of neighbouring facets to start from: around the click first, then the largest within reach. */
function* seedsNear(topo: Topology, start: number): Generator<[number, number]> {
  const { normals, areas } = topo, seen = new Set([start]), reached: number[] = [], tried = new Set<string>();
  let triangle = start;
  for (;;) {
    for (const next of smoothNeighbours(topo, triangle)) {
      if (!seen.has(next)) { seen.add(next); reached.push(next); }
      const key = triangle < next ? `${triangle}:${next}` : `${next}:${triangle}`;
      const a = normals[triangle], b = normals[next];
      if (tried.has(key) || !a || !b || turnOf(a, b) < MIN_TURN) continue;
      tried.add(key);
      yield [triangle, next];
    }
    if (!reached.length) return;
    let largest = 0;
    for (let i = 1; i < reached.length; i++) if (areas[reached[i]] > areas[reached[largest]]) largest = i;
    [triangle] = reached.splice(largest, 1);
  }
}

const edgeDepths = (topo: Topology, fit: Fit, triangle: number): number[] =>
  edgesOf(topo, triangle).map(({ from, to }) => depthOf(fit, topo.point(from), topo.point(to)));

/** The deepest any facet of this cylinder can run: that of the widest one there is. */
const deepest = (fit: Fit): number => fit.radius * (1 - Math.cos(MAX_TURN / 2 * (1 + EVEN)));

/** How far a triangle strays inside the cylinder it could be a facet of; -1 when it could not. */
function strayOf(topo: Topology, fit: Fit, triangle: number): number {
  const { point, normals, tolerance } = topo, normal = normals[triangle];
  const offsets = cornersOf(topo, triangle).map((v) => offset(fit, point(v)));
  if (offsets.some((o) => o > tolerance)) return -1;
  const stray = Math.max(0, ...edgeDepths(topo, fit, triangle));
  // Wider than any facet, or tipped over: a chamfer or an end that happens to have its corners here.
  if (stray > deepest(fit) || (normal && Math.abs(dot(normal, fit.axis)) > 0.5)) return -1;
  return offsets.every((o) => o >= -tolerance) || cutFacet(topo, fit, triangle) ? stray : -1;
}

/**
 * A hole cut into the finished mesh leaves corners on the facets, inside the
 * true surface. The facet is still upright, and wherever it no longer reaches
 * the surface it ends in a crease. It may be split into several triangles.
 */
function cutFacet(topo: Topology, fit: Fit, start: number): boolean {
  const { point, normals, tolerance } = topo, normal = normals[start], low = -deepest(fit);
  if (!normal || Math.abs(dot(normal, fit.axis)) > 0.15) return false;
  const facet = new Set([start]);
  for (const triangle of facet) {
    for (const { from, to, beyond } of edgesOf(topo, triangle)) {
      const a = offset(fit, point(from)), b = offset(fit, point(to));
      if (a > tolerance || a < low) return false;
      for (const next of beyond) {
        const other = normals[next];
        if (!other || turnOf(other, normal) < MIN_TURN) facet.add(next);
        else if ((a < -tolerance || b < -tolerance) && turnOf(other, normal) <= MAX_TURN) return false;
      }
    }
  }
  return true;
}

/** Triangles on the cylinder connected to `start`, each with how far it strays. */
function flood(topo: Topology, fit: Fit, start: number, foreign: ReadonlySet<number>): Map<number, number> {
  const members = new Map<number, number>(), seen = new Set([start]);
  for (const triangle of seen) {
    const stray = foreign.has(triangle) ? -1 : strayOf(topo, fit, triangle);
    if (stray < 0) continue;
    members.set(triangle, stray);
    for (const next of smoothNeighbours(topo, triangle)) seen.add(next);
  }
  return members;
}

function flatWith({ normals }: Topology, a: number, b: number): boolean {
  const n = normals[a], m = normals[b];
  return !n || !m || turnOf(n, m) < MIN_TURN;
}

/** Edges on the outline of a region. */
function* outlineOf(topo: Topology, members: ReadonlyMap<number, number>): Generator<Edge> {
  for (const triangle of members.keys()) for (const edge of edgesOf(topo, triangle)) if (!edge.beyond.some((next) => members.has(next))) yield edge;
}

/**
 * The error the mesh makes on this wall, from the longest even run of chords
 * along its outline, and the triangles whose chord there strays further. Null
 * when the outline does not settle it.
 */
function ownError(topo: Topology, fit: Fit, members: ReadonlyMap<number, number>): { error: number; foreign: number[] } | null {
  interface Chord { ends: [number, number]; triangle: number; span: number; depth: number; run: number }
  const chords: Chord[] = [], at = new Map<number, Chord[]>();
  for (const { from, to, triangle } of outlineOf(topo, members)) {
    const a = topo.point(from), b = topo.point(to), span = spanOf(fit, a, b);
    if (span * fit.radius < CLEAR * topo.tolerance) continue;
    const chord: Chord = { ends: [from, to], triangle, span, depth: depthOf(fit, a, b), run: -1 };
    chords.push(chord);
    for (const v of chord.ends) { const here = at.get(v); if (here) here.push(chord); else at.set(v, [chord]); }
  }
  // Equal widths side by side, or, round a hole, widths that change steadily:
  // no wider than the average of the two beside it.
  const beside = (chord: Chord, end: number) => at.get(chord.ends[end])!.filter((other) => other !== chord);
  const joined = (a: Chord, b: Chord): boolean => {
    const [wide, narrow] = a.span > b.span ? [a, b] : [b, a];
    if (wide.span <= narrow.span * (1 + EVEN)) return true;
    const far = wide.ends[0] === narrow.ends[0] || wide.ends[0] === narrow.ends[1] ? 1 : 0;
    return beside(wide, far).some((other) => wide.span <= (narrow.span + other.span) / 2 * (1 + EVEN));
  };
  const runs: { count: number; cover: number; depth: number }[] = [];
  for (const first of chords) {
    if (first.run >= 0) continue;
    const run = { count: 0, cover: 0, depth: 0 }, queue = [first];
    first.run = runs.length;
    for (const chord of queue) {
      run.count++; run.cover += chord.span; run.depth = Math.max(run.depth, chord.depth);
      for (const end of [0, 1]) for (const other of beside(chord, end)) if (other.run < 0 && joined(chord, other)) { other.run = runs.length; queue.push(other); }
    }
    runs.push(run);
  }
  const even = runs.filter(({ count }) => count > 1), cover = Math.max(0, ...even.map((run) => run.cover));
  if (!cover) return null;
  const main = Math.max(...even.filter((run) => run.cover >= 0.8 * cover).map(({ depth }) => depth));
  // A hole through a curved wall has no single width; a longer run a little wider is still faceting.
  const error = Math.max(main, ...even.filter(({ count, depth }) => count >= 4 && depth < 2 * main).map(({ depth }) => depth));
  const deeper = chords.filter(({ depth }) => depth > error * DEEPER);
  // Two different even runs: either could be the wall.
  if (deeper.some(({ run }) => runs[run].count > 1)) return null;
  // A single wide chord may be the odd one the exporter left round a hole.
  if (deeper.some(({ depth }) => depth < error * FLAT)) return null;
  return { error, foreign: deeper.map(({ triangle }) => triangle) };
}

/** Which way the wall faces at `at`, as near to `like` as either side of it allows. */
function facing(fit: Fit, at: Vec3, like: Vec3 | null): Vec3 {
  const out = unit(radial(fit, at).out);
  return like && dot(out, like) < 0 ? [-out[0], -out[1], -out[2]] : out;
}

/** Whether `next` could be the other half of a facet of the wall, or one that lost a corner: upright, turned no further than one, and as deep at most. */
function likeOwnFacet(topo: Topology, fit: Fit, { from, to, triangle }: Edge, next: number, error: number, step: number): boolean {
  const a = topo.point(from), b = topo.point(to), normal = topo.normals[next], own = topo.normals[triangle];
  if (Math.abs(dot(sub(b, a), fit.axis)) < fit.radius * spanOf(fit, a, b)) return false;
  if (normal && Math.abs(dot(normal, fit.axis)) > 0.02) return false;
  const turn = normal && own ? turnOf(normal, own) : 0;
  if (normal && own && turn < MIN_TURN) return true;
  if (turn > step * (1 + EVEN)) return false;
  return cornersOf(topo, next).every((v) => { const o = offset(fit, topo.point(v)); return o <= topo.tolerance && o >= -error * DEEPER; });
}

/** Which end of the wall `edge` is at, and the height of the facets it runs into there. */
function beyondEnd(topo: Topology, fit: Fit, members: ReadonlyMap<number, number>, { from, to, triangle: last }: Edge, next: number): { reach: number; onwards: number } {
  const level = (radial(fit, topo.point(from)).height + radial(fit, topo.point(to)).height) / 2, fan = new Set([next]);
  const rises = cornersOf(topo, last).map((v) => radial(fit, topo.point(v)).height - level);
  const onwards = Math.max(...rises) > -Math.min(...rises) ? -1 : 1;
  let reach = 0;
  for (const triangle of fan) {
    const corners = cornersOf(topo, triangle);
    if (!corners.includes(from) && !corners.includes(to)) continue;
    for (const v of corners) reach = Math.max(reach, onwards * (radial(fit, topo.point(v)).height - level));
    for (const other of smoothNeighbours(topo, triangle)) if (!members.has(other)) fan.add(other);
  }
  return { reach, onwards };
}

interface Region { fit: Fit; triangles: number[]; proven: boolean }

/** The region round `start` on the cylinder of `seed`, and whether it is proven to be a wall. */
function wallFrom(topo: Topology, seed: Fit, start: number): Region {
  let fit = seed, members = new Map<number, number>();
  const unproven = (region = members): Region => ({ fit, triangles: [...region.keys()], proven: false });
  for (let round = 0; round < 8; round++) {
    const next = flood(topo, fit, start, new Set());
    if (!next.size) return { fit, triangles: [], proven: false };
    const settled = next.size === members.size && [...next.keys()].every((triangle) => members.has(triangle));
    members = next;
    if (settled) break;
    fit = polish(fit, pointsOf(topo, members.keys()).filter((q) => Math.abs(offset(fit, q)) <= topo.tolerance));
  }

  // A flat ends somewhere, and there its full width is a chord of the outline.
  const foreign = new Set<number>();
  let error: number;
  for (;;) {
    const own = ownError(topo, fit, members);
    if (!own) return unproven();
    error = own.error;
    if (!own.foreign.length) break;
    const flat = new Set(own.foreign);
    for (const triangle of flat) {
      foreign.add(triangle);
      for (const next of smoothNeighbours(topo, triangle)) {
        if ((members.get(next) ?? 0) > error * DEEPER && flatWith(topo, triangle, next)) flat.add(next);
      }
    }
    const whole = members;
    members = flood(topo, fit, start, foreign);
    if (!members.size) return unproven(whole);
  }

  // Beside a hole the exporter joins corners of the outline with wider facets.
  // One with a corner in the middle of the wall is a recess filled up to it.
  const outline = [...outlineOf(topo, members)], corners = new Set(outline.flatMap(({ from, to }) => [from, to]));
  for (const [triangle, stray] of members) {
    if (stray > error * DEEPER + topo.tolerance && !cornersOf(topo, triangle).every((v) => corners.has(v))) return unproven();
  }

  const [x, y] = sideways(fit.axis), angles: number[] = [];
  let low = Infinity, high = -Infinity, scatter = 0;
  for (const q of pointsOf(topo, members.keys())) {
    const { height, out, distance } = radial(fit, q), off = Math.abs(distance - fit.radius);
    if (off <= topo.tolerance) scatter = Math.max(scatter, off);
    low = Math.min(low, height); high = Math.max(high, height);
    angles.push(Math.atan2(dot(out, y), dot(out, x)));
  }
  angles.sort((a, b) => a - b);
  const step = 2 * Math.acos(1 - error / fit.radius);
  let columns = 0, last = -Infinity, gap = angles[0] + 2 * Math.PI - angles[angles.length - 1];
  angles.forEach((angle, i) => {
    if (i) gap = Math.max(gap, angle - angles[i - 1]);
    if (angle - last > step / 2) { columns++; last = angle; }
  });
  if (columns < MIN_COLUMNS) return unproven();
  const arc = 2 * Math.PI - gap, wide = arc >= WIDE_ARC;
  // Too shallow for the file's accuracy to tell its radius, or a flat, from noise.
  if (fit.radius * (1 - Math.cos(Math.min(arc, Math.PI) / 2)) < CLEAR * topo.tolerance) return unproven();

  const curving = new Set<number>();
  for (const edge of outline) {
    const { from, to, triangle } = edge;
    for (const next of edge.beyond) {
      if (foreign.has(next)) continue;
      if (!smooth(topo.normals[triangle] ?? facing(fit, topo.point(from), topo.normals[next]), topo.normals[next])) continue;
      const off = worst(fit, pointsOf(topo, [next]));
      // A flat too wide to be a facet: it ends the wall, as one with a chord of its own does.
      if (off <= topo.tolerance && Math.max(...edgeDepths(topo, fit, next)) > error * DEEPER) continue;
      const a = topo.point(from), b = topo.point(to), rise = Math.abs(dot(sub(b, a), fit.axis)), round = fit.radius * spanOf(fit, a, b);
      // A narrow arc meets the next surface smoothly along a straight side or a
      // level end. A skew edge is that of a strip out of some other curved surface.
      if (!wide && Math.min(rise, round) > 4 * topo.tolerance + 1e-3 * Math.max(rise, round)) return unproven();
      // Placed like one of the wall's own facets, only cut short: the wall may well go on.
      if (likeOwnFacet(topo, fit, edge, next, error, step)) return unproven();
      // Whatever only curves nearly like this drifts away: it leaves by little more
      // than the region itself is off. Beside a narrow arc, an ellipse or a spline
      // may do so after a perfect fit, so there the file's own accuracy counts.
      if (off < CLEAR * (rise > round && !wide ? topo.tolerance : scatter)) return unproven();
      // Smooth across it: a barrel's middle band has the next one beside it, about as high as itself.
      if (round > 1e-3 * rise && (rise < round || !wide)) {
        const { reach, onwards } = beyondEnd(topo, fit, members, edge, next);
        if (high - low < STRAIGHT * reach) curving.add(onwards);
        if (curving.size > 1 || high - low < STRAIGHT / 2 * reach) return unproven();
      }
    }
  }
  return { fit, triangles: [...members.keys()], proven: true };
}

/** The same wall reads the same whichever facet was clicked. */
function describe(topo: Topology, { fit, triangles }: Region): CylinderPick {
  const [x, y, z] = fit.axis;
  const lead = Math.abs(z) > 1e-6 ? z : Math.abs(y) > 1e-6 ? y : x;
  const axisDir: Vec3 = lead < 0 ? [-x, -y, -z] : fit.axis;
  let low = Infinity, high = -Infinity;
  for (const q of pointsOf(topo, triangles)) { const { height } = radial(fit, q); low = Math.min(low, height); high = Math.max(high, height); }
  return {
    surface: { kind: 'cylinder', axisPoint: along(fit.origin, fit.axis, (low + high) / 2), axisDir, radius: fit.radius },
    triangles: triangles.sort((a, b) => a - b),
  };
}

/** The cylindrical wall under a click on `triangle`, or null when the mesh does not prove that there is one. */
export function pickCylinder(mesh: MeshData, triangle: number): CylinderPick | null {
  if (!(Number.isInteger(triangle) && triangle >= 0 && triangle * 3 < mesh.triVerts.length)) throw new Error('Invalid face index');
  const topo = topologyOf(mesh);
  // Any other start on a region already turned down would only find it again.
  const refused = new Set<number>();
  let tries = 0;
  for (const [a, b] of seedsNear(topo, triangle)) {
    if (refused.has(a) && refused.has(b)) continue;
    if (++tries > MAX_SEEDS) break;
    const fit = fitSeed(topo, a, b), region = fit && wallFrom(topo, fit, triangle);
    if (region?.proven) return describe(topo, region);
    for (const member of region?.triangles ?? []) refused.add(member);
  }
  return null;
}
