/** Text STLs written in odd ways, each with the part its author meant (spec 0048 AC20). */

export interface OddStl {
  text: string;
  /** Nine numbers for each triangle, as the author meant them. */
  meant: number[];
  /** True when a number in the file is damaged, missing or not a number. */
  damaged: boolean;
}

/** The triangles of a box, by corner: four round the bottom, then the four above them. */
export const FACES = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
const BODIES = 3;

/** How a file opens and closes a facet: standard twice, then what other programs and hand edits leave. */
const KEYWORDS: [open: string, loop: string, endLoop: string, end: string][] = [
  ['facet normal 0 0 1', 'outer loop', 'endloop', 'endfacet'],
  ['facet normal 0 0 1', 'outer loop', 'endloop', 'endfacet'],
  ['facet normal 0 0 1', 'outer loop', 'end loop', 'end facet'],
  ['facet normal 0 0 1', 'outer loop', 'end_loop', 'end_facet'],
  ['facet normal 0 0 1', 'outer loop', '', ''],
  ['facet normal 0 0 1', 'outerloop', 'endloop', 'endfacet'],
  ['facet normal 0 0 1', 'outer   loop', 'endloop', 'endfacet'],
  ['facet', 'loop', 'endloop', 'endfacet'],
  ['facet', 'loop', 'end loop', 'end facet'],
  ['facet', '', '', 'endfacet'],
  ['facet normal nan nan nan', 'OUTER LOOP', 'ENDLOOP', 'ENDFACET'],
  ['FACET NORMAL 0 0 1', 'OUTER LOOP', 'ENDLOOP', 'ENDFACET'],
];
const NAMES = [
  'solid part', 'solid part', 'solid', 'SOLID part', 'solid low vertex part', 'SOLID low vertex part', 'solid my facet vertex count',
  'solid part vertex 90 2 -300', 'solid facet normal vertex 1 2 3', 'Solid vertex 90 2 -300', 'solid multifaceted loop vertex',
];
const COMMENTS = [
  '# 36 vertex records follow', '; vertex count: 8', '# first vertex', '// vertex 8, 12, 6', 'vertex count 36', '# vertex 1 2 3mm',
  '# end of loop, vertex next', 'color 1 0 0', '# facet with vertex',
];
/** What stands in place of a number; `n` is the number that was meant. */
const DAMAGE: ((n: string) => string)[] = [
  (n) => `${n}mm`, (n) => `${n},`, (n) => `${n};`, (n) => `${n}"`, (n) => `${n}.0.0`, (n) => `${n}e`, () => '1.#IND', () => 'nan', () => '-nan(ind)', () => 'inf',
  () => '+inf', () => 'Infinity', (n) => `--${n}`, (n) => `-+${n}`, (n) => `+-${n}`, (n) => `(${n})`, () => 'e5', () => '.', () => '1e999', () => '', () => '*',
];
/** The same number, written another way. */
const SOUND: ((n: string) => string)[] = [
  (n) => `+${n}`.replace('+-', '-'), (n) => Number(n).toExponential(6), (n) => Number(n).toExponential(6).replace('e+', 'E'), (n) => `${n}.000`, (n) => `${n}.`,
  (n) => (n === '0' ? '1.5e-16' : n), (n) => (n === '0' ? '-0' : n), (n) => (n === '0' ? '0.000000e-00' : `${Number(n) * 10}e-1`),
];

/** Every call with the same seed gives the same files. */
export function* oddStls(count: number, seed: number): Generator<OddStl> {
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n: number) => Math.floor(random() * n);
  const pick = <T>(list: readonly T[]): T => list[below(list.length)];
  for (let made = 0; made < count; made++) {
    const [open, loop, endLoop, end] = pick(KEYWORDS);
    const name = pick(NAMES);
    // One or two odd ways to write a number, each at one corner, one axis of a body, one body or everywhere.
    const odd = Array.from({ length: below(3) }, () => {
      const isDamage = random() < 0.6;
      return {
        isDamage, write: pick(isDamage ? DAMAGE : SOUND), reach: below(4),
        body: below(BODIES), facet: below(FACES.length), corner: below(3), axis: random() < 0.6 ? 2 : below(3),
      };
    });
    const extra = random() < 0.1 ? ' 0.5' : '';
    const comments = random() < 0.4 ? Array.from({ length: 1 + below(2) }, () => ({ body: below(BODIES), facet: below(FACES.length), place: below(6), text: pick(COMMENTS) })) : [];
    const meant: number[] = [];
    const lines: string[] = [name];
    let damaged = false;
    const manySolids = random() < 0.15;
    const joined = random() < 0.15;
    for (let body = 0; body < BODIES; body++) {
      if (manySolids && body) lines.push('endsolid', name);
      const x = body * 50;
      const v = [[x, 0, 0], [x + 20, 0, 0], [x + 20, 20, 0], [x, 20, 0], [x, 0, 5], [x + 20, 0, 5], [x + 20, 20, 5], [x, 20, 5]];
      FACES.forEach((face, facet) => {
        const written = face.map((index, corner) => {
          meant.push(...v[index]);
          return `vertex ${v[index].map((value, axis) => {
            const text = odd.reduce((n, how) => {
              const here = how.reach === 3 ? how.axis === axis : how.body === body && (how.reach === 2
                || how.axis === axis && (how.reach === 1 || how.facet === facet && how.corner === corner));
              if (!here || n !== String(value)) return n;
              damaged ||= how.isDamage;
              return how.write(n);
            }, String(value));
            return text;
          }).join(' ')}${extra}`;
        });
        const block = [open, loop, ...written, endLoop, end];
        for (const comment of comments) if (comment.body === body && comment.facet === facet) block.splice(comment.place, 0, comment.text);
        const kept = block.filter((line) => line !== '');
        // Some writers put the first facet behind the name.
        if (joined && facet === 0) lines.push(`${lines.pop()} ${kept.shift()}`);
        lines.push(...kept);
      });
    }
    lines.push(random() < 0.8 ? name.replace(/^solid/i, 'endsolid') : '');
    let text = lines.join(pick(['\n', '\n', '\n  ', '\r\n', '\r', ' ']));
    if (random() < 0.08) {
      text = text.slice(0, -below(Math.floor(text.length / 6)));
      damaged = true;
    }
    yield { text, meant, damaged };
  }
}
