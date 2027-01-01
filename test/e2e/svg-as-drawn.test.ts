/**
 * End-to-end: a new SVG comes in as the browser draws it, and a saved drawing an older
 * reading got wrong stays as saved until Correct drawing (spec 0048, issues 121 and 137).
 */
import { mkdir, readFile } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { kernelReady } from '../../src/core/geometry';
import type { Artwork, parseArtwork } from '../../src/core/svg-artwork';
import { parse3mf } from '../../src/core/threemf';
import { openSection, startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg } from './fixtures';

/** The app's own reader, put on the page to compare it with the browser. */
interface ReaderWindow { reader: { kernelReady: typeof kernelReady; parseArtwork: typeof parseArtwork } }

const svg = (body: string, side = 100) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100" width="${side}" height="${side}">${body}</svg>`;
const STAR = '50,5 76,86 7,36 93,36 24,86';
const starPath = `M${STAR.replaceAll(' ', 'L')}Z`;

let harness: Harness;

describe('drawn beside the browser', () => {
  beforeAll(async () => {
    harness = await startHarness();
    await harness.page.addScriptTag({ type: 'module', content: `
      import { kernelReady } from '/src/core/geometry.ts';
      import { parseArtwork } from '/src/core/svg-artwork.ts';
      window.reader = { kernelReady, parseArtwork };` });
    await harness.page.waitForFunction(() => 'reader' in window);
  }, 180_000);
  afterAll(async () => { await harness?.close(); }, 60_000);

  /** How many of `side` × `side` pixels differ by more than `step` of 255 from Chromium's drawing of each file, in readings 3 and 4 and as new files are read. */
  const differing = (files: string[], side = 100, step = 64): Promise<{ three: number; four: number; now: number; ink: number }[]> => harness.page.evaluate(async ({ texts, side, step }) => {
    const { kernelReady, parseArtwork } = (window as unknown as ReaderWindow).reader;
    await kernelReady;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = side;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const pixels = (draw: () => void) => {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, side, side);
      draw();
      return context.getImageData(0, 0, side, side).data;
    };
    const different = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
      let count = 0;
      for (let i = 0; i < a.length; i += 4) if ([0, 1, 2].some((channel) => Math.abs(a[i + channel] - b[i + channel]) > step)) count++;
      return count;
    };
    const results = [];
    for (const text of texts) {
      const image = new Image();
      image.src = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
      await image.decode();
      const browser = pixels(() => context.drawImage(image, 0, 0));
      URL.revokeObjectURL(image.src);
      const reading = (parser?: number) => pixels(() => {
        let objects: Artwork[] = [];
        // An empty points list stops reading 3.
        try { ({ objects } = parseArtwork(text, { parser })); } catch (error) { if (parser !== 3) throw error; }
        for (const { color, contours } of objects) {
          const path = new Path2D();
          for (const ring of contours) {
            ring.forEach(([x, y], i) => (i ? path.lineTo(x, -y) : path.moveTo(x, -y)));
            path.closePath();
          }
          context.fillStyle = color;
          context.fill(path, 'evenodd');
        }
      });
      results.push({ three: different(reading(3), browser), four: different(reading(4), browser), now: different(reading(), browser), ink: different(pixels(() => {}), browser) });
    }
    return results;
  }, { texts: files, side, step });

  /**
   * How many points of each file's outline lie more than `reach` pixels from the edge of the shape in
   * Chromium. The files hold one shape each. This shows what the pixel count cannot: a shape 0.1 pixel
   * too large on every side changes no pixel by half. Only points are measured, because they are meant
   * to lie on the drawn curve, while the straight pieces between them cut inside it.
   */
  const pointsOff = (files: string[], reach: number): Promise<number[]> => harness.page.evaluate(async ({ texts, reach }) => {
    const { kernelReady, parseArtwork } = (window as unknown as ReaderWindow).reader;
    await kernelReady;
    const holder = document.createElement('div');
    document.body.append(holder);
    // Chromium's own answer is off by up to a tenth of a pixel, so it is asked about a larger drawing.
    const zoom = 25;
    const counts = texts.map((text) => {
      holder.innerHTML = text;
      const root = holder.querySelector('svg')!;
      for (const side of ['width', 'height']) root.setAttribute(side, String(Number(root.getAttribute(side)) * zoom));
      // Chromium does not give the outline of a copy, so it stands as the group SVG defines it to be.
      for (const use of root.querySelectorAll('use')) {
        const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        group.setAttribute('transform', `translate(${use.getAttribute('x')} ${use.getAttribute('y')})`);
        group.append(root.querySelector(use.getAttribute('href')!)!.cloneNode(true));
        use.replaceWith(group);
      }
      root.querySelector('defs')?.remove();
      const shape = root.querySelector<SVGGeometryElement>('rect, ellipse, path')!;
      // A line along the edge that reaches as far to each side, in pixels whatever the transform.
      shape.style.cssText = `stroke:#000;stroke-width:${2 * reach * zoom}px;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke`;
      const toShape = shape.getCTM()!.inverse();
      return parseArtwork(text).objects.flatMap(({ contours }) => contours.flat())
        .filter(([x, y]) => !shape.isPointInStroke(new DOMPoint(x * zoom, -y * zoom).matrixTransform(toShape))).length;
    });
    holder.remove();
    return counts;
  }, { texts: files, reach });

  it('AC6, 137: each corrected construct is drawn as Chromium draws it', async () => {
    const constructs: Record<string, string> = {
      'one-path star': `<path d="${starPath}"/>`,
      'nonzero star': `<path fill-rule="nonzero" d="${starPath}"/>`,
      'even-odd star': `<path fill-rule="evenodd" d="${starPath}"/>`,
      'fill rule in a style': `<style>.e{fill-rule:evenodd}</style><path class="e" d="${starPath}"/>`,
      'overlapping subpaths': '<path d="M10 10H60V60H10ZM40 40H90V90H40Z"/>',
      'subpaths drawn against each other': '<path d="M10 10H60V60H10ZM40 40V90H90V40Z"/>',
      'bow tie': '<path d="M10 10L90 90V10L10 90Z"/>',
      'nested rings the same way round': '<path d="M10 10H90V90H10ZM30 30H70V70H30Z"/>',
      'curve that loops': '<path d="M10 80C120 0 -20 0 90 80Z"/>',
      'late style': '<rect class="a" width="50" height="50"/><style>.a{fill:#ff0000}</style>',
      'two late styles in order': '<rect class="a" width="50" height="50"/><style>.a{fill:#ff0000}</style><g><style>.a{fill:#0000ff}</style></g>',
      'styled link': '<a fill="#ff0000" transform="translate(20 20)"><rect width="50" height="50"/></a>',
      'styled switch': '<switch fill="#ff0000"><rect width="50" height="50"/></switch>',
      'styled symbol': '<symbol id="s" fill="#ff0000" overflow="visible"><rect width="50" height="50"/></symbol><use href="#s" x="20"/>',
      'one symbol in two colours': '<symbol id="s" fill="currentColor" overflow="visible"><rect width="30" height="30"/></symbol><use href="#s" color="blue"/><use href="#s" x="50" color="red"/>',
      'currentColor from a class': '<style>.c{color:#00aa00}</style><g class="c"><circle cx="50" cy="50" r="30" fill="currentColor"/></g>',
      'currentColor without a colour': '<rect width="50" height="50" fill="currentColor"/>',
      pill: '<rect x="5" y="30" width="80" height="30" rx="60"/>',
      'one radius': '<rect x="5" y="30" width="80" height="30" ry="12"/>',
      'negative size': '<rect width="-40" height="40"/><rect x="50" width="30" height="30"/>',
      'transforms with commas': '<rect width="40" height="20" transform="translate(50,10),rotate(45)"/>',
      'transforms with spaces': '<rect width="40" height="20" transform="translate (50,10) rotate (45)"/>',
      'unspaced points': '<g transform="translate(50 50)"><polygon points="-20-10 20-10 0 20"/></g>',
      'spaces before commas': '<polygon points="10 ,10 90 ,10 50 ,80"/>',
      'no points': '<polygon points=""/><rect width="40" height="40"/>',
    };
    const results = await differing(Object.values(constructs).map((body) => svg(body)));
    const wrong = Object.keys(constructs).filter((_, i) => results[i].now > 60 || !results[i].ink);
    expect(wrong).toEqual([]);
  }, 120_000);

  it('AC21, 121: each shape is the size and in the place Chromium draws it, under every transform', async () => {
    const shapes: Record<string, string> = {
      'rounded bar, 40 by 10': '<rect width="40" height="10" rx="5"/>',
      'rounded bar in mm': '<rect width="10mm" height="2.5mm" rx="1.25mm"/>',
      'corner radius over half the height': '<rect width="40" height="10" rx="20"/>',
      'rectangle': '<rect width="40" height="20"/>',
      'ellipse': '<ellipse cx="20" cy="15" rx="18" ry="8"/>',
      'bar with arcs for ends': '<path d="M5 0H35A5 5 0 0 1 35 10H5A5 5 0 0 1 5 0Z"/>',
      'bar with arcs for ends, drawn backwards': '<path d="M5 0A5 5 0 0 0 5 10H35A5 5 0 0 0 35 0Z"/>',
      'large tilted arc': '<path d="M20 20L30 20A10 6 30 1 1 20 10Z"/>',
      'large tilted arc, drawn backwards': '<path d="M20 20L20 10A10 6 30 1 0 30 20Z"/>',
      'path that ends in a curve': '<path d="M0 20H30V0C20 -10 10 10 0 20"/>',
      'path that ends in an arc': '<path d="M35 20L20 0L5 20A15 10 0 0 0 35 20"/>',
      'path that ends in a smooth curve': '<path d="M0 30V0Q20 0 20 10S30 30 0 30"/>',
      'S after Z': '<path d="M0 0C10 20 20 20 20 0ZS40 10 30 30L0 30Z"/>',
      'T after C': '<path d="M0 0C0 10 10 20 20 10T40 30L0 40Z"/>',
      'S after an arc of no length': '<path d="M0 0C5 20 20 20 20 10A5 5 0 0 1 20 10S40 0 40 30L0 30Z"/>',
      'copy': '<defs><path id="u" d="M5 0A8 5 20 0 0 5 10H35A8 5 20 0 0 35 0Z" transform="scale(1.1 .9)"/></defs><use href="#u" x="3" y="4"/>',
    };
    const transforms = [
      'translate(30 30)', 'translate(40 30) rotate(30)', 'translate(30,50),rotate(-40)', 'rotate(30 50 50) translate(30 30)',
      'matrix(1 0 0 1 30 30)', 'matrix(.866 .5 -.5 .866 40 30)', 'matrix(-1 0 0 1 70 30)', 'matrix(1 0 0 -1 30 70)', 'matrix(.6 .8 .8 -.6 20 40)',
      'translate(20 20) scale(1.4)', 'translate(20 20) scale(1.5 .8)', 'translate(30 30) scale(1.2 .7) rotate(30)',
      'translate(70 30) scale(-1 1) rotate(20)', 'matrix(1 .3 .4 1 20 20)', 'translate(20 30) skewX(30)',
    ];
    const cases = Object.entries(shapes).flatMap(([name, body]) => transforms.map((transform) => ({ name: `${name}, ${transform}`, body: `<g transform="${transform}">${body}</g>` })));
    // Four pixels to a unit, and half a pixel counts: an eighth of a unit. The 24 pieces a curve gets
    // at most leave the longest one here 0.05 off, a fifth of a pixel.
    const files = cases.map(({ body }) => svg(body, 400));
    const results = await differing(files, 400, 128);
    const wrong = (reading: 'four' | 'now') => cases.flatMap(({ name }, i) => (results[i][reading] > 40 ? [`${name}: ${results[i][reading]}`] : []));
    expect(wrong('now')).toEqual([]);
    // So that count misses a size or place a tenth of a pixel off; this does not. The farthest points, 0.07
    // off, are where two curves cross: there the straight pieces meet, not the curves.
    const off = await pointsOff(files, 0.075);
    expect(cases.flatMap(({ name }, i) => (off[i] ? [`${name}: ${off[i]} points`] : []))).toEqual([]);
    expect(results.every(({ ink }) => ink > 1000)).toBe(true);
    // Worth having only while it holds shapes that needed correcting.
    expect(wrong('four').length).toBeGreaterThan(60);
  }, 240_000);

  it('AC7: no generated file that reading 3 gets right is wrong now, and none is wrong', async () => {
    const files = generated(600);
    const results = await differing(files.map((body) => svg(body)));
    const report = (test: (result: (typeof results)[number]) => boolean) => files.filter((_, i) => test(results[i])).slice(0, 5);
    expect(report(({ three, now }) => three <= 60 && now > 60)).toEqual([]);
    expect(report(({ now }) => now > 60)).toEqual([]);
    // The set is worth having only while it holds files that needed correcting.
    expect(results.filter(({ three }) => three > 60).length).toBeGreaterThan(200);
    expect(results.filter(({ three }) => three <= 60).length).toBeGreaterThan(50);
  }, 240_000);
});

