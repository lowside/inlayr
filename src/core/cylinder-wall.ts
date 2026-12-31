import type { Vec2 } from 'manifold-3d';
import type { Vec3 } from './geometry';
import type { MeshData } from './mesh';

/** A fitted curved surface: what picking hands to wrapping. Lengths are millimetres; `axisDir` is a unit vector of either sign. */
export interface CylinderSurface {
  kind: 'cylinder';
  axisPoint: Vec3;
  axisDir: Vec3;
  radius: number;
}

/** A line along the wall where the flat drawing folds. */
export interface FoldLine {
  /** Position on the drawing's X axis. */
  x: number;
  /** The line's point at drawing Y = 0. */
  base: Vec3;
  /** World displacement per millimetre of height off the wall. */
  lift: Vec3;
}

/** One cylinder wall unrolled into drawing millimetres: X runs round the part, Y along it. */
export interface CylinderWall {
  /** World direction of drawing +Y. */
  up: Vec3;
  /** Drawing length of a full turn. */
  period: number;
  /** One full turn of fold lines, ascending; the last repeats the first, one `period` on. */
  folds: FoldLine[];
  /** Shortest distance from the axis to a strip between two folds. */
  apothem: number;
  /** How far the wall's vertices may sit off the fitted radius. */
  tolerance: number;
  /**
   * True when the folds are the model's own facet edges, so sizes and depths
   * hold on the printed skin. Otherwise they hold on the fitted cylinder, and
   * the facets lie up to their own chord error inside it.
   */
  exact: boolean;
  /** The wall's triangles on the drawing, wound as seen from outside. */
  region: Vec2[][];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scaled = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const unit = (a: Vec3): Vec3 => scaled(a, 1 / Math.hypot(...a));

const TURN = 2 * Math.PI;
/** Widest facet still read as part of a round wall: an eight-sided cylinder. */
const WIDEST_FACET = TURN / 8 + 1e-6;
/** Chord error, in millimetres, of the even strips used when a wall's facets do not line up. */
const STRIP_ERROR = 0.005;
/** Sine of the tilt a facet may have along the axis; slivers beside a hole need some. */
const AXIAL_TILT = 0.12;

/** The angle equivalent to `a` nearest `to`. */
const near = (a: number, to: number): number => a - Math.round((a - to) / TURN) * TURN;

interface Facet { angles: number[]; radii: number[]; heights: number[]; mid: number; normal: Vec3 | null }

/**
 * Unrolls the wall that `picked` belongs to. The picked facet's middle lands at
 * X = 0 and the middle of the wall's length at Y = 0.
 *
 * Strips follow the model's own facets when those run edge to edge along the
 * axis, as most meshes do. A CAD wall with a hole in it often does not, and gets
 * fine even strips instead.
 */
export function unrollCylinder(mesh: MeshData, surface: CylinderSurface, picked: number): CylinderWall {
  const { radius, axisPoint } = surface;
  if (!(radius > 0) || !Number.isFinite(radius)) throw new Error('Cylinder radius must be a positive number');
  if (!Number.isInteger(picked) || picked < 0 || picked * 3 >= mesh.triVerts.length) throw new Error('Invalid face index');
  const tolerance = Math.max(3e-3, radius * 1e-4);
  const axis = unit(surface.axisDir);
  // Drawing up is world up where there is one, whichever way the fit's axis points.
  const up = scaled(axis, Math.sign([axis[2], axis[1], axis[0]].find((c) => Math.abs(c) > 1e-6)!));

  const p = mesh.vertProperties, t = mesh.triVerts;
  const corner = (i: number, j: number): Vec3 => { const v = t[i * 3 + j] * 3; return [p[v], p[v + 1], p[v + 2]]; };
  const radial = (q: Vec3): Vec3 => { const d = sub(q, axisPoint); return along(d, up, -dot(d, up)); };

  const pickedCentre = scaled(along(along(corner(picked, 0), corner(picked, 1), 1), corner(picked, 2), 1), 1 / 3);
  let e1 = unit(radial(pickedCentre)), e2 = cross(up, e1);
  if (!e1.every(Number.isFinite)) throw new Error('That triangle is not on the cylinder');

  const measure = (i: number): Facet => {
    const q = [corner(i, 0), corner(i, 1), corner(i, 2)], out = q.map(radial);
    const angle = (d: Vec3): number => Math.atan2(dot(d, e2), dot(d, e1));
    const middle = angle(along(along(out[0], out[1], 1), out[2], 1));
    const angles = out.map((d) => near(angle(d), middle));
    const n = cross(sub(q[1], q[0]), sub(q[2], q[0]));
    return {
      angles, radii: out.map((d) => Math.hypot(...d)), heights: q.map((c) => dot(sub(c, axisPoint), up)),
      mid: (Math.min(...angles) + Math.max(...angles)) / 2, normal: Math.hypot(...n) > 1e-12 ? unit(n) : null,
    };
  };
  const outward = (f: Facet): number => f.normal ? dot(f.normal, along(scaled(e1, Math.cos(f.mid)), e2, Math.sin(f.mid))) : 1;
  const span = (f: Facet): number => Math.max(...f.angles) - Math.min(...f.angles);
  const onSurface = (f: Facet): boolean => f.radii.every((r) => Math.abs(r - radius) < tolerance);

  const pickedFacet = measure(picked);
  if (pickedFacet.normal && outward(pickedFacet) < -0.5) throw new Error('Wrapping works on the outside of a cylinder only');
  // Turn the frame so angle 0 is the picked facet's middle: both its triangles
  // then give the same origin.
  [e1, e2] = [along(scaled(e1, Math.cos(pickedFacet.mid)), e2, Math.sin(pickedFacet.mid)), along(scaled(e2, Math.cos(pickedFacet.mid)), e1, -Math.sin(pickedFacet.mid))];

  // A corner that another feature cut into the wall can sit on a facet, inside
  // the circle by up to that facet's chord error.
  const deepest = radius * (1 - Math.cos(WIDEST_FACET / 2)) + tolerance;
  const candidates = new Map<number, Facet>();
  let chord = 0;
  const vertices = p.length / 3, close = new Uint8Array(vertices);
  for (let v = 0; v < vertices; v++) {
    const r = Math.hypot(...radial([p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]));
    if (r <= radius + tolerance && r >= radius - deepest) close[v] = 1;
  }
  for (let i = 0; i < t.length / 3; i++) {
    if (!close[t[i * 3]] || !close[t[i * 3 + 1]] || !close[t[i * 3 + 2]]) continue;
    const facet = measure(i);
    if (span(facet) > WIDEST_FACET || outward(facet) < 0.5) continue;
    candidates.set(i, facet);
    if (facet.normal && onSurface(facet)) chord = Math.max(chord, radius * (1 - Math.cos(span(facet) / 2)));
  }
  for (const [i, facet] of candidates) {
    if (!facet.normal || onSurface(facet)) continue;
    if (Math.abs(dot(facet.normal, up)) > AXIAL_TILT || facet.radii.some((r) => r < radius - chord - tolerance)) candidates.delete(i);
  }

  // Zero-area triangles carry the flood across but are not part of the wall.
  const edges = new Map<number, number[]>();
  const edge = (i: number, j: number): number => { const a = t[i * 3 + j], b = t[i * 3 + (j + 1) % 3]; return Math.min(a, b) * vertices + Math.max(a, b); };
  for (const i of candidates.keys()) for (let j = 0; j < 3; j++) {
    const list = edges.get(edge(i, j));
    if (list) list.push(i); else edges.set(edge(i, j), [i]);
  }
  if (!candidates.get(picked)?.normal) throw new Error('That triangle is not on the cylinder');
  const seen = new Set([picked]), flood = [picked];
  for (const i of flood) for (let j = 0; j < 3; j++) for (const other of edges.get(edge(i, j))!) {
    if (!seen.has(other)) { seen.add(other); flood.push(other); }
  }
  const wall = flood.filter((i) => candidates.get(i)!.normal);
  const facets = wall.map((i) => candidates.get(i)!);

  // Facet edges: axial, on the circle, and not inside one flat facet.
  const found: number[] = [];
  for (const i of wall) for (let j = 0; j < 3; j++) {
    const f = candidates.get(i)!, k = (j + 1) % 3;
    if (Math.abs(f.radii[j] - radius) > tolerance || Math.abs(f.radii[k] - radius) > tolerance) continue;
    const drift = Math.abs(f.angles[j] - f.angles[k]) * radius, length = Math.abs(f.heights[j] - f.heights[k]);
    if (drift > tolerance || length < 10 * tolerance) continue;
    const flat = edges.get(edge(i, j))!.some((o) => { const n = candidates.get(o)!.normal; return o !== i && n && dot(n, f.normal!) > 1 - 1e-7; });
    if (!flat) found.push((f.angles[j] + f.angles[k]) / 2);
  }
  const own = foldAngles(found, radius, tolerance);
  const exact = own.length > 0 && facets.every((f) => liesOnStrip(f, own, radius, tolerance));
  const angles = exact ? own : evenly(0, TURN, radius);

  const count = angles.length, next = (k: number): number => k + 1 < count ? angles[k + 1] : angles[0] + TURN;
  const half = angles.map((a, k) => (next(k) - a) / 2);
  const xs = [0];
  for (let k = 0; k < count; k++) xs.push(xs[k] + 2 * radius * Math.sin(half[k]));
  const period = xs[count];
  /** A point's X, measured along the flat strip it is on. */
  const unroll = (a: number): number => {
    const turn = Math.floor((a - angles[0]) / TURN), at = a - turn * TURN;
    let k = count - 1;
    while (k > 0 && angles[k] > at) k--;
    return turn * period + xs[k] + radius * (Math.sin(half[k]) + Math.cos(half[k]) * Math.tan(at - angles[k] - half[k]));
  };
  const zeroX = unroll(0);
  let low = Infinity, high = -Infinity;
  for (const f of facets) for (const h of f.heights) { low = Math.min(low, h); high = Math.max(high, h); }
  const zeroY = (low + high) / 2, centre = along(axisPoint, up, zeroY);

  const folds = xs.map((x, k): FoldLine => {
    const i = k % count, dir = along(scaled(e1, Math.cos(angles[i])), e2, Math.sin(angles[i]));
    // Radial, so neighbouring strips can never cross above the axis however uneven
    // they are, and long enough that height is exact between equal facets.
    const lift = 2 / (Math.cos(half[(i + count - 1) % count]) + Math.cos(half[i]));
    return { x: x - zeroX, base: along(centre, dir, radius), lift: scaled(dir, lift) };
  });
  return {
    up, period, folds, tolerance, exact,
    apothem: radius * Math.cos(Math.max(...half)),
    region: facets.map((f) => f.angles.map((a, j): Vec2 => [unroll(a) - zeroX, f.heights[j] - zeroY])),
  };
}

/** Sorted angles in [0, 2π) without repeats, with any stretch the wall does not cover filled evenly. */
function foldAngles(found: number[], radius: number, tolerance: number): number[] {
  const sorted = found.map((a) => a - Math.floor(a / TURN) * TURN).sort((a, b) => a - b);
  const angles = sorted.filter((a, i) => i === 0 || (a - sorted[i - 1]) * radius > tolerance);
  if (angles.length > 1 && (angles[0] + TURN - angles[angles.length - 1]) * radius <= tolerance) angles.pop();
  return angles.flatMap((a, k) => {
    const gap = (k + 1 < angles.length ? angles[k + 1] : angles[0] + TURN) - a;
    return gap > WIDEST_FACET ? evenly(a, gap, radius) : [a];
  });
}

/** Strip starts across `width` radians, fine enough to follow the circle within STRIP_ERROR. */
function evenly(from: number, width: number, radius: number): number[] {
  const count = Math.max(8, Math.ceil(width / (2 * Math.acos(1 - Math.min(0.05, STRIP_ERROR / radius)))));
  return Array.from({ length: count }, (_, k) => from + k * width / count);
}

/** True when a facet lies flat on the one strip between two neighbouring fold angles. */
function liesOnStrip(facet: Facet, angles: number[], radius: number, tolerance: number): boolean {
  const at = facet.mid - Math.floor((facet.mid - angles[0]) / TURN) * TURN;
  let k = angles.length - 1;
  while (k > 0 && angles[k] > at) k--;
  const half = ((k + 1 < angles.length ? angles[k + 1] : angles[0] + TURN) - angles[k]) / 2, middle = angles[k] + half;
  return facet.angles.every((a, j) => {
    const off = a + at - facet.mid - middle;
    return Math.abs(off) * radius <= half * radius + tolerance
      && Math.abs(facet.radii[j] * Math.cos(off) - radius * Math.cos(half)) <= tolerance;
  });
}
