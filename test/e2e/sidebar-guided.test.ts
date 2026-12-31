import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const status = (text: string) => harness.page.waitForFunction(
  value => document.querySelector('#statusItems')!.textContent!.includes(value), text, { timeout: 60_000 },
);
async function choose(button: string, name: string, data: string | Uint8Array): Promise<void> {
  const [chooser] = await Promise.all([harness.page.waitForEvent('filechooser'), harness.page.locator(button).click()]);
  await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
}
async function model(): Promise<void> {
  await choose('#replaceModelBtn', 'box.stl', boxStl());
  await status('Loaded box.stl');
}
async function face(): Promise<void> {
  const canvas = await harness.page.locator('#view canvas').boundingBox();
  await harness.page.mouse.click(canvas!.x + canvas!.width / 2, canvas!.y + canvas!.height / 2);
  await status('Added Face 1');
}
async function artwork(): Promise<void> {
  await choose('#addSvgBtn', 'wolf.svg', oneGroupSvg);
  await status('onto Face 1');
}
const open = (id: string) => harness.page.locator(id).evaluate((element: HTMLDetailsElement) => element.open);

describe('guided sidebar sections', () => {
  for (const [width, height] of [[1280, 720], [1280, 900], [390, 844]] as const) {
    it(`guides the real workflow at ${width}×${height}`, async () => {
      const { page } = harness;
      await page.setViewportSize({ width, height });
      expect(await open('#facesSection')).toBe(false);
      expect(await open('#groupsSection')).toBe(false);
      expect(await open('#transform')).toBe(false);
      expect(await page.locator('#x').isVisible()).toBe(false);
      expect(await page.locator('#svgLoaded').innerText()).toContain('Load a model first');
      expect(await page.locator('#faces').innerText()).toBe('');
      expect(await page.locator('#addSvgBtn').isVisible()).toBe(true);
      expect(await page.locator('#filesHint').isVisible()).toBe(true);
      expect(await page.locator('#facesSection > summary').evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      await model();
      expect(await open('#facesSection')).toBe(true);
      await face();
      await artwork();
      expect(await open('#groupsSection')).toBe(true);
      expect(await open('#transform')).toBe(true);
      expect(await open('#filesSection')).toBe(false);
      expect(await page.locator('#filesHint').evaluate((element: HTMLElement) => element.hidden)).toBe(true);
      // One group: there is no "all of them" to count.
      expect(await page.locator('#xScope').textContent()).toBe('');
      expect(await page.locator('#addSvgBtn').isVisible()).toBe(true);
      expect(harness.failures).toEqual([]);
    }, 180_000);
  }
  it('opens a saved project in the working layout', async () => {
    const { page } = harness;
    await model();
    await face();
    await artwork();
    await page.locator('#moreBtn').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save').click()]);
    const bytes = await readFile((await download.path())!);
    await page.reload();
    await page.waitForSelector('#view canvas');
    await page.locator('#moreBtn').click();
    await choose('#open', 'saved.inlayr', bytes);
    await status('Opened saved.inlayr');
    expect(await open('#groupsSection')).toBe(true);
    expect(await open('#transform')).toBe(true);
    expect(await open('#filesSection')).toBe(false);
    const before = await page.locator('#projectLoaded').textContent();
    const undo = await page.locator('#undo').isDisabled();
    await page.locator('#transform > summary').click();
    expect(await page.locator('#projectLoaded').textContent()).toBe(before);
    expect(await page.locator('#undo').isDisabled()).toBe(undo);
  }, 180_000);

  it('does not fold a focused section on an automatic transition', async () => {
    const { page } = harness;
    await model();
    await face();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#addSvgBtn').click()]);
    const files = page.locator('#filesSection > summary');
    await files.focus();
    const scroll = await page.locator('#sidebarContent').evaluate(element => element.scrollTop);
    await chooser.setFiles({ name: 'wolf.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg) });
    await status('onto Face 1');
    expect(await open('#filesSection')).toBe(true);
    expect(await files.evaluate(element => document.activeElement === element)).toBe(true);
    expect(await page.locator('#sidebarContent').evaluate(element => element.scrollTop)).toBe(scroll);
  }, 180_000);

  for (const input of ['mouse', 'keyboard'] as const) {
    it(`keeps Faces open and focused when Edit reaches a face with artwork (${input})`, async () => {
      const { page } = harness;
      await model();
      await face();
      await artwork();
      await page.evaluate(() => window.inlayr.setView('bottom'));
      await page.waitForTimeout(500);
      const box = (await page.evaluate(() => window.inlayr.modelScreenBox()))!;
      // Off centre: Face 1's handles sit over the middle of the part.
      await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.15);
      await status('Added Face 2');
      expect(await open('#facesSection')).toBe(true);
      const edit = page.locator('#faces .face[aria-label="Face 1"] .activate');
      if (input === 'mouse') await edit.click();
      else {
        await edit.focus();
        await page.keyboard.press('Enter');
      }
      await status('Face 1 active');
      expect(await open('#facesSection')).toBe(true);
      expect(await page.locator('#faces .face.active').evaluate(el => document.activeElement === el && el.getAttribute('aria-label'))).toBe('Face 1');
    }, 180_000);
  }

  it('restores a draft in the working layout', async () => {
    const { page } = harness;
    await model();
    await face();
    await artwork();
    await expect.poll(() => page.evaluate(async () => {
      const databases = await indexedDB.databases();
      if (!databases.some(entry => entry.name === 'inlayr-recovery')) return 0;
      return new Promise<number>((resolve, reject) => {
        const request = indexedDB.open('inlayr-recovery');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const count = db.transaction('drafts').objectStore('drafts').count();
          count.onsuccess = () => { db.close(); resolve(count.result); };
          count.onerror = () => reject(count.error);
        };
      });
    }), { timeout: 30_000 }).toBeGreaterThan(0);
    page.once('dialog', dialog => void dialog.accept());
    await page.reload();
    await page.waitForSelector('#view canvas');
    await page.locator('#recoveryRestore').click();
    await status('Opened your unsaved draft');
    expect(await open('#groupsSection')).toBe(true);
    expect(await open('#transform')).toBe(true);
    expect(await open('#filesSection')).toBe(false);
  }, 180_000);

  it('keeps the header Help trigger working at desktop and phone sizes', async () => {
    const { page } = harness;
    for (const [width, height] of [[1280, 720], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.locator('#sidebarHelp').click();
      expect(await page.locator('#help').evaluate((element: HTMLDialogElement) => element.open)).toBe(true);
      await page.keyboard.press('Escape');
      expect(await page.locator('#sidebarHelp').evaluate(element => document.activeElement === element)).toBe(true);
    }
  });

  it('preserves a manual fold through a later step and keeps keyboard focus', async () => {
    const { page } = harness;
    const summary = page.locator('#groupsSection > summary');
    await summary.focus();
    await page.keyboard.press('Enter');
    expect(await open('#groupsSection')).toBe(true);
    expect(await summary.evaluate(el => document.activeElement === el)).toBe(true);
    await page.keyboard.press('Space');
    expect(await open('#groupsSection')).toBe(false);
    await model();
    await face();
    await artwork();
    expect(await open('#groupsSection')).toBe(false);
    const text = page.locator('#textSection > summary');
    await text.click();
    expect(await open('#textSection')).toBe(true);
    await summary.focus();
    await page.keyboard.press('Space');
    expect(await open('#groupsSection')).toBe(true);
    expect(await summary.evaluate(el => document.activeElement === el)).toBe(true);
    const placement = page.locator('#transform > summary');
    await placement.click();
    expect(await open('#transform')).toBe(false);
    await placement.focus();
    await page.keyboard.press('Enter');
    expect(await open('#transform')).toBe(true);
    expect(await placement.evaluate(el => document.activeElement === el)).toBe(true);
    expect(await open('#textSection')).toBe(true);
  }, 180_000);
});
