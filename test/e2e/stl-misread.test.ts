/**
 * End-to-end: a text STL loads at the size it is written, a damaged one is
 * refused, and a project or draft whose model an earlier version read wrongly
 * opens corrected, with a notice that stays (spec 0048).
 */

import { createHash } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bounds, signedVolume } from '../../src/core/mesh';
import { PROJECT_VERSION } from '../../src/core/project';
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
/** A project as the named release wrote it. */
const project = (name: string) => readFile(new URL(`../project-${name}.inlayr`, import.meta.url), 'utf8');
const modelNotices = () => harness.page.locator('.sc-model');
const activeFace = () => harness.page.evaluate(() => window.inlayr.faces().find((face) => face.id === window.inlayr.activeFaceId())?.label);

/** A 20 x 20 box as text, in `boxStl`'s triangle order. */
function textBox(h: string): Uint8Array {
  const v = [['0', '0', '0'], ['20', '0', '0'], ['20', '20', '0'], ['0', '20', '0'], ['0', '0', h], ['20', '0', h], ['20', '20', h], ['0', '20', h]];
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const facets = faces.map((face) => `facet normal 0 0 0\nouter loop\n${face.map((i) => `vertex ${v[i].join(' ')}`).join('\n')}\nendloop\nendfacet`);
  return new TextEncoder().encode(`solid thin\n${facets.join('\n')}\nendsolid thin\n`);
}

