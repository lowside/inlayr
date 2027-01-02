/**
 * End-to-end: the outline block on the group card — spec 0026's cluster
 * formulation, driven the way a maker drives it.
 *
 * - the card edits width, colour, edge choice and material per group, and the
 *   card's summary carries the outline once set;
 * - the cluster indicator names the groups that share a shape before any band
 *   exists, because the setting edits their geometry too;
 * - the status line says what the next generate will build, and names the shape
 *   when it is more than one group;
 * - generate builds one band per shape (never one per group), and a cluster
 *   whose groups disagree exports no band and says why;
 * - persistence: the outline survives a save and reopen through the project
 *   file, and the exported 3MF carries exactly one `outline` body per shape;
 * - the device preset (spec 0022's `outlinePreset`) is edited in Settings and
 *   applied by an explicit **Use default** to one group only, never on open;
 * - an inner width that would erase the shape is refused at input, by name.
 */

import { unzipSync, strFromU8 } from 'fflate';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { editNumber, startHarness, type Harness } from './harness';
import { boxStl } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (match: RegExp) =>
  harness.page.waitForFunction((source) => new RegExp(source).test(document.getElementById('statusItems')?.innerText ?? ''), match.source, { timeout: 60_000 });

/** Two abutting colour regions — one 10×20 shape split in two — and an isolated one. */
const abuttingSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
  <g id="left"><rect x="-6" y="-3" width="6" height="6" fill="#ff0000"/></g>
  <g id="right"><rect x="0" y="-3" width="6" height="6" fill="#00ff00"/></g>
  <g id="mark"><rect x="8" y="-1" width="4" height="2" fill="#0000ff"/></g>
</svg>`;

/** Two overlapping groups with names of ordinary length. */
const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
  <g id="Logo background"><rect x="-8" y="-4" width="10" height="8" fill="#ff0000"/></g>
  <g id="Logo lettering"><rect x="-2" y="-2" width="10" height="8" fill="#00ff00"/></g>
</svg>`;

/** The visible state of one group's Outline block, read in one round trip. */
const outlineOf = (name: string) => harness.page.evaluate((group) => {
  const row = [...document.querySelectorAll<HTMLElement>('#groups fieldset')]
    .find((entry) => entry.querySelector<HTMLInputElement>('.name')!.value === group)!;
  return {
    on: row.querySelector<HTMLInputElement>('.outlineOn')!.checked,
    width: row.querySelector<HTMLInputElement>('.outlineWidth')!.value,
    edges: row.querySelector<HTMLSelectElement>('.outlineEdges')!.value,
    color: row.querySelector<HTMLInputElement>('.outlineColor')!.value,
    material: row.querySelector<HTMLInputElement>('.outlineMaterial')!.value,
    cluster: row.querySelector<HTMLElement>('.clusterTag')?.textContent ?? '',
    summary: row.querySelector<HTMLElement>('.transform')!.textContent ?? '',
  };
}, name);

/** Clicks a control inside one group's card, without moving the artwork. */
const click = (name: string, selector: string) => harness.page.evaluate(([group, sel]) => {
  const row = [...document.querySelectorAll<HTMLElement>('#groups fieldset')]
    .find((entry) => entry.querySelector<HTMLInputElement>('.name')!.value === group)!;
  const input = row.querySelector<HTMLInputElement>(sel)!;
  input.focus();
  input.click();
}, [name, selector] as [string, string]);

