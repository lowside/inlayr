import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

async function setup(): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await harness.page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('Click a flat face'));
  await harness.page.mouse.click(900, 450);
  await harness.page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('Added Face 1'));
  await harness.upload('#svg', 'one.svg', oneGroupSvg);
  await harness.page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('onto Face 1'));
}

describe('device units and model colour', () => {
  it('switches dimensions without changing geometry, stores inch edits in mm and persists', async () => {
    await setup();
    expect(await harness.page.locator('#units').isVisible()).toBe(true);
    await harness.page.selectOption('#units', 'imperial');
    expect(await harness.page.locator('#xLabel').innerText()).toBe('X (in)');
    expect(await harness.page.locator('#depth').inputValue()).toBe('-0.020');
    await harness.page.locator('#depth').fill('0.5');
    await harness.page.locator('#depth').dispatchEvent('change');
    expect(await harness.page.locator('#depth').inputValue()).toBe('0.500');
    await harness.page.selectOption('#units', 'metric');
    expect(await harness.page.locator('#depth').inputValue()).toBe('12.70');
    await harness.page.selectOption('#units', 'imperial');
    expect(await harness.page.locator('#depth').inputValue()).toBe('0.500');
    expect(await harness.page.locator('#textSize').inputValue()).toBe('0.315');
    await harness.page.locator('#depth').blur();
    await harness.page.keyboard.press('ArrowRight');
    expect(await harness.page.locator('#x').inputValue()).toBe('0.004');
    await harness.page.keyboard.press('Shift+ArrowRight');
    expect(await harness.page.locator('#x').inputValue()).toBe('0.043');
    const undo = await harness.page.evaluate(() => window.inlayr.undoDepth());
    for (const invalid of ['0.5in', '0,5', '-', '.', 'e5', '']) {
      await harness.page.evaluate((value) => {
        const input = document.querySelector<HTMLInputElement>('#depth')!;
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, invalid);
    }
    expect(await harness.page.evaluate(() => window.inlayr.undoDepth())).toBe(undo);
    const [saved] = await Promise.all([harness.page.waitForEvent('download'), harness.page.click('#save')]);
    const project = JSON.parse((await readFile((await saved.path())!)).toString());
    expect(project.faces[0].groups[0].depth).toBe(12.7);
    expect(project).not.toHaveProperty('units');
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    expect(await harness.page.locator('#units').inputValue()).toBe('imperial');
  }, 240_000);

  it('exports the selected colour in raw and pocketed files and remembers reset', async () => {
    await setup();
    await harness.page.locator('#settingsSection summary').click();
    await harness.page.locator('#sourceColor').fill('#1a1a1a');
    await harness.page.locator('#sourceColor').dispatchEvent('change');
    await harness.page.click('#generate');
    await harness.page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('Ready to export'));
    for (const raw of [false, true]) {
      if (raw) await harness.page.locator('#rawExport').check();
      const [download] = await Promise.all([harness.page.waitForEvent('download'), harness.page.click('#export3mf')]);
      const model = strFromU8(unzipSync(new Uint8Array(await readFile((await download.path())!)))['3D/3dmodel.model']);
      expect(model).toContain('displaycolor="#1A1A1AFF"');
      expect(model).toContain('unit="millimeter"');
    }
    await harness.page.locator('#sourceColor').fill('#808080');
    await harness.page.locator('#sourceColor').dispatchEvent('change');
    const [shared] = await Promise.all([harness.page.waitForEvent('download'), harness.page.click('#export3mf')]);
    const sharedModel = strFromU8(unzipSync(new Uint8Array(await readFile((await shared.path())!)))['3D/3dmodel.model']);
    expect(sharedModel.match(/displaycolor=\"#808080FF\"/g)).toHaveLength(1);
    expect(await harness.page.locator('#status').innerText()).toContain('share colour #808080');
    await harness.page.click('#resetSourceColor');
    expect(await harness.page.locator('#sourceColor').inputValue()).toBe('#aab5c4');
    expect(await harness.page.evaluate(() => JSON.parse(localStorage.getItem('inlayr.preferences')!).sourceColor)).toBe('#aab5c4');
  }, 240_000);
});
