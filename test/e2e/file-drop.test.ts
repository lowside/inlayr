/**
 * End-to-end: files dropped on the page (spec 0012 AC9).
 *
 * Left alone, Chrome downloads a dropped STL and opens a dropped SVG in a new tab.
 * `drop` goes through the browser's own drag input rather than a scripted event, so
 * that default really runs when the app fails to take the drop.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg, twoGroupsSvg } from './fixtures';

let harness: Harness;
let dir: string;
/** Tabs opened and files downloaded behind the app's back. */
let escaped: string[];

async function start(options?: Parameters<typeof startHarness>[0]): Promise<void> {
  harness = await startHarness(options);
  escaped = [];
  harness.page.context().on('page', () => escaped.push('tab'));
  harness.page.on('download', () => escaped.push('download'));
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'inlayr-drop-'));
  await start();
}, 180_000);
afterEach(async () => {
  await harness?.close();
  await rm(dir, { recursive: true, force: true });
}, 60_000);

const waitStatus = (text: string) => harness.page.waitForFunction(
  (needle) => document.getElementById('statusItems')!.innerText.includes(needle), text, { timeout: 10_000 },
);

async function drop(selector: string, files: Record<string, string | Uint8Array>): Promise<void> {
  const { page } = harness;
  const paths = await Promise.all(Object.entries(files).map(async ([name, data]) => {
    const path = join(dir, name);
    await writeFile(path, data);
    return path;
  }));
  const target = page.locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const session = await page.context().newCDPSession(page);
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await session.send('Input.dispatchDragEvent', { type, ...at, data });
  }
  await session.detach();
}

/** Whether the app cancels a drag of this kind, so the browser does nothing with it. */
const cancels = (selector: string, kind: 'file' | 'text/uri-list' | 'text/plain') => harness.page.evaluate(([css, type]) => {
  return ['dragover', 'drop'].map((name) => {
    const dataTransfer = new DataTransfer();
    if (type === 'file') dataTransfer.items.add(new File(['<svg/>'], 'two-groups.svg', { type: 'image/svg+xml' }));
    else dataTransfer.setData(type, 'https://example.com/part.stl');
    return !document.querySelector(css)!.dispatchEvent(new DragEvent(name, { bubbles: true, cancelable: true, dataTransfer }));
  });
}, [selector, kind] as const);

const job = () => harness.page.evaluate(() => ({
  model: document.getElementById('modelLoaded')!.innerText,
  faces: window.inlayr.faces(), undo: window.inlayr.undoDepth(),
}));

async function addFace(): Promise<void> {
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
}

async function unsavedJob(): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await waitStatus('Click a flat face');
  await addFace();
  await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
  await waitStatus('onto Face 1');
}

