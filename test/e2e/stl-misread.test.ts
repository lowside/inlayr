/**
 * End-to-end: a newly loaded text STL that would be misread is refused, while a
 * saved project or draft that already embeds one opens as it always has (ADR-0041).
 */

import { readFile, mkdir } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sha256 } from '../../src/core/project';
import { parse3mf } from '../../src/core/threemf';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const put = (selector: string, name: string, data: string | Uint8Array) =>
  harness.page.setInputFiles(selector, { name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
const waitStatus = (text: string) => harness.page.waitForFunction(
  (needle) => document.getElementById('statusItems')!.innerText.includes(needle), text, { timeout: 60_000 },
);
const refusal = 'writes “5.000000e-01”, a negative exponent';

/** A 20 x 20 x 0.5 box as text, in `boxStl`'s triangle order. The saved-project reader makes it 5 high. */
function thinBox(): Uint8Array {
  const h = '5.000000e-01';
  const v = [['0', '0', '0'], ['20', '0', '0'], ['20', '20', '0'], ['0', '20', '0'], ['0', '0', h], ['20', '0', h], ['20', '20', h], ['0', '20', h]];
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const facets = faces.map((face) => `facet normal 0 0 0\nouter loop\n${face.map((i) => `vertex ${v[i].join(' ')}`).join('\n')}\nendloop\nendfacet`);
  return new TextEncoder().encode(`solid thin\n${facets.join('\n')}\nendsolid thin\n`);
}

async function job(): Promise<void> {
  await put('#model', 'box.stl', boxStl());
  await waitStatus('Loaded box.stl');
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await put('#svg', 'wolf.svg', oneGroupSvg);
  await waitStatus('onto Face 1');
}

async function save(): Promise<string> {
  const { page } = harness;
  const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
  return readFile((await download.path())!, 'utf8');
}

/** The job's saved project, with the text STL an earlier version accepted as its model. */
async function affectedProject(): Promise<{ text: string; hash: string }> {
  await job();
  const project = JSON.parse(await save());
  const bytes = thinBox();
  const hash = await sha256(bytes);
  project.model = { name: 'thin.stl', data: Buffer.from(bytes).toString('base64'), sha256: hash };
  return { text: `${JSON.stringify(project, null, 2)}\n`, hash };
}

/** The opened job has the 5 mm height it was saved against, and saves back byte for byte. */
async function expectAsBefore(text: string): Promise<void> {
  const { page } = harness;
  expect(await harness.text('#modelLoaded')).toBe('thin.stl');
  expect(await page.evaluate(() => window.inlayr.faces()[0]!.groups)).toEqual(['wolf']);
  expect(await save()).toBe(text);
  await page.click('#generate');
  await page.waitForFunction(() => window.inlayr.viewMode() === 'result', undefined, { timeout: 60_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
  const bodies = parse3mf((await readFile((await download.path())!)).buffer as ArrayBuffer);
  const heights = bodies.flatMap((body) => [...body.mesh.vertProperties].filter((_, i) => i % 3 === 2));
  expect(Math.max(...heights)).toBe(5);
}

/** Set to a folder to save the pictures a PR needs. */
async function shoot(name: string) {
  const folder = process.env.INLAYR_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await harness.page.screenshot({ path: `${folder}/${name}.png` });
}

describe('a text STL that would be misread', () => {
  it('is refused as a new load, and leaves a job with artwork placed untouched', async () => {
    const { page } = harness;
    await put('#model', 'thin.stl', thinBox());
    await waitStatus(refusal);
    await waitStatus('Export it as a binary STL');
    expect(await harness.text('#modelLoaded')).toBe('None loaded');
    await shoot('stl-misread-new-load');

    await job();
    const before = await save();
    await page.keyboard.press('ArrowRight');
    const edited = await save();
    expect(edited).not.toBe(before);
    await page.keyboard.press('ArrowRight');
    // Unsaved work: a replacement that got this far would ask to discard it.
    const prompts: string[] = [];
    page.on('dialog', (dialog) => { prompts.push(dialog.message()); void dialog.dismiss(); });
    await put('#model', 'thin.stl', thinBox());
    await waitStatus(refusal);
    await shoot('stl-misread-replace');
    expect(prompts).toEqual([]);
    expect(await harness.text('#modelLoaded')).toBe('box.stl');
    expect(await harness.text('#svgLoaded')).toBe('wolf.svg');
    await page.click('#undo');
    expect(await save()).toBe(edited);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('still opens in a saved project as it did', async () => {
    const { text } = await affectedProject();
    await put('#projectFile', 'thin.inlayr', text);
    await waitStatus('Opened thin.inlayr: 1 face, 1 group');
    await expectAsBefore(text);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('still restores from a draft as it did', async () => {
    const { page } = harness;
    const { text, hash } = await affectedProject();
    const version = JSON.parse(text).version as number;
    await page.evaluate((record) => new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('inlayr-recovery', 1);
      request.onupgradeneeded = () => { request.result.createObjectStore('drafts', { keyPath: 'key' }); };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const put = db.transaction('drafts', 'readwrite').objectStore('drafts').put(record);
        put.onsuccess = () => { db.close(); resolve(); };
        put.onerror = () => { db.close(); reject(put.error); };
      };
    }), { key: `${hash}\u0000thin`, bytes: text, modelHash: hash, projectName: null, version, savedAt: Date.now() });
    await page.reload();
    await page.locator('#recoveryRestore').click();
    await waitStatus('Opened your unsaved draft');
    await expectAsBefore(text);
    expect(harness.failures).toEqual([]);
  }, 180_000);
});
