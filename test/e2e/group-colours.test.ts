import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { groupByFill, openSection, startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg } from './fixtures';
import { parse3mf } from '../../src/core/threemf';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); });
afterEach(async () => { await harness?.close(); });

const adjacent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 20 20">
  <g id="left"><rect x="-6" y="-3" width="6" height="6" fill="#ff0000"/></g>
  <g id="right"><rect x="0" y="-3" width="6" height="6" fill="#123456"/></g>
</svg>`;

async function setup(svg = adjacent) {
  const { page } = harness;
  await harness.upload('#model', 'box.stl', boxStl());
  await page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Click a flat face'));
  await page.mouse.click(900, 450);
  await page.waitForFunction(() => window.inlayr.faces().length === 1);
  await harness.upload('#svg', 'art.svg', svg);
  await page.waitForFunction(() => window.inlayr.handles() !== null);
  await page.locator('input[name=scope][value=group]').check();
  // Fold buttons now appear in both scopes (spec 0042 §1); open all cards before interacting.
  const rows = page.locator('#groups fieldset.group');
  for (const row of await rows.all()) {
    const foldBtn = row.locator('.fold');
    if (await foldBtn.count() > 0) await foldBtn.click();
  }
  return rows;
}

const depth = () => harness.page.evaluate(() => window.inlayr.undoDepth());
const values = (selector: string) => harness.page.locator(`#groups ${selector}`).evaluateAll((inputs) =>
  inputs.map((input) => (input as HTMLInputElement).value));

async function generate() {
  await harness.page.click('#generate');
  await harness.page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Ready to export'));
  return harness.text('.sc-transient');
}

