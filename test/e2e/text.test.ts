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

  /** A box with one face picked and `text` placed on it. */
  async function placed(text: string): Promise<void> {
    const { page } = harness;
    await harness.upload('#model', 'box.stl', boxStl(60, 40, 10));
    await waitStatus('Click a flat face to add it');
    await page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await page.locator('details.text summary').click();
    await page.locator('#textValue').fill(text);
    await page.locator('#textSize').fill('6');
    await page.locator('#addText').click();
    await waitStatus(`Added "${text}"`);
  }

  const project = async () => {
    const [download] = await Promise.all([harness.page.waitForEvent('download'), harness.page.evaluate(() => window.inlayr.save())]);
    return JSON.parse(await readFile((await download.path())!, 'utf8')).faces[0];
  };

  it('says why split letters cannot be edited', async () => {
    const { page } = harness;
    await placed('AB');
    expect(await page.locator('.editTextButton').isEnabled()).toBe(true);
    await page.locator('.editTextButton').click();
    await page.locator('#byObject').click();
    const buttons = page.locator('#groups .editTextButton');
    await expect.poll(() => buttons.count()).toBe(2);
    expect(await buttons.evaluateAll((all) => all.map((button) => (button as HTMLButtonElement).disabled))).toEqual([true, true]);
    expect(await page.locator('#groups fieldset.active .editText .hint').innerText()).toContain('another group or deleted');
    // The edit that was open has nothing left to save.
    expect(await page.locator('#addText').textContent()).toBe('Add text');
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('edits text in place', async () => {
    const { page } = harness;
    await placed('Ruby');
    await page.keyboard.press('ArrowRight');
    const before = await project();
    // What the Add form holds is the maker's next text, and editing leaves it alone.
    await page.locator('details.text summary').click();
    await page.locator('#textValue').fill('Next');
    await page.locator('#textSize').fill('5');
    await page.locator('details.text summary').click();

    const edit = page.locator('#groups .editTextButton');
    await edit.click();
    expect(await page.locator('#textValue').inputValue()).toBe('Ruby');
    expect(await page.locator('#textSize').inputValue()).toBe('6.00');
    expect(await page.locator('#addText').innerText()).toBe('Save text');
    await page.locator('#textValue').fill('Unsaved');
    await page.keyboard.press('Escape');
    expect(await page.locator('#textValue').inputValue()).toBe('Next');
    expect(await page.locator('#textSize').inputValue()).toBe('5');
    expect((await faces())[0].groups).toEqual(['Ruby']);

    await edit.click();
    await page.locator('#textValue').fill('Gary');
    await page.locator('#addText').click();
    await waitStatus('Saved "Gary" on Face 1');
    expect((await faces())[0].groups).toEqual(['Gary']);
    expect(await page.locator('#addText').textContent()).toBe('Add text');
    const after = await project();
    expect(after.texts).toEqual([{ ...before.texts[0], text: 'Gary' }]);
    const { placement, name: _name, ...kept } = before.groups[0];
    expect(after.groups[0]).toMatchObject({ depth: kept.depth, color: kept.color, clearance: kept.clearance });
    expect(after.groups[0].placement.rotation).toBe(placement.rotation);
    // The baseline holds, so the offset moves only by the change in the ink box.
    expect(Math.abs(after.groups[0].placement.y - placement.y)).toBeLessThan(0.5);

    await page.locator('#undo').click();
    expect((await faces())[0].groups).toEqual(['Ruby']);
    await page.locator('#redo').click();
    expect((await faces())[0].groups).toEqual(['Gary']);

    await edit.click();
    await page.locator('#textValue').fill('A very long name that cannot fit');
    await page.locator('#addText').click();
    await waitStatus('no longer fits Face 1');
    // The warning ends the message, so none of it may be clipped.
    expect(await page.locator('#statusDone .sc-transient .sc-text').evaluate((text) => text.scrollHeight - text.clientHeight)).toBeLessThanOrEqual(1);
    // The drawn letters are the new ones: "Gary" was under 25 mm wide.
    await expect.poll(() => page.evaluate(() => Math.max(...window.inlayr.previewBounds().map((mesh) => mesh.max[0] - mesh.min[0]))))
      .toBeGreaterThan(40);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('redraws the outline after an edit of the same length', async () => {
    const { page } = harness;
    await placed('Jahn');
    const drawn = () => page.evaluate(() => window.inlayr.activeOutlineSegments());
    await expect.poll(drawn).toBeGreaterThan(0);
    const jahn = await drawn();

    await page.locator('#groups .editTextButton').click();
    await page.locator('#textValue').fill('John');
    await page.locator('#addText').click();
    await waitStatus('Saved "John"');
    // Same letter count, same anchor: only the shapes differ.
    await expect.poll(drawn).not.toBe(jahn);
    await page.locator('#undo').click();
    await expect.poll(drawn).toBe(jahn);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('restores an edited text from a draft', async () => {
    const { page } = harness;
    await placed('Ruby');
    await page.locator('#groups .editTextButton').click();
    await page.locator('#textValue').fill('Gary');
    await page.locator('#addText').click();
    await waitStatus('Saved "Gary"');
    await expect.poll(() => page.evaluate(async () => {
      // Opening a database the app has not made yet would leave it without its store.
      if (!(await indexedDB.databases()).some((entry) => entry.name === 'inlayr-recovery')) return '';
      return new Promise<string>((resolve) => {
      const request = indexedDB.open('inlayr-recovery');
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('drafts')) { db.close(); resolve(''); return; }
        const all = db.transaction('drafts', 'readonly').objectStore('drafts').getAll();
        all.onsuccess = () => { db.close(); resolve(all.result.map((record) => String(record.bytes)).join()); };
      };
      });
    }), { timeout: 30_000 }).toContain('"Gary"');

    page.once('dialog', (dialog) => void dialog.accept());
    await page.reload();
    await page.locator('#recoveryRestore').click();
    await waitStatus('Opened your unsaved draft');
    await page.locator('#groups .editTextButton').click();
    expect(await page.locator('#textValue').inputValue()).toBe('Gary');
    expect(harness.failures).toEqual([]);
  }, 240_000);
});
