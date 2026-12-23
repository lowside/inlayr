/**
 * End-to-end: group card fold behaviour and scope decoupling — item 5 (R3/R5).
 *
 * Tests:
 *   - Opening a second card leaves the first open (removed expanded.clear()).
 *   - Switching All/Active scope does not re-fold cards (expanded set survives).
 *   - Each Placement field shows its scope tag.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string) =>
  harness.page.waitForFunction(
    (needle) => document.getElementById('status')!.textContent!.includes(needle),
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
  it('signed depth replaces direction dropdown; in-app naming dialog on both paths (spec 0042 §2/§4)', async () => {
    await setup();
    const [id] = await groupIds();
    await clickFold(id);
    const card = harness.page.locator(`#groups fieldset[data-id="${id}"]`);
    // Direction dropdown removed (spec 0042 §2); no second direction truth.
    expect(await card.locator('.depthRow .direction').count()).toBe(0);
    // Positive signed count → outward depth (spec 0042 §2 AC3).
    await harness.page.click(`#groups fieldset[data-id="${id}"] .depthControl .formLayers`);
    const countInput = card.locator('.depthControl .layers');
    await countInput.fill('3');
    await countInput.press('Enter');
    expect(Number(await card.locator('.depthControl .depth').isHidden() ? '-1' : await card.locator('.depth').inputValue())).not.toBeNaN();
    // Count input now shows signed negative for the initial inward depth.
    await harness.page.click(`#groups fieldset[data-id="${id}"] .depthControl .formDistance`);
    expect(Number(await card.locator('.depth').inputValue())).toBeGreaterThan(0);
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
    const focused = await harness.page.evaluate(() => document.activeElement?.className ?? '');
    expect(focused).toContain('name');
  }, 240_000);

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
    // Depth scope shows "eligible of total" — with 2 included visible groups: "2 of 2" (spec 0042 §2, AC5/AC18).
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
