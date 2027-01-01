/**
 * The placement view must show the shapes the generated result will have. Where artwork overlaps,
 * the same shape is on top, whatever rebuilt the preview: both views are read back from the canvas.
 * A shape moved between groups is drawn where it now belongs without a Generate.
 */

import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { boxStl } from './fixtures';
import { groupByFill, openSection, startHarness, type Harness } from './harness';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string) =>
  harness.page.waitForFunction((needle) => document.getElementById('statusItems')!.innerText!.includes(needle), text, { timeout: 60_000 });

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
const square = (x: number, fill: string) => `<rect x="${x}" y="${x}" width="60" height="60" fill="${fill}"/>`;
/** Three stepped squares, drawn back to front. */
const stack = svg(`<g id="back">${square(0, '#ff0000')}</g><g id="middle">${square(20, '#00ff00')}</g>`
  + `<g id="front">${square(40, '#0000ff')}</g>`);

async function load(artwork: string): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await waitStatus('Click a flat face');
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await addSvg('art.svg', artwork);
}

async function addSvg(name: string, artwork: string): Promise<void> {
  await harness.page.setInputFiles('#svg', { name, mimeType: 'image/svg+xml', buffer: Buffer.from(artwork) });
  await waitStatus(`${name} onto Face`);
}

/** Canvas colours where two or more groups lie, away from every edge and the gizmo's axes. */
async function overlapColours(view: 'top' | 'bottom'): Promise<number[][]> {
  const { page } = harness;
  await page.evaluate((name) => window.inlayr.setView(name), view);
  await page.mouse.move(400, 880);
  await page.waitForFunction(() => !window.inlayr.cameraState().moving);
  await page.waitForTimeout(250);
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const at = (u: number, v: number) => window.inlayr.groupsAtPoint(u, v).join();
    const rect = window.inlayr.canvasRect();
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    const scale = image.width / window.innerWidth;
    const colours: number[][] = [];
    for (let u = -9.875; u < 10; u += 0.25) {
      for (let v = -9.875; v < 10; v += 0.25) {
        const groups = at(u, v);
        if (!groups.includes(',') || Math.abs(u) < 1.5 || Math.abs(v) < 1.5) continue;
        if ([[-0.4, 0], [0.4, 0], [0, -0.4], [0, 0.4]].some(([du, dv]) => at(u + du!, v + dv!) !== groups)) continue;
        const point = window.inlayr.faceScreenPoint(null, u, v)!;
        const pixel = context.getImageData(Math.round((rect.x + point.x) * scale), Math.round((rect.y + point.y) * scale), 1, 1).data;
        colours.push([pixel[0]!, pixel[1]!, pixel[2]!]);
      }
    }
    return colours;
  }, png);
}

/** Compares the placement view as it stands with the result Generate then shows, and goes back. */
async function expectSameOnTop(step: string, view: 'top' | 'bottom' = 'top'): Promise<void> {
  const { page } = harness;
  // No selection: its glow and outlines are placement-only.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.inlayr.selectionIds())).toEqual([]);
  const before = await overlapColours(view);
  await page.click('#generate');
  await page.waitForFunction(() => window.inlayr.viewMode() === 'result');
  const after = await overlapColours(view);
  await page.click('#viewResult');
  await page.waitForFunction(() => window.inlayr.viewMode() === 'placement');
  expect(after.length, step).toBeGreaterThan(8);
  expect(before.length, step).toBe(after.length);
  const differ = before.filter((colour, i) => colour.some((channel, c) => Math.abs(channel - after[i]![c]!) > 40));
  expect(differ.length, `${step}: ${differ.length} of ${after.length} overlap points differ`).toBe(0);
}

const names = () => harness.page.evaluate(() => window.inlayr.faces()[0]!.groups);
const rows = () => harness.page.locator('#groups fieldset.group');

async function nameGroup(name: string): Promise<void> {
  const dialog = harness.page.getByRole('dialog', { name: 'New group' });
  await dialog.getByLabel('Group name').fill(name);
  await dialog.getByRole('button', { name: 'Create group' }).click();
  await dialog.waitFor({ state: 'detached' });
}

async function newGroupFromFirst(name: string): Promise<void> {
  const first = rows().first();
  if (await first.locator('.fold').getAttribute('aria-expanded') !== 'true') await first.locator('.fold').click();
  await first.locator('.target').selectOption('__new');
  await nameGroup(name);
}

it('keeps the order through New group, merge, undo and redo', async () => {
  const { page } = harness;
  await load(stack);
  await expectSameOnTop('as loaded');

  await newGroupFromFirst('base');
  await expect.poll(names).toEqual(['base', 'middle', 'front']);
  await expectSameOnTop('New group');
  await page.click('#undo');
  await expect.poll(names).toEqual(['back', 'middle', 'front']);
  await expectSameOnTop('undo');
  await page.click('#redo');
  await expect.poll(names).toEqual(['base', 'middle', 'front']);
  await expectSameOnTop('redo');

  await page.check('input[name=scope][value=group]');
  await rows().nth(0).locator('legend .count').click();
  await rows().nth(1).locator('legend .count').click({ modifiers: ['Shift'] });
  await page.click('#merge');
  await nameGroup('badge');
  await expect.poll(names).toEqual(['badge', 'front']);
  await expectSameOnTop('merge');
  expect(harness.failures).toEqual([]);
}, 240_000);

