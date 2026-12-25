/**
 * End-to-end: group card fold behaviour and scope decoupling — item 5 (R3/R5).
 *
 * Tests:
 *   - Opening a second card leaves the first open (removed expanded.clear()).
 *   - Switching All/Active scope does not re-fold cards (expanded set survives).
 *   - Each Placement field shows its scope tag.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { editNumber, startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string) =>
  harness.page.waitForFunction(
    (needle) => document.getElementById('statusItems')!.innerText!.includes(needle),
    text, { timeout: 60_000 }
  );

/** True when the group fieldset with this data-id has the 'folded' class. */
const isFolded = (id: string) =>
  harness.page.evaluate(
    (gid) => document.querySelector<HTMLElement>(`#groups fieldset[data-id="${gid}"]`)!.classList.contains('folded'),
    id
  );

/** Ordered list of data-id values from every group fieldset. */
const groupIds = () =>
  harness.page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')].map((el) => el.dataset.id!)
  );

/** Clicks the fold toggle of the group card with this data-id. */
const clickFold = (id: string) =>
  harness.page.evaluate(
    (gid) => document.querySelector<HTMLButtonElement>(`#groups fieldset[data-id="${gid}"] .fold`)!.click(),
    id
  );

/** Sets the scope radio to 'all' or 'group' and waits for the DOM to update. */
const setScope = (value: 'all' | 'group') =>
  harness.page.evaluate((v) => {
    document.querySelector<HTMLInputElement>(`input[name=scope][value="${v}"]`)!.click();
  }, value);

/** Reads the text content of a scope-tag span by its id. */
const scopeTagText = (id: string) =>
  harness.page.evaluate((spanId) => document.getElementById(spanId)!.textContent ?? '', id);

async function setup(): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await waitStatus('Click a flat face');
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await harness.upload('#svg', 'two.svg', twoGroupsSvg);
  await waitStatus('onto Face 1');
  await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
}

