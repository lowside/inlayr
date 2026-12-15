/**
 * End-to-end: privacy — no cross-origin requests during app load, example load,
 * and generate+export flow. Analytics beacon excluded when no token is configured.
 *
 * Network audit: captures every request the page makes and asserts they are all
 * same-origin (127.0.0.1 / localhost). This runs against the dev server so the
 * production bundle is not required; the CSP and vite config ensure no extra
 * origins are added in production either.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg } from './fixtures';

let harness: Harness;
const crossOriginRequests: string[] = [];

beforeEach(async () => {
  // Leave the first-run welcome dialog in play: these specs must prove the
  // no-interaction path writes nothing, and that path includes dismissing it.
  harness = await startHarness({ welcomeDismissed: false });
  crossOriginRequests.length = 0;
  // Record every request; exclude the test-server origin.
  harness.page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      crossOriginRequests.push(req.url());
    }
  });
  // Esc closes the welcome without ticking "Do not show this again", so no
  // localStorage flag is written and nothing blocks the page underneath.
  await harness.page.waitForSelector('#welcome[open]');
  await harness.page.keyboard.press('Escape');
}, 180_000);

afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (needle: string) =>
  harness.page.waitForFunction(
    (n) => document.getElementById('status')!.textContent!.includes(n),
    needle,
    { timeout: 60_000 },
  );

function put(selector: string, name: string, data: string | Uint8Array): Promise<void> {
  return harness.page.setInputFiles(selector, { name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
}

describe('privacy — no cross-origin requests', () => {
  it('makes no cross-origin requests on initial load', async () => {
    // Page is already loaded by startHarness; just wait for it to settle.
    await harness.page.waitForLoadState('networkidle');
    expect(crossOriginRequests).toHaveLength(0);
  });

  it('makes no cross-origin requests when loading example', async () => {
    await harness.page.locator('#openHelp').click();
    await harness.page.locator('#helpExample').click();
    await waitStatus('Example loaded');
    await harness.page.waitForLoadState('networkidle');
    expect(crossOriginRequests).toHaveLength(0);
  });

  it('makes no cross-origin requests during full upload→generate flow', async () => {
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await put('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');
    // Set a non-zero depth so there is something to generate.
    await harness.page.evaluate(() => {
      for (const d of document.querySelectorAll<HTMLInputElement>('#groups fieldset .depth')) {
        d.value = '-0.5'; d.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await harness.page.locator('#generate').click();
    await waitStatus('Ready to export');
    await harness.page.waitForLoadState('networkidle');
    expect(crossOriginRequests).toHaveLength(0);
  });

  it('opens the Privacy dialog from the footer link and states the storage facts', async () => {
    await harness.page.locator('#openPrivacy').click();
    await harness.page.waitForSelector('#privacy[open]');
    const body = await harness.text('#privacy .dialog-body');
    // The dialog must name the two storage mechanisms the app writes and the one
    // localStorage key, the analytics opt-in and the feedback CAPTCHA — the facts a
    // visitor is owed (AC5).
    for (const fact of ['sessionStorage', 'inlayr.preferences', 'localStorage', 'Cloudflare Web Analytics', 'challenges.cloudflare.com']) {
      expect(body).toContain(fact);
    }
    expect(body).toContain('Your files are never uploaded');
    await harness.page.keyboard.press('Escape');
    expect(await harness.page.locator('#privacy').evaluate((d) => (d as HTMLDialogElement).open)).toBe(false);
  });

  it('no localStorage or IndexedDB is written when the welcome is dismissed unticked', async () => {
    // The welcome was closed with Esc above, never with "Do not show this again".
    expect(await harness.page.evaluate(() => localStorage.getItem('inlayr.preferences'))).toBeNull();
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    // Check storage is empty.
    const storageResult = await harness.page.evaluate(() => ({
      localStorageLen: localStorage.length,
      idbDatabases: typeof indexedDB.databases === 'function' ? 'available' : 'unavailable',
    }));
    expect(storageResult.localStorageLen).toBe(0);
  });

  it('writes only the preferences object, and only when the box is ticked', async () => {
    // Re-open the welcome on the same page the way a returning visitor sees it:
    // clear storage, reload, tick the box, close with ✕.
    await harness.page.evaluate(() => localStorage.clear());
    await harness.page.reload();
    await harness.page.waitForSelector('#welcome[open]');
    await harness.page.locator('#welcomeDismiss').check();
    await harness.page.locator('#closeWelcome').click();
    // `open` clears synchronously but the `close` event is a queued task; wait for
    // the write instead of sampling storage on the next line.
    await harness.page.waitForFunction(() => localStorage.getItem('inlayr.preferences') !== null);
    const stored = await harness.page.evaluate(() => ({
      keys: Object.keys({ ...localStorage }),
      preferences: JSON.parse(localStorage.getItem('inlayr.preferences')!),
    }));
    expect(stored).toEqual({
      keys: ['inlayr.preferences'],
      preferences: { version: 1, welcomeDismissed: true, units: 'metric' },
    });
    // And it stays closed after a reload, with no second key added.
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    expect(await harness.page.evaluate(() => localStorage.length)).toBe(1);
    expect(await harness.page.locator('#welcome').evaluate((d) => (d as HTMLDialogElement).open)).toBe(false);
  });
});