/** World x extent of each drawn preview mesh, which tells the three squares apart. */
const drawn = () => harness.page.evaluate(() => window.inlayr.previewBounds()
  .map(({ min, max }) => [Math.round(min[0]! * 100) / 100, Math.round(max[0]! * 100) / 100]));

async function unfolded(index: number) {
  const card = rows().nth(index);
  if (await card.locator('.fold').getAttribute('aria-expanded') !== 'true') await card.locator('.fold').click();
  return card;
}

const hide = async (index: number) => (await unfolded(index)).locator('.visible').uncheck();

/** Moves every shape of one group card into another group, through the card's own control. */
const moveInto = async (from: number, to: string) => (await unfolded(from)).locator('.target').selectOption({ label: to });

async function exported3mf(): Promise<Buffer> {
  const { page } = harness;
  await page.click('#generate');
  await page.waitForFunction(() => window.inlayr.viewMode() === 'result');
  const download = page.waitForEvent('download');
  await page.click('#export3mf');
  return readFile(await (await download).path());
}

it('draws a shape moved between hidden and visible groups in the draft preview', async () => {
  const { page } = harness;
  const apart = (x: number, fill: string) => `<rect x="${x}" y="40" width="20" height="20" fill="${fill}"/>`;
  await load(svg(`<g id="left">${apart(0, '#ff0000')}</g><g id="middle">${apart(40, '#00ff00')}</g>`
    + `<g id="right">${apart(80, '#0000ff')}</g>`));
  await expect(page.locator('#draft').isChecked()).resolves.toBe(true);
  await expect.poll(async () => (await drawn()).length).toBe(3);
  const [left, middle, right] = await drawn();

  await hide(2);
  await expect.poll(drawn).toEqual([left, middle]);
  // Hidden into visible: the card that receives it keeps its id, depth and colour.
  await moveInto(2, 'left');
  await expect.poll(drawn).toEqual([[left![0], right![1]], middle]);

  // And back out of sight, into a hidden group.
  await hide(1);
  await expect.poll(drawn).toEqual([[left![0], right![1]]]);
  await moveInto(0, 'middle');
  await expect.poll(names).toEqual(['middle']);
  await expect.poll(drawn).toEqual([]);
  expect(await page.evaluate(() => window.inlayr.viewMode())).toBe('placement');
  expect(harness.failures).toEqual([]);
}, 240_000);

it('exports the same bytes after a move with the draft preview off', async () => {
  const { page } = harness;
  await load(stack);
  await hide(2);
  await moveInto(2, 'back');
  await expect.poll(names).toEqual(['back', 'middle']);
  const draft = await exported3mf();

  await page.click('#viewResult');
  await openSection(page, 'settingsSection');
  await page.uncheck('#draft');
  expect((await exported3mf()).equals(draft)).toBe(true);
  expect(harness.failures).toEqual([]);
}, 240_000);

it('keeps the order after By fill colour, in the draft and the trimmed preview', async () => {
  const { page } = harness;
  // "mix" is drawn under "front" and splits into two new groups.
  await load(svg(`<g id="mix">${square(0, '#ff0000')}${square(20, '#00ff00')}</g><g id="front">${square(40, '#0000ff')}</g>`));
  await groupByFill(page);
  await expect.poll(async () => (await names()).length).toBe(3);
  await expectSameOnTop('By fill colour');
  await openSection(page, 'settingsSection');
  await page.uncheck('#draft');
  await expectSameOnTop('trimmed preview');
  expect(harness.failures).toEqual([]);
}, 240_000);

