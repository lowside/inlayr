/**
 * Clear-selection — deselect groups via Escape, click on empty canvas, or touch.
 *
 * Requirements (owner request, Dec 2026):
 *   - Escape (no dialog/drawer/input focus) → selectedGroupIds = []
 *   - Click empty canvas space (not on artwork) → same
 *   - Touch on empty canvas (phone) → same
 *   - Escape inside a dialog, input or drawer is NOT consumed by this feature
 *   - Clearing is not an undo step and does not mark the project unsaved
 *   - Placement section shows "Select a group to edit" hint (no-selection state)
 *   - No active card in the group list when nothing is selected
 *   - No solid outline drawn on the canvas when nothing is selected
 *
 * Face selection decision: clearing artwork-group selection does NOT clear the
 * active face — the face is set by clicking the model and is a different concept.
 */

import { mkdir } from 'node:fs/promises';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => {
  harness = await startHarness({ hasTouch: true });
  await harness.page.setViewportSize({ width: 1280, height: 720 });
}, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

// ── test hooks (3+ call-sites each; following the selection.test.ts pattern) ─

const selectionIds = () => harness.page.evaluate(() => window.inlayr.selectionIds());
const activeGroupId = () => harness.page.evaluate(() => window.inlayr.activeGroupId());
const activeOutlineDrawn = () => harness.page.evaluate(() => window.inlayr.activeOutlineDrawn());
const undoDepth = () => harness.page.evaluate(() => window.inlayr.undoDepth());
const placementHintVisible = () => harness.page.evaluate(() => {
  const el = document.getElementById('placementHint');
  return el ? !el.hidden : false;
});

const waitStatus = (text: string) =>
  harness.page.waitForFunction(
    (needle) => document.getElementById('statusItems')!.innerText.includes(needle),
    text, { timeout: 60_000 },
  );

// ── setup: box STL + top face + two groups ───────────────────────────────────

/**
 * Returns the two group IDs in DOM card order.
 * Uses `data-id` on the rendered cards — the same source the viewport uses.
 */
async function setup(): Promise<[string, string]> {
  const { page } = harness;
  await harness.upload('#model', 'box.stl', boxStl());
  await page.waitForFunction(() => window.inlayr !== undefined);
  await waitStatus('Click a flat face');
  await page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await harness.upload('#svg', 'two.svg', twoGroupsSvg);
  await waitStatus('onto Face 1');
  await page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
  const ids = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')].map((el) => el.dataset.id!),
  );
  return ids as [string, string];
}

/** A visible canvas point on the active face outside artwork and handles. */
function emptyFacePoint() {
  return harness.page.evaluate(() => {
    const rect = window.inlayr.canvasRect();
    const canvas = document.querySelector('#view canvas');
    for (let u = -9; u <= 9; u += 2) for (let v = -9; v <= 9; v += 2) {
      if (window.inlayr.groupsAtPoint(u, v).length) continue;
      const sp = window.inlayr.faceScreenPoint(null, u, v);
      if (!sp) continue;
      const x = rect.x + sp.x, y = rect.y + sp.y;
      if (document.elementFromPoint(x, y) === canvas && window.inlayr.cursorAt(x, y) !== 'move') return { x, y };
    }
    throw new Error('No visible empty face point');
  });
}

// ── Escape clears selection ──────────────────────────────────────────────────

