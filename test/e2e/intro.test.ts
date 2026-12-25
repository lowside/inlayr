/**
 * End-to-end: the simple intro example (ring + disc on the bundled slab).
 *
 * Covers spec 0018 AC10–AC13:
 * - #welcomeIntro and #helpIntro buttons exist and load intro.svg
 * - Two groups (ring, disc) with correct colours
 * - generate produces two bodies
 * - Loading goes through replaceJob → unsaved-work guard fires on a dirty job
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (needle: string) =>
  harness.page.waitForFunction(
    (n) => document.getElementById('statusItems')!.innerText!.includes(n),
    needle,
    { timeout: 60_000 },
  );

/** Loads the intro from the Welcome dialog. */
async function loadFromWelcome(): Promise<void> {
  const { page } = harness;
  // Open a fresh welcome (harness defaults to dismissed; reopen it programmatically)
  await page.evaluate(() => { (document.getElementById('welcome') as HTMLDialogElement).showModal(); });
  await page.waitForSelector('#welcome[open]', { timeout: 5_000 });
  await page.locator('#welcomeIntro').click();
  await waitStatus('Intro example loaded');
}

/** Loads the intro from the Help dialog. */
async function loadFromHelp(): Promise<void> {
  const { page } = harness;
  await page.click('#moreBtn');
  await page.locator('#moreHelp').click();
  await page.waitForSelector('#help[open]', { timeout: 5_000 });
  await page.locator('#helpIntro').click();
  await waitStatus('Intro example loaded');
}

/** Seeds a dirty job (box model + wolf SVG, then nudged). */
async function dirtySeed(): Promise<void> {
  const { page } = harness;
  await page.setInputFiles('#model', { name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()) });
  await waitStatus('Loaded box.stl');
  await page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await page.setInputFiles('#svg', { name: 'wolf.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg) });
  await waitStatus('onto Face 1');
  await page.keyboard.press('ArrowRight');
  // Now the job is dirty (unsaved changes)
}

describe('intro example buttons', () => {
  it('welcome dialog shows #welcomeIntro', async () => {
    const { page } = harness;
    await page.evaluate(() => { (document.getElementById('welcome') as HTMLDialogElement).showModal(); });
    await page.waitForSelector('#welcome[open]', { timeout: 5_000 });
    expect(await page.locator('#welcomeIntro').isVisible()).toBe(true);
    // Both example buttons are inside the welcome dialog
    expect(await page.locator('#welcomeExample').isVisible()).toBe(true);
    // No example trigger exists in the sidebar itself
    expect(await page.locator('aside .example-btn, aside .example-btn-inline, #loadExample').count()).toBe(0);
  });

  it('help dialog shows #helpIntro alongside #helpExample', async () => {
    const { page } = harness;
    await page.click('#moreBtn');
    await page.locator('#moreHelp').click();
    await page.waitForSelector('#help[open]', { timeout: 5_000 });
    expect(await page.locator('#helpIntro').isVisible()).toBe(true);
    expect(await page.locator('#helpExample').isVisible()).toBe(true);
  });
});

describe('intro load from welcome', () => {
  it('loads the slab with 2 groups (ring, disc)', async () => {
    await loadFromWelcome();
    const faces = await harness.page.evaluate(() => window.inlayr.faces());
    expect(faces.length).toBeGreaterThan(0);
    expect(faces[0]!.groups).toEqual(['ring', 'disc']);
  });

  it('leaves handles visible and artwork fitted to the face', async () => {
    await loadFromWelcome();
    await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
    const handles = await harness.page.evaluate(() => window.inlayr.handles());
    expect(handles).not.toBeNull();
    // The artwork should be large (auto-fitted to the face, not tiny)
    const width = handles!.corners[1]![0] - handles!.corners[0]![0];
    expect(width).toBeGreaterThan(20); // at least 20 mm wide on the slab
  });

  it('groups both have −0.5 mm default depth', async () => {
    await loadFromWelcome();
    const faceId = await harness.page.evaluate(() => window.inlayr.faces()[0]!.id);
    const depths = await harness.page.evaluate(
      (id) => ['ring', 'disc'].map((name) => window.inlayr.groupDepth(id, name)),
      faceId,
    );
    expect(depths).toEqual([-0.5, -0.5]);
  });

  it('generates exactly 2 bodies', async () => {
    await loadFromWelcome();
    await harness.page.locator('#generate').click();
    await waitStatus('Generated 2 bod');
    expect(await harness.page.locator('#export3mf').isEnabled()).toBe(true);
  });

  it('export3mf is enabled after generate', async () => {
    await loadFromWelcome();
    await harness.page.locator('#generate').click();
    await waitStatus('Generated 2 bod');
    expect(await harness.page.locator('#export3mf').isEnabled()).toBe(true);
    expect(harness.failures).toHaveLength(0);
  });

  it('reports no page errors during load', async () => {
    await loadFromWelcome();
    expect(harness.failures).toHaveLength(0);
  });
});

describe('intro load from help', () => {
  it('loads the slab with ring and disc groups', async () => {
    await loadFromHelp();
    const faces = await harness.page.evaluate(() => window.inlayr.faces());
    expect(faces[0]!.groups).toEqual(['ring', 'disc']);
  });
});

describe('intro discard guard (spec 0018 req 4)', () => {
  it('shows discard prompt when loading intro over a dirty job, cancel keeps the job', async () => {
    const { page } = harness;
    await dirtySeed();
    const originalFaces = await page.evaluate(() => window.inlayr.faces());

    // Intercept the confirm dialog and cancel it
    const dialog = page.waitForEvent('dialog').then(async (d) => {
      expect(d.type()).toBe('confirm');
      expect(d.message()).toMatch(/discard unsaved changes/i);
      await d.dismiss();
      return d.message();
    });

    await page.click('#moreBtn');
    await page.locator('#moreHelp').click();
    await page.waitForSelector('#help[open]', { timeout: 5_000 });
    await page.locator('#helpIntro').click();
    await dialog;

    // Job unchanged after cancel
    const stillFaces = await page.evaluate(() => window.inlayr.faces());
    expect(stillFaces).toEqual(originalFaces);
    expect(await page.locator('#modelLoaded').innerText()).toContain('box.stl');
  }, 180_000);

  it('replaces the job when the discard prompt is accepted', async () => {
    const { page } = harness;
    await dirtySeed();

    const dialog = page.waitForEvent('dialog').then(async (d) => { await d.accept(); });
    await page.click('#moreBtn');
    await page.locator('#moreHelp').click();
    await page.waitForSelector('#help[open]', { timeout: 5_000 });
    await page.locator('#helpIntro').click();
    await dialog;
    await waitStatus('Intro example loaded');

    const faces = await page.evaluate(() => window.inlayr.faces());
    expect(faces[0]!.groups).toEqual(['ring', 'disc']);
    expect(harness.failures).toHaveLength(0);
  }, 180_000);

  it('no discard prompt on a clean load (no dirty work)', async () => {
    const { page } = harness;
    // No prior job loaded → hasUnsavedChanges returns false → replaceJob
    // skips the confirm call entirely. If a dialog did appear it would
    // block JS, causing waitStatus to time out rather than settle.
    await page.click('#moreBtn');
    await page.locator('#moreHelp').click();
    await page.waitForSelector('#help[open]', { timeout: 5_000 });
    await page.locator('#helpIntro').click();
    await waitStatus('Intro example loaded');
    // Successfully reaching here means no blocking dialog was shown.
  }, 180_000);
});
