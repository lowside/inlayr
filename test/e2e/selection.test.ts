/**
 * Hover, click-to-select and the click-and-hold group picker — spec 0011.
 *
 * The picker is the discoverable answer to "the group I want is underneath this one",
 * so these drive the real pointer: hold still for 350 ms, see the list, choose a row.
 */

import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { editNumber, openSection, startHarness, type Harness } from './harness';
import { boxStl, overlappingGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string) =>
  harness.page.waitForFunction((needle) => document.getElementById('statusItems')!.innerText!.includes(needle), text, { timeout: 60_000 });

const pickerRows = () => harness.page.evaluate(() => window.inlayr.pickerRows());
const activeGroupId = () => harness.page.evaluate(() => window.inlayr.activeGroupId());
const previewBuilds = () => harness.page.evaluate(() => window.inlayr.previewBuilds());
const hoveredGroupId = () => harness.page.evaluate(() => window.inlayr.hoveredGroupId());
const hoverOutlineDrawn = () => harness.page.evaluate(() => window.inlayr.hoverOutlineDrawn());
const activeOutlineDrawn = () => harness.page.evaluate(() => window.inlayr.activeOutlineDrawn());
const selectionOutlineIds = () => harness.page.evaluate(() => window.inlayr.selectionOutlineIds());
/** The selection rank each group card reports, in row order. */
const cardRanks = () => harness.page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')].map((row) => row.dataset.rank!));
const groupPoint = (id: string) => harness.page.evaluate((groupId) => window.inlayr.groupPoint(groupId), id);
/** A face-plane point where at least `count` groups overlap. */
const overlapPoint = (count: number) => harness.page.evaluate((n) => window.inlayr.overlapPoint(n), count);
/** How many undo steps have been recorded, read from the hook. */
const undoDepth = () => harness.page.evaluate(() => window.inlayr.undoDepth());
/** Groups under a face-plane point, topmost first. */
const groupsAtPoint = (u: number, v: number) => harness.page.evaluate(([x, y]) => window.inlayr.groupsAtPoint(x, y), [u, v] as [number, number]);

/** Loads the box, picks the top face and imports three overlapping groups. */
async function setup(): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await harness.page.waitForFunction(() => window.inlayr !== undefined);
  await waitStatus('Click a flat face');
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await harness.upload('#svg', 'overlap.svg', overlappingGroupsSvg);
  await waitStatus('onto Face 1');
  await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
}

async function clientPoint(u: number, v: number): Promise<{ x: number; y: number }> {
  const rect = await harness.page.evaluate(() => window.inlayr.canvasRect());
  const point = await harness.page.evaluate(([x, y]) => window.inlayr.faceScreenPoint(null, x, y), [u, v] as [number, number]);
  return { x: rect.x + point!.x, y: rect.y + point!.y };
}

/** Presses, holds past the threshold, and reports the picker's rows. */
async function hold(at: { x: number; y: number }, ms = 550): Promise<void> {
  await harness.page.mouse.move(at.x, at.y);
  await harness.page.mouse.down();
  await harness.page.waitForTimeout(ms);
}

/**
 * A client point inside `groupId` that no handle's grab area covers, so a press
 * there is an artwork press, not a handle grab (spec 0011 AC7 has handles win).
 * Screens the group's interior grid against the drawn handles in screen pixels.
 */
async function clearPointOn(groupId: string): Promise<{ x: number; y: number }> {
  const found = await harness.page.evaluate((id) => {
    const handles = window.inlayr.handles()!;
    const rect = window.inlayr.canvasRect();
    const screen = (u: number, v: number) => {
      const point = window.inlayr.faceScreenPoint(null, u, v)!;
      return { x: rect.x + point.x, y: rect.y + point.y };
    };
    const handlePoints = [handles.center, ...handles.corners, ...handles.edges]
      .map(([u, v]) => screen(u, v));
    const centre = screen(...handles.center);
    const unit = screen(1, 0), origin = screen(0, 0);
    const pxPerMm = Math.abs(unit.x - origin.x) || 1;
    const ringPx = handles.rotationRadius * pxPerMm;
    // Face-plane millimetres per screen pixel, cell midpoints over the face's
    // extent (the box is 20 mm; ±12 mm covers the fitted artwork).
    const steps = 40;
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        const u = -12 + (24 * (i + 0.5)) / steps;
        const v = -12 + (24 * (j + 0.5)) / steps;
        // Off the group's edge, where rounding or a slip of a few pixels would miss it.
        const inset = 5 / pxPerMm;
        const probes = [[0, 0], [inset, 0], [-inset, 0], [0, inset], [0, -inset]] as const;
        if (!probes.every(([du, dv]) => window.inlayr.groupsAtPoint(u + du, v + dv)[0] === id)) continue;
        const at = screen(u, v);
        // Clear of every point handle (their grab radius is 12-14 px; keep 30).
        if (handlePoints.some((point) => Math.hypot(point.x - at.x, point.y - at.y) < 30)) continue;
        // Clear of the rotation ring's band (ring ± 10 px; keep 30).
        const centreDistance = Math.hypot(at.x - centre.x, at.y - centre.y);
        if (handles.ring && Math.abs(centreDistance - ringPx) < 30) continue;
        return at;
      }
    }
    return null;
  }, groupId);
  if (!found) throw new Error(`No handle-free point found on group ${groupId}`);
  return found;
}

