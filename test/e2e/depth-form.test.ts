import { readFile } from 'node:fs/promises';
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
  await harness.page.click('label:has(input[name=scope][value=group])');
}

async function change(selector: string, value: string): Promise<void> {
  await harness.page.locator(selector).fill(value);
  await harness.page.locator(selector).dispatchEvent('change');
}

const card = '#groups fieldset.group';

describe('printer layer depth entry', () => {
  it('keeps off-grid depths until Snap and restores rejected commits (spec 0042 §2 AC3/AC4)', async () => {
    await setup();
    await harness.page.click(`${card} .depthControl .formLayers`);
    // Initial inward depth −0.5 mm at 0.2 mm height → signed count −2.5 (spec 0042 §2, AC4).
    expect(await harness.page.locator(`${card} .depthControl .layers`).inputValue()).toBe('-2.5');
    expect(await harness.page.locator(`${card} .depthControl .depth`).isVisible()).toBe(false);
    expect(await harness.page.locator(`${card} .depthControl .snap`).innerText()).toContain('Snap to -3 × 0.2 mm');
    const before = await harness.page.evaluate(() => window.inlayr.undoDepth());
    // cap: max=500 for 0.2 mm height; min=-500 for signed insert depth (spec 0042 §2).
    expect(await harness.page.locator(`${card} .depthControl .layers`).getAttribute('max')).toBe('500');
    expect(await harness.page.locator(`${card} .depthControl .layers`).getAttribute('min')).toBe('-500');
    // 0 is refused (nonzero required); 2.5 is refused (non-integer); '' and '501' and '-501' are refused.
    for (const value of ['0', '2.5', '', '501', '-501']) {
      await change(`${card} .depthControl .layers`, value);
      expect(await harness.page.locator(`${card} .depthControl .layers`).inputValue()).toBe('-2.5');
    }
    for (const value of ['0', '-0.2', '']) {
      await change(`${card} .depthControl .height`, value);
      expect(await harness.page.locator(`${card} .depthControl .height`).inputValue()).toBe('0.2');
    }
    // Enter-commit on a refused value (0) keeps the existing signed count.
    await harness.page.locator(`${card} .depthControl .layers`).fill('0');
    await harness.page.locator(`${card} .depthControl .layers`).press('Enter');
    expect(await harness.page.locator(`${card} .depthControl .layers`).inputValue()).toBe('-2.5');
    await harness.page.locator(`${card} .depthControl .height`).fill('0');
    await harness.page.locator(`${card} .depthControl .height`).press('Enter');
    expect(await harness.page.locator(`${card} .depthControl .height`).inputValue()).toBe('0.2');
    expect(await harness.page.evaluate(() => window.inlayr.undoDepth())).toBe(before);
    await harness.page.click(`${card} .depthControl .snap`);
    expect(await harness.page.locator(`${card} .depthControl .layerOutput`).innerText()).toContain('-0.60 mm');
    expect(await harness.page.evaluate(() => window.inlayr.undoDepth())).toBe(before + 1);
  }, 240_000);

  it('uses the remembered default and expresses underprint as layers', async () => {
    await harness.page.locator('#settingsSection summary').click();
    await harness.page.selectOption('#depthForm', 'printer-layers');
    await change('#layerHeight', '0.2');
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    expect(await harness.page.locator('#depthForm').inputValue()).toBe('printer-layers');
    expect(await harness.page.evaluate(() => Object.keys({ ...localStorage }))).toEqual(['inlayr.preferences']);
    await setup();
    // Initial inward depth: signed count -2.5 at 0.2 mm height (spec 0042 §2, AC4).
    expect(await harness.page.locator(`${card} .depthControl .layers`).inputValue()).toBe('-2.5');
    await harness.page.click(`${card} .addLayer`);
    expect(await harness.page.locator(`${card} .layer .layers`).inputValue()).toBe('2');
    await change(`${card} .layer .layers`, '3');
    // insert 2.5 × 0.2 = 0.50 mm + base 3 × 0.2 = 0.60 mm → total 1.10 mm = 5.5 × 0.2.
    expect(await harness.page.locator(`${card} .underprintLine`).innerText()).toContain('total 1.10 mm (5.5 × 0.2)');
    // Signed -5 layers: inward 5 × 0.2 = 1.0 mm; status shows signed magnitude (spec 0042 §2 AC3).
    await change(`${card} .depthControl .layers`, '-5');
    expect(await harness.page.locator('#status').innerText()).toContain('5 × 0.2 mm insert + 3 × 0.2 mm base = 1.60 mm');
  }, 240_000);

  it('shows the ruler in inches while count edits still store millimetres', async () => {
    await harness.page.evaluate(() => localStorage.setItem('inlayr.preferences', JSON.stringify({
      version: 1, welcomeDismissed: true, units: 'imperial', depthForm: 'printer-layers', layerHeight: 0.2,
    })));
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    await setup();
    expect(await harness.page.locator(`${card} .depthControl .height`).inputValue()).toBe('0.008');
    // Signed -5 inward layers: depth = -5 × 0.2 mm = -1.0 mm ≈ -0.039 in (spec 0042 §2 AC3).
    await change(`${card} .depthControl .layers`, '-5');
    expect(await harness.page.locator(`${card} .depthControl .layerOutput`).innerText()).toContain('-0.039 in');
    expect(await harness.page.locator('#depthCount').inputValue()).toBe('-5');
  }, 240_000);

  it('persists a group ruler and depth through Save/Open (spec 0042 §3 AC8)', async () => {
    await setup();
    await harness.page.click(`${card} .depthControl .formLayers`);
    await change(`${card} .depthControl .height`, '0.1');
    // Signed -5 inward layers at 0.1 mm = -0.5 mm (spec 0042 §2 AC3).
    await change(`${card} .depthControl .layers`, '-5');
    expect(await harness.page.locator(`${card} .depthControl .layerOutput`).innerText()).toContain('-0.50 mm');
    // Ten form/unit switches leave signed millimetres unchanged (AC4).
    for (let index = 0; index < 10; index++) {
      await harness.page.click(`${card} .depthControl .formDistance`);
      expect(await harness.page.locator(`${card} .depthControl .depth`).inputValue()).toBe('-0.5');
      await harness.page.click(`${card} .depthControl .formLayers`);
    }
    const [download] = await Promise.all([harness.page.waitForEvent('download'), harness.page.click('#save')]);
    const bytes = await readFile((await download.path())!);
    const saved = JSON.parse(bytes.toString());
    expect(saved.faces[0].scope).toBe('owning-body');
    // Depth and version persisted correctly (AC8: v11 project stores exact depth).
    expect(saved.faces[0].groups[0]).toMatchObject({ depth: -0.5, layerHeight: 0.1 });
    expect(saved.version).toBe(11);
    await change(`${card} .depthControl .height`, '0.2');
    const [prompt] = await Promise.all([
      harness.page.waitForEvent('dialog').then(async (dialog) => { await dialog.accept(); return dialog; }),
      harness.upload('#projectFile', 'job.inlayr', bytes),
    ]);
    expect(prompt.type()).toBe('confirm');
    expect(prompt.message()).toMatch(/discard unsaved changes and open this project/i);
    await harness.page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('Opened'));
    await harness.page.click(`${card} .depthControl .formLayers`);
    // Height and signed count restored from project (AC8).
    expect(await harness.page.locator(`${card} .depthControl .height`).inputValue()).toBe('0.1');
    expect(await harness.page.locator(`${card} .depthControl .layers`).inputValue()).toBe('-5');
  }, 240_000);
});
