/**
 * End-to-end: the first-run welcome dialog.
 *
 * Covers the whole lifecycle on a real page: it opens when the persistent flag is
 * absent, its buttons hand off to the example loader and the Help dialog, and the
 * "Do not show this again" checkbox alone decides whether the flag survives to
 * the next visit. Esc and ✕ are the two close paths a user has.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

let harness: Harness;
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (needle: string) =>
  harness.page.waitForFunction(
    (n) => document.getElementById('statusItems')!.innerText!.includes(n),
    needle,
    { timeout: 60_000 },
  );

const isOpen = (id: string) =>
  harness.page.locator(`#${id}`).evaluate((d) => (d as HTMLDialogElement).open);

/** Fresh context with no stored flag, welcome open and settled. */
async function freshVisit(): Promise<Harness> {
  const fresh = await startHarness({ welcomeDismissed: false });
  await fresh.page.waitForSelector('#welcome[open]');
  return fresh;
}

/**
 * Resolves once the dialog is closed and its `close` handler has run.
 *
 * A closed `<dialog>` is not visible, so a `:not([open])` selector never settles.
 * `open` clears synchronously in `close()` while the `close` event is dispatched
 * as a queued task, so two animation frames pass before storage is asserted —
 * rendering steps run after queued tasks.
 */
async function waitClosed(id: string): Promise<void> {
  await harness.page.waitForFunction(
    (target) => !(document.getElementById(target) as HTMLDialogElement).open,
    id,
    { timeout: 30_000 },
  );
  await harness.page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

describe('welcome dialog', () => {
  it('opens on a fresh visit with the one-line description, steps, example and dismiss box', async () => {
    harness = await freshVisit();
    expect(await isOpen('welcome')).toBe(true);
    expect(await harness.page.locator('#welcomeExample').isVisible()).toBe(true);
    expect(await harness.page.locator('#welcomeDismiss').isVisible()).toBe(true);
    const body = await harness.text('#welcome .dialog-body');
    // Say what the tool does rather than only greeting.
    expect(body).toContain('exports separate, coloured inlay bodies ready to slice');
    // A three-step TLDR, no more: the dialog stays uncluttered.
    expect(await harness.page.locator('#welcome .welcome-steps li').count()).toBe(3);
    // The example carries its own one-line description.
    expect(body).toContain('the inlayr logo inlay');
    // The repo link belongs in the More drawer only, never here.
    expect(await harness.page.locator('#welcome a').count()).toBe(0);
    // Help is a secondary text link, not a competing button in the action row.
    expect(await harness.page.locator('#welcomeHelp').evaluate((el) => el.className)).toBe('link-button');
  });

  it('does not open when the persistent flag is present', async () => {
    harness = await startHarness();
    await harness.page.waitForLoadState('networkidle');
    expect(await isOpen('welcome')).toBe(false);
  });

  it('honours the pre-0022 welcomeDismissed key, without migrating it on load', async () => {
    // A returning visitor from before spec 0022 has only the legacy flag. It keeps
    // the welcome closed, and reading it does not write: the fold into the
    // preferences object happens on the first user write (spec 0022, AC7 — the
    // storage half is test/preferences.test.ts, since no control changes a
    // setting today).
    harness = await startHarness({ welcomeDismissed: false, legacyWelcomeDismissed: true });
    await harness.page.waitForLoadState('networkidle');
    expect(await isOpen('welcome')).toBe(false);
    expect(await harness.page.evaluate(() => ({ ...localStorage }))).toEqual({ welcomeDismissed: '1' });
  });

  it('Esc closes it without writing the flag, so it returns on the next visit', async () => {
    harness = await freshVisit();
    await harness.page.keyboard.press('Escape');
    await waitClosed('welcome');
    expect(await harness.page.evaluate(() => localStorage.length)).toBe(0);
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    expect(await isOpen('welcome')).toBe(true);
  });

  it('✕ closes it without writing the flag either', async () => {
    harness = await freshVisit();
    await harness.page.locator('#closeWelcome').click();
    await waitClosed('welcome');
    expect(await harness.page.evaluate(() => localStorage.length)).toBe(0);
  });

  it('stays closed after a ticked dismissal, and the preferences object is the only stored key', async () => {
    harness = await freshVisit();
    await harness.page.locator('#welcomeDismiss').check();
    await harness.page.keyboard.press('Escape');
    await waitClosed('welcome');
    // One key, one versioned object, and only the dismissal field is set (spec 0022).
    expect(await harness.page.evaluate(() => ({ ...localStorage }))).toEqual({
      'inlayr.preferences': '{"version":1,"welcomeDismissed":true,"units":"metric","sourceColor":"#aab5c4"}',
    });
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    expect(await isOpen('welcome')).toBe(false);
  });

  it('Load example loads the example and closes the welcome', async () => {
    harness = await freshVisit();
    await harness.page.locator('#welcomeExample').click();
    await waitClosed('welcome');
    await waitStatus('Example loaded');
    expect(await isOpen('welcome')).toBe(false);
    // Handing off to the example is not a dismissal: no flag is written.
    expect(await harness.page.evaluate(() => localStorage.length)).toBe(0);
  });

  it('the Learn more link closes the welcome and opens the Help dialog', async () => {
    harness = await freshVisit();
    // Hold back animation frames, so a focus move deferred by the closing welcome
    // lands after Help has closed, as it can on a slow renderer.
    await harness.page.evaluate(() => {
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (frame) => window.setTimeout(() => raf(frame), 500);
    });
    await harness.page.locator('#welcomeHelp').click();
    await harness.page.waitForSelector('#help[open]');
    expect(await isOpen('welcome')).toBe(false);
    expect(await isOpen('help')).toBe(true);
    // Focus lands in the opened dialog, not on the closed welcome.
    expect(await harness.page.evaluate(() => Boolean(document.activeElement?.closest('#help')))).toBe(true);
    // Closing Help lands on a visible control: the button that opens the drawer Help lives in.
    await harness.page.keyboard.press('Escape');
    // Also drains the held-back frames.
    await waitClosed('help');
    expect(await harness.page.evaluate(() => document.activeElement?.id)).toBe('moreBtn');
  });

  it('leaves the canvas usable after dismissal (no focus trap)', async () => {
    harness = await freshVisit();
    await harness.page.keyboard.press('Escape');
    await waitClosed('welcome');
    // A click on the canvas still reaches the app: it reports no faces yet, which
    // means the pointer got through rather than being swallowed by the dialog.
    await harness.page.mouse.click(900, 450);
    await harness.page.waitForTimeout(200);
    expect(await isOpen('welcome')).toBe(false);
    expect(await harness.page.evaluate(() => window.inlayr.faces())).toEqual([]);
  });
});
