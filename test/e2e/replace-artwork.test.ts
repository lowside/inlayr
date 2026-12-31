/** End-to-end: swapping a drawing and keeping its settings (spec 0050). */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSection, startHarness, type Harness } from './harness';
import { boxStl } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
const BODY = '<g id="Body"><rect x="10" y="10" width="40" height="60" fill="#ff0000"/></g>';
const LID = '<g id="Lid"><rect x="55" y="30" width="30" height="20" fill="#0000ff"/></g>';
const HANDLE = '<g id="Handle"><rect x="0" y="80" width="10" height="10" fill="#00ff00"/></g>';
const cup = svg(BODY + LID);
const cupWithHandle = svg(BODY + LID + HANDLE);

const waitStatus = (text: string) =>
  harness.page.locator('#statusItems').filter({ hasText: text }).waitFor();
const groups = () => harness.page.evaluate(() => window.inlayr.faces().map((face) => face.groups));
/** Unlike harness.upload, keeps the file name the artwork list shows. */
const addSvg = (name: string, data: string) =>
  harness.page.locator('#svg').setInputFiles({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(data) });

async function addFaceWithDrawing(): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await waitStatus('Click a flat face to add it');
  await harness.page.mouse.click(harness.page.viewportSize()!.width * 0.7, harness.page.viewportSize()!.height / 2);
  await waitStatus('Added Face 1');
  await addSvg('cup.svg', cup);
  await waitStatus('onto Face 1');
}

/** Presses the visible Replace button and picks a file in the chooser it opens. */
async function replace(from: string, name: string, data: string): Promise<void> {
  await openSection(harness.page, 'filesSection');
  const [chooser] = await Promise.all([
    harness.page.waitForEvent('filechooser'),
    harness.page.getByRole('button', { name: `Replace ${from}` }).click(),
  ]);
  await chooser.setFiles({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(data) });
}