describe('click-and-hold group picker', () => {
  it('offers every overlapping group, topmost first, and selects the chosen one', async () => {
    await setup();
    // Imported groups are fitted independently, so ask the app for a point where all
    // three overlap instead of assuming the SVG's own layout survives.
    const point = await overlapPoint(3);
    expect(point).not.toBeNull();
    const expected = await groupsAtPoint(point![0], point![1]);
    expect(expected).toHaveLength(3);

    const at = await clientPoint(point![0], point![1]);
    await hold(at);
    expect(await harness.page.isHidden('#holdHint')).toBe(true);
    expect(await pickerRows()).toEqual(expected);

    const names = await harness.page.evaluate(() =>
      [...document.querySelectorAll('.group-picker .row .name')].map((node) => node.textContent));
    // Topmost first: the list order is the hit-test order, which is paint order reversed.
    const lookup = new Map<string, string>(await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#groups fieldset')].map((row) => [
        row.dataset.id!, (row.querySelector('.name') as HTMLInputElement).value] as [string, string])));
    expect(names).toEqual(expected.map((id) => lookup.get(id)));

    // Arrow down moves to the second row, Enter picks it.
    const second = expected[1]!;
    await harness.page.keyboard.press('ArrowDown');
    await harness.page.keyboard.press('Enter');
    await harness.page.waitForTimeout(150);
    expect(await pickerRows()).toEqual([]);
    expect(await activeGroupId()).toBe(second);
    await harness.page.mouse.up();
  }, 240_000);

  it('does not open for a quick click, a single group, or a handle press', async () => {
    await setup();
    const soloPoint = await groupPoint(`group-1`);
    expect(soloPoint).not.toBeNull();
    const onlyOne = await groupsAtPoint(soloPoint![0], soloPoint![1]);
    expect(onlyOne.length).toBe(1);
    const solo = await clientPoint(soloPoint![0], soloPoint![1]);
    await hold(solo);
    expect(await harness.page.isHidden('#holdHint')).toBe(true);
    expect(await pickerRows()).toEqual([]);
    await harness.page.mouse.up();

    // Pressing a handle and waiting must start no menu, so handles keep winning.
    const handles = await harness.page.evaluate(() => window.inlayr.handles());
    const corner = await clientPoint(handles!.corners[0]![0], handles!.corners[0]![1]);
    await hold(corner);
    expect(await pickerRows()).toEqual([]);
    await harness.page.mouse.up();
    const { page } = harness;
    expect(await page.isHidden('#holdHint')).toBe(true);
    const stack = (await overlapPoint(3))!;
    const point = await clientPoint(...stack);
    await page.mouse.click(point.x, point.y);
    expect(await activeGroupId()).toBe((await groupsAtPoint(...stack))[0]);
    expect(await pickerRows()).toEqual([]);
    expect(await harness.text('#holdHint')).toContain('350 ms');
    await page.click('#holdHint button');
    expect(await page.isHidden('#holdHint')).toBe(true);
    await page.mouse.click(point.x, point.y);
    expect(await page.isHidden('#holdHint')).toBe(true);
  }, 240_000);

  for (const action of ['Escape', 'drag', 'timeout']) it(`dismisses the first stack hint on ${action}`, async () => {
    await setup();
    const { page } = harness;
    const at = await clientPoint(...(await overlapPoint(3))!);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    expect(await page.isVisible('#holdHint')).toBe(true);
    if (action === 'drag') await page.mouse.move(at.x + 20, at.y + 10);
    await page.mouse.up();
    if (action === 'Escape') await page.keyboard.press('Escape');
    if (action === 'timeout') {
      await page.waitForTimeout(5000);
      expect(await page.isVisible('#holdHint')).toBe(true);
      await page.locator('#holdHint').waitFor({ state: 'hidden', timeout: 2000 });
    }
    expect(await page.isHidden('#holdHint')).toBe(true);
    expect(await pickerRows()).toEqual([]);
  });
  it('does not move the artwork while the picker is held open', async () => {
    await setup();
    const read = () => harness.page.evaluate(() => Object.fromEntries(
      [...document.querySelectorAll<HTMLInputElement>('#groups fieldset .depth')].map((input) => [input.id, input.value])));
    const before = await harness.page.evaluate(() => ({
      x: (document.getElementById('x') as HTMLInputElement).value,
      y: (document.getElementById('y') as HTMLInputElement).value,
      rotation: (document.getElementById('rotation') as HTMLInputElement).value,
    }));
    const point = (await overlapPoint(3))!;
    const at = await clientPoint(point[0], point[1]);
    await hold(at);
    expect(await pickerRows()).toHaveLength(3);
    // Dragging while the menu is open must not shove the model.
    await harness.page.mouse.move(at.x + 80, at.y + 40, { steps: 8 });
    await harness.page.waitForTimeout(200);
    const after = await harness.page.evaluate(() => ({
      x: (document.getElementById('x') as HTMLInputElement).value,
      y: (document.getElementById('y') as HTMLInputElement).value,
      rotation: (document.getElementById('rotation') as HTMLInputElement).value,
    }));
    expect(after).toEqual(before);
    await harness.page.keyboard.press('Escape');
    await harness.page.mouse.up();
    expect(await pickerRows()).toEqual([]);
    void read;
  }, 240_000);

  it('closes on Escape leaving the selection and placements alone', async () => {
    await setup();
    const before = { active: await activeGroupId(), builds: await previewBuilds() };
    const point = (await overlapPoint(3))!;
    const at = await clientPoint(point[0], point[1]);
    await hold(at);
    expect(await pickerRows()).toHaveLength(3);
    await harness.page.keyboard.press('Escape');
    await harness.page.mouse.up();
    expect(await pickerRows()).toEqual([]);
    expect(await activeGroupId()).toBe(before.active);
    // Opening and closing a menu rebuilds no geometry.
    expect(await previewBuilds()).toBe(before.builds);
  }, 240_000);
});

