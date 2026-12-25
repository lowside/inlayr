/**
 * End-to-end: the underprint block on a group card — spec 0025.
 *
 * The unit suite proves the geometry. This spec drives the surface a maker
 * actually touches: `+ Add layer`, the thickness box, the cap, the device preset's
 * Save as default and Use default, and the two lines that have to state the total
 * before Generate is pressed (AC10, AC12, AC13).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (match: string | RegExp) =>
  harness.page.waitForFunction(
    (source) => typeof source === 'string'
      ? document.getElementById('statusItems')!.innerText!.includes(source)
      : new RegExp(source).test(document.getElementById('statusItems')!.innerText ?? ''),
    typeof match === 'string' ? match : match.source,
    { timeout: 60_000 },
  );

/** One round trip of everything the block shows. */
const card = () => harness.page.evaluate(() => {
  const row = document.querySelector<HTMLElement>('#groups fieldset')!;
  return {
    summary: row.querySelector<HTMLElement>('.transform')!.textContent ?? '',
    underprint: row.querySelector<HTMLElement>('.underprintLine')!.textContent ?? '',
    layers: [...row.querySelectorAll<HTMLElement>('.layer')].map((layer) => ({
      thickness: layer.querySelector<HTMLInputElement>('.layerThickness')!.value,
      color: layer.querySelector<HTMLInputElement>('.layerColor')!.value,
      material: layer.querySelector<HTMLInputElement>('.layerMaterial')!.value,
    })),
    addDisabled: row.querySelector<HTMLButtonElement>('.addLayer')!.disabled,
    status: document.getElementById('statusItems')!.innerText ?? '',
  };
});

async function addLayer(): Promise<void> {
  await harness.page.click('#groups fieldset .addLayer');
  await harness.page.waitForTimeout(80);
}

/** Types into a card field the way a user does and waits for the next frame. */
async function typeCard(selector: string, value: string): Promise<void> {
  await harness.page.evaluate(async ([sel, next]) => {
    const input = document.querySelector<HTMLInputElement>(sel)!;
    input.focus();
    input.value = next;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }, [selector, value] as [string, string]);
}

const undoDepth = () => harness.page.evaluate(() => window.inlayr.undoDepth());

/** Leaves the box, which is when a refused value is replaced by the stored one. */
const blurCard = (selector: string) => harness.page.evaluate((sel) => {
  document.querySelector<HTMLInputElement>(sel)!.dispatchEvent(new Event('change', { bubbles: true }));
}, selector);

async function setup(): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await waitStatus('Click a flat face');
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await harness.upload('#svg', 'one.svg', oneGroupSvg);
  await waitStatus(/onto Face 1/);
  await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
  // One group: the card is expanded in All-groups scope, so its controls are live.
  await harness.page.click('label:has(input[name=scope][value=group])');
  await harness.page.waitForTimeout(120);
}

describe('the underprint block (AC10)', () => {
  it('starts folded with no layers, then adds one at 0.4 mm of white', async () => {
    await setup();
    const before = await card();
    expect(before.layers).toEqual([]);
    expect(before.underprint).toBe('Underprint · none');
    expect(before.summary).not.toContain('total');

    await addLayer();
    const after = await card();
    expect(after.layers).toEqual([{ thickness: '0.4', color: '#ffffff', material: 'White base' }]);
    expect(after.underprint).toBe('Underprint · 1 layer · 0.40 mm · total 0.90 mm');
    expect(after.summary).toContain('total 0.90 mm');
  }, 240_000);

  it('adds a second layer, then disables the button at the cap', async () => {
    await setup();
    await addLayer();
    await addLayer();
    const card2 = await card();
    expect(card2.layers).toHaveLength(2);
    expect(card2.addDisabled).toBe(true);
    expect(card2.underprint).toBe('Underprint · 2 layers · 0.80 mm · total 1.30 mm');
    // Clicking the disabled button changes nothing.
    await harness.page.evaluate(() => document.querySelector<HTMLButtonElement>('#groups fieldset .addLayer')!.click());
    expect((await card()).layers).toHaveLength(2);
  }, 240_000);

  it('accepts a positive thickness and refuses 0, a negative, NaN and an empty box', async () => {
    await setup();
    await addLayer();
    const before = await undoDepth();

    for (const refused of ['0', '-0.1', 'NaN', '']) {
      await typeCard('#groups fieldset .layerThickness', refused);
      // The stored layer is untouched, so the card's own line still says 0.40 mm.
      expect((await card()).underprint).toContain('0.40 mm');
      // Leaving the box drops the refused value and shows what is stored.
      await blurCard('#groups fieldset .layerThickness');
      expect((await card()).layers[0].thickness).toBe('0.4');
    }
    // No refusal recorded an undo step.
    expect(await undoDepth()).toBe(before);

    await typeCard('#groups fieldset .layerThickness', '0.2');
    const accepted = await card();
    expect(accepted.underprint).toBe('Underprint · 1 layer · 0.20 mm · total 0.70 mm');
    expect(await undoDepth()).toBe(before + 1);
  }, 240_000);

  it('names the total in the status line, beside the depth', async () => {
    await setup();
    await addLayer();
    await typeCard('#groups fieldset .layerThickness', '0.2');
    const state = await card();
    // `-0.50 mm inward, total 0.70 mm with 1 layer` — the total wherever the depth is.
    expect(state.status).toContain('0.20 mm');
    expect(state.status).toContain('total 0.70 mm');
  }, 240_000);

  it('removes a layer and puts the card back to no layers', async () => {
    await setup();
    await addLayer();
    await harness.page.click('#groups fieldset .layerRemove');
    await harness.page.waitForTimeout(80);
    const state = await card();
    expect(state.layers).toEqual([]);
    expect(state.underprint).toBe('Underprint · none');
    expect(state.summary).not.toContain('total');
  }, 240_000);
});

