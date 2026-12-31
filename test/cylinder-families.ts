/**
 * Random parts for the cylinder picking tests — spec 0046. The same seed always
 * makes the same parts. Every triangle knows the face it was made from.
 */
import type { MeshData } from '../src/core/mesh';

export interface Family { mesh: MeshData; faceOf: number[]; walls: Map<number, number>; note: string }
type Random = () => number;
type P2 = [number, number];
interface Side { face: number; points: P2[] }

/** Mulberry32. */
export function randomFrom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (random: Random, low: number, high: number): number => low + (high - low) * random();
const spread = (random: Random, low: number, high: number): number => low * (high / low) ** random();
const RAD = Math.PI / 180;

/** The mesh as a binary STL would store it: anywhere, at any tilt, rounded to 32 bits. */
function place(random: Random, points: number[][], triangles: number[][]): MeshData {
  const q = [0, 0, 0, 0].map(() => between(random, -1, 1)), length = Math.hypot(...q);
  const [w, x, y, z] = random() < 0.3 ? [1, 0, 0, 0] : q.map((c) => c / length);
  const move = [0, 0, 0].map(() => between(random, -60, 60));
  const vertProperties = new Float32Array(points.flatMap(([a, b, c]) => [
    (1 - 2 * (y * y + z * z)) * a + 2 * (x * y - w * z) * b + 2 * (x * z + w * y) * c + move[0],
    2 * (x * y + w * z) * a + (1 - 2 * (x * x + z * z)) * b + 2 * (y * z - w * x) * c + move[1],
    2 * (x * z - w * y) * a + 2 * (y * z + w * x) * b + (1 - 2 * (x * x + y * y)) * c + move[2],
  ]));
  return { vertProperties, triVerts: new Uint32Array(triangles.flat()) };
}

/** Pull a closed convex outline up. Each side ends where the next one starts. */
function extrude(random: Random, sides: Side[], height: number, walls: Map<number, number>, note: string): Family {
  const outline: P2[] = [], owner: number[] = [];
  for (const { face, points } of sides) for (const p of points.slice(0, -1)) { outline.push(p); owner.push(face); }
  const n = outline.length, triangles: number[][] = [], faceOf: number[] = [];
  outline.forEach((_, i) => {
    const j = (i + 1) % n;
    triangles.push(...random() < 0.5 ? [[i, j, n + j], [i, n + j, n + i]] : [[i, j, n + i], [j, n + j, n + i]]);
    faceOf.push(owner[i], owner[i]);
  });
  for (let i = 1; i < n - 1; i++) { triangles.push([0, i + 1, i], [n, n + i, n + i + 1]); faceOf.push(-1, -2); }
  const points = [0, height].flatMap((z) => outline.map(([x, y]) => [x, y, z]));
  return { mesh: place(random, points, triangles), faceOf, walls, note };
}

const arc = (cx: number, cy: number, radius: number, from: number, to: number, count: number): P2[] =>
  Array.from({ length: count + 1 }, (_, i) => { const a = from + (to - from) * i / count; return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)]; });

/** A plain round bar, or part of one. */
export function plain(random: Random): Family {
  const radius = spread(random, 0.5, 150), height = radius * spread(random, 0.4, 6), count = Math.round(spread(random, 14, 160));
  const whole = random() < 0.6, turn = whole ? 2 * Math.PI : between(random, 60, 180) * RAD, facets = Math.max(6, Math.round(count * turn / (2 * Math.PI)));
  const points = arc(0, 0, radius, 0, turn, facets);
  const sides = whole ? [{ face: 0, points }] : [{ face: 0, points }, { face: 1, points: [points[facets], points[0]] as P2[] }];
  return extrude(random, sides, height, new Map([[0, radius]]), `R${radius.toFixed(2)}, ${facets} facets over ${(turn / RAD).toFixed(0)}°`);
}

