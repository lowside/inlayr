/* Opt-in capture of real app downloads for the manual slicer compatibility run. */
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { openSection, startHarness, type Harness } from './harness';
import { boxStl, hollowBoxStl } from './fixtures';

const output = process.env.INLAYR_SLICER_FIXTURES;
let harness: Harness | undefined;
afterEach(async () => { await harness?.close(); harness = undefined; });

const ring = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 20 20"><g id="ring"><path fill="#ff0000" fill-rule="evenodd" d="M-7,-7 H7 V7 H-7 Z M-3,-3 H3 V3 H-3 Z"/></g></svg>`;

const capture = async (name: string) => {
  const dir = resolve(output!);
  await mkdir(dir, { recursive: true });
  const page = harness!.page;
  await page.locator('#generate').click();
  await page.waitForFunction(() => /Generated \d+ bod/.test(document.getElementById('statusItems')?.innerText ?? ''), undefined, { timeout: 120_000 });
  expect(await page.locator('#export3mf').isEnabled()).toBe(true);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export3mf').click()]);
  await download.saveAs(resolve(dir, name));
  expect(harness!.failures).toEqual([]);
};
const status = (needle: string) => harness!.page.waitForFunction(
  (text) => document.getElementById('statusItems')!.innerText!.includes(text), needle, { timeout: 60_000 },
);

const clickTopFace = async () => {
  await status('Click a flat face to add it');
  const box = await harness!.page.evaluate(() => window.inlayr.modelScreenBox());
  expect(box).not.toBeNull();
  await harness!.page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await status('Added Face 1');
};
const loadExample = async () => {
  harness = await startHarness();
  await harness.page.click('#moreBtn');
  await harness.page.locator('#moreHelp').click();
  await harness.page.locator('#helpExample').click();
  await status('Example loaded');
};

it.skipIf(!output)('captures the example and a four-colour compatibility coupon from app downloads', async () => {
  await loadExample();
  await capture('example.3mf');
  await harness!.close();

  harness = await startHarness();
  const page = harness.page;
  await harness.upload('#model', 'coupon.stl', boxStl(40, 40, 10));
  await clickTopFace();
  await harness.upload('#svg', 'ring.svg', ring);
  await status('onto Face 1');
  await page.locator('label:has(input[name=scope][value=group])').click();
  await page.locator('#groups fieldset .addLayer').click();
  await page.locator('#groups fieldset .layer').waitFor();
  expect(await page.locator('#groups fieldset .layer').count()).toBe(1);
  await page.evaluate(() => window.inlayr.setView('bottom'));
  await page.waitForTimeout(500);
  const box = await page.evaluate(() => window.inlayr.modelScreenBox());
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await status('Added Face 2');
  await page.locator('details.text summary').click();
  await page.locator('#textValue').fill('BO');
  await page.locator('#textSize').fill('6');
  await page.locator('#addText').click();
  await status('Added "BO"');
  const depth = page.locator('#groups fieldset .depth').first();
  await depth.fill('0.5');
  await depth.dispatchEvent('input');
  await depth.dispatchEvent('change');
  expect(await depth.inputValue()).toBe('0.5');
  const faces = await page.evaluate(() => window.inlayr.faces());
  expect(faces.map((face) => face.groups)).toEqual([['ring'], ['BO']]);
  await capture('coupon.3mf');
}, 360_000);

it.skipIf(!output)('captures the merged-slot and hollow exports for the hand check', async () => {
  await loadExample();
  let page = harness!.page;
  await openSection(page, 'settingsSection');
  // Seven slots down to the four of one AMS (spec 0038).
  for (const [from, to] of [[7, 4], [6, 3], [5, 2]]) {
    await page.locator('.slotMergeBtn[aria-label$="slot ' + from + '"]').click();
    await page.locator('.slotMerge select').selectOption(String(to));
    await page.locator('.slotMerge button[type=submit]').click();
  }
  expect(await page.locator('.slotRow').count()).toBe(4);
  await capture('example-4-slots.3mf');
  await harness!.close();

  harness = await startHarness();
  page = harness.page;
  await harness.upload('#model', 'hollow.stl', hollowBoxStl());
  await clickTopFace();
  await harness.upload('#svg', 'ring.svg', ring);
  await status('onto Face 1');
  await page.locator('label:has(input[name=scope][value=group])').click();
  await page.locator('#groups fieldset .outlineOn').evaluate((box: HTMLInputElement) => box.click());
  await status('outline 0.4 mm');
  await capture('hollow.3mf');
}, 360_000);
