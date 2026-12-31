/* Opt-in capture of real app downloads for the manual slicer compatibility run. */
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl } from './fixtures';

const output = process.env.INLAYR_SLICER_FIXTURES;
let harness: Harness | undefined;
afterEach(async () => { await harness?.close(); harness = undefined; });

const ring = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 20 20"><g id="ring"><path fill="#ff0000" fill-rule="evenodd" d="M-7,-7 H7 V7 H-7 Z M-3,-3 H3 V3 H-3 Z"/></g></svg>`;

it.skipIf(!output)('captures the example and a four-colour compatibility coupon from app downloads', async () => {
  const dir = resolve(output!);
  await mkdir(dir, { recursive: true });
  const capture = async (name: string) => {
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

  harness = await startHarness();
  await harness.page.click('#moreBtn');
  await harness.page.locator('#moreHelp').click();
  await harness.page.locator('#helpExample').click();
  await status('Example loaded');
  await capture('example.3mf');
  await harness.close();

  harness = await startHarness();
  const page = harness.page;
  await harness.upload('#model', 'coupon.stl', boxStl(40, 40, 10));
  await status('Click a flat face to add it');
  const topBox = await page.evaluate(() => window.inlayr.modelScreenBox());
  expect(topBox).not.toBeNull();
  await page.mouse.click(topBox!.x + topBox!.width / 2, topBox!.y + topBox!.height / 2);
  await status('Added Face 1');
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
