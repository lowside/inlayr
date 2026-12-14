/**
 * End-to-end: Load example button fetches bundled STL + SVG, runs through the
 * same code path as a user upload, and leaves the app ready to generate.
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

describe('example loader', () => {
  it('shows Load example button in empty state and hides it after loading', async () => {
    const { page } = harness;
    // Button is visible in the empty state.
    await page.waitForSelector('#loadExample:not([hidden])', { timeout: 10_000 });
    expect(await page.locator('#loadExample').isVisible()).toBe(true);

    await page.locator('#loadExample').click();
    await waitStatus('Example loaded');

    // Button hides once a model is loaded (waitForSelector defaults to "visible").
    await page.waitForFunction(
      () => (document.getElementById('loadExample') as HTMLButtonElement).hidden,
      undefined,
      { timeout: 10_000 },
    );
  });

  it('loads a model, picks the top face, and loads artwork', async () => {
    const { page } = harness;
    await page.locator('#loadExample').click();
    await waitStatus('Example loaded');

    // Model loaded → modelLoaded shows file name.
    expect(await page.locator('#modelLoaded').innerText()).toContain('example-slab.stl');
    // A face was added.
    const faces = await page.evaluate(() => window.inlayr.faces());
    expect(faces.length).toBeGreaterThan(0);
    // Artwork was loaded (groups from artwork.svg).
    expect(faces[0]!.groups.length).toBeGreaterThan(0);
  });

  it('leaves the app ready to generate (handles visible)', async () => {
    const { page } = harness;
    await page.locator('#loadExample').click();
    await waitStatus('Example loaded');
    // Handles appear when artwork is placed on a face.
    await page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
    expect(await page.evaluate(() => window.inlayr.handles())).not.toBeNull();
  });

  it('reports no failures during load', async () => {
    const { page } = harness;
    await page.locator('#loadExample').click();
    await waitStatus('Example loaded');
    expect(harness.failures).toHaveLength(0);
  });

  it('Help dialog also has a Load example button', async () => {
    const { page } = harness;
    await page.locator('#openHelp').click();
    await page.waitForSelector('#help[open]', { timeout: 5_000 });
    // The help dialog contains an inline example button.
    const helpExampleBtn = page.locator('#help .example-btn-inline').first();
    expect(await helpExampleBtn.isVisible()).toBe(true);
  });
});
