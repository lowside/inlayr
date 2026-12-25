/**
 * End-to-end: depth → Generate → Export, found by the 2026-12-12 Generate-button
 * probe. Every defect here was invisible to the unit suite, because each one is a
 * seam between a DOM input, the generate handler and the export buttons:
 *
 * - clearing the depth box to type a new number zeroed every group instead;
 * - bulk edits must skip hidden/excluded groups; Include restores a known depth;
 * - the depth box is signed: a negative carves a pocket, a positive stands proud;
 * - "Generating bodies…" was never painted and the button was never disabled, so
 *   a slow clip looked like a dead button and a double click ran two generates;
 * - a generate that produced no bodies, or threw, left the export buttons enabled
 *   and wrote a file with no artwork body in it.
 */

import { unzipSync, strFromU8 } from 'fflate';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { editNumber, startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (match: RegExp) =>
  harness.page.locator('.sc-transient').filter({ hasText: match }).waitFor();

/** Reads the workflow state the specs assert on, in one round trip. */
const view = () => harness.page.evaluate(() => {
  const status = document.getElementById('statusItems')!;
  const depthInput = document.querySelector<HTMLInputElement>('#depth')!;
  return {
    status: status.innerText,
    error: !!status.querySelector('.sc-error:not([hidden])'),
    panelDepth: depthInput.value,
    panelDepthPlaceholder: depthInput.placeholder,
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

async function setUp(svg = twoGroupsSvg): Promise<void> {
  await put('#model', 'box.stl', boxStl());
  await waitStatus(/Click a flat face to add it/);
  await harness.page.mouse.click(900, 450);
  await waitStatus(/Added Face 1/);
  await put('#svg', 'blocks.svg', svg);
  await waitStatus(/onto Face 1/);
  // The face exists once the artwork has a preview and handles to drag.
  await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
}

async function type(selector: string, value: string): Promise<void> {
  await editNumber(harness.page.locator(selector).first(), value, 'Tab');
}

/** Clicks Generate and waits for the handler to release the button. */
async function generate(): Promise<void> {
  await harness.page.click('#generate');
  await harness.page.waitForFunction(() => !(document.getElementById('generate') as HTMLButtonElement).disabled, undefined, { timeout: 60_000 });
}

describe('the depth field', () => {
  it('commits signed decimals once and preserves each last depth on deliberate bulk zero', async () => {
    await setUp();
    const { page } = harness;
    const depth = page.locator('#depth');
    const history = () => page.evaluate(() => window.inlayr.undoDepth());
    const before = await history();
    for (const partial of ['', '-', '0.', '-0.', '1e', '101']) {
      await type('#depth', partial);
      expect((await view()).rowDepths).toEqual(['-0.5', '-0.5']);
      expect(await history()).toBe(before);
    }
    await depth.selectText();
    await depth.pressSequentially('0.7');
    await depth.press('Backspace');
    await depth.press('Tab');
    expect((await view()).rowDepths).toEqual(['-0.5', '-0.5']);
    await editNumber(depth, '0.75', 'Escape');
    expect(await history()).toBe(before);
    for (const [index, value] of ['0.75', '-0.75'].entries()) {
      await depth.selectText();
      await depth.pressSequentially(value);
      expect(await history()).toBe(before + index);
      expect((await view()).excluded).toEqual([false, false]);
      await depth.press('Tab');
      expect(await history()).toBe(before + index + 1);
      expect((await view()).rowDepths).toEqual([value, value]);
    }
    await page.click('#undo');
    expect((await view()).rowDepths).toEqual(['0.75', '0.75']);
    await page.click('#redo');
    expect((await view()).rowDepths).toEqual(['-0.75', '-0.75']);
    await page.click('#placementDepth .formLayers');
    for (const invalid of ['2.5', '-501', '2.', '0']) {
      await type('#depthCount', invalid);
      expect(await history()).toBe(before + 2);
      expect((await view()).rowDepths).toEqual(['-0.75', '-0.75']);
    }
    await page.click('#placementDepth .formDistance');

    const rows = page.locator('#groups fieldset');
    await rows.last().locator('.fold').click();
    await rows.last().locator('.formLayers').click();
    await editNumber(rows.last().locator('.layers'), '5');
    await type('#depth', '0');
    expect((await view()).excluded).toEqual([true, true]);
    expect(await harness.text('#depthScope')).toBe('0 of 2 · 2 excluded');
    expect(await rows.first().locator('.stateBadge').innerText()).toContain('saved -0.75 mm');
    expect(await rows.last().locator('.stateBadge').innerText()).toContain('saved 5 × 0.2 mm');
    await page.click('#undo');
    expect((await view()).rowDepths).toEqual(['-0.75', '1']);
    await page.click('#redo');
    await type('#depth', '2');
    expect((await view()).rowDepths).toEqual(['0', '0']);
    await rows.first().locator('.fold').click();
    for (const row of await rows.all()) await row.locator('.include').click();
    expect((await view()).rowDepths).toEqual(['-0.75', '1']);
    expect(await rows.last().locator('.layers').isVisible()).toBe(true);
    expect(await rows.last().locator('.layers').inputValue()).toBe('5');
  });

  it('a direct card replacement supersedes old restoration before zero and Include', async () => {
    await setUp();
    const row = harness.page.locator('#groups fieldset').first();
    await row.locator('.fold').click();
    const field = row.locator('.depth');
    await editNumber(field, '-1');
    // After this edit red=-1 and green=-0.5 (different depths); all-groups scope
    // shows the shared value or 'Mixed' — not the active group's raw depth (finding 7).
    expect((await view()).panelDepth).toBe('');
    expect((await view()).panelDepthPlaceholder).toBe('Mixed');
    await row.locator('.include').uncheck();
    await editNumber(field, '2');
    await editNumber(field, '0', 'Escape');
    // red=2, green=-0.5 → different depths → Mixed (finding 7).
    expect((await view()).panelDepth).toBe('');
    await editNumber(field, '0');
    expect(await row.locator('.stateBadge').innerText()).toContain('saved 2.00 mm outward');
    await row.locator('.include').check();
    expect((await view()).rowDepths).toEqual(['2', '-0.5']);
    // red=2, green=-0.5 → different depths → Mixed (finding 7).
    expect((await view()).panelDepth).toBe('');
  });

  it('updates the scope immediately, names skipped groups and exports only the two targets', async () => {
    await setUp(twoGroupsSvg.replace('</svg>', `
      <g id="blue"><rect x="2" y="-8" width="6" height="6" fill="#0000ff"/></g>
      <g id="orange"><rect x="-8" y="2" width="6" height="6" fill="#ff8800"/></g></svg>`));
    const { page } = harness;
    const rows = page.locator('#groups fieldset');
    const blue = rows.nth(2), orange = rows.nth(3);
    for (const row of [blue, orange]) await row.locator('.fold').click();
    await editNumber(blue.locator('.depth'), '-1.25');
    await blue.locator('.include').uncheck();
    await orange.locator('.visible').uncheck();
    expect(await harness.text('#depthScope')).toBe('2 of 4 · 1 excluded, 1 hidden');
    await type('#depth', '1.5');
    expect((await view()).rowDepths).toEqual(['1.5', '1.5', '0', '-0.5']);
    expect((await view()).status).toContain('2 of 4 groups · 1 excluded, 1 hidden. Skipped: blue (excluded), orange (hidden)');
    await generate();
    // Finding 19: excluded groups say "excluded", not "zero depth"
    expect((await view()).status).not.toContain('zero depth');
    expect((await view()).status).toContain('Left out');
    expect((await view()).status).toContain('excluded');
    expect((await view()).status).toContain('Generated 2 bodies');
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
    const xml = strFromU8(unzipSync(await readFile(await file.path()))['3D/3dmodel.model']);
    expect([...xml.matchAll(/<object[^>]*name="([^"]*)"/g)].map((match) => match[1]))
      .toEqual(['Source', 'Face 1: red', 'Face 1: green']);
    await blue.locator('.visible').uncheck();
    expect(await harness.text('#depthScope')).toBe('2 of 4 · 1 excluded, 1 hidden');
    expect(await blue.locator('.stateBadge').innerText()).toContain('Hidden · excluded · saved -1.25 mm');
    await blue.locator('.include').check();
    expect(await blue.locator('.visible').isChecked()).toBe(false);
    expect(await harness.text('#depthScope')).toBe('2 of 4 · 2 hidden');
    await page.click('label:has(input[name=scope][value=group])');
    await type('#depth', '-0.75');
    expect((await view()).rowDepths).toEqual(['-0.75', '1.5', '-1.25', '-0.5']);
  });
});

// Finding 7: Placement Depth scope (bug — field showed active group's depth,
// not the shared value of counted groups).
describe('placement depth scope (finding 7)', () => {
  it('shows Mixed placeholder when counted groups differ; typing applies to all counted', async () => {
    await setUp(); // red=-0.5, green=-0.5 in all-groups scope
    const rows = harness.page.locator('#groups fieldset');

    // Open green (last) card and change its depth to -1.5; red stays at -0.5.
    await rows.last().locator('.fold').click();
    await editNumber(rows.last().locator('.depth'), '-1.5');

    // Different depths → panel must be empty with placeholder 'Mixed', not green's -1.50.
    const v = await view();
    expect(v.panelDepth).toBe('');
    expect(v.panelDepthPlaceholder).toBe('Mixed');

    // Typing -2 in the panel applies to all counted (exported) groups.
    await type('#depth', '-2');
    expect((await view()).rowDepths).toEqual(['-2', '-2']);
  });

  it('shows the counted group value when one group is excluded, never the excluded depth', async () => {
    await setUp(); // red=-0.5, green=-0.5 in all-groups scope
    const rows = harness.page.locator('#groups fieldset');

    // Open red (first) card and exclude it; green remains counted at -0.5.
    await rows.first().locator('.fold').click();
    await rows.first().locator('.include').uncheck();
    expect(await harness.text('#depthScope')).toBe('1 of 2 · 1 excluded');

    // Panel must show green's depth (-0.5), not red's depth (0 from exclude).
    const v = await view();
    expect(v.panelDepth).toBe('-0.50');
    expect(v.panelDepthPlaceholder).toBe('');
  });

  it('shows depths that differ only by float rounding as one value', async () => {
    await setUp();
    const { page } = harness;
    const red = page.locator('#groups fieldset').first();
    const green = page.locator('#groups fieldset').last();
    await red.locator('.fold').click();
    await editNumber(red.locator('.depth'), '-0.6');
    await green.locator('.fold').click();
    await green.locator('.depthControl .formLayers').click();
    // Stored as 3 × 0.2 = 0.6000000000000001.
    await editNumber(green.locator('.depthControl .layers'), '-3');
    expect(await view()).toMatchObject({ panelDepth: '-0.60', panelDepthPlaceholder: '' });
  });

  it('shows the active group when no group is exported', async () => {
    await setUp(); // red=-0.5, green=-0.5 in all-groups scope
    const { page } = harness;
    for (const row of await page.locator('#groups fieldset').all()) {
      await row.locator('.fold').click();
      await row.locator('.visible').uncheck();
    }
    expect((await view()).panelDepth).toBe('-0.50');
    await page.click('#placementDepth .formLayers');
    expect(await page.locator('#placementDepth .layerOutput').innerText()).toBe('= -0.50 mm inward');
  });

  it('edits the group it shows, not the excluded active group', async () => {
    await setUp();
    const { page } = harness;
    const red = page.locator('#groups fieldset').first();
    const green = page.locator('#groups fieldset').last();
    await green.locator('.fold').click();
    await green.locator('.depthControl .formLayers').click();
    await editNumber(green.locator('.depthControl .height'), '0.3');
    await red.locator('.fold').click();
    await red.locator('.depthControl .formLayers').click();
    await editNumber(red.locator('.depthControl .height'), '0.2');
    await red.locator('.include').uncheck();
    expect(await red.getAttribute('class')).toContain('active');
    const heights = async () => [
      await page.inputValue('#depthHeight'),
      await red.locator('.depthControl .height').inputValue(),
      await green.locator('.depthControl .height').inputValue(),
    ];
    expect(await heights()).toEqual(['0.3', '0.2', '0.3']);

    // Four layers of the 0.3 mm shown, not six of red's 0.2 mm.
    await type('#depthCount', '-4');
    expect(await page.inputValue('#depthCount')).toBe('-4');
    expect(await green.locator('.summaryText').innerText()).toContain('-1.2 mm (-4 × 0.3)');
    expect(await heights()).toEqual(['0.3', '0.2', '0.3']);

    await type('#depthHeight', '0.1');
    expect(await heights()).toEqual(['0.1', '0.2', '0.1']);
    expect(await page.inputValue('#depthCount')).toBe('-12');

    await page.click('#placementDepth .formDistance');
    expect(await page.locator('#depthCount').isVisible()).toBe(false);
    expect(await green.locator('.depthControl .layers').isVisible()).toBe(false);
    expect(await red.locator('.depthControl .layers').isVisible()).toBe(true);
  });
});

describe('result view (spec 0013)', () => {
  it('round-trips with mouse, Enter and Space and exports the same saved result from placement', async () => {
    await setUp();
    const { page } = harness;
    await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    await generate();
    const chip = page.locator('#viewResult');
    const undo = await page.evaluate(() => window.inlayr.undoDepth());
    for (const key of ['click', 'Enter', 'Space']) {
      for (const mode of ['placement', 'result']) {
        if (key === 'click') await chip.click();
        else await chip.press(key);
        expect(await page.evaluate(() => window.inlayr.viewMode())).toBe(mode);
        expect(await chip.innerText()).toContain(mode === 'placement' ? 'View result' : 'Edit placement');
        expect(await page.isEnabled('#export3mf')).toBe(true);
        expect(await harness.text('#projectLoaded')).not.toContain('Unsaved');
        expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(undo);
      }
    }
    await chip.click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
    expect(download.suggestedFilename()).toBe('box-pocketed.3mf');
  });

  it('invalidates a result from fresh placement after drag, nudge, depth, scale, undo and redo', async () => {
    await setUp();
    const { page } = harness;
    for (const action of ['drag', 'ArrowRight', 'ArrowUp', 'depth', 'scaleX', 'undo', 'redo']) {
      await generate();
      await page.click('#viewResult');
      await page.waitForFunction(() => window.inlayr.handles() !== null);
      if (action === 'drag') {
        const at = await harness.pointOnFace(...await page.evaluate(() => window.inlayr.handles()!.center));
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await page.mouse.move(at.x + 20, at.y + 10, { steps: 3 });
        await page.mouse.up();
      } else if (action.startsWith('Arrow')) await page.keyboard.press(action);
      else if (action === 'depth' || action === 'scaleX') await editNumber(page.locator(`#${action}`).first(), action === 'depth' ? '-1' : '95');
      else await page.click(`#${action}`);
      expect(await page.isDisabled('#export3mf'), action).toBe(true);
      expect(await page.isHidden('#viewResult'), action).toBe(true);
      expect(await page.isVisible('.sc-stale'), action).toBe(true);
    }
  });
  it('switches to result mode after a successful generate and shows the bodies', async () => {
    await setUp();
    expect(await harness.page.evaluate(() => window.inlayr.viewMode())).toBe('placement');
    expect(await harness.page.evaluate(() => window.inlayr.viewResultVisible())).toBe(false);
    // Result chip hidden before first generate.
    expect(await harness.page.locator('#viewResult').isHidden()).toBe(true);

    await generate();
    // After generate the chip is visible (spec 0041 A).
    expect(await harness.page.locator('#viewResult').isVisible()).toBe(true);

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
    // In placement mode the chip still shows (fresh result), but reads "View result".
    expect(await harness.page.evaluate(() => document.getElementById('viewResult')!.textContent)).toMatch(/view result/i);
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
      const node = document.getElementById('statusItems')!;
      const button = document.getElementById('generate') as HTMLButtonElement;
      const painted: string[] = [];
      const disabled: boolean[] = [];
      const sample = () => {
        painted.push(node.innerText);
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
        final: node.innerText,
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
    // Start with outward artwork, then exclude it all in one edit.
    await type('#depth', '1');
    await type('#depth', '0');
    await generate();
    const empty = await view();
    expect(empty.status).toContain('Generated no bodies');
    expect(empty.error).toBe(true);
    expect(await harness.page.locator('.sc-progress').count()).toBe(0);
    expect(empty.exportDisabled).toBe(true);

    // Include restores the positive depth without guessing or requiring re-entry.
    for (const card of await harness.page.locator('#groups fieldset.group').all()) {
      await card.locator('.fold').click();
      await card.locator('.include').check();
      expect(await card.locator('.depth').inputValue()).toBe('1');
      expect(await card.locator('.includeEntry').isVisible()).toBe(false);
    }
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
    await harness.page.locator('#groups fieldset .fold').first().click();
    await type('#groups fieldset .clearance', '-40');
    await generate();
    const failed = await view();
    expect(failed.error).toBe(true);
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
      depth.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await harness.page.waitForFunction(() => !(document.getElementById('generate') as HTMLButtonElement).disabled, undefined, { timeout: 60_000 });
    const raced = await view();
    expect(raced.rowDepths).toEqual(['7', '-0.5']);
    expect(raced.exportDisabled).toBe(true);
    expect(raced.status).toContain('changed while generating');
  }, 240_000);
});
