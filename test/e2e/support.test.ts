/**
 * End-to-end: the shell — viewport-dependent chrome and Help focus handling.
 *
 * Covers spec 0020 AC5/AC6 (the small-viewport notice and its session flag) and
 * spec 0019 AC1/AC3/AC7 (desktop footer removed, links in More drawer, Generate/Export
 * stay visible at 1280×900; Help opens modally and Esc returns focus to its button),
 * none of which any other spec asserted.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

/** Reload at the given viewport; the notice is decided once, at module load. */
async function reloadAt(width: number, height: number): Promise<void> {
  await harness.page.setViewportSize({ width, height });
  await harness.page.reload();
  await harness.page.waitForSelector('#view canvas');
}


describe('small-viewport notice (spec 0020 AC5, AC6)', () => {
  it('appears on a viewport narrower than 1000 px and stays away when dismissed', async () => {
    await reloadAt(900, 900);
    await harness.page.waitForSelector('#viewport-notice');
    expect(await harness.page.locator('#viewport-notice').innerText()).toContain('works best on a desktop-sized screen');

    await harness.page.locator('#viewport-notice button').click();
    expect(await harness.page.locator('#viewport-notice').count()).toBe(0);
    expect(await harness.page.evaluate(() => sessionStorage.getItem('vpNoticeShown'))).toBe('1');

    // Same tab session, same narrow viewport: the flag keeps it away.
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    expect(await harness.page.locator('#viewport-notice').count()).toBe(0);
  });

  it('does not appear at a desktop viewport', async () => {
    await reloadAt(1280, 900);
    await harness.page.waitForTimeout(300);
    expect(await harness.page.locator('#viewport-notice').count()).toBe(0);
  });
});

describe('footer and export buttons at 1280×900 (spec 0019 AC1, AC7)', () => {
  it('desktop sidebar-footer is gone; Help/Feedback/Privacy/Licenses live in More drawer', async () => {
    // AC1 amended: desktop footer row removed; links now live in the More drawer.
    expect(await harness.page.locator('.sidebar-footer').count()).toBe(0);
    await harness.page.click('#moreBtn');
    await harness.page.waitForSelector('#moreDrawer:not([hidden])');
    for (const id of ['moreHelp', 'moreFeedback', 'morePrivacy']) {
      expect(await harness.page.locator(`#${id}`).isVisible()).toBe(true);
    }
    expect(await harness.page.locator('#moreDrawer a[href="/licenses/"]').isVisible()).toBe(true);
    // BETA is a small inline badge, not a full-width bar.
    const badge = harness.page.locator('#moreDrawer .beta-badge');
    expect(await badge.isVisible()).toBe(true);
    const badgeBox = await badge.boundingBox();
    const drawerBox = await harness.page.locator('#moreDrawer').boundingBox();
    expect(badgeBox!.width, 'BETA badge narrower than the drawer').toBeLessThan(drawerBox!.width - 20);
    await harness.page.keyboard.press('Escape');
  });

  it('keeps Generate and Export visible without scrolling', async () => {
    const size = harness.page.viewportSize()!;
    for (const selector of ['#generate', '#export3mf']) {
      const box = await harness.page.locator(selector).boundingBox();
      expect(box, `${selector} has a layout box`).not.toBeNull();
      expect(box!.y + box!.height, `${selector} sits inside the viewport height`).toBeLessThanOrEqual(size.height + 1);
      expect(box!.x + box!.width, `${selector} sits inside the viewport width`).toBeLessThanOrEqual(size.width + 1);
    }
    expect(await harness.page.evaluate(() => {
      const aside = document.querySelector('aside')!;
      return aside.scrollHeight <= aside.clientHeight + 1;
    })).toBe(true);
  });
});

describe('AGPL source link (spec 0019 AC8)', () => {
  /** Restarts the app as a build made with the given VITE_SHOW_SOURCE_LINK. */
  async function buildWith(value: string | undefined): Promise<void> {
    await harness.close();
    const before = process.env['VITE_SHOW_SOURCE_LINK'];
    if (value === undefined) delete process.env['VITE_SHOW_SOURCE_LINK'];
    else process.env['VITE_SHOW_SOURCE_LINK'] = value;
    try {
      harness = await startHarness();
    } finally {
      if (before === undefined) delete process.env['VITE_SHOW_SOURCE_LINK'];
      else process.env['VITE_SHOW_SOURCE_LINK'] = before;
    }
  }
  // Scope to the More drawer so the new Help-dialog source link does not cause
  // a strict-mode violation (spec 0043 adds the same link to Help).
  const source = () => harness.page.locator('#moreDrawer a[href="https://github.com/lowside/inlayr"]');

  it('is reachable from More on desktop and phone when the build sets the flag', async () => {
    await buildWith('true');
    for (const [width, height] of [[1280, 900], [390, 844]] as const) {
      await reloadAt(width, height);
      await harness.page.click('#moreBtn');
      await source().scrollIntoViewIfNeeded();
      expect(await source().isVisible(), `Source link at ${width}×${height}`).toBe(true);
      expect(await source().innerText()).toBe('Source');
      // A trial click fails if the drawer clips the link or anything covers it.
      await source().click({ trial: true });
    }
  });

  it('is absent when the build does not set the flag', async () => {
    await buildWith(undefined);
    // Count across the whole page (More + Help) should both be absent.
    expect(await harness.page.locator('a[href="https://github.com/lowside/inlayr"]').count()).toBe(0);
  });
});

