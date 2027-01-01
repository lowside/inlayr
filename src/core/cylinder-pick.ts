/**
 * What a click on the model lands on: a round wall, a flat face, or a curved
 * strip too narrow to use — spec 0052.
 *
 * A CAD export keeps every corner of a wall on the true cylinder; only the
 * facets between them are flat. So a wall is the connected set of triangles
 * whose corners lie on one cylinder. Flat strips milled into the wall have their
 * corners there too, and belong to it.
 */
import type { RoundWall } from './cylinder-wall';
import type { Vec3 } from './geometry';
import type { MeshData } from './mesh';

export type WallAnswer =
  | { kind: 'round' } & RoundWall
  /** Add the flat face `selectFace` gives. */
  | { kind: 'flat' }
  | { kind: 'refused' };

/**
 * The rule `pickWall` follows, which a project saves beside each face's triangle.
 * Raise it when a wall it finds would change, and keep the old rule for old files.
 */
export const WALL_PICKER = 1;

/** Facets of one curved surface never turn by more than this. CAD exports turn 28.65 degrees at most, and a polygon with 12 sides 30. */
const MAX_TURN = 29 * Math.PI / 180, SMOOTH = Math.cos(MAX_TURN);
/** Facets turning less than this say nothing about where an axis is. */
const MIN_TURN = 5e-3;
/** How far a file's facets may vary in width. */
const EVEN = 0.05;
/** In tolerances: a triangle thinner than this may face any way. */
const NEEDLE = 10;
/** Fits tried, pairs looked at in vain, and triangles visited for pairs, before giving up. */
const MAX_FITS = 12, MAX_IDLE = 1500, MAX_REACH = 3000;
/** Millimetres a corner may be off in the second pass, for files less exact than they look. */
const SLACK = 0.01;
/** The second pass runs when the first found no more of the way round than this. */
const ENOUGH_ARC = Math.PI / 6;
/** The share of the smooth surface round the click that a wall reaching no further round than that must hold: a few facets of a cone fit a tilted cylinder. */
const EXPLAINS = 0.85;
/** Strips facing different ways that a wall must have. Three prove nothing: a flat and the facet on each side of it often fit a cylinder. */
const STRIPS = 4;
/** Millimetres along and round that a wall must measure. */
const SMALLEST = 5;
/** A flat this wide, in millimetres, and this many times as wide as the middle facet of its wall, is a face of its own. */
const WIDE = 5, WIDER = 2;
/** A piece narrower than this, in millimetres, is a strip of a curved surface unless it is this many times as large as what it runs into. */
const NARROW = 3, LARGER = 4;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3): number => Math.sqrt(dot(a, a)); // Much faster than Math.hypot, and a click asks for millions.
const unit = (a: Vec3): Vec3 => { const l = length(a); return [a[0] / l, a[1] / l, a[2] / l]; };
const turnOf = (a: Vec3, b: Vec3): number => Math.atan2(length(cross(a, b)), dot(a, b));

/** The answer for a click on `triangle`. */
export function pickWall(mesh: MeshData, triangle: number): WallAnswer {
  if (!(Number.isInteger(triangle) && triangle >= 0 && triangle * 3 < mesh.triVerts.length)) throw new Error('Invalid face index');
  const topo = topologyOf(mesh), wall = findWall(topo, triangle);
  if (wall) {
    if (onWideFlat(topo, wall, triangle)) return { kind: 'flat' };
    const { origin, axis, radius } = wall.fit;
    const round: RoundWall = {
      surface: { kind: 'cylinder', axisPoint: origin, axisDir: axis, radius },
      // Rounding can leave a sliver facing any way. One that does not face out cannot be laid out, and is too thin to see.
      triangles: [...wall.members].filter((t) => outward(topo, wall.fit, t) > 0.7).sort((a, b) => a - b),
    };
    // `unrollCylinder` allows wider facets than `liesOn` does, so a wall it cannot lay out is one whose clicked sliver was left off.
    if (round.triangles.includes(triangle)) return { kind: 'round', ...round };
  }
  return { kind: onNarrowStrip(topo, triangle) ? 'refused' : 'flat' };
}