describe('click and hover select without re-clipping', () => {
  it('clicking a group on the model makes it active without a preview rebuild', async () => {
    await setup();
    const buildsBefore = await previewBuilds();
    const depthBefore = await undoDepth();

    // Click where the topmost group is the only one, so the click is unambiguous.
    const top = (await harness.page.evaluate(() => window.inlayr.faces()[0]!.groups)).at(-1)!;
    const topRowId = await harness.page.evaluate(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('#groups fieldset')];
      return rows.at(-1)!.dataset.id!;
    });
    const point = await groupPoint(topRowId);
    expect(point).not.toBeNull();
    const at = await clientPoint(point![0], point![1]);
    await harness.page.mouse.click(at.x, at.y);
    await harness.page.waitForTimeout(250);
    expect(await activeGroupId()).toBe(topRowId);

    // Selecting is not a geometry change: no clip ran, and no undo step was added.
    // The undo depth is the check; the button is already enabled by the SVG import,
    // which is itself an undoable edit.
    expect(await previewBuilds()).toBe(buildsBefore);
    expect(await undoDepth()).toBe(depthBefore);
    // The row reflects it.
    const selected = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#groups fieldset.selected input.name')]
        .map((node) => (node as HTMLInputElement).value));
    expect(selected.length).toBe(1);
    void top;
  }, 240_000);

  it('clicking a group row selects it without re-clipping', async () => {
    await setup();
    const buildsBefore = await previewBuilds();
    const target = await harness.page.evaluate(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('#groups fieldset')];
      const row = rows.find((entry) => !entry.classList.contains('selected')) ?? rows[0]!;
      row.click();
      return row.dataset.id!;
    });
    await harness.page.waitForTimeout(200);
    expect(await activeGroupId()).toBe(target);
    expect(await previewBuilds()).toBe(buildsBefore);
  }, 240_000);

  it('moving the pointer onto a group outlines it within a frame (AC2)', async () => {
    await setup();
    const ids = await harness.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#groups fieldset')].map((row) => row.dataset.id!));
    const active = await activeGroupId();
    // A point inside only B: it must not be topmost-covered, so groupPoint found it.
    const point = await groupPoint(ids[1]!);
    expect(point).not.toBeNull();
    const at = await clientPoint(point![0], point![1]);
    const buildsBefore = await previewBuilds();
    const depthBefore = await undoDepth();

    await harness.page.mouse.move(at.x, at.y);
    // One animation frame resolves hover; two covers scheduling jitter.
    await harness.page.waitForFunction(() => window.inlayr.hoveredGroupId() !== null, undefined, { timeout: 10_000 });
    expect(await hoveredGroupId()).toBe(ids[1]);
    // Hover shows, it does not act: the active group and its handles stay.
    expect(await activeGroupId()).toBe(active);
    // The outline is actually drawn, not just promised by the hook.
    expect(await hoverOutlineDrawn()).toBe(true);

    // AC3: hovering changed no state — no rebuild, no undo step.
    await harness.page.mouse.move(at.x + 40, at.y, { steps: 5 });
    await harness.page.mouse.move(at.x - 40, at.y, { steps: 5 });
    expect(await previewBuilds()).toBe(buildsBefore);
    expect(await undoDepth()).toBe(depthBefore);
  }, 240_000);

  it('hovering a group row outlines that group; leaving the list clears it (AC8)', async () => {
    await setup();
    await openSection(harness.page, 'facesSection');
    const target = await harness.page.evaluate(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('#groups fieldset')];
      const row = rows.find((entry) => !entry.classList.contains('selected')) ?? rows[1]!;
      return row.dataset.id!;
    });
    const row = harness.page.locator(`#groups fieldset[data-id="${target}"]`);
    await row.hover();
    await harness.page.waitForFunction((id) => window.inlayr.hoveredGroupId() === id, target, { timeout: 10_000 });
    expect(await hoverOutlineDrawn()).toBe(true);
    // Leaving the list clears the outline: move onto a face row, which is not a group.
    await harness.page.locator('#faces .face .activate').hover();
    await harness.page.waitForFunction(() => window.inlayr.hoveredGroupId() === null, undefined, { timeout: 10_000 });
    expect(await hoverOutlineDrawn()).toBe(false);
  }, 240_000);
});

