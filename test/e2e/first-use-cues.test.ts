/**
 * End-to-end: first-use cues (spec 0043).
 *
 * Covers:
 * - AC1  — Fresh page: "No model loaded" state line, no accented actions, Load model carries accent
 * - AC3  — After model load, before artwork: Add SVG carries accent, Generate does not
 * - AC4  — After artwork: Generate is accented (stale result)
 * - AC5  — After Generate + edit: Export accented → Generate re-accented, state line contains stale cue
 * - AC6  — Second Generate clears the stale segment
 * - AC7  — Example messages end with the new wording
 * - AC8  — Placement Depth sign helper present
 * - AC9  — Help dialog has Beta badge, version, Licenses link
 * - AC10 — The stale cue is never cut from the state line
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

async function reloadAt(width: number, height: number): Promise<void> {
  await harness.page.setViewportSize({ width, height });
  await harness.page.reload();
  await harness.page.waitForSelector('#view canvas');
}

const waitStatus = (needle: string | RegExp) =>
  harness.page.waitForFunction(
    (n) => {
      const text = document.getElementById('statusItems')?.innerText ?? '';
      return typeof n === 'string' ? text.includes(n) : new RegExp(n).test(text);
    },
    needle instanceof RegExp ? needle.source : needle,
    { timeout: 60_000 },
  );

// ── AC1: fresh page ───────────────────────────────────────────────────────────

describe('AC1 — fresh page state', () => {
  it('state line reads "No model loaded" on a fresh page', async () => {
    await reloadAt(1280, 720);
    expect(await harness.page.locator('#stateLine').textContent()).toBe('No model loaded');
  });

  it('neither Generate nor Export has action-primary; Load model carries the accent', async () => {
    await reloadAt(1280, 720);
    const { genPrimary, expPrimary, modelBtnEmpty } = await harness.page.evaluate(() => ({
      genPrimary: document.getElementById('generate')!.classList.contains('action-primary'),
      expPrimary: document.getElementById('export3mf')!.classList.contains('action-primary'),
      modelBtnEmpty: document.getElementById('replaceModelBtn')!.classList.contains('empty'),
    }));
    expect(genPrimary, 'Generate: no action-primary on empty page').toBe(false);
    expect(expPrimary, 'Export: no action-primary on empty page').toBe(false);
    expect(modelBtnEmpty, 'Load model has .empty accent class').toBe(true);
  });
});

// ── AC3: model loaded, no artwork ────────────────────────────────────────────

describe('AC3 — model loaded, no artwork', () => {
  it('Add SVG carries the accent; Generate does not', async () => {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await waitStatus('Loaded box.stl');
    // Click a face to make Add SVG available.
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');

    const { genPrimary, addSvgEmpty } = await harness.page.evaluate(() => ({
      genPrimary: document.getElementById('generate')!.classList.contains('action-primary'),
      addSvgEmpty: document.getElementById('addSvgBtn')!.classList.contains('empty'),
    }));
    expect(genPrimary, 'Generate: no accent before artwork').toBe(false);
    expect(addSvgEmpty, 'Add SVG has .empty accent class before artwork').toBe(true);
  });
});

// ── AC4: artwork loaded ───────────────────────────────────────────────────────

describe('AC4 — artwork loaded', () => {
  it('Generate is accented once a face has artwork; Add SVG no longer is', async () => {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await waitStatus('Loaded box.stl');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.page.setInputFiles('#svg', {
      name: 'one.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg),
    });
    await waitStatus('onto Face 1');

    const { genPrimary, expPrimary, addSvgEmpty } = await harness.page.evaluate(() => ({
      genPrimary: document.getElementById('generate')!.classList.contains('action-primary'),
      expPrimary: document.getElementById('export3mf')!.classList.contains('action-primary'),
      addSvgEmpty: document.getElementById('addSvgBtn')!.classList.contains('empty'),
    }));
    expect(genPrimary, 'Generate has action-primary once artwork exists').toBe(true);
    expect(expPrimary, 'Export: no accent before generate').toBe(false);
    expect(addSvgEmpty, 'Add SVG: no accent once artwork exists').toBe(false);

    // Deleting the last group makes Add SVG the next step again (AC3).
    const card = harness.page.locator('#groups fieldset');
    if (await card.locator('.fold').count()) await card.locator('.fold').click();
    await card.getByRole('button', { name: 'Delete' }).click();
    await card.waitFor({ state: 'detached' });
    expect(await harness.page.getAttribute('#generate', 'class') ?? '').not.toContain('action-primary');
    expect(await harness.page.getAttribute('#addSvgBtn', 'class')).toContain('empty');
  });
});

// ── AC5 & AC6: stale state line and generate cycle ───────────────────────────

describe('AC5 & AC6 — stale state line', () => {
  async function setUp(): Promise<void> {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await waitStatus('Loaded box.stl');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.page.setInputFiles('#svg', {
      name: 'one.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg),
    });
    await waitStatus('onto Face 1');
    // Set a non-zero depth so generate can proceed.
    await harness.page.fill('#x', '-0.5');
    await harness.page.keyboard.press('Enter');
  }

  it('after Generate: Export is accented; state line has no stale segment', async () => {
    await setUp();
    await harness.page.click('#generate');
    await waitStatus('Generated');

    const { genPrimary, expPrimary } = await harness.page.evaluate(() => ({
      genPrimary: document.getElementById('generate')!.classList.contains('action-primary'),
      expPrimary: document.getElementById('export3mf')!.classList.contains('action-primary'),
    }));
    expect(genPrimary, 'Generate: no accent after fresh generate').toBe(false);
    expect(expPrimary, 'Export: accented after fresh generate').toBe(true);
    const stateLine = await harness.page.locator('#stateLine').textContent();
    expect(stateLine, 'state line: no stale segment after generate').not.toContain('Changed');
  });

  it('accents only Export while the result is fresh, even with an empty face active', async () => {
    await setUp();
    const { page } = harness;
    await page.evaluate(() => window.inlayr.setView('bottom'));
    await page.waitForTimeout(500);
    const box = (await page.evaluate(() => window.inlayr.modelScreenBox()))!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 2');
    const accented = () => page.evaluate(() => [
      ...document.querySelectorAll('#replaceModelBtn.empty, #addSvgBtn.empty, #generate.action-primary, #export3mf.action-primary'),
    ].map((button) => button.id));
    expect(await accented()).toEqual(['addSvgBtn']);
    await page.click('#generate');
    await waitStatus('Generated 1');
    expect(await accented()).toEqual(['export3mf']);
  });

  it('after Generate + edit: Generate re-accented; state line contains "Changed — generate again to export"', async () => {
    await setUp();
    await harness.page.click('#generate');
    await waitStatus('Generated');
    // Nudge to invalidate.
    await harness.page.click('#view canvas', { position: { x: 900, y: 450 } });
    await harness.page.keyboard.press('ArrowRight');
    await harness.page.keyboard.press('ArrowRight');

    const { genPrimary, expPrimary } = await harness.page.evaluate(() => ({
      genPrimary: document.getElementById('generate')!.classList.contains('action-primary'),
      expPrimary: document.getElementById('export3mf')!.classList.contains('action-primary'),
    }));
    expect(genPrimary, 'Generate re-accented after edit').toBe(true);
    expect(expPrimary, 'Export: no accent after edit').toBe(false);

    const stateLine = await harness.page.locator('#stateLine').textContent();
    expect(stateLine, 'state line contains stale segment').toContain('Changed — generate again to export');
  });

  it('second Generate clears the stale segment', async () => {
    await setUp();
    await harness.page.click('#generate');
    await waitStatus('Generated');
    await harness.page.keyboard.press('ArrowRight');
    // Generate again.
    await harness.page.click('#generate');
    await waitStatus('Generated');

    const stateLine = await harness.page.locator('#stateLine').textContent();
    expect(stateLine, 'stale segment gone after second generate').not.toContain('Changed');
  });
});

// ── AC10: the stale cue stays readable ───────────────────────────────────────

describe('AC10 — the longest state line', () => {
  it.each([[1280, 720], [390, 844]])('shows the whole stale cue and leaves the buttons in place at %i×%i', async (width, height) => {
    await reloadAt(width, height);
    const { page } = harness;
    await page.setInputFiles('#model', { name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()) });
    await waitStatus('Loaded box.stl');
    const buttons = () => page.evaluate(() => ['generate', 'export3mf', 'moreBtn'].map((id) => {
      const { x, y } = document.getElementById(id)!.getBoundingClientRect();
      return [x, y];
    }));
    const before = await buttons();
    const box = (await page.evaluate(() => window.inlayr.modelScreenBox()))!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 1');
    await page.setInputFiles('#svg', { name: 'one.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg) });
    await waitStatus('onto Face 1');
    await page.click('#generate');
    await waitStatus('Generated 1');
    // Drafts stop being stored, the way they do on a full disk.
    await page.evaluate(() => {
      IDBObjectStore.prototype.put = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
    });
    await page.locator('#depth').fill('-0.7');
    await page.locator('#depth').press('Enter');
    await page.locator('#autosaveOff').waitFor({ state: 'visible' });

    const line = 'Unsaved · Changed — generate again to export · Recovery off';
    const shown = await page.evaluate(() => {
      const element = document.getElementById('stateLine')!;
      // System fonts differ in width: widen this one until the row has to clip its end.
      element.style.letterSpacing = '0.8px';
      const text = element.firstChild as Text;
      const cue = 'Changed — generate again to export';
      const range = document.createRange();
      range.setStart(text, text.data.indexOf(cue));
      range.setEnd(text, text.data.indexOf(cue) + cue.length);
      const outer = element.getBoundingClientRect();
      const inner = range.getBoundingClientRect();
      return {
        text: text.data, title: element.title, clipped: element.scrollWidth > element.clientWidth,
        cueFits: inner.left >= outer.left && inner.right <= outer.right && inner.bottom <= outer.bottom,
      };
    });
    expect(shown).toEqual({ text: line, title: line, clipped: true, cueFits: true });
    expect(await page.locator('#autosaveOff').innerText()).toContain('Autosave is off');
    expect(await buttons()).toEqual(before);
  });
});

// ── AC7: example messages ─────────────────────────────────────────────────────

describe('AC7 — example messages', () => {
  it('Logo inlay message ends with the new wording', async () => {
    await reloadAt(1280, 720);
    // Dismiss welcome if present.
    const welcome = harness.page.locator('#welcome[open]');
    if (await welcome.isVisible()) {
      await harness.page.click('#welcomeDismiss');
    }
    await harness.page.click('#moreBtn');
    await harness.page.click('#moreHelp');
    await harness.page.waitForSelector('#help[open]');
    // Click the example button then close Help (the button loads but does not close Help).
    await harness.page.click('#helpExample');
    await harness.page.keyboard.press('Escape');
    await waitStatus('already set');
    const statusText = await harness.page.evaluate(() =>
      document.getElementById('statusItems')?.innerText ?? '',
    );
    expect(statusText).toContain('Depths are already set. Generate bodies, or change them under Placement.');
  }, 120_000);
});

// ── AC8: Placement Depth sign helper ─────────────────────────────────────────

describe('AC8 — Placement Depth sign helper', () => {
  it('a hint about depth sign is visible in the Placement section', async () => {
    await reloadAt(1280, 720);
    // The hint is in the DOM from load; just verify it.
    const hintText = await harness.page.evaluate(() => {
      const transform = document.getElementById('transform');
      const hints = transform?.querySelectorAll('p.hint') ?? [];
      return Array.from(hints).map((h) => h.textContent ?? '').join('\n');
    });
    expect(hintText).toContain('Negative depth cuts inward');
    expect(hintText).toContain('positive raises the artwork');
  });
});

// ── AC9: Help dialog footer ───────────────────────────────────────────────────

describe('AC9 — Help dialog footer', () => {
  async function openHelp(): Promise<void> {
    await reloadAt(1280, 720);
    await harness.page.click('#moreBtn');
    await harness.page.click('#moreHelp');
    await harness.page.waitForSelector('#help[open]');
  }

  it('Help dialog shows Beta badge and version string', async () => {
    await openHelp();
    expect(await harness.page.locator('#help .beta-badge').count()).toBeGreaterThan(0);
    expect(await harness.page.locator('#help .footer-version').count()).toBeGreaterThan(0);
    const version = await harness.page.locator('#help .footer-version').first().textContent();
    expect(version).toMatch(/^v\d+\.\d+/);
  });

  it('Help dialog has a Licenses link', async () => {
    await openHelp();
    const licenses = harness.page.locator('#help a[href="/licenses/"]');
    expect(await licenses.count()).toBeGreaterThan(0);
    expect(await licenses.first().isVisible()).toBe(true);
  });

  it('source link in Help matches VITE_SHOW_SOURCE_LINK gate (present in test env)', async () => {
    await openHelp();
    // In CI the flag is set; check whether it matches More drawer.
    const moreSourceCount = await harness.page.evaluate(() =>
      document.querySelectorAll('#moreDrawer a[href="https://github.com/lowside/inlayr"]').length,
    );
    const helpSourceCount = await harness.page.evaluate(() =>
      document.querySelectorAll('#help a[href="https://github.com/lowside/inlayr"]').length,
    );
    // Both should be present or absent together (same build flag).
    expect(helpSourceCount, 'Source link count in Help matches More').toBe(moreSourceCount);
  });
});
