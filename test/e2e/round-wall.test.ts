/** End-to-end: artwork that follows a round wall (spec 0047), from the click to the reopened project. */

import { readFile } from 'node:fs/promises';
import createManifold, { type Manifold, type ManifoldToplevel } from 'manifold-3d';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signedVolume } from '../../src/core/mesh';
import { parse3mf } from '../../src/core/threemf';
import { boxStl, oneGroupSvg } from './fixtures';
import { editNumber, openSection, startHarness, type Harness } from './harness';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string) => harness.page.locator('.sc-transient').filter({ hasText: text }).waitFor({ timeout: 30_000 });
const follow = () => harness.page.getByRole('checkbox', { name: 'Follow the surface' });
const bounds = () => harness.page.evaluate(() => window.inlayr.previewBounds());

async function stl(build: (m: ManifoldToplevel) => Manifold): Promise<Uint8Array> {
  const m = await createManifold(); m.setup();
  const { vertProperties, triVerts, numProp } = build(m).getMesh();
  return stlBytes(vertProperties, triVerts, numProp);
}

function stlBytes(p: ArrayLike<number>, t: Uint32Array, numProp = 3): Uint8Array {
  const view = new DataView(new ArrayBuffer(84 + t.length / 3 * 50));
  view.setUint32(80, t.length / 3, true);
  t.forEach((vertex, i) => [0, 1, 2].forEach((k) => view.setFloat32(84 + Math.floor(i / 3) * 50 + 12 + i % 3 * 12 + k * 4, p[vertex * numProp + k], true)));
  return new Uint8Array(view.buffer);
}

/** A 24-sided tube, 20 mm in radius and 40 mm high with 3 mm of wall. One facet faces the front. */
const tubeStl = () => stl((m) => m.Manifold.cylinder(40, 20, 20, 24).subtract(m.Manifold.cylinder(40, 17, 17, 24)).rotate([0, 0, 7.5]));

/**
 * A 48-sided cup, 20 mm in radius and 60 mm high, with an 8 mm hole drilled after it was
 * meshed, 15 mm up and 37 degrees round to the right. The wall found from the front leaves
 * out a strip from the hole to the rim, where the cup is whole.
 */
const drilledCupStl = () => stl((m) => m.Manifold.cylinder(60, 20, 20, 48)
  .subtract(m.Manifold.cylinder(60, 17, 17, 48).translate([0, 0, 3]))
  .subtract(m.Manifold.cylinder(40, 4, 4, 48).rotate([90, 0, 37]).translate([0, 0, 15])));

/** A bar 40 mm in radius and 100 mm high, whose round wall is 100,000 triangles. One of its 100 facets faces the front. */
function largeBarStl(): Uint8Array {
  const facets = 100, rows = 500, points: number[] = [], triangles: number[] = [];
  for (let row = 0; row <= rows; row++) for (let i = 0; i < facets; i++) {
    const a = 2 * Math.PI * (i + 0.5) / facets;
    points.push(40 * Math.cos(a), 40 * Math.sin(a), row * 100 / rows);
  }
  for (let row = 0; row < rows; row++) for (let i = 0; i < facets; i++) {
    const a = row * facets + i, b = row * facets + (i + 1) % facets;
    triangles.push(a, b, b + facets, a, b + facets, a + facets);
  }
  const bottom = points.length / 3, top = rows * facets;
  points.push(0, 0, 0, 0, 0, 100);
  for (let i = 0; i < facets; i++) triangles.push(bottom, (i + 1) % facets, i, bottom + 1, top + i, top + (i + 1) % facets);
  return stlBytes(points, Uint32Array.from(triangles));
}

/** Puts a 27 mm plate called Logo on the front of the drilled cup, over the middle of its height, following the wall. */
async function plateOnDrilledCup(x: number, y: number): Promise<void> {
  const { page } = harness;
  await harness.upload('#model', 'cup.stl', await drilledCupStl());
  await waitStatus('Click a flat face');
  await page.evaluate(() => window.inlayr.setView('front'));
  await page.waitForTimeout(500);
  const box = await page.evaluate(() => window.inlayr.modelScreenBox()!);
  // An edge of the cup is at the very front; this is the middle of the facet to its left.
  await page.mouse.click(box.x + box.width * (0.5 - 1.3 / 40), box.y + box.height / 2);
  // The full size, although a strip is missing.
  await waitStatus('on a round wall, 126 × 60 mm');
  await harness.upload('#svg', 'logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><g id="Logo"><rect width="12" height="12" fill="#c00"/></g></svg>');
  await waitStatus('onto Face 1');
  await editNumber(page.locator('#x'), String(x));
  await editNumber(page.locator('#y'), String(y));
  await follow().check();
  await waitStatus('following the surface');
}

