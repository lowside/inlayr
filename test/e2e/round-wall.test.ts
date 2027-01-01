/** End-to-end: artwork that follows a round wall (spec 0047), from the click to the reopened project. */

import { readFile } from 'node:fs/promises';
import createManifold from 'manifold-3d';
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

/** A 24-sided tube, 20 mm in radius and 40 mm high with 3 mm of wall. One facet faces the front. */
async function tubeStl(): Promise<Uint8Array> {
  const m = await createManifold(); m.setup();
  const solid = m.Manifold.cylinder(40, 20, 20, 24).subtract(m.Manifold.cylinder(40, 17, 17, 24)).rotate([0, 0, 7.5]);
  const { vertProperties: p, triVerts: t, numProp } = solid.getMesh();
  const view = new DataView(new ArrayBuffer(84 + t.length / 3 * 50));
  view.setUint32(80, t.length / 3, true);
  t.forEach((vertex, i) => [0, 1, 2].forEach((k) => view.setFloat32(84 + Math.floor(i / 3) * 50 + 12 + i % 3 * 12 + k * 4, p[vertex * numProp + k], true)));
  return new Uint8Array(view.buffer);
}

/** Loads the tube and clicks the facet that faces the front. */
async function clickWall(): Promise<void> {
  const { page } = harness;
  await harness.upload('#model', 'tube.stl', await tubeStl());
  await waitStatus('Click a flat face');
  await page.evaluate(() => window.inlayr.setView('front'));
  await page.waitForTimeout(500);
  const box = await page.evaluate(() => window.inlayr.modelScreenBox()!);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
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
