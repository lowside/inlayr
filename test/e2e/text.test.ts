/**
 * End-to-end: typed text in the real app. The glyph geometry is covered by
 * `test/text.test.ts`; this checks the wiring the unit tests cannot see: the
 * controls wait for a face, the bundled font loads in the browser, the text lands
 * on the active face, and a saved project re-renders it on open.
 */

import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const faces = () => harness.page.evaluate(() => window.inlayr.faces());
const waitStatus = (text: string) =>
  harness.page.waitForFunction((needle) => document.getElementById('statusItems')!.innerText!.includes(needle), text, { timeout: 60_000 });

describe('text', () => {
  it('keeps the small-text threshold in millimetres in an inch UI', async () => {
    const { page } = harness;
    await harness.upload('#model', 'box.stl', boxStl(40, 40, 10));
    await waitStatus('Click a flat face to add it');
    await page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await page.locator('details.text summary').click();
    await page.locator('#textValue').fill('Small');
    await page.locator('#textSize').fill('2.9');
    await page.selectOption('#units', 'imperial');
    await page.locator('#addText').click();
    await waitStatus('Text under 0.118 in tall');
    await page.locator('details.text summary').click();
    await page.selectOption('#units', 'metric');
    await page.locator('#textSize').fill('3');
    await page.selectOption('#units', 'imperial');
    await page.locator('#addText').click();
    await waitStatus('Added \"Small\"');
    expect(await page.locator('.sc-transient').innerText()).not.toContain('Text under');
  }, 240_000);

  it('adds typed text to the active face and keeps it through save and open', async () => {
    const { page } = harness;
    await harness.upload('#model', 'box.stl', boxStl(40, 40, 10));
    await page.waitForFunction(() => window.inlayr !== undefined);
    await waitStatus('Click a flat face to add it');
    // Artwork belongs to a face: the text controls wait for one, like the SVG picker.
    expect(await page.locator('#addText').isDisabled()).toBe(true);

    await page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    // The Text block is collapsed behind its summary row (spec 0012): the form
    // opens on demand, and the panel is not in the main flow before that.
    expect(await page.locator('details.text').count()).toBe(1);
    expect(await page.locator('details.text[open]').count()).toBe(0);
    await page.locator('details.text summary').click();
    expect(await page.locator('details.text[open]').count()).toBe(1);
    expect(await page.locator('#addText').isDisabled()).toBe(false);
    expect(await page.locator('#textFont option').allInnerTexts()).toEqual(['Atkinson Hyperlegible Bold']);

    await page.locator('#textValue').fill('Ruby 42');
    await page.locator('#textSize').fill('6');
    await page.locator('#addText').click();
    await waitStatus('Added "Ruby 42" to Face 1: 6 glyphs, 6 mm cap height.');
    expect((await faces())[0].groups).toEqual(['Ruby 42']);
    expect(await page.locator('#groups fieldset.group').count()).toBe(1);
    // The block folds itself again once the text is placed: the next task is
    // visible without scrolling past a form that has been used.
    expect(await page.locator('details.text[open]').count()).toBe(0);

    const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    const project = JSON.parse(await readFile((await download.path())!, 'utf8'));
    expect(project.faces[0].texts).toEqual([{ text: 'Ruby 42', fontId: 'atkinson-hyperlegible-bold', size: 6, spacing: 0, align: 'center' }]);

    await harness.upload('#projectFile', 'job.inlayr', JSON.stringify(project));
    await waitStatus('Opened');
    expect((await faces())[0].groups).toEqual(['Ruby 42']);
    expect(harness.failures).toEqual([]);
  });
});
