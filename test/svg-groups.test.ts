import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import createManifold from 'manifold-3d';
import { JSDOM } from 'jsdom';
import { parseArtwork } from '../src/core/svg-artwork';
import type { Artwork, ParsedArtwork } from '../src/core/svg-artwork';
import {
  centerArtwork, colorName, createGroup, defaultPlacement, deleteGroup, effectivePlacement, excludedObjects,
  exportsGroup, faceExtent, fitScale, flatShaded, flattenGroups, groupsByColor, groupsFromSvg, mergeGroups, moveObjects,
  dominantColor, nearestColorName, placeContour, placedBounds,
} from '../src/core/groups';
import type { Group } from '../src/core/groups';
import { applyColor } from '../src/core/group-colors';
import { colorsNear } from '../src/core/color';
import { BUNDLED_FONT_ID, loadFont, renderText } from '../src/core/text';
import baseline from './import-baseline.json';
import { mixedSvg, oneGroupSvg, twoGroupsSvg } from './e2e/fixtures';
import { noteFixtures, strokeFixtures, svg } from './import-fixtures';

const dom = new JSDOM('<!doctype html><html></html>');
const options = { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser };
const parse = (text: string): ParsedArtwork => parseArtwork(text, options);

const layered = svg(`
  <g id="layer1">
    <rect id="a" x="10" y="10" width="20" height="20" fill="#ff0000"/>
    <g id="details"><rect id="c" x="12" y="12" width="4" height="4" fill="#ff0000"/></g>
  </g>
  <g id="layer2"><circle id="b" cx="60" cy="60" r="10" fill="#00ff00"/></g>
  <rect id="loose" x="80" y="10" width="5" height="5" fill="#0000ff"/>`);

describe('points on curves (spec 0056 AC15)', () => {
  // A large and a small shape share one curved edge, and each draws it its own way round.
  const shared = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">
    <path fill="#ff0000" d="M0 0H1000V1000H500C500 999 501 998.5 502 998L0 1000Z"/>
    <path fill="#00ff00" d="M502 998C501 998.5 500 999 500 1000L503 1000Z"/></svg>`;
  const rings = (text: string, parser?: number) => parseArtwork(text, { ...options, parser }).objects.map(({ contours }) => contours[0]);

  it('leaves the points of older readings alone', () => {
    for (const parser of [1, 2, 3]) expect(rings(shared, parser)[1]).toHaveLength(26);
  });

  it('keeps an edge two shapes share the same, with fewer points', () => {
    const [large, small] = rings(shared).map((ring) => ring.map(([x, y]) => `${x.toFixed(6)},${y.toFixed(6)}`));
    const edge = small.slice(1, -2);
    expect(edge.length).toBeGreaterThan(3);
    expect(edge.length).toBeLessThan(15);
    for (const point of edge) expect(large).toContain(point);
  });

  it.each([
    ['cubic', 'M0 500C0 100 1000 900 1000 500L1000 1000L0 1000Z'],
    ['small cubic', 'M0 0H1000V1000H0ZM100 100C100 110 120 90 120 100L120 120L100 120Z'],
    ['quadratic', 'M0 0H1000V1000H0ZM100 100Q120 60 140 100L140 120L100 120Z'],
  ])('stays close to a %s curve', (_, d) => {
    const text = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><path fill-rule="evenodd" d="${d}"/></svg>`;
    const all = (parser?: number) => parseArtwork(text, { ...options, parser }).objects[0].contours;
    const now = all();
    const away = ([px, py]: readonly number[]) => Math.min(...now.flatMap((ring) => ring.map(([x, y], i) => {
      const [u, v] = ring[(i + 1) % ring.length];
      const [dx, dy] = [u - x, v - y];
      const t = Math.max(0, Math.min(1, ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(px - x - t * dx, py - y - t * dy);
    })));
    for (const point of all(3).flat()) expect(away(point)).toBeLessThanOrEqual(0.02 + 1e-9);
    expect(now.flat().length).toBeLessThanOrEqual(all(3).flat().length);
  });
});

it('shades a group flat only when a new reading made every shape in it (spec 0056 AC16)', () => {
  const read = (parser?: number) => parseArtwork(svg('<rect width="5" height="5"/>'), { ...options, parser }).objects;
  const typed = renderText(loadFont(new Uint8Array(readFileSync('src/assets/fonts/AtkinsonHyperlegible-Bold.ttf')), BUNDLED_FONT_ID, false),
    { text: 'a', fontId: BUNDLED_FONT_ID, size: 5, spacing: 0, align: 'left' }).objects;
  const flat = (...objects: Artwork[]) => flatShaded(createGroup('g', objects));
  expect(flat(...read(), ...read())).toBe(true);
  for (const parser of [1, 2, 3]) expect(flat(...read(parser))).toBe(false);
  expect(flat(...read(), ...read(3))).toBe(false);
  expect(flat(...typed)).toBe(false);
  expect(flat(...read(), ...typed)).toBe(false);
});

