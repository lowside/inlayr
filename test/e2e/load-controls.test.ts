/**
 * End-to-end: loading files the way a person does (spec 0012 AC8).
 *
 * Every load here goes through a visible button and the browser's own file chooser.
 * Setting files on the hidden #model and #svg inputs passes even when the buttons are
 * not drawn, which is how a sidebar with no usable load control once shipped.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FileChooser, Locator } from 'playwright';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg, slicer3mf, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => {
  harness = await startHarness();
  // Playwright intercepts choosers only while something listens. Without a permanent
  // listener, a click can open the native chooser before waitForEvent takes effect.
  harness.page.on('filechooser', () => {});
}, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const stl = (name: string, size = 20) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl(size)) });
const svg = (name: string, text = oneGroupSvg) => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(text) });

const loadModel = () => harness.page.getByRole('button', { name: 'Load model (STL or 3MF)', exact: true });
const replaceModel = () => harness.page.getByRole('button', { name: 'Replace model', exact: true });
const addSvg = () => harness.page.getByRole('button', { name: 'Add SVG', exact: true });

const waitStatus = (needle: string) =>
  harness.page.waitForFunction(
    (n) => document.getElementById('statusItems')!.innerText.includes(n),
    needle,
    { timeout: 60_000 },
  );

async function openAt(width: number, height: number): Promise<void> {
  await harness.page.setViewportSize({ width, height });
  await harness.page.reload();
  await harness.page.waitForSelector('#view canvas');
}

/**
 * The whole button is on screen, unclipped, without scrolling. Playwright's isVisible()
 * is true for a button inside a 0px-high overflow:hidden row, so hit-test its corners.
 */
async function expectOnScreen(control: Locator, what: string, minHeight = 24): Promise<void> {
  expect(await control.count(), `${what} exists once`).toBe(1);
  const seen = await control.evaluate((el) => {
    const { left, right, top, bottom, height } = el.getBoundingClientRect();
    const corners = [[left + 4, top + 4], [right - 4, top + 4], [left + 4, bottom - 4], [right - 4, bottom - 4]];
    return { height, drawn: corners.every(([x, y]) => document.elementFromPoint(x, y) === el) };
  });
  expect(seen.height, `${what} height`).toBeGreaterThanOrEqual(minHeight);
  expect(seen.drawn, `${what} is drawn at all four corners`).toBe(true);
}

/** Clicks the button's own pixels, so nothing scrolls or forces it into reach. */
async function chooseByClick(control: Locator): Promise<FileChooser> {
  const box = (await control.boundingBox())!;
  const [chooser] = await Promise.all([
    harness.page.waitForEvent('filechooser', { timeout: 5_000 }),
    harness.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2),
  ]);
  return chooser;
}

/** Reaches the button with Tab alone, then presses a key. */
async function chooseByKey(control: Locator, key: 'Enter' | 'Space'): Promise<FileChooser> {
  await harness.page.locator('#skipToActions').focus();
  const focused = () => control.evaluate((el) => el === document.activeElement);
  for (let i = 0; i < 40 && !await focused(); i++) await harness.page.keyboard.press('Tab');
  expect(await focused(), 'Tab reaches the button').toBe(true);
  // A button clipped to nothing still takes focus, so check that focus is somewhere visible.
  await expectOnScreen(control, 'focused button');
  const [chooser] = await Promise.all([
    harness.page.waitForEvent('filechooser', { timeout: 5_000 }),
    harness.page.keyboard.press(key),
  ]);
  return chooser;
}

/** Clicks the middle of the top face, wherever this viewport draws it. */
async function addTopFace(): Promise<void> {
  const canvas = (await harness.page.locator('#view canvas').boundingBox())!;
  await harness.page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await waitStatus('Added Face 1');
}

async function expectAddSvgDisabled(reason: string): Promise<void> {
  await expectOnScreen(addSvg(), 'disabled Add SVG');
  expect(await addSvg().isDisabled()).toBe(true);
  await expectOnScreen(harness.page.getByText(reason, { exact: true }), 'reason', 12);
}

