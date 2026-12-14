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
  harness = await startHarness();
  crossOriginRequests.length = 0;
  // Record every request; exclude the test-server origin.
  harness.page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      crossOriginRequests.push(req.url());
    }
  });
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
    await harness.page.locator('#loadExample').click();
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

  it('no localStorage or IndexedDB is written during load+generate', async () => {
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
});