async function clickMiddle(): Promise<void> {
  const box = await harness.page.evaluate(() => window.inlayr.modelScreenBox()!);
  await harness.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Loads a model and clicks the facet that faces the front. */
async function clickFront(name: string, bytes: Uint8Array): Promise<void> {
  const { page } = harness;
  await harness.upload('#model', name, bytes);
  await waitStatus('Click a flat face');
  await page.evaluate(() => window.inlayr.setView('front'));
  await page.waitForTimeout(500);
  await clickMiddle();
}

async function clickWall(): Promise<void> {
  await clickFront('tube.stl', await tubeStl());
  await waitStatus('on a round wall, 125 × 40 mm');
}

async function addArtwork(): Promise<void> {
  await harness.upload('#svg', 'mark.svg', oneGroupSvg);
  await waitStatus('onto Face 1');
  await harness.page.waitForFunction(() => window.inlayr.previewBounds().length > 0);
}

/** How far the preview reaches from front to back; straight artwork is a slab. */
const thickness = async () => { const [body] = await bounds(); return body ? body.max[1] - body.min[1] : 0; };

async function exported(): Promise<Uint8Array> {
  const { page } = harness;
  await page.click('#generate');
  await page.waitForFunction(() => window.inlayr.viewMode() === 'result', undefined, { timeout: 60_000 });
  const pending = page.waitForEvent('download');
  await page.click('#export3mf');
  return new Uint8Array(await readFile((await (await pending).path())!));
}

describe('following a round wall (spec 0047)', () => {
  it('takes artwork around the wall in the preview and the 3MF, and reopens the same', async () => {
    const { page } = harness;
    await clickWall();
    await addArtwork();
    expect(await follow().isChecked()).toBe(false);
    const flat = await thickness();

    await follow().check();
    await page.getByRole('button', { name: 'Fit to face', exact: true }).click();
    // 40 mm of a 20 mm radius goes a good way to the side.
    await expect.poll(thickness).toBeGreaterThan(flat + 5);
    const bent = await thickness();

    // While it is dragged it is the straight slab; letting go takes it around again.
    const from = await harness.pointOnFace(0, 0);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 12, from.y, { steps: 4 });
    await expect.poll(thickness).toBeLessThan(flat + 1);
    await page.mouse.move(from.x, from.y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(thickness).toBeCloseTo(bent, 1);

    const bytes = await exported(), [model, insert] = parse3mf(bytes.slice().buffer);
    expect(model!.name).toBe('Model');
    const radii = Array.from({ length: insert!.mesh.vertProperties.length / 3 }, (_, v) => Math.hypot(insert!.mesh.vertProperties[v * 3]!, insert!.mesh.vertProperties[v * 3 + 1]!));
    expect(Math.max(...radii)).toBeLessThan(20.01);
    expect(Math.min(...radii)).toBeGreaterThan(18.5);

    const pending = page.waitForEvent('download');
    await page.evaluate(() => window.inlayr.save());
    const saved = await readFile((await (await pending).path())!, 'utf8');
    expect(JSON.parse(saved).faces[0].groups[0].wrap).toBe(true);
    await page.reload();
    await page.waitForSelector('#view canvas');
    await harness.upload('#projectFile', 'tube.inlayr', saved);
    await waitStatus('tube.inlayr: 1 face');
    await expect.poll(thickness).toBeCloseTo(bent, 1);
    expect(await follow().isChecked()).toBe(true);
    expect(Buffer.from(await exported()).equals(Buffer.from(bytes))).toBe(true);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('undoes the switch, leaves raised artwork straight and warns about a thin wall', async () => {
    const { page } = harness;
    await clickWall();
    await addArtwork();
    await follow().check();
    await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
    await expect.poll(() => follow().isChecked()).toBe(false);
    await follow().check();
    await editNumber(page.locator('#depth'), '-3.5');
    await page.locator('.sc-wall').filter({ hasText: /^Face 1: .+ cuts through the part: 3\.5 mm deep/ }).waitFor();
    await editNumber(page.locator('#depth'), '1');
    await expect.poll(() => follow().isDisabled()).toBe(true);
    await page.getByText('Raised artwork stays straight.').waitFor();
    expect(harness.failures).toEqual([]);
  }, 120_000);

  it('cuts two faces on the wall together, and names which prints on top only where they overlap', async () => {
    const { page } = harness;
    await clickWall();
    // A second facet, 45 degrees round to the right.
    const box = await page.evaluate(() => window.inlayr.modelScreenBox()!);
    await page.mouse.click(box.x + box.width / 2 + box.width / 2 * Math.sin(Math.PI / 4), box.y + box.height / 2);
    await waitStatus('Added Face 2');
    await harness.upload('#svg', 'mark.svg', oneGroupSvg);
    await waitStatus('onto Face 2');
    await follow().check();
    await openSection(page, 'facesSection');
    await page.locator('#faces .face').first().locator('.activate').click();
    await addArtwork();
    await follow().check();
    const volumes = (bytes: Uint8Array) => parse3mf(bytes.slice().buffer).slice(1).map(({ mesh }) => signedVolume(mesh));
    // Discs of 18 mm, 15.7 mm from one facet to the other.
    await editNumber(page.locator('#x'), '-6');
    const apart = volumes(await exported());
    expect(apart[1]).toBeCloseTo(apart[0]!, 0);
    expect(await page.locator('.sc-overlap').count()).toBe(0);

    await editNumber(page.locator('#x'), '5');
    const together = volumes(await exported());
    await page.locator('.sc-overlap').filter({ hasText: 'Face 2: wolf prints over Face 1: wolf where they overlap. Check the shared area in your slicer.' }).waitFor();
    await page.locator('.sc-export-details').filter({ hasText: 'Face 2: wolf prints over Face 1: wolf' }).waitFor({ state: 'attached' });
    expect(together[1]).toBeCloseTo(apart[1]!, 1);
    expect(together[0]).toBeLessThan(apart[0]! - 1);
    expect(together[0]).toBeGreaterThan(apart[0]! / 2);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('warns before Generate that artwork lies over a part of the wall that was not found, until it is moved off', async () => {
    const { page } = harness;
    const trimming = page.locator('.sc-trimming');
    const warning = 'Face 1: Logo reaches past the wall that was found, or into a hole, so that part will not be cut. Check the preview, then move or shrink it.';
    // Its lower edge is 7 mm above the hole, so it lies over the strip alone.
    await plateOnDrilledCup(10, 10);
    await trimming.waitFor();
    expect(await trimming.locator('.sc-text').innerText()).toBe(warning);
    expect(await page.evaluate(() => window.inlayr.viewMode())).toBe('placement');

    // On a phone a second warning folds both behind the button, which names this one.
    await page.setViewportSize({ width: 390, height: 844 });
    await editNumber(page.locator('#depth'), '-3.5');
    await page.locator('.sc-wall').waitFor({ state: 'attached' });
    const toggle = page.locator('#statusToggle');
    await expect.poll(() => toggle.innerText()).toBe('Check trimming · 2 notices — Show all');
    expect(await trimming.isVisible()).toBe(false);
    await toggle.click();
    await trimming.scrollIntoViewIfNeeded();
    const text = (await trimming.locator('.sc-text').boundingBox())!, list = (await page.locator('#statusList').boundingBox())!;
    expect(text.x).toBeGreaterThanOrEqual(list.x);
    expect(text.x + text.width).toBeLessThanOrEqual(list.x + list.width);
    expect(text.height).toBeLessThan(list.height - (await toggle.boundingBox())!.height);
    await toggle.click();
    await page.setViewportSize({ width: 1280, height: 900 });
    await editNumber(page.locator('#depth'), '-0.5');

    await editNumber(page.locator('#x'), '-10');
    await trimming.waitFor({ state: 'detached' });
    await editNumber(page.locator('#x'), '10');
    await trimming.waitFor();
    await page.click('#generate');
    await waitStatus('Partly off the wall that was found, so trimmed: Face 1: Logo.');
    expect(await page.locator('.sc-other').allInnerTexts()).toEqual(['Trimmed to the wall that was found: Face 1: Logo']);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('gives no such warning for artwork on clean wall of the same part', async () => {
    const { page } = harness;
    await plateOnDrilledCup(-10, 10);
    // Another warning from the same check shows that it has run.
    await editNumber(page.locator('#depth'), '-3.5');
    await page.locator('.sc-wall').waitFor();
    expect(await page.locator('.sc-trimming').count()).toBe(0);
    await page.click('#generate');
    await waitStatus('Generated 1 body');
    expect(await page.locator('.sc-transient').innerText()).not.toContain('trimmed');
    expect(await page.locator('.sc-trimming, .sc-other').count()).toBe(0);
    expect(harness.failures).toEqual([]);
  }, 120_000);

  it('says what the switch is doing before it does it', async () => {
    const { page } = harness;
    await clickWall();
    await addArtwork();
    const flat = await thickness();
    await page.evaluate(() => {
      const seen: { text: string; thick: number }[] = [];
      Object.assign(window, { seen });
      const look = () => {
        const text = document.querySelector('.sc-progress')?.textContent, [body] = window.inlayr.previewBounds();
        if (text && seen.at(-1)?.text !== text) seen.push({ text, thick: body!.max[1] - body!.min[1] });
        requestAnimationFrame(look);
      };
      look();
    });
    await follow().check();
    await waitStatus('following the surface');
    const [first] = await page.evaluate(() => (window as unknown as { seen: { text: string; thick: number }[] }).seen);
    expect(first!.text).toContain('Taking the artwork around the wall…');
    expect(first!.thick).toBeCloseTo(flat, 5);
    expect(await page.locator('.sc-progress').count()).toBe(0);
    expect(harness.failures).toEqual([]);
  }, 120_000);

  // Both hold the worker back, so that the message does not depend on how fast the computer is.
  it('says that it is measuring a large wall, until the wall is found', async () => {
    const { page } = harness;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/wall-worker*', async (route) => { await held; await route.continue(); });
    await clickFront('bar.stl', largeBarStl());
    const measuring = page.locator('.sc-progress').filter({ hasText: 'Measuring the wall...' });
    await measuring.getByRole('button', { name: 'Cancel' }).waitFor();
    release();
    await waitStatus('on a round wall, 251 × 100 mm');
    await measuring.waitFor({ state: 'detached' });
    await addArtwork();
    expect(await follow().isVisible()).toBe(true);
    expect(harness.failures).toEqual([]);
  }, 120_000);

  it('can stop measuring a large wall, and measures it on another click', async () => {
    const { page } = harness;
    await page.route('**/wall-worker*', () => {});
    await clickFront('bar.stl', largeBarStl());
    const measuring = page.locator('.sc-progress').filter({ hasText: 'Measuring the wall...' });
    await measuring.getByRole('button', { name: 'Cancel' }).click();
    await waitStatus('Stopped measuring. Artwork on Face 1 goes straight in.');
    await measuring.waitFor({ state: 'detached' });
    await page.unroute('**/wall-worker*');
    await clickMiddle();
    await waitStatus('on a round wall, 251 × 100 mm');
    await measuring.waitFor({ state: 'detached' });
    await addArtwork();
    expect(await follow().isVisible()).toBe(true);
    expect(harness.failures).toEqual([]);
  }, 120_000);

  it('can stop opening a project while its wall is measured, and keeps the current work', async () => {
    const { page } = harness;
    await clickWall();
    await addArtwork();
    await follow().check();
    await waitStatus('following the surface');
    const pending = page.waitForEvent('download');
    await page.evaluate(() => window.inlayr.save());
    const saved = await readFile((await (await pending).path())!, 'utf8');
    await page.reload();
    await page.waitForSelector('#view canvas');
    await harness.upload('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face');
    const width = () => page.evaluate(() => window.inlayr.modelScreenBox()!.width);
    const before = await width();
    // A wall that takes for ever: its worker never arrives.
    await page.route('**/wall-worker*', () => {});
    await harness.upload('#projectFile', 'tube.inlayr', saved);
    const measuring = page.locator('.sc-progress').filter({ hasText: 'Measuring the wall...' });
    await measuring.getByRole('button', { name: 'Cancel' }).click();
    await waitStatus('Cancelled. Your current work is unchanged.');
    expect(await page.locator('.sc-progress').count()).toBe(0);
    expect(await width()).toBeCloseTo(before, 3);
    await page.unroute('**/wall-worker*');
    await harness.upload('#projectFile', 'tube.inlayr', saved);
    await waitStatus('tube.inlayr: 1 face');
    expect(await follow().isChecked()).toBe(true);
    expect(harness.failures).toEqual([]);
  }, 120_000);

  it('offers nothing new on a flat face', async () => {
    const { page } = harness;
    await harness.upload('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face');
    await page.evaluate(() => window.inlayr.setView('top'));
    await page.waitForTimeout(500);
    const box = await page.evaluate(() => window.inlayr.modelScreenBox()!);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 1');
    await addArtwork();
    expect(await follow().isVisible()).toBe(false);
    expect(harness.failures).toEqual([]);
  }, 120_000);

  it('lists the wall for the keyboard, and adds it with Enter', async () => {
    const { page } = harness;
    await harness.upload('#model', 'tube.stl', await tubeStl());
    await waitStatus('Click a flat face');
    await page.getByRole('button', { name: 'Choose a face from a list' }).focus();
    await page.keyboard.press('Enter');
    await page.getByText('1 round wall, at the end of the list.').waitFor({ state: 'attached', timeout: 30_000 });
    await page.keyboard.press('End');
    const chosen = () => page.evaluate(() => (document.getElementById('faceSelect') as HTMLSelectElement).selectedOptions[0]!.text);
    expect(await chosen()).toBe('Round wall 1 · 125 × 40 mm');
    expect(await page.evaluate(() => window.inlayr.listedTriangles()!.length)).toBe(48);
    await page.keyboard.press('Enter');
    await waitStatus('on a round wall, 125 × 40 mm');
    await addArtwork();
    await openSection(page, 'facesSection');
    expect(await follow().isEnabled()).toBe(true);
    expect(harness.failures).toEqual([]);
  }, 120_000);
});