describe('Escape clears selection — 1280×720', () => {
  it('Escape clears group highlight while retaining all-groups handles', async () => {
    const [first] = await setup();
    expect(await activeGroupId()).toBe(first);
    expect(await activeOutlineDrawn()).toBe(true);

    await harness.page.keyboard.press('Escape');

    expect(await selectionIds()).toEqual([]);
    // The outline visibility updates on the next render frame; wait for it.
    await harness.page.waitForFunction(() => !window.inlayr.activeOutlineDrawn(), undefined, { timeout: 5_000 });
    expect(await harness.page.evaluate(() => window.inlayr.handles())).not.toBeNull();
  });

  it('Escape with no selection is idempotent and adds no undo step', async () => {
    await setup();
    await harness.page.keyboard.press('Escape');
    const depth = await undoDepth();
    await harness.page.keyboard.press('Escape');
    expect(await selectionIds()).toEqual([]);
    expect(await undoDepth()).toBe(depth);
  });

  it('Placement hint appears on clear, disappears on re-select', async () => {
    const [first] = await setup();
    expect(await placementHintVisible()).toBe(false);

    await harness.page.locator('input[name=scope][value=group]').check();
    // Blur the radio so Escape reaches the global handler rather than the input's native handling.
    await harness.page.locator('input[name=scope][value=group]').blur();
    await harness.page.keyboard.press('Escape');
    expect(await placementHintVisible()).toBe(true);
    expect(await harness.page.locator('.transform-content').isVisible()).toBe(true);
    expect(await harness.page.locator('#placementControls .grid').isHidden()).toBe(true);
    expect(await harness.page.locator('#placementControls .fitBtn').isHidden()).toBe(true);
    expect(await harness.page.locator('#draft').isVisible()).toBe(true);
    expect(await harness.page.locator('#reset').isVisible()).toBe(true);
    expect(await harness.page.locator('#reset').isDisabled()).toBe(true);
    expect(await harness.page.getByText('Select a group to edit').filter({ visible: true }).count()).toBe(1);
    expect(await harness.page.locator('input[name=scope][value=all]').isVisible()).toBe(true);

    // Click the first group's card to re-select it.
    await harness.page.locator(`#groups fieldset[data-id="${first}"]`).click();
    expect(await placementHintVisible()).toBe(false);
    expect(await selectionIds()).toContain(first);
  });

  it('removing an artwork keeps a cleared selection cleared', async () => {
    await setup();
    const { page } = harness;
    await harness.upload('#svg', 'one.svg', oneGroupSvg);
    await page.waitForFunction(() => document.querySelectorAll('.remove-artwork').length === 2);
    await page.locator('#view canvas').focus();
    await page.keyboard.press('Escape');
    expect(await selectionIds()).toEqual([]);
    if (!(await page.locator('#filesSection').evaluate((element: HTMLDetailsElement) => element.open))) {
      await page.locator('#filesSection > summary').click();
    }
    await page.locator('.remove-artwork').last().click();
    expect(await selectionIds()).toEqual([]);
  });

  it('regrouping and deleting the selected group leave a group selected', async () => {
    await setup();
    const { page } = harness;
    await page.keyboard.press('Escape');
    if (!(await page.locator('#groupsSection').evaluate((element: HTMLDetailsElement) => element.open))) {
      await page.locator('#groupsSection summary').click();
    }
    await page.click('#byObject');
    expect(await selectionIds()).toHaveLength(1);
    const [selected] = await selectionIds();
    const card = page.locator(`#groups fieldset[data-id="${selected}"]`);
    await card.locator('.fold').click();
    await card.locator('.delete').click();
    expect(await selectionIds()).toHaveLength(1);
    expect(await selectionIds()).not.toContain(selected);
  });

  it('a still click on an edge handle keeps the selection', async () => {
    const [first] = await setup();
    const handles = (await harness.page.evaluate(() => window.inlayr.handles()))!;
    let edge: [number, number] | undefined;
    for (const point of handles.edges) {
      if (!(await harness.page.evaluate(([u, v]) => window.inlayr.groupsAtPoint(u, v).length, point))) edge = point;
    }
    expect(edge).toBeDefined();
    const at = await harness.pointOnFace(...edge!);
    await harness.page.mouse.click(at.x, at.y);
    expect(await selectionIds()).toEqual([first]);
  });

  it('clears every group in a multi-selection', async () => {
    const [first, second] = await setup();
    if (!(await harness.page.locator('#groupsSection').evaluate((element: HTMLDetailsElement) => element.open))) {
      await harness.page.locator('#groupsSection summary').click();
    }
    await harness.page.locator(`#groups fieldset[data-id="${second}"]`).click({ modifiers: ['Shift'] });
    expect(await selectionIds()).toEqual([first, second]);
    await harness.page.keyboard.press('Escape');
    expect(await selectionIds()).toEqual([]);
  });

  it('no active card (rank=idle) in the group list when nothing is selected', async () => {
    await setup();
    await harness.page.keyboard.press('Escape');
    const ranks = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')].map((r) => r.dataset.rank!),
    );
    expect(ranks.every((r) => r === 'idle')).toBe(true);
  });
});