describe('active, also-selected and hover read as three ranks', () => {
  it('marks the active group while the pointer is elsewhere, and keeps hover a lower rank', async () => {
    await setup();
    const ids = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')].map((row) => row.dataset.id!));
    // The first group is active without a click: the fallback the handles and the
    // Placement fields already follow (spec 0011).
    expect(await activeGroupId()).toBe(ids[0]);
    expect(await activeOutlineDrawn()).toBe(true);
    expect(await selectionOutlineIds()).toEqual([]);
    expect(await cardRanks()).toEqual(['active', 'idle', 'idle']);

    // Hovering another group adds the candidate outline and leaves the active one
    // drawn: the two states are on screen at the same time, so they must be
    // distinguishable rather than one replacing the other.
    const point = await groupPoint(ids[1]!);
    const at = await clientPoint(point![0], point![1]);
    await harness.page.mouse.move(at.x, at.y);
    await harness.page.waitForFunction((id) => window.inlayr.hoveredGroupId() === id, ids[1], { timeout: 10_000 });
    expect(await hoverOutlineDrawn()).toBe(true);
    expect(await activeOutlineDrawn()).toBe(true);
    // Hover never becomes a selection.
    expect(await activeGroupId()).toBe(ids[0]);
    expect(await cardRanks()).toEqual(['active', 'idle', 'idle']);
  }, 240_000);

  it('draws no hover outline over a group that is already selected', async () => {
    await setup();
    const active = (await activeGroupId())!;
    const point = await groupPoint(active);
    expect(point).not.toBeNull();
    const at = await clientPoint(point![0], point![1]);
    await harness.page.mouse.move(at.x, at.y);
    await harness.page.waitForFunction(() => window.inlayr.hoveredGroupId() !== null, undefined, { timeout: 10_000 });
    // The pointer is on the active group, so its hover resolves but nothing extra is
    // drawn: a dotted outline over the solid one would read as a second state.
    expect(await hoveredGroupId()).toBe(active);
    expect(await hoverOutlineDrawn()).toBe(false);
    expect(await activeOutlineDrawn()).toBe(true);
  }, 240_000);

  it('draws a dashed outline and a card rank for every extra selected group', async () => {
    await setup();
    const ids = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')].map((row) => row.dataset.id!));
    await harness.page.evaluate((id) => {
      const row = document.querySelector<HTMLElement>(`#groups fieldset[data-id="${id}"]`)!;
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    }, ids[1]!);
    await harness.page.waitForFunction(() => window.inlayr.selectionOutlineIds().length === 1, undefined, { timeout: 10_000 });
    // ⇧-click adds a second rank instead of replacing the active one: the active
    // group keeps its solid outline and its card, the extra gets the dashed pair.
    expect(await activeGroupId()).toBe(ids[0]);
    expect(await selectionOutlineIds()).toEqual([ids[1]]);
    expect(await activeOutlineDrawn()).toBe(true);
    expect(await cardRanks()).toEqual(['active', 'selected', 'idle']);
    // The card says in words what its rank means, so the border style is not the
    // only signal a user has to interpret.
    const tags = await harness.page.locator('#groups .activeTag').allInnerTexts();
    expect(tags[0]).toContain('Active group');
    expect(tags[1]).toContain('Also selected');

    // Picking a single group again clears the second rank everywhere.
    await harness.page.evaluate((id) => document.querySelector<HTMLElement>(`#groups fieldset[data-id="${id}"]`)!.click(), ids[2]!);
    await harness.page.waitForFunction(() => window.inlayr.selectionOutlineIds().length === 0, undefined, { timeout: 10_000 });
    expect(await cardRanks()).toEqual(['idle', 'idle', 'active']);
  }, 240_000);

  it('selects from the keyboard, and announces which card is active', async () => {
    await setup();
    const ids = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')].map((row) => row.dataset.id!));
    // The active card is announced, not just styled: aria-current is what a screen
    // reader reports as "the one in effect".
    expect(await harness.page.evaluate(() =>
      document.querySelector<HTMLElement>('#groups fieldset.active')!.getAttribute('aria-current'))).toBe('true');

    // A card is focusable and selects on Enter, so the selection is not mouse-only.
    const second = harness.page.locator(`#groups fieldset[data-id="${ids[1]}"]`);
    await second.focus();
    await harness.page.keyboard.press('Enter');
    await harness.page.waitForFunction((id) => window.inlayr.activeGroupId() === id, ids[1], { timeout: 10_000 });
    expect(await cardRanks()).toEqual(['idle', 'active', 'idle']);
    expect(await activeOutlineDrawn()).toBe(true);

    // ⇧+Enter adds a second rank, exactly as ⇧-click does, and focus survives the
    // list rebuild that the selection triggers — otherwise the next key lands
    // nowhere and a keyboard user can select only once.
    const third = harness.page.locator(`#groups fieldset[data-id="${ids[2]}"]`);
    await third.focus();
    await harness.page.keyboard.press('Shift+Enter');
    await harness.page.waitForFunction(() => window.inlayr.selectionOutlineIds().length === 1, undefined, { timeout: 10_000 });
    expect(await cardRanks()).toEqual(['idle', 'active', 'selected']);
    expect(await harness.page.evaluate(() => document.activeElement?.getAttribute('data-id'))).toBe(ids[2]);
    // And ⇧+Enter again takes it back off: the toggle is symmetric from the keyboard.
    await harness.page.keyboard.press('Shift+Enter');
    await harness.page.waitForFunction(() => window.inlayr.selectionOutlineIds().length === 0, undefined, { timeout: 10_000 });
    expect(await cardRanks()).toEqual(['idle', 'active', 'idle']);
  }, 240_000);

  it('says on the card why a group exports nothing, without a rebuild', async () => {
    await setup();
    const ids = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')].map((row) => row.dataset.id!));
    const card = (id: string) => harness.page.locator(`#groups fieldset[data-id="${id}"]`);
    expect(await card(ids[2]!).locator('.stateLine').isVisible()).toBe(false);
    // All-groups scope folds the cards to a summary line (spec 0012), so open this
    // one to reach its depth and visibility controls.
    await card(ids[2]!).locator('.fold').click();

    // Zero depth excludes the group; the card must say so immediately, not only
    // after the next selection rebuild, and the fading alone must not be the only
    // signal.
    await editNumber(card(ids[2]!).locator('.depth'), '0');
    expect(await card(ids[2]!).locator('.stateBadge').innerText()).toBe('Excluded · saved -0.50 mm inward');
    expect(await card(ids[2]!).evaluate((row) => row.classList.contains('excluded'))).toBe(true);

    await card(ids[2]!).locator('.visible').uncheck();
    expect(await card(ids[2]!).locator('.stateBadge').innerText()).toBe('Hidden · excluded · saved -0.50 mm inward');

    // Reviving the depth and visibility clears it again.
    await card(ids[2]!).locator('.visible').check();
    await editNumber(card(ids[2]!).locator('.depth'), '-0.5');
    await harness.page.waitForFunction((id) =>
      !document.querySelector(`#groups fieldset[data-id="${id}"]`)!.classList.contains('excluded'),
    ids[2], { timeout: 10_000 });
    expect(await card(ids[2]!).locator('.stateLine').isVisible()).toBe(false);
  }, 240_000);

  it('names the group a picker row would replace', async () => {
    await setup();
    const stack = (await overlapPoint(3))!;
    const at = await clientPoint(stack[0], stack[1]);
    await hold(at);
    expect(await pickerRows()).toHaveLength(3);
    // The menu is about changing a choice, so the row that is already active says so
    // and the arrow-key row is marked independently of it.
    const state = await harness.page.evaluate(() => {
      const menu = document.querySelector<HTMLElement>('.group-picker')!;
      const named = menu.getAttribute('aria-activedescendant');
      return {
        current: [...document.querySelectorAll<HTMLElement>('.group-picker .row')]
          .filter((row) => row.dataset.current === 'true').map((row) => row.querySelector('.name')!.textContent),
        activeName: document.querySelector<HTMLInputElement>('#groups fieldset.active .name')?.value ?? null,
        role: menu.getAttribute('role'),
        itemRoles: [...menu.querySelectorAll('[role]')].map((node) => node.getAttribute('role')),
        // The ARIA claim is only real if the element carrying
        // aria-activedescendant is itself focused and the id resolves to a row.
        focused: document.activeElement === menu,
        resolvesToRow: Boolean(named && menu.querySelector(`#${CSS.escape(named)}`)),
        activeDescendant: named,
        highlighted: document.querySelectorAll('.group-picker .row.highlight').length,
      };
    });
    expect(state.current).toEqual([state.activeName]);
    expect(state.role).toBe('menu');
    expect(state.itemRoles.every((role) => role === 'menuitem')).toBe(true);
    // A listbox that never takes focus carries an inert activedescendant claim; a
    // menu that takes focus and names a real row inside it is the honest pairing.
    expect(state.focused).toBe(true);
    expect(state.resolvesToRow).toBe(true);
    expect(state.activeDescendant).toBe('group-picker-row-0');
    expect(state.highlighted).toBe(1);
    await harness.page.keyboard.press('Escape');
    await harness.page.mouse.up();
    // Closing must not leave focus on a node that no longer exists.
    expect(await harness.page.evaluate(() => {
      const active = document.activeElement;
      return active === null || active.isConnected;
    })).toBe(true);
  }, 240_000);

  it('badges only the primary group "active" and the rest "selected" in a multi-selection', async () => {
    await setup();
    const ids = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')].map((row) => row.dataset.id!));
    // Two ranks at once: A is the primary (the first selected id, which is what the
    // handles and the Placement fields edit) and C is only also selected.
    await harness.page.locator(`#groups fieldset[data-id="${ids[2]}"]`).click({ modifiers: ['Shift'] });
    await harness.page.waitForFunction(() => window.inlayr.selectionOutlineIds().length === 1);
    expect(await activeGroupId()).toBe(ids[0]);
    // C is the third card, so the also-selected rank lands in the last slot.
    expect(await cardRanks()).toEqual(['active', 'idle', 'selected']);

    const stack = (await overlapPoint(3))!;
    await hold(await clientPoint(stack[0], stack[1]));
    expect(await pickerRows()).toHaveLength(3);
    // The menu answers "which of these am I changing?" for every selected row, and
    // only one row may ever look primary. Before item 65 was answered every selected
    // row claimed "active", which misdescribed the group the fields would not edit.
    const badges = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.group-picker .row')].map((row) => ({
        name: row.querySelector('.name')!.textContent,
        current: row.dataset.current === 'true',
        selected: row.dataset.selected === 'true',
        badge: row.querySelector('.currentBadge')?.textContent ?? null,
      })));
    // Rows are topmost first, so the stack reads C, B, A: only A is primary and only
    // C is the also-selected one; B, which is under the pointer but not chosen, is
    // neither and must not borrow either word.
    expect(badges.map((row) => row.name)).toEqual(['C', 'B', 'A']);
    expect(badges.map((row) => row.badge)).toEqual(['selected', null, 'active']);
    // Exactly one primary, and the also-selected row says "selected" in words.
    expect(badges.filter((row) => row.badge === 'active')).toHaveLength(1);
    expect(badges.filter((row) => row.badge === 'selected')).toHaveLength(1);
    expect(badges.filter((row) => row.badge === null)).toHaveLength(1);
    // The two ranks are carried by data, so the styling is not the only claim.
    expect(badges.find((row) => row.badge === 'active')).toMatchObject({ current: true, selected: false });
    expect(badges.find((row) => row.badge === 'selected')).toMatchObject({ current: false, selected: true });
    await harness.page.keyboard.press('Escape');
    await harness.page.mouse.up();
    // Escape changed nothing: the two ranks survive the cancelled menu.
    expect(await cardRanks()).toEqual(['active', 'idle', 'selected']);
  }, 240_000);
});