interface Topology {
  point(vertex: number): Vec3;
  tris: Uint32Array;
  /** Null for a needle too thin to tell which way it faces. */
  normals: (Vec3 | null)[];
  areas: Float64Array;
  /** Per triangle edge, the next triangle edge between the same two corners; itself when there is no other. */
  ring: Int32Array;
  /** How far a corner may sit from the surface it was exported from. */
  tolerance: number;
  /** How far a corner of a flat face may sit off its plane, as in `selectFace`. */
  flatness: number;
}

const topologies = new WeakMap<MeshData, Topology>();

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
    const n = cross(ab, ac), longest = Math.max(length(ab), length(ac), length(sub(ab, ac)));
    areas[i] = length(n) / 2;
    normals.push(areas[i] * 2 > NEEDLE * tolerance * longest ? unit(n) : null);
    for (let j = i * 3; j < i * 3 + 3; j++) {
      const x = tris[j], y = tris[j % 3 === 2 ? j - 2 : j + 1];
      const key = x < y ? x * vertexCount + y : y * vertexCount + x, other = edges.get(key);
      ring[j] = j;
      if (other === undefined) edges.set(key, j);
      else { ring[j] = ring[other]; ring[other] = j; }
    }
  }
  const topo = { point, tris, normals, areas, ring, tolerance, flatness: scale * 1e-5 };
  topologies.set(mesh, topo);
  return topo;
}

/** Some programs write 6 digits, or a few decimals. The step between the numbers they can write, or 0 when they wrote all. */
function writtenStep(coordinates: Float32Array, scale: number): number {
  const values = new Set<number>(), stride = Math.ceil(coordinates.length / 6000);
  for (let i = 0; i < coordinates.length; i += stride) values.add(coordinates[i]);
  const survive = (write: (value: number) => string): boolean => {
    let kept = 0;
    for (const value of values) if (Math.fround(Number(write(value))) === value) kept++;
    return kept > values.size * 0.9;
  };
  if (survive((value) => value.toFixed(3))) return 1e-3;
  return survive((value) => value.toPrecision(6)) ? 10 ** (Math.floor(Math.log10(scale)) - 5) : 0;
}

const cornersOf = ({ tris }: Topology, triangle: number): number[] => [tris[triangle * 3], tris[triangle * 3 + 1], tris[triangle * 3 + 2]];

function pointsOf(topo: Topology, triangles: Iterable<number>): Vec3[] {
  const seen = new Set<number>();
  for (const triangle of triangles) for (const v of cornersOf(topo, triangle)) seen.add(v);
  return Array.from(seen, topo.point);
}

/** The triangles across one edge, which run along it the other way: none where the mesh is open, several where parts touch. */
function across({ tris, ring }: Topology, edge: number): number[] {
  const out: number[] = [];
  for (let other = ring[edge]; other !== edge; other = ring[other]) if (tris[other] !== tris[edge]) out.push(Math.floor(other / 3));
  return out;
}

function neighbours(topo: Topology, triangle: number): number[] {
  const first = triangle * 3;
  return [...across(topo, first), ...across(topo, first + 1), ...across(topo, first + 2)];
}

/** The neighbours the surface carries on to without a crease. A needle does not say. */
function smoothNeighbours(topo: Topology, triangle: number): number[] {
  const own = topo.normals[triangle];
  return neighbours(topo, triangle).filter((next) => {
    const other = topo.normals[next];
    return !own || !other || dot(own, other) >= SMOOTH;
  });
}

interface Fit { origin: Vec3; axis: Vec3; radius: number }

