/**
 * End-to-end: local recovery drafts (spec 0040).
 *
 * The unit tests cover the debounce, the record shape and the retention rule. These
 * cover what the user sees: a draft is offered on arrival, never opened on its own,
 * Restore and Discard do exactly what they say, and a failing browser costs only the
 * draft. Everything runs same-origin; nothing here touches the network.
 */

import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_VERSION } from '../../src/core/project';
import { parse3mf } from '../../src/core/threemf';
import { editNumber, startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg, twoGroupsSvg } from './fixtures';

let harness: Harness;
let crossOrigin: string[] = [];

beforeEach(async () => {
  harness = await startHarness();
  crossOrigin = [];
  harness.page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') crossOrigin.push(request.url());
  });
}, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (needle: string) =>
  harness.page.waitForFunction((text) => document.getElementById('statusItems')!.innerText!.includes(text), needle, { timeout: 60_000 });

const draftButton = (id: string) => harness.page.locator(`#${id}`);

/**
 * A picker upload with the file name the test names. The harness helper prefixes
 * the name with an index, which the loaded-file message then repeats.
 */
const pick = (selector: string, name: string, data: string | Uint8Array) =>
  harness.page.setInputFiles(selector, { name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });

/**
 * Every draft the app has stored.
 *
 * Read against the database the app itself created: opening it here would make an
 * empty one with no `drafts` store, which then breaks the app's own write — so a
 * missing database means "no records", never "create one".
 */
const drafts = (): Promise<Record<string, unknown>[]> => harness.page.evaluate(
  () => new Promise<Record<string, unknown>[]>((resolve) => {
    if (typeof indexedDB.databases !== 'function') { resolve([]); return; }
    void indexedDB.databases().then((list) => {
      if (!list.some((entry) => entry.name === 'inlayr-recovery')) { resolve([]); return; }
      const request = indexedDB.open('inlayr-recovery', 1);
      request.onerror = () => resolve([]);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('drafts')) { db.close(); resolve([]); return; }
        const all = db.transaction('drafts', 'readonly').objectStore('drafts').getAll();
        all.onsuccess = () => { db.close(); resolve(all.result as Record<string, unknown>[]); };
        all.onerror = () => { db.close(); resolve([]); };
      };
    }, () => resolve([]));
  }),
);

/** Waits for the debounced write, then returns the newest record it made. */
async function waitForDraft(count = 1): Promise<Record<string, unknown>> {
  await expect.poll(() => drafts().then((records) => records.length), { timeout: 30_000 }).toBe(count);
  const records = await drafts();
  return [...records].sort((a, b) => Number(b.savedAt) - Number(a.savedAt))[0]!;
}

/** Waits until the store holds exactly `count` records. */
async function waitForDraftCount(count: number): Promise<void> {
  await expect.poll(() => drafts().then((records) => records.length), { timeout: 30_000 }).toBe(count);
}

/**
 * A record an earlier session would have left behind. The app has already created
 * the store by the time this runs, so the schema is the app's own, not the test's.
 */
async function seedDraft(record: Record<string, unknown>): Promise<void> {
  await harness.page.evaluate((value) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('inlayr-recovery', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('drafts', { keyPath: 'key' }); };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const put = db.transaction('drafts', 'readwrite').objectStore('drafts').put(value);
      put.onsuccess = () => { db.close(); resolve(); };
      put.onerror = () => { db.close(); reject(put.error); };
    };
  }), record);
}

/** A dirty job: the model, one face, one SVG group, then one placement nudge. */
async function job(modelName = 'box.stl'): Promise<void> {
  await pick('#model', modelName, boxStl());
  await waitStatus(`Loaded ${modelName}`);
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await pick('#svg', 'wolf.svg', oneGroupSvg);
  await waitStatus('onto Face 1');
  await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
  await harness.page.keyboard.press('ArrowRight');
}

/** Reloads, answering the unsaved-work warning the way a user who wants to go does. */
async function reloadAcceptingWarning(): Promise<void> {
  // Registered before the navigation; a `beforeunload` blocks it until answered.
  const warning = harness.page.waitForEvent('dialog').then(async (dialog) => {
    expect(dialog.type()).toBe('beforeunload');
    await dialog.accept();
  });
  // Accepting destroys the script context, so the evaluate itself is expected to
  // settle either way; the dialog and the reload below are what is asserted.
  await harness.page.evaluate(() => location.reload()).catch(() => undefined);
  await warning;
  await harness.page.waitForSelector('#view canvas');
  await harness.page.waitForLoadState('networkidle');
}