/** A round bar with one to twelve flats along it, down to flats narrower than a facet. */
export function flats(random: Random): Family {
  const radius = spread(random, 1, 80), height = radius * spread(random, 0.4, 6), facet = spread(random, 2.5, 28) * RAD;
  const flatCount = 1 + Math.floor(random() * 12), even = random() < 0.5, pitch = 2 * Math.PI / flatCount;
  // A bar milled to one size, or every flat different.
  const widest = Math.min(pitch * 0.92, Math.PI * 0.8), common = spread(random, 0.03, 1) * widest;
  const sides: Side[] = [], walls = new Map<number, number>(), note: string[] = [];
  for (let i = 0; i < flatCount; i++) {
    const start = i * pitch;
    let flat = even ? common : spread(random, 0.03, 1) * widest;
    const facets = Math.max(2, Math.ceil((pitch - flat) / facet)), step = (pitch - flat) / facets;
    // A flat exactly as wide as a facet is the same mesh as no flat at all.
    if (Math.abs(flat / step - 1) < 0.04) flat = pitch / (facets + 1) * 0.9;
    const from = start + flat;
    sides.push({ face: 2 * i, points: arc(0, 0, radius, start, from, 1) }, { face: 2 * i + 1, points: arc(0, 0, radius, from, start + pitch, facets) });
    walls.set(2 * i + 1, radius);
    note.push(`${(flat / RAD).toFixed(1)}°/${facets}×${((pitch - flat) / facets / RAD).toFixed(1)}°`);
  }
  return extrude(random, sides, height, walls, `R${radius.toFixed(2)}, flats/arcs ${note.join(' ')}`);
}

/** A round bar with one to five flats milled only part of the way along. The wall runs on past them. */
export function shortFlats(random: Random): Family {
  const radius = spread(random, 1, 80), height = radius * spread(random, 0.6, 6), facet = spread(random, 2.5, 28) * RAD;
  const flatCount = 1 + Math.floor(random() * 5), pitch = 2 * Math.PI / flatCount;
  const points: number[][] = [], triangles: number[][] = [], faceOf: number[] = [], bottom: number[] = [], top: number[] = [], note: string[] = [];
  const add = (a: number, z: number): number => points.push([radius * Math.cos(a), radius * Math.sin(a), z]) - 1;
  const face = (id: number, ...corners: number[]): void => {
    for (let i = 1; i < corners.length - 1; i++) { triangles.push([corners[0], corners[i], corners[i + 1]]); faceOf.push(id); }
  };
  const columns = Array.from({ length: flatCount }, (_, i) => {
    const flat = spread(random, 0.03, 0.8) * Math.min(pitch, Math.PI), shelf = height * between(random, 0.15, 0.85), start = i * pitch;
    const across = Math.max(2, Math.ceil(flat / facet)), along = Math.max(2, Math.ceil((pitch - flat) / facet));
    note.push(`${(flat / RAD).toFixed(1)}°/${along}×${((pitch - flat) / along / RAD).toFixed(1)}°`);
    const foot = [add(start, 0), add(start + flat, 0)], head = Array.from({ length: across + 1 }, (_, k) => add(start + flat * k / across, height));
    const ledge = head.map((_, k) => add(start + flat * k / across, shelf));
    const rest = Array.from({ length: along - 1 }, (_, k) => { const a = start + flat + (pitch - flat) * (k + 1) / along; return [add(a, 0), add(a, height)]; });
    return { foot, head, ledge, rest, across };
  });
  columns.forEach(({ foot, head, ledge, rest, across }, i) => {
    const after = columns[(i + 1) % flatCount];
    face(2 * i + 1, foot[0], foot[1], ledge[across], ledge[0]);
    face(2 * i + 2, ...ledge);
    for (let k = 0; k < across; k++) face(0, ...random() < 0.5 ? [ledge[k], ledge[k + 1], head[k + 1], head[k]] : [ledge[k + 1], head[k + 1], head[k], ledge[k]]);
    // The facets on either side of the flat run the full height, past a corner of the shelf.
    face(0, ledge[across], foot[1], rest[0][0], rest[0][1], head[across]);
    for (let k = 1; k < rest.length; k++) face(0, rest[k - 1][0], rest[k][0], rest[k][1], rest[k - 1][1]);
    const last = rest[rest.length - 1];
    face(0, after.ledge[0], after.head[0], last[1], last[0], after.foot[0]);
    bottom.push(...foot, ...rest.map(([low]) => low)); top.push(...head, ...rest.map(([, high]) => high));
  });
  face(-1, ...bottom.reverse()); face(-2, ...top);
  return { mesh: place(random, points, triangles), faceOf, walls: new Map([[0, radius]]), note: `R${radius.toFixed(2)}, short flats/arcs ${note.join(' ')}` };
}