describe('Help dialog focus and content (spec 0019 AC2–AC4)', () => {
  it('opens modally from the sidebar "?" button and returns focus to it on Esc', async () => {
    await harness.page.locator('#sidebarHelp').click();
    await harness.page.waitForSelector('#help[open]');
    expect(await harness.page.evaluate(() => document.getElementById('help')!.matches(':modal'))).toBe(true);
    expect(await harness.page.evaluate(() => Boolean(document.activeElement?.closest('#help')))).toBe(true);

    await harness.page.keyboard.press('Escape');
    await harness.page.waitForFunction(() => !(document.getElementById('help') as HTMLDialogElement).open);
    expect(await harness.page.evaluate(() => document.activeElement?.id)).toBe('sidebarHelp');
  });

  it('shows a five-step quick start, the Saving section and a shortcuts table', async () => {
    await harness.page.click('#moreBtn');
    await harness.page.locator('#moreHelp').click();
    await harness.page.waitForSelector('#help[open]');
    expect(await harness.page.locator('#help .dialog-body ol > li').count()).toBe(5);
    // Section headings are uppercased by CSS, so read the DOM text, not innerText.
    const body = await harness.page.evaluate(() => document.querySelector('#help .dialog-body')!.textContent ?? '');
    // A user who opens Help must be able to find out how a project is saved.
    expect(body).toContain('Saving your work');
    expect(body).toContain('.inlayr');
    expect(await harness.page.locator('#help table.shortcuts tr').count()).toBeGreaterThanOrEqual(8);
    expect(body).toContain('Shortcuts are ignored while you are typing in a field');
  });

  it('opens modally and returns focus to the More Help button when Esc closes it', async () => {
    await harness.page.click('#moreBtn');
    await harness.page.locator('#moreHelp').click();
    await harness.page.waitForSelector('#help[open]');
    expect(await harness.page.evaluate(() => document.getElementById('help')!.matches(':modal'))).toBe(true);
    expect(await harness.page.evaluate(() => Boolean(document.activeElement?.closest('#help')))).toBe(true);

    await harness.page.keyboard.press('Escape');
    await harness.page.waitForFunction(() => !(document.getElementById('help') as HTMLDialogElement).open);
    expect(await harness.page.evaluate(() => document.activeElement?.id)).toBe('moreHelp');
  });
});

describe('sidebar Help button accessibility (spec 0019 AC9)', () => {
  it('has a 44 px touch target at 390×844', async () => {
    await harness.page.setViewportSize({ width: 390, height: 844 });
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    const box = await harness.page.locator('#sidebarHelp').boundingBox();
    expect(box, '#sidebarHelp has a layout box at 390×844').not.toBeNull();
    expect(box!.width, 'width ≥ 44 px').toBeGreaterThanOrEqual(44);
    expect(box!.height, 'height ≥ 44 px').toBeGreaterThanOrEqual(44);
  });

  it('has a 44 px touch target at 1280×720', async () => {
    const box = await harness.page.locator('#sidebarHelp').boundingBox();
    expect(box, '#sidebarHelp has a layout box at 1280×720').not.toBeNull();
    expect(box!.width, 'width ≥ 44 px').toBeGreaterThanOrEqual(44);
    expect(box!.height, 'height ≥ 44 px').toBeGreaterThanOrEqual(44);
  });

  it('shows a visible focus outline on keyboard focus', async () => {
    // Close welcome if present (it traps Tab focus as a modal).
    if (await harness.page.locator('#welcome[open]').count() > 0) {
      await harness.page.click('#welcomeDismiss');
      await harness.page.waitForFunction(() => !(document.getElementById('welcome') as HTMLDialogElement | null)?.open, undefined, { timeout: 5_000 });
    }
    // Tab into the sidebar: skip link first (off-screen), then sidebarHelp.
    await harness.page.keyboard.press('Tab');
    await harness.page.keyboard.press('Tab');
    expect(await harness.page.evaluate(() => document.activeElement?.id)).toBe('sidebarHelp');
    const outline = await harness.page.evaluate(() => {
      const btn = document.getElementById('sidebarHelp')!;
      const style = getComputedStyle(btn);
      return { width: style.outlineWidth, style: style.outlineStyle, color: style.outlineColor };
    });
    expect(outline.width, 'outline-width is non-zero').not.toBe('0px');
    expect(outline.style, 'outline-style is not none').not.toBe('none');
  });

  it('Help dialog contains the handle explanation', async () => {
    await harness.page.locator('#sidebarHelp').click();
    await harness.page.waitForSelector('#help[open]');
    const body = await harness.page.evaluate(() => document.querySelector('#help .dialog-body')!.textContent ?? '');
    expect(body).toContain('centre dot moves');
    expect(body).toContain('ring rotates');
    await harness.page.keyboard.press('Escape');
  });
});