describe('press-drag moves the pressed group (AC6)', () => {
  /** Every group's own placement, in row order: the shared layer is read separately. */
  const placements = () => harness.page.evaluate(() =>
    window.inlayr.faces()[0]!.groups.map((name) => window.inlayr.groupPlacement(window.inlayr.activeFaceId()!, name)));

  it('in Active-group scope a move-press on a non-active group drags that group alone', async () => {
    await setup();
    await harness.page.locator('input[name=scope][value=group]').check();
    const ids = await harness.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#groups fieldset')].map((row) => row.dataset.id!));
    const before = await placements();
    // B is not active (A is, as the first imported group) and overlaps A: press on it.
    const active = await activeGroupId();
    expect(active).toBe(ids[0]);
    const pressed = ids[1]!;
    expect(pressed).not.toBe(active);

    // Handles win over artwork (spec 0011 AC7), and A's ring reaches over B, so
    // the press must land on a part of B clear of every grab area — otherwise the
    // same gesture legitimately rotates A instead.
    const at = await clearPointOn(pressed);
    const origin = await harness.pointOnFace(0, 0);
    const unit = await harness.pointOnFace(1, 0);
    const pxPerMm = unit.x - origin.x;

    await harness.page.mouse.move(at.x, at.y);
    await harness.page.mouse.down();
    // Moving within the click threshold selects B; past it the drag runs.
    await harness.page.mouse.move(at.x + pxPerMm * 10, at.y, { steps: 10 });
    await harness.page.mouse.up();
    await harness.page.waitForTimeout(300);

    const after = await placements();
    // B moved 10 mm along u in face-plane millimetres; its own placement lives in the
    // shared layer's units, so the same 10 mm is 10/scale in those units.
    const shared = await harness.page.evaluate(() => window.inlayr.faceShared(window.inlayr.activeFaceId()!));
    const scale = (shared!.scaleX + shared!.scaleY) / 2 || 1;
    expect(after[1]!.x - before[1]!.x).toBeCloseTo(10 / scale, 1);
    // Everyone else is untouched.
    for (const index of [0, 2]) expect(after[index]).toEqual(before[index]);
    // And B stayed active after the gesture.
    expect(await activeGroupId()).toBe(pressed);
  }, 240_000);

  it('hides the empty face’s tint behind the part', async () => {
    const { page } = harness;
    await harness.upload('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face');
    await page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    /** Green minus blue beside the model's centre: the bare grey part is slightly blue. */
    const tint = async (view: 'top' | 'bottom') => {
      await page.evaluate((name) => window.inlayr.setView(name), view);
      await page.mouse.move(400, 880);
      await page.waitForFunction(() => !window.inlayr.cameraState().moving);
      await page.waitForTimeout(200);
      const box = (await page.evaluate(() => window.inlayr.modelScreenBox()))!;
      const png = await page.screenshot({ clip: { x: box.x + box.width / 2 - 40, y: box.y + box.height / 2 - 40, width: 8, height: 8 } });
      return page.evaluate(async (data) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const context = new OffscreenCanvas(8, 8).getContext('2d')!;
        context.drawImage(image, 0, 0);
        const [, green, blue] = context.getImageData(4, 4, 1, 1).data;
        return green! - blue!;
      }, png.toString('base64'));
    };
    expect(await tint('top')).toBeGreaterThan(20);
    expect(await tint('bottom')).toBeLessThan(0);
  }, 240_000);

  it('in All-groups scope the same gesture moves every group', async () => {
    await setup();
    const ids = await harness.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#groups fieldset')].map((row) => row.dataset.id!));
    const active = await activeGroupId();
    const pressed = ids[1]!;
    const before = await placements();

    const at = await clientPoint(...(await groupPoint(pressed))!);
    const origin = await harness.pointOnFace(0, 0);
    const unit = await harness.pointOnFace(1, 0);
    const pxPerMm = unit.x - origin.x;

    await harness.page.mouse.move(at.x, at.y);
    await harness.page.mouse.down();
    await harness.page.mouse.move(at.x + pxPerMm * 10, at.y, { steps: 10 });
    await harness.page.mouse.up();
    await harness.page.waitForTimeout(300);

    // The shared layer moved 10 mm; every group's placement is untouched, so a
    // group's absolute placement moved with it. The selection is unchanged too.
    const shared = await harness.page.evaluate(() => window.inlayr.faceShared(window.inlayr.activeFaceId()!));
    expect(shared!.x).not.toBe(0);
    const after = await placements();
    for (const index of [0, 1, 2]) expect(after[index]).toEqual(before[index]);
    expect(await activeGroupId()).toBe(active);
  }, 240_000);
});

