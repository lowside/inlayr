/**
 * SVG reading 4: shapes come in as the file draws them (spec 0048, issue 137).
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
    expect(size(inches)).toEqual([90, 90]);
    expect(area(inches)).toBeCloseTo(Math.PI * 45 * 45, -2);
    for (const square of ['rx="0" ry="5"', 'rx="-3"', 'rx="2" ry="0"']) expect(read(`<rect width="10" height="10" ${square}/>`).objects.map(area)).toEqual([100]);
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
  it.each(files)('AC9: %s is the same in readings 3 and 4', (_, text) => {
    for (const strokeMode of ['fill', 'stroke'] as const) {
      // But for the points on curves, which reading 4 spends only where they are needed (spec 0056).
      expect(parseArtwork(text, { ...options, strokeMode, evenCurves: true })).toEqual(parseArtwork(text, { ...options, strokeMode, parser: 3 }));
    }
  });
});