/** Files that mix the corrected constructs with plain shapes and `<use>`, the same on every run. */
function generated(count: number): string[] {
  let seed = 48;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
  const one = <T>(items: readonly T[]): T => items[int(0, items.length - 1)];
  const maybe = (chance: number, text: string) => (random() < chance ? text : '');
  const color = () => one(['#ff0000', '#0000ff', 'lime', 'rgb(160,0,160)', 'black']);
  const fill = () => one([...Array<string>(4).fill(''), `fill="${color()}"`, `fill="${color()}"`, 'fill="currentColor"', `style="fill:${color()}"`, 'class="a"', 'class="b"', 'fill="none"']);
  const rule = () => one(['', 'fill-rule="evenodd"', 'fill-rule="nonzero"']);
  const transform = () => maybe(0.3, `transform="${one(['translate(10,5),rotate(20)', 'translate (8 4)', 'rotate(15),scale(0.8)', 'translate(5 5) scale (.7)', 'matrix(.8 0 0 .8 9 0)'])}"`);
  const corners = (n: number) => Array.from({ length: n }, () => [int(2, 98), int(2, 98)]);
  const points = (list: number[][]) => one([
    () => list.map(([x, y]) => `${x},${y}`).join(' '), () => list.map(([x, y]) => `${x} ,${y}`).join(' '),
    () => list.flat().join(' '), () => list.map(([x, y]) => `+${x}+${y}`).join(''),
  ])();
  const shape = (): string => one([
    () => `<rect x="${int(0, 50)}" y="${int(0, 50)}" width="${int(8, 50)}" height="${int(8, 50)}" ${maybe(0.5, `rx="${int(0, 40)}"`)} ${maybe(0.2, `ry="${int(0, 40)}"`)} ${fill()} ${transform()}/>`,
    () => `<rect x="40" y="40" width="${one([-20, 0, 30])}" height="${one([-10, 20])}" ${fill()}/>`,
    () => `<circle cx="${int(20, 80)}" cy="${int(20, 80)}" r="${int(0, 20)}" ${fill()} ${transform()}/>`,
    () => `<polygon points="${maybe(0.9, points(corners(int(3, 6))))}" ${fill()} ${rule()} ${transform()}/>`,
    () => `<path d="${Array.from({ length: int(1, 3) }, () => `M${corners(int(3, 6)).map((corner) => corner.join(' ')).join('L')}Z`).join('')}" ${rule()} ${transform()}/>`,
    () => `<path d="M${int(5, 40)} ${int(40, 95)}C${corners(2).flat().join(' ')} ${int(60, 95)} ${int(40, 95)}Z" ${fill()} ${rule()}/>`,
    () => `<line x1="${int(5, 40)}" y1="${int(5, 95)}" x2="${int(60, 95)}" y2="${int(5, 95)}" stroke="${one(['currentColor', color()])}" stroke-width="${int(3, 9)}"/>`,
  ])();
  // Non-goals of 0048 the set leaves out: a link directly in a link or a <switch>, of which Chromium
  // draws less, and a line under a transform that skews it.
  const tree = (depth: number, tags = ['g', 'a', 'switch']): string => {
    if (!depth || random() < 0.4) return shape();
    const tag = one(tags);
    const children = Array.from({ length: tag === 'switch' ? 1 : int(1, 3) }, () => tree(depth - 1, tag === 'g' ? undefined : ['g', 'switch'])).join('');
    return `<${tag} ${fill()} ${maybe(0.4, `color="${color()}"`)} ${maybe(0.2, 'fill-rule="evenodd"')} ${transform()} ${maybe(0.05, 'display="none"')}>${children}</${tag}>`;
  };
  return Array.from({ length: count }, () => {
    const body = Array.from({ length: int(1, 3) }, () => tree(2));
    if (random() < 0.5) {
      const tag = one(['symbol', 'g']);
      const symbol = `<${tag} id="s" ${tag === 'symbol' ? 'overflow="visible"' : ''} ${fill()}>${shape()}</${tag}>`;
      body.push(tag === 'g' ? `<defs>${symbol}</defs>` : symbol, ...Array.from({ length: int(1, 2) }, () => `<use href="#s" x="${int(-10, 20)}" ${maybe(0.6, `color="${color()}"`)} ${transform()}/>`));
    }
    body.splice(int(0, body.length), 0, `<style>.a{fill:${color()}}</style>`);
    body.splice(int(0, body.length), 0, `<style>.b{fill:currentColor}.a{fill:${color()}}</style>`);
    return body.join('');
  });
}

