/**
 * SVG readings 4 and 5: shapes come in as the file draws them (spec 0048, issues 121 and 137).
 * `test/e2e/svg-as-drawn.test.ts` compares the same constructs with a browser.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { kernelReady } from '../src/core/geometry';
import { insideEvenOdd } from '../src/core/groups';
import { parseArtwork } from '../src/core/svg-artwork';
import type { Artwork, ParsedArtwork } from '../src/core/svg-artwork';
import { brokenStrokesSvg, noteFixtures, strokeFixtures, svg } from './import-fixtures';

await kernelReady;
const options = { DOMParser: new JSDOM('').window.DOMParser as unknown as typeof globalThis.DOMParser };
const read = (body: string, parser?: number): ParsedArtwork => parseArtwork(svg(body), { ...options, parser });

/** Area of an object; its rings are disjoint or nested, so the covered share of each is its even-odd depth. */
function area({ contours }: Artwork): number {
  return Math.abs(contours.reduce((sum, ring) => sum + ring.reduce((twice, [x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    return twice + x * v - u * y;
  }, 0) / 2, 0));
}
/** Whether an object covers a point given in the file's own units. */
const covers = ({ contours }: Artwork, x: number, y: number) => insideEvenOdd(contours, x, -y);
const size = ({ bounds: { min, max } }: Artwork) => [max[0] - min[0], max[1] - min[1]].map((value) => Math.round(value * 1000) / 1000);

const STAR = '50,5 76,86 7,36 93,36 24,86';
const starPath = (attributes = '') => `<path id="star" d="M${STAR.replaceAll(' ', 'L')}Z" ${attributes}/>`;

describe('a shape that crosses itself', () => {
  it('keeps the middle of a one-path star, and its points', () => {
    for (const body of [`<polygon points="${STAR}"/>`, starPath(), starPath('fill-rule="nonzero"')]) {
      const [star] = read(body).objects;
      expect(covers(star, 50, 50)).toBe(true);
      expect(covers(star, 50, 12)).toBe(true);
      expect(covers(star, 20, 70)).toBe(false);
      expect(area(star)).toBeCloseTo(2258.3, 0);
    }
  });

  it('leaves the middle open where the file says even-odd, as an attribute, a style or from around it', () => {
    for (const body of [starPath('fill-rule="evenodd"'), starPath('style="fill-rule:evenodd"'), `<g fill-rule="evenodd">${starPath()}</g>`]) {
      const [star] = read(body).objects;
      expect(covers(star, 50, 50)).toBe(false);
      expect(covers(star, 50, 12)).toBe(true);
      expect(area(star)).toBeCloseTo(1560.6, 0);
    }
  });

  it('reads overlapping and touching subpaths by the fill rule', () => {
    const squares = (second: string, rule = '') => read(`<path d="M0 0H20V20H0Z ${second}" ${rule}/>`).objects.map(area);
    expect(squares('M10 10H30V30H10Z')).toEqual([700]);
    expect(squares('M10 10V30H30V10Z')).toEqual([600]);
    expect(squares('M10 10H30V30H10Z', 'fill-rule="evenodd"')).toEqual([600]);
    expect(squares('M20 0H40V20H20Z')).toEqual([800]);
  });

  it('imports a bow tie whose halves cancel, which was left out', () => {
    expect(read('<path id="bow" d="M0 0L10 10L10 0L0 10Z"/>', 3).notes).toEqual([{ code: 'no-area', count: 1, names: ['#bow'] }]);
    const bow = read('<path id="bow" d="M0 0L10 10L10 0L0 10Z"/>');
    expect(bow.objects.map(area)).toEqual([50]);
    expect(bow.notes).toEqual([]);
  });

  it('leaves damaged path data to the reading it had', () => {
    const body = '<path d="M0 0L10 10L10 0L0"/><rect width="5" height="5"/>';
    expect(read(body).objects.map(({ name }) => name)).toEqual(read(body, 3).objects.map(({ name }) => name));
  });
});

describe('what the loader misreads', () => {
  it('takes styles and transforms from <a>, <switch> and a used <symbol>, without making groups of them', () => {
    const parsed = read(`<g id="layer"><a fill="#ff0000" transform="translate(50 0)"><rect width="10" height="10"/></a></g>
      <switch fill="#00ff00"><rect width="10" height="10"/></switch>
      <symbol id="tile" fill="#0000ff"><rect width="10" height="10"/></symbol><use href="#tile" x="20"/>`);
    expect(parsed.objects.map(({ color, group, bounds }) => [color, group, bounds.min[0]])).toEqual([['#ff0000', 'layer', 50], ['#00ff00', null, 0], ['#0000ff', null, 20]]);
    expect(parsed.groups.map(({ name }) => name)).toEqual(['layer']);
  });

  it('gives currentColor the colour around each drawn copy, black when there is none', () => {
    const colors = (body: string) => read(body).objects.map(({ color }) => color);
    expect(colors('<symbol id="s" fill="currentColor"><rect width="5" height="5"/></symbol><use href="#s" color="blue"/><use xlink:href="#s" x="9" color="red"/><use href="#s" x="20"/>'))
      .toEqual(['#0000ff', '#ff0000', '#000000']);
    expect(colors('<g color="lime"><path d="M0 0H50" stroke="currentColor" fill="none" stroke-width="3"/><rect style="color:inherit" fill="currentcolor" width="5" height="5"/></g>'))
      .toEqual(['#00ff00', '#00ff00']);
    expect(colors('<g color="lime"><g style="color:currentColor"><rect fill="currentColor" width="5" height="5"/></g></g>')).toEqual(['#00ff00']);
    // Clear is not drawn, and a colour that cannot be read keeps its note.
    expect(read('<g color="transparent"><rect fill="currentColor" width="5" height="5"/></g>').objects).toEqual([]);
    expect(read('<rect id="odd" color="rebeccapurple(1)" fill="currentColor" width="5" height="5"/>').notes).toEqual([{ code: 'paint', count: 1, names: ['#odd'] }]);
  });

  it('limits corner radii to half the side, in the units used, and gives a missing one the other', () => {
    const [pill] = read('<rect width="40" height="10" rx="20"/>').objects;
    expect(size(pill)).toEqual([40, 10]);
    expect(area(pill)).toBeCloseTo(Math.PI * 20 * 5, 0);
    const [inches] = read('<rect width="1in" height="1in" ry="0.75in"/>').objects;
    expect(size(inches)).toEqual([96, 96]);
    expect(area(inches)).toBeCloseTo(Math.PI * 48 * 48, -2);
    for (const square of ['rx="0" ry="5"', 'rx="-3"', 'rx="2" ry="0"']) expect(read(`<rect width="10" height="10" ${square}/>`).objects.map(area)).toEqual([100]);
  });

  it('121: a 40 by 10 bar with fully rounded ends is 40 by 10, also moved and turned', () => {
    const BAR = '<rect width="40" height="10" rx="5"/>';
    const bar = (transform: string) => read(`<g transform="${transform}">${BAR}</g>`).objects[0];
    for (const [transform, sides] of [['', [40, 10]], ['translate(30,20)', [40, 10]], ['rotate(90)', [10, 40]], ['matrix(0 1 -1 0 30 20)', [10, 40]]] as const) {
      expect(size(bar(transform))).toEqual(sides);
      expect(area(bar(transform))).toBeCloseTo(300 + Math.PI * 25, 0);
    }
    expect(bar('translate(30,20)').bounds).toEqual({ min: [30, -30], max: [70, -20] });
  });

  it('sizes mm, cm, in, pt and pc at 96 pixels to the inch, for shapes, moved copies and lines', () => {
    const shape = (body: string) => read(body).objects[0];
    for (const [width, height] of [['40mm', '10mm'], ['4cm', '1cm']]) {
      expect(size(shape(`<rect width="${width}" height="${height}" rx="20mm"/>`))).toEqual([151.181, 37.795]);
    }
    expect(size(shape('<rect width="72pt" height="6pc"/>'))).toEqual([96, 96]);
    expect(shape('<defs><rect id="r" width="5" height="5"/></defs><use href="#r" x="1in"/>').bounds.min[0]).toBe(96);
    expect(size(shape('<path d="M0 0H50" stroke="#000" stroke-width="1in"/>'))).toEqual([50, 96]);
    expect(size(parseArtwork(svg('<rect width="1in" height="1in" rx="1in"/>'), { ...options, parser: 4 }).objects[0])).toEqual([90, 90]);
  });

  it('starts a smooth curve from the current point after any other kind of command', () => {
    const ring = (d: string) => read(`<path d="${d}"/>`).objects[0].contours;
    for (const [smooth, full] of [
      ['M0 0C0 10 10 20 20 10T40 30L0 40Z', 'M0 0C0 10 10 20 20 10Q20 10 40 30L0 40Z'],
      ['M0 0Q20 0 20 10S30 40 40 40L0 40Z', 'M0 0Q20 0 20 10C20 10 30 40 40 40L0 40Z'],
      ['M0 0c10 20 20 20 20 0zs40 10 30 30l-30 0z', 'M0 0c10 20 20 20 20 0zc0 0 40 10 30 30l-30 0z'],
      // An arc to where the path already is draws nothing, yet it stands between the two curves.
      ['M0 0C5 20 20 20 20 10A5 5 0 0 1 20 10S40 0 40 30L0 30Z', 'M0 0C5 20 20 20 20 10C20 10 40 0 40 30L0 30Z'],
      // These do mirror the curve before them.
      ['M0 0C0 10 10 20 20 10S30 -10 40 10L0 30Z', 'M0 0C0 10 10 20 20 10C30 0 30 -10 40 10L0 30Z'],
      ['M0 10Q5 0 10 10T20 10T30 10V30H0Z', 'M0 10Q5 0 10 10Q15 20 20 10Q25 0 30 10V30H0Z'],
    ]) expect(ring(smooth)).toEqual(ring(full));
  });

  it('keeps an arc as drawn when it is mirrored, skewed or stretched, in a <use> and around it', () => {
    const LEAF = 'd="M20 20L20 10A10 6 30 1 0 30 20Z"';
    const points = (body: string) => read(body).objects[0].contours[0];
    const plain = points(`<path ${LEAF}/>`);
    const moved = (body: string, place: (x: number, y: number) => number[]) => {
      const ring = points(body);
      // Outlines are y-up, and three may walk a mirrored one from another corner.
      for (const [x, y] of plain) {
        const [u, v] = place(x, -y);
        expect(Math.min(...ring.map(([p, q]) => Math.hypot(p - u, -q - v)))).toBeLessThan(1e-9);
      }
    };
    moved(`<path ${LEAF} transform="matrix(-1 0 0 1 70 30)"/>`, (x, y) => [70 - x, y + 30]);
    moved(`<path ${LEAF} transform="scale(1.5 .8)"/>`, (x, y) => [1.5 * x, 0.8 * y]);
    moved(`<path ${LEAF} transform="matrix(1 .3 .4 1 0 0)"/>`, (x, y) => [x + 0.4 * y, 0.3 * x + y]);
    moved(`<defs><g id="u" transform="translate(2 3)"><path ${LEAF}/></g></defs><g transform="scale(-1 2)"><use href="#u" x="5" y="7"/></g>`, (x, y) => [-(x + 7), 2 * (y + 10)]);
  });

  it('leaves out a rectangle without a size, naming it', () => {
    for (const sides of ['width="-5" height="5"', 'width="5" height="-5" rx="2"', 'height="5"', '']) {
      const parsed = read(`<rect id="bad" ${sides}/><rect id="good" width="5" height="5"/>`);
      expect(parsed.objects.map(({ name }) => name)).toEqual(['good']);
      expect(parsed.notes).toEqual([{ code: 'no-area', count: 1, names: ['#bad'] }]);
    }
  });

  it('reads transforms with a comma between them or a space before the bracket', () => {
    const at = (transform: string) => read(`<rect width="4" height="2" transform="${transform}"/>`).objects[0].bounds;
    const plain = at('translate(5,6) rotate(90)');
    for (const spaced of ['translate(5,6),rotate(90)', 'translate (5,6) , rotate (90)', 'translate(5,6)rotate(90)']) expect(at(spaced)).toEqual(plain);
    expect(plain.min).toEqual([expect.closeTo(3), expect.closeTo(-10)]);
  });

  it('reads the numbers of a points list as SVG defines them', () => {
    const ring = (points: string) => read(`<polygon points="${points}"/>`).objects.map(area);
    expect(ring('-20-10 20-10 0 20')).toEqual([600]);
    expect(ring('2 ,9 12 ,9 7 ,19')).toEqual([50]);
    expect(ring('0,0 1e1,0 1E1,.5e1 0 5')).toEqual([50]);
    expect(ring('0,0,10,0,10,10,99')).toEqual([50]);
    expect(ring('0 0 10 0 10 10 oops 50 50')).toEqual([50]);
  });

  it('leaves out an empty points list and keeps the shapes beside it', () => {
    for (const empty of ['points=""', '', 'points="none"', 'points="5"', 'points="" fill="none" stroke="#000" stroke-linecap="round"']) {
      for (const tag of ['polygon', 'polyline']) {
        const parsed = read(`<${tag} id="empty" ${empty}/><${tag} ${empty}/><rect width="5" height="5"/>`);
        expect(parsed.objects.map(({ name, shape }) => [name, shape])).toEqual([['rect 1', 2]]);
        expect(parsed.notes).toEqual([{ code: 'no-area', count: 2, names: ['#empty', tag] }]);
      }
    }
  });

  it('does not take a marker of its own from the file', () => {
    expect(read('<rect data-inlayr-tag="symbol" width="5" height="5"/>').objects).toHaveLength(1);
  });

  it('AC8: leaves out what is hidden or unused beside a corrected shape, and notes only what has no area', () => {
    const parsed = read(`<rect id="pill" width="40" height="10" rx="20"/><rect display="none" width="9" height="9"/>
      <symbol id="unused"><rect width="9" height="9"/></symbol><circle id="dot" r="0"/>`);
    expect(parsed.objects.map(({ name }) => name)).toEqual(['pill']);
    expect(parsed.notes).toEqual([{ code: 'no-area', count: 1, names: ['#dot'] }]);
  });
});

describe('what was already right', () => {
  const files: [string, string][] = [
    ...Object.entries(noteFixtures).map(([name, fixture]): [string, string] => [name, fixture.svg]),
    ...Object.entries(strokeFixtures), ['broken strokes', brokenStrokesSvg],
    ...['inlayr-lockup', 'intro'].map((name): [string, string] => [name, readFileSync(`public/examples/${name}.svg`, 'utf8')]),
  ];
  it.each(files)('AC9: %s is the same in reading 3 and now', (_, text) => {
    for (const strokeMode of ['fill', 'stroke'] as const) {
      // But for the points on curves, which readings from 4 on spend only where they are needed (spec 0056).
      expect(parseArtwork(text, { ...options, strokeMode, evenCurves: true })).toEqual(parseArtwork(text, { ...options, strokeMode, parser: 3 }));
    }
  });
});