describe('SVG group import', () => {
  it('lists every <g>, naming unnamed groups and assigning each object its innermost group', () => {
    const parsed = parse(layered);
    expect(parsed.objects.map((object) => object.name)).toEqual(['a', 'c', 'b', 'loose']);
    expect(parsed.objects.map((object) => object.group)).toEqual(['layer1', 'details', 'layer2', null]);
    expect(parsed.groups.map((group) => group.name)).toEqual(['layer1', 'details', 'layer2']);
    expect(parsed.groups[1].elements).toEqual(['c']);
  });

  it('produces one group per <g> with its bounding box colour, and an Ungrouped bucket', () => {
    const parsed = parse(layered);
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));
    expect(groups.map((group) => [group.name, group.objects.map((object) => object.name)])).toEqual([
      ['layer1', ['a']], ['details', ['c']], ['layer2', ['b']], ['Ungrouped', ['loose']],
    ]);
    expect(groups.map((group) => group.color)).toEqual(['#ff0000', '#ff0000', '#00ff00', '#0000ff']);
  });

  it('names unnamed groups and keeps their geometry out of the Ungrouped bucket', () => {
    const parsed = parse(svg('<g><rect id="only" x="0" y="0" width="4" height="4" fill="#00ffff"/></g>'));
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));
    expect(parsed.groups[0].name).toBe('Group 1');
    expect(groups.map((group) => group.name)).toEqual(['Group 1']);
  });

  it('fills a stroke-only silhouette by default so inlays get a real region', () => {
    // A closed square drawn with a stroke and no fill: the inlay is its area.
    const stroked = svg('<path d="M 2 2 H 12 V 12 H 2 Z" fill="none" stroke="#ff0000" stroke-width="1"/>');
    const filled = parseArtwork(stroked, options);
    expect(filled.strokeObjects).toBe(1);
    expect(filled.objects).toHaveLength(1);
    expect(filled.objects[0].strokeWidth).toBeUndefined();
    // The stroke's own colour is used, not SVGLoader's white default for fill:none.
    expect(filled.objects[0].color).toBe('#ff0000');
    // 10x10 silhouette area, not a hairline: about 100 square units.
    expect(ringArea(filled.objects[0].contours)).toBeCloseTo(100, 0);

    const outlined = parseArtwork(stroked, { ...options, strokeMode: 'stroke' });
    expect(outlined.objects[0].strokeWidth).toBe(1);
    expect(outlined.objects[0].contours).toHaveLength(2);
    // A 1-unit band around a 10-unit square is 40 square units.
    expect(ringArea(outlined.objects[0].contours)).toBeCloseTo(40, 6);
  });

  it('reports text instead of silently exporting nothing for it', () => {
    const parsed = parse(svg('<text x="5" y="5">hi</text><rect id="box" x="0" y="0" width="4" height="4"/>'));
    expect(parsed.notes).toEqual([{ code: 'text', count: 1, names: ['text'] }]);
    expect(parsed.objects.map((object) => object.name)).toEqual(['box']);
  });
});

/** Absolute contoured area: holes and bands subtract, as they should. */
function ringArea(contours: [number, number][][]): number {
  let area = 0;
  for (const ring of contours) {
    for (let i = 0; i < ring.length; i++) {
      const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
      area += (x1 * y2 - x2 * y1) / 2;
    }
  }
  return Math.abs(area);
}

/** What c07ac9d recorded for each fixture: names, colours and exact rings. */
const recorded = ({ objects }: ParsedArtwork) =>
  // Through JSON like the recording, which has no negative zero.
  JSON.parse(JSON.stringify(objects.map(({ name, color, contours }) => ({ name, color, contours }))));

/** The reading version 13 projects were saved with: it imports shapes the file does not show. */
const parse2 = (text: string): ParsedArtwork => parseArtwork(text, { ...options, parser: 2 });