describe('swapping a drawing', () => {
  it('swaps a drawing, keeps its settings, and undoes in one step', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 720 });
    await addFaceWithDrawing();
    await openSection(page, 'facesSection');
    await page.fill('#depth', '-1.2');
    await page.locator('#depth').press('Tab');
    const depth = await page.evaluate(() => window.inlayr.undoDepth());

    await replace('cup.svg', 'cup-v2.svg', cupWithHandle);
    const report = page.locator('.sc-report');
    await report.waitFor();
    const message = await report.locator('.sc-text').innerText();
    expect(message).toContain('Replaced cup.svg with cup-v2.svg on Face 1.');
    expect(message).toContain('Lined up with the old drawing');
    expect(message).toMatch(/Size [\d.]+ × [\d.]+ mm \(was [\d.]+ × [\d.]+ mm\)\./);
    expect(message).toContain('Kept settings for Body and Lid. New: Handle. Gone: none.');
    expect(await groups()).toEqual([['Body', 'Lid', 'Handle']]);
    expect(await page.locator('.artwork-name').allInnerTexts()).toEqual(['cup-v2.svg']);
    // The kept groups still cut 1.2 mm; the new one has the default, so All groups reads as mixed.
    expect(await page.locator('#depth').inputValue()).toBe('');
    await page.getByRole('radio', { name: 'Active group' }).check();
    expect(await page.locator('#depth').inputValue()).toBe('-1.20');
    expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(depth + 1);

    await page.click('#undo');
    expect(await groups()).toEqual([['Body', 'Lid']]);
    expect(await page.locator('.artwork-name').allInnerTexts()).toEqual(['cup.svg']);
    expect(await page.locator('#depth').inputValue()).toBe('-1.20');
    expect(await report.count()).toBe(0);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('outlines the new shapes when page, shape count and centre are unchanged', async () => {
    const { page } = harness;
    const shape = (d: string) => svg(`<g id="Body"><path d="${d}" fill="#ff0000"/></g>`);
    const drawn = () => page.evaluate(() => window.inlayr.activeOutlineSegments());
    await addFaceWithDrawing();
    await replace('cup.svg', 'logo.svg', shape('M10 10H90V90H10Z'));
    await expect.poll(drawn).toBe(4);
    // The outline traces one segment per point, so eight means the octagon and not the square.
    await replace('logo.svg', 'logo-v2.svg', shape('M30 10H70L90 30V70L70 90H30L10 70V30Z'));
    await expect.poll(drawn).toBe(8);
    await page.click('#undo');
    await expect.poll(drawn).toBe(4);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('swaps on a face with edited text, which can still be edited', async () => {
    const { page } = harness;
    await addFaceWithDrawing();
    await page.locator('details.text summary').click();
    await page.locator('#textValue').fill('Jahn');
    await page.locator('#textSize').fill('3');
    await page.locator('#addText').click();
    await waitStatus('Added "Jahn"');
    const edit = async (from: string, to: string) => {
      await openSection(page, 'facesSection');
      await page.locator('#groups .editTextButton').click();
      expect(await page.locator('#textValue').inputValue()).toBe(from);
      await page.locator('#textValue').fill(to);
      await page.locator('#addText').click();
      await waitStatus(`Saved "${to}"`);
    };
    await edit('Jahn', 'John');
    await replace('cup.svg', 'cup-v2.svg', cupWithHandle);
    await waitStatus('Kept settings for Body and Lid. New: Handle. Gone: none.');
    expect(await groups()).toEqual([['Body', 'Lid', 'Handle', 'John']]);
    await edit('John', 'Joan');
    expect(await groups()).toEqual([['Body', 'Lid', 'Handle', 'Joan']]);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('refuses a file with no shapes', async () => {
    const { page } = harness;
    await addFaceWithDrawing();
    const depth = await page.evaluate(() => window.inlayr.undoDepth());
    await replace('cup.svg', 'empty.svg', svg(''));
    await waitStatus('empty.svg did not replace cup.svg: it has no shapes to inlay.');
    expect(await groups()).toEqual([['Body', 'Lid']]);
    expect(await page.locator('.artwork-name').allInnerTexts()).toEqual(['cup.svg']);
    expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(depth);
  }, 240_000);

  it('names the other faces still using the old file', async () => {
    const { page } = harness;
    await addFaceWithDrawing();
    await page.evaluate(() => window.inlayr.setView('bottom'));
    await page.waitForTimeout(500);
    const box = (await page.evaluate(() => window.inlayr.modelScreenBox()))!;
    // Clear of Face 1's handles, which show through the model.
    await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.15);
    await waitStatus('Added Face 2');
    await addSvg('cup.svg', cup);
    await waitStatus('onto Face 2');
    await replace('cup.svg', 'cup-v2.svg', cupWithHandle);
    await waitStatus('Face 1 still uses cup.svg.');
    expect(await groups()).toEqual([['Body', 'Lid'], ['Body', 'Lid', 'Handle']]);
  }, 240_000);

  it('says in full that shapes will be hidden, on a phone too, and keeps saying it', async () => {
    const { page } = harness;
    const nested = (count: number) => svg(Array.from({ length: count }, (_, i) =>
      `<rect x="${i * 2}" y="${i * 2}" width="${100 - i * 4}" height="${100 - i * 4}" fill="${i % 2 ? '#0000ff' : '#ff0000'}"/>`).join(''));
    const warning = 'Some shapes will be hidden by others. Showing them all takes more than 8 extra groups, so each colour has one group. ' +
      'If this is a traced picture, trace it again without stacking the colours.';
    /** Whether every word of the warning is on screen, not covered, folded or scrolled away. */
    const readable = () => page.locator('.sc-report .sc-text').evaluate((element, text) => {
      const node = element.firstChild!, start = node.textContent!.indexOf(text);
      if (start < 0) return `not in: ${node.textContent}`;
      const range = document.createRange();
      // By word: the space that ends a wrapped line hangs outside the box.
      return [...text.matchAll(/\S+/g)].every((word) => {
        range.setStart(node, start + word.index);
        range.setEnd(node, start + word.index + word[0].length);
        const box = range.getBoundingClientRect();
        return [box.left + 1, box.right - 1].every((x) => element.contains(document.elementFromPoint(x, box.top + box.height / 2)));
      });
    }, warning);

    await page.setViewportSize({ width: 1280, height: 720 });
    await addFaceWithDrawing();
    await replace('cup.svg', 'eleven.svg', nested(11));
    await page.click('#byColor');
    await waitStatus('Grouped 11 objects on Face 1 into 2 fill colours.');
    expect(await groups()).toEqual([['Red', 'Blue']]);
    expect(await readable()).toBe(true);
    // Longer than a passing message is shown, and with the list of risks as full as it gets.
    await page.clock.install();
    await openSection(page, 'facesSection');
    await page.fill('#depth', '-11');
    await page.locator('#depth').press('Tab');
    await page.locator('.sc-wall').first().waitFor({ state: 'attached' });
    await page.clock.runFor(20_000);
    expect(await readable()).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(readable).toBe(true);

    // It goes once it is no longer true.
    await page.click('#byObject');
    await expect.poll(() => page.locator('.sc-report').count()).toBe(0);
    await page.click('#byColor');
    await page.locator('.sc-report').waitFor();

    await replace('eleven.svg', `${'a long file name '.repeat(8)}.svg`, nested(12));
    await waitStatus('Kept settings for Red and Blue.');
    await expect.poll(readable).toBe(true);
    // The button that dismisses it is on screen too, however long the report.
    await expect.poll(() => page.locator('.sc-report .sc-dismiss').evaluate((button) => button.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
    expect(await groups()).toEqual([['Red', 'Blue']]);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('works on a phone', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.waitForSelector('#view canvas');
    await harness.upload('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    const canvas = await page.evaluate(() => window.inlayr.canvasRect());
    await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await waitStatus('Added Face 1');
    await addSvg('cup.svg', cup);
    await waitStatus('onto Face 1');
    await replace('cup.svg', 'cup-v2.svg', cupWithHandle);
    // The message is readable in the status list, and the list itself can be opened.
    await waitStatus('Kept settings for Body and Lid. New: Handle. Gone: none.');
    expect(await groups()).toEqual([['Body', 'Lid', 'Handle']]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(harness.failures).toEqual([]);
  }, 240_000);
});