/** Reloads a clean page: no `beforeunload`, so there is no dialog to answer. */
const cleanReload = async (): Promise<void> => {
  await harness.page.reload();
  await harness.page.waitForSelector('#view canvas');
};

/**
 * The reported P2, end to end: a browser whose welcome is still due, holding a
 * draft. Before the fix the welcome opened at init and covered `#recovery`, so a
 * maker had to dismiss a dialog they had no reason to connect to lost work.
 */
describe('recovery offer with the welcome still due', () => {
  /** A first visit with no dismissal flag: welcome due, nothing stored yet. */
  const firstVisit = async (): Promise<void> => {
    await harness.close();
    harness = await startHarness({ welcomeDismissed: false });
    await harness.page.waitForSelector('#welcome[open]');
  };

  it('offers the draft immediately, so it can be restored without dismissing the welcome', async () => {
    await firstVisit();
    // Read after the swap: `firstVisit` replaces the harness `beforeEach` made.
    const { page } = harness;
    // Leaving unsaved work: the example loads clean, then one nudge makes it dirty.
    // The welcome is closed here by the maker's own click, and the flag stays unset,
    // so the next load is the reported case: welcome due *and* a draft waiting.
    await page.locator('#welcomeExample').click();
    await waitStatus('Example loaded');
    await page.waitForFunction(() => window.inlayr.faces().length > 0, undefined, { timeout: 60_000 });
    await page.keyboard.press('ArrowRight');
    expect(await waitForDraft()).toMatchObject({ version: PROJECT_VERSION });
    expect(await drafts()).toHaveLength(1);

    await reloadAcceptingWarning();

    // The offer is first on screen: the welcome did not open over it. The read is
    // asynchronous, so wait for the offer rather than sampling the DOM once.
    await draftButton('recoveryRestore').waitFor({ state: 'visible' });
    expect(await page.locator('#recovery').isVisible()).toBe(true);
    expect(await page.locator('#welcome').evaluate((d) => (d as HTMLDialogElement).open)).toBe(false);
    // Announced, not just present: the text is a live region and holds focus.
    expect(await page.evaluate(() => document.getElementById('recoveryText')!.getAttribute('role'))).toBe('status');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('recoveryRestore');
    // The offer never replaced the job by itself (spec 0040 AC6).
    expect(await harness.text('#modelLoaded')).toBe('None loaded');

    // Reachable by keyboard alone, with nothing dismissed first.
    await page.keyboard.press('Enter');
    await waitStatus('Opened your unsaved draft');
    // Focus moves to the skip link, drawn because the keyboard got there.
    await page.waitForFunction(() => document.activeElement?.id === 'skipToActions');
    expect((await page.locator('#skipToActions').boundingBox())!.y).toBeGreaterThanOrEqual(0);
    expect(await harness.text('#modelLoaded')).toBe('example-slab.stl');
    expect(await page.locator('#recovery').isVisible()).toBe(false);
    expect(await harness.text('#projectLoaded')).toContain('Unsaved changes');
    // The welcome is postponed, not cancelled: the flag was never written.
    expect(await page.evaluate(() => localStorage.getItem('inlayr.preferences'))).toBeNull();
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('still shows the welcome on a clean first visit, and stores nothing', async () => {
    await firstVisit();
    const { page } = harness;
    // Long enough for the 800 ms debounce to have fired had there been anything to draft.
    await page.waitForTimeout(1_500);
    expect(await page.locator('#welcome').evaluate((d) => (d as HTMLDialogElement).open)).toBe(true);
    expect(await page.locator('#recovery').isVisible()).toBe(false);
    // Reading is not writing (spec 0021 AC4): no preferences, no draft database.
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
    expect(await page.evaluate(async () => typeof indexedDB.databases === 'function'
      ? (await indexedDB.databases()).map((entry) => entry.name)
      : [])).not.toContain('inlayr-recovery');
    expect(harness.failures).toEqual([]);
  }, 180_000);
});

describe('recovery drafts', () => {
  it('recovers exact included and excluded layer entries after the device ruler changes', async () => {
    const { page } = harness;
    await pick('#model', 'box.stl', boxStl());
    await waitStatus('Loaded box.stl');
    await page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await pick('#svg', 'two.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');
    await page.click('#placementDepth .formLayers');
    await editNumber(page.locator('#depthCount'), '-5', 'Tab');
    const rows = page.locator('#groups fieldset');
    const red = rows.first(), green = rows.last();
    await red.locator('.fold').click();
    await red.locator('.include').uncheck();
    await red.locator('.visible').uncheck();
    await green.locator('.fold').click();
    expect(await green.locator('.layers').isVisible()).toBe(true);
    expect(await green.locator('.layers').inputValue()).toBe('-5');
    await editNumber(green.locator('.height'), '0.125');
    await editNumber(green.locator('.layers'), '+5');
    await expect.poll(async () => {
      const [draft] = await drafts();
      return draft && JSON.parse(String(draft.bytes)).faces[0]?.groups;
    }, { timeout: 30_000 }).toMatchObject([
      { depth: 0, visible: false, restoredDepth: -1, restoredForm: 'printer-layers', restoredLayerHeight: 0.2 },
      { depth: 0.625, depthForm: 'printer-layers', layerHeight: 0.125 },
    ]);
    const [draft] = await drafts();
    await page.click('#settingsSection summary');
    await editNumber(page.locator('#layerHeight'), '0.25', 'Tab');
    await reloadAcceptingWarning();
    expect(await page.locator('#layerHeight').inputValue()).toBe('0.25');
    await draftButton('recoveryRestore').click();
    await waitStatus('Opened your unsaved draft');
    // Restore already had focus, but a click must not draw the skip link.
    await page.waitForFunction(() => document.activeElement?.id === 'skipToActions');
    expect((await page.locator('#skipToActions').boundingBox())!.y).toBeLessThan(0);
    expect(await red.locator('.fold').getAttribute('aria-expanded')).toBe('false');
    expect(await red.locator('.stateBadge').innerText()).toContain('Hidden · excluded · saved -5 × 0.2 mm = -1.00 mm');
    expect(await green.locator('.summaryText').innerText()).toContain('5 × 0.125');
    const [file] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    expect(await readFile(await file.path(), 'utf8')).toBe(draft.bytes);
    await red.locator('.fold').click();
    await red.locator('.include').check();
    expect(await red.locator('.visible').isChecked()).toBe(false);
    expect(await red.locator('.layers').isVisible()).toBe(true);
    expect(await red.locator('.layers').inputValue()).toBe('-5');
    expect(await red.locator('.height').inputValue()).toBe('0.2');
    expect(await red.locator('.layerOutput').innerText()).toBe('= -1.00 mm inward');
    await page.click('#undo');
    expect(await red.locator('.stateBadge').innerText()).toContain('saved -5 × 0.2 mm');
    await page.click('#redo');
    expect(await red.locator('.layers').inputValue()).toBe('-5');
    expect(harness.failures).toEqual([]);
  });

  it('offers the draft after a reload, restores it on request, and keeps it dirty', async () => {
    const { page } = harness;
    // Nothing is stored before the first edit: reading is not writing (spec 0021).
    expect(await page.evaluate(() => typeof indexedDB.databases === 'function'
      ? indexedDB.databases().then((list) => list.map((entry) => entry.name))
      : [])).not.toContain('inlayr-recovery');

    await job();
    const draft = await waitForDraft();
    expect(draft).toMatchObject({ version: PROJECT_VERSION, projectName: null });
    expect(JSON.parse(String(draft.bytes)).version).toBe(PROJECT_VERSION);

    await reloadAcceptingWarning();
    // Nothing was replaced: the offer sits beside the project controls.
    expect(await harness.text('#modelLoaded')).toBe('None loaded');
    expect(await page.locator('#recovery').isVisible()).toBe(true);
    expect(await harness.text('#recoveryText')).toMatch(/Unsaved draft .* from/);
    expect(await draftButton('recoveryRestore').isVisible()).toBe(true);
    expect(await harness.text('#projectLoaded')).not.toContain('Unsaved changes');

    await draftButton('recoveryRestore').click();
    await waitStatus('Opened your unsaved draft');
    expect(await harness.text('#modelLoaded')).toBe('box.stl');
    expect(await harness.text('#svgLoaded')).toBe('wolf.svg');
    expect(await page.locator('#recovery').isVisible()).toBe(false);
    // A restored draft is unsaved work, so it warns and keeps autosaving.
    expect(await harness.text('#projectLoaded')).toContain('Unsaved changes');
    expect(await page.evaluate(() => window.inlayr.faces()[0]!.groups)).toEqual(['wolf']);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('restores two SVGs and reassigned slots, then warns about both overlap and close filaments without blocking export', async () => {
    const { page } = harness;
    await job();
    await pick('#svg', 'second.svg', oneGroupSvg.replace('wolf', 'fox').replace('#808080', '#ff0000'));
    await page.waitForFunction(() => window.inlayr.faces()[0]?.groups.length === 2);
    await page.click('#settingsSection summary');
    await page.click('#addSlot');
    await page.selectOption('#sourceSlot', '4');
    await page.locator('.slotName').nth(1).fill('Silver');
    await page.locator('.slotName').nth(1).blur();
    await page.locator('.slotColor').nth(1).fill('#888889');
    await expect.poll(async () => {
      const [draft] = await drafts();
      return draft && JSON.parse(String(draft.bytes)).slots[1]?.color;
    }, { timeout: 30_000 }).toBe('#888889');
    const [draft] = await drafts();
    await reloadAcceptingWarning();
    await draftButton('recoveryRestore').click();
    await waitStatus('Opened your unsaved draft: 1 face, 2 groups');
    expect(await harness.text('#svgLoaded')).toBe('2 artworks');
    expect(await page.inputValue('#sourceSlot')).toBe('4');
    await page.click('#generate');
    await waitStatus('Ready to export');
    for (const raw of [false, true]) {
      await page.evaluate((r) => window.inlayr.setRawExport(r), raw);
      const [file] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
      const bytes = new Uint8Array(await readFile(await file.path()));
      expect(parse3mf(bytes.buffer).map(({ name, color }) => [name, color])).toEqual([
        ['Model', '#888888'], ['Face 1: wolf', '#888889'], ['Face 1: fox', '#ff0000'],
      ]);
      const status = await harness.text('.sc-transient');
      expect(status).toContain('Face 1: fox prints over Face 1: wolf where they overlap');
      expect(status).toContain('Filament 2 (Silver): Face 1: wolf');
      expect(status).toContain('Filament 2 and Filament 4 are close in colour');
      expect(status).toContain('The model and Face 1: wolf share colour or a close match');
    }
    expect(await harness.text('#projectLoaded')).toContain('Unsaved changes');
    const [save] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    expect(await readFile(await save.path(), 'utf8')).toBe(draft.bytes);
    await waitForDraftCount(0);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('discards the draft for good and never opens it by itself', async () => {
    const { page } = harness;
    await job();
    await waitForDraft();
    await reloadAcceptingWarning();
    expect(await page.locator('#recovery').isVisible()).toBe(true);

    await draftButton('recoveryDiscard').click();
    await waitStatus('Recovery draft discarded.');
    expect(await page.locator('#recovery').isVisible()).toBe(false);
    expect(await drafts()).toEqual([]);
    // The job is still the empty one the visitor started with.
    expect(await harness.text('#modelLoaded')).toBe('None loaded');

    await cleanReload();
    expect(await page.locator('#recovery').isVisible()).toBe(false);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('saving the project clears the draft, because the file is the record', async () => {
    const { page } = harness;
    await job();
    expect(await waitForDraft()).toBeTruthy();
    const [saved] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    expect(saved.suggestedFilename()).toBe('box.inlayr');
    // After save, projectName is set → drawer shows "Project: box" (finding 5 fix).
    await page.waitForFunction(() => document.getElementById('projectLoaded')!.textContent === 'Project: box');
    await waitForDraftCount(0);
    expect(await drafts()).toEqual([]);
    await cleanReload();
    expect(await page.locator('#recovery').isVisible()).toBe(false);
  }, 180_000);

  it('keeps one draft per job, so two tabs never overwrite each other', async () => {
    await job();
    const first = await waitForDraft();
    const second = await harness.page.context().newPage();
    try {
      await second.goto(harness.page.url());
      await second.waitForSelector('#view canvas');
      await second.setInputFiles('#model', { name: 'other.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl(30)) });
      await second.waitForFunction(() => document.getElementById('statusItems')!.innerText!.includes('Loaded other.stl'));
      await second.mouse.click(900, 450);
      await second.waitForFunction(() => document.getElementById('statusItems')!.innerText!.includes('Added Face 1'));
      await second.setInputFiles('#svg', { name: 'wolf.svg', mimeType: 'application/octet-stream', buffer: Buffer.from(oneGroupSvg) });
      await second.waitForFunction(() => document.getElementById('statusItems')!.innerText!.includes('onto Face 1'));
      await second.keyboard.press('ArrowRight');
      // The second tab's own debounced write, waited for by count rather than by clock.
      await waitForDraftCount(2);
      const both = await drafts();
      expect(both).toHaveLength(2);
      expect(new Set(both.map((entry) => entry.key)).size).toBe(2);
      expect(new Set(both.map((entry) => entry.key))).toContain(first.key);
      expect(both.map((entry) => String(entry.bytes)).filter((text) => text.includes('other.stl'))).toHaveLength(1);
    } finally {
      await second.close();
    }
    // The first tab's draft is still there, untouched by the second tab's write.
    expect((await drafts()).map((entry) => entry.key)).toContain(first.key);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('turns autosave off with one notice when storage refuses, and manual save still works', async () => {
    const { page } = harness;
    await job();
    await waitForDraft();
    // Every later write fails the way a full disk does: the request throws.
    await page.evaluate(() => {
      IDBObjectStore.prototype.put = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
    });
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => !document.getElementById('autosaveOff')!.hidden, undefined, { timeout: 30_000 });
    expect(await harness.text('#autosaveOff')).toContain('Autosave is off');
    expect(await harness.text('.sc-transient')).toContain('Autosave is off');
    // State line also reflects the failure (brief label matches updated syncStateLine).
    expect(await harness.text('#stateLine')).toContain('Recovery off');
    // Autosave stops dead: a further edit arms no write at all, so the last good
    // draft is exactly what is still stored.
    const before = await drafts();
    await page.keyboard.press('ArrowRight');
    expect(await drafts()).toEqual(before);
    expect(await page.locator('#autosaveOff').isVisible()).toBe(true);

    const [saved] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    expect(saved.suggestedFilename()).toBe('box.inlayr');
    const savedProject = JSON.parse((await readFile((await saved.path())!)).toString());
    expect(savedProject.faces[0].groups[0].name).toBe('wolf');
    expect(savedProject.version).toBe(PROJECT_VERSION);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('deletes a damaged draft instead of offering it', async () => {
    const { page } = harness;
    await seedDraft({ key: 'broken', version: 7, modelHash: 'abc', projectName: null, savedAt: Date.now(), bytes: '{"version":7,' });
    await cleanReload();
    // The app deletes the record on arrival; the offer never appears.
    await waitForDraftCount(0);
    expect(await page.locator('#recovery').isVisible()).toBe(false);
  }, 180_000);

  it('refuses a draft from a newer build, keeping it and saying so', async () => {
    const { page } = harness;
    await seedDraft({
      key: 'future', version: PROJECT_VERSION + 1, modelHash: 'abc', projectName: 'scales', savedAt: Date.now(),
      bytes: JSON.stringify({ version: PROJECT_VERSION + 1, model: { sha256: 'abc' }, faces: [] }),
    });
    await cleanReload();
    await page.waitForFunction(() => !document.getElementById('recovery')!.hidden, undefined, { timeout: 30_000 });
    expect(await harness.text('#recoveryText')).toContain('written by a newer inlayr and cannot be opened');
    expect(await draftButton('recoveryRestore').isVisible()).toBe(false);
    await draftButton('recoveryDiscard').click();
    await waitStatus('Recovery draft discarded.');
    expect(await drafts()).toEqual([]);
  }, 180_000);

  it('opens an older draft exactly as a file would, through the normal migration', async () => {
    const { page } = harness;
    await job();
    await waitForDraft();
    const [saved] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    const project = JSON.parse((await readFile((await saved.path())!)).toString());
    // v6 stored a single SVG and no scope, palette, underprint or outline.
    project.version = 6;
    delete project.slots;
    delete project.sourceSlot;
    for (const face of project.faces) {
      const [{ name, text, strokeMode }] = face.artworks;
      face.artwork = { name, text };
      face.strokeMode = strokeMode;
      delete face.artworks;
      delete face.scope;
      for (const group of face.groups) {
        delete group.slot;
        delete group.underprint;
        delete group.outline;
      }
    }
    await page.click('#settingsSection summary');
    await page.locator('#sourceColor').fill('#234567');
    await page.locator('#sourceColor').dispatchEvent('change');
    await seedDraft({
      key: `${project.model.sha256}\u0000scales`, version: 6, modelHash: project.model.sha256, projectName: 'scales',
      savedAt: Date.now(), bytes: `${JSON.stringify(project, null, 2)}\n`,
    });
    await cleanReload();
    await page.waitForFunction(() => !document.getElementById('recovery')!.hidden, undefined, { timeout: 30_000 });
    await draftButton('recoveryRestore').click();
    await waitStatus('Opened your unsaved draft: 1 face, 1 group');
    expect(await harness.text('#projectLoaded')).toContain('scales');
    expect(await page.evaluate(() => window.inlayr.faces()[0]!.groups)).toEqual(['wolf']);
    const [resaved] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    const migrated = JSON.parse(await readFile(await resaved.path(), 'utf8'));
    expect(migrated).toMatchObject({
      version: PROJECT_VERSION, sourceSlot: 1, slots: [{ color: '#234567' }, { color: '#808080' }],
      faces: [{ scope: 'whole-source', artworks: [{ name: 'wolf.svg', strokeMode: 'fill' }],
        groups: [{ slot: 2, underprint: [], outline: null, objectIndexes: [0] }] }],
    });
    await waitForDraftCount(0);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('makes no cross-origin request while drafting, restoring and saving', async () => {
    await job();
    await waitForDraft();
    await reloadAcceptingWarning();
    await draftButton('recoveryRestore').click();
    await waitStatus('Opened your unsaved draft');
    await harness.page.waitForLoadState('networkidle');
    const [saved] = await Promise.all([harness.page.waitForEvent('download'), harness.page.evaluate(() => window.inlayr.save())]);
    expect(saved.suggestedFilename()).toBe('box.inlayr');
    expect(crossOrigin).toEqual([]);
    expect(harness.failures).toEqual([]);
  }, 180_000);
});

describe('recovery drafts and the dirty guard', () => {
  it('keeps two SVGs and a slot edit on Cancel, then removes the restored draft on explicit replacement', async () => {
    const { page } = harness;
    await job();
    await pick('#svg', 'fox.svg', oneGroupSvg.replace('wolf', 'fox').replace('#808080', '#ff0000'));
    await page.waitForFunction(() => window.inlayr.faces()[0]?.groups.length === 2);
    await page.click('#settingsSection summary');
    await page.selectOption('#sourceSlot', '3');
    const dialog = page.waitForEvent('dialog').then(async (prompt) => {
      expect(prompt.type()).toBe('beforeunload');
      await prompt.dismiss();
    });
    await page.evaluate(() => location.reload());
    await dialog;
    expect(await harness.text('#projectLoaded')).toContain('Unsaved changes');
    expect(await page.inputValue('#sourceSlot')).toBe('3');
    expect(await page.evaluate(() => window.inlayr.faces()[0].groups)).toEqual(['wolf', 'fox']);
    await expect.poll(async () => {
      const [draft] = await drafts();
      return draft && JSON.parse(String(draft.bytes)).sourceSlot;
    }, { timeout: 30_000 }).toBe(3);
    await reloadAcceptingWarning();
    await draftButton('recoveryRestore').click();
    await waitStatus('Opened your unsaved draft');
    for (const accept of [false, true]) {
      const prompt = page.waitForEvent('dialog').then(async (d) => {
        expect(d.type()).toBe('confirm');
        if (accept) await d.accept(); else await d.dismiss();
      });
      await pick('#model', 'new.stl', boxStl(30));
      await prompt;
      if (!accept) {
        await waitStatus('Cancelled.');
        expect(await page.inputValue('#sourceSlot')).toBe('3');
        expect(await drafts()).toHaveLength(1);
      }
    }
    await waitStatus('Loaded new.stl');
    await waitForDraftCount(0);
    await cleanReload();
    await page.waitForLoadState('networkidle');
    expect(await page.locator('#recovery').isVisible()).toBe(false);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('warns on reload immediately after restore, not while merely offering the draft', async () => {
    const { page } = harness;
    await job();
    await waitForDraft();
    await reloadAcceptingWarning();
    // The offer alone is not unsaved work: the page is the empty one.
    await cleanReload();
    expect(await harness.text('#projectLoaded')).not.toContain('Unsaved changes');
    await draftButton('recoveryRestore').click();
    await waitStatus('Opened your unsaved draft');
    // Now it is unsaved work, and the warning is back.
    const warned = await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    expect(warned).toBe(true);
    // Undo back to the empty baseline is not reachable here (history starts fresh),
    // so a save is the only way to become clean — and it clears the draft too.
    await saveAndWaitForClean();
    expect(await drafts()).toEqual([]);
  }, 240_000);
});

async function saveAndWaitForClean(): Promise<void> {
  await Promise.all([harness.page.waitForEvent('download'), harness.page.evaluate(() => window.inlayr.save())]);
  await harness.page.waitForFunction(
    () => !document.getElementById('projectLoaded')!.textContent!.includes('Unsaved changes'),
    undefined,
    { timeout: 30_000 },
  );
  // The delete is async and follows the download; wait for the store, not for a guess.
  await waitForDraftCount(0);
}