describe('a click on the model is not a drag', () => {
  const ids = () => harness.page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')].map((row) => row.dataset.id!));
  /** Everything a press could move: the shared layer and each group's own placement. */
  const layout = () => harness.page.evaluate(() => {
    const id = window.inlayr.activeFaceId()!;
    return { shared: window.inlayr.faceShared(id), groups: window.inlayr.faces()[0]!.groups.map((name) => window.inlayr.groupPlacement(id, name)) };
  });
  /** Presses `groupId`, moves by `dx`, `dy` pixels and releases, with `modifier` held throughout. */
  async function press(groupId: string, dx = 0, dy = 0, modifier?: 'Shift' | 'ControlOrMeta'): Promise<void> {
    const { page } = harness;
    const at = await clearPointOn(groupId);
    if (modifier) await page.keyboard.down(modifier);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    if (dx || dy) await page.mouse.move(at.x + dx, at.y + dy, { steps: 3 });
    await page.mouse.up();
    if (modifier) await page.keyboard.up(modifier);
    await page.waitForTimeout(100);
  }

  it('a slip of 3 pixels moves nothing and adds no undo step (AC17)', async () => {
    await setup();
    const [a, b, c] = await ids();
    const before = await layout(), depth = await undoDepth();
    const unchanged = async () => {
      expect(await layout()).toEqual(before);
      expect(await undoDepth()).toBe(depth);
    };
    // All groups.
    await press(b!, 3);
    await unchanged();
    // One group: the slip still selects what was clicked.
    await harness.page.locator('input[name=scope][value=group]').check();
    await press(c!, 0, 3);
    await unchanged();
    expect(await activeGroupId()).toBe(c);
    await press(c!, 3);
    await unchanged();
    // Several.
    await harness.page.locator(`#groups fieldset[data-id="${a}"]`).click({ modifiers: ['Shift'] });
    expect(await cardRanks()).toEqual(['selected', 'idle', 'active']);
    await press(c!, -3);
    await unchanged();
    // The rotate gesture waits for the same distance, and is still the click that toggles.
    await press(c!, 3, 0, 'ControlOrMeta');
    await unchanged();
    expect(await cardRanks()).toEqual(['idle', 'idle', 'idle']);
  }, 240_000);

  it('⇧-click on the model adds a group and removes it again (AC18)', async () => {
    await setup();
    await harness.page.locator('input[name=scope][value=group]').check();
    const [a, b] = await ids();
    await press(a!);
    const depth = await undoDepth();
    await press(b!, 0, 0, 'Shift');
    expect(await cardRanks()).toEqual(['active', 'selected', 'idle']);
    // A slip is still the same click.
    await press(b!, 3, 0, 'Shift');
    expect(await cardRanks()).toEqual(['active', 'idle', 'idle']);
    expect(await undoDepth()).toBe(depth);
  }, 240_000);

  it('⇧-drag on a group that is not selected still moves that group, along one axis (AC18)', async () => {
    await setup();
    await harness.page.locator('input[name=scope][value=group]').check();
    const [a, b] = await ids();
    await press(a!);
    const before = await layout(), depth = await undoDepth();
    await press(b!, 60, 12, 'Shift');
    const after = await layout();
    expect(await cardRanks()).toEqual(['idle', 'active', 'idle']);
    expect(after.groups[1]!.x).toBeGreaterThan(before.groups[1]!.x);
    expect(after.groups[1]!.y).toBeCloseTo(before.groups[1]!.y, 6);
    for (const index of [0, 2]) expect(after.groups[index]).toEqual(before.groups[index]);
    expect(await undoDepth()).toBe(depth + 1);

    // Dragged out and back to where it was pressed: a drag, not the click that toggles.
    const { page } = harness, at = await clearPointOn(a!);
    await page.keyboard.down('Shift');
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 40, at.y, { steps: 3 });
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    expect(await cardRanks()).toEqual(['active', 'idle', 'idle']);
  }, 240_000);
});
