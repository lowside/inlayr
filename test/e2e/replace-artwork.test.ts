/** End-to-end: swapping a drawing and keeping its settings (spec 0050). */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { groupByFill, openSection, startHarness, type Harness } from './harness';
import { boxStl } from './fixtures';
import { detailedSvg } from '../fixtures';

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
/** `count` squares inside each other, alternately red and blue: as drawn they need one group each. */
const nested = (count: number) => svg(Array.from({ length: count }, (_, i) =>
  `<rect x="${i * 2}" y="${i * 2}" width="${100 - i * 4}" height="${100 - i * 4}" fill="${i % 2 ? '#0000ff' : '#ff0000'}"/>`).join(''));
/** Unlike harness.upload, keeps the file name the artwork list shows. */
const addSvg = (name: string, data: string) =>
  harness.page.locator('#svg').setInputFiles({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(data) });

/** Whether every word of `warning` is on screen in the report, not covered, folded or scrolled away. */
const reads = (warning: string) => harness.page.locator('.sc-report .sc-text').evaluate((element, text) => {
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
    await page.getByRole('radio', { name: 'Selected groups' }).check();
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
    const warning = 'Some shapes will be hidden by others. Showing them all takes more than 8 extra groups, so each colour has one group. ' +
      'If this is a traced picture, trace it again without stacking the colours.';
    const readable = () => reads(warning);

    await page.setViewportSize({ width: 1280, height: 720 });
    await addFaceWithDrawing();
    await replace('cup.svg', 'eleven.svg', nested(11));
    await groupByFill(page);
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
    await groupByFill(page);
    await page.locator('.sc-report').waitFor();

    await replace('eleven.svg', `${'a long file name '.repeat(8)}.svg`, nested(12));
    await waitStatus('Kept settings for Red and Blue.');
    await expect.poll(readable).toBe(true);
    // The button that dismisses it is on screen too, however long the report.
    await expect.poll(() => page.locator('.sc-report .sc-dismiss').evaluate((button) => button.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
    expect(await groups()).toEqual([['Red', 'Blue']]);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('says that a drawing is too detailed to split, and not that it needs too many groups', async () => {
    const { page } = harness;
    const warning = 'The artwork is too detailed to split where colours overlap, so each colour has one group. ' +
      'Some shapes may print under others. Check the preview before you print.';
    const report = page.locator('.sc-report');
    // About 6 million points to compare, to print one red square on the blue one.
    const detailed = detailedSvg(100, 300);
    await page.setViewportSize({ width: 1280, height: 720 });
    await addFaceWithDrawing();
    await replace('cup.svg', 'detailed.svg', detailed);
    await waitStatus('Replaced cup.svg with detailed.svg');
    await groupByFill(page);
    await waitStatus('Grouped 203 objects on Face 1 into 2 fill colours.');
    expect(await groups()).toEqual([['Red', 'Blue']]);
    expect(await reads(warning)).toBe(true);
    expect(await report.innerText()).not.toContain('extra groups');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => reads(warning)).toBe(true);
    await report.locator('.sc-dismiss').click();
    expect(await report.count()).toBe(0);

    await replace('detailed.svg', `${'a long file name '.repeat(8)}.svg`, detailed);
    await waitStatus('Kept settings for Red and Blue.');
    expect(await groups()).toEqual([['Red', 'Blue']]);
    await expect.poll(() => reads(warning)).toBe(true);
    expect(await report.innerText()).not.toContain('extra groups');
    // On its own it is too detailed as well, so this must not promise that By fill colour helps.
    expect(await report.innerText()).not.toContain('By fill colour');
    await report.locator('.sc-dismiss').click();
    expect(await report.count()).toBe(0);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('says after Replace when By fill colour can still split the drawing', async () => {
    const { page } = harness;
    const warning = 'Check the preview before you print. By fill colour may still split it, as it compares the new drawing alone.';
    // About 3 million points each: one is split, the old and the new one together are not.
    const detailed = detailedSvg(100, 150);
    await page.setViewportSize({ width: 1280, height: 720 });
    await addFaceWithDrawing();
    await replace('cup.svg', 'detailed.svg', detailed);
    await waitStatus('Replaced cup.svg with detailed.svg');
    await groupByFill(page);
    await waitStatus('Grouped 203 objects into 3 groups.');
    await replace('detailed.svg', 'detailed-v2.svg', detailed);
    await waitStatus('Replaced detailed.svg with detailed-v2.svg');
    expect(await groups()).toEqual([['Red', 'Blue']]);
    await expect.poll(() => reads(warning)).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => reads(warning)).toBe(true);
    await groupByFill(page);
    await waitStatus('Grouped 203 objects into 3 groups.');
    expect(await groups()).toEqual([['Red', 'Blue', 'Red']]);
    expect(await page.locator('.sc-report').count()).toBe(0);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('does not warn about a detailed drawing in which no colours overlap', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 720 });
    await addFaceWithDrawing();
    await replace('cup.svg', 'cut-out.svg', detailedSvg(100, 300, false));
    await waitStatus('Replaced cup.svg with cut-out.svg');
    await groupByFill(page);
    await waitStatus('Grouped 201 objects into 2 fill colours.');
    expect(await groups()).toEqual([['Red', 'Blue']]);
    expect(await page.locator('.sc-report').count()).toBe(0);
    await replace('cut-out.svg', 'cut-out-v2.svg', detailedSvg(100, 300, false));
    await waitStatus('Kept settings for Red and Blue.');
    expect(await page.locator('.sc-report').innerText()).not.toContain('too detailed');
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('says it is grouping before it starts, and stops saying it when that fails', async () => {
    const { page } = harness;
    const progress = page.locator('.sc-progress');
    await addFaceWithDrawing();
    await replace('cup.svg', 'ten.svg', nested(10));
    await waitStatus('Replaced cup.svg with ten.svg');
    const before = await groups();
    const depth = await page.evaluate(() => window.inlayr.undoDepth());
    /** Clicks, and reads what is there before the browser can draw: the message, and the groups as they were. */
    const click = () => page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('#byColor')!.click();
      return { message: document.querySelector('.sc-progress')?.textContent, groups: window.inlayr.faces().map((face) => face.groups) };
    });
    const grouping = { message: 'Grouping by fill colour… A very detailed drawing can take a minute.', groups: before };

    // Stands in for the geometry kernel running out of memory.
    await page.evaluate(() => {
      const { findIndex } = Array.prototype;
      Array.prototype.findIndex = () => { Array.prototype.findIndex = findIndex; throw new Error('out of memory'); };
    });
    expect(await click()).toEqual(grouping);
    await waitStatus('Not grouped by fill colour, so the groups are as they were. out of memory');
    expect(await progress.count()).toBe(0);
    expect(await groups()).toEqual(before);
    expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(depth);

    expect(await click()).toEqual(grouping);
    await waitStatus('Grouped 10 objects into 10 groups.');
    expect(await progress.count()).toBe(0);
    expect(await page.locator('.sc-error').count()).toBe(0);

    // Replace groups again too. Its message is up when the file is chosen and goes with the result.
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      new MutationObserver(() => {
        const message = document.querySelector('.sc-progress')?.textContent;
        if (message) seen.push(`${message} ${window.inlayr.faces()[0].groups.length}`);
      }).observe(document.querySelector('#statusDone')!, { childList: true, subtree: true });
    });
    await replace('ten.svg', 'eleven.svg', nested(11));
    await waitStatus('Kept settings for Red and Blue. New: none. Gone: none. Red and Blue have fewer groups now');
    expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen[0]))
      .toBe('Replacing the drawing… A very detailed one can take a minute. 10');
    expect(await progress.count()).toBe(0);
    await replace('eleven.svg', 'empty.svg', svg(''));
    await waitStatus('empty.svg did not replace eleven.svg');
    expect(await progress.count()).toBe(0);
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