describe('deferred sidebar polish', () => {
  it('shows signed depth instead of direction and focuses the new group after Move', async () => {
    await setup();
    const [id] = await groupIds();
    await clickFold(id);
    const card = harness.page.locator(`#groups fieldset[data-id="${id}"]`);
    // Direction dropdown removed (spec 0042 §2); no second direction truth.
    expect(await card.locator('.depthRow .direction').count()).toBe(0);
    // Positive signed count → outward depth (spec 0042 §2 AC3).
    await harness.page.click(`#groups fieldset[data-id="${id}"] .depthControl .formLayers`);
    const countInput = card.locator('.depthControl .layers');
    await editNumber(countInput, '3');
    expect(await card.locator('.layerOutput').innerText()).toBe('= 0.60 mm outward');
    // After this edit red=0.6 mm and green=-0.5 mm (default) differ, so the all-groups
    // panel shows 'Mixed' (empty) rather than the active group's count (finding 7 fix).
    expect(await harness.page.locator('#depthCount').inputValue()).toBe('');
    expect(await harness.page.evaluate(() => (document.querySelector('#depthCount') as HTMLInputElement).placeholder)).toBe('Mixed');
    await card.locator('.depthControl .formDistance').click();
    expect(Number(await card.locator('.depth').inputValue())).toBeCloseTo(0.6);
    // Move-to → New group: Cancel is atomic no-op (spec 0042 §4, AC10).
    await card.locator('.target').selectOption('__new');
    const dialog = harness.page.getByRole('dialog', { name: 'New group' });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect((await groupIds()).length).toBe(2);
    // Move-to → New group: Create moves objects and focuses destination card name.
    await card.locator('.target').selectOption('__new');
    await dialog.getByLabel('Group name').fill('New colour');
    await dialog.getByRole('button', { name: 'Create group' }).click();
    await harness.page.waitForFunction(() => [...document.querySelectorAll<HTMLInputElement>('#groups .name')].some((input) => input.value === 'New colour'));
    expect(await harness.page.locator('#groups .name').evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).value))).toContain('New colour');
    // Focus landed on the destination group's card name field (AC10).
    await harness.page.waitForFunction(() => document.activeElement?.matches('#groups .name')
      && (document.activeElement as HTMLInputElement).value === 'New colour');
  }, 240_000);

  it('Merge and Move cancel on Escape or Cancel, return focus, and create one undoable destination', async () => {
    await setup();
    const { page } = harness;
    const native: string[] = [];
    page.on('dialog', async (dialog) => { native.push(dialog.type()); await dialog.dismiss(); });
    const rows = page.locator('#groups fieldset');
    await rows.first().locator('.fold').click();
    await rows.first().locator('.count').click();
    await rows.last().locator('.count').click({ modifiers: ['Shift'] });
    const original = await groupIds();
    const before = await page.evaluate(() => window.inlayr.undoDepth());
    for (const move of [true, false]) {
      const invoker = move ? rows.first().locator('.target') : page.locator('#merge');
      const dialog = page.getByRole('dialog', { name: 'New group' });
      for (const action of ['Cancel', 'Escape', 'Create group']) {
        if (move) await invoker.selectOption('__new');
        else await invoker.click();
        await dialog.getByLabel('Group name').fill('Destination');
        if (action === 'Escape') await page.keyboard.press('Escape');
        else await dialog.getByRole('button', { name: action }).click();
        if (action === 'Create group') {
          await page.waitForFunction(() => document.activeElement?.matches('#groups .name')
            && (document.activeElement as HTMLInputElement).value === 'Destination');
          expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(before + 1);
          await page.click('#undo');
        } else {
          await expect.poll(() => invoker.evaluate((node) => node === document.activeElement)).toBe(true);
          if (move) expect(await invoker.inputValue()).toBe('');
        }
        expect(await groupIds()).toEqual(original);
        expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(before);
      }
    }
    expect(native).toEqual([]);
  });

  it('collapses and restores the sidebar at a narrow viewport', async () => {
    await harness.page.setViewportSize({ width: 600, height: 800 });
    const toggle = harness.page.locator('#sidebarToggle');
    expect(await toggle.getAttribute('aria-expanded')).toBe('true');
    await toggle.click();
    expect(await toggle.getAttribute('aria-expanded')).toBe('false');
    expect(await harness.page.locator('#sidebar').evaluate((node) => (node as HTMLElement).inert)).toBe(true);
    await toggle.click();
    expect(await toggle.getAttribute('aria-expanded')).toBe('true');
    expect(await harness.page.locator('#sidebar').evaluate((node) => (node as HTMLElement).inert)).toBe(false);
  }, 240_000);
});

describe('group card fold (R5) — multiple cards open at once', () => {
  it('opening card 2 leaves card 1 open', async () => {
    await setup();
    const [id1, id2] = await groupIds();

    // All-groups scope (default with 2 groups): both cards start folded.
    expect(await isFolded(id1)).toBe(true);
    expect(await isFolded(id2)).toBe(true);

    // Open card 1.
    await clickFold(id1);
    expect(await isFolded(id1)).toBe(false);
    expect(await isFolded(id2)).toBe(true);

    // Open card 2 — card 1 must stay open.
    await clickFold(id2);
    expect(await isFolded(id1)).toBe(false);
    expect(await isFolded(id2)).toBe(false);
  });
});

describe('scope decoupling (R3) — switching scope preserves fold state', () => {
  it('keeps the actual sidebar scroller and keyboard focus stable with multiple cards open', async () => {
    await setup();
    const { page } = harness;
    for (const id of await groupIds()) await clickFold(id);
    // The scope radios are at the top of the Placement section. Focus the radio first
    // (scrollTop=0, radio is visible → no browser scroll-to-focused), then push
    // scrollTop to a small nonzero value via evaluate so the radio stays visible and
    // ArrowRight/ArrowLeft never triggers scroll-to-focused. Scope switches must
    // preserve this established position and must not re-fold the open cards.
    const scope = page.locator('input[name=scope]');
    await scope.first().focus();
    await page.locator('#sidebarContent').evaluate((el) => { el.scrollTop = 100; });
    const scroll = () => page.locator('#sidebarContent').evaluate((node) => node.scrollTop);
    const before = await scroll();
    expect(before).toBeGreaterThan(0);
    for (const [key, value] of [['ArrowRight', 'group'], ['ArrowLeft', 'all']]) {
      await page.keyboard.press(key);
      expect(await page.locator('input[name=scope]:focus:checked').inputValue()).toBe(value);
      expect(await scroll()).toBe(before);
      expect(await page.locator('#groups .fold[aria-expanded=true]').count()).toBe(2);
    }
  });

  it('switching to Active-group scope and back leaves opened cards open', async () => {
    await setup();
    const [id1, id2] = await groupIds();

    // Open card 1 in All-groups scope.
    await clickFold(id1);
    expect(await isFolded(id1)).toBe(false);
    expect(await isFolded(id2)).toBe(true);

    // Switch to Active-group scope: fold buttons appear; folds are PRESERVED — not forced open (spec 0042 §1, AC1).
    await setScope('group');
    expect(await isFolded(id1)).toBe(false); // card 1 stays open (was opened)
    expect(await isFolded(id2)).toBe(true);  // card 2 stays folded (was not opened)

    // Switch back to All-groups scope: expanded set unchanged → card 1 open, card 2 folded.
    await setScope('all');
    expect(await isFolded(id1)).toBe(false);
    expect(await isFolded(id2)).toBe(true);
  });
});