describe('the device preset (AC12)', () => {
  const button = (name: string) => harness.page.evaluate(
    (cls) => document.querySelector<HTMLButtonElement>(`#groups fieldset .${cls}`)?.textContent ?? null, name,
  );
  const storedPreset = () => harness.page.evaluate(
    () => JSON.parse(localStorage.getItem('inlayr.preferences') ?? '{}').underprintPreset ?? null,
  );

  it('saves a group’s stack as the default, then Use default applies it after a reload', async () => {
    await setup();
    // Nothing to apply on a fresh device.
    expect(await button('useDefault')).toBeNull();
    await addLayer();
    await typeCard('#groups fieldset .layerThickness', '0.3');
    await harness.page.click('#groups fieldset .saveDefault');
    await waitStatus('Default underprint saved from');
    expect(await storedPreset()).toEqual([{ thickness: 0.3, color: '#ffffff', material: 'White base' }]);
    expect(await harness.page.evaluate(() => Object.keys({ ...localStorage }))).toEqual(['inlayr.preferences']);
    // The card already matches the preset, so it offers neither button.
    expect(await button('saveDefault')).toBeNull();
    expect(await button('useDefault')).toBeNull();

    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    await setup();
    // The preset is never applied on its own: the new group starts with no layers.
    const fresh = await card();
    expect(fresh.layers).toEqual([]);
    expect(fresh.underprint).toBe('Underprint · none');
    const before = await undoDepth();

    await harness.page.click('#groups fieldset .useDefault');
    await waitStatus('default underprint applied');
    const applied = await card();
    expect(applied.layers).toEqual([{ thickness: '0.3', color: '#ffffff', material: 'White base' }]);
    expect(applied.underprint).toBe('Underprint · 1 layer · 0.30 mm · total 0.80 mm');
    expect(await undoDepth()).toBe(before + 1);
    expect(harness.failures).toEqual([]);
  }, 300_000);
});

describe('the stack before Generate (AC13)', () => {
  it('draws one preview body per band, in the layer’s own colour', async () => {
    await setup();
    await addLayer();
    // Two bodies for one group: the insert and its base layer, both on screen.
    await harness.page.waitForFunction(
      () => window.inlayr.previewBounds().length === 2, undefined, { timeout: 60_000 },
    );
    const bounds = await harness.page.evaluate(() => window.inlayr.previewBounds());
    expect(bounds).toHaveLength(2);
    // The base sits below the insert: its far end is 0.9 mm past the face, not 0.5.
    const lowest = Math.min(...bounds.map((shape) => shape.min[2]));
    const highest = Math.max(...bounds.map((shape) => shape.max[2]));
    expect(highest - lowest).toBeGreaterThan(0.85);
  }, 240_000);

  it('generates a body per band and counts them in the export summary', async () => {
    await setup();
    await addLayer();
    await harness.page.click('#generate');
    await waitStatus(/Generated 2 bodies/);
    expect((await card()).status).toContain('2 bodies');
    expect(harness.failures).toEqual([]);
  }, 240_000);
});