describe('import notes (spec 0039)', () => {
  it.each(Object.entries(noteFixtures))('AC1: reading 2 reports %s once and imports what c07ac9d did', (code, fixture) => {
    const parsed = parse2(fixture.svg);
    expect(parsed.notes).toEqual([{ code, count: 1, names: fixture.names }]);
    expect(parsed.affected).toBe(1);
    expect(recorded(parsed)).toEqual(baseline.notes[code as keyof typeof baseline.notes]);
  });

  it.each(Object.entries(noteFixtures))('reading 3 changes %s only when the file does not show it', (code, fixture) => {
    const parsed = parse(fixture.svg);
    if (['hidden', 'unpainted', 'definition'].includes(code)) {
      expect(parsed).toMatchObject({ notes: [], affected: 0 });
      expect(parsed.objects.map((object) => object.name)).toEqual(['plain']);
    } else {
      // Not `strokeObjects`: a zero-width line no longer counts as a stroke to extrude.
      const { objects, groups, notes, affected } = parse2(fixture.svg);
      expect(parsed).toMatchObject({ objects, groups, notes, affected });
    }
  });

  it.each(Object.entries(strokeFixtures))('AC1, AC16: reading 1 keeps the rings a %s stroke already had', (name, text) => {
    const rings = baseline.strokes[name as keyof typeof baseline.strokes];
    expect(recorded(parseArtwork(text, { ...options, parser: 1 }))).toEqual(rings.fill);
    expect(recorded(parseArtwork(text, { ...options, parser: 1, strokeMode: 'stroke' }))).toEqual(rings.stroke);
    // Reading 2 corrects strokes, never a fill.
    if (['square', 'triangle', 'filledElbow'].includes(name)) expect(recorded(parse(text))).toEqual(rings.fill);
  });

  it('AC1: counts an element once however many notes it has', () => {
    const parsed = parse(svg('<rect id="both" width="10" height="10" fill="url(#fade)" stroke="#000"/>'));
    expect(parsed.notes).toEqual([
      { code: 'stroke-dropped', count: 1, names: ['#both'] },
      { code: 'paint', count: 1, names: ['#both'] },
    ]);
    expect(parsed.affected).toBe(1);
  });

  it('AC2: has nothing to say about artwork that imports as drawn', () => {
    for (const text of [oneGroupSvg, twoGroupsSvg]) expect(parse(text)).toMatchObject({ notes: [], affected: 0 });
  });

  it('AC3: keeps every name in document order, and parsing twice agrees', () => {
    const text = svg(`${'<image/>'.repeat(3)}${'<text>a</text>'.repeat(7)}<rect width="5" height="5"/>`);
    const parsed = parse(text);
    expect(parsed.notes).toEqual([
      { code: 'text', count: 7, names: Array(7).fill('text') },
      { code: 'image', count: 3, names: Array(3).fill('image') },
    ]);
    expect(parsed.affected).toBe(10);
    expect(parse(text).notes).toEqual(parsed.notes);
  });

  it('leaves out what the file hides or only defines, unless something uses it', () => {
    const box = '<rect width="5" height="5"/>';
    expect(parse(svg(`<g display="none"><text>a</text><use href="#nope"/></g><mask><image/></mask><defs><text>b</text></defs>${box}`)).notes).toEqual([]);
    const used = parse(svg(`<symbol id="badge"><image/></symbol><use href="#badge"/>${box}`));
    expect(used.notes).toEqual([{ code: 'image', count: 1, names: ['#badge'] }]);
  });

  it('follows inherited visibility the way a browser does', () => {
    const shape = (id: string, over = '') => `<rect id="${id}" width="5" height="5" ${over}/>`;
    const text = svg(`<g visibility="hidden">${shape('a')}${shape('b', 'visibility="visible"')}</g><g opacity="0">${shape('c', 'opacity="1"')}</g><g opacity="0.5">${shape('d')}</g>`);
    expect(parse2(text).notes).toEqual([{ code: 'hidden', count: 2, names: ['#a', '#c'] }]);
    expect(parse(text).objects.map((object) => object.name)).toEqual(['b', 'd']);
  });

  it('calls a transparent shape unpainted, not a colour it could not read', () => {
    const text = svg('<rect id="t" width="5" height="5" fill="transparent"/><rect id="z" width="5" height="5" fill-opacity="0"/><rect id="w" width="5" height="5" fill="white"/><rect id="c" width="5" height="5" fill="currentColor"/>');
    expect(parse2(text).notes).toEqual([
      { code: 'paint', count: 1, names: ['#c'] },
      { code: 'unpainted', count: 2, names: ['#t', '#z'] },
    ]);
    expect(parse(text).objects.map((object) => object.name)).toEqual(['w', 'c']);
  });

  const clearColors = [
    'transparent', 'TRANSPARENT', '#0000', '#f000', '#00000000', '#FF000000',
    'rgb(0 0 0 / 0)', 'rgb(0 0 0/0%)', 'rgb(0% 0% 0% / 0.0)', 'RGB( 0 0 0 / .0 )', 'rgb(0, 0, 0, 0)',
    'rgba(0, 0, 0, 0%)', 'rgba(0,0,0,.0)', 'rgba(0 0 0 / 0)', 'rgba(0, 0, 0, -1)', 'rgb(0 0 0 / 0e3)', 'rgb(0 0 0 / none)',
    'hsl(0 0% 0% / 0)', 'hsl(0, 0%, 0%, 0%)', 'hsla(120deg, 50%, 50%, 0.00)', 'hwb(0 0% 0% / 0)',
    'lab(50% 0 0 / 0)', 'lch(50% 0 0 / 0%)', 'oklab(0.5 0 0 / 0)', 'oklch(0.5 0 0 / 0)',
    'color(display-p3 1 0 0 / 0)', 'rgb(calc(255 / 2) 0 0 / 0)',
  ];
  const shownColors = [
    '#000', '#000f', '#0001', '#000000', '#00000001', '#100000', 'rgb(0 0 0)', 'rgb(0, 0, 0)', 'rgb(0 0 0 / 1%)',
    'rgba(0, 0, 0, 0.01)', 'hsl(0, 0%, 0%)', 'oklch(0.5 0 0)', 'color(srgb 0 0 0)',
    'color-mix(in srgb, red, rgb(0 0 0 / 0))',
  ];
  const painted = (color: string) => svg(`<rect id="f" width="5" height="5" fill="${color}"/>`
    + `<rect id="s" width="5" height="5" fill="none" stroke="${color}"/><rect id="plain" width="5" height="5"/>`);

  it.each(clearColors)('reading 3 does not import a fill or stroke of %s', (color) => {
    const parsed = parse(painted(color));
    expect(parsed.objects.map((object) => object.name)).toEqual(['plain']);
    expect(parsed.notes).toEqual([]);
  });

  it.each(shownColors)('reading 3 imports a fill and stroke of %s', (color) => {
    expect(parse(painted(color)).objects.map((object) => object.name)).toEqual(['f', 's', 'plain']);
  });

  it('reading 3 ignores a clear stroke beside a fill, and builds no line from one', () => {
    const text = svg('<rect id="r" width="5" height="5" fill="#f00" stroke="#0000"/>'
      + '<line id="l" x2="50" stroke="rgb(0 0 0 / 0)"/><path id="p" d="M0 0H50" stroke="#000" stroke-opacity="0"/>');
    const parsed = parse(text);
    expect(parsed.objects.map((object) => object.name)).toEqual(['r']);
    // As with no stroke at all: a default fill on a flat line has nothing to show.
    expect(parsed.notes).toEqual([{ code: 'no-area', count: 2, names: ['#l', '#p'] }]);
  });

  it.each(['fill="transparent"', 'fill="#0000"', 'fill="rgb(0 0 0 / 0%)"', 'fill="#f00" fill-opacity="0"'])(
    'reading 3 imports a shape with %s and a stroke as its line, as fill="none"', (clearFill) => {
      const shapes = (fill: string) => svg(`<path id="open" d="M0 0L20 0L20 20" ${fill} stroke="#00f"/>`
        + `<rect id="closed" x="30" width="10" height="10" ${fill} stroke="#0f0"/>`);
      for (const strokeMode of ['fill', 'stroke'] as const) {
        const read = (fill: string) => parseArtwork(shapes(fill), { ...options, strokeMode });
        expect(read(clearFill)).toEqual(read('fill="none"'));
        expect(read(clearFill).objects.map((object) => object.color)).toEqual(['#0000ff', '#00ff00']);
      }
      // Older readings keep building it from the fill.
      for (const parser of [1, 2]) {
        const read = (fill: string) => parseArtwork(shapes(fill), { ...options, parser });
        expect(read(clearFill).strokeObjects).toBe(0);
        expect(read('fill="none"').strokeObjects).toBe(2);
      }
    });

  it.each([1, 2])('reading %i still imports the clear colours it never knew', (parser) => {
    const read = (color: string) => parseArtwork(painted(color), { ...options, parser });
    for (const color of ['#0000', '#00000000', 'rgb(0 0 0 / 0)', 'rgba(0, 0, 0, 0%)']) {
      const parsed = read(color);
      expect(parsed.objects.map((object) => object.name)).toEqual(['f', 's', 'plain']);
      expect(parsed.notes.map((note) => note.code)).not.toContain('unpainted');
    }
    expect(read('transparent').notes).toContainEqual({ code: 'unpainted', count: 2, names: ['#f', '#s'] });
    const line = parseArtwork(svg('<line id="l" x2="50" stroke="transparent"/>'), { ...options, parser });
    // Reading 1 dropped straight strokes; reading 2 builds them, clear or not.
    expect(line.objects.map((object) => object.strokeWidth)).toEqual(parser === 2 ? [1] : []);
  });

  it('B1: imports the mixed file without its unpainted background', () => {
    const parsed = parse(mixedSvg);
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));
    // The line is visible, so it stays (AC13); only the background goes.
    expect(groups.map((group) => [group.name, group.objects.map((object) => object.name)])).toEqual([['art', ['square', 'rule']]]);
    expect(parsed.notes).toEqual([{ code: 'image', count: 1, names: ['#photo'] }]);
    const alone = parse(mixedSvg.replace(/<line.*\/>/, ''));
    expect(alone.objects.map((object) => [object.name, object.color])).toEqual([['square', '#ff0000']]);
  });

  it.each(['mask', 'clipPath', 'pattern', 'marker', 'symbol'])('B3: a <%s> yields no object, in or out of <defs>', (tag) => {
    const block = `<${tag} id="d"><rect width="9" height="9" fill="#f00"/><g><circle r="4"/></g></${tag}>`;
    for (const body of [block, `<defs>${block}</defs>`]) {
      const parsed = parse(svg(`${body}<rect id="plain" width="5" height="5"/>`));
      expect(parsed.objects.map((object) => object.name)).toEqual(['plain']);
      expect(parsed.notes).toEqual([]);
    }
  });

  it('draws what a <use> asks for, even out of a definition', () => {
    const parsed = parse(svg('<symbol id="badge"><rect id="mark" width="5" height="5"/></symbol><use href="#badge"/><use href="#badge" display="none"/>'));
    expect(parsed.objects.map((object) => object.name)).toEqual(['mark']);
  });

  it('skips the right shapes among ones the loader makes no path of', () => {
    const parsed = parse(svg('<path/><path d=""/><rect id="no" width="5" height="5" fill="none"/><path d="none"/><text>a</text><rect width="5" height="5"/><rect width="5" height="5" display="none"/><rect width="5" height="5"/>'));
    expect(parsed.objects.map((object) => object.name)).toEqual(['rect 1', 'rect 2']);
  });

  it('reports a zero-width line whatever its shape, and builds none', () => {
    const line = (id: string, d: string) => `<path id="${id}" d="${d}" fill="none" stroke="#000" stroke-width="0"/>`;
    const text = svg(`${line('a', 'M0 0H50')}${line('b', 'M0 0L20 0L20 20L40 20')}${line('c', 'M2 2H12V12H2Z')}<path d="M0 0H50" fill="none"/>`);
    for (const strokeMode of ['fill', 'stroke'] as const) {
      const parsed = parseArtwork(text, { ...options, strokeMode });
      expect(parsed).toMatchObject({ objects: [], strokeObjects: 0 });
      expect(parsed.notes).toEqual([{ code: 'stroke-lost', count: 3, names: ['#a', '#b', '#c'] }]);
    }
  });

  it('does not claim a move when every group is off the artboard', () => {
    expect(parse(svg('<g id="far"><rect x="300" width="5" height="5"/></g>')).notes).toEqual([]);
  });
});

