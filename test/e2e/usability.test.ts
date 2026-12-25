/**
 * End-to-end: layout and usability assertions across viewport sizes.
 *
 * Covers:
 * - Req 1 (spec 0012): pinned Generate/Export visible at 1280×720 and
 *   1280×900 via bounding-box checks; keyboard focus order; rendered canvas feedback.
 * - Req 2 (spec 0012 AC6): at 390×844 the 3D view gets ≥300 px of width
 *   (not a 117 px sliver) and the welcome dialog is still accessible.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl } from './fixtures';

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
      visited: { index: number; inSidebar: boolean; inActionBar: boolean; label: string }[];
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
  it('tab focus moves in document order through the page at 1280×720 (AC16)', async () => {
    await reloadAt(1280, 720);
    const { page } = harness;
    // Include the settings controls in the walk; guided defaults fold the form.
    await page.locator('#settingsSection > summary').click();

    // Record focus visits by document-order index to prove focus never goes
    // backward. The new structure: skip link first, then sidebar, then action bar.
    await page.evaluate(() => {
      const order = new Map<HTMLElement, number>();
      const visited: { index: number; inSidebar: boolean; inActionBar: boolean; label: string }[] = [];
      window.focusOrderHook = { order, visited };
      const selector = 'a[href],button,input,select,textarea,summary,[tabindex]';
      for (const element of document.querySelectorAll<HTMLElement>(selector)) {
        if (element.hasAttribute('disabled') || element.tabIndex < 0 || element.offsetParent === null) continue;
        order.set(element, order.size);
      }
      document.addEventListener('focusin', (event) => {
        const target = event.target as HTMLElement;
        const index = order.get(target);
        if (index === undefined) return;
        visited.push({
          index,
          inSidebar: target.closest('aside') !== null,
          inActionBar: target.closest('#actionBar') !== null,
          label: target.id || target.tagName.toLowerCase(),
        });
      });
      // Seed from the skip link — the first Tab-reachable element in the new layout.
      const skip = document.getElementById('skipToActions');
      (skip ?? (order.keys().next().value as HTMLElement))?.focus();
    });

    for (let i = 0; i < 80; i++) {
      await page.keyboard.press('Tab');
      const focusedId = await page.evaluate(() => document.activeElement?.id);
      // Generate precedes the sidebar toggle in DOM order; finish the walk at the toggle.
      if (focusedId === 'sidebarToggle') break;
    }

    const visited = (await page.evaluate(() => window.focusOrderHook?.visited)) ?? [];
    expect(visited.length, `Tab visited at least 14 reachable controls (saw ${JSON.stringify(visited.map((e) => e.label))})`).toBeGreaterThanOrEqual(14);
    expect(visited.some(entry => entry.label === 'generate'), 'Tab reaches Generate').toBe(true);

    // No backward steps in document order.
    const indexes = visited.map((e) => e.index);
    const backSteps = indexes.filter((idx, i) => i > 0 && idx <= indexes[i - 1]!).length;
    expect(backSteps, `focus goes backwards (${JSON.stringify(visited)})`).toBe(0);

    // AC16: skip link is the first stop; after Enter it focues #generate.
    expect(visited[0]?.label, 'first stop is the skip link').toBe('skipToActions');

    // The sidebar is reachable after the skip link: at least 8 of the next stops
    // should be sidebar controls (not the skip link, not the action bar).
    const sidebarStops = visited.slice(1).filter((e) => e.inSidebar).length;
    expect(sidebarStops, 'sidebar is reachable by Tab in document order').toBeGreaterThanOrEqual(8);
  });

  it('Skip to actions + Enter reaches Generate in ≤3 key presses (AC16)', async () => {
    await reloadAt(1280, 720);
    const { page } = harness;
    // Tab once to focus the skip link, Enter to follow it to #generate.
    await page.keyboard.press('Tab');
    const afterTab = await page.evaluate(() => document.activeElement?.id);
    expect(afterTab, 'Tab 1 focuses skip link').toBe('skipToActions');
    await page.keyboard.press('Enter');
    const afterEnter = await page.evaluate(() => document.activeElement?.id);
    expect(afterEnter, 'Enter on skip link focuses #generate (2 presses total ≤ 3)').toBe('generate');
  });
});

it('shows an actionable error inside the lower-right canvas corner', async () => {
  const { page } = harness;
  await page.click('#generate');
  const error = page.locator('#view .sc-error');
  expect(await error.innerText()).toContain('Load a model');
  const box = (await error.boundingBox())!;
  const canvas = (await page.locator('#view canvas').boundingBox())!;
  expect(box.width).toBeGreaterThan(0);
  expect(box.height).toBeGreaterThan(0);
  expect(box.x + box.width).toBeCloseTo(canvas.x + canvas.width - 8, 0);
  expect(box.y + box.height).toBeCloseTo(canvas.y + canvas.height - 8, 0);
  await error.getByRole('button', { name: 'Dismiss error' }).click();
  expect(await page.locator('#statusCentre').isHidden()).toBe(true);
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

// ── F4: skip link keyboard-only (finding 4) ───────────────────────────────────

describe('skip link keyboard-only visibility (finding 4 / 0041 C)', () => {
  it('skip link stays off-screen after mouse close of welcome', async () => {
    await reloadAt(1280, 720);
    await harness.page.evaluate(() => {
      (document.getElementById('welcome') as HTMLDialogElement).showModal();
    });
    await harness.page.waitForSelector('#welcome[open]');
    // Close via mouse click — non-keyboard interaction.
    await harness.page.locator('#closeWelcome').click();
    await harness.page.waitForFunction(
      () => !(document.getElementById('welcome') as HTMLDialogElement).open,
    );
    // rAF-deferred focus has been scheduled; wait for it to settle.
    await harness.page.waitForTimeout(100);
    // With :focus-visible the link must stay off-screen (y < 0) after a mouse action.
    const box = await harness.page.locator('#skipToActions').boundingBox();
    expect(box, 'skip link has layout').not.toBeNull();
    expect(box!.y, 'skip link y is negative (off-screen top) after mouse close').toBeLessThan(0);
  });

  it.each([
    ['Enter on ✕', '#closeWelcome', 'key'],
    ['a click on ✕', '#closeWelcome', 'mouse'],
    ['Enter on an example', '#welcomeIntro', 'key'],
    ['a click on an example', '#welcomeIntro', 'mouse'],
  ] as const)('keeps the skip link first in the Tab order after %s closes Welcome', async (_name, selector, how) => {
    await reloadAt(1280, 900);
    const { page } = harness;
    await page.evaluate(() => { (document.getElementById('welcome') as HTMLDialogElement).showModal(); });
    if (how === 'mouse') await page.click(selector);
    else {
      await page.focus(selector);
      await page.keyboard.press('Enter');
    }
    await page.waitForFunction(() => document.activeElement?.id === 'skipToActions', undefined, { timeout: 5_000 });
    // Only a keyboard close draws the link.
    expect((await page.locator('#skipToActions').boundingBox())!.y < 0).toBe(how === 'mouse');
    if (selector === '#welcomeIntro') {
      await page.waitForFunction(() => document.getElementById('statusItems')!.innerText.includes('Intro example loaded'), undefined, { timeout: 60_000 });
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('skipToActions');
    }
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('sidebarHelp');
  });

  it('focus returns to Load model button after a model is loaded via its button', async () => {
    await reloadAt(1280, 720);
    await harness.page.locator('#replaceModelBtn').focus();
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await harness.page.waitForFunction(
      (n) => document.getElementById('statusItems')!.innerText!.includes(n),
      'Loaded box.stl',
      { timeout: 60_000 },
    );
    expect(
      await harness.page.evaluate(() => document.activeElement?.id),
      'focus returns to replaceModelBtn after model load',
    ).toBe('replaceModelBtn');
  });
});

// ── F5: project name in drawer after save (finding 5) ────────────────────────

describe('project name in drawer after save (finding 5)', () => {
  it('shows "Project: box" in the drawer after saving, not "No project open"', async () => {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await harness.page.waitForFunction(
      (n) => document.getElementById('statusItems')!.innerText!.includes(n),
      'Loaded box.stl',
      { timeout: 60_000 },
    );
    const [dl] = await Promise.all([
      harness.page.waitForEvent('download'),
      harness.page.evaluate(() => window.inlayr.save()),
    ]);
    expect(dl.suggestedFilename()).toBe('box.inlayr');
    expect(await harness.page.locator('#projectLoaded').textContent()).toBe('Project: box');
    expect(await harness.page.title()).toBe('box — inlayr');
  });
});