const six = ['#d62828', '#f77f00', '#fcbf49', '#2a9d8f', '#1d3557', '#6a4c93'];
const sixColours = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 20 20">${six.map((fill, i) =>
  `<rect x="${(i % 3) * 6 - 8}" y="${i < 3 ? -6 : 2}" width="4" height="4" fill="${fill}"/>`).join('')}</svg>`;

async function artworkBodies() {
  const { page } = harness;
  await page.click('#generate');
  await page.waitForFunction(() => window.inlayr.viewMode() === 'result');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
  const bytes = new Uint8Array(await readFile((await download.path())!));
  return parse3mf(bytes.buffer).slice(1).map((body) => body.color).sort();
}

describe('group colour editing', () => {
  it('prints each split colour in its own filament, and a chosen colour on that group alone', async () => {
    const rows = await setup(sixColours);
    const { page } = harness;
    const preview = () => page.evaluate(() => window.inlayr.previewBounds().map(({ color }) => color).sort());
    expect(await rows.count()).toBe(1);
    expect(await rows.first().locator('.oneColour').isVisible()).toBe(true);
    expect(await rows.first().locator('.oneColour').innerText()).toContain('Its 6 artwork colours print in one.');
    await groupByFill(page);
    expect(await page.locator('.oneColour').count()).toBe(0);
    await expect.poll(preview).toEqual([...six].sort());
    expect(new Set(await values('.slotSelect')).size).toBe(6);
    expect(await artworkBodies()).toEqual([...six].sort());

    // The second group joins the first one's slot, then the first is recoloured by its swatch.
    for (const row of (await rows.all()).slice(0, 2)) await row.locator('.fold').click();
    await rows.nth(1).locator('.slotSelect').selectOption(await rows.first().locator('.slotSelect').inputValue());
    expect(await rows.nth(1).locator('.color').inputValue()).toBe(six[0]);
    const before = await depth();
    await rows.first().locator('.color').fill('#008080');
    expect(await depth()).toBe(before + 1);
    const expected = ['#008080', six[0], ...six.slice(2)].sort();
    await expect.poll(preview).toEqual(expected);
    expect(await values('.color')).toEqual(['#008080', six[0], ...six.slice(2)]);
    expect(await artworkBodies()).toEqual(expected);
    await page.click('#undo');
    await expect.poll(preview).toEqual([six[0], six[0], ...six.slice(2)].sort());
    expect(await rows.first().locator('.slotSelect').inputValue()).toBe(await rows.nth(1).locator('.slotSelect').inputValue());
    expect(harness.failures).toEqual([]);
  });

  it('refuses a colour with no print slot free, and puts the swatch back', async () => {
    const rows = await setup();
    const { page } = harness;
    await page.click('#settingsSection summary');
    while (await page.locator('.slotColor').count() < 16) await page.click('#addSlot');
    await rows.last().locator('.slotSelect').selectOption(await rows.first().locator('.slotSelect').inputValue());
    const before = await depth();
    await rows.first().locator('.color').fill('#008080');
    expect(await harness.text('.sc-transient')).toContain('all 16 print slots are in use');
    expect(await values('.color')).toEqual(['#ff0000', '#ff0000']);
    expect(await depth()).toBe(before);
  });

  it('skips absent second layers, then warns when a colour puts groups on one print slot', async () => {
    const rows = await setup();
    const { page } = harness;
    await rows.first().locator('.addLayer').click();
    await rows.first().locator('.addLayer').click();
    for (const row of [rows.first(), rows.last()]) await row.locator('.outlineOn').check();
    await rows.last().locator('legend .count').click({ modifiers: ['Shift'] });
    await page.selectOption('#bulkTarget', 'base2');
    await page.fill('#bulkColor', '#000080');
    await page.click('#applyColor');
    expect(await harness.text('.sc-transient')).toContain('right has no base layer 2');
    expect(await values('.layerColor')).toEqual(['#ffffff', '#000080']);
    await page.selectOption('#bulkTarget', 'fill');
    await page.click('#bulkColors .colorName');
    await page.click('.usedColors [data-color="#ffffff"]');
    const before = await depth();
    await page.click('#applyColor');
    expect(await values('.color')).toEqual(['#ffffff', '#ffffff']);
    const status = await harness.text('.sc-transient');
    expect(status).toContain('Applied to left, right.');
    expect(status).toMatch(/left and right share slot \d and will print on the same filament\./);
    expect(await depth()).toBe(before + 1);
    await page.click('#undo');
    expect(await values('.color')).toEqual(['#ff0000', '#123456']);

    // Choosing the slot itself says the same.
    const slot = await rows.first().locator('.slotSelect').inputValue();
    await rows.last().locator('.slotSelect').selectOption(slot);
    expect(await harness.text('.sc-transient')).toBe(`left and right share slot ${slot} and will print on the same filament.`);
    await rows.first().locator('.layerSlot').first().selectOption(slot);
    expect(await harness.text('.sc-transient')).toContain(`left: the fill and base layer 1 share slot ${slot} and will print on the same filament.`);
    await rows.last().locator('.outlineSlot').selectOption(slot);
    expect(await harness.text('.sc-transient')).toBe(`right: the fill and the outline share slot ${slot} and will print on the same filament.`);
  });

  it('declining a cluster extension preserves the named refusal; accepting repairs one band and undoes both', async () => {
    const rows = await setup();
    const { page } = harness;
    for (const row of [rows.first(), rows.last()]) await row.locator('.outlineOn').check();
    await page.selectOption('#bulkTarget', 'outline');
    const prompts: string[] = [];
    for (const accept of [false, true]) {
      page.once('dialog', async (dialog) => {
        prompts.push(dialog.message());
        if (accept) await dialog.accept(); else await dialog.dismiss();
      });
      await page.fill('#bulkColor', accept ? '#000080' : '#008000');
      const before = await depth();
      await page.click('#applyColor');
      expect(prompts.at(-1)).toContain('Apply to right as well?');
      expect(await depth()).toBe(before + 1);
      if (accept) {
        expect(await values('.outlineColor')).toEqual(['#000080', '#000080']);
        expect(await generate()).toContain('Generated 3 bodies');
        await page.click('#undo');
        expect(await values('.outlineColor')).toEqual(['#008000', '#ffffff']);
      } else {
        await generate();
        expect(await harness.text('.sc-outline')).toContain('left has outline colour #008000 but right has #ffffff');
      }
    }
  });

  it('samples a placed object once, not its override, without selecting it or spending undo on Escape', async () => {
    const rows = await setup();
    const { page } = harness;
    await rows.last().locator('.color').fill('#000081');
    expect(await rows.last().locator('.colorName').first().textContent()).toBe('≈ Navy');
    const id = await rows.last().getAttribute('data-id');
    const point = await page.evaluate((id) => window.inlayr.groupPoint(id), id!);
    const active = await page.evaluate(() => window.inlayr.activeGroupId());
    const before = await depth();
    for (const escape of [true, false]) {
      await rows.first().locator('.colorName').first().click();
      expect(await page.locator('.unusedColors [data-color="#123456"]').count()).toBe(1);
      await page.click('.pickArtwork');
      if (escape) {
        await page.keyboard.press('Escape');
        expect(await depth()).toBe(before);
        expect(await rows.first().locator('.color').inputValue()).toBe('#ff0000');
      } else {
        await harness.clickFacePoint(...point!);
        expect(await depth()).toBe(before + 1);
        expect(await rows.first().locator('.color').inputValue()).toBe('#123456');
        expect(await page.evaluate(() => window.inlayr.activeGroupId())).toBe(active);
      }
      expect(await page.locator('.artworkPick').count()).toBe(0);
    }
    await rows.first().locator('.useArtwork').click();
    expect(await rows.first().locator('.color').inputValue()).toBe('#ff0000');
    expect(await rows.first().locator('.artworkColors').isVisible()).toBe(false);
  });

  it('keeps the first selected palette choice through merge and recovers the dominant artwork colour', async () => {
    // Beside the red square, so red shows more area than blue.
    const rows = await setup(adjacent.replace('</g>', '<rect x="-5" y="4" width="2" height="2" fill="#ff0000"/></g>'));
    const { page } = harness;
    await rows.last().locator('legend .count').click();
    await rows.last().locator('.slotSelect').selectOption('1');
    await rows.first().locator('legend .count').click({ modifiers: ['Shift'] });
    const before = await depth();
    await rows.last().locator('.colorName').first().click();
    const source = page.locator('.usedColors [data-color="#aab5c4"]');
    expect(await source.getAttribute('title')).toContain('Model');
    await source.click();
    expect(await depth()).toBe(before + 1);
    // In-app dialog replaces window.prompt (spec 0042 §4, AC10).
    await page.click('#merge');
    const nameDialog = page.getByRole('dialog', { name: 'New group' });
    await nameDialog.getByLabel('Group name').fill('Badge');
    await nameDialog.getByRole('button', { name: 'Create group' }).click();
    // Wait for merge to complete: 2 groups collapse to 1.
    await page.waitForFunction(() => document.querySelectorAll('#groups fieldset.group').length === 1);
    // Open the merged card to read its contents.
    const mergedCard = rows.first();
    const foldBtn = mergedCard.locator('.fold');
    if (await foldBtn.count() > 0) await foldBtn.click();
    expect(await mergedCard.locator('.slotSelect').inputValue()).toBe('1');
    expect(await values('.color')).toEqual(['#aab5c4']);
    expect(await harness.text('.artworkColors')).toContain('Artwork: 2 colours');
    await page.click('.useArtwork');
    expect(await values('.color')).toEqual(['#ff0000']);
    expect(await values('.name')).toEqual(['Badge']);
    await page.click('#undo');
    expect(await values('.color')).toEqual(['#aab5c4']);
  });

  it('omits an unavailable screen sampler, accepts a sample, and ignores native cancellation', async () => {
    const rows = await setup();
    const { page } = harness;
    const open = rows.first().locator('.colorName').first();
    await page.evaluate(() => Reflect.deleteProperty(window, 'EyeDropper'));
    await open.click();
    expect(await page.locator('.pickScreen').count()).toBe(0);
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      let canceled = false;
      Object.defineProperty(window, 'EyeDropper', { configurable: true, value: class {
        async open() {
          if (!canceled) { canceled = true; throw new DOMException('Cancelled', 'AbortError'); }
          return { sRGBHex: '#000080' };
        }
      } });
    });
    const before = await depth();
    await open.click();
    await page.click('.pickScreen');
    expect(await depth()).toBe(before);
    expect(await rows.first().locator('.color').inputValue()).toBe('#ff0000');
    await page.click('.pickScreen');
    expect(await rows.first().locator('.color').inputValue()).toBe('#000080');
    expect(await depth()).toBe(before + 1);
    expect(harness.failures).toEqual([]);
  });

  it('replaces a fill and base on different faces, counts them and undoes both without writing preferences', async () => {
    const rows = await setup(twoGroupsSvg);
    const { page } = harness;
    await page.evaluate(() => window.inlayr.setView('bottom'));
    await page.waitForTimeout(500);
    const model = await page.evaluate(() => window.inlayr.modelScreenBox()!);
    await page.mouse.click(model.x + model.width / 2, model.y + model.height / 2);
    await page.waitForFunction(() => document.getElementById('statusItems')?.innerText?.includes('Added Face 2'), undefined, { timeout: 60_000 });
    await harness.upload('#svg', 'second.svg', adjacent);
    await page.waitForFunction(() => window.inlayr.faces()[1].groups.length === 2);
    // Open all cards on the new face (fold buttons appear in both scopes, spec 0042 §1).
    for (const foldBtn of await rows.locator('.fold').all()) await foldBtn.click();
    await rows.last().locator('.addLayer').click();
    await rows.last().locator('.layerColor').fill('#ff0000');
    const before = await depth();
    const preferences = await page.evaluate(() => localStorage.getItem('inlayr.preferences'));
    await rows.last().locator('.layer .colorName').click();
    await page.locator('.replaceMenu[title*="#ff0000"]').click();
    await page.fill('.colorPalette form input', '#abcdef');
    await page.click('.colorPalette form button[type=submit]');
    expect(await harness.text('.sc-transient')).toContain('3 bodies');
    expect(await values('.layerColor')).toEqual(['#abcdef']);
    expect(await values('.color')).toEqual(['#abcdef', '#123456']);
    expect(await depth()).toBe(before + 1);
    await page.click('#undo');
    expect(await values('.layerColor')).toEqual(['#ff0000']);
    await openSection(page, 'facesSection');
    await page.locator('#faces .face').first().locator('.activate').click();
    expect(await values('.color')).toEqual(['#ff0000', '#00ff00']);
    expect(await page.evaluate(() => localStorage.getItem('inlayr.preferences'))).toBe(preferences);
  });
});