describe('straight strokes (spec 0039 AC13)', () => {
  it('imports a straight stroked line as one body in both stroke modes', () => {
    const straight = svg('<path id="rule" d="M 0 0 H 50" fill="none" stroke="#000000" stroke-width="2"/>');
    const filled = parseArtwork(straight, options);
    expect(filled.objects.map(o => o.name)).toEqual(['rule']);
    expect(filled.objects[0].strokeWidth).toBe(2);
    expect(ringArea(filled.objects[0].contours)).toBeCloseTo(100, 0);
    expect(filled.notes.find(n => n.code === 'stroke-lost')).toBeUndefined();
    const outlined = parseArtwork(straight, { ...options, strokeMode: 'stroke' });
    expect(outlined.objects[0].strokeWidth).toBe(2);
    expect(outlined.objects[0].contours).toHaveLength(1);
    const elbow = svg('<path id="e" d="M 0 0 H 50 V 20" fill="none" stroke="#000000" stroke-width="2"/>');
    expect(parseArtwork(elbow, options).objects.map(o => o.name)).toEqual(['e']);
    const line = svg('<line id="ln" x1="0" y1="0" x2="50" y2="0" stroke="#000000" stroke-width="2"/>');
    expect(parseArtwork(line, options).objects.map(o => o.name)).toEqual(['ln']);
  });

  it.each([
    ['M0 0H50', '', 4, 100],
    ['M50 0H0', '', 4, 100],
    ['M3 1L33 41', '', 4, 100],
    ['M0 0H50', 'stroke-linecap="square"', 4, 104],
    ['M0 0H50V20', '', 6, 140],
    ['M50 20H0V0', '', 6, 140],
    ['M0 0H50V20', 'stroke-linecap="square"', 6, 144],
    ['M0 0L10 0L20 0L30 0', '', 4, 60],
    ['M3 1L33 41Z', '', 4, 100],
  ])('builds %s %s as one %i-point ring', (d, attributes, points, area) => {
    for (const paint of ['fill="none"', '']) for (const strokeMode of ['fill', 'stroke'] as const) {
      // A filled elbow keeps its triangle, as it did before (`filledElbow` above).
      if (!paint && points === 6) continue;
      const parsed = parseArtwork(svg(`<path d="${d}" ${paint} stroke="#ff0000" stroke-width="2" ${attributes}/>`), { ...options, strokeMode });
      expect(parsed.notes).toEqual([]);
      expect(parsed.objects).toHaveLength(1);
      expect(parsed.objects[0]).toMatchObject({ strokeWidth: 2, color: '#ff0000' });
      expect(parsed.objects[0].contours.map((ring) => ring.length)).toEqual([points]);
      expect(ringArea(parsed.objects[0].contours)).toBeCloseTo(area, 3);
    }
  });

  it('unions the crossing strokes of one path instead of punching a hole', async () => {
    const wasm = await createManifold();
    wasm.setup();
    const parsed = parse(svg('<path d="M12 5v14M5 12h14" fill="none" stroke="#000" stroke-width="2"/>'));
    const [flat] = flattenGroups(groupsFromSvg(parsed.objects, []));
    const area = wasm.CrossSection.union(flat.regions.map((region) => wasm.CrossSection.evenOdd(region))).area();
    expect(area).toBeCloseTo(14 * 2 + 14 * 2 - 4, 4);
  });

  it('imports every part of a path that mixes closed, bent and straight lines', () => {
    const parsed = parse(svg('<path d="M2 2H12V12H2ZM20 0L40 0L40 20L60 20M50 0H90" fill="none" stroke="#f00"/>'));
    expect(parsed.objects[0].regions.map((region) => region.map((ring) => ring.length))).toEqual([[4, 4], [8], [4]]);
  });

  it('does not build a shape SVG refuses to draw', () => {
    for (const strokeMode of ['fill', 'stroke'] as const) {
      const parsed = parseArtwork(svg('<rect id="flat" width="0" height="10" fill="none" stroke="#000"/>'), { ...options, strokeMode });
      expect(parsed.objects).toEqual([]);
      expect(parsed.notes).toEqual([{ code: 'no-area', count: 1, names: ['#flat'] }]);
    }
  });

  it('reads an older project the old way and says what it lost', () => {
    const parsed = parseArtwork(svg('<line id="ln" x2="50" stroke="#000"/><rect width="5" height="5"/>'), { ...options, parser: 1 });
    expect(parsed.objects.map((object) => object.name)).toEqual(['rect 1']);
    expect(parsed.notes).toEqual([{ code: 'stroke-lost', count: 1, names: ['#ln'] }]);
  });
});

