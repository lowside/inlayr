/**
 * End-to-end: choosing a face with the keyboard alone (spec 0055).
 *
 * After the model is loaded no test moves the pointer, except where it compares
 * with a click or clicks the model with the list open.
 */

import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import type { Locator } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boxStl, domeStl, oneGroupSvg } from './fixtures';
import { openSection, startHarness, type Harness } from './harness';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const press = async (...keys: string[]) => { for (const key of keys) await harness.page.keyboard.press(key); };
const waitStatus = (text: string) => harness.page.locator('.sc-transient').filter({ hasText: text }).waitFor();
const opener = () => harness.page.getByRole('button', { name: 'Choose a face from a list' });
const list = () => harness.page.getByRole('listbox', { name: 'Faces', exact: true });
const selected = () => harness.page.evaluate(() => (document.getElementById('faceSelect') as HTMLSelectElement).selectedOptions[0]?.text);
const focused = () => harness.page.evaluate(() => document.activeElement?.id);
const tinted = () => harness.page.evaluate(() => { const region = window.inlayr.listedTriangles(); return region && [...region].sort((a, b) => a - b); });
const faces = () => harness.page.evaluate(() => window.inlayr.faces().map((face) =>
  [...window.inlayr.faceTriangles(face.id)].sort((a, b) => a - b)));
const camera = () => harness.page.evaluate(() => window.inlayr.cameraState());
const undoDepth = () => harness.page.evaluate(() => window.inlayr.undoDepth());

async function load(stl: Uint8Array = boxStl()): Promise<void> {
  await harness.upload('#model', 'model.stl', stl);
  await waitStatus('Click a flat face');
}

