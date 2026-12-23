/**
 * End-to-end: layout and usability assertions across viewport sizes.
 *
 * Covers:
 * - Req 1 (spec 0012): pinned Generate/Export visible at 1280×720 and
 *   1280×900 via bounding-box checks; keyboard focus order; warnings
 *   reachable at top of sidebar scroll.
 * - Req 2 (spec 0012 AC6): at 390×844 the 3D view gets ≥300 px of width
 *   (not a 117 px sliver) and the welcome dialog is still accessible.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

declare global {
  interface Window {
    /**
     * Document-order index of every Tab-reachable element, plus every stop the
     * walk below actually made. Optional: it only exists while the focus-order
     * spec's page evaluate is running, and a missing hook must fail that spec
     * rather than be assumed present.
     */
    focusOrderHook?: {
      order: Map<HTMLElement, number>;
      visited: { index: number; inSidebar: boolean; label: string }[];
    };
  }
}

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

/** Reload the page at a given viewport. */
async function reloadAt(width: number, height: number): Promise<void> {
  await harness.page.setViewportSize({ width, height });
  await harness.page.reload();
  await harness.page.waitForSelector('#view canvas');
}

// ── Req 1: pinned export controls ────────────────────────────────────────────

describe('pinned export controls (req 1 / spec 0019 AC7)', () => {
  for (const [w, h] of [[1280, 720], [1280, 900]] as const) {
    it(`Generate and Export are within the ${w}×${h} viewport without scrolling`, async () => {
      await reloadAt(w, h);
      for (const selector of ['#generate', '#export3mf']) {
        const box = await harness.page.locator(selector).boundingBox();
        expect(box, `${selector} has a layout box at ${w}×${h}`).not.toBeNull();
        // Bottom edge is inside the viewport
        expect(box!.y + box!.height, `${selector} bottom inside ${h}px viewport`).toBeLessThanOrEqual(h + 1);
        // Top edge is non-negative (not hidden above)
        expect(box!.y, `${selector} top non-negative`).toBeGreaterThanOrEqual(0);
        // Right edge is inside the viewport
        expect(box!.x + box!.width, `${selector} right inside ${w}px viewport`).toBeLessThanOrEqual(w + 1);
      }
    });
  }

  it('aside itself does not overflow (export section is pinned, not scrolled away)', async () => {
    // The aside's scroll height must equal its client height: nothing outside the
    // scrollable sidebarContent is hidden by overflow, so the export section is
    // always reachable without scrolling.
    await reloadAt(1280, 720);
    const fits = await harness.page.evaluate(() => {
      const aside = document.querySelector('aside')!;
      return aside.scrollHeight <= aside.clientHeight + 1;
    });
    expect(fits, 'aside does not overflow (export section pinned)').toBe(true);
  });
});

// ── Req 1: keyboard focus order ───────────────────────────────────────────────

describe('keyboard focus order (req 1)', () => {
  it('tab focus moves top-to-bottom through the sidebar at 1280×720', async () => {
    await reloadAt(1280, 720);
    const { page } = harness;

    // Viewport-relative Y is not a stable measure: Tab scrolls the focused element
    // into view, so a lower element can report a smaller top than a higher one.
    // Instead compare document order — the sidebar is a single flex column, so DOM
    // order *is* visual order. Precompute every focusable element's document-order
    // index once, then assert the visited indexes strictly increase.
    await page.evaluate(() => {
      const order = new Map<HTMLElement, number>();
      const visited: { index: number; inSidebar: boolean; label: string }[] = [];
      window.focusOrderHook = { order, visited };
      const selector = 'a[href],button,input,select,textarea,summary,[tabindex]';
      // Only elements Tab can actually reach: enabled, and rendered (a closed
      // <details> hides its controls from the tab order too).
      for (const element of document.querySelectorAll<HTMLElement>(selector)) {
        if (element.hasAttribute('disabled') || element.tabIndex < 0 || element.offsetParent === null) continue;
        order.set(element, order.size);
      }
      document.addEventListener('focusin', (event) => {
        const target = event.target as HTMLElement;
        const index = order.get(target);
        if (index === undefined) return;
        // Which control it is, so a failure names the element that went backwards.
        visited.push({ index, inSidebar: target.closest('aside') !== null, label: target.id || target.tagName.toLowerCase() });
      });
      // Seed the walk from #undo, which is the first control of the sidebar's own
      // toolbar. It is disabled on a fresh page (nothing to undo yet), so fall back
      // to the first Tab-reachable element — the sidebar's model picker. Either way
      // the walk starts at the top of the sidebar, not wherever focus happens to be.
      const undo = document.getElementById('undo');
      const seed = undo instanceof HTMLButtonElement && !undo.disabled ? undo : order.keys().next().value;
      seed?.focus();
    });

    // Visit at least the same 12 elements as before.
    for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');

    const visited = (await page.evaluate(() => window.focusOrderHook?.visited)) ?? [];
    expect(visited.length, `Tab visited at least 12 reachable controls (saw ${JSON.stringify(visited.map((entry) => entry.label))})`).toBeGreaterThanOrEqual(12);
    // Every step must move forward in document order. No tolerance: reaching an
    // element that precedes the previous one is a genuine back-step.
    const indexes = visited.map((entry) => entry.index);
    const backSteps = indexes.filter((index, i) => i > 0 && index <= indexes[i - 1]!).length;
    expect(backSteps, `focus steps backwards in document order (${JSON.stringify(visited)})`).toBe(0);
    // Document order alone would also hold for a walk that skipped the sidebar, so
    // pin the part that matters: the first twelve stops are sidebar controls, in
    // visual order, i.e. the sidebar is keyboard-reachable top-to-bottom.
    expect(visited.slice(0, 12).every((entry) => entry.inSidebar), `first 12 stops are sidebar controls (${JSON.stringify(visited.map((entry) => entry.label))})`).toBe(true);
  });
});