/** Whether edges of a region's rings meet anywhere but at the corner two neighbours share. */
function crossesItself(region: [number, number][][]): boolean {
  type P = [number, number];
  const turn = (a: P, b: P, c: P) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const edges = region.flatMap((ring) => ring.map((a, i) => ({ ring, i, a, b: ring[(i + 1) % ring.length] })));
  return edges.some((e, k) => edges.slice(k + 1).some((f) => {
    if (e.ring === f.ring && (f.i === e.i + 1 || (e.i === 0 && f.i === e.ring.length - 1))) return false;
    return turn(e.a, e.b, f.a) !== turn(e.a, e.b, f.b) && turn(f.a, f.b, e.a) !== turn(f.a, f.b, e.b);
  }));
}

describe('strokes (spec 0039 AC16)', () => {
  const draw = async (shape: string, attributes: string, strokeMode: 'fill' | 'stroke' = 'stroke') => {
    const wasm = await createManifold();
    wasm.setup();
    const parsed = parseArtwork(svg(`<${shape} id="s" fill="none" stroke="#000" stroke-width="2" ${attributes}/>`), { ...options, strokeMode });
    expect(parsed.notes).toEqual([]);
    expect(parsed.objects).toHaveLength(1);
    const [{ contours }] = parsed.objects;
    for (const region of parsed.objects[0].regions) expect(crossesItself(region)).toBe(false);
    const [flat] = flattenGroups(groupsFromSvg(parsed.objects, []));
    return { wasm, contours, section: wasm.CrossSection.union(flat.regions.map((region) => wasm.CrossSection.evenOdd(region))) };
  };
  /** Length of the measured curve: 2 units wide, it covers 2 square units per unit. */
  const curveLength = (() => {
    const at = (t: number) => [30 * (1 - t) ** 2 * t + 120 * (1 - t) * t * t + 50 * t ** 3, 90 * (1 - t) ** 2 * t + 90 * (1 - t) * t * t];
    let length = 0;
    for (let i = 0; i < 1000; i++) {
      const [a, b] = [at(i / 1000), at((i + 1) / 1000)];
      length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return length;
  })();

  it.each([
    ['round caps', 'M0 0H50', 'stroke-linecap="round"', 100 + Math.PI],
    ['elbow', 'M0 20H50V0', '', 140],
    ['mirrored elbow', 'M0 0H50V20', '', 140],
    ['elbow with a round join', 'M0 0H50V20', 'stroke-linejoin="round"', 139 + Math.PI / 4],
    ['mirrored elbow with a round join', 'M0 20H50V0', 'stroke-linejoin="round"', 139 + Math.PI / 4],
    ['elbow with a bevel join', 'M0 20H50V0', 'stroke-linejoin="bevel"', 139.5],
    ['elbow past its miter limit', 'M0 20H50V0', 'stroke-miterlimit="1"', 139.5],
    ['elbow with square caps', 'M0 20H50V0', 'stroke-linecap="square"', 144],
    ['two bends', 'M0 0L20 0L20 20L40 20', '', 120],
    ['two bends, round throughout', 'M0 0L20 0L20 20L40 20', 'stroke-linecap="round" stroke-linejoin="round"', 118 + 1.5 * Math.PI],
    ['curve', 'M0 0C10 30 40 30 50 0', '', 2 * curveLength],
    ['curve with round caps', 'M0 0C10 30 40 30 50 0', 'stroke-linecap="round"', 2 * curveLength + Math.PI],
    ['open square', 'M2 2H12V12H2V4', '', 2 * 38 ],
  ])('traces the edge of the stroke: %s', async (_name, d, attributes, area) => {
    for (const mode of ['fill', 'stroke'] as const) {
      const { contours, section } = await draw(`path d="${d}"`, attributes, mode);
      expect(contours).toHaveLength(1);
      // Within a quarter of a percent: arcs and curves are drawn with short lines.
      expect(Math.abs(section.area() / area - 1)).toBeLessThan(0.0025);
      expect(ringArea(contours)).toBeCloseTo(section.area(), 3);
    }
  });

  it.each([
    ['square', 'path d="M2 2H12V12H2Z"', '', 80],
    ['square drawn the other way', 'path d="M2 2V12H12V2Z"', '', 80],
    ['square with round joins', 'path d="M2 2H12V12H2Z"', 'stroke-linejoin="round"', 76 + Math.PI],
    ['reversed square with round joins', 'path d="M2 2V12H12V2Z"', 'stroke-linejoin="round"', 76 + Math.PI],
    ['square with bevel joins', 'path d="M2 2H12V12H2Z"', 'stroke-linejoin="bevel"', 78],
    ['reversed square with bevel joins', 'path d="M2 2V12H12V2Z"', 'stroke-linejoin="bevel"', 78],
    ['L shape', 'path d="M0 0H30V10H10V30H0Z"', '', 240],
    ['L shape drawn the other way', 'path d="M0 0V30H10V10H30V0Z"', '', 240],
    ['circle', 'circle cx="30" cy="30" r="20"', '', 80 * Math.PI],
    ['rectangle', 'rect x="5" y="5" width="30" height="20"', '', 200],
    ['rounded rectangle with round joins', 'rect x="5" y="5" width="30" height="20" rx="4"', 'stroke-linejoin="round"', 2 * (68 + 8 * Math.PI)],
  ])('traces both edges of a closed stroke: %s', async (_name, shape, attributes, area) => {
    const { contours, section } = await draw(shape, attributes);
    expect(contours).toHaveLength(2);
    // Half a percent: the circle is drawn with lines up to 0.1 inside it.
    expect(Math.abs(section.area() / area - 1)).toBeLessThan(0.005);
    expect(section.toPolygons()).toHaveLength(2);
  });

  it.each([
    ['a loop over itself', [[0, 0], [40, 0], [40, 30], [20, 30], [20, -10]]],
    ['a fold tighter than its width', [[0, 0], [30, 0], [30, 1], [0, 1]]],
    ['a line drawn back over itself', [[0, 0], [50, 0], [20, 0]]],
    ['steps shorter than its width', [[0, 0], [10, 0], [10.5, 0.8], [10, 1.5], [10.8, 2], [10, 12]]],
    ['a spike', [[0, 0], [30, 1], [0, 2], [30, 9]]],
    ['a scribble', [[0, 0], [30, 20], [0, 20], [30, 0], [15, 30], [15, -10], [40, 12], [-10, 12]]],
    ['a closed bow tie', [[0, 0], [30, 20], [30, 0], [0, 20], [0, 0]]],
    ['a closed shape too small to have a hole', [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
    ['a closed sliver', [[0, 0], [30, 0], [30, 1], [0, 0]]],
    ['a square drawn twice round', [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
  ])('unions %s instead of cutting it out', async (_name, points) => {
    const { wasm, section } = await draw(`path d="M${points.map((point) => point.join(' ')).join('L')}"`, 'stroke-linecap="round" stroke-linejoin="round"');
    // Round caps and joins sweep a disc along the line: hulls of its two ends.
    const disc = (x: number, y: number) => wasm.CrossSection.circle(1, 256).translate([x, -y]);
    const swept = wasm.CrossSection.union(points.slice(1).map(([x, y], i) => wasm.CrossSection.hull([disc(points[i][0], points[i][1]), disc(x, y)])));
    expect(section.subtract(swept).area() + swept.subtract(section).area()).toBeLessThan(swept.area() * 0.005);
    expect(section.toPolygons()).toHaveLength(swept.toPolygons().length);
  });

  it('draws a line without length as its caps, and reports one without either', async () => {
    expect((await draw('path d="M5 5h0"', 'stroke-linecap="round"')).section.area()).toBeCloseTo(Math.PI, 1);
    expect((await draw('path d="M5 5h0"', 'stroke-linecap="square"')).section.area()).toBeCloseTo(4, 4);
    const butt = parse(svg('<path id="dot" d="M5 5h0" fill="none" stroke="#000"/><rect width="5" height="5"/>'));
    expect(butt.notes).toEqual([{ code: 'stroke-lost', count: 1, names: ['#dot'] }]);
  });

  it('keeps a curve whose artboard is one unit wide', async () => {
    const parsed = parse('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0C.2 .6 .8 .6 1 0" fill="none" stroke="#000" stroke-width=".04"/></svg>');
    expect(parsed.objects[0].bounds.max[1] - parsed.objects[0].bounds.min[1]).toBeGreaterThan(0.45);
  });
});

describe('group authoring', () => {
  const parsed = parse(layered);
  const base = (): Group[] => groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));

  it('merges selected groups into one body source', () => {
    const groups = base();
    const merged = mergeGroups(groups, [groups[0].id, groups[2].id], 'Face art');
    expect(merged.map((group) => group.name)).toEqual(['Face art', 'details', 'Ungrouped']);
    expect(merged[0].objects.map((object) => object.name)).toEqual(['a', 'b']);
  });

  it('moves objects between groups and drops the emptied group', () => {
    const groups = base();
    const moved = moveObjects(groups, groups[2], groups[0].objects);
    expect(moved.map((group) => group.name)).toEqual(['details', 'layer2', 'Ungrouped']);
    expect(moved[1].objects.map((object) => object.name)).toEqual(['b', 'a']);
  });

  it('keeps the destination and first selection, not document order or dominant fill', () => {
    const groups = base();
    groups[2].color = '#123456';
    const moved = moveObjects(groups, groups[2], groups[0].objects);
    expect(moved[1].color).toBe('#123456');
    const [merged] = mergeGroups(groups, [groups[2].id, groups[0].id, groups[1].id], 'Badge');
    expect(merged).toMatchObject({ id: groups[2].id, name: 'Badge', color: '#123456' });
    applyColor({ faces: [], slots: [], sourceSlot: 1 }, [merged], 'fill', dominantColor(merged.objects), () => {});
    expect(merged.color).toBe('#ff0000');
    expect(merged.name).toBe('Badge');
  });

  it('uses a nearest display hint, but only the exact old auto name follows a fill', () => {
    expect(nearestColorName('#000080')).toBe('Navy');
    expect(nearestColorName('#000081')).toBe('≈ Navy');
    expect(nearestColorName('#FFD700')).toBe('Gold');
    const [navy, custom, unknown] = base();
    Object.assign(navy, { name: 'Navy', color: '#000080' });
    Object.assign(custom, { name: 'Panel', color: '#000080' });
    Object.assign(unknown, { name: 'Color #abcdef', color: '#ABCDEF' });
    applyColor({ faces: [], slots: [], sourceSlot: 1 }, [navy, custom, unknown], 'fill', '#008000', () => {});
    expect([navy.name, custom.name, unknown.name]).toEqual(['Green', 'Panel', 'Green']);
    expect(colorsNear('#000', '#00001FFF')).toBe(true);
    expect(colorsNear('#000000', '#000020')).toBe(false);
    expect(colorsNear('#000000', '#101818')).toBe(false);
  });

  it('groups objects by fill colour regardless of existing groups', () => {
    const groups = groupsByColor(parsed.objects);
    expect(groups.map((group) => [group.name, group.objects.map((object) => object.name)])).toEqual([
      ['Red', ['a', 'c']], ['Lime', ['b']], ['Blue', ['loose']],
    ]);
    expect(colorName('#ff0000')).toBe('Red');
    expect(colorName('#123456')).toBe('Color #123456');
    expect(groupsByColor(parsed.objects).map((group) => group.color)).toEqual(['#ff0000', '#00ff00', '#0000ff']);
  });

  it('deletes a group without deleting the others', () => {
    const groups = base();
    expect(deleteGroup(groups, groups[1].id).map((group) => group.name)).toEqual(['layer1', 'layer2', 'Ungrouped']);
  });
});

describe('export selection', () => {
  it('excludes hidden and zero-depth groups and reports their objects', () => {
    const parsed = parse(layered);
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));
    groups[0].visible = false;
    groups[2].depth = 0;
    expect(groups.map(exportsGroup)).toEqual([false, true, false, true]);
    expect(excludedObjects(groups).map((entry) => entry.group.name)).toEqual(['layer1', 'layer2']);
    const flat = flattenGroups(groups);
    expect(flat.map((group) => group.name)).toEqual(['details', 'Ungrouped']);
    // Flattened depth is the positive distance; the sign lives on the group.
    expect(flat[0].depth).toBe(Math.abs(groups[1].depth));
  });

  it('applies group depth, direction and colour rather than per-object values', () => {
    const parsed = parse(layered);
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name));
    // A negative depth is inward: the sign is the direction, so the flattened
    // artwork carries a positive distance plus the direction it implies.
    groups[0].depth = -3.5;
    groups[0].color = '#abcdef';
    const [group] = flattenGroups(groups);
    expect(group.depth).toBe(3.5);
    expect(group.direction).toBe('inward');
    expect(group.color).toBe('#abcdef');
    // Two objects in layer1 stay two regions so their overlap unions once.
    expect(group.regions).toHaveLength(1);
  });

  it('applies placement rotation and scale to contour points', () => {
    expect(placeContour([[1, 0]], { x: 10, y: 5, rotation: 90, scaleX: 2, scaleY: 1 })[0].map((value) => Number(value.toFixed(6))))
      .toEqual([10, 7]);
  });

  it('scales each axis on its own, so artwork can stretch', () => {
    const placement = { x: 0, y: 0, rotation: 0, scaleX: 3, scaleY: 0.5 };
    expect(placeContour([[2, 4]], placement)[0]).toEqual([6, 2]);
    // Rotation applies after the per-axis factors, so a stretched shape rotates
    // like any other artwork: (2, 4) becomes (6, 2), then rotates 90° to (-2, 6).
    expect(placeContour([[2, 4]], { ...placement, rotation: 90 })[0].map((value) => Number(value.toFixed(6))))
      .toEqual([-2, 6]);
  });

  it('moves each group independently instead of sharing one placement', () => {
    const source = parse(layered);
    const groups = groupsFromSvg(source.objects, source.groups.map((group) => group.name));
    const center = (contours: [number, number][][]) => {
      const xs = contours.flatMap((ring) => ring.map(([x]) => x));
      return (Math.min(...xs) + Math.max(...xs)) / 2;
    };
    const before = flattenGroups(groups).map((group) => center(group.contours));
    groups[0].placement.x = 10;
    groups[1].placement.x = -4;
    const after = flattenGroups(groups).map((group) => center(group.contours));
    expect(after[0] - before[0]).toBeCloseTo(10, 6);
    expect(after[1] - before[1]).toBeCloseTo(-4, 6);
  });

  it('moves every group together through the shared placement', () => {
    const source = parse(layered);
    const groups = groupsFromSvg(source.objects, source.groups.map((group) => group.name));
    const centre = (contours: [number, number][][]) => {
      const xs = contours.flatMap((ring) => ring.map(([x]) => x));
      return (Math.min(...xs) + Math.max(...xs)) / 2;
    };
    const before = flattenGroups(groups).map((group) => centre(group.contours));
    const shared = { ...defaultPlacement(), x: 25 };
    const after = flattenGroups(groups, shared).map((group) => centre(group.contours));
    after.forEach((value, index) => expect(value - before[index]).toBeCloseTo(25, 6));
  });

  it('rotates and scales the shared placement around the face origin', () => {
    const source = parse(layered);
    const groups = groupsFromSvg(source.objects, source.groups.map((group) => group.name));
    groups[0].placement = { x: 4, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    const rotated = effectivePlacement(groups[0].placement, { x: 0, y: 0, rotation: 90, scaleX: 1, scaleY: 1 });
    expect(rotated.x).toBeCloseTo(0, 6);
    expect(rotated.y).toBeCloseTo(4, 6);
    const scaled = effectivePlacement(groups[0].placement, { x: 0, y: 0, rotation: 0, scaleX: 2, scaleY: 2 });
    expect([scaled.x, scaled.y, scaled.scaleX, scaled.scaleY]).toEqual([8, 0, 2, 2]);
    // A stretched shared layer scales each axis of the artwork it carries.
    const stretched = effectivePlacement(groups[0].placement, { x: 0, y: 0, rotation: 0, scaleX: 3, scaleY: 2 });
    expect([stretched.x, stretched.scaleX, stretched.scaleY]).toEqual([12, 3, 2]);
  });

  it('bounds every placed group for one set of handles', () => {
    const source = parse(layered);
    const groups = groupsFromSvg(source.objects, source.groups.map((group) => group.name));
    const local = placedBounds(groups);
    const shifted = placedBounds(groups, { ...defaultPlacement(), x: 5, scaleX: 2, scaleY: 2 });
    expect(shifted.min[0]).toBeCloseTo(local.min[0] * 2 + 5, 6);
    expect(shifted.max[0]).toBeCloseTo(local.max[0] * 2 + 5, 6);
  });

  it('recentres artwork on its own bounds so placement starts centred', () => {
    const parsed = parse(svg('<rect x="10" y="10" width="10" height="10" fill="#ff0000"/>'));
    centerArtwork(parsed.objects);
    expect(parsed.objects[0].bounds).toEqual({ min: [-5, -5], max: [5, 5] });
    const flat = flattenGroups([groupsByColor(parsed.objects)[0]]);
    const xs = flat[0].contours[0].map(([x]) => x);
    expect(Math.min(...xs)).toBeCloseTo(-5, 6);
  });

  it('creates independent ids so grouping twice does not alias rows', () => {
    const first = groupsByColor(parse(layered).objects);
    const second = groupsByColor(parse(layered).objects);
    expect(first[0].id).not.toBe(second[0].id);
  });
});