describe('a saved drawing an older reading got wrong', () => {
  beforeEach(async () => { harness = await startHarness(); }, 180_000);
  afterEach(async () => { await harness?.close(); }, 60_000);

  it('AC21: a project saved on reading 4 opens unchanged and names the shapes, until the button corrects them', async () => {
    await open('1bc43b6');
    const wrong = 'logo.svg on Top is not drawn as in the file: #leaf, #wave and #tab are wrong. It is kept as you saved it.';
    expect(await notices().locator('.sc-text').innerText()).toBe(wrong);
    expect(await saved()).toEqual([[4, [1, 4]]]);
    await shoot('1bc43b6-before');
    await notices().getByRole('button', { name: 'Correct drawing' }).click();
    await report('logo.svg on Top is now drawn as in the file.').waitFor();
    expect(await notices().count()).toBe(0);
    await shoot('1bc43b6-after');
    await generate();
    expect(await saved()).toEqual([[5, [1, 4]]]);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  const MISREAD = 'logo.svg on Top and Left is not drawn as in the file: #badge and polygon 1 are wrong. It is kept as you saved it.';
  /** A project as that build wrote it: v0.2.0 on reading 2, 43bf9c9 on reading 3, 1bc43b6 on reading 4. */
  const project = (name: string) => readFile(new URL(`../project-${name}-drawing.inlayr`, import.meta.url), 'utf8');
  const notices = () => harness.page.locator('.sc-drawing');
  const transient = (text: string) => harness.page.locator('.sc-transient').filter({ hasText: text });
  const report = (text: string) => harness.page.locator('.sc-report').filter({ hasText: text });
  const shapes = () => harness.page.locator('#artworkList .artwork-count').innerText();

  async function open(name: string) {
    await harness.upload('#projectFile', 'logo.inlayr', await project(name));
    await notices().waitFor({ timeout: 60_000 });
  }

  async function generate() {
    await harness.page.click('#generate');
    await harness.page.waitForFunction(() => window.inlayr.viewMode() === 'result', undefined, { timeout: 60_000 });
  }

  /** The reading and the number of shapes in each group, per face, as a saved project holds them. */
  async function saved(): Promise<[number, number[]][]> {
    const { page } = harness;
    const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    const { faces } = JSON.parse(await readFile((await download.path())!, 'utf8')) as
      { faces: { artworks: { parser: number }[]; groups: { objectIndexes: number[] }[] }[] };
    return faces.map(({ artworks, groups }) => [artworks[0].parser, groups.map((group) => group.objectIndexes.length)]);
  }

  /** Set to a folder to save the pictures a PR needs. */
  async function shoot(name: string) {
    const folder = process.env.INLAYR_SHOTS;
    if (!folder) return;
    await mkdir(folder, { recursive: true });
    await harness.page.waitForTimeout(400);
    await harness.page.screenshot({ path: `${folder}/${name}.png` });
  }

  it.each([['v0.2.0', 2], ['43bf9c9', 3]] as const)('AC12, AC13: %s opens unchanged, and one button corrects both faces', async (name, parser) => {
    const { page } = harness;
    await open(name);
    expect(await shapes()).toBe('3 obj');
    expect(await notices().locator('.sc-text').innerText()).toBe(MISREAD);
    expect(await page.locator('#artworkList .artwork-misread').innerText()).toContain(MISREAD);
    expect(await saved()).toEqual([[parser, [1, 2]], [parser, [1, 2]]]);
    await shoot(`${name}-before`);

    const depth = await page.evaluate(() => window.inlayr.undoDepth());
    await notices().getByRole('button', { name: 'Correct drawing' }).click();
    await report('logo.svg on Top and Left is now drawn as in the file.').waitFor();
    expect(await shapes()).toBe('4 obj');
    expect(await notices().count()).toBe(0);
    expect(await page.locator('.artwork-misread').count()).toBe(0);
    expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(depth + 1);
    await shoot(`${name}-after`);

    await page.click('#undo');
    await notices().waitFor();
    expect(await shapes()).toBe('3 obj');
    // The button beside the file does the same.
    await openSection(page, 'filesSection');
    await page.locator('#artworkList .correct-artwork').click();
    await expect.poll(shapes).toBe('4 obj');
    await generate();
    expect(await saved()).toEqual([[5, [1, 3]], [5, [1, 3]]]);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('AC12: the notice stays through Generate, other faces and a narrow window, and the export repeats it', async () => {
    const { page } = harness;
    await open('43bf9c9');
    await page.locator('#filesSection > summary').click();
    expect(await page.locator('#filesSection').evaluate((element) => (element as HTMLDetailsElement).open)).toBe(false);
    await openSection(page, 'facesSection');
    await page.locator('#faces .face').nth(0).locator('.activate').click();
    await generate();
    await page.waitForTimeout(10_000);
    expect(await notices().locator('.sc-text').innerText()).toBe(MISREAD);
    expect(await page.isEnabled('#export3mf')).toBe(true);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
    await download.path();
    await transient(MISREAD).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    const toggle = page.locator('#statusToggle[aria-expanded="false"]');
    if (await toggle.isVisible()) await toggle.click();
    await notices().getByRole('button', { name: 'Correct drawing' }).scrollIntoViewIfNeeded();
    expect(await notices().evaluate((element) => {
      const { left, right } = element.getBoundingClientRect();
      return left >= 0 && right <= window.innerWidth && element.scrollWidth <= element.clientWidth;
    })).toBe(true);
    await shoot('narrow');
  }, 180_000);

  it('removing the drawing takes its notice away, and a swap for a corrected file needs no correction', async () => {
    const { page } = harness;
    await open('43bf9c9');
    const fixed = JSON.parse(await project('43bf9c9')).faces[0].artworks[0].text.replace('rx="20"', 'rx="5"').replace('2 ,20 12 ,20 7 ,30', '2,20 12,20 7,30');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#artworkList .replace-artwork')]);
    await chooser.setFiles({ name: 'fixed.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(fixed) });
    await report('Replaced logo.svg with fixed.svg on Left').waitFor();
    await expect.poll(() => notices().locator('.sc-text').innerText()).toBe(MISREAD.replace('Top and Left', 'Top'));
    expect(await page.locator('.artwork-misread').count()).toBe(0);
    await openSection(page, 'facesSection');
    await page.locator('#faces .face').nth(0).locator('.delete').click();
    await expect.poll(() => notices().count()).toBe(0);
  }, 180_000);

  /**
   * A project with all 16 print slots in use. Reading 3 drew Leaf, Rose and Snow white and Mixed
   * black; the maker chose orange for Rose. Snow is white in the file too unless `snow` says otherwise.
   */
  async function openFull(snow = '#ffffff') {
    const cell = (i: number, attributes: string) => `<rect x="${i % 5 * 20}" y="${Math.floor(i / 5) * 20}" width="14" height="14" ${attributes}/>`;
    const others = Array.from({ length: 12 }, (_, i) => `#${(0x204060 + i * 0x0b0703).toString(16)}`);
    const groups: [name: string, shapes: number, color: string, body: string][] = [
      ['Leaf', 1, '#ffffff', cell(0, 'color="#00aa00" fill="currentColor"')],
      ['Rose', 1, '#ff8800', cell(1, 'color="#ff00aa" fill="currentColor"')],
      ['Snow', 1, '#ffffff', cell(2, `color="${snow}" fill="currentColor"`)],
      ['Mixed', 3, '#000000', cell(3, 'class="b"') + cell(4, 'class="b"') + cell(5, 'class="r"')],
      ...others.map((color, i): [string, number, string, string] => [`Other ${i + 1}`, 1, color, cell(i + 6, `fill="${color}"`)]),
    ];
    const colors = ['#aab5c4', '#ffffff', '#ff8800', '#000000', ...others];
    const saved = JSON.parse(await project('43bf9c9'));
    const [face] = saved.faces, [template] = face.groups;
    let next = 0;
    face.artworks = [{ name: 'art.svg', strokeMode: 'fill', parser: 3,
      text: svg(`${groups.map(([id, , , body]) => `<g id="${id}">${body}</g>`).join('')}<style>.b{fill:#0066ff}.r{fill:#ff00aa}</style>`) }];
    face.shared = { ...face.shared, scaleX: 0.15, scaleY: 0.15 };
    face.groups = groups.map(([name, count, color], i) => ({
      ...template, id: `group-${i + 1}`, name, color, slot: colors.indexOf(color) + 1, objectIndexes: Array.from({ length: count }, () => next++),
    }));
    Object.assign(saved, { version: 15, faces: [face], activeFaceId: face.id, slots: colors.map((color, i) => ({ color, name: `Filament ${i + 1}` })) });
    await harness.upload('#projectFile', 'full.inlayr', JSON.stringify(saved));
    await notices().waitFor({ timeout: 60_000 });
    return others;
  }
  const swatches = () => harness.page.locator('#groups .color').evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  const slotCount = () => harness.page.locator('input.slotColor').count();
  /** The colours of the exported bodies, without the model's. */
  async function exported(): Promise<string[]> {
    const { page } = harness;
    await generate();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
    const bytes = new Uint8Array(await readFile((await download.path())!));
    return parse3mf(bytes.buffer).slice(1).map(({ color }) => color).sort();
  }

  it('AC13: with all 16 slots in use, each group prints its corrected colour and the message names what changed', async () => {
    const { page } = harness;
    const others = await openFull('#00aa00');
    const before = ['#ffffff', '#ff8800', '#ffffff', '#000000', ...others];
    expect(await swatches()).toEqual(before);
    await notices().getByRole('button', { name: 'Correct drawing' }).click();
    await report('is now drawn as in the file.').waitFor();
    expect(await report('').locator('.sc-text').innerText()).toBe('art.svg on Top is now drawn as in the file. '
      + '3 groups took the corrected colour: Leaf, Snow and Mixed. 1 group keeps the colour it had, not the corrected one: Rose.');
    const after = ['#00aa00', '#ff8800', '#00aa00', '#0066ff', ...others];
    expect(await swatches()).toEqual(after);
    await expect.poll(() => page.evaluate(() => window.inlayr.previewBounds().map(({ color }) => color).sort())).toEqual([...after].sort());
    await shoot('colours-message');
    expect(await exported()).toEqual([...after].sort());
    expect(await slotCount()).toBe(16);
    await page.click('#undo');
    await expect.poll(swatches).toEqual(before);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('AC13: when no slot can take a corrected colour it says so, and the group gets it once a slot is free', async () => {
    const { page } = harness;
    const others = await openFull();
    await notices().getByRole('button', { name: 'Correct drawing' }).click();
    await report('All 16 print slots are in use').waitFor();
    expect(await report('').locator('.sc-text').innerText()).toBe('art.svg on Top is now drawn as in the file. 1 group took the corrected colour: Mixed. '
      + '1 group keeps the colour it had, not the corrected one: Rose. All 16 print slots are in use, so Leaf still has the wrong colour. '
      + 'Choose a colour a slot already has, or free a slot in Settings and choose Use artwork colour.');
    expect(await swatches()).toEqual(['#ffffff', '#ff8800', '#ffffff', '#0066ff', ...others]);
    await shoot('slots-full');

    await openSection(page, 'settingsSection');
    await page.getByRole('button', { name: 'Merge… slot 16' }).click();
    await page.locator('.slotMerge select').selectOption('15');
    await page.locator('.slotMerge button[type=submit]').click();
    await expect.poll(slotCount).toBe(15);
    const leaf = page.locator('#groups .group').first();
    await leaf.locator('.fold').click();
    await leaf.locator('.useArtwork').click();
    const fixed = ['#00aa00', '#ff8800', '#ffffff', '#0066ff', ...others.slice(0, 11), others[10]];
    await expect.poll(swatches).toEqual(fixed);
    expect(await exported()).toEqual([...fixed].sort());
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('a new star keeps its middle and an ordinary SVG shows no notice', async () => {
    const { page } = harness;
    await harness.upload('#model', 'box.stl', boxStl());
    await transient('Click a flat face').waitFor();
    await page.mouse.click(900, 450);
    await transient('Added Face 1').waitFor();
    await harness.upload('#svg', 'star.svg', svg(`<polygon id="star" points="${STAR}" fill="#cc0000"/>`));
    await transient('star.svg onto Face 1').waitFor();
    await generate();
    await shoot('star');
    await harness.upload('#svg', 'wolf.svg', oneGroupSvg);
    await transient('wolf.svg onto Face 1').waitFor();
    expect(await notices().count()).toBe(0);
    expect(await page.locator('.artwork-misread').count()).toBe(0);
  }, 180_000);
});