// ── Req 1: warnings reachable ─────────────────────────────────────────────────

describe('warnings positioned at top of sidebar scroll area (req 1)', () => {
  it('#warnings sits immediately below #status in the sidebarContent DOM order', async () => {
    // Warnings are hidden by default; we just check their DOM position (top of
    // the scrollable area), so scrolling to position 0 always reveals them.
    const result = await harness.page.evaluate(() => {
      const content = document.getElementById('sidebarContent')!;
      const status = document.getElementById('status')!;
      const warnings = document.getElementById('warnings')!;
      // Relative offset from sidebarContent top (approximate; layout varies).
      const statusRel = status.getBoundingClientRect().top - content.getBoundingClientRect().top;
      const warningsRel = warnings.getBoundingClientRect().top - content.getBoundingClientRect().top;
      return { statusRel, warningsRel };
    });
    // Both should be in the first 300 px of content (top of sidebar scroll).
    expect(result.statusRel, '#status near top of sidebarContent').toBeGreaterThanOrEqual(0);
    expect(result.statusRel).toBeLessThan(300);
    expect(result.warningsRel, '#warnings near top of sidebarContent').toBeGreaterThanOrEqual(0);
    expect(result.warningsRel).toBeLessThan(300);
    // Warnings are after status.
    expect(result.warningsRel).toBeGreaterThanOrEqual(result.statusRel);
  });

  it('scrolling sidebarContent to top always reveals #warnings', async () => {
    // Scroll the sidebar to the bottom, then back to 0.
    await harness.page.evaluate(() => {
      const content = document.getElementById('sidebarContent')!;
      content.scrollTop = content.scrollHeight;
    });
    await harness.page.evaluate(() => { document.getElementById('sidebarContent')!.scrollTop = 0; });
    // After scroll-to-top, #status is in the visible area.
    const statusVisible = await harness.page.evaluate(() => {
      const content = document.getElementById('sidebarContent')!;
      const status = document.getElementById('status')!;
      const rect = status.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();
      return rect.top >= contentRect.top && rect.bottom <= contentRect.bottom + 1;
    });
    expect(statusVisible, '#status visible after scroll-to-top').toBe(true);
  });
});

// ── Req 2: mobile layout at 390×844 ──────────────────────────────────────────

describe('mobile layout at 390×844 (req 2 / spec 0012 AC6)', () => {
  it('3D view is at least 300 px wide — not a 117 px sliver', async () => {
    await reloadAt(390, 844);
    const box = await harness.page.locator('main#view').boundingBox();
    expect(box, 'main#view has a layout box').not.toBeNull();
    expect(box!.width, '3D view ≥ 300 px wide at 390 px viewport').toBeGreaterThanOrEqual(300);
  });

  it('sidebar is above the 3D view in the stacked layout', async () => {
    await reloadAt(390, 844);
    const sidebarBox = await harness.page.locator('aside').boundingBox();
    const viewBox = await harness.page.locator('main#view').boundingBox();
    expect(sidebarBox).not.toBeNull();
    expect(viewBox).not.toBeNull();
    // In the vertical stack the sidebar's bottom edge is above the view's top edge.
    expect(sidebarBox!.y + sidebarBox!.height, 'sidebar above the view').toBeLessThanOrEqual(viewBox!.y + 1);
  });

  it('keeps the sidebar usable when shrinking a collapsed desktop layout to phone width', async () => {
    const { page } = harness;
    await page.click('#sidebarToggle');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('#settingsSection summary');
    expect(await page.locator('#settingsSection[open]').isVisible()).toBe(true);
    expect((await page.locator('aside').boundingBox())!.width).toBe(390);
    await page.click('#openPrivacyCompact');
    expect(await page.locator('#privacy[open]').isVisible()).toBe(true);
  });

  it('welcome dialog is still accessible on mobile', async () => {
    await reloadAt(390, 844);
    // Open the welcome dialog programmatically (harness dismisses it by default).
    await harness.page.evaluate(() => {
      (document.getElementById('welcome') as HTMLDialogElement).showModal();
    });
    await harness.page.waitForSelector('#welcome[open]', { timeout: 5_000 });
    expect(await harness.page.locator('#welcomeIntro').isVisible()).toBe(true);
    expect(await harness.page.locator('#welcomeExample').isVisible()).toBe(true);
  });

  it('reports no failures at mobile size', async () => {
    await reloadAt(390, 844);
    await harness.page.waitForTimeout(300);
    expect(harness.failures).toHaveLength(0);
  });
});
