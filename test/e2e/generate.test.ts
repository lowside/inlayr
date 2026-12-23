/**
 * End-to-end: depth → Generate → Export, found by the 2026-12-12 Generate-button
 * probe. Every defect here was invisible to the unit suite, because each one is a
 * seam between a DOM input, the generate handler and the export buttons:
 *
 * - clearing the depth box to type a new number zeroed every group instead;
 * - the Placement panel could not revive a group it had zeroed, because it only
 *   targeted groups that already exported;
 * - the depth box is signed: a negative carves a pocket, a positive stands proud;
 * - "Generating bodies…" was never painted and the button was never disabled, so
 *   a slow clip looked like a dead button and a double click ran two generates;
 * - a generate that produced no bodies, or threw, left the export buttons enabled
 *   and wrote a file with no artwork body in it.
 */

import { unzipSync, strFromU8 } from 'fflate';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (match: RegExp) =>
  harness.page.waitForFunction((source) => new RegExp(source).test(document.getElementById('status')!.textContent ?? ''), match.source, { timeout: 60_000 });

/** Reads the workflow state the specs assert on, in one round trip. */
const view = () => harness.page.evaluate(() => {
  const status = document.getElementById('status')!;
  return {
    status: status.textContent ?? '',
    tone: status.dataset.tone,
    panelDepth: document.querySelector<HTMLInputElement>('#depth')!.value,
    rowDepths: [...document.querySelectorAll<HTMLInputElement>('#groups fieldset .depth')].map((input) => input.value),
    excluded: [...document.querySelectorAll('#groups fieldset')].map((row) => row.classList.contains('excluded')),
    exportDisabled: (document.getElementById('export3mf') as HTMLButtonElement).disabled,
    generateDisabled: (document.getElementById('generate') as HTMLButtonElement).disabled,
  };
});

