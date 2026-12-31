/**
 * Measures clicks on downloaded parts for spec 0052: which walls are found,
 * which flat faces are lost, and how long a click takes. The parts are other
 * people's, so only their Thingi10K ids are here, in round-walls.json. The
 * `known` ones set the picker's limits; the others never did: `fresh`
 * showed that a flat in two pieces was read as round, and `unseen` was only
 * measured after that was put right.
 *
 *   uv run --with numpy --with scipy scripts/round-walls.py <folder> known|fresh|unseen
 *   node scripts/round-walls.mjs <folder> known|fresh|unseen [--speed]
 */
import { readFileSync } from 'node:fs';
import { runnerImport } from 'vite';

const load = async (path) => (await runnerImport(new URL(path, import.meta.url).pathname)).module;
const { parseStl } = await load('../src/core/stl.ts');
const { pickWall } = await load('../src/core/cylinder-pick.ts');
const { unrollCylinder } = await load('../src/core/cylinder-wall.ts');
const { selectFace } = await load('../src/core/faces.ts');

const [folder, set, speed] = process.argv.slice(2);
const ids = JSON.parse(readFileSync(new URL('round-walls.json', import.meta.url), 'utf8'))[set];
const truth = JSON.parse(readFileSync(`${folder}/walls.json`, 'utf8'));

const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const meshOf = (id) => {
  const file = readFileSync(`${folder}/${id}.stl`);
  try { return parseStl(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)); } catch { return null; }
};
const cornersOf = ({ triVerts, vertProperties: p }, t) => [0, 1, 2].map((j) => { const v = triVerts[t * 3 + j] * 3; return [p[v], p[v + 1], p[v + 2]]; });
const areaOf = (mesh, t) => { const [a, b, c] = cornersOf(mesh, t); return Math.hypot(...cross(sub(b, a), sub(c, a))) / 2; };
/** The narrowest way across a flat face, to within a degree of turning. */
const acrossOf = ({ contours }) => {
  const points = contours.flat();
  let least = Infinity;
  for (let turn = 0; turn < 180; turn++) {
    const x = Math.cos(turn * Math.PI / 180), y = Math.sin(turn * Math.PI / 180);
    let low = Infinity, high = -Infinity;
    for (const [u, v] of points) { const at = u * x + v * y; low = Math.min(low, at); high = Math.max(high, at); }
    least = Math.min(least, high - low);
  }
  return least;
};
const rank = (label, list) => {
  list.sort((a, b) => b[0] - a[0]);
  console.log(label, 'slowest', list.slice(0, 5).map(([ms, id, size]) => `${Math.round(ms)} ms (${id}, ${size} triangles)`).join(', '), '| middle', Math.round(list[list.length >> 1][0]), 'ms');
};

if (speed) {
  const first = [], later = [], layout = [];
  for (const id of ids) {
    const mesh = meshOf(id);
    if (!mesh) continue;
    const count = mesh.triVerts.length / 3;
    for (let i = 0; i < 6; i++) {
      const triangle = Math.floor((i + 0.5) * count / 6);
      let start = performance.now();
      const answer = pickWall(mesh, triangle);
      (i ? later : first).push([performance.now() - start, id, count]);
      if (answer.kind !== 'round') continue;
      start = performance.now();
      unrollCylinder(mesh, answer, triangle);
      layout.push([performance.now() - start, id, answer.triangles.length]);
    }
  }
  console.log(first.length, 'parts');
  rank('first click ', first); rank('later clicks', later); rank('layout      ', layout);
  process.exit();
}

const walls = { walls: 0, clicks: 0, answered: 0, exact: 0, short: 0, missed: [], wrong: {}, flatByWidth: [] };
const flats = { clicks: 0, round: 0, large: 0, largeRefused: 0, wide: 0, wideRefused: [], wideRound: [] };
for (const id of ids) {
  const mesh = meshOf(id), wall = truth[id];
  if (!mesh) continue;
  const areas = Array.from({ length: mesh.triVerts.length / 3 }, (_, t) => areaOf(mesh, t));
  const sum = (triangles) => { let all = 0; for (const t of triangles) all += areas[t]; return all; };
  const mine = new Set(wall?.triangles);

  // A wall worth wrapping that the finder is sure of: twelve clicks spread over it.
  if (wall && wall.share > 0.05 && wall.height > 5 && wall.radius > 3 && wall.arc >= 20 && wall.err < 0.02) {
    const slack = Math.max(0.02, 1e-3 * wall.radius), whole = sum(mine);
    const out = (q) => { const d = sub(q, wall.point), h = dot(d, wall.axis); return d.map((v, i) => v - wall.axis[i] * h); };
    // How far a triangle's edges run inside the cylinder.
    const depth = (t) => {
      const c = cornersOf(mesh, t).map(out);
      return Math.max(...c.map((a, i) => { const d = sub(c[(i + 1) % 3], a), l = dot(d, d), s = l ? Math.max(0, Math.min(1, -dot(a, d) / l)) : 0; return wall.radius - Math.hypot(...a.map((v, k) => v + d[k] * s)); }));
    };
    let deepest = 0;
    for (const t of mine) deepest = Math.max(deepest, depth(t));
    const belongs = (t) => mine.has(t) || depth(t) <= deepest + slack && cornersOf(mesh, t).every((q) => Math.abs(Math.hypot(...out(q)) - wall.radius) <= slack);
    const targets = wall.triangles.filter((t) => areas[t] > 1e-3 * whole), count = Math.min(12, targets.length);
    if (count) walls.walls++;
    let answered = 0;
    for (let i = 0; i < count; i++) {
      const triangle = targets[Math.floor((i + 0.5) * targets.length / count)], answer = pickWall(mesh, triangle);
      walls.clicks++;
      if (answer.kind !== 'round') { if (answer.kind === 'flat' && acrossOf(selectFace(mesh, triangle)) >= 5) walls.flatByWidth.push(`${id}/${triangle}`); continue; }
      answered++;
      const found = new Set(answer.triangles), cover = sum(wall.triangles.filter((t) => found.has(t))) / whole;
      const extra = sum(answer.triangles.filter((t) => !belongs(t))) / sum(found);
      if (cover > 0.97 && extra < 0.01) walls.exact++;
      if (cover < 0.9) walls.short++;
      if (extra >= 0.01) walls.wrong[id] = Math.max(walls.wrong[id] ?? 0, +extra.toFixed(2));
    }
    walls.answered += answered;
    if (count && !answered) walls.missed.push(id);
  }

  // Ten clicks spread evenly over the surface.
  const total = sum(areas.keys());
  let passed = 0, next = 0;
  for (let t = 0; t < areas.length && next < 10; t++) {
    passed += areas[t];
    if (passed <= (next + 0.5) / 10 * total) continue;
    while (next < 10 && passed > (next + 0.5) / 10 * total) next++;
    const face = selectFace(mesh, t), size = sum(face.triangles), wide = size > 25 && acrossOf(face) >= 5, answer = pickWall(mesh, t);
    flats.clicks++;
    if (answer.kind === 'round') flats.round++;
    if (size > 100) { flats.large++; if (answer.kind === 'refused') flats.largeRefused++; }
    if (!wide) continue;
    flats.wide++;
    if (answer.kind === 'refused') flats.wideRefused.push(`${id}/${t}`);
    if (answer.kind === 'round' && !mine.has(t)) flats.wideRound.push(`${id}/${t} R${answer.surface.radius.toFixed(1)}`);
  }
}
console.log(walls, flats);
