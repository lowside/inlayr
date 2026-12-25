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
    (n) => document.getElementById('statusItems')!.innerText!.includes(n),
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

  it('loads a model, picks the top face, and loads the lockup as one group per fill', async () => {
    const { page } = harness;
    await loadFromHelp();

    // Model loaded → modelLoaded shows file name.
    expect(await page.locator('#modelLoaded').innerText()).toContain('example-slab.stl');
    // A face was added.
    const faces = await page.evaluate(() => window.inlayr.faces());
    expect(faces.length).toBeGreaterThan(0);
    // The lockup imports as one group per fill colour.
    expect(faces[0]!.groups).toEqual(['cube-top', 'cube-left', 'cube-right', 'inlay-top', 'inlay-side', 'wordmark']);
  });

  it('places every group at the default depth and fills most of the face', async () => {
    const { page } = harness;
    await loadFromHelp();
    const face = (await page.evaluate(() => window.inlayr.faces()))[0]!;
    const depths = await page.evaluate(
      (id) => window.inlayr.faces()[0]!.groups.map((name) => window.inlayr.groupDepth(id, name)),
      face.id,
    );
    expect(depths).toEqual([-0.5, -0.5, -0.5, -0.5, -0.5, -0.5]);
    // The lockup is 2.9:1 on a 60x25 mm slab; fitting its box must not leave it
    // at the ~half-width the face-radius fit gives.
    const bounds = await page.evaluate(() => window.inlayr.handles());
    const width = bounds!.corners[1]![0] - bounds!.corners[0]![0];
    expect(width).toBeGreaterThan(60 * 0.8);
  });

  it('leaves the app ready to generate (handles visible)', async () => {
    await loadFromHelp();
    // Handles appear when artwork is placed on a face.
    await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
    expect(await harness.page.evaluate(() => window.inlayr.handles())).not.toBeNull();
  });

  it('generates all six example bodies', async () => {
    await loadFromHelp();
    await harness.page.locator('#generate').click();
    await waitStatus('Generated 6 bodies');
    expect(await harness.page.locator('#export3mf').isEnabled()).toBe(true);
    expect(harness.failures).toHaveLength(0);
  });

  it('reports no failures during load', async () => {
    await loadFromHelp();
    expect(harness.failures).toHaveLength(0);
  });

  it('finding 11 — slot-count over-limit is a persistent risk notice, not in the generated message', async () => {
    await loadFromHelp();
    const { page } = harness;
    await page.click('#generate');
    await waitStatus('Generated');
    // Must NOT be in the short-lived transient "Generated..." message
    const transient = page.locator('.sc-transient');
    await transient.waitFor({ timeout: 60_000 });
    expect(await transient.innerText()).not.toMatch(/slots/);
    // Must appear as a persistent wall-risk notice
    const slotNotice = page.locator('.sc-wall').filter({ hasText: /slots/ });
    await slotNotice.waitFor({ timeout: 5_000 });
    expect(await slotNotice.innerText()).toContain('slots');
    // Persists after the transient expires (> 6 s)
    await page.waitForTimeout(7_000);
    expect(await slotNotice.count()).toBeGreaterThan(0);
    expect(await slotNotice.innerText()).toContain('slots');
  }, 180_000);

  it('the How to use block has no example trigger', async () => {
    const { page } = harness;
    await page.locator('#howToUse > summary').click();
    expect(await page.locator('#howToUse .example-btn-inline').count()).toBe(0);
  });
});