async function job(name = 'box.stl', model = boxStl()): Promise<void> {
  await put('#model', name, model);
  await waitStatus(`Loaded ${name}`);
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

async function generate(): Promise<void> {
  await harness.page.click('#generate');
  await harness.page.waitForFunction(() => window.inlayr.viewMode() === 'result', undefined, { timeout: 60_000 });
}

async function exportBodies() {
  const { page } = harness;
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
  return parse3mf((await readFile((await download.path())!)).buffer as ArrayBuffer);
}

/** Set to a folder to save the pictures a PR needs. */
async function shoot(name: string) {
  const folder = process.env.INLAYR_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  const { page } = harness;
  for (const [width, height] of [[1280, 720], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${folder}/${name}-${width}x${height}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

interface StoredDraft { key: string; bytes: string; version: number }

const drafts = (): Promise<StoredDraft[]> => harness.page.evaluate(() => new Promise<StoredDraft[]>((resolve, reject) => {
  const request = indexedDB.open('inlayr-recovery', 1);
  request.onupgradeneeded = () => { request.result.createObjectStore('drafts', { keyPath: 'key' }); };
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const all = db.transaction('drafts', 'readonly').objectStore('drafts').getAll();
    all.onsuccess = () => { db.close(); resolve(all.result as StoredDraft[]); };
    all.onerror = () => { db.close(); reject(all.error); };
  };
}));
const draftKeys = async (): Promise<string[]> => (await drafts()).map((draft) => draft.key);

async function restoreAsDraft(text: string): Promise<string> {
  const { page } = harness;
  const { version, model } = JSON.parse(text);
  const key = `${model.sha256}\u0000keycap`;
  await draftKeys();
  await page.evaluate((record) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('inlayr-recovery', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const write = db.transaction('drafts', 'readwrite').objectStore('drafts').put(record);
      write.onsuccess = () => { db.close(); resolve(); };
      write.onerror = () => { db.close(); reject(write.error); };
    };
  }), { key, bytes: text, modelHash: model.sha256, projectName: 'keycap', version, savedAt: Date.now() - 60_000 });
  await page.reload();
  await page.locator('#recoveryRestore').click();
  await waitStatus('Opened your unsaved draft');
  return key;
}

describe('a new model file', () => {
  it('loads a small number in a text STL at its size, without a notice', async () => {
    await job('thin.stl', textBox('5.000000e-01'));
    expect(await modelNotices().count()).toBe(0);
    expect(await harness.page.isVisible('#modelNote')).toBe(false);
    await generate();
    const bodies = await exportBodies();
    expect(bounds(bodies[0].mesh).max[2] - bounds(bodies[0].mesh).min[2]).toBeCloseTo(0.5, 5);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('AC3: refuses a damaged number and leaves a job with artwork placed untouched', async () => {
    const { page } = harness;
    await job();
    const before = await save();
    await page.keyboard.press('ArrowRight');
    const edited = await save();
    expect(edited).not.toBe(before);
    await page.keyboard.press('ArrowRight');
    // Unsaved work: a replacement that got this far would ask to discard it.
    const prompts: string[] = [];
    page.on('dialog', (dialog) => { prompts.push(dialog.message()); void dialog.dismiss(); });
    await put('#model', 'thin.stl', textBox('1.2.3'));
    await waitStatus('has a damaged number, “1.2.3”');
    await waitStatus('Export it as a binary STL');
    expect(prompts).toEqual([]);
    expect(await harness.text('#modelLoaded')).toBe('box.stl');
    expect(await harness.text('#svgLoaded')).toBe('wolf.svg');
    await page.click('#undo');
    expect(await save()).toBe(edited);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('AC12: a binary STL with an ordinary SVG shows no model notice', async () => {
    await job();
    await generate();
    expect(await modelNotices().count()).toBe(0);
    await exportBodies();
    expect(await harness.text('.sc-export')).not.toContain('read correctly');
  }, 180_000);
});

describe('a project whose model was read wrongly before', () => {
  it('AC12: says so in the status centre until the job is replaced, and in the export', async () => {
    const { page } = harness;
    const size = 'box.stl was read as 40 × 30 × 8 mm before. It is now read correctly, as 40 × 30 × 0.8 mm. Check placement and depth on Top and Left before you export.';
    await page.clock.install();
    await put('#projectFile', 'keycap.inlayr', await project('v0.1.3-plate'));
    await waitStatus('Opened keycap.inlayr: 2 faces, 2 groups');
    const notice = modelNotices();
    expect(await notice.locator('.sc-text').textContent()).toBe(size);
    // The notice is about a face that is not the active one.
    expect(await activeFace()).toBe('Left');

    if (await page.evaluate(() => document.querySelector<HTMLDetailsElement>('#filesSection')!.open)) await page.click('#filesSection > summary');
    expect(await notice.isVisible()).toBe(true);
    expect(await page.locator('#modelNote').textContent()).toBe(size);
    expect(await page.isVisible('#modelNote')).toBe(true);
    await shoot('0048-size-corrected');

    await notice.locator('button').click();
    expect(await activeFace()).toBe('Top');

    await page.click('#generate');
    await page.waitForFunction(() => window.inlayr.viewMode() === 'result', undefined, { timeout: 60_000 });
    await page.clock.fastForward(10_000);
    expect(await notice.count()).toBe(1);
    expect(await page.isEnabled('#export3mf')).toBe(true);
    await exportBodies();
    await page.waitForFunction((text) => document.querySelector('.sc-export')?.textContent?.includes(text), size);

    // On a phone the list is short: the notice shows, or the button that stands for it names it.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => {
      const row = document.querySelector<HTMLElement>('.sc-model')!;
      return row.offsetParent !== null || /^Check model.*\d+ notices?/.test(document.getElementById('statusToggle')!.textContent!);
    });

    page.on('dialog', (dialog) => { void dialog.accept(); });
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Loaded box.stl');
    expect(await notice.count()).toBe(0);
    expect(await page.isVisible('#modelNote')).toBe(false);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('shows the model, overlap and outline notices whole beside an export, and folds the model one first', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 1000 });
    await put('#projectFile', 'keycap.inlayr', await project('v0.1.3-plate'));
    await waitStatus('Opened keycap.inlayr: 2 faces, 2 groups');
    await put('#svg', 'three.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 10">
      <g id="low"><rect width="10" height="8" fill="#ff0000"/></g>
      <g id="high"><rect x="6" y="2" width="10" height="8" fill="#00ff00"/></g>
      <g id="dot"><rect x="14" width="2" height="1" fill="#0000ff"/></g></svg>`);
    await waitStatus('three.svg');
    await page.locator('#groups .outlineOn').first().evaluate((input: HTMLInputElement) => input.click());
    await generate();
    await page.locator('.sc-overlap').filter({ hasText: 'high prints over Left: low' }).waitFor();
    await exportBodies();
    await waitStatus('Exported keycap-pocketed.3mf');

    /** Notices in full view; one scrolled past the list's edge is not. */
    const whole = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sc-item')].filter((item) => {
      const box = item.getBoundingClientRect();
      const home = item.closest('#statusList, #statusDone')!.getBoundingClientRect();
      return box.height > 0 && box.top >= home.top - 1 && box.bottom <= home.bottom + 1;
    }).map((item) => item.dataset.kind));
    await expect.poll(whole).toEqual(expect.arrayContaining(['model', 'overlap', 'outline', 'export', 'transient']));
    // With less room, each of the four risks is either whole or counted, and the button names the
    // model's once it folds. How many fit depends on the font.
    for (const height of [720, 560]) {
      await page.setViewportSize({ width: 1280, height });
      await expect.poll(async () => {
        const seen = (await whole()).filter((kind) => kind !== 'export' && kind !== 'transient');
        return await page.locator('#statusToggle').innerText() === (seen.includes('model')
          ? `4 notices: 4 risks · ${4 - seen.length} hidden — Show all` : 'Check model · 4 notices — Show all');
      }, { message: `${height} high` }).toBe(true);
      expect(await whole()).toEqual(expect.arrayContaining(['export', 'transient']));
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.locator('#statusToggle').innerText()).toBe('Check model · 4 notices — Show all');
    expect(await whole()).toEqual(['overlap', 'outline', 'export', 'transient']);
    // The model's notice is in the sidebar too.
    expect(await page.locator('#modelNote').textContent()).toBe(await modelNotices().locator('.sc-text').textContent());
    expect(await page.locator('#statusList').evaluate((list) => list.scrollHeight - list.clientHeight)).toBe(0);

    // An edit makes the Generate notices old. The model's is about the file, so it stays as it was.
    await page.click('#undo');
    await page.locator('.sc-stale').waitFor({ state: 'attached' });
    expect(await page.locator('.sc-outline .sc-text').textContent()).toMatch(/^Previous generate: Outline: /);
    expect(await modelNotices().locator('.sc-text').textContent()).toMatch(/^box\.stl was read as/);
  }, 180_000);

  it('AC18: the word vertex in a comment opens and exports without a notice', async () => {
    const saved = JSON.parse(await project('v0.1.3-unit'));
    const stl = Buffer.from(saved.model.data, 'base64').toString().replaceAll('5mm', '5').replace('\n', '\n# 36 vertex records follow\n');
    Object.assign(saved.model, { data: Buffer.from(stl).toString('base64'), sha256: createHash('sha256').update(stl).digest('hex') });
    await put('#projectFile', 'keycap.inlayr', JSON.stringify(saved));
    await waitStatus('Opened keycap.inlayr: 1 face, 1 group');
    expect(await modelNotices().count()).toBe(0);
    await generate();
    const [model, logo] = await exportBodies();
    expect(signedVolume(model.mesh)).toBeCloseTo(1985.6, 2);
    expect(signedVolume(logo.mesh)).toBeCloseTo(14.4, 2);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('AC19: a restored draft stays as it was stored, with its notice, until something changes', async () => {
    const { page } = harness;
    const text = await project('v0.1.3-plate');
    const before = 'box.stl was read as 40 × 30 × 8 mm before.';
    await restoreAsDraft(text);
    await waitStatus(before);
    // Several times the pause after which an edit is written.
    await page.waitForTimeout(4_000);
    expect((await drafts()).map(({ bytes }) => bytes)).toEqual([text]);
    page.on('dialog', (dialog) => { void dialog.accept(); });
    await page.reload();
    await page.locator('#recoveryRestore').click();
    await waitStatus(before);

    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await drafts()).map(({ version }) => version), { timeout: 30_000 }).toEqual([PROJECT_VERSION]);
    // Going back to what was restored is a change too: the store holds the edit.
    const edited = (await drafts())[0].bytes;
    await page.click('#undo');
    await expect.poll(async () => (await drafts())[0].bytes, { timeout: 30_000 }).not.toBe(edited);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('AC10, AC14: exports a mirrored model with its pocket, and is quiet once saved', async () => {
    await put('#projectFile', 'keycap.inlayr', await project('v0.1.3-mirrored'));
    await waitStatus('Plate in box.3mf is mirrored, and was read inside out before.');
    await generate();
    const [model, logo] = await exportBodies();
    expect(signedVolume(model.mesh)).toBeCloseTo(4000 - 72, 2);
    expect(signedVolume(logo.mesh)).toBeCloseTo(72, 2);
    await shoot('0048-mirrored-corrected');

    const saved = await save();
    await put('#projectFile', 'keycap.inlayr', saved);
    await waitStatus('Opened keycap.inlayr');
    expect(await modelNotices().count()).toBe(0);
    expect(await save()).toBe(saved);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('AC11: a restored draft that loses a face becomes a job of its own, and the draft stays', async () => {
    const { page } = harness;
    const old = await restoreAsDraft(await project('v0.1.3-bodies'));
    await waitStatus('Side was left out with logo.svg, because that part of box.stl was misread before.');
    expect(await modelNotices().count()).toBe(2);
    expect(await harness.text('#projectLoaded')).toContain('keycap (corrected)');
    expect(await page.evaluate(() => window.inlayr.faces().map((face) => face.label))).toEqual(['Top']);
    await page.keyboard.press('ArrowRight');
    await expect.poll(draftKeys, { timeout: 30_000 }).toHaveLength(2);
    expect(await draftKeys()).toContain(old);
    await shoot('0048-face-left-out');

    // The newest is offered first; without it, the old one is.
    page.on('dialog', (dialog) => { void dialog.accept(); });
    await page.reload();
    await page.waitForSelector('#recovery:not([hidden])');
    expect(await harness.text('#recovery')).toContain('keycap (corrected)');
    await page.click('#recoveryDiscard');
    await expect.poll(draftKeys, { timeout: 30_000 }).toEqual([old]);
    await page.reload();
    await page.waitForSelector('#recovery:not([hidden])');
    expect(await harness.text('#recovery')).toContain('keycap');
    expect(await harness.text('#recovery')).not.toContain('(corrected)');
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('AC17: a damaged number is named on every open, from a file and from a draft', async () => {
    const damaged = 'box.stl has a damaged number on line';
    await put('#projectFile', 'keycap.inlayr', await project('v0.1.3-unit'));
    await waitStatus(damaged);
    const saved = await save();
    expect(JSON.parse(saved).version).toBe(PROJECT_VERSION);
    await put('#projectFile', 'keycap.inlayr', saved);
    await waitStatus('Opened keycap.inlayr');
    expect(await modelNotices().count()).toBe(1);
    await restoreAsDraft(saved);
    await waitStatus(damaged);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('AC20: a model that only works as v0.2.0 read it opens, exports and stays that way', async () => {
    const saved = JSON.parse(await project('v0.1.3-unit'));
    const parts = Buffer.from(saved.model.data, 'base64').toString().split('5mm');
    // The last corner at the top says 0.5, which leaves the box open there. v0.2.0 read 5.
    const stl = `${parts.slice(0, -1).join('5')}5e-1${parts.at(-1)}`;
    Object.assign(saved.model, { data: Buffer.from(stl).toString('base64'), sha256: createHash('sha256').update(stl).digest('hex') });
    await put('#projectFile', 'keycap.inlayr', JSON.stringify(saved));
    const line = stl.split('\n').findIndex((text) => text.includes('5e-1')) + 1;
    await waitStatus(`box.stl has a damaged number on line ${line}, so its size or shape may be wrong.`);
    await generate();
    const [model, logo] = await exportBodies();
    expect(signedVolume(model.mesh)).toBeCloseTo(1985.6, 2);
    expect(signedVolume(logo.mesh)).toBeCloseTo(14.4, 2);

    const again = await save();
    await put('#projectFile', 'again.inlayr', again);
    await waitStatus('Opened again.inlayr: 1 face, 1 group');
    expect(await modelNotices().count()).toBe(1);
    expect(await save()).toBe(again);
    await restoreAsDraft(again);
    await waitStatus('has a damaged number');
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('AC14: refuses a file in the current version without a known SVG reading, and keeps the job', async () => {
    await job();
    const saved = await save();
    for (const [parser, message] of [[undefined, 'wolf.svg has an unknown SVG reading'], [99, 'saved by a newer inlayr']] as const) {
      const file = JSON.parse(saved);
      file.faces[0].artworks[0].parser = parser;
      await put('#projectFile', 'other.inlayr', JSON.stringify(file));
      await waitStatus(message);
      expect(await save()).toBe(saved);
    }
  }, 180_000);
});
