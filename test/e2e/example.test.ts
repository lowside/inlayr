/**
 * End-to-end: the bundled example fetches the slab STL + SVG, runs through the
 * same code path as a user upload, and leaves the app ready to generate.
 *
 * The trigger lives in the Help dialog and the first-run welcome dialog only;
 * the left control panel has no example button of its own.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (needle: string) =>
  harness.page.waitForFunction(
    (n) => document.getElementById('status')!.textContent!.includes(n),
    needle,
    { timeout: 60_000 },
  );

/** Opens Help and clicks its inline example trigger. */
async function loadFromHelp(): Promise<void> {
  const { page } = harness;
  await page.locator('#openHelp').click();
  await page.waitForSelector('#help[open]', { timeout: 5_000 });
  await page.locator('#helpExample').click();
  await waitStatus('Example loaded');
}

describe('example loader', () => {
  it('is absent from the left panel and present in Help', async () => {
    const { page } = harness;
    // No example trigger anywhere in the sidebar: not the old standalone button
    // and not an inline link in the How-to-use block.
    expect(await page.locator('aside .example-btn, aside .example-btn-inline, #loadExample').count()).toBe(0);

    await page.locator('#openHelp').click();
    await page.waitForSelector('#help[open]', { timeout: 5_000 });
    expect(await page.locator('#helpExample').isVisible()).toBe(true);
  });

  it('loads a model, picks the top face, and loads artwork', async () => {
    const { page } = harness;
    await loadFromHelp();

    // Model loaded → modelLoaded shows file name.
    expect(await page.locator('#modelLoaded').innerText()).toContain('example-slab.stl');
    // A face was added.
    const faces = await page.evaluate(() => window.inlayr.faces());
    expect(faces.length).toBeGreaterThan(0);
    // Artwork was loaded (groups from artwork.svg).
    expect(faces[0]!.groups.length).toBeGreaterThan(0);
  });

  it('leaves the app ready to generate (handles visible)', async () => {
    await loadFromHelp();
    // Handles appear when artwork is placed on a face.
    await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
    expect(await harness.page.evaluate(() => window.inlayr.handles())).not.toBeNull();
  });

  it('reports no failures during load', async () => {
    await loadFromHelp();
    expect(harness.failures).toHaveLength(0);
  });

  it('the How to use block has no example trigger', async () => {
    const { page } = harness;
    await page.locator('#howToUse > summary').click();
    expect(await page.locator('#howToUse .example-btn-inline').count()).toBe(0);
  });
});
