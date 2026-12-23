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
  it('keeps depth and direction together and creates a group only after confirmation', async () => {
    await setup();
    const [id] = await groupIds();
    await clickFold(id);
    const card = harness.page.locator(`#groups fieldset[data-id="${id}"]`);
    expect(await card.locator('.depthRow .direction').count()).toBe(1);
    await card.locator('.direction').selectOption('outward');
    expect(Number(await card.locator('.depth').inputValue())).toBeGreaterThan(0);
    await card.locator('.target').selectOption('__new');
    const dialog = harness.page.getByRole('dialog', { name: 'New group' });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect((await groupIds()).length).toBe(2);
    await card.locator('.target').selectOption('__new');
    await dialog.getByLabel('Group name').fill('New colour');
    await dialog.getByRole('button', { name: 'Create group' }).click();
    await harness.page.waitForFunction(() => [...document.querySelectorAll<HTMLInputElement>('#groups .name')].some((input) => input.value === 'New colour'));
    expect(await harness.page.locator('#groups .name').evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).value))).toContain('New colour');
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

    // Switch to Active-group scope: no fold button, all cards expanded (summaryOnly=false).
    await setScope('group');
    expect(await isFolded(id1)).toBe(false);
    expect(await isFolded(id2)).toBe(false);

    // Switch back to All-groups scope: expanded set unchanged → card 1 open, card 2 folded.
    await setScope('all');
    expect(await isFolded(id1)).toBe(false);
    expect(await isFolded(id2)).toBe(true);
  });
});

describe('per-field scope tags (R3)', () => {
  it('each Placement field shows a scope tag in All-groups scope', async () => {
    await setup();

    // In All-groups scope with 2 groups, each scope tag reads "all 2".
    for (const id of ['xScope', 'yScope', 'rotationScope', 'scaleXScope', 'scaleYScope', 'depthScope']) {
      expect(await scopeTagText(id)).toBe('all 2');
    }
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