/** From the axis out to a point. */
function radial(fit: Fit, q: Vec3): { height: number; out: Vec3; distance: number } {
  const d = sub(q, fit.origin), height = dot(d, fit.axis), out = along(d, fit.axis, -height);
  return { height, out, distance: length(out) };
}
const offset = (fit: Fit, q: Vec3): number => radial(fit, q).distance - fit.radius;
/** The cosine between the way a triangle faces and straight out from the axis; 1 for one without area. */
function outward(topo: Topology, fit: Fit, triangle: number): number {
  const [a, b, c] = cornersOf(topo, triangle).map(topo.point), ab = sub(b, a), ac = sub(c, a);
  const n = cross(ab, ac), { out } = radial(fit, along(along(a, ab, 1 / 3), ac, 1 / 3));
  return length(n) ? dot(n, out) / (length(n) * length(out)) : 1;
}
const worst = (fit: Fit, points: Vec3[]): number => points.reduce((most, q) => Math.max(most, Math.abs(offset(fit, q))), 0);

/** Two directions square to `axis` and to each other. */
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

/** Pairs of neighbouring facets to start from: around the click first, then the largest within reach. */
function* seedsNear(topo: Topology, start: number): Generator<[number, number]> {
  const { normals, areas } = topo, seen = new Set([start]), reached: number[] = [], tried = new Set<number>();
  let triangle = start;
  for (let visits = 0; visits < MAX_REACH; visits++) {
    for (const next of smoothNeighbours(topo, triangle)) {
      if (!seen.has(next)) { seen.add(next); reached.push(next); }
      const key = Math.min(triangle, next) * areas.length + Math.max(triangle, next);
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
  const open = (triangle: number): void => { for (const next of smoothNeighbours(topo, triangle)) if (!used.has(next) && !blocked.has(next)) frontier.add(next); };
  open(a); open(b);
  while (used.size < 28 && frontier.size && blocked.size < 24) {
    let next = -1, least = Infinity;
    for (const triangle of frontier) {
      const error = worst(fit, pointsOf(topo, [triangle]));
      if (error < least) { least = error; next = triangle; }
    }
    frontier.delete(next);
    const more = pointsOf(topo, [...used, next]);
    const tried = least <= topo.tolerance / 10 ? fit : polish(fit, more);
    if (!(worst(tried, more) <= topo.tolerance)) { blocked.add(next); continue; }
    fit = tried; points = more; used.add(next); open(next);
  }
  return points.length >= 8 ? polish(fit, points) : null;
}

/** The deepest any facet of this cylinder can run inside it: that of the widest one there is. */
const deepest = (fit: Fit): number => fit.radius * (1 - Math.cos(MAX_TURN / 2 * (1 + EVEN)));

/** How near the axis the straight line between two points runs, both given from the axis out. */
function nearest(p: Vec3, q: Vec3): number {
  const d = sub(q, p), l = dot(d, d);
  return length(along(p, d, l > 0 ? Math.max(0, Math.min(1, -dot(p, d) / l)) : 0));
}

/** Whether a triangle could be a facet of the cylinder, or a flat no wider than the widest facet. */
function liesOn(topo: Topology, fit: Fit, triangle: number): boolean {
  const { tolerance, tris, normals } = topo, normal = normals[triangle], { radius } = fit;
  const a = radial(fit, topo.point(tris[triangle * 3])), b = radial(fit, topo.point(tris[triangle * 3 + 1])), c = radial(fit, topo.point(tris[triangle * 3 + 2]));
  if (Math.max(a.distance, b.distance, c.distance) - radius > tolerance) return false;
  // Tipped over, or wider than any facet: a chamfer or an end that happens to have its corners here.
  if (normal && Math.abs(dot(normal, fit.axis)) > 0.5) return false;
  if (radius - Math.min(nearest(a.out, b.out), nearest(b.out, c.out), nearest(c.out, a.out)) > deepest(fit)) return false;
  return Math.min(a.distance, b.distance, c.distance) - radius >= -tolerance || cutFacet(topo, fit, triangle);
}

/**
 * A hole cut into the finished mesh leaves corners on the facets, inside the
 * true surface. The facet is still upright, and wherever it no longer reaches
 * the surface it ends in a crease. It may be split into several triangles.
 */
function cutFacet(topo: Topology, fit: Fit, start: number): boolean {
  const { normals, tolerance } = topo, normal = normals[start], low = -deepest(fit);
  if (!normal || Math.abs(dot(normal, fit.axis)) > 0.15) return false;
  const facet = new Set([start]);
  for (const triangle of facet) {
    const offsets = cornersOf(topo, triangle).map((v) => offset(fit, topo.point(v)));
    if (offsets.some((o) => o > tolerance || o < low)) return false;
    for (let j = 0; j < 3; j++) for (const next of across(topo, triangle * 3 + j)) {
      const other = normals[next];
      if (!other || turnOf(other, normal) < MIN_TURN) facet.add(next);
      else if (Math.min(offsets[j], offsets[(j + 1) % 3]) < -tolerance && turnOf(other, normal) <= MAX_TURN) return false;
    }
  }
  return true;
}

/** Triangles on the cylinder connected to `start`. */
function flood(topo: Topology, fit: Fit, start: number, cap: number): Set<number> {
  const members = new Set<number>(), seen = new Set([start]);
  for (const triangle of seen) {
    if (!liesOn(topo, fit, triangle)) continue;
    members.add(triangle);
    if (members.size >= cap) break;
    for (const next of smoothNeighbours(topo, triangle)) seen.add(next);
  }
  return members;
}

/** Everything on the cylinder of `seed`, refitted to more and more of it. */
function gather(topo: Topology, seed: Fit, start: number): { fit: Fit; members: Set<number> } {
  let fit = seed, members = new Set<number>();
  for (const cap of [2000, 50000, Infinity]) {
    for (let round = 0; round < 4; round++) {
      const next = flood(topo, fit, start, cap), same = next.size === members.size;
      members = next;
      if (!next.size || same) break;
      const all = [...members], step = Math.ceil(all.length / 4000);
      const sample = pointsOf(topo, step > 1 ? all.filter((_, i) => i % step === 0) : all);
      const better = polish(fit, sample.filter((q) => Math.abs(offset(fit, q)) <= topo.tolerance));
      const moved = Math.abs(better.radius - fit.radius) + length(sub(better.axis, fit.axis)) * fit.radius;
      fit = better;
      if (moved < topo.tolerance / 100) break;
    }
    if (members.size < cap) break;
  }
  return { fit, members };
}

interface Wall { fit: Fit; members: Set<number> }

const areaOf = ({ areas }: Topology, triangles: Iterable<number>): number => { let sum = 0; for (const t of triangles) sum += areas[t]; return sum; };

/** The outside of a round wall through the click: first at the file's own precision, then, if that found only a sliver, a little looser. */
function findWall(topo: Topology, start: number): Wall | null {
  let found = largestThrough(topo, start), arc = found ? arcOf(topo, found) : 0;
  if (arc <= ENOUGH_ARC) {
    const loose = largestThrough({ ...topo, tolerance: Math.max(topo.tolerance, SLACK) }, start);
    if (loose && !(found && areaOf(topo, loose.members) <= areaOf(topo, found.members))) {
      found = loose;
      arc = arcOf(topo, loose);
    }
    if (found && explains(topo, found, start) < EXPLAINS) return null;
  }
  if (!found || arc * found.fit.radius < SMALLEST) return null;
  let low = Infinity, high = -Infinity;
  for (const q of pointsOf(topo, found.members)) { const { height } = radial(found.fit, q); low = Math.min(low, height); high = Math.max(high, height); }
  if (high - low < SMALLEST) return null;
  return topo.normals[start] && outward(topo, found.fit, start) < 0 ? null : found;
}

/** Radians a facet may lean from a wall, or face past it, and still look like more of the same wall. */
const LEAN = 3 * Math.PI / 180;

/**
 * Whether the face the maker sees carries on well past the wall `pickWall` gave.
 * A few facets of a slight cone or a barrel lie on a cylinder to within `SLACK`,
 * so the wall stops partway with no edge there to see. True when more than half
 * as much again runs on from it without a crease, facing out as the wall does.
 */
export function stopsShort(mesh: MeshData, { surface, triangles }: RoundWall): boolean {
  const topo = topologyOf(mesh), fit: Fit = { origin: surface.axisPoint, axis: surface.axisDir, radius: surface.radius };
  const seen = new Set(triangles), enough = areaOf(topo, triangles) / 2;
  let beyond = 0;
  for (const triangle of seen) for (const next of smoothNeighbours(topo, triangle)) {
    const normal = topo.normals[next];
    if (seen.has(next) || !normal || Math.abs(dot(normal, fit.axis)) > Math.sin(LEAN)) continue;
    // Measured to the middle of its corners' angles: a facet of a wall faces straight out there, a flat running off a round end does not.
    const turns = cornersOf(topo, next).map((v) => {
      const { out } = radial(fit, topo.point(v));
      return Math.atan2(dot(cross(normal, out), fit.axis), dot(normal, out));
    });
    if (Math.abs(Math.min(...turns) + Math.max(...turns)) / 2 > LEAN) continue;
    seen.add(next);
    beyond += topo.areas[next];
    if (beyond > enough) return true;
  }
  return false;
}

/** Whether two triangles of one wall lie in the same flat, joined or not: the outside of a cylinder faces each way only once. */
const sameWay = (a: Vec3, b: Vec3): boolean => dot(a, b) >= 1 - 1e-6;

/** Whether over half the area lies in one flat, as the side of a box with rounded edges does. */
function mostlyFlat({ normals, areas }: Topology, members: ReadonlySet<number>, area: number): boolean {
  let flat: Vec3 = [0, 0, 0], lead = 0, sum = 0;
  // A vote by area: a flat with over half of it always comes out in front.
  for (const t of members) {
    const normal = normals[t];
    if (!normal) continue;
    if (sameWay(flat, normal)) lead += areas[t];
    else if (lead >= areas[t]) lead -= areas[t];
    else { flat = normal; lead = areas[t] - lead; }
  }
  for (const t of members) if (normals[t] && sameWay(flat, normals[t])) sum += areas[t];
  return sum > area / 2;
}

function fewStrips({ normals }: Topology, members: ReadonlySet<number>): boolean {
  const ways: Vec3[] = [];
  for (const t of members) {
    const normal = normals[t];
    if (normal && !ways.some((way) => sameWay(way, normal)) && ways.push(normal) === STRIPS) return false;
  }
  return true;
}

/** The biggest cylinder through the click that has enough strips and is not mostly one flat. */
function largestThrough(topo: Topology, start: number): Wall | null {
  let best: Wall | null = null, most = 0, fits = 0, idle = 0;
  const seen = new Set<number>();
  for (const [a, b] of seedsNear(topo, start)) {
    if (seen.has(a) && seen.has(b)) { if (++idle > MAX_IDLE) break; continue; }
    if (++fits > MAX_FITS) break;
    const seed = fitSeed(topo, a, b);
    if (!seed) continue;
    const { fit, members } = gather(topo, seed, start), area = areaOf(topo, members);
    if (!members.has(start)) continue;
    for (const t of members) seen.add(t);
    if (area <= most || fewStrips(topo, members) || mostlyFlat(topo, members, area)) continue;
    most = area;
    best = { fit, members };
  }
  return best;
}

/** How far round a wall reaches, in radians. */
function arcOf(topo: Topology, { fit, members }: Wall): number {
  const [x, y] = sideways(fit.axis);
  const angles = pointsOf(topo, members).map((q) => { const { out } = radial(fit, q); return Math.atan2(dot(out, y), dot(out, x)); }).sort((a, b) => a - b);
  let gap = angles[0] + 2 * Math.PI - angles[angles.length - 1];
  for (let i = 1; i < angles.length; i++) gap = Math.max(gap, angles[i] - angles[i - 1]);
  return 2 * Math.PI - gap;
}

/** How much of the smooth surface within half a radius of the click is on the wall. */
function explains(topo: Topology, { fit, members }: Wall, start: number): number {
  const at = topo.point(topo.tris[start * 3]), reach = fit.radius / 2, seen = new Set([start]);
  let all = 0, mine = 0;
  for (const t of seen) {
    if (t !== start && cornersOf(topo, t).every((v) => length(sub(topo.point(v), at)) > reach)) continue;
    all += topo.areas[t];
    if (members.has(t)) mine += topo.areas[t];
    for (const next of smoothNeighbours(topo, t)) seen.add(next);
  }
  return mine / all;
}

/** The flat piece round `start`, by the same rule as `selectFace`. On a wall, whose triangles `within` lists, facing the same way is enough. */
function flatPiece(topo: Topology, start: number, within?: ReadonlySet<number>): Set<number> {
  const normal = topo.normals[start]!, origin = topo.point(topo.tris[start * 3]), piece = new Set([start]);
  for (const t of piece) for (const next of neighbours(topo, t)) {
    const other = topo.normals[next];
    if (piece.has(next) || !other || within && !within.has(next) || !sameWay(other, normal)) continue;
    if (within || cornersOf(topo, next).every((v) => Math.abs(dot(sub(topo.point(v), origin), normal)) <= topo.flatness)) piece.add(next);
  }
  return piece;
}

function facetsOf(topo: Topology, members: ReadonlySet<number>): Set<number>[] {
  const facets: Set<number>[] = [], done = new Set<number>();
  for (const t of members) {
    if (done.has(t) || !topo.normals[t]) continue;
    const facet = flatPiece(topo, t, members);
    for (const own of facet) done.add(own);
    facets.push(facet);
  }
  return facets;
}

/** Whether the click is on a flat of the wall that a maker would see as a face of its own, such as a grip flat on a knob. */
function onWideFlat(topo: Topology, { fit, members }: Wall, start: number): boolean {
  const widthOf = (facet: Set<number>): number => {
    const round = unit(cross(fit.axis, topo.normals[facet.values().next().value!]!));
    let low = Infinity, high = -Infinity;
    for (const q of pointsOf(topo, facet)) { const at = dot(q, round); low = Math.min(low, at); high = Math.max(high, at); }
    return high - low;
  };
  const width = topo.normals[start] ? widthOf(flatPiece(topo, start, members)) : 0;
  if (width < WIDE) return false;
  const widths = facetsOf(topo, members).map(widthOf).sort((a, b) => a - b), half = widths.length / 2;
  return width > WIDER * (widths[Math.ceil(half) - 1] + widths[Math.floor(half)]) / 2;
}

/** Whether the click is on a thin strip of some other curved surface. */
function onNarrowStrip(topo: Topology, start: number): boolean {
  const normal = topo.normals[start];
  if (!normal) return false;
  const piece = flatPiece(topo, start), beside = new Set<number>();
  for (const t of piece) for (const next of smoothNeighbours(topo, t)) if (!piece.has(next) && topo.normals[next]) beside.add(next);
  if (!beside.size || narrowest(pointsOf(topo, piece), normal) >= NARROW) return false;
  const area = areaOf(topo, piece), done = new Set<number>();
  for (const t of beside) {
    if (done.has(t)) continue;
    const other = flatPiece(topo, t);
    if (area <= LARGER * areaOf(topo, other)) return true;
    for (const own of other) done.add(own);
  }
  return false;
}

/** The narrowest gap between two parallel lines that a flat piece fits through. */
function narrowest(points: Vec3[], normal: Vec3): number {
  const [x, y] = sideways(normal);
  const flat = points.map((q) => [dot(q, x), dot(q, y)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const side = (a: number[], b: number[], c: number[]): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const chain = (list: number[][]): number[][] => {
    const out: number[][] = [];
    for (const q of list) {
      while (out.length > 1 && side(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  const hull = [...chain(flat), ...chain(flat.reverse())];
  let least = Infinity;
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length], across = Math.hypot(b[0] - a[0], b[1] - a[1]);
    least = Math.min(least, Math.max(...hull.map((q) => side(a, b, q))) / across);
  });
  return least;
}
