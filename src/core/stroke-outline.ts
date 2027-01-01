/**
 * The area a stroke covers, as rings a clipper can trust (spec 0039 AC16).
 *
 * A line is offset to both sides at once: joins on the outer side of each corner,
 * the mitred meeting point on the inner side. That is exact until a corner needs
 * more room than its neighbours have, or the line runs over itself. There it is cut,
 * and the join at the cut becomes a piece of its own. Pieces share whole edges, no
 * piece crosses itself, and together they cover exactly what SVG paints.
 */

export interface Point { x: number; y: number }

export interface StrokeShape {
  width: number;
  /** SVG `stroke-linejoin`; anything but `round` and `bevel` is a miter, as in browsers. */
  join: string;
  /** SVG `stroke-linecap`. */
  cap: string;
  miterLimit: number;
}

interface Corner {
  /** 1 when the line turns left, so its outer side is the right one; else -1. */
  side: 1 | -1;
  turn: number;
  /** How far along both neighbours the inner side reaches. */
  reach: number;
  inner: Point;
  /** Outer points of the ring, in travel order. */
  outer: Point[];
  /** The join alone, from the corner itself out. */
  wedge: Point[];
}

/** Sixteen lines to a half circle. */
const ARC_STEP = Math.PI / 16;

/** Regions covering the stroke, each a ring and its holes; their union is the stroke. */
export function strokeRegions(points: Point[], { width, join, cap, miterLimit }: StrokeShape): Point[][][] {
  const half = width / 2;
  const line: Point[] = [];
  for (const point of points) {
    const last = line[line.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) > width * 1e-4) line.push(point);
  }
  const first = line[0], end = line[line.length - 1];
  let closed = line.length > 2 && Math.hypot(first.x - end.x, first.y - end.y) <= width * 1e-4;
  if (closed) line.pop();
  // A closed line of two points runs there and back, so its ends are joins.
  if (closed && line.length === 2) { closed = false; cap = join === 'round' ? 'round' : 'butt'; }
  if (line.length < 2) {
    // A line without length still shows its caps.
    const steps = cap === 'round' ? 32 : 4, reach = cap === 'round' ? half : half * Math.SQRT2;
    if (!line.length || (cap !== 'round' && cap !== 'square')) return [];
    return [[Array.from({ length: steps }, (_, k) => {
      const angle = ((k + 0.5) * 2 * Math.PI) / steps;
      return { x: first.x + reach * Math.cos(angle), y: first.y + reach * Math.sin(angle) };
    })]];
  }

  const count = line.length;
  const at = (i: number): Point => line[i % count];
  /** Unit direction and length of the segment leaving each point. */
  const legs = Array.from({ length: closed ? count : count - 1 }, (_, i) => {
    const a = at(i), b = at(i + 1), length = Math.hypot(b.x - a.x, b.y - a.y);
    return { x: (b.x - a.x) / length, y: (b.y - a.y) / length, length };
  });
  const leg = (i: number) => legs[(i + legs.length) % legs.length];

  /** `center` plus `offset` turned by `angle`. */
  const turned = (center: Point, offset: Point, angle: number): Point => {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    return { x: center.x + offset.x * cos - offset.y * sin, y: center.y + offset.x * sin + offset.y * cos };
  };
  /** Points strictly between the ends of an arc. */
  const arc = (center: Point, offset: Point, angle: number): Point[] => {
    const steps = Math.ceil(Math.abs(angle) / ARC_STEP - 1e-9);
    return Array.from({ length: Math.max(0, steps - 1) }, (_, k) => turned(center, offset, (angle * (k + 1)) / steps));
  };

  const cornerAt = (i: number): Corner => {
    const p = at(i), a = leg(i - 1), b = leg(i);
    const cross = a.x * b.y - a.y * b.x, dot = a.x * b.x + a.y * b.y;
    const side = cross >= 0 ? 1 : -1;
    const turn = Math.atan2(Math.abs(cross), dot);
    const r = side * half;
    const from = { x: p.x + r * a.y, y: p.y - r * a.x }, to = { x: p.x + r * b.y, y: p.y - r * b.x };
    const tip = { x: (r * (a.y + b.y)) / (1 + dot), y: (-r * (a.x + b.x)) / (1 + dot) };
    const outside = { x: p.x + tip.x, y: p.y + tip.y };
    // A turn this slight is a flattened curve, where a point and an arc are the same.
    const pointed = join === 'round' ? turn <= ARC_STEP : join !== 'bevel' && 1 <= miterLimit * Math.cos(turn / 2);
    const between = pointed ? [outside] : join === 'round' ? arc(p, { x: from.x - p.x, y: from.y - p.y }, side * turn) : [];
    return {
      side, turn,
      reach: half * Math.max(Math.tan(turn / 2), Math.sin(turn)),
      inner: { x: p.x - tip.x, y: p.y - tip.y },
      outer: pointed ? between : [from, ...between, to],
      wedge: [p, from, ...between, to],
    };
  };
  const corners = Array.from({ length: count }, (_, i) => closed || (i > 0 && i < count - 1) ? cornerAt(i) : null);

  const regions: Point[][][] = [];
  const addWedge = (i: number) => {
    const { wedge, turn } = corners[i % count]!;
    // A straight join has no area, and neither has a full reversal without an arc.
    if (turn > 1e-6 && (wedge.length > 3 || turn < Math.PI - 1e-6)) regions.push([wedge]);
  };
  /** One side of the line past the corners between two points, in travel order. */
  const edge = (side: 1 | -1, from: number, to: number): Point[] => {
    const points: Point[] = [];
    for (let i = from; i < to; i++) {
      const corner = corners[i % count]!;
      if (corner.side === side) points.push(...corner.outer); else points.push(corner.inner);
    }
    return points;
  };
  const ringOf = (from: number, to: number): Point[] => {
    const a = leg(from), b = leg(to - 1), p = at(from), q = at(to);
    const capped = (i: number) => !closed && (i === 0 || i === count - 1);
    /** The end of the ring at `center`, crossing from one side to the other. */
    const finish = (center: Point, out: Point, open: boolean): Point[] => {
      const right = { x: half * out.y, y: -half * out.x };
      const push = open && cap === 'square' ? half : 0;
      const start = { x: center.x + right.x + push * out.x, y: center.y + right.y + push * out.y };
      const stop = { x: center.x - right.x + push * out.x, y: center.y - right.y + push * out.y };
      // A cut keeps the point itself, so the join there shares whole edges.
      const between = !open ? [center] : cap === 'round' ? arc(center, right, Math.PI) : [];
      return [start, ...between, stop];
    };
    return [
      ...edge(1, from + 1, to),
      ...finish(q, b, capped(to)),
      ...edge(-1, from + 1, to).reverse(),
      ...finish(p, { x: -a.x, y: -a.y }, capped(from)),
    ];
  };
  /** Adds the run between two points, halving it while it crosses itself. */
  const addRun = (from: number, to: number) => {
    const ring = ringOf(from, to);
    if (to - from === 1 || !touches([ring])) { regions.push([ring]); return; }
    const middle = (from + to) >> 1;
    addRun(from, middle);
    addWedge(middle);
    addRun(middle, to);
  };

  /** Points the line must be cut at, starting from `start`: the corners without room. */
  const cutsFrom = (start: number, stop: number): number[] => {
    const cuts: number[] = [];
    let taken = 0, side = 0;
    for (let i = start; i < stop; i++) {
      const corner = corners[i % count]!;
      const before = corner.side === side ? taken : 0;
      if (before + corner.reach >= leg(i - 1).length || corner.reach >= leg(i).length) {
        cuts.push(i);
        taken = 0;
      } else {
        taken = corner.reach;
        side = corner.side;
      }
    }
    return cuts;
  };

  let start = 0, stop = count - 1;
  if (closed) {
    // Twice round, so the segment that closes the line is checked against both its corners.
    const cut = cutsFrom(0, 2 * count)[0];
    if (cut === undefined) {
      const rings = [edge(1, 0, count), edge(-1, 0, count).reverse()];
      if (!touches(rings)) return [rings];
    }
    start = (cut ?? 0) % count;
    stop = start + count;
    addWedge(start);
  }
  for (const cut of [...cutsFrom(start + 1, stop), stop]) {
    addRun(start, cut);
    if (cut !== stop) addWedge(cut);
    start = cut;
  }
  return regions;
}

/** Whether any two edges meet, other than neighbours at the corner they share. */
export function touches(rings: Point[][]): boolean {
  const edges = rings.flatMap((ring) => ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length];
    return { ring, i, a, b, min: Math.min(a.x, b.x), max: Math.max(a.x, b.x), low: Math.min(a.y, b.y), high: Math.max(a.y, b.y) };
  })).sort((e, f) => e.min - f.min);
  const turn = (a: Point, b: Point, c: Point) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  let active: typeof edges = [];
  for (const e of edges) {
    active = active.filter((f) => f.max >= e.min);
    for (const f of active) {
      if (f.low > e.high || f.high < e.low) continue;
      if (e.ring === f.ring) {
        const apart = Math.abs(e.i - f.i);
        if (apart === 1 || apart === e.ring.length - 1) continue;
      }
      if (turn(e.a, e.b, f.a) * turn(e.a, e.b, f.b) <= 0 && turn(f.a, f.b, e.a) * turn(f.a, f.b, e.b) <= 0) return true;
    }
    active.push(e);
  }
  return false;
}
