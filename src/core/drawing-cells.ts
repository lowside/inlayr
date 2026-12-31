import type { Vec2 } from 'manifold-3d';

/** Points closer than this, in millimetres, are one point; it is far above the 2D kernel's own rounding. */
export const SNAP = 1e-6;
/** Side of a lookup square. Only its order of magnitude matters. */
const SQUARE = 1e-2;

export interface SharedOutlines {
  points: Vec2[];
  /** For a point on the seam's right side its copy on the left, for any other point itself. */
  twin: number[];
  /** Per cell, its rings as indices into `points`. */
  rings: number[][][];
}

/**
 * Gives neighbouring cells the same points along the edges they share.
 *
 * Cells cut from one another agree only to rounding, and a corner of one often
 * lies part way along another's edge. Here near points become one, and every
 * point on an edge becomes a corner of it, so an edge between two cells appears
 * in both, in opposite directions. X = `seam` and X = `seam + period` are the
 * same line on the part, so points there are matched across it.
 */
export function shareEdges(cells: Vec2[][][], seam: number, period: number): SharedOutlines {
  const points: Vec2[] = [], squares = new Map<number, number[]>(), end = seam + period;
  const at = (x: number, y: number): number => {
    const [x0, x1, y0, y1] = [x - SNAP, x + SNAP, y - SNAP, y + SNAP].map((c) => Math.floor(c / SQUARE));
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) for (const id of squares.get(i * 2 ** 26 + j) ?? []) {
      if (Math.abs(points[id][0] - x) <= SNAP && Math.abs(points[id][1] - y) <= SNAP) return id;
    }
    const id = points.push([x, y]) - 1, key = Math.floor(x / SQUARE) * 2 ** 26 + Math.floor(y / SQUARE);
    const square = squares.get(key);
    if (square) square.push(id); else squares.set(key, [id]);
    return id;
  };
  const twins = new Map<number, number>();
  const named = cells.map((rings) => rings.map((ring) => ring.map(([x, y]) => {
    const left = Math.abs(x - seam) <= SNAP;
    if (!left && Math.abs(x - end) > SNAP) return at(x, y);
    const pair = [at(seam, y), at(end, y)];
    twins.set(pair[1], pair[0]);
    return pair[left ? 0 : 1];
  })));

  const order = points.map((_, id) => id).sort((a, b) => points[a][0] - points[b][0]);
  const xs = Float64Array.from(order, (id) => points[id][0]);
  /** Points strictly between `a` and `b` on the edge joining them, in order. */
  const between = (a: number, b: number): number[] => {
    const p = points[a], q = points[b], dx = q[0] - p[0], dy = q[1] - p[1], length = Math.hypot(dx, dy);
    const right = Math.max(p[0], q[0]) + SNAP, low = Math.min(p[1], q[1]) - SNAP, high = Math.max(p[1], q[1]) + SNAP;
    let from = 0, to = xs.length;
    while (from < to) { const mid = (from + to) >> 1; if (xs[mid] < Math.min(p[0], q[0]) - SNAP) from = mid + 1; else to = mid; }
    const hits: [number, number][] = [];
    for (let i = from; i < xs.length && xs[i] <= right; i++) {
      const id = order[i], x = points[id][0] - p[0], y = points[id][1] - p[1];
      if (id === a || id === b || points[id][1] < low || points[id][1] > high) continue;
      const along = (x * dx + y * dy) / length;
      if (along > 0 && along < length && Math.abs(x * dy - y * dx) <= SNAP * length) hits.push([along, id]);
    }
    return hits.sort((s, t) => s[0] - t[0]).map(([, id]) => id);
  };
  const rings = named.map((cell) => cell
    .map((ring) => tidy(tidy(ring).flatMap((a, i, all) => { const b = all[(i + 1) % all.length]; return a === b ? [a] : [a, ...between(a, b)]; })))
    .filter((ring) => ring.length > 2));
  return { points, twin: points.map((_, id) => twins.get(id) ?? id), rings };
}

/** A ring without repeats, or edges that run out and straight back. */
function tidy(ring: number[]): number[] {
  const out: number[] = [];
  for (const id of ring) {
    if (out[out.length - 1] === id) continue;
    if (out.length > 1 && out[out.length - 2] === id) out.pop(); else out.push(id);
  }
  for (;;) {
    const n = out.length;
    if (n > 1 && out[0] === out[n - 1]) out.pop();
    else if (n > 2 && out[0] === out[n - 2]) out.pop();
    else if (n > 2 && out[1] === out[n - 1]) out.shift();
    else return out;
  }
}