describe('files dropped on the page', () => {
  it('are never handed to the browser, on the canvas or the sidebar', async () => {
    await unsavedJob();
    const before = await job();
    for (const selector of ['#view canvas', '#stateLine']) {
      expect(await cancels(selector, 'file'), selector).toEqual([true, true]);
    }
    expect(await job()).toEqual(before);
  });

  it('load a model and add artwork the way the buttons do', async () => {
    const { page } = harness;
    await drop('#view canvas', { 'BOX.STL': boxStl() });
    await waitStatus('Loaded BOX.STL. Click a flat face to add it.');
    await addFace();
    await drop('#view canvas', { 'wolf.svg': oneGroupSvg });
    await waitStatus('onto Face 1');
    // A group card takes drops of its own when cards are reordered.
    await drop('#groups fieldset', { 'blocks.svg': twoGroupsSvg });
    await page.getByText('Artwork on Face 1: 2 SVGs', { exact: true }).waitFor({ timeout: 10_000 });
    expect((await job()).faces[0]!.groups).toEqual(['wolf', 'red', 'green']);
    await page.click('#undo');
    expect((await job()).faces[0]!.groups).toEqual(['wolf']);

    await drop('#sidebar', { 'a.svg': oneGroupSvg, 'b.svg': twoGroupsSvg });
    await page.getByRole('dialog', { name: 'Assign SVG files to faces' }).waitFor({ timeout: 10_000 });
    expect(escaped).toEqual([]);
    expect(harness.failures).toEqual([]);
  });

  it('ask before replacing unsaved work', async () => {
    await unsavedJob();
    const before = await job();
    const asked: string[] = [];
    harness.page.once('dialog', (dialog) => { asked.push(dialog.message()); void dialog.dismiss(); });
    await drop('#view canvas', { 'other.stl': boxStl(30) });
    await waitStatus('Cancelled. Your current work is unchanged.');
    expect(await job()).toEqual(before);
    harness.page.once('dialog', (dialog) => { asked.push(dialog.message()); void dialog.accept(); });
    await drop('#view canvas', { 'other.stl': boxStl(30) });
    await waitStatus('Loaded other.stl');
    expect(asked).toHaveLength(2);
    for (const message of asked) expect(message).toMatch(/discard unsaved changes and load this model/i);
    expect(escaped).toEqual([]);
  });

  it('say what is missing when an SVG has no face to go on', async () => {
    const errors = harness.page.locator('.sc-error');
    await drop('#view canvas', { 'wolf.svg': oneGroupSvg });
    await waitStatus('Load a model first');
    await drop('#view canvas', { 'box.stl': boxStl() });
    await waitStatus('Loaded box.stl');
    expect(await errors.count()).toBe(0);
    await drop('#view canvas', { 'wolf.svg': oneGroupSvg });
    await waitStatus('Click a flat face on the model first');
    // Doing what it asks clears it.
    await addFace();
    expect(await errors.count()).toBe(0);
    expect((await job()).faces[0]!.groups).toEqual([]);
    expect(escaped).toEqual([]);
  });

  it('explain anything the app cannot open and leave the job alone', async () => {
    await unsavedJob();
    const before = await job();
    const error = harness.page.locator('.sc-error .sc-text');
    for (const [files, named] of [
      [{ 'notes.txt': 'hello' }, 'Cannot open notes.txt here.'],
      [{ 'job.inlayr': '{}' }, 'Open projects from More.'],
      [{ 'a.stl': boxStl(), 'b.stl': boxStl() }, 'Cannot open those files together.'],
      [{ 'a.stl': boxStl(), 'wolf.svg': oneGroupSvg }, 'Cannot open those files together.'],
    ] as [Record<string, string | Uint8Array>, string][]) {
      await drop('#view canvas', files);
      await error.filter({ hasText: named }).waitFor({ timeout: 10_000 });
      expect(await error.count()).toBe(1);
    }
    expect(await job()).toEqual(before);
    // The next file that opens clears the complaint.
    await drop('#view canvas', { 'wolf.svg': oneGroupSvg });
    await waitStatus('onto Face 1');
    expect(await error.count()).toBe(0);
    expect(escaped).toEqual([]);
  });

  it('wait for an open dialog, except Welcome, which gives way', async () => {
    const { page } = harness;
    await page.click('#moreBtn');
    await page.click('#moreHelp');
    await drop('#help', { 'box.stl': boxStl() });
    await waitStatus('Close the open dialog');
    expect((await job()).model).toBe('None loaded');
    await harness.close();

    await start({ welcomeDismissed: false });
    await harness.page.locator('#welcome[open]').waitFor();
    await drop('#welcome', { 'box.stl': boxStl() });
    await waitStatus('Loaded box.stl');
    expect(await harness.page.locator('#welcome[open]').count()).toBe(0);
    // Focus goes to the skip link, which only the keyboard draws.
    await harness.page.waitForFunction(() => document.activeElement?.id === 'skipToActions');
    expect((await harness.page.locator('#skipToActions').boundingBox())!.y).toBeLessThan(0);
    expect(escaped).toEqual([]);
  });

  it('leave text fields, the font picker and card reordering to their own drops', async () => {
    await unsavedJob();
    expect(await cancels('#view canvas', 'text/uri-list')).toEqual([true, true]);
    expect(await cancels('#textValue', 'text/uri-list')).toEqual([false, false]);
    expect(await cancels('#fontFile', 'file')).toEqual([false, false]);
    expect(await cancels('#view canvas', 'text/plain')).toEqual([false, false]);
  });
});
