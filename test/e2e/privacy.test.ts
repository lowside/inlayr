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
    (n) => document.getElementById('statusItems')!.innerText!.includes(n),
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
    for (const fact of [
      'until you close this tab',
      'These settings persist across visits',
      'Cloudflare Web Analytics collects aggregate page-view counts without cookies',
      'Cloudflare Turnstile checks that a person is sending the feedback form',
    ]) {
      expect(body).toContain(fact);
    }
    expect(body).not.toContain('welcomeDismissed');
    expect(body).not.toContain('site key');
    expect(body).toContain('Your files are never uploaded');
    // Spec 0040's draft row: named, bounded, never automatic, and deletable.
    for (const fact of [
      'local database (IndexedDB)',
      '800 ms without edits',
      'may not include your latest edits',
      'never leaves your device',
      'Only the three most recent jobs keep a draft',
      'A draft is never opened on its own',
      'saving the project as a file, discarding the draft',
    ]) {
      expect(body).toContain(fact);
    }
    await harness.page.keyboard.press('Escape');
    expect(await harness.page.locator('#privacy').evaluate((d) => (d as HTMLDialogElement).open)).toBe(false);
  });

  it('offers Copy report when feedback is unavailable', async () => {
    await harness.page.route('**/api/feedback', (route) => route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Feedback is temporarily unavailable' }),
    }));
    await harness.page.locator('#openFeedback').click();
    await harness.page.locator('input[name="category"][value="question"]').check();
    await harness.page.locator('#feedbackMessage').fill('Please help');
    await harness.page.locator('#feedbackSubmit').click();
    await expect.poll(() => harness.text('#feedbackStatus')).toContain('Feedback is temporarily unavailable. Use "Copy report" to save your feedback.');
    expect(await harness.page.locator('#feedbackCopy').isVisible()).toBe(true);
  });

  it('no localStorage or recovery database is written when nothing is edited', async () => {
    // The welcome was closed with Esc above, never with "Do not show this again".
    expect(await harness.page.evaluate(() => localStorage.getItem('inlayr.preferences'))).toBeNull();
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    // A loaded model with nothing changed on it is a clean job, so the debounced
    // draft reader resolves null and no database is created to hold one (spec
    // 0040 AC6). The wait is a negative assertion: it lets the 800 ms debounce run.
    await harness.page.waitForTimeout(1_200);
    expect(await harness.page.evaluate(async () => typeof indexedDB.databases === 'function'
      ? (await indexedDB.databases()).map((entry) => entry.name)
      : [])).not.toContain('inlayr-recovery');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    // Check storage is empty.
    const storageResult = await harness.page.evaluate(() => ({ localStorageLen: localStorage.length }));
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
      preferences: { version: 1, welcomeDismissed: true, units: 'metric', sourceColor: '#aab5c4' },
    });
    // And it stays closed after a reload, with no second key added.
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    expect(await harness.page.evaluate(() => localStorage.length)).toBe(1);
    expect(await harness.page.locator('#welcome').evaluate((d) => (d as HTMLDialogElement).open)).toBe(false);
  });
});