describe('load controls', () => {
  for (const [width, height] of [[1280, 720], [1280, 900], [390, 844], [600, 800]] as const) {
    it(`loads, adds and replaces files through visible buttons at ${width}x${height}`, async () => {
      const { page } = harness;
      await openAt(width, height);
      await expectOnScreen(loadModel(), 'Load model');
      expect(await loadModel().innerText()).toBe('Load model');
      await expectAddSvgDisabled('Load a model first');

      const modelChooser = await chooseByClick(loadModel());
      expect(await modelChooser.element().getAttribute('accept')).toBe('.stl,.3mf');
      await modelChooser.setFiles(stl('box.stl'));
      await waitStatus('Loaded box.stl');
      await expectOnScreen(replaceModel(), 'Replace');
      expect(await page.locator('#modelLoaded').innerText()).toBe('box.stl');
      await expectAddSvgDisabled('Click a flat face on the model first');

      await addTopFace();
      await expectOnScreen(addSvg(), 'Add SVG');
      await (await chooseByClick(addSvg())).setFiles(svg('wolf.svg'));
      await waitStatus('onto Face 1');
      await expectOnScreen(addSvg(), 'Add SVG after artwork');
      await (await chooseByClick(addSvg())).setFiles(svg('blocks.svg', twoGroupsSvg));
      await page.getByText('Artwork on Face 1: 2 SVGs', { exact: true }).waitFor();

      page.once('dialog', (dialog) => void dialog.accept());
      await (await chooseByClick(replaceModel())).setFiles(stl('other.stl', 30));
      await waitStatus('Loaded other.stl');
      expect(await page.locator('#modelLoaded').innerText()).toBe('other.stl');
      await expectOnScreen(replaceModel(), 'Replace after replacing');
      await expectAddSvgDisabled('Click a flat face on the model first');
      expect(harness.failures).toEqual([]);
    });

    it(`keeps Replace and Add SVG usable after the example loads at ${width}x${height}`, async () => {
      const { page } = harness;
      await openAt(width, height);
      if (width <= 599) {
        await page.evaluate(() => { document.querySelector('aside')!.scrollTop = 1e6; });
        await page.locator('#openHelpCompact').click();
      } else {
        await page.click('#moreBtn');
        await page.locator('#moreHelp').click();
      }
      await page.locator('#helpExample').click();
      await waitStatus('Example loaded');
      // On a phone, Help was opened from the bottom of the sidebar, so go back to its top.
      await page.locator('#sidebarContent').evaluate((el) => { el.scrollTop = 0; });
      await expectOnScreen(replaceModel(), 'Replace');
      await expectOnScreen(addSvg(), 'Add SVG');
      await chooseByClick(addSvg());
      await chooseByClick(replaceModel());
    });

    it(`opens every chooser from the keyboard at ${width}x${height}`, async () => {
      await openAt(width, height);
      await (await chooseByKey(loadModel(), 'Enter')).setFiles(stl('box.stl'));
      await waitStatus('Loaded box.stl');
      await addTopFace();
      await (await chooseByKey(addSvg(), 'Space')).setFiles(svg('wolf.svg'));
      await waitStatus('onto Face 1');
      await chooseByKey(addSvg(), 'Enter');
      await chooseByKey(replaceModel(), 'Space');
    });
  }

  it('loads a 3MF saved by Bambu Studio or OrcaSlicer, whose meshes sit in other model files', async () => {
    const buffer = Buffer.from(slicer3mf([
      { object: 2, id: 1, file: 'object_1.model', size: [20, 20, 10], at: [40, 25, 5] },
      { object: 4, id: 3, file: 'object_2.model', size: [10, 10, 5], at: [65, 25, 2.5] },
      { object: 2, id: 2, file: 'object_3.model', size: [5, 5, 20], at: [40, 25, 5], subtype: 'modifier_part', name: 'infill box' },
    ]));
    await (await chooseByClick(loadModel())).setFiles({ name: 'plate.3mf', mimeType: 'model/3mf', buffer });
    await waitStatus('Left out of the model: modifier “infill box”.');
    await addTopFace();
    expect(harness.failures).toEqual([]);
  });

  it('keeps Replace in the sidebar beside a long filename', async () => {
    await openAt(1280, 720);
    const name = `${'very-long-maker-file-name-'.repeat(6)}final.stl`;
    await (await chooseByClick(loadModel())).setFiles(stl(name));
    await waitStatus('Loaded very-long');
    await expectOnScreen(replaceModel(), 'Replace');
    expect(await harness.page.locator('#modelLoaded').getAttribute('title')).toBe(name);
  });
});