/** Uploads under an exact file name, which the download name is derived from. */
function put(selector: string, name: string, data: string | Uint8Array): Promise<void> {
  return harness.page.setInputFiles(selector, { name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
}

async function setUp(): Promise<void> {
  await put('#model', 'box.stl', boxStl());
  await waitStatus(/Click a flat face to add it/);
  await harness.page.mouse.click(900, 450);
  await waitStatus(/Added Face 1/);
  await put('#svg', 'blocks.svg', twoGroupsSvg);
  await waitStatus(/onto Face 1/);
  // The face exists once the artwork has a preview and handles to drag.
  await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
}

/**
 * Types into a field the way a user does and waits for the next frame, so the
 * preview a field edit queues has drawn before the next assertion runs.
 */
async function type(selector: string, value: string): Promise<void> {
  await harness.page.evaluate(async ([sel, next]) => {
    const input = document.querySelector<HTMLInputElement>(sel)!;
    input.focus();
    input.value = next;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }, [selector, value] as [string, string]);
}

const blur = (selector: string) => harness.page.evaluate((sel) => {
  document.querySelector<HTMLInputElement>(sel)!.dispatchEvent(new Event('change', { bubbles: true }));
}, selector);

/** Clicks Generate and waits for the handler to release the button. */
async function generate(): Promise<void> {
  await harness.page.click('#generate');
  await harness.page.waitForFunction(() => !(document.getElementById('generate') as HTMLButtonElement).disabled, undefined, { timeout: 60_000 });
}

describe('the depth field', () => {
  it('survives being cleared, accepts a negative, and revives a zeroed group', async () => {
    await setUp();
    expect((await view()).rowDepths).toEqual(['-0.5', '-0.5']);

    // Emptying the box to type a new number is not a depth of 0: the groups stay.
    await type('#depth', '');
    await blur('#depth');
    expect((await view()).rowDepths).toEqual(['-0.5', '-0.5']);

    // A half-typed number changes nothing either, so it cannot zero the groups.
    await type('#depth', '0.');
    expect((await view()).rowDepths).toEqual(['-0.5', '-0.5']);

    // A negative depth is a pocket: it is stored as typed, not clamped to 1.
    await type('#depth', '-1.5');
    await blur('#depth');
    const negative = await view();
    expect(negative.tone).not.toBe('error');
    expect(negative.panelDepth).toBe('-1.50');
    expect(negative.rowDepths).toEqual(['-1.5', '-1.5']);
    expect(negative.excluded).toEqual([false, false]);

    // Zeroing every group excludes them (spec 0042 §3). The panel skips excluded
    // groups (AC9), so the Include checkbox is the restore path (AC8).
    await type('#depth', '0');
    expect((await view()).excluded).toEqual([true, true]);
    // Panel bulk edit cannot revive excluded groups; use Include per group instead.
    await harness.page.click('label:has(input[name=scope][value=group])');
    // Open first card and restore via Include inline entry (no saved depth → entry appears).
    const card0 = harness.page.locator('#groups fieldset.group').first();
    await card0.locator('.fold').click();
    // Click the Include checkbox: handler sees no restoredDepth, unsets it, shows inline entry.
    await card0.locator('.include').click();
    await card0.locator('.includeEntry').waitFor({ state: 'visible' });
    await card0.locator('.includeDepth').fill('3');
    await card0.locator('.confirmInclude').click();
    await card0.locator('.includeEntry').waitFor({ state: 'hidden' });
    expect((await view()).rowDepths[0]).toBe('3');
    // Reset state for next assertions.
    await harness.page.click('label:has(input[name=scope][value=all])');
  }, 240_000);

  it('applies a group row depth to the Placement panel and accepts a negative', async () => {
    await setUp();
    await type('#groups fieldset .depth', '');
    expect((await view()).rowDepths).toEqual(['', '-0.5']);

    await type('#groups fieldset .depth', '-3');
    await blur('#groups fieldset .depth');
    const negative = await view();
    expect(negative.tone).not.toBe('error');
    expect(negative.rowDepths).toEqual(['-3', '-0.5']);
    expect(negative.panelDepth).toBe('-3.00');

    await type('#groups fieldset .depth', '1.5');
    expect((await view()).panelDepth).toBe('1.50');
  }, 240_000);
});

describe('result view (spec 0013)', () => {
  it('switches to result mode after a successful generate and shows the bodies', async () => {
    await setUp();
    expect(await harness.page.evaluate(() => window.inlayr.viewMode())).toBe('placement');
    expect(await harness.page.evaluate(() => window.inlayr.viewResultVisible())).toBe(false);
    expect(await harness.page.locator('#resultMode').isVisible()).toBe(false);

    await generate();
    expect(await harness.page.locator('#resultMode').isVisible()).toBe(true);

    const afterGenerate = await harness.page.evaluate(() => ({
      mode: window.inlayr.viewMode(),
      buttonVisible: window.inlayr.viewResultVisible(),
      handles: window.inlayr.handles(),
      bounds: window.inlayr.previewBounds(),
    }));
    expect(afterGenerate.mode).toBe('result');
    expect(afterGenerate.buttonVisible).toBe(true);
    // No handles in result mode (AC4).
    expect(afterGenerate.handles).toBeNull();
    // Result bodies are displayed (AC1).
    expect(afterGenerate.bounds.length).toBeGreaterThan(0);
  }, 240_000);

  it('shows the View-result button text and toggles back to placement on click', async () => {
    await setUp();
    await generate();

    // Button text in result mode (AC2).
    const textInResult = await harness.page.evaluate(() => document.getElementById('viewResult')!.textContent);
    expect(textInResult).toMatch(/edit placement/i);

    // Click the button: returns to placement mode (AC2).
    await harness.page.click('#viewResult');
    expect(await harness.page.locator('#resultMode').isVisible()).toBe(false);
    // viewMode flips synchronously; handles come back after the first preview frame.
    expect(await harness.page.evaluate(() => window.inlayr.viewMode())).toBe('placement');
    await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 10_000 });

    // Button now reads "View result" again.
    const textInPlacement = await harness.page.evaluate(() => document.getElementById('viewResult')!.textContent);
    expect(textInPlacement).toMatch(/view result/i);

    // Clicking again re-enters result mode (AC2).
    await harness.page.click('#viewResult');
    expect(await harness.page.evaluate(() => window.inlayr.viewMode())).toBe('result');
  }, 240_000);

  it('returns to placement mode automatically on any authoring edit (AC3)', async () => {
    await setUp();
    await generate();
    expect(await harness.page.evaluate(() => window.inlayr.viewMode())).toBe('result');

    // A depth field edit calls invalidate() → exitResultView().
    await type('#depth', '1');
    expect(await harness.page.evaluate(() => window.inlayr.viewMode())).toBe('placement');
    // The view button is hidden again (result is now stale).
    expect(await harness.page.evaluate(() => window.inlayr.viewResultVisible())).toBe(false);
  }, 240_000);

  it('returns to placement mode on undo (AC3)', async () => {
    await setUp();
    await generate();
    expect(await harness.page.evaluate(() => window.inlayr.viewMode())).toBe('result');

    await harness.page.click('#undo');
    // undo → restore → showActiveFace → exitResultView
    await harness.page.waitForFunction(() => window.inlayr.viewMode() === 'placement', undefined, { timeout: 10_000 });
    expect(await harness.page.evaluate(() => window.inlayr.viewResultVisible())).toBe(false);
  }, 240_000);

  it('leaves viewMode as placement when generate produces no bodies (AC6)', async () => {
    await setUp();
    await type('#depth', '0');
    await generate();
    const state = await harness.page.evaluate(() => ({
      mode: window.inlayr.viewMode(),
      buttonVisible: window.inlayr.viewResultVisible(),
    }));
    expect(state.mode).toBe('placement');
    expect(state.buttonVisible).toBe(false);
  }, 240_000);
});

