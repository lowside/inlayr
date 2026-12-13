/**
 * Hover, click-to-select and the click-and-hold group picker — spec 0011.
 *
 * The picker is the discoverable answer to "the group I want is underneath this one",
 * so these drive the real pointer: hold still for 350 ms, see the list, choose a row.
 */

import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, overlappingGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string) =>
  harness.page.waitForFunction((needle) => document.getElementById('status')!.textContent!.includes(needle), text, { timeout: 60_000 });

const pickerRows = () => harness.page.evaluate(() => window.inlayr.pickerRows());
const activeGroupId = () => harness.page.evaluate(() => window.inlayr.activeGroupId());
const previewBuilds = () => harness.page.evaluate(() => window.inlayr.previewBuilds());
const hoveredGroupId = () => harness.page.evaluate(() => window.inlayr.hoveredGroupId());
const hoverOutlineDrawn = () => harness.page.evaluate(() => window.inlayr.hoverOutlineDrawn());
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
        if (window.inlayr.groupsAtPoint(u, v)[0] !== id) continue;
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
    // A quick click is a selection, not a menu, even on the stack.
    const stack = (await overlapPoint(3))!;
    const centre = await clientPoint(stack[0], stack[1]);
    await harness.page.mouse.click(centre.x, centre.y);
    await harness.page.waitForTimeout(500);
    expect(await pickerRows()).toEqual([]);

    // A point inside exactly one group offers nothing to choose between.
    const soloId = (await harness.page.evaluate(() => window.inlayr.faces()[0]!.groups))[0]!;
    const soloName = await harness.page.evaluate((name) => name, soloId);
    void soloName;
    const soloPoint = await groupPoint(`group-1`);
    expect(soloPoint).not.toBeNull();
    const onlyOne = await groupsAtPoint(soloPoint![0], soloPoint![1]);
    expect(onlyOne.length).toBe(1);
    const solo = await clientPoint(soloPoint![0], soloPoint![1]);
    await hold(solo);
    expect(await pickerRows()).toEqual([]);
    await harness.page.mouse.up();

    // Pressing a handle and waiting must start no menu, so handles keep winning.
    const handles = await harness.page.evaluate(() => window.inlayr.handles());
    const corner = await clientPoint(handles!.corners[0]![0], handles!.corners[0]![1]);
    await hold(corner);
    expect(await pickerRows()).toEqual([]);
    await harness.page.mouse.up();
  }, 240_000);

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
