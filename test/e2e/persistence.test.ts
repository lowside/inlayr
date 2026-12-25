/**
 * Save, reopen, regenerate and export — the whole job in one run.
 *
 * The unit tests cover project serialisation and the geometry of a pocket
 * separately. These cover the seam between them: the file the app writes is the
 * one it reads, the bodies that come back are the ones that were there, and the
 * exported archive really contains one body per exported group.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg } from './fixtures';

let harness: Harness;

beforeAll(async () => { harness = await startHarness(); }, 120_000);
afterAll(async () => { await harness?.close(); });

async function waitStatus(match: string | RegExp, timeout = 30_000): Promise<string> {
  const pattern = typeof match === 'string' ? new RegExp(match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : match;
  try {
    await harness.page.waitForFunction(
      (source) => new RegExp(source).test(document.getElementById('statusItems')?.innerText ?? ''),
      pattern.source,
      { timeout },
    );
  } catch (error) {
    // A bare timeout hides which message the app actually reached.
    throw new Error(`Waiting for /${pattern.source}/; status was: ${await harness.text('.sc-transient')}`);
  }
  return harness.text('.sc-transient');
}

async function loadProject(): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await waitStatus(/Loaded .*box\.stl/);
  // Click the middle of the model to pick the top face, as the other e2e specs do;
  // faceScreenPoint needs a face to exist first.
  await harness.page.mouse.click(900, 450);
  await waitStatus(/Added Face 1/);
  await harness.upload('#svg', 'two.svg', twoGroupsSvg);
  await waitStatus(/onto Face 1/);
}

describe('save, reopen and export the same job', () => {
  it('round-trips the project and exports one body per group', async () => {
    await loadProject();

    // Set a depth that only survives if the group records really round-trip.
    await harness.page.evaluate(() => {
      const depth = document.querySelector<HTMLInputElement>('#groups fieldset .depth')!;
      depth.value = '3';
      depth.dispatchEvent(new Event('input', { bubbles: true }));
      depth.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitStatus(/3\.00 mm/);

    await harness.page.click('#generate');
    const generated = await waitStatus(/Generated \d+ bodies/);
    expect(generated).toMatch(/Generated 2 bodies/);

    // Save, reload the page, reopen.
    const download = harness.page.waitForEvent('download');
    await harness.page.evaluate(() => window.inlayr.save());
    const saved = await download;
    const savedPath = await saved.path();
    expect(savedPath).toBeTruthy();

    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    await harness.page.locator('#model').waitFor({ state: 'attached' });

    await harness.upload('#projectFile', 'job.inlayr', await (await import('node:fs/promises')).readFile(savedPath!));
    await waitStatus(/Opened .*job\.inlayr: 1 face, 2 groups/);

    // The group and its depth came back.
    const depths = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLInputElement>('#groups fieldset .depth')].map((input) => input.value));
    expect(depths).toContain('3');

    await harness.page.click('#generate');
    await waitStatus(/Generated \d+ bodies/);

    // The 3MF has the source plus one body per group, and the names say which.
    const zip = harness.page.waitForEvent('download');
    await harness.page.click('#export3mf');
    const file = await zip;
    const bytes = await (await import('node:fs/promises')).readFile(await file.path());
    const files = unzipSync(new Uint8Array(bytes));
    const model = strFromU8(files['3D/3dmodel.model']);
    const names = [...model.matchAll(/<object[^>]*name="([^"]*)"/g)].map((match) => match[1]);
    expect(names.length).toBe(3);
    expect(names.filter((name) => /red|green/i.test(name)).length).toBe(2);
  }, 240_000);
});

describe('a reopened project is editable and exportable again', () => {
  it('keeps the artwork on the face after reopening and can regenerate', async () => {
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    await loadProject();

    await harness.page.click('#generate');
    await waitStatus(/Generated \d+ bodies/);

    const before = await harness.page.evaluate(() => window.inlayr.previewBounds());
    expect(before.length).toBeGreaterThan(0);

    // Reopen the same saved project path, then confirm the preview came back.
    const download = harness.page.waitForEvent('download');
    await harness.page.evaluate(() => window.inlayr.save());
    const savedPath = await (await download).path();
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    await harness.upload('#projectFile', 'again.inlayr', await (await import('node:fs/promises')).readFile(savedPath!));
    await waitStatus(/Opened .*again\.inlayr: 1 face, 2 groups/);
    await harness.page.waitForTimeout(600);

    const after = await harness.page.evaluate(() => window.inlayr.previewBounds());
    expect(after.length).toBe(before.length);
  }, 240_000);

  it('left the console clean', () => {
    expect(harness.failures).toEqual([]);
  });
});
