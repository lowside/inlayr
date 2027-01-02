/**
 * End-to-end: action bar, More drawer, sources and responsive layout (0041 E–F, Increment 2).
 *
 * Covers:
 * - AC9  — Generate/Export fixed in one row, in viewport at all widths
 * - AC10 — Phone pane 42 vh / canvas ≈58 vh
 * - AC11 — Collapsed: sidebar inert, canvas full-width, actions operable, scrollTop restored
 * - AC12 — State line; More drawer open/close/Escape; recovery opens drawer; Welcome not shown
 * - AC13 — Support dialog routes from More drawer return focus
 * - AC14 — Compact source: model filename, face+count, Add SVG; additive single-file
 * - AC16 — Skip → Generate in ≤3 presses
 * - AC17 — ⌘/Ctrl+S/O without opening drawer
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSection, startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

async function reloadAt(width: number, height: number): Promise<void> {
  await harness.page.setViewportSize({ width, height });
  await harness.page.reload();
  await harness.page.waitForSelector('#view canvas');
}

const waitStatus = (needle: string) =>
  harness.page.waitForFunction(
    (n) => document.getElementById('statusItems')!.innerText!.includes(n),
    needle,
    { timeout: 60_000 },
  );

// ── AC9: fixed Generate/Export in viewport at all widths ───────────────────────

describe('AC9 — Generate and Export fixed and in viewport', () => {
  for (const [w, h] of [[390, 844], [599, 844], [600, 800], [1280, 720], [1280, 900]] as const) {
    it(`Generate and Export are within the ${w}×${h} viewport without scrolling`, async () => {
      await reloadAt(w, h);
      for (const selector of ['#generate', '#export3mf']) {
        const box = await harness.page.locator(selector).boundingBox();
        expect(box, `${selector} has a layout box at ${w}×${h}`).not.toBeNull();
        expect(box!.y + box!.height, `${selector} bottom inside ${h}px`).toBeLessThanOrEqual(h + 1);
        expect(box!.y, `${selector} top non-negative`).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width, `${selector} right inside ${w}px`).toBeLessThanOrEqual(w + 1);
      }
    });
  }

  it('Generate and Export stay in one row (no wrap) at every supported width', async () => {
    for (const [w, h] of [[390, 844], [600, 800], [1280, 720]] as const) {
      await reloadAt(w, h);
      const genBox = await harness.page.locator('#generate').boundingBox();
      const expBox = await harness.page.locator('#export3mf').boundingBox();
      expect(genBox).not.toBeNull();
      expect(expBox).not.toBeNull();
      // Same row: top edges within 10px of each other.
      expect(Math.abs(genBox!.y - expBox!.y), `Generate and Export on same row at ${w}×${h}`).toBeLessThan(10);
    }
  });

  it('neither Generate nor Export is accented on a fresh page; Load model source action is (spec 0043 AC1)', async () => {
    await reloadAt(1280, 720);
    const { genPrimary, expPrimary, modelBtnEmpty } = await harness.page.evaluate(() => ({
      genPrimary: document.getElementById('generate')!.classList.contains('action-primary'),
      expPrimary: document.getElementById('export3mf')!.classList.contains('action-primary'),
      modelBtnEmpty: document.getElementById('replaceModelBtn')!.classList.contains('empty'),
    }));
    expect(genPrimary, 'Generate has no action-primary on empty page').toBe(false);
    expect(expPrimary, 'Export has no action-primary on empty page').toBe(false);
    expect(modelBtnEmpty, 'Load model source action has empty class').toBe(true);
  });
});

// ── AC10: phone pane 42 vh / canvas ≈58 vh ────────────────────────────────────

describe('AC10 — Phone layout: pane 42 vh, canvas ≈58 vh', () => {
  for (const [w, h] of [[390, 844], [599, 844]] as const) {
    it(`at ${w}×${h}: pane ≈42 vh, canvas ≈58 vh, canvas ≥300 px wide`, async () => {
      await reloadAt(w, h);
      const paneBox = await harness.page.locator('#pane').boundingBox();
      const viewBox = await harness.page.locator('main#view').boundingBox();
      expect(paneBox).not.toBeNull();
      expect(viewBox).not.toBeNull();
      // Pane should be ≈42 vh (allow 5% tolerance).
      const expectedPaneH = h * 0.42;
      expect(paneBox!.height, `pane height ≈42 vh at ${w}×${h}`).toBeGreaterThan(expectedPaneH * 0.95);
      expect(paneBox!.height, `pane height ≤43 vh at ${w}×${h}`).toBeLessThan(h * 0.43);
      // Canvas ≈58 vh, less the small-screen banner's own row, ≥300 px wide.
      const banner = (await harness.page.locator('#viewport-notice').boundingBox())!.height;
      expect(viewBox!.height, `canvas height ≈58 vh at ${w}×${h}`).toBeGreaterThan(h * 0.55 - banner);
      expect(viewBox!.width, `canvas ≥300 px wide at ${w}×${h}`).toBeGreaterThanOrEqual(300);
    });
  }

  it('sidebar toggle is hidden on phone (layout exposes view without it)', async () => {
    await reloadAt(390, 844);
    expect(await harness.page.locator('#sidebarToggle').isVisible()).toBe(false);
  });
});

// ── AC11: collapsed sidebar — canvas full-width, actions operable ──────────────

describe('AC11 — Collapsed sidebar', () => {
  it('Hide sidebar: canvas becomes full-width, sidebar is inert, toggle reads Show sidebar', async () => {
    await reloadAt(1280, 720);
    await harness.page.click('#sidebarToggle');
    expect(await harness.page.locator('#sidebarToggle').textContent()).toBe('Show sidebar');
    const viewBox = await harness.page.locator('main#view').boundingBox();
    expect(viewBox!.width, 'canvas fills most of the viewport when collapsed').toBeGreaterThan(1200);
    // Sidebar is inert: its controls are not in the tab order.
    const sidebarInert = await harness.page.evaluate(() => document.getElementById('sidebar')!.inert);
    expect(sidebarInert, 'sidebar is inert when collapsed').toBe(true);
  });

  it('collapsed: Generate, Export and More are keyboard/pointer operable and in-viewport', async () => {
    await reloadAt(1280, 720);
    await harness.page.click('#sidebarToggle');
    const { height } = harness.page.viewportSize()!;
    for (const id of ['generate', 'export3mf', 'moreBtn']) {
      const box = await harness.page.locator(`#${id}`).boundingBox();
      expect(box, `#${id} has layout box when collapsed`).not.toBeNull();
      // Must be inside the viewport — not scrolled away.
      expect(box!.y + box!.height, `#${id} bottom inside viewport`).toBeLessThanOrEqual(height + 1);
      expect(box!.y, `#${id} top non-negative`).toBeGreaterThanOrEqual(0);
    }
  });

  it('collapsed 600×800: canvas stays within viewport height after Hide; actions remain in viewport', async () => {
    // P1 regression guard: canvas must not outgrow the window on collapse or resize.
    await reloadAt(600, 800);
    await harness.page.click('#sidebarToggle');
    const viewBox = await harness.page.locator('main#view').boundingBox();
    expect(viewBox, 'main#view has a layout box').not.toBeNull();
    // With grid-template-rows:minmax(0,1fr) the canvas row is exactly 100vh.
    expect(viewBox!.height, 'canvas height ≤ viewport height').toBeLessThanOrEqual(801);
    // Actions stay in-viewport after collapse.
    const gen = await harness.page.locator('#generate').boundingBox();
    expect(gen!.y + gen!.height, '#generate bottom in 800px viewport').toBeLessThanOrEqual(801);
  });

  it('collapse saves sidebar scrollTop; Show restores it (AC11)', async () => {
    await reloadAt(600, 800);
    // The folded empty sidebar fits; open Settings so there is something to scroll.
    await openSection(harness.page, 'settingsSection');
    // Scroll to a non-zero position.
    await harness.page.evaluate(() => { document.getElementById('sidebarContent')!.scrollTop = 60; });
    const beforeScroll = await harness.page.evaluate(() => document.getElementById('sidebarContent')!.scrollTop);
    expect(beforeScroll, 'sidebar scrolled before collapse').toBeGreaterThan(0);
    // Collapse.
    await harness.page.click('#sidebarToggle');
    // Show.
    await harness.page.click('#sidebarToggle');
    const afterScroll = await harness.page.evaluate(() => document.getElementById('sidebarContent')!.scrollTop);
    expect(afterScroll, 'scroll position restored after Show').toBeGreaterThanOrEqual(beforeScroll - 2);
  });

  it('collapsed 640×240: Save is visible and hit-testable via More drawer', async () => {
    await reloadAt(640, 240);
    await harness.page.click('#sidebarToggle');
    // Open the drawer at tiny canvas size.
    await harness.page.click('#moreBtn');
    const saveBox = await harness.page.locator('#save').boundingBox();
    expect(saveBox, '#save has a layout box inside the open More drawer').not.toBeNull();
    expect(saveBox!.y + saveBox!.height, '#save bottom inside 240px viewport').toBeLessThanOrEqual(241);
  });
});

// ── AC12: More drawer and state line ──────────────────────────────────────────

describe('AC12 — More drawer and state line', () => {
  it('More button opens drawer with focus on Close; Escape closes and focuses More', async () => {
    await reloadAt(1280, 720);
    await harness.page.click('#moreBtn');
    expect(await harness.page.locator('#moreDrawer').isVisible()).toBe(true);
    expect(await harness.page.evaluate(() => document.activeElement?.id), 'focus on Close after open').toBe('moreClose');
    await harness.page.keyboard.press('Escape');
    expect(await harness.page.locator('#moreDrawer').isVisible()).toBe(false);
    expect(await harness.page.evaluate(() => document.activeElement?.id), 'focus returns to More after Escape').toBe('moreBtn');
  });

  it('Close button closes drawer and focuses More', async () => {
    await reloadAt(1280, 720);
    await harness.page.click('#moreBtn');
    await harness.page.click('#moreClose');
    expect(await harness.page.locator('#moreDrawer').isVisible()).toBe(false);
    expect(await harness.page.evaluate(() => document.activeElement?.id)).toBe('moreBtn');
  });

  it('More has aria-expanded reflecting open/closed state', async () => {
    await reloadAt(1280, 720);
    expect(await harness.page.locator('#moreBtn').getAttribute('aria-expanded')).toBe('false');
    await harness.page.click('#moreBtn');
    expect(await harness.page.locator('#moreBtn').getAttribute('aria-expanded')).toBe('true');
    await harness.page.click('#moreClose');
    expect(await harness.page.locator('#moreBtn').getAttribute('aria-expanded')).toBe('false');
  });

  it('state line shows "No model loaded" on a fresh page (spec 0043 AC1)', async () => {
    await reloadAt(1280, 720);
    expect(await harness.page.locator('#stateLine').textContent()).toBe('No model loaded');
  });

  it('state line shows "Unsaved" after picking a face (first edit)', async () => {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await waitStatus('Loaded box.stl');
    // A model load alone sets savedState = current state; dirty = false.
    // Picking a face is the first authoring edit that makes the job unsaved.
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    const stateLine = await harness.page.locator('#stateLine').textContent();
    expect(stateLine, 'state line contains Unsaved after first edit').toContain('Unsaved');
  });

  it('Uncut on badge: driven via real More drawer toggle (AC12)', async () => {
    await reloadAt(1280, 720);
    expect(await harness.page.locator('#uncutBadge').isVisible()).toBe(false);
    // Open More, click the actual checkbox, close — badge appears.
    await harness.page.click('#moreBtn');
    await harness.page.click('#rawExport');
    await harness.page.keyboard.press('Escape');
    expect(await harness.page.locator('#uncutBadge').isVisible()).toBe(true);
    for (const width of [320, 390, 600, 1280]) {
      await harness.page.setViewportSize({ width, height: 720 });
      expect(await harness.page.locator('#moreBtn').evaluate(button =>
        button.getBoundingClientRect().right <= button.parentElement!.getBoundingClientRect().right,
      ), `More fits alongside Uncut at ${width}px`).toBe(true);
    }
    // Open More again, uncheck — badge disappears.
    await harness.page.click('#moreBtn');
    await harness.page.click('#rawExport');
    await harness.page.keyboard.press('Escape');
    expect(await harness.page.locator('#uncutBadge').isVisible()).toBe(false);
  });

  it('More drawer contains Project, Export, Support sections', async () => {
    await reloadAt(1280, 720);
    await harness.page.click('#moreBtn');
    // Project: Save and Open buttons.
    expect(await harness.page.locator('#save').isVisible()).toBe(true);
    expect(await harness.page.locator('#open').isVisible()).toBe(true);
    // Export: rawExport toggle.
    expect(await harness.page.locator('#rawExport').isVisible()).toBe(true);
    // Support: buttons for Help, Feedback, Privacy.
    expect(await harness.page.locator('#moreHelp').isVisible()).toBe(true);
    expect(await harness.page.locator('#morePrivacy').isVisible()).toBe(true);
  });
});

// ── AC13: Support dialog routes from More drawer ───────────────────────────────

describe('AC13 — Support dialogs from More drawer return focus to opener', () => {
  it('More > Help opens Help dialog; Escape returns focus to the More Help button', async () => {
    await reloadAt(1280, 720);
    await harness.page.click('#moreBtn');
    await harness.page.click('#moreHelp');
    await harness.page.waitForSelector('#help[open]');
    await harness.page.keyboard.press('Escape');
    await harness.page.waitForFunction(() => !(document.getElementById('help') as HTMLDialogElement).open);
    expect(await harness.page.evaluate(() => document.activeElement?.id)).toBe('moreHelp');
  });
});

// ── AC14: compact source summaries ────────────────────────────────────────────

describe('AC14 — Compact source summaries', () => {
  it('shows "None loaded" for model before a file is picked', async () => {
    await reloadAt(1280, 720);
    expect(await harness.page.locator('#modelLoaded').textContent()).toBe('None loaded');
  });

  it('shows the model filename after load; Replace button is visible', async () => {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await waitStatus('Loaded box.stl');
    expect(await harness.page.locator('#modelLoaded').textContent()).toBe('box.stl');
    expect(await harness.page.locator('#replaceModelBtn').isVisible()).toBe(true);
  });

  it('shows face+count in svg header after face and artwork load; Add SVG visible', async () => {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await waitStatus('Loaded box.stl');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    // svgSource.hidden is set to false synchronously in syncOpenState (called from
    // showActiveFace → pickFace). Assert on the DOM attribute first to distinguish
    // a CSS/rendering problem from a state problem.
    const hiddenAttr = await harness.page.evaluate(() => document.getElementById('svgSource')?.hidden);
    expect(hiddenAttr, 'svgSource.hidden === false after face pick').toBe(false);
    expect(await harness.page.locator('#addSvgBtn').isVisible()).toBe(true);
    // Load artwork.
    await harness.page.setInputFiles('#svg', {
      name: 'wolf.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg),
    });
    await waitStatus('onto Face 1');
    // svgFaceCount should mention "Face 1" and "1 SVG".
    const faceCount = await harness.page.locator('#svgFaceCount').textContent();
    expect(faceCount).toContain('Face 1');
    expect(faceCount).toContain('1 SVG');
    // Full name still accessible via #svgLoaded textContent.
    expect(await harness.page.locator('#svgLoaded').textContent()).toBe('wolf.svg');
  });

  it('replacing model clears stale SVG source; Add SVG is visible but disabled with the reason (P1 regression)', async () => {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await waitStatus('Loaded box.stl');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.page.setInputFiles('#svg', {
      name: 'wolf.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg),
    });
    await waitStatus('onto Face 1');
    // Now replace the model — accept the discard prompt.
    const dialog = harness.page.waitForEvent('dialog').then((d) => d.accept());
    await harness.page.setInputFiles('#model', {
      name: 'other.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl(30)),
    });
    await dialog;
    await waitStatus('Loaded other.stl');
    // The row stays, without the old face/count.
    expect(await harness.page.locator('#svgSource').isVisible()).toBe(true);
    expect(await harness.page.locator('#svgFaceCount').isVisible()).toBe(false);
    expect(await harness.page.locator('#svgFaceCount').textContent()).toBe('');
    // Add SVG stays discoverable, but disabled with the reason beside it.
    const addSvg = harness.page.locator('#addSvgBtn');
    expect(await addSvg.isVisible()).toBe(true);
    expect(await addSvg.isDisabled()).toBe(true);
    expect(await harness.page.locator('#svg').isDisabled()).toBe(true);
    expect(await harness.page.locator('#svgLoaded').isVisible()).toBe(true);
    expect(await harness.page.locator('#svgLoaded').innerText()).toBe('Click a flat face on the model first');
    // Without a face, a real click must not open a chooser.
    let choosers = 0;
    harness.page.on('filechooser', () => { choosers++; });
    const box = (await addSvg.boundingBox())!;
    await harness.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await harness.page.waitForTimeout(300);
    expect(choosers, 'no chooser without a face').toBe(0);
  });

  it('single-file Add SVG is additive; count increments', async () => {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await waitStatus('Loaded box.stl');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    // Add first SVG.
    await harness.page.setInputFiles('#svg', {
      name: 'wolf.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg),
    });
    await waitStatus('onto Face 1');
    // Add second SVG additively.
    await harness.page.setInputFiles('#svg', {
      name: 'fox.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg.replace('wolf', 'fox')),
    });
    await waitStatus('onto Face 1');
    const faceCount = await harness.page.locator('#svgFaceCount').textContent();
    expect(faceCount, 'face count shows 2 SVGs after additive add').toContain('2 SVG');
  });
});

// ── AC16: Skip to actions ──────────────────────────────────────────────────────

describe('AC16 — Skip to actions / keyboard reachability', () => {
  it('Tab 1 → skip link, Enter → Generate focused (≤3 presses)', async () => {
    await reloadAt(1280, 720);
    await harness.page.keyboard.press('Tab');
    expect(await harness.page.evaluate(() => document.activeElement?.id)).toBe('skipToActions');
    await harness.page.keyboard.press('Enter');
    expect(await harness.page.evaluate(() => document.activeElement?.id)).toBe('generate');
  });

  it('after Welcome closes, Tab → Skip, Enter → Generate (≤3 presses)', async () => {
    // Welcome opens on fresh visit; closing it must leave focus on skipToActions.
    await harness.page.setViewportSize({ width: 1280, height: 720 });
    await harness.page.evaluate(() => {
      (document.getElementById('welcome') as HTMLDialogElement).showModal();
    });
    await harness.page.waitForSelector('#welcome[open]');
    await harness.page.keyboard.press('Escape');
    await harness.page.waitForFunction(() => !(document.getElementById('welcome') as HTMLDialogElement).open);
    // Welcome close handler defers focus via rAF; wait for it to arrive.
    await harness.page.waitForFunction(
      () => document.activeElement?.id === 'skipToActions',
      { timeout: 2_000 },
    );
    // One more Enter reaches Generate (skip link already focused; ≤2 total presses after Welcome).
    await harness.page.keyboard.press('Enter');
    expect(await harness.page.evaluate(() => document.activeElement?.id)).toBe('generate');
  });
});

// ── AC17: ⌘/Ctrl+S/O without opening drawer ────────────────────────────────────

describe('AC17 — ⌘/Ctrl+S/O without opening More drawer', () => {
  it('Ctrl+S saves without opening More drawer', async () => {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await waitStatus('Loaded box.stl');
    expect(await harness.page.locator('#moreDrawer').isVisible()).toBe(false);
    const [dl] = await Promise.all([
      harness.page.waitForEvent('download'),
      harness.page.keyboard.press('Control+s'),
    ]);
    expect(dl.suggestedFilename()).toBe('box.inlayr');
    expect(await harness.page.locator('#moreDrawer').isVisible()).toBe(false);
  });

  it('Meta+S (macOS) saves without opening More drawer', async () => {
    await reloadAt(1280, 720);
    await harness.page.setInputFiles('#model', {
      name: 'box.stl', mimeType: 'application/octet-stream', buffer: Buffer.from(boxStl()),
    });
    await waitStatus('Loaded box.stl');
    const [dl] = await Promise.all([
      harness.page.waitForEvent('download'),
      harness.page.keyboard.press('Meta+s'),
    ]);
    expect(dl.suggestedFilename()).toBe('box.inlayr');
    expect(await harness.page.locator('#moreDrawer').isVisible()).toBe(false);
  });
});

// ── F16: phone action button minimum height ───────────────────────────────────

describe('phone action button minimum 44 px height (finding 16 / 0041 E)', () => {
  for (const [w, h] of [[390, 844], [599, 844]] as const) {
    it(`Generate, Export and More are each ≥44 px high at ${w}×${h}`, async () => {
      await reloadAt(w, h);
      for (const id of ['generate', 'export3mf', 'moreBtn']) {
        const box = await harness.page.locator(`#${id}`).boundingBox();
        expect(box, `#${id} has a layout box at ${w}×${h}`).not.toBeNull();
        expect(box!.height, `#${id} height ≥44 px at ${w}×${h}`).toBeGreaterThanOrEqual(44);
      }
    });
  }
});

// ── Editing heights (AC9 product gate) ────────────────────────────────────────

describe('AC9 product gate — usable editing viewport heights', () => {
  it('sidebarContent visible height ≥540 px at 1280×720', async () => {
    await reloadAt(1280, 720);
    const h = await harness.page.evaluate(() => document.getElementById('sidebarContent')!.clientHeight);
    expect(h, 'sidebarContent clientHeight ≥540 at 1280×720').toBeGreaterThanOrEqual(540);
  });

  it('sidebarContent visible height ≥740 px at 1280×900', async () => {
    await reloadAt(1280, 900);
    const h = await harness.page.evaluate(() => document.getElementById('sidebarContent')!.clientHeight);
    expect(h, 'sidebarContent clientHeight ≥740 at 1280×900').toBeGreaterThanOrEqual(740);
  });
});