it('keeps the order with two SVGs, typed text and a copied face', async () => {
  const { page } = harness;
  await load(svg(`<g id="back">${square(0, '#ff0000')}${square(40, '#ff0000')}</g>`));
  await addSvg('second.svg', svg(`<g id="front">${square(20, '#00ff00')}</g>`));
  await expectSameOnTop('two SVGs');
  // Replacing the first SVG rebuilds its preview after the second one's.
  await addSvg('art.svg', svg(`<g id="under">${square(0, '#ff0000')}${square(40, '#ff0000')}</g>`));
  await expectSameOnTop('first SVG replaced');

  await page.locator('details.text summary').click();
  await page.locator('#textValue').fill('MMM');
  await page.locator('#textSize').fill('8');
  await page.locator('#addText').click();
  await waitStatus('Added "MMM"');
  await addSvg('art.svg', svg(`<g id="below">${square(0, '#ff0000')}${square(40, '#ff0000')}</g>`));
  await expectSameOnTop('text over a replaced SVG');

  await openSection(page, 'facesSection');
  const face = page.locator('.face.active');
  await face.locator('.layout-row summary').click();
  await face.locator('.copy-layout').click();
  await openSection(page, 'facesSection');
  if (!await face.locator('.paste-layout').isVisible()) await face.locator('.layout-row summary').click();
  await face.locator('.paste-layout').click();
  await waitStatus('Pasted layout onto Face 1');
  await expectSameOnTop('pasted layout');

  await page.evaluate(() => window.inlayr.setView('bottom'));
  // The pick casts from the camera as last rendered.
  await page.waitForTimeout(500);
  const model = (await page.evaluate(() => window.inlayr.modelScreenBox()))!;
  // Near a corner: Face 1's artwork, straight behind, claims a press in the middle.
  await page.mouse.click(model.x + 6, model.y + 6);
  await waitStatus('Added Face 2');
  await addSvg('other.svg', svg(`<g id="old">${square(0, '#ff0000')}</g>`));
  await openSection(page, 'facesSection');
  await page.locator('.face:not(.active) .activate').click();
  await waitStatus('Face 1 active');
  const row = page.locator('.face.active .layout-row');
  await row.locator('summary').click();
  const target = await page.evaluate(() => window.inlayr.faces()[1]!.id);
  await row.locator('.artwork-target').selectOption(target);
  await row.locator('.apply-artwork').click();
  await waitStatus('on Face 2');
  await openSection(page, 'facesSection');
  if (await page.evaluate(() => window.inlayr.activeFaceId()) !== target) {
    await page.locator('.face:not(.active) .activate').click();
  }
  await expectSameOnTop('copied face', 'bottom');
  expect(harness.failures).toEqual([]);
}, 240_000);

/** Steps of 255 over one flat top: what the lamps' glint adds, and what blending over its corners does. */
const FLAT = 4, BLENDED = 8;

/** How much the brightness of the drawing varies over its top, in steps of 255. */
async function topSpread(): Promise<number> {
  const { page } = harness;
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.inlayr.setView('top'));
  await page.mouse.move(400, 880);
  await page.waitForFunction(() => !window.inlayr.cameraState().moving);
  await page.waitForTimeout(250);
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const rect = window.inlayr.canvasRect();
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    const scale = image.width / window.innerWidth;
    const reds: number[] = [];
    for (let u = -9.875; u < 10; u += 0.25) {
      for (let v = -9.875; v < 10; v += 0.25) {
        // Inside the drawing and off the gizmo's axes.
        if (Math.abs(u) < 1.5 || Math.abs(v) < 1.5) continue;
        if ([[-0.4, 0], [0.4, 0], [0, -0.4], [0, 0.4]].some(([du, dv]) => !window.inlayr.groupsAtPoint(u + du!, v + dv!).length)) continue;
        const point = window.inlayr.faceScreenPoint(null, u, v)!;
        reds.push(context.getImageData(Math.round((rect.x + point.x) * scale), Math.round((rect.y + point.y) * scale), 1, 1).data[0]!);
      }
    }
    if (reds.length < 50) throw new Error(`Only ${reds.length} points on the drawing`);
    return Math.max(...reds) - Math.min(...reds);
  }, png);
}

it('shades a newly loaded drawing flat in both views, and one from a saved project as before', async () => {
  const { page } = harness;
  const view = async (button: string, mode: 'result' | 'placement') => {
    await page.click(button);
    await page.waitForFunction((wanted) => window.inlayr.viewMode() === wanted, mode);
  };
  const both = async () => {
    const placement = await topSpread();
    await view('#generate', 'result');
    const result = await topSpread();
    await view('#viewResult', 'placement');
    return [placement, result];
  };
  // Straight edges, so both readings give the same points and only the shading can differ.
  const drawing = svg(square(20, '#ff0000'));
  await load(drawing);
  for (const spread of await both()) expect(spread).toBeLessThan(FLAT);

  const [saved] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
  const project = JSON.parse(await readFile((await saved.path())!, 'utf8'));
  expect(project.faces[0].artworks[0].parser).toBe(4);
  project.faces[0].artworks[0].parser = 3;
  await page.reload();
  await page.waitForSelector('#view canvas');
  await harness.upload('#projectFile', 'old.inlayr', JSON.stringify(project));
  await page.waitForFunction(() => window.inlayr.faces()[0]?.groups.length === 1);
  for (const spread of await both()) expect(spread).toBeGreaterThan(BLENDED);

  await openSection(page, 'filesSection');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Replace art.svg' }).click()]);
  await chooser.setFiles({ name: 'art.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(drawing) });
  await waitStatus('Replaced');
  for (const spread of await both()) expect(spread).toBeLessThan(FLAT);
  await page.click('#undo');
  expect(await topSpread()).toBeGreaterThan(BLENDED);
  await page.click('#redo');
  expect(await topSpread()).toBeLessThan(FLAT);
  expect(harness.failures).toEqual([]);
});