describe('the Generate button', () => {
  it('paints its progress, disables itself, and ignores a second click', async () => {
    await setUp();
    // Sample once per frame for exactly as long as the button is disabled, inside
    // the page: the window is the run itself, not a guessed duration.
    const observed = await harness.page.evaluate(async () => {
      const node = document.getElementById('status')!;
      const button = document.getElementById('generate') as HTMLButtonElement;
      const painted: string[] = [];
      const disabled: boolean[] = [];
      const sample = () => {
        painted.push(node.textContent ?? '');
        disabled.push(button.disabled);
      };
      // Two clicks: the handler must ignore the second while it is running.
      button.click();
      button.click();
      sample();
      while (button.disabled) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        sample();
      }
      return {
        sawProgress: painted.some((line) => line.includes('Generating bodies')),
        disabledWhileRunning: disabled.some(Boolean),
        final: node.textContent ?? '',
      };
    });
    expect(observed.sawProgress).toBe(true);
    expect(observed.disabledWhileRunning).toBe(true);
    // The second click was ignored: one run, so one report.
    expect(observed.final).toMatch(/Generated 2 bodies/);
    expect((await view()).exportDisabled).toBe(false);
  }, 240_000);

  it('enables export only for bodies it actually produced', async () => {
    await setUp();
    // No depth anywhere: nothing to export.
    await type('#depth', '0');
    await generate();
    const empty = await view();
    expect(empty.status).toContain('Generated no bodies');
    expect(empty.tone).toBe('error');
    expect(empty.exportDisabled).toBe(true);

    // Revive groups via Individual scope and Include checkbox inline entry (spec 0042 §3 AC8).
    await harness.page.click('label:has(input[name=scope][value=group])');
    for (const card of await harness.page.locator('#groups fieldset.group').all()) {
      const foldBtn = card.locator('.fold');
      if (await foldBtn.count() > 0) await foldBtn.click();
      await card.locator('.include').click();
      await card.locator('.includeEntry').waitFor({ state: 'visible' });
      // Positive = outward → exported as inlay (box-inlay.3mf, not box-pocketed.3mf).
      await card.locator('.includeDepth').fill('1');
      await card.locator('.confirmInclude').click();
      await card.locator('.includeEntry').waitFor({ state: 'hidden' });
    }
    await harness.page.click('label:has(input[name=scope][value=all])');
    await generate();
    const generated = await view();
    expect(generated.status).toContain('Generated 2 bodies');
    expect(generated.exportDisabled).toBe(false);

    const [file] = await Promise.all([harness.page.waitForEvent('download'), harness.page.click('#export3mf')]);
    expect(file.suggestedFilename()).toBe('box-inlay.3mf');
    const model = strFromU8(unzipSync(new Uint8Array(await readFile((await file.path())!)))['3D/3dmodel.model']);
    const names = [...model.matchAll(/<object[^>]*name="([^"]*)"/g)].map((match) => match[1]);
    expect(names).toHaveLength(3);
    expect(names.filter((name) => /red|green/i.test(name))).toHaveLength(2);

    // Editing the depth afterwards makes those bodies stale again.
    await type('#depth', '2');
    expect((await view()).exportDisabled).toBe(true);
  }, 240_000);

  it('leaves nothing exportable when a generate fails', async () => {
    await setUp();
    await type('#depth', '2');
    await generate();
    expect((await view()).exportDisabled).toBe(false);

    // A clearance far more negative than the artwork shrinks the section away.
    await type('#groups fieldset .clearance', '-40');
    await generate();
    const failed = await view();
    expect(failed.tone).toBe('error');
    expect(failed.status).toContain('degenerate');
    expect(failed.exportDisabled).toBe(true);
    expect(failed.generateDisabled).toBe(false);
  }, 240_000);

  it('drops the result of a generate whose artwork changed before it clipped', async () => {
    await setUp();
    await harness.page.evaluate(async () => {
      (document.getElementById('generate') as HTMLButtonElement).click();
      // The handler paints its progress and then yields one frame before it
      // captures its serial. An edit made on that frame is authored state the
      // result will not match, and the handler must not adopt it.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const depth = document.querySelector<HTMLInputElement>('#groups fieldset .depth')!;
      depth.value = '7';
      depth.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await harness.page.waitForFunction(() => !(document.getElementById('generate') as HTMLButtonElement).disabled, undefined, { timeout: 60_000 });
    const raced = await view();
    expect(raced.rowDepths).toEqual(['7', '-0.5']);
    expect(raced.exportDisabled).toBe(true);
    expect(raced.status).toContain('changed while generating');
  }, 240_000);
});
