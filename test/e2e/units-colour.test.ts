import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { editNumber, startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg, twoGroupsSvg } from './fixtures';
import { parse3mf } from '../../src/core/threemf';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

async function setup(svg = oneGroupSvg): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await harness.page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Click a flat face'));
  await harness.page.mouse.click(900, 450);
  await harness.page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Added Face 1'));
  await harness.upload('#svg', 'art.svg', svg);
  await harness.page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('onto Face 1'));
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
      await editNumber(harness.page.locator('#depth'), invalid, 'Tab');
      expect(await harness.page.locator('#depth').inputValue()).toBe('0.500');
    }
    expect(await harness.page.evaluate(() => window.inlayr.undoDepth())).toBe(undo);
    const [saved] = await Promise.all([harness.page.waitForEvent('download'), harness.page.evaluate(() => window.inlayr.save())]);
    const project = JSON.parse((await readFile((await saved.path())!)).toString());
    expect(project.faces[0].groups[0].depth).toBe(12.7);
    expect(project).not.toHaveProperty('units');
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    expect(await harness.page.locator('#units').inputValue()).toBe('imperial');
  }, 240_000);

  it('seeds both export modes from the device without overwriting project assignments', async () => {
    await harness.page.locator('#settingsSection summary').click();
    await harness.page.locator('#sourceColor').fill('#1a1a1a');
    await harness.page.locator('#sourceColor').dispatchEvent('change');
    await setup();
    await harness.page.click('#generate');
    await harness.page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Ready to export'));
    for (const raw of [false, true]) {
      if (raw) await harness.page.evaluate(() => window.inlayr.setRawExport(true));
      const [download] = await Promise.all([harness.page.waitForEvent('download'), harness.page.click('#export3mf')]);
      const model = strFromU8(unzipSync(new Uint8Array(await readFile((await download.path())!)))['3D/3dmodel.model']);
      expect(model).toContain('displaycolor="#1A1A1AFF"');
      expect(model).toContain('unit="millimeter"');
    }
    await harness.page.locator('#sourceColor').fill('#808080');
    await harness.page.locator('#sourceColor').dispatchEvent('change');
    expect(await harness.page.locator('.slotColor').first().inputValue()).toBe('#1a1a1a');
    await harness.page.locator('.slotColor').first().fill('#808080');
    await harness.page.click('#generate');
    await harness.page.waitForFunction(() => window.inlayr.viewMode() === 'result');
    const [shared] = await Promise.all([harness.page.waitForEvent('download'), harness.page.click('#export3mf')]);
    const sharedModel = strFromU8(unzipSync(new Uint8Array(await readFile((await shared.path())!)))['3D/3dmodel.model']);
    expect(sharedModel.match(/displaycolor=\"#808080FF\"/g)).toHaveLength(2);
    expect(await harness.page.locator('#slotsWarning').innerText()).toContain('Slot 1 and Slot 2');
    expect(await harness.text('.sc-transient')).toContain('Filament 1 and Filament 2 are close');
    await harness.page.click('#resetSourceColor');
    expect(await harness.page.locator('#sourceColor').inputValue()).toBe('#aab5c4');
    expect(await harness.page.evaluate(() => JSON.parse(localStorage.getItem('inlayr.preferences')!).sourceColor)).toBe('#aab5c4');
  }, 240_000);

  it('keeps custom slots through additive import, regroup, edit, undo and a real layered download', async () => {
    await setup();
    const { page } = harness;
    await page.click('#settingsSection summary');
    await page.click('#addSlot');
    await page.selectOption('#sourceSlot', '3');
    await page.locator('.slotName').nth(1).fill('Ocean & sky');
    await page.locator('.slotName').nth(1).blur();
    await page.locator('.slotColor').nth(1).fill('#123456');
    await page.locator('#svg').setInputFiles({ name: 'second.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(twoGroupsSvg) });
    await page.waitForFunction(() => window.inlayr.faces()[0].groups.length === 3);
    await page.check('input[name=scope][value=group]');
    // Cards are folded in both scopes; open them before accessing .slotSelect (spec 0042 §1).
    for (const foldBtn of await page.locator('#groups fieldset.group .fold').all()) await foldBtn.click();
    await page.locator('.slotSelect').nth(1).selectOption('2');
    await page.click('#byObject');
    await page.click('#byColor');
    // After regroup, cards are folded; open them before interacting (spec 0042 §1).
    for (const foldBtn of await page.locator('#groups fieldset.group .fold').all()) await foldBtn.click();
    expect(await page.locator('.slotSelect').evaluateAll((items) => items.map((el) => (el as HTMLSelectElement).value))).toEqual(['6', '4', '5']);
    for (const index of [0, 1]) await page.locator('.slotSelect').nth(index).selectOption('2');
    // A named spool keeps its colour, and so does the other group on it.
    await page.locator('.color').first().fill('#abcdef');
    await page.locator('.addLayer').first().click();
    await page.locator('.layerSlot').selectOption('5');
    const preview = () => page.evaluate(() => window.inlayr.previewBounds().map(({ color }) => color).sort());
    await expect.poll(preview).toEqual(['#00ff00', '#00ff00', '#123456', '#abcdef']);
    const depth = await page.evaluate(() => window.inlayr.undoDepth());
    await page.locator('.slotColor').nth(1).fill('#330099');
    await expect.poll(preview).toEqual(['#00ff00', '#00ff00', '#330099', '#abcdef']);
    expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(depth + 1);
    await page.click('#undo');
    await expect.poll(preview).toEqual(['#00ff00', '#00ff00', '#123456', '#abcdef']);
    await page.click('#redo');
    await page.uncheck('#draft');
    await page.click('#generate');
    await page.waitForFunction(() => window.inlayr.viewMode() === 'result');
    await expect.poll(preview).toEqual(['#00ff00', '#00ff00', '#330099', '#abcdef']);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
    const bytes = new Uint8Array(await readFile((await download.path())!));
    const xml = strFromU8(unzipSync(bytes)['3D/3dmodel.model']);
    expect(xml).toContain('name="Filament 2 · Ocean &amp; sky" displaycolor="#330099FF"');
    expect(xml).not.toContain('Filament 1 ·');
    expect(xml).not.toContain('Filament 4 ·');
    expect(parse3mf(bytes.buffer).map((body) => body.color)).toEqual(['#888888', '#abcdef', '#00ff00', '#330099', '#00ff00']);
    expect(await harness.text('.sc-transient')).toContain('Filament 2 (Ocean & sky):');
    expect(await page.locator('.color').first().inputValue()).toBe('#abcdef');
    await page.locator('.slotDelete').first().click();
    expect(await page.inputValue('#sourceSlot')).toBe('2');
    expect(await page.locator('.slotSelect').first().inputValue()).toBe('6');
    expect(await page.inputValue('.layerSlot')).toBe('4');
    expect(await page.isDisabled('#export3mf')).toBe(true);
    await page.click('#undo');
    expect(await page.inputValue('#sourceSlot')).toBe('3');
    expect(await page.inputValue('.layerSlot')).toBe('5');
    expect(harness.failures).toEqual([]);
  }, 240_000);
});

describe('renaming a filament slot', () => {
  const rows = () => harness.page.locator('.slotRow');
  const slotNames = () => harness.page.locator('.slotName').evaluateAll((items) => items.map((el) => (el as HTMLInputElement).value));
  const focused = () => harness.page.evaluate(() => {
    const el = document.activeElement!;
    return `${el.closest<HTMLElement>('.slotRow')?.dataset.slot ?? el.tagName}:${el.className}`;
  });

  it('keeps focus on the slot after a rename, by Enter or by Tab', async () => {
    const { page } = harness;
    await setup(twoGroupsSvg);
    await page.click('#settingsSection summary');
    const name = rows().nth(1).locator('.slotName');
    await name.fill('Ocean');
    await name.press('Enter');
    expect(await focused()).toBe('2:slotName');
    await name.fill('Sea');
    await name.press('Tab');
    expect(await focused()).toBe('2:slotDelete');
    await name.fill('Lake');
    await name.press('Shift+Tab');
    expect(await focused()).toBe('2:slotColor');
    expect(await slotNames()).toEqual(['Filament 1', 'Lake', 'Filament 3']);
    // An emptied name goes back to the default, and Undo reaches the row that kept focus.
    await name.fill('');
    await name.press('Enter');
    expect(await name.inputValue()).toBe('Filament 2');
    await page.click('#undo');
    expect(await name.inputValue()).toBe('Lake');
  }, 240_000);

  it('keeps a slot typed as another slot\'s default name when its group changes colour (issue 114)', async () => {
    const { page } = harness;
    await setup(twoGroupsSvg);
    await page.click('#settingsSection summary');
    await rows().nth(1).locator('.slotName').fill('Filament 3');
    await rows().nth(1).locator('.slotName').press('Enter');
    await page.locator('#groups fieldset.group .fold').first().click();
    await page.locator('.color').first().fill('#abcdef');
    expect(await page.locator('.slotColor').evaluateAll((items) => items.map((el) => (el as HTMLInputElement).value).slice(1)))
      .toEqual(['#ff0000', '#00ff00', '#abcdef']);
    expect(await slotNames()).toEqual(['Filament 1', 'Filament 3', 'Filament 3', 'Filament 4']);
    // Removing a slot renumbers the default names after it, not the typed one.
    await rows().nth(2).locator('.slotDelete').click();
    expect(await slotNames()).toEqual(['Filament 1', 'Filament 3', 'Filament 3']);
    expect(harness.failures).toEqual([]);
  }, 240_000);
});
