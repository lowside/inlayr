import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_VERSION } from '../../src/core/project';
import { editNumber, startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

async function setup(): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await harness.page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Click a flat face'));
  await harness.page.mouse.click(900, 450);
  await harness.page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Added Face 1'));
  await harness.upload('#svg', 'one.svg', oneGroupSvg);
  await harness.page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('onto Face 1'));
  await harness.page.click('label:has(input[name=scope][value=group])');
}

async function save(): Promise<Buffer> {
  const [file] = await Promise.all([harness.page.waitForEvent('download'), harness.page.evaluate(() => window.inlayr.save())]);
  return readFile(await file.path());
}

const card = '#groups fieldset.group';
const history = () => harness.page.evaluate(() => window.inlayr.undoDepth());
const depth = () => harness.page.evaluate(() => window.inlayr.groupDepth(window.inlayr.activeFaceId()!, 'wolf'));

describe('printer layer depth entry', () => {
  it.each(['#placementDepth', `${card} .depthControl`])('commits whole signed counts, not prefixes, in %s', async (selector) => {
    await setup();
    const { page } = harness;
    const editor = page.locator(selector);
    await editor.locator('.formLayers').click();
    const count = editor.locator('.layers');
    const height = editor.locator('.height');
    expect(await editor.locator('.depth').isVisible()).toBe(false);
    expect(await count.inputValue()).toBe('-2.5');
    expect(await count.getAttribute('max')).toBe('500');
    expect(await count.getAttribute('min')).toBe('-500');
    expect(await editor.locator('.snap').innerText()).toContain('Snap to -3 × 0.2 mm');
    const before = await history();
    for (const value of ['0', '2.5', '', '501', '-501', '2.', '-', '1e', '1e999', '2x']) {
      await editNumber(count, value, 'Tab');
      expect(await count.inputValue()).toBe('-2.5');
      expect(await depth()).toBe(-0.5);
    }
    for (const value of ['0', '-0.2', '', 'abc', '1e999']) {
      await editNumber(height, value);
      expect(await height.inputValue()).toBe('0.2');
    }
    await editNumber(count, '5', 'Escape');
    await editNumber(height, '0.125', 'Escape');
    expect(await count.inputValue()).toBe('-2.5');
    expect(await history()).toBe(before);
    await editor.locator('.snap').click();
    expect(await editor.locator('.layerOutput').innerText()).toContain('-0.60 mm');
    expect(await history()).toBe(before + 1);
    for (const [index, value] of ['-5', '+5', '-55'].entries()) {
      await count.selectText();
      await count.pressSequentially(value);
      expect(await history()).toBe(before + 1 + index);
      await count.press('Enter');
      await count.press('Tab');
      expect(await history()).toBe(before + 2 + index);
      const mm = Number(value) * 0.2;
      expect(await depth()).toBe(mm);
      expect(await page.locator('#depthCount').inputValue()).toBe(String(Number(value)));
      expect(await page.locator(`${card} .summaryText`).innerText()).toContain(`${mm.toFixed(1)} mm (${Number(value)} × 0.2)`);
      expect(await harness.text('#statusItems')).toContain(`${Number(value)} × 0.2 mm = ${mm.toFixed(2)} mm`);
    }
    const wall = page.locator('.sc-wall');
    expect(await wall.innerText()).toContain('11.0 mm deep (-55 × 0.2 mm)');
    expect(await harness.text('.sc-transient')).not.toContain('mm deep');
    await page.click('#undo');
    expect(await depth()).toBe(1);
    await wall.waitFor({ state: 'detached' });
    await page.click('#redo');
    expect(await count.inputValue()).toBe('-55');
    expect(await wall.innerText()).toContain('-55 × 0.2 mm');
    await page.locator(`${card} .visible`).uncheck();
    await wall.waitFor({ state: 'detached' });
    await page.locator(`${card} .visible`).check();
    expect(await wall.innerText()).toContain('-55 × 0.2 mm');
  });

  it('uses the remembered default and refuses negative underprint counts without undo', async () => {
    const { page } = harness;
    await page.locator('#settingsSection summary').click();
    await page.selectOption('#depthForm', 'printer-layers');
    await editNumber(page.locator('#layerHeight'), '0.2', 'Tab');
    await page.reload();
    await page.waitForSelector('#view canvas');
    expect(await page.locator('#depthForm').inputValue()).toBe('printer-layers');
    expect(await page.evaluate(() => Object.keys({ ...localStorage }))).toEqual(['inlayr.preferences']);
    await setup();
    const insert = page.locator(`${card} .depthControl .layers`);
    expect(await insert.inputValue()).toBe('-2.5');
    await page.click(`${card} .addLayer`);
    const base = page.locator(`${card} .layer .layers`);
    const before = await history();
    for (const value of ['-1', '0', '2.5', '501']) {
      await editNumber(base, value);
      expect(await base.inputValue()).toBe('2');
      expect(await history()).toBe(before);
    }
    await editNumber(base, '3');
    expect(await page.locator(`${card} .underprintLine`).innerText()).toContain('total 1.10 mm (5.5 × 0.2)');
    await editNumber(insert, '-5');
    expect(await harness.text('#statusItems')).toContain('-5 × 0.2 mm = -1.00 mm inward insert, 3 × 0.2 mm base, total 1.60 mm');
  });

  it('shows the ruler in inches while count edits still store millimetres', async () => {
    const { page } = harness;
    await page.selectOption('#units', 'imperial');
    await setup();
    await page.click('#placementDepth .formLayers');
    expect(await page.locator(`${card} .depthControl .height`).inputValue()).toBe('0.008');
    await editNumber(page.locator(`${card} .depthControl .layers`), '-5');
    expect(await page.locator(`${card} .depthControl .layerOutput`).innerText()).toContain('-0.039 in');
    expect(await page.locator('#depthCount').inputValue()).toBe('-5');
    expect(await depth()).toBe(-1);
  });

  it('persists both the included formulation and the excluded ruler through Save/Open and a default change', async () => {
    await setup();
    const { page } = harness;
    const row = page.locator(card);
    const include = row.locator('.include');
    const count = row.locator('.layers');
    const generatedModel = async () => {
      await page.click('#generate');
      await page.waitForFunction(() => window.inlayr.viewMode() === 'result');
      const [file] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
      const xml = unzipSync(await readFile(await file.path()))['3D/3dmodel.model'];
      expect(xml.byteLength).toBeGreaterThan(0);
      await page.click('#viewResult');
      return xml;
    };
    await page.click('#placementDepth .formLayers');
    await editNumber(page.locator('#depthCount'), '-5');
    const model = await generatedModel();
    await editNumber(count, '5');
    await editNumber(count, '-5');
    expect(await generatedModel()).toEqual(model);
    for (let i = 0; i < 10; i++) {
      await row.locator('.formDistance').click();
      expect(await row.locator('.depth').inputValue()).toBe('-1');
      await row.locator('.formLayers').click();
      await editNumber(row.locator('.height'), i % 2 ? '0.2' : '0.1');
      await page.selectOption('#units', 'imperial');
      await page.selectOption('#units', 'metric');
      expect(await depth()).toBe(-1);
    }
    expect(await generatedModel()).toEqual(model);
    const included = await save();
    const saved = JSON.parse(included.toString());
    expect(saved.version).toBe(PROJECT_VERSION);
    expect(saved.faces[0].scope).toBe('owning-body');
    expect(saved.faces[0].groups[0]).toMatchObject({ depth: -1, depthForm: 'printer-layers', layerHeight: 0.2 });
    await editNumber(row.locator('.height'), '0.1');
    const [prompt] = await Promise.all([
      page.waitForEvent('dialog').then(async (dialog) => { await dialog.accept(); return dialog; }),
      harness.upload('#projectFile', 'job.inlayr', included),
    ]);
    expect(prompt.type()).toBe('confirm');
    expect(prompt.message()).toMatch(/discard unsaved changes and open this project/i);
    await page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Opened'));
    expect(await count.isVisible()).toBe(true);
    expect(await count.inputValue()).toBe('-5');
    expect(await row.locator('.height').inputValue()).toBe('0.2');
    expect(await save()).toEqual(included);

    await include.uncheck();
    await row.locator('.formDistance').click();
    await page.click('#undo');
    expect(await count.isVisible()).toBe(true);
    expect(await count.inputValue()).toBe('-5');
    await page.click('#redo');
    expect(await include.isChecked()).toBe(false);
    expect(await row.locator('.depth').isVisible()).toBe(true);
    expect(await row.locator('.stateBadge').innerText()).toContain('saved -5 × 0.2 mm = -1.00 mm');
    await row.locator('.formLayers').click();
    await editNumber(row.locator('.height'), '0.125');
    await row.locator('.visible').uncheck();
    await page.click('#undo');
    expect(await row.locator('.visible').isChecked()).toBe(true);
    await page.click('#redo');
    const excluded = await save();
    expect(JSON.parse(excluded.toString()).faces[0].groups[0]).toMatchObject({
      depth: 0, visible: false, layerHeight: 0.125, restoredDepth: -1, restoredForm: 'printer-layers', restoredLayerHeight: 0.2,
    });
    await page.click('#settingsSection summary');
    await editNumber(page.locator('#layerHeight'), '0.25', 'Tab');
    await harness.upload('#projectFile', 'excluded.inlayr', excluded);
    await page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Opened'));
    expect(await row.locator('.stateBadge').innerText()).toContain('Hidden · excluded · saved -5 × 0.2 mm');
    expect(await save()).toEqual(excluded);
    await include.check();
    expect(await count.inputValue()).toBe('-5');
    expect(await row.locator('.height').inputValue()).toBe('0.2');
    expect(await depth()).toBe(-1);
    expect(await row.locator('.visible').isChecked()).toBe(false);
    await page.click('#undo');
    expect(await depth()).toBe(0);
    expect(await row.locator('.height').inputValue()).toBe('0.125');
    await page.click('#redo');
    expect(await count.inputValue()).toBe('-5');
    expect(await row.locator('.visible').isChecked()).toBe(false);
  });

  it('requires explicit legacy Include in inches or signed layers, resetting cancelled attempts and focus', async () => {
    await setup();
    const { page } = harness;
    const legacy = JSON.parse((await save()).toString());
    legacy.version = 10;
    legacy.faces[0].groups[0].depth = 0;
    await harness.upload('#projectFile', 'legacy.inlayr', JSON.stringify(legacy));
    await page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Opened'));
    await page.selectOption('#units', 'imperial');
    const row = page.locator(card);
    const include = row.locator('.include');
    const field = row.getByLabel('Enter the depth to include');
    const confirm = row.getByRole('button', { name: 'Include', exact: true });
    expect(await row.locator('.stateBadge').innerText()).toBe('Excluded · no saved depth');
    for (const action of ['Escape', 'Cancel', 'Include']) {
      await include.click();
      expect(await field.evaluate((node) => node === document.activeElement)).toBe(true);
      expect(await field.inputValue()).toBe('');
      expect(await row.locator('.includeUnit').innerText()).toContain('(in)');
      expect(await confirm.isDisabled()).toBe(true);
      await field.pressSequentially('-0.1');
      expect(await depth()).toBe(0);
      if (action === 'Escape') await field.press('Escape');
      else await row.getByRole('button', { name: action, exact: true }).click();
      expect(await include.evaluate((node) => node === document.activeElement)).toBe(true);
      expect(await field.isVisible()).toBe(false);
      if (action !== 'Include') {
        expect(await history()).toBe(0);
        expect(await include.isChecked()).toBe(false);
      }
    }
    expect(await history()).toBe(1);
    expect(await depth()).toBe(-2.54);
    await page.click('#undo');
    expect(await depth()).toBe(0);
    await page.click('#redo');
    expect(await depth()).toBe(-2.54);
    await page.click('#undo');
    await row.locator('.formLayers').click();
    await include.click();
    expect(await row.locator('.includeUnit').innerText()).toContain('Signed layers × 0.008 in');
    for (const invalid of ['0', '-0.1', '2.', '2.5', '-501', '1e']) {
      await editNumber(field, invalid);
      expect(await confirm.isDisabled()).toBe(true);
      expect(await history()).toBe(0);
      expect(await depth()).toBe(0);
    }
    await editNumber(field, '-5');
    expect(await depth()).toBe(-1);
    expect(await history()).toBe(1);
    expect(await row.locator('.layers').inputValue()).toBe('-5');
    await page.click('#undo');
    expect(await row.locator('.stateBadge').innerText()).toBe('Excluded · no saved depth');
    await page.click('#redo');
    expect(await depth()).toBe(-1);
  });
});