/** An oval of four tangent arcs of two radii, from nearly round to nearly a slot. */
export function tangentArcs(random: Random): Family {
  const large = spread(random, 2, 90), ratio = random() < 0.5 ? between(random, 0.03, 0.8) : 1 - spread(random, 0.02, 0.2), small = large * ratio;
  const half = between(random, 8, 82) * RAD, gap = large - small, height = large * spread(random, 0.3, 4);
  const facet = spread(random, 2.5, 28) * RAD, other = random() < 0.5 ? facet : spread(random, 2.5, 28) * RAD;
  const wide = Math.max(3, Math.ceil(2 * half / facet)), narrow = Math.max(3, Math.ceil((Math.PI - 2 * half) / other));
  const y = gap * Math.cos(half), x = gap * Math.sin(half), up = Math.PI / 2;
  const sides = [
    { face: 0, points: arc(0, -y, large, up - half, up + half, wide) },
    { face: 1, points: arc(-x, 0, small, up + half, 3 * up - half, narrow) },
    { face: 2, points: arc(0, y, large, 3 * up - half, 3 * up + half, wide) },
    { face: 3, points: arc(x, 0, small, 3 * up + half, 5 * up - half, narrow) },
  ];
  return extrude(random, sides, height, new Map([[0, large], [1, small], [2, large], [3, small]]),
    `R${large.toFixed(2)}×${wide}/R${small.toFixed(2)}×${narrow}, half angle ${(half / RAD).toFixed(1)}°`);
}

/** Round and bulging along its length: nowhere a cylinder. */
export function barrel(random: Random): Family {
  const radius = spread(random, 2, 60), height = radius * spread(random, 0.3, 5), bulge = radius * spread(random, 0.005, 0.5);
  const columns = Math.round(spread(random, 12, 90)), shifted = random() < 0.4 ? 0.5 : 0;
  // The curve through both rims and the bulge between them.
  const bend = (height * height / 4 + bulge * bulge) / (2 * bulge), points: number[][] = [], triangles: number[][] = [], faceOf: number[] = [];
  const edge = Math.asin(Math.min(1, height / 2 / bend)), split = random();
  // Rows more than 30° apart are creases: such a ring is the same mesh as a cylinder between two chamfers.
  const rows = Math.max(2 + Math.floor(spread(random, 1, 24)), Math.ceil(2 * edge / (25 * RAD)));
  for (let row = 0; row <= rows; row++) {
    const a = -edge + 2 * edge * row / rows, r = radius + bulge - bend * (1 - Math.cos(a)), z = bend * Math.sin(a);
    for (let i = 0; i < columns; i++) { const turn = 2 * Math.PI * (i + shifted * row) / columns; points.push([r * Math.cos(turn), r * Math.sin(turn), z]); }
  }
  for (let row = 0; row < rows; row++) for (let i = 0; i < columns; i++) {
    const a = row * columns + i, b = row * columns + (i + 1) % columns, c = a + columns, d = b + columns;
    triangles.push(...shifted || random() < split ? [[a, b, c], [b, d, c]] : [[a, b, d], [a, d, c]]);
    faceOf.push(0, 0);
  }
  const top = rows * columns;
  for (let i = 1; i < columns - 1; i++) { triangles.push([0, i + 1, i], [top, top + i, top + i + 1]); faceOf.push(-1, -2); }
  return { mesh: place(random, points, triangles), faceOf, walls: new Map(), note: `R${radius.toFixed(2)}+${bulge.toFixed(3)}, ${rows}×${columns}${shifted ? ' shifted' : ''}` };
}