describe('All groups remains editable with no selection', () => {
  it('drags artwork, nudges and resets without selecting a group', async () => {
    const [first] = await setup();
    const { page } = harness;
    await page.keyboard.press('Escape');
    const faceId = (await page.evaluate(() => window.inlayr.activeFaceId()))!;
    const before = (await page.evaluate((id) => window.inlayr.faceShared(id), faceId))!;
    const uv = (await page.evaluate((id) => window.inlayr.groupPoint(id), first))!;
    const at = await harness.pointOnFace(...uv);
    const zero = await harness.pointOnFace(0, 0);
    const unit = await harness.pointOnFace(1, 0);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + (unit.x - zero.x) * 3, at.y, { steps: 8 });
    await page.mouse.up();
    const moved = (await page.evaluate((id) => window.inlayr.faceShared(id), faceId))!;
    expect(moved.x).not.toBeCloseTo(before.x, 2);
    expect(await selectionIds()).toEqual([]);
    await page.keyboard.press('ArrowRight');
    const nudged = (await page.evaluate((id) => window.inlayr.faceShared(id), faceId))!;
    expect(nudged.x).toBeCloseTo(moved.x + 0.1, 2);
    await page.keyboard.press('r');
    const reset = (await page.evaluate((id) => window.inlayr.faceShared(id), faceId))!;
    expect(reset.x).toBe(0);
    expect(reset.y).toBe(0);
    expect(await selectionIds()).toEqual([]);
  });

  it('edits width, height and fit, and resets shared placement from the button', async () => {
    await setup();
    const { page } = harness;
    await page.keyboard.press('Escape');
    const faceId = (await page.evaluate(() => window.inlayr.activeFaceId()))!;
    const added = (await page.evaluate((id) => window.inlayr.faceShared(id), faceId))!;
    await page.locator('.widthInput').fill('10');
    await page.locator('.widthInput').press('Tab');
    expect((await page.evaluate(() => window.inlayr.placementSizeState())).dimensions.width).toBeCloseTo(10, 1);
    await page.locator('.heightInput').fill('12');
    await page.locator('.heightInput').press('Tab');
    expect((await page.evaluate(() => window.inlayr.placementSizeState())).dimensions.height).toBeCloseTo(12, 1);
    await page.locator('.fitBtn').click();
    expect((await page.evaluate(() => window.inlayr.placementSizeState())).dimensions.height).not.toBeCloseTo(12, 1);
    await page.locator('#reset').click();
    const reset = (await page.evaluate((id) => window.inlayr.faceShared(id), faceId))!;
    expect(reset.x).toBe(0);
    expect(reset.y).toBe(0);
    expect(reset.scaleX).toBeCloseTo(added.scaleX, 9);
    expect(await selectionIds()).toEqual([]);
  });
});

// ── Escape priority: other consumers win first ───────────────────────────────