/** Tabs until the element has focus, as a maker without a mouse would. */
async function tabTo(target: Locator): Promise<void> {
  for (let i = 0; i < 80; i++) {
    await press('Tab');
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error('Tab never reached the element');
}

async function openList(): Promise<void> {
  await tabTo(opener());
  await press('Enter');
}

function expectCamera(actual: Awaited<ReturnType<typeof camera>>, expected: Awaited<ReturnType<typeof camera>>): void {
  actual.direction.forEach((value, i) => expect(value).toBeCloseTo(expected.direction[i]!, 4));
  actual.up.forEach((value, i) => expect(value).toBeCloseTo(expected.up[i]!, 4));
}

/** The 3MF model parts, which hold everything the slicer reads. */
async function exported(): Promise<string> {
  const { page } = harness;
  await page.click('#generate');
  await page.waitForFunction(() => window.inlayr.viewMode() === 'result', undefined, { timeout: 60_000 });
  const pending = page.waitForEvent('download');
  await page.click('#export3mf');
  const files = unzipSync(new Uint8Array(await readFile((await (await pending).path())!)));
  return Object.keys(files).filter((name) => name.endsWith('.model')).sort().map((name) => strFromU8(files[name]!)).join('');
}

describe('choosing a face with the keyboard (spec 0055)', () => {
  it('opens, moves, tints, adds and escapes with keys alone', async () => {
    const { page } = harness;
    await load();
    // The link takes no room until focus reaches it.
    expect((await opener().boundingBox())!.width).toBeLessThanOrEqual(1);
    await openList();
    expect((await opener().boundingBox())!.width).toBeLessThanOrEqual(1);
    await expect.poll(focused).toBe('faceSelect');
    expect(await list().getAttribute('aria-describedby')).toBe('faceListHint');
    const entries = ['Top 1 · 20 × 20 mm', 'Front 1 · 20 × 10 mm', 'Right 1 · 20 × 10 mm',
      'Back 1 · 20 × 10 mm', 'Left 1 · 20 × 10 mm', 'Bottom 1 · 20 × 20 mm'];
    for (const name of entries) await list().getByRole('option', { name, exact: true }).waitFor({ state: 'attached' });

    const top = await tinted();
    expect(top).toEqual([2, 3]);
    (await camera()).direction.forEach((value, i) => expect(value).toBeCloseTo([0, 0, -1][i]!, 4));
    await press('ArrowDown');
    expect(await selected()).toBe(entries[1]);
    expect(await tinted()).toEqual([4, 5]);
    (await camera()).direction.forEach((value, i) => expect(value).toBeCloseTo([0, 1, 0][i]!, 4));

    await press('ArrowUp', 'Enter');
    await waitStatus('Added Face 1');
    expect(await faces()).toEqual([top]);
    expect(await tinted()).toBeNull();
    expect(await list().isVisible()).toBe(false);
    expect(await focused()).toBe('chooseFace');
    expect(await page.locator('#svg').isEnabled()).toBe(true);

    // Added already: says so, adds no face and no undo step.
    const depth = await undoDepth();
    await press('Enter');
    expect(await selected()).toBe('Top 1 · 20 × 20 mm · added as Face 1');
    await press('Enter');
    await waitStatus('Face 1 is already active');
    expect(await faces()).toHaveLength(1);
    expect(await undoDepth()).toBe(depth);
    expect(await focused()).toBe('chooseFace');

    // Escape on the list, on each button, and the Cancel button change nothing.
    const before = await camera();
    for (const keys of [['Escape'], ['Tab', 'Escape'], ['Tab', 'Tab', 'Escape'], ['Tab', 'Tab', 'Enter']]) {
      await press('Enter', 'ArrowDown', 'ArrowDown', ...keys);
      expect(await list().isVisible()).toBe(false);
      expect(await tinted()).toBeNull();
      expect(await focused()).toBe('chooseFace');
      expectCamera(await camera(), before);
    }
    expect(await faces()).toHaveLength(1);
    expect(await undoDepth()).toBe(depth);

    // Tabbing on past the list cancels, and leaves focus where it went.
    await press('Enter', 'ArrowDown', 'Tab', 'Tab', 'Tab');
    expect(await list().isVisible()).toBe(false);
    expect(await focused()).not.toBe('chooseFace');
    expectCamera(await camera(), before);

    // A second face, then Undo from the list closes it.
    await tabTo(opener());
    await press('Enter', 'ArrowDown', 'Enter');
    await waitStatus('Added Face 2');
    await press('Enter', 'ControlOrMeta+z');
    await expect.poll(async () => (await faces()).length).toBe(1);
    expect(await list().isVisible()).toBe(false);
    expect(await focused()).toBe('chooseFace');
    expect(harness.failures).toEqual([]);
  });

  it.each([[1280, 720], [390, 844]])('adds no page scrollbar or height at %i×%i', async (width, height) => {
    const { page } = harness;
    await page.setViewportSize({ width, height });
    await load();
    await opener().focus();
    await press('Enter', 'Enter');
    await waitStatus('Added Face 1');
    // Enough artwork to push the Faces section below the fold of the scrolling sidebar.
    for (let i = 1; i <= 16; i++) {
      await harness.upload('#svg', `mark-${i}.svg`, oneGroupSvg);
      await page.getByText(`mark-${i}.svg`).first().waitFor({ state: 'attached' });
    }
    await openSection(page, 'filesSection');
    await openSection(page, 'facesSection');
    await page.evaluate(() => {
      (document.activeElement as HTMLElement).blur();
      // Scrolled to the top, so the link's place in the sidebar is far below the window.
      document.getElementById('sidebarContent')!.scrollTop = 0;
    });
    const overflow = () => page.evaluate(() => {
      const root = document.documentElement;
      return { x: root.scrollWidth - root.clientWidth, y: root.scrollHeight - root.clientHeight };
    });
    expect(await overflow()).toEqual({ x: 0, y: 0 });
    await opener().focus();
    expect(await overflow()).toEqual({ x: 0, y: 0 });
    await opener().blur();
    expect(await overflow()).toEqual({ x: 0, y: 0 });
  });

  it('keeps the group selection when Escape or the active face is chosen', async () => {
    const { page } = harness;
    await load();
    await openList();
    await press('Enter');
    await waitStatus('Added Face 1');
    await harness.upload('#svg', 'mark.svg', oneGroupSvg);
    await waitStatus('onto Face 1');
    const selection = () => page.evaluate(() => window.inlayr.selectionIds());
    await expect.poll(async () => (await selection()).length).toBe(1);
    const kept = await selection();
    await openSection(page, 'facesSection');
    await opener().focus();
    await press('Enter', 'Escape', 'Enter', 'Enter');
    await waitStatus('Face 1 is already active');
    expect(await selection()).toEqual(kept);
  });

  it('tints exactly what it adds on a finely curved, uneven mesh', async () => {
    await load(domeStl());
    await openList();
    const count = await list().locator('option').count();
    expect(count).toBeGreaterThan(5);
    await press('Escape');
    for (const index of [0, 1, Math.floor(count / 2), count - 1]) {
      await press('Enter', 'Home', ...Array<string>(index).fill('ArrowDown'));
      const region = await tinted();
      await press('Enter');
      expect(await faces()).toEqual([region]);
      await press('ControlOrMeta+z');
      await expect.poll(async () => (await faces()).length).toBe(0);
    }
  });

  it('exports the same as a face added by clicking it', async () => {
    const { page } = harness;
    const artwork = async () => {
      await harness.upload('#svg', 'mark.svg', oneGroupSvg);
      await waitStatus('onto Face 1');
      await page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
      return exported();
    };
    await load();
    await page.evaluate(() => window.inlayr.setView('top'));
    await page.waitForTimeout(500);
    const box = await page.evaluate(() => window.inlayr.modelScreenBox()!);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 1');
    const clicked = await artwork();

    await page.reload();
    await page.waitForSelector('#view canvas');
    await load();
    await openList();
    await press('Enter');
    await waitStatus('Added Face 1');
    expect(await artwork()).toBe(clicked);
  }, 180_000);

  it('lets a click on the model through, closing the list and keeping its view', async () => {
    const { page } = harness;
    await load();
    await openList();
    await press('ArrowDown');
    await page.waitForTimeout(300);
    const box = await page.evaluate(() => window.inlayr.modelScreenBox()!);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 1');
    expect(await faces()).toEqual([[4, 5]]);
    expect(await list().isVisible()).toBe(false);
  });
});
