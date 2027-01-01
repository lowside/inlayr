/**
 * Where artwork overlaps, the placement view must show the same shape on top as the generated
 * result, whatever rebuilt the preview. Both views are read back from the canvas.
 * So is the shading of newly loaded and older drawings (spec 0056).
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

/** Largest difference in one colour channel between points on top of the square `load` puts at the face's centre. */
async function shadingSpread(): Promise<number> {
  const { page } = harness;
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.inlayr.setView('top'); });
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.inlayr.selectionIds())).toEqual([]);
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
    const colours = [[-3.5, -1.5], [-3.5, 3], [-1.5, -3.5], [-1.5, 2], [2, -1.5], [3, 3.5], [3.5, -3.5], [3.5, 1.5]].map(([u, v]) => {
      const point = window.inlayr.faceScreenPoint(null, u!, v!)!;
      return [...context.getImageData(Math.round((rect.x + point.x) * scale), Math.round((rect.y + point.y) * scale), 1, 1).data];
    });
    return Math.max(...[0, 1, 2].map((c) => Math.max(...colours.map((rgb) => rgb[c]!)) - Math.min(...colours.map((rgb) => rgb[c]!))));
  }, png);
}

/** The same in the generated result, going back to placement after. */
async function resultSpread(): Promise<number> {
  await harness.page.click('#generate');
  await harness.page.waitForFunction(() => window.inlayr.viewMode() === 'result');
  const spread = await shadingSpread();
  await harness.page.click('#viewResult');
  await harness.page.waitForFunction(() => window.inlayr.viewMode() === 'placement');
  return spread;
}

it('shades a newly loaded drawing flat and leaves a saved one as it was (0056 AC16)', async () => {
  const { page } = harness;
  const art = svg('<rect width="100" height="100" fill="#808080"/>');
  await load(art);
  expect(await shadingSpread()).toBeLessThan(5);
  expect(await resultSpread()).toBeLessThan(5);
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const saved = await readFile(await download.path(), 'utf8');

  await harness.upload('#projectFile', 'newer.inlayr', saved);
  await waitStatus('newer.inlayr: 1 face');
  expect(await shadingSpread()).toBeLessThan(5);

  const older = JSON.parse(saved);
  expect(older.faces[0].artworks[0].parser).toBe(4);
  older.faces[0].artworks[0].parser = 3;
  await harness.upload('#projectFile', 'older.inlayr', JSON.stringify(older));
  await waitStatus('older.inlayr: 1 face');
  const before = await shadingSpread();
  expect(before).toBeGreaterThan(6);
  expect(await resultSpread()).toBeGreaterThan(6);

  // Replacing the drawing reads it anew; Undo brings the older one back as it looked.
  await openSection(page, 'filesSection');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Replace art.svg' }).click()]);
  await chooser.setFiles({ name: 'new.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(art) });
  await waitStatus('Replaced art.svg');
  expect(await shadingSpread()).toBeLessThan(5);
  await page.click('#undo');
  await expect.poll(shadingSpread).toBe(before);
  await page.click('#redo');
  await expect.poll(shadingSpread).toBeLessThan(5);
}, 240_000);