describe('Escape is NOT consumed inside protected contexts', () => {
  it('Escape inside a number input reverts the edit, not clear-selection', async () => {
    const [first] = await setup();
    const rot = harness.page.locator('#rotation');
    await rot.click();
    await rot.selectText();
    await rot.pressSequentially('999');
    // Input has focus — Escape must revert the field, not clear selection.
    await rot.press('Escape');
    expect(await selectionIds()).toContain(first);
    expect(await activeOutlineDrawn()).toBe(true);
  });

  it('Escape closes Help without clearing the selection', async () => {
    const [first] = await setup();
    await harness.page.click('#moreBtn');
    await harness.page.click('#moreHelp');
    await harness.page.waitForSelector('dialog[open]');
    await harness.page.keyboard.press('Escape');
    await harness.page.waitForSelector('dialog[open]', { state: 'hidden' });
    expect(await selectionIds()).toContain(first);
  });

  it('Escape with More drawer open closes the drawer, not clear-selection', async () => {
    const [first] = await setup();
    await harness.page.locator('#moreBtn').click();
    await harness.page.waitForFunction(() => !document.getElementById('moreDrawer')!.hidden);
    await harness.page.keyboard.press('Escape');
    await harness.page.waitForFunction(() => document.getElementById('moreDrawer')!.hidden);
    // Drawer Escape is consumed before clear-selection — selection must survive.
    expect(await selectionIds()).toContain(first);
  });
});

// ── Clearing is not an edit ──────────────────────────────────────────────────

describe('clearing does not create an undo step', () => {
  it('leaves a saved generated job clean and exportable', async () => {
    await setup();
    const { page } = harness;
    await page.click('#generate');
    await waitStatus('Ready to export');
    await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    const before = await undoDepth();
    const face = await page.evaluate(() => window.inlayr.activeFaceId());
    expect(await page.locator('#export3mf').isEnabled()).toBe(true);
    await page.keyboard.press('Escape');
    expect(await selectionIds()).toEqual([]);
    expect(await undoDepth()).toBe(before);
    expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(false);
    expect(await page.locator('#export3mf').isEnabled()).toBe(true);
    expect(await page.evaluate(() => window.inlayr.activeFaceId())).toBe(face);
  });

  it('undo depth is unchanged after Escape', async () => {
    await setup();
    const before = await undoDepth();
    await harness.page.keyboard.press('Escape');
    expect(await undoDepth()).toBe(before);
  });
});

// ── Click empty canvas clears selection ──────────────────────────────────────

describe('click empty canvas clears selection — 1280×720', () => {
  it('click on face background (not artwork) → empty selectionIds', async () => {
    const [first] = await setup();
    expect(await activeGroupId()).toBe(first);

    const pt = await emptyFacePoint();
    await harness.page.mouse.click(pt.x, pt.y);
    await harness.page.waitForFunction(
      () => window.inlayr.selectionIds().length === 0 && !window.inlayr.activeOutlineDrawn(),
      undefined, { timeout: 10_000 },
    );
  });

  it('click on artwork after clearing re-selects that group', async () => {
    const [first] = await setup();
    await harness.page.keyboard.press('Escape');
    expect(await selectionIds()).toEqual([]);

    // Aim at the first group using its ID.
    const pt = await harness.page.evaluate((id) => {
      const [u, v] = window.inlayr.groupPoint(id)!;
      const sp = window.inlayr.faceScreenPoint(null, u, v)!;
      const rect = window.inlayr.canvasRect();
      return { x: rect.x + sp.x, y: rect.y + sp.y };
    }, first);
    await harness.page.mouse.click(pt.x, pt.y);
    // Wait for both the selection and the outline to update (outline needs a render frame).
    await harness.page.waitForFunction(
      (id) => window.inlayr.selectionIds().includes(id) && window.inlayr.activeOutlineDrawn(),
      first, { timeout: 10_000 },
    );
  });
});

// ── Touch on phone clears selection ──────────────────────────────────────────

describe('touch on empty canvas clears selection — 390×844', () => {
  it('tap on face background clears selection', async () => {
    // Do setup at desktop size (face-pick click targets 900,450), then resize.
    const [first] = await setup();
    await harness.page.setViewportSize({ width: 390, height: 844 });
    await harness.page.waitForTimeout(200); // let viewport reflow settle

    expect(await activeGroupId()).toBe(first);

    const pt = await emptyFacePoint();
    await harness.page.touchscreen.tap(pt.x, pt.y);
    await harness.page.waitForFunction(
      () => window.inlayr.selectionIds().length === 0 && !window.inlayr.activeOutlineDrawn(),
      undefined, { timeout: 5_000 },
    );
  });
});