/** Types into a field the way a user does, and lets the frame it queues draw. */
async function type(name: string, selector: string, value: string): Promise<void> {
  await harness.page.evaluate(([group, sel, next]) => {
    const row = [...document.querySelectorAll<HTMLElement>('#groups fieldset')]
      .find((entry) => entry.querySelector<HTMLInputElement>('.name')!.value === group)!;
    const input = row.querySelector<HTMLInputElement>(sel)!;
    input.focus();
    input.value = next;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, [name, selector, value] as [string, string, string]);
}

/** Sets a value and fires `change`, the path a select or a rejected number takes. */
const change = (name: string, selector: string, value: string) => harness.page.evaluate(([group, sel, next]) => {
  const row = [...document.querySelectorAll<HTMLElement>('#groups fieldset')]
    .find((entry) => entry.querySelector<HTMLInputElement>('.name')!.value === group)!;
  const input = row.querySelector<HTMLInputElement>(sel)!;
  input.value = next;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, [name, selector, value] as [string, string, string]);

async function setUp(svg = abuttingSvg, [x, y] = [900, 450]): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await waitStatus(/Click a flat face to add it/);
  await harness.page.mouse.click(x, y);
  await waitStatus(/Added Face 1/);
  await harness.upload('#svg', 'shapes.svg', svg);
  await waitStatus(/onto Face 1/);
  await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
}

/** Clicks Generate and waits for the button to come back with the status text.
 *  Uses textContent (not innerText) so the generate-result transient is included
 *  even when a persistent slot-count notice occupies the visible-item limit. */
async function generate(): Promise<string> {
  await harness.page.click('#generate');
  await harness.page.waitForFunction(() => !(document.getElementById('generate') as HTMLButtonElement).disabled, undefined, { timeout: 60_000 });
  return harness.page.evaluate(() => document.getElementById('statusItems')?.textContent ?? '');
}

/**
 * Opens the folded list and checks that it lands on `kind`, the highest-priority notice out of
 * view, with a trim report out of view below it (#169).
 */
async function showAllOnto(kind: string): Promise<void> {
  const { page } = harness;
  // In the order the list shows them, which is by priority.
  const unseen = await page.evaluate(() => {
    const bottom = document.getElementById('statusList')!.getBoundingClientRect().bottom;
    return [...document.querySelectorAll<HTMLElement>('#statusRisks .sc-item')]
      .filter((item) => item.offsetParent === null || item.getBoundingClientRect().top >= bottom)
      .map((item) => item.dataset.kind);
  });
  expect(unseen[0]).toBe(kind);
  expect(unseen).toContain('other');
  await page.locator('#statusToggle').click();
  await expect.poll(() => page.evaluate((first) => {
    const list = document.getElementById('statusList')!.getBoundingClientRect();
    const button = document.getElementById('statusToggle')!.getBoundingClientRect();
    const { top, bottom, height } = document.querySelector(`#statusRisks [data-kind="${first}"]`)!.getBoundingClientRect();
    return height > 0 && top >= button.bottom - 1 && bottom <= list.bottom + 1;
  }, kind), { message: `opened on the ${kind} notice` }).toBe(true);
}

/** Exports the 3MF and returns its body names. */
async function exportNames(): Promise<string[]> {
  const zip = harness.page.waitForEvent('download');
  await harness.page.click('#export3mf');
  const file = await zip;
  const bytes = await readFile(await file.path());
  const files = unzipSync(new Uint8Array(bytes));
  const model = strFromU8(files['3D/3dmodel.model']);
  return [...model.matchAll(/<object[^>]*name="([^"]*)"/g)].map((match) => match[1]);
}

describe('the outline block', () => {
  it('starts off, and turning it on reveals the 0.4 mm white outer default', async () => {
    await setUp();
    const before = await outlineOf('left');
    expect(before.on).toBe(false);
    expect(before.width).toBe('0.4');
    expect(before.edges).toBe('outer');
    expect(before.color).toBe('#ffffff');
    expect(before.material).toBe('');

    await click('left', '.outlineOn');
    // The status names the shape — left and right abut, so it is one — and says
    // what the next generate will build.
    await waitStatus(/left \+ right: outline 0\.4 mm inward, outer edge \(one shape\)\./);
    const after = await outlineOf('left');
    expect(after.on).toBe(true);
    expect(after.summary).toMatch(/outline 0\.4 mm/);
  }, 240_000);

  it('names the shape a group shares, before any band exists', async () => {
    await setUp();
    expect((await outlineOf('left')).cluster).toMatch(/One shape with right/);
    expect((await outlineOf('right')).cluster).toMatch(/One shape with left/);
    expect((await outlineOf('mark')).cluster).toBe('');
  }, 240_000);

  it('shows the missing outline and the overlap warning whole at 1280×720 (#151)', async () => {
    await harness.page.setViewportSize({ width: 1280, height: 720 });
    await setUp(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
      <g id="left"><rect x="-8" y="-4" width="10" height="8" fill="#ff0000"/></g>
      <g id="right"><rect x="-2" y="-2" width="10" height="8" fill="#00ff00"/></g>
    </svg>`);
    await click('left', '.outlineOn');
    await generate();
    await harness.page.locator('.sc-overlap').waitFor();
    const whole = () => harness.page.evaluate(() => {
      const list = document.getElementById('statusList')!.getBoundingClientRect();
      return ['.sc-overlap', '.sc-outline'].map((selector) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return box.height > 0 && box.top >= list.top - 1 && box.bottom <= list.bottom + 1;
      });
    });
    await expect.poll(whole).toEqual([true, true]);
  }, 240_000);

  for (const width of [390, 599]) for (const banner of ['open', 'closed']) {
    it(`keeps the overlap warning and the outline reason readable on a ${width} px phone with the banner ${banner}`, async () => {
      const { page } = harness;
      await page.setViewportSize({ width, height: 844 });
      await page.reload();
      await page.locator('#viewport-notice').waitFor();
      if (banner === 'closed') await page.click('#viewport-notice button');
      const view = (await page.locator('#view').boundingBox())!;
      await setUp(logoSvg, [view.x + view.width / 2, view.y + view.height * .6]);
      await click('Logo background', '.outlineOn');

      /** How much of each text is on screen: all of it, its first line at least, or none. */
      const shown = () => page.evaluate(() => {
        const list = document.getElementById('statusList')!.getBoundingClientRect();
        return ['.sc-overlap', '.sc-outline'].map((selector) => {
          const text = document.querySelector(`${selector} .sc-text`)!;
          const { top, bottom, height } = text.getBoundingClientRect();
          const line = parseFloat(getComputedStyle(text).lineHeight);
          if (!height || top < list.top - 1 || top + line > list.bottom + 1) return 'none';
          return bottom <= list.bottom + 1 && text.scrollHeight <= text.clientHeight + 1 ? 'all' : 'first line';
        });
      });
      const toggle = page.locator('#statusToggle');

      await generate();
      await page.locator('.sc-overlap').filter({ hasText: 'Logo lettering prints over Face 1: Logo background' }).waitFor();
      await expect.poll(shown, { message: 'after Generate' }).toEqual(['all', 'all']);
      expect(await page.locator('.sc-transient').isVisible()).toBe(true);
      await exportNames();
      await page.locator('.sc-transient').filter({ hasText: 'Exported' }).waitFor();
      await expect.poll(shown, { message: 'after Export' }).toEqual(['all', 'all']);
      await page.locator('.sc-transient').waitFor({ state: 'detached' });
      await expect.poll(shown, { message: 'once the success has gone' }).toEqual(['all', 'all']);

      // A failed import comes on top. How much is left for the two depends on the font,
      // here and below.
      await harness.upload('#svg', 'broken.svg', 'not SVG');
      await page.locator('.sc-error').waitFor();
      await expect.poll(async () => (await shown()).includes('none'), { message: 'with an error' }).toBe(false);
      await page.click('.sc-dismiss');

      // Another warning gives way to them, and the button counts it.
      await editNumber(page.locator('#depth'), '-11');
      await generate();
      await page.locator('.sc-wall').first().waitFor({ state: 'attached' });
      await expect.poll(async () => (await shown()).includes('none'), { message: 'beside a wall warning' }).toBe(false);
      expect(await page.locator('.sc-wall:visible').count()).toBe(0);
      expect(await toggle.innerText()).toMatch(/ hidden — Show all$/);

      // A shorter phone has no room for both, so each keeps its start.
      await page.setViewportSize({ width, height: 667 });
      await page.locator('.sc-transient').waitFor({ state: 'detached' });
      await expect.poll(async () => (await shown()).includes('none'), { message: '667 high' }).toBe(false);
      await showAllOnto('wall');
      for (const [i, selector] of ['.sc-overlap', '.sc-outline'].entries()) {
        await page.locator(selector).evaluate((item) => item.scrollIntoView({ block: 'end' }));
        expect((await shown())[i], selector).toBe('all');
      }
    }, 240_000);
  }

  it('opens Show all on the wall warning, not the trim report made after it (#169)', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 390, height: 667 });
    await page.reload();
    await page.locator('#viewport-notice').waitFor();
    const view = (await page.locator('#view').boundingBox())!;
    await setUp(logoSvg, [view.x + view.width / 2, view.y + view.height * .6]);
    await click('Logo background', '.outlineOn');
    // Too deep before the first Generate, so the wall warnings are there before any trim report.
    await editNumber(page.locator('#depth'), '-11');
    await page.locator('.sc-wall').first().waitFor({ state: 'attached' });
    const trims = page.locator('#statusRisks [data-kind="other"]');
    expect(await trims.count()).toBe(0);
    await generate();
    await trims.first().waitFor({ state: 'attached' });
    await page.locator('.sc-overlap').waitFor({ state: 'attached' });
    // With Latest export along the bottom.
    await exportNames();
    await page.locator('.sc-transient').filter({ hasText: 'Exported' }).waitFor();
    await page.locator('.sc-transient').waitFor({ state: 'detached' });
    await showAllOnto('wall');
  }, 240_000);

  it('counts the stale notice that an edit leaves below the list', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 900 });
    await setUp(logoSvg);
    await click('Logo background', '.outlineOn');
    await generate();
    await page.locator('.sc-overlap').waitFor();
    await editNumber(page.locator('#x'), '1');
    await page.locator('.sc-stale').waitFor({ state: 'attached' });
    const toggle = page.locator('#statusToggle');
    await expect.poll(() => toggle.innerText()).toBe('3 notices: 1 stale · 2 risks · 1 hidden — Show all');

    for (const [width, height] of [[1440, 900], [1280, 900], [1280, 720], [1024, 768], [600, 844], [390, 844]]) {
      await page.setViewportSize({ width, height });
      // Every notice out of view is counted, or named where it is one of the two.
      await expect.poll(() => page.evaluate(() => {
        const bottom = document.getElementById('statusList')!.getBoundingClientRect().bottom;
        const out = [...document.querySelectorAll<HTMLElement>('#statusRisks .sc-item')]
          .filter((item) => item.offsetParent === null || item.getBoundingClientRect().top >= bottom);
        const label = document.getElementById('statusToggle')!;
        if (!out.length || label.offsetParent === null) return false;
        return out.every((item) => item.dataset.kind === 'stale') ? label.innerText.includes(` ${out.length} hidden — Show all`) : label.innerText.startsWith('Check ');
      }), { message: `${width}×${height}` }).toBe(true);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await toggle.click();
    await page.locator('.sc-stale').evaluate((item) => item.scrollIntoView({ block: 'end' }));
    expect(await toggle.innerText()).toMatch(/— Show less$/);
  }, 240_000);

  for (const [width, height, banner] of [
    [390, 667, 'open'], [390, 667, 'closed'], [599, 667, 'open'], [599, 667, 'closed'],
    [600, 844, 'open'], [600, 844, 'closed'], [1024, 768, 'no'],
  ] as const) {
    it(`keeps a failed import in reach after an edit at ${width}×${height} with ${banner === 'no' ? 'no banner' : `the banner ${banner}`}`, async () => {
      const { page } = harness;
      await page.setViewportSize({ width, height });
      await page.reload();
      if (banner !== 'no') await page.locator('#viewport-notice').waitFor();
      if (banner === 'closed') await page.click('#viewport-notice button');
      const view = (await page.locator('#view').boundingBox())!;
      await setUp(logoSvg, [view.x + view.width / 2, view.y + view.height * .6]);
      await click('Logo background', '.outlineOn');
      await generate();
      await page.locator('.sc-overlap').waitFor({ state: 'attached' });
      await exportNames();
      await page.locator('.sc-transient').filter({ hasText: 'Exported' }).waitFor();
      await page.locator('.sc-transient').waitFor({ state: 'detached' });
      await editNumber(page.locator('#x'), '1');
      await page.locator('.sc-stale').waitFor({ state: 'attached' });
      await harness.upload('#svg', 'broken.svg', 'not SVG');
      await page.locator('.sc-error').waitFor({ state: 'attached' });

      const toggle = page.locator('#statusToggle');
      const error = () => page.evaluate(() => {
        const list = document.getElementById('statusList')!.getBoundingClientRect();
        const { top, bottom, height } = document.querySelector('.sc-error .sc-text')!.getBoundingClientRect();
        return height > 0 && top >= list.top - 1 && bottom <= list.bottom + 1;
      });
      // Readable, or named on the button.
      await expect.poll(async () => await error() || /^Check error\b/.test(await toggle.innerText())).toBe(true);
      if (width >= 600) expect(await error()).toBe(true);
      const button = (await toggle.boundingBox())!, results = (await page.locator('#statusDone').boundingBox())!;
      expect(button.y + button.height).toBeLessThanOrEqual(results.y);
      // A plain click fails where something covers the button.
      await toggle.click();
      expect(await toggle.innerText()).toMatch(/— Show less$/);
      await page.locator('.sc-error .sc-text').scrollIntoViewIfNeeded();
      await toggle.click();
      expect(await toggle.innerText()).toMatch(/— Show all$/);
    }, 240_000);
  }

  it('refuses a cluster whose groups disagree, then builds the band once they match', async () => {
    await setUp();
    await click('left', '.outlineOn');
    const refused = await generate();
    expect(refused).toMatch(/left has a 0\.4 mm outline but right has none/);
    // Its own notice, whole: the two-line success used to cut the reason off.
    const reason = harness.page.locator('.sc-outline .sc-text');
    expect(await reason.innerText()).toMatch(/^Outline: .*both are one shape, so the outlines must match\.$/);
    expect(await reason.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    expect(await harness.text('.sc-transient')).not.toContain('Outline');
    expect(await exportNames()).toEqual(['Model', 'Face 1: left', 'Face 1: right', 'Face 1: mark']);

    await click('right', '.outlineOn');
    expect(await reason.innerText()).toMatch(/^Previous generate: Outline: /);
    const built = await generate();
    expect(built).not.toMatch(/has none/);
    expect(await reason.count()).toBe(0);
    // The shared band follows the first group of its shape, whatever slot it prints on.
    expect(built).toMatch(/Generated 4 bod/);
    expect(await exportNames()).toEqual(['Model', 'Face 1: left', 'Face 1: left outline', 'Face 1: right', 'Face 1: mark']);
    await change('right', '.outlineSlot', '2');
    // The refusal names what each border prints in, as their swatches show.
    expect(await generate()).toContain('left has outline colour #ffffff but right has #ff0000');
    expect(await exportNames()).toEqual(['Model', 'Face 1: left', 'Face 1: right', 'Face 1: mark']);
    await change('left', '.outlineSlot', '2');
    expect(await generate()).toMatch(/Generated 4 bod/);
    expect(await exportNames()).toEqual(['Model', 'Face 1: left', 'Face 1: left outline', 'Face 1: right', 'Face 1: mark']);
  }, 240_000);

  it('refuses by name when only a later group of the shape is outlined (#146)', async () => {
    await setUp();
    await click('right', '.outlineOn');
    const refused = await generate();
    expect(refused).not.toMatch(/TypeError/);
    expect(refused).toMatch(/right has a 0\.4 mm outline but left has none/);
    expect(await exportNames()).toEqual(['Model', 'Face 1: left', 'Face 1: right', 'Face 1: mark']);
  }, 240_000);

  it('keeps a width in millimetres: a rejected edit changes nothing', async () => {
    await setUp();
    await click('left', '.outlineOn');
    await type('left', '.outlineWidth', '');
    expect((await outlineOf('left')).width).toBe('');
    await change('left', '.outlineWidth', 'abc');
    // The box re-reads from state, so a rejected edit cannot leave a lie behind.
    expect((await outlineOf('left')).width).toBe('0.4');
    await type('left', '.outlineWidth', '0.25');
    await waitStatus(/outline 0\.25 mm/);
    expect((await outlineOf('left')).summary).toMatch(/outline 0\.25 mm/);
  }, 240_000);

  it('survives a save and reopen with its edges, colour and material', async () => {
    await setUp();
    await click('left', '.outlineOn');
    await click('right', '.outlineOn');
    await change('left', '.outlineEdges', 'inner');
    await change('right', '.outlineEdges', 'inner');
    await change('left', '.outlineColor', '#e8e8e8');
    await change('right', '.outlineColor', '#e8e8e8');
    await change('left', '.outlineMaterial', 'White base');
    await change('right', '.outlineMaterial', 'White base');

    const download = harness.page.waitForEvent('download');
    await harness.page.evaluate(() => window.inlayr.save());
    const savedPath = await (await download).path();
    expect(savedPath).toBeTruthy();
    await harness.upload('#projectFile', 'job.inlayr', await readFile(savedPath));
    await waitStatus(/Opened .*job\.inlayr/);

    const reopened = await outlineOf('left');
    expect(reopened.on).toBe(true);
    expect(reopened.edges).toBe('inner');
    expect(reopened.color).toBe('#e8e8e8');
    expect(reopened.material).toBe('White base');
    expect(reopened.cluster).toMatch(/One shape with right/);
    // And the reopened project generates the band it was saved with.
    expect(await generate()).toMatch(/Generated 4 bod/);
  }, 240_000);

  it('refuses an inner width that would erase the shape, and names it', async () => {
    await setUp();
    // `mark` is 2 mm tall after placement scaling at most, so a wide inner band
    // cannot fit; the edit is refused and the box re-reads the state.
    await click('mark', '.outlineOn');
    await change('mark', '.outlineEdges', 'inner');
    await type('mark', '.outlineWidth', '5');
    await waitStatus(/mark is narrower than 10 mm somewhere; a 5 mm inner outline would erase it\. Not applied\./);
    const state = await outlineOf('mark');
    expect(state.summary).toMatch(/outline 0\.4 mm/);
    expect(state.summary).not.toMatch(/outline 5 mm/);
  }, 240_000);
});

describe('the default outline preset', () => {
  /** The preference document as stored, or null. */
  const storedPreset = () => harness.page.evaluate(() => {
    const raw = localStorage.getItem('inlayr.preferences');
    return raw === null ? null : (JSON.parse(raw).outlinePreset ?? null);
  });
  const hasUseDefault = (name: string) => harness.page.evaluate((group) => {
    const row = [...document.querySelectorAll<HTMLElement>('#groups fieldset')]
      .find((entry) => entry.querySelector<HTMLInputElement>('.name')!.value === group)!;
    return row.querySelector('.outlineDefault') !== null;
  }, name);

  it('is off by default, and a card offers Use default only once one is set', async () => {
    await setUp();
    expect(await storedPreset()).toBeNull();
    expect(await hasUseDefault('left')).toBe(false);

    await harness.page.evaluate(() => { (document.getElementById('settingsSection') as HTMLDetailsElement).open = true; });
    expect(await harness.page.locator('.outlinePreset .hint').innerText()).toBe(
      'These outline settings are a preset. Apply them to a chosen group with Use default.',
    );
    await harness.page.locator('#presetOn').check();
    await harness.page.locator('#presetWidth').fill('0.6');
    await harness.page.locator('#presetWidth').dispatchEvent('change');
    await harness.page.locator('#presetEdges').selectOption('both');
    expect(await storedPreset()).toEqual({ width: 0.6, color: '#ffffff', edges: 'both' });
    // Setting the preset changed no group: it is a template, never applied alone.
    for (const name of ['left', 'right', 'mark']) expect((await outlineOf(name)).on).toBe(false);
    expect(await hasUseDefault('left')).toBe(true);
  }, 240_000);

  it('Use default applies it to that group only, and opening a project applies it to nothing', async () => {
    await setUp();
    // Save the project before any preset or outline exists.
    const download = harness.page.waitForEvent('download');
    await harness.page.evaluate(() => window.inlayr.save());
    const savedPath = await (await download).path();

    await harness.page.evaluate(() => { (document.getElementById('settingsSection') as HTMLDetailsElement).open = true; });
    await harness.page.locator('#presetOn').check();
    await harness.page.locator('#presetEdges').selectOption('inner');

    await click('left', '.outlineDefault');
    await waitStatus(/left \+ right: outline 0\.4 mm inward, inner edge \(one shape\)\./);
    const left = await outlineOf('left');
    expect(left.on).toBe(true);
    expect(left.edges).toBe('inner');
    expect((await outlineOf('right')).on).toBe(false);
    expect((await outlineOf('mark')).on).toBe(false);

    // Reopening the earlier project: the preset is on this device, but the file
    // asks for no outline, and nothing applies it.
    const [prompt] = await Promise.all([
      harness.page.waitForEvent('dialog').then(async (dialog) => { await dialog.accept(); return dialog; }),
      harness.upload('#projectFile', 'job.inlayr', await readFile(savedPath)),
    ]);
    expect(prompt.type()).toBe('confirm');
    expect(prompt.message()).toMatch(/discard unsaved changes and open this project/i);
    await waitStatus(/Opened .*job\.inlayr/);
    for (const name of ['left', 'right', 'mark']) expect((await outlineOf(name)).on).toBe(false);
    expect(await storedPreset()).toEqual({ width: 0.4, color: '#ffffff', edges: 'inner' });
  }, 240_000);
});
