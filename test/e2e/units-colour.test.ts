import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { editNumber, groupByFill, startHarness, type Harness } from './harness';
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
    await groupByFill(page);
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
    // The picked colour took slot 7 and the new base slot 8, which it then left for slot 5.
    // ✕ only on the slots no body uses; the source row offers neither control.
    expect(await page.locator('.slotRow').evaluateAll((items) => items.map((el) => [...el.querySelectorAll('button')].map((button) => button.textContent).join(' '))))
      .toEqual(['Merge… ✕', 'Merge…', '', 'Merge… ✕', 'Merge…', 'Merge… ✕', 'Merge…', 'Merge… ✕']);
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

/** Four artwork colours: with the source, five slots. */
const fourColourSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">${
  ['#ff0000', '#00ff00', '#0000ff', '#ffff00'].map((fill, i) =>
    `<g id="c${i + 1}"><rect x="${-12 + i * 6}" y="-3" width="5" height="6" fill="${fill}"/></g>`).join('')}</svg>`;


const rows = () => harness.page.locator('.slotRow');
const slotNames = () => harness.page.locator('.slotName').evaluateAll((items) => items.map((el) => (el as HTMLInputElement).value));
const undoDepth = () => harness.page.evaluate(() => window.inlayr.undoDepth());
const focused = () => harness.page.evaluate(() => {
  const el = document.activeElement!;
  return `${el.closest<HTMLElement>('.slotRow')?.dataset.slot ?? el.tagName}:${el.className}`;
});

describe('merge a filament slot (spec 0038)', () => {
  it('keeps Merge disabled until a slot is chosen, cancels cleanly and merges in one undo step', async () => {
    const { page } = harness;
    await setup(fourColourSvg);
    await page.click('#settingsSection summary');
    await page.click('#generate');
    await page.waitForFunction(() => window.inlayr.viewMode() === 'result');

    // AC6: the source row has neither control.
    expect(await rows().first().locator('button').count()).toBe(0);
    const depth = await undoDepth();
    const names = await slotNames();
    const last = rows().nth(4);
    await last.locator('.slotMergeBtn').press('Enter');
    const form = page.locator('.slotMerge');
    const submit = form.locator('button[type=submit]');
    // AC4: nothing preselected, so Merge is disabled.
    expect(await form.locator('select').inputValue()).toBe('');
    expect(await submit.isDisabled()).toBe(true);
    await form.locator('select').selectOption('1');
    expect(await form.innerText()).toContain('Moves Face 1: c4 to slot 1 · Filament 1.');
    expect(await form.innerText()).toContain("This is the model's colour, so these will not show.");
    await form.getByRole('button', { name: 'Cancel' }).click();
    expect(await page.locator('.slotMerge').count()).toBe(0);
    expect(await slotNames()).toEqual(names);
    expect(await undoDepth()).toBe(depth);
    expect(await page.isEnabled('#export3mf')).toBe(true);
    expect(await focused()).toBe('5:slotMergeBtn');

    // A rename elsewhere keeps the open form and updates what it says.
    await rows().nth(1).locator('.slotMergeBtn').click();
    await form.locator('select').selectOption('3');
    await rows().nth(2).locator('.slotName').fill('Sea');
    await rows().nth(2).locator('.slotName').press('Enter');
    expect(await form.innerText()).toContain('to slot 3 · Sea. Slots 3–5 become 2–4.');
    expect(await form.locator('select').inputValue()).toBe('3');
    await submit.click();
    expect(await slotNames()).toEqual(['Filament 1', 'Sea', 'Filament 3', 'Filament 4']);
    expect(await page.inputValue('#sourceSlot')).toBe('1');
    expect(await harness.text('.sc-transient')).toContain('Merged slot 2 into slot 3, now slot 2. 4 slots left.');
    expect(await focused()).toBe('2:slotMergeBtn');
    expect(await page.isDisabled('#export3mf')).toBe(true);
    await expect.poll(() => page.evaluate(() => window.inlayr.previewBounds().map(({ color }) => color).sort()))
      .toEqual(['#0000ff', '#00ff00', '#00ff00', '#ffff00']);
    await page.click('#undo');
    expect(await slotNames()).toEqual(['Filament 1', 'Filament 2', 'Sea', 'Filament 4', 'Filament 5']);
  }, 240_000);

  it('keeps the open form on the same two slots while the list renumbers, and closes it when one is gone', async () => {
    const { page } = harness;
    await setup(fourColourSvg);
    await page.click('#settingsSection summary');
    for (let i = 0; i < 3; i++) await page.click('#addSlot');
    await rows().nth(6).locator('.slotName').fill('Target');
    await rows().nth(6).locator('.slotName').press('Enter');
    await page.selectOption('#sourceSlot', '8');

    const form = page.locator('.slotMerge');
    const chosen = () => form.locator('select').evaluate((el) => (el as HTMLSelectElement).selectedOptions[0].text);
    const under = () => form.evaluate((el) => el.closest<HTMLElement>('.slotRow')!.dataset.slot);
    await rows().nth(4).locator('.slotMergeBtn').click();
    await form.locator('select').selectOption('7');

    // Removing an unused slot below the target renumbers it.
    await rows().nth(5).locator('.slotDelete').click();
    expect(await chosen()).toMatch(/^6 · Target · #[\da-f]{6}$/);
    expect(await under()).toBe('5');
    // Removing one below the form's own slot moves the form, here off the trimmed last row.
    await rows().nth(0).locator('.slotDelete').click();
    expect(await chosen()).toMatch(/^5 · Target · #[\da-f]{6}$/);
    expect(await under()).toBe('4');
    expect(await form.getAttribute('aria-label')).toBe('Merge slot 4');
    expect(await form.innerText()).toContain('Moves Face 1: c4 to slot 5 · Target.');
    expect(await page.locator('.slotMergeBtn[aria-expanded="true"]').count()).toBe(1);
    await form.locator('button[type=submit]').click();
    expect(await harness.text('.sc-transient')).toContain('Merged slot 4 into slot 5, now slot 4.');
    expect(await slotNames()).toEqual(['Filament 1', 'Filament 2', 'Filament 3', 'Target', 'Filament 5']);

    // Removing the chosen target closes the form.
    await page.click('#addSlot');
    await rows().nth(0).locator('.slotMergeBtn').click();
    await form.locator('select').selectOption('6');
    await rows().nth(5).locator('.slotDelete').click();
    expect(await form.count()).toBe(0);
    expect(await page.locator('.slotMergeBtn[aria-expanded="true"]').count()).toBe(0);

    // Undo and Redo replace the slot table, so the form closes with them.
    for (const history of ['#undo', '#redo']) {
      await rows().nth(0).locator('.slotMergeBtn').click();
      await form.locator('select').selectOption('2');
      await page.click(history);
      expect(await form.count()).toBe(0);
    }
  }, 240_000);

  it('raises the slot notice before Generate and clears it on the merge to four (AC8)', async () => {
    const { page } = harness;
    await setup(fourColourSvg);
    const notice = page.locator('.sc-slots');
    expect(await notice.innerText()).toContain('5 slots exceed a four-spool AMS.');
    const stale = () => page.locator('.sc-item').evaluateAll((items) => items.filter((item) =>
      item.textContent!.includes('Previous generate') && item.textContent!.includes('slots exceed')).length);
    await page.click('#generate');
    await page.waitForFunction(() => window.inlayr.viewMode() === 'result');
    await page.click('#settingsSection summary');
    await rows().nth(4).locator('.slotMergeBtn').click();
    await page.locator('.slotMerge select').selectOption('4');
    expect(await stale()).toBe(0);
    await page.locator('.slotMerge button[type=submit]').click();
    expect(await notice.count()).toBe(0);
    expect(await stale()).toBe(0);
  }, 240_000);

  it('counts only slots that print, and leaves none behind after a colour change (spec 0009)', async () => {
    const { page } = harness;
    await setup(fourColourSvg);
    const notice = page.locator('.sc-slots');
    const last = page.locator('#groups .group').nth(3);
    await last.locator('.fold').click();
    await last.locator('.visible').uncheck();
    expect(await notice.count()).toBe(0);
    expect(await rows().count()).toBe(5);
    await last.locator('.visible').check();
    expect(await notice.innerText()).toContain('5 slots exceed a four-spool AMS.');

    const third = await page.locator('#groups .group').nth(2).locator('.color').inputValue();
    await last.locator('.color').fill(third);
    expect(await slotNames()).toEqual(['Filament 1', 'Filament 2', 'Filament 3', 'Filament 4']);
    expect(await notice.count()).toBe(0);
    await page.click('#undo');
    expect(await rows().count()).toBe(5);

    // An added slot prints nothing, so it is kept and does not raise the count.
    await page.click('#settingsSection summary');
    await page.click('#addSlot');
    expect(await notice.innerText()).toContain('5 slots exceed a four-spool AMS.');
  }, 240_000);

  it('opens the slot table from the notice without changing face, selection, values or history (AC9)', async () => {
    const { page } = harness;
    await setup(fourColourSvg);
    await page.evaluate(() => window.inlayr.setView('front'));
    await page.waitForTimeout(500);
    await page.mouse.click(780, 450);
    await page.waitForFunction(() => window.inlayr.faces().length === 2);
    await harness.upload('#svg', 'two.svg', twoGroupsSvg);
    await page.waitForFunction(() => window.inlayr.faces()[1].groups.length === 2);
    await page.click('#sidebarToggle');
    const state = async () => ({
      face: await page.evaluate(() => window.inlayr.activeFaceId()),
      selection: await page.locator('#groups .group').evaluateAll((items) => items.map((item) => item.className)),
      values: await page.locator('#sidebar input, #sidebar select').evaluateAll((items) => items.map((el) => (el as HTMLInputElement).value)),
      depth: await undoDepth(),
    });
    const before = await state();
    await page.locator('.sc-slots').getByRole('button', { name: 'Open filament slots' }).click();
    expect(await page.locator('#sidebarToggle').innerText()).toContain('Hide');
    expect(await page.locator('#settingsSection').getAttribute('open')).not.toBeNull();
    expect(await focused()).toBe('2:slotMergeBtn');
    expect(await page.locator('.slotMergeBtn').first().isVisible()).toBe(true);
    expect(await state()).toEqual(before);
  }, 240_000);

  it('closes the open form when another job replaces the slot table', async () => {
    const { page } = harness;
    await setup(fourColourSvg);
    await page.click('#settingsSection summary');
    const [saved] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    const project = await readFile((await saved.path())!, 'utf8');
    await rows().nth(1).locator('.slotMergeBtn').click();
    await page.locator('.slotMerge select').selectOption('3');
    page.once('dialog', (dialog) => void dialog.accept());
    await harness.upload('#projectFile', 'same.inlayr', project);
    await expect.poll(() => page.locator('.slotMerge').count()).toBe(0);
    expect(await rows().count()).toBe(5);
  }, 240_000);

  it('undoes a merge into the source by keyboard and drops its confirmation', async () => {
    const { page } = harness;
    await setup(fourColourSvg);
    await page.click('#settingsSection summary');
    await rows().nth(4).locator('.slotMergeBtn').click();
    await page.locator('.slotMerge select').selectOption('1');
    await page.locator('.slotMerge button[type=submit]').click();
    expect(await focused()).toBe('1:slotColor');
    expect(await harness.text('.sc-transient')).toContain('Merged slot 5 into slot 1. 4 slots left.');
    await page.keyboard.press('ControlOrMeta+z');
    expect(await rows().count()).toBe(5);
    expect(await page.locator('.sc-transient').count()).toBe(0);
  }, 240_000);

  it('offers ✕ on the slot an outline leaves unused', async () => {
    const { page } = harness;
    await setup(fourColourSvg);
    await page.click('#settingsSection summary');
    const outline = () => page.locator('.outlineOn').first().evaluate((el) => (el as HTMLInputElement).click());
    await outline();
    expect(await rows().count()).toBe(6);
    expect(await rows().nth(5).locator('.slotDelete').count()).toBe(0);
    await outline();
    await rows().nth(5).locator('.slotDelete').click();
    expect(await rows().count()).toBe(5);
  }, 240_000);

  it('keeps focus on the slot after a rename, by Enter or by Tab', async () => {
    const { page } = harness;
    await setup(fourColourSvg);
    await page.click('#settingsSection summary');
    const name = rows().nth(1).locator('.slotName');
    await name.fill('Ocean');
    await name.press('Enter');
    expect(await focused()).toBe('2:slotName');
    await name.fill('Sea');
    await name.press('Tab');
    expect(await focused()).toBe('2:slotMergeBtn');
    await name.fill('Lake');
    await name.press('Shift+Tab');
    expect(await focused()).toBe('2:slotColor');
    expect(await name.inputValue()).toBe('Lake');
    // A typed name stays typed, even one that reads like another slot's default.
    const last = rows().nth(4).locator('.slotName');
    await last.fill('Filament 3');
    await last.press('Tab');
    expect(await last.inputValue()).toBe('Filament 3');
  }, 240_000);
});