describe('Placement layout', () => {
  for (const [width, height] of [[1280, 720], [390, 844]] as const) {
    it(`keeps grid spacing and full-width depth at ${width}×${height}`, async () => {
      await setup();
      await harness.page.setViewportSize({ width, height });
      await harness.page.keyboard.press('Escape');
      const layout = await harness.page.evaluate(() => {
        const content = document.querySelector<HTMLElement>('#transform > .transform-content')!;
        const controls = document.querySelector<HTMLElement>('#transform > .transform-content > #placementControls')!;
        const scope = document.querySelector<HTMLElement>('#transform .scope')!.getBoundingClientRect();
        const grid = controls.querySelector<HTMLElement>('.grid')!.getBoundingClientRect();
        const depth = controls.querySelector<HTMLElement>('.placementDepthRow')!.getBoundingClientRect();
        const hint = controls.querySelector<HTMLElement>('.grid > .hint')!.getBoundingClientRect();
        const draft = controls.querySelector<HTMLElement>('.draft')!.getBoundingClientRect();
        const reset = controls.querySelector<HTMLElement>('#reset')!.getBoundingClientRect();
        return {
          contentDisplay: getComputedStyle(content).display,
          display: getComputedStyle(controls).display, gap: getComputedStyle(controls).rowGap,
          scopeBeforeGrid: scope.bottom <= grid.top,
          depthLeft: depth.left - grid.left, depthRight: grid.right - depth.right,
          hintLeft: hint.left - grid.left, hintRight: grid.right - hint.right,
          gridDraftGap: draft.top - grid.bottom, draftResetGap: reset.top - draft.bottom,
        };
      });
      expect(layout.contentDisplay).toBe('grid');
      expect(layout.display).toBe('grid');
      expect(layout.gap).toBe('8px');
      expect(layout.scopeBeforeGrid).toBe(true);
      expect(Math.abs(layout.depthLeft)).toBeLessThan(1);
      expect(Math.abs(layout.depthRight)).toBeLessThan(1);
      expect(Math.abs(layout.hintLeft)).toBeLessThan(1);
      expect(Math.abs(layout.hintRight)).toBeLessThan(1);
      expect(layout.gridDraftGap).toBeCloseTo(8, 0);
      expect(layout.draftResetGap).toBeCloseTo(8, 0);
    });
  }
});

// ── Screenshots ───────────────────────────────────────────────────────────────

describe('screenshots — no-selection state', () => {
  it('1280×720 no-selection state', async () => {
    const folder = process.env.INLAYR_SHOTS;
    if (!folder) return;
    await mkdir(folder, { recursive: true });
    await harness.page.setViewportSize({ width: 1280, height: 720 });
    await setup();
    await harness.page.keyboard.press('Escape');
    await harness.page.waitForFunction(() => !window.inlayr.activeOutlineDrawn());
    await harness.page.locator('#transform').scrollIntoViewIfNeeded();
    await harness.page.screenshot({ path: `${folder}/clear-selection-1280x720.png` });
  });

  it('390×844 no-selection state', async () => {
    const folder = process.env.INLAYR_SHOTS;
    if (!folder) return;
    await mkdir(folder, { recursive: true });
    await setup();
    await harness.page.setViewportSize({ width: 390, height: 844 });
    await harness.page.waitForTimeout(200);
    await harness.page.keyboard.press('Escape');
    await harness.page.waitForFunction(() => !window.inlayr.activeOutlineDrawn());
    await harness.page.locator('#transform > summary').scrollIntoViewIfNeeded();
    await harness.page.screenshot({ path: `${folder}/clear-selection-390x844.png` });
    await harness.page.locator('#reset').scrollIntoViewIfNeeded();
    await harness.page.screenshot({ path: `${folder}/clear-selection-390x844-bottom.png` });
  });
});