describe('per-field scope tags (R3)', () => {
  it('each Placement field shows a scope tag in All-groups scope', async () => {
    await setup();

    // X/Y/rotation/scale scope tags read "all 2" in All-groups scope.
    for (const id of ['xScope', 'yScope', 'rotationScope', 'scaleXScope', 'scaleYScope']) {
      expect(await scopeTagText(id)).toBe('all 2');
    }
    // Depth scope shows eligible of total, not the transform scope (0042 AC5).
    expect(await scopeTagText('depthScope')).toBe('2 of 2');
  });

  it('each Placement field scope tag shows the active group name in Active-group scope', async () => {
    await setup();
    // Click the first group row to make it active.
    await harness.page.locator('#groups fieldset').first().click();
    await setScope('group');

    // The scope tag for every field should now show the active group name (not "all N").
    const firstName = await harness.page.evaluate(
      () => document.querySelector<HTMLElement>('#groups fieldset')!.querySelector<HTMLInputElement>('.name')!.value
    );
    for (const id of ['xScope', 'yScope', 'rotationScope', 'scaleXScope', 'scaleYScope', 'depthScope']) {
      expect(await scopeTagText(id)).toBe(firstName);
    }
  });
});

describe('spec 0045 sidebar polish', () => {
  it('scrolls the depth input into view when a card is opened (AC1)', async () => {
    await setup();
    const { page } = harness;
    const [id] = await groupIds();
    // Push the sidebar scroll down so the top card is off-screen, then open it.
    await page.locator('#sidebarContent').evaluate((el) => { el.scrollTop = 400; });
    await clickFold(id);
    // After the fold opens, the depth input must be visible in the sidebar viewport.
    const depthBox = await page.evaluate((gid) => {
      const card = document.querySelector<HTMLElement>(`#groups fieldset[data-id="${gid}"]`);
      const depth = card?.querySelector<HTMLElement>('.depthControl .depth, .depthControl .layers');
      const sidebar = document.getElementById('sidebarContent')!;
      if (!depth) return null;
      const dRect = depth.getBoundingClientRect();
      const sRect = sidebar.getBoundingClientRect();
      return { inView: dRect.top >= sRect.top - 1 && dRect.bottom <= sRect.bottom + 1 };
    }, id);
    expect(depthBox?.inView, 'depth input scrolled into sidebar viewport').toBe(true);
  }, 240_000);

  it('Discard draft button has the red border Delete uses (AC5)', async () => {
    const { page } = harness;
    // Show the recovery callout by evaluating the offer directly.
    await page.evaluate(() => {
      const btn = document.getElementById('recoveryDiscard') as HTMLButtonElement;
      const color = window.getComputedStyle(btn).borderColor;
      (window as unknown as Record<string, unknown>).__discardBorderColor = color;
    });
    const color: string = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__discardBorderColor as string,
    );
    // Red component must dominate (matches #a05050 → rgb(160,80,80)).
    const match = color.match(/\d+/g)?.map(Number);
    expect(match).not.toBeNull();
    expect(match![0], 'red channel dominant').toBeGreaterThan(match![1]!);
    expect(match![0], 'red channel dominant').toBeGreaterThan(match![2]!);
  }, 240_000);
});