describe('fitting artwork to a face', () => {
  it('scales imported artwork to the face instead of raw SVG units', () => {
    const parsed = parse(svg('<rect x="-300" y="-500" width="600" height="1000" fill="#ff0000"/>'));
    // The face is a 20 mm half-extent square; the artwork is 1000 units tall.
    expect(fitScale(parsed.objects, 20)).toBeCloseTo((20 * 0.9) / 1000, 9);
    expect(faceExtent([[[-15, -20], [15, -20], [15, 20], [-15, 20]]])).toBe(20);
  });
});

describe('artwork parked outside the artboard', () => {
  // Drawing apps often keep per-colour copies beside the artboard, as the real
  // Ruby Aviator file does; those copies are what compose the image. Every copy
  // carries the same drawing at its own slot, so alignment must recover the slot.
  const drawing = (dx: number, colour: string) => `
    <path d="M ${10 + dx} 10 H ${30 + dx} V 40 H ${10 + dx} Z" fill="${colour}"/>
    <path d="M ${40 + dx} 15 C ${50 + dx} 25 ${60 + dx} 25 ${70 + dx} 15 L ${70 + dx} 45 H ${40 + dx} Z" fill="${colour}"/>`;
  const sideBySide = svg(`
    <g id="art">${drawing(0, '#ff0000')}</g>
    <g id="black">${drawing(400, '#000000')}</g>
    <g id="navy">${drawing(800, '#0000ff')}</g>`);

  it('flags groups that lie wholly outside the viewBox', () => {
    const parsed = parse(sideBySide);
    expect(parsed.offCanvasGroups).toEqual(['black', 'navy']);
    expect(parsed.viewport.min[0]).toBeCloseTo(0, 6);
    expect(parsed.viewport.max[0]).toBeCloseTo(100, 6);
  });

  it('recovers each copy\'s slot so the layers line up', () => {
    const parsed = parse(sideBySide);
    const before = new Map(parsed.objects.map((object) => [object.color, { ...object.bounds }]));
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name), parsed.offCanvasGroups, parsed.viewport);
    expect(groups.every((group) => group.visible)).toBe(true);
    // Every layer must land on the red artwork's position, not merely inside the
    // canvas: a whole-copy offset is what leaves the colours side by side.
    const art = placedBounds(groups.filter((group) => group.name === 'art'));
    for (const group of groups.filter((entry) => entry.name !== 'art')) {
      const bounds = placedBounds([group]);
      expect(bounds.min[0]).toBeCloseTo(art.min[0], 0);
      expect(bounds.max[0]).toBeCloseTo(art.max[0], 0);
      expect(bounds.min[1]).toBeCloseTo(art.min[1], 0);
      expect(bounds.max[1]).toBeCloseTo(art.max[1], 0);
    }
    expect(before.size).toBeGreaterThan(0);
  });

  it('recovers each slot from filled area, not from boxes or vertices', () => {
    // The real Ruby Aviator file cannot be aligned by bounding box or by matching
    // vertices: each colour layer is a separately traced fill, so no vertex of a
    // layer lands on a reference vertex (0% at a 5-unit tolerance), and its box is
    // narrower and off-centre by its own amount. Only filled-area overlap finds
    // the slot. This fixture reproduces exactly that:
    //   - the reference is a 100x40 bar with an asymmetric 20-wide stem below it;
    //   - each layer covers only part of that footprint, offset by half a unit so
    //     no vertex coincides with the reference's;
    //   - the layers' boxes are all 47 wide, so bbox centring under-shifts them.
    const layer = (dx: number, colour: string) => `
      <rect x="${300.5 + dx}" y="0.5" width="47" height="39" fill="${colour}"/>
      <rect x="${320.5 + dx}" y="40.5" width="17" height="59" fill="${colour}"/>`;
    const parsed = parse(svg(`
      <g id="art"><rect x="0" y="0" width="100" height="40" fill="#ff0000"/><rect x="20" y="40" width="20" height="60" fill="#ff0000"/></g>
      <g id="a">${layer(0, '#000000')}</g>
      <g id="b">${layer(250, '#0000ff')}</g>`));
    expect(parsed.offCanvasGroups).toEqual(['a', 'b']);
    const original = new Map(parsed.objects.map((object) => [object, { x: object.bounds.min[0], y: object.bounds.min[1] }]));
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name), parsed.offCanvasGroups, parsed.viewport);
    const shifted = (name: string) => {
      const group = groups.find((entry) => entry.name === name)!;
      return Math.min(...group.objects.map((object) => object.bounds.min[0] - original.get(object)!.x));
    };
    // The true slots are 300.5 and 550.5; shifts are whole units, so each lands
    // within one of it. A bbox-centring implementation is about 25 units out on
    // both, which is the bug this guards against.
    expect(shifted('a')).toBeGreaterThanOrEqual(-301.5);
    expect(shifted('a')).toBeLessThanOrEqual(-299.5);
    expect(shifted('b')).toBeGreaterThanOrEqual(-551.5);
    expect(shifted('b')).toBeLessThanOrEqual(-549.5);
    // Alignment is horizontal only: every Y is untouched.
    for (const group of groups) for (const object of group.objects) {
      expect(object.bounds.min[1]).toBe(original.get(object)!.y);
    }
  });

  it('hides them when no canvas is known', () => {
    const parsed = parse(sideBySide);
    const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name), parsed.offCanvasGroups);
    expect(groups.map((group) => [group.name, group.visible])).toEqual([
      ['art', true], ['black', false], ['navy', false],
    ]);
  });

  it('leaves a file whose layers all share coordinates untouched', () => {
    const stacked = svg('<g id="a"><rect x="0" y="0" width="10" height="10" fill="#ff0000"/></g><g id="b"><rect x="5" y="0" width="10" height="10" fill="#00ff00"/></g>');
    const parsed = parse(stacked);
    expect(parsed.offCanvasGroups).toEqual([]);
    expect(groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name)).every((group) => group.visible)).toBe(true);
  });
});

describe('centring around visible artwork', () => {
  it('ignores off-canvas duplicates when centring and fitting', () => {
    const parsed = parse(svg('<g id="art"><rect x="0" y="0" width="20" height="20" fill="#ff0000"/></g><g id="copy"><rect x="800" y="0" width="20" height="20" fill="#00ff00"/></g>'));
    expect(parsed.offCanvasGroups).toEqual(['copy']);
    const visible = parsed.objects.filter((object) => object.group !== 'copy');
    centerArtwork(parsed.objects, visible);
    // The visible square ends up centred on the origin...
    expect(parsed.objects[0].bounds).toEqual({ min: [-10, -10], max: [10, 10] });
    // ...and the fit is driven by its 20-unit size, not the 820-unit spread.
    expect(fitScale(visible, 20)).toBeCloseTo(0.9, 6);
  });
});
