/**
 * End-to-end: several selected groups moved, turned and sized as one piece (spec 0051).
 *
 * Three groups are selected and a fourth, drawn last and lying over the third, is
 * left alone. Places are read as points of each group on the face, in millimetres.
 */

import { mkdir, readFile } from 'node:fs/promises';
import type { Locator } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { effectivePlacement, placeContour, type Placement } from '../../src/core/groups';
import { editNumber, openSection, startHarness, type Harness } from './harness';
import { boxStl } from './fixtures';

const plateSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 -15 40 30">
  <g id="A"><rect x="-14" y="-10" width="8" height="6" fill="#ff0000"/></g>
  <g id="B"><rect x="-4" y="-10" width="8" height="6" fill="#00ff00"/></g>
  <g id="C"><rect x="-14" y="0" width="10" height="8" fill="#0000ff"/></g>
  <g id="D"><rect x="-8" y="3" width="16" height="4" fill="#ffff00"/></g>
</svg>`;
const NAMES = ['A', 'B', 'C', 'D'];

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string) =>
  harness.page.waitForFunction((needle) => document.getElementById('statusItems')!.innerText.includes(needle), text, { timeout: 60_000 });

type Point = [number, number];

const undoDepth = () => harness.page.evaluate(() => window.inlayr.undoDepth());
const sizeState = () => harness.page.evaluate(() => window.inlayr.placementSizeState());
/** The handles as drawn; they follow an edit on the next frame. */
const handles = () => harness.page.evaluate(async () => {
  for (let i = 0; i < 2; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  return window.inlayr.handles();
});
const field = (selector: string) => harness.page.locator(selector);
const type = (selector: string, value: string | number) => editNumber(field(selector), String(value));
const text = (selector: string) => harness.page.locator(selector).innerText();
const undo = () => harness.page.click('#undo');

/** The names of the selected groups, active first. */
const selection = () => harness.page.evaluate(() => window.inlayr.selectionIds().map((id) =>
  document.querySelector<HTMLInputElement>(`#groups fieldset[data-id="${id}"] .name`)!.value));

/** Each group's combined placement on the face. */
async function onFace(): Promise<Placement[]> {
  const { shared, own } = await harness.page.evaluate((names) => {
    const face = window.inlayr.activeFaceId()!;
    return { shared: window.inlayr.faceShared(face)!, own: names.map((name) => window.inlayr.groupPlacement(face, name)!) };
  }, NAMES);
  return own.map((placement) => effectivePlacement(placement, shared));
}

/** Three points fixed to each group, so a move, a turn, a resize and a stretch all show. */
const places = async (): Promise<Point[][]> =>
  (await onFace()).map((placement) => placeContour([[0, 0], [5, 0], [0, 5]], placement) as Point[]);

const around = ([u, v]: Point, [cu, cv]: Point, degrees: number, factor: number): Point => {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians) * factor, sin = Math.sin(radians) * factor;
  return [cu + (u - cu) * cos - (v - cv) * sin, cv + (u - cu) * sin + (v - cv) * cos];
};

interface Step { move?: Point; about?: Point; turn?: number; resize?: number }

/** A, B and C took the same step from `before`, and D none. */
async function expectStep(before: Point[][], { move = [0, 0], about = [0, 0], turn = 0, resize = 1 }: Step, tolerance = 0.01): Promise<void> {
  const after = await places();
  expect(after[3]).toEqual(before[3]);
  for (let group = 0; group < 3; group++) {
    before[group].forEach((point, i) => {
      const [u, v] = around(point, about, turn, resize);
      const off = Math.hypot(after[group][i][0] - u - move[0], after[group][i][1] - v - move[1]);
      expect(off, `${NAMES[group]} point ${i}`).toBeLessThan(tolerance);
    });
  }
}

/** Selects by keyboard: the first becomes the active group, the others are added. */
async function select(...names: string[]): Promise<void> {
  for (const [i, name] of names.entries()) {
    const id = await harness.page.evaluate((wanted) =>
      [...document.querySelectorAll<HTMLElement>('#groups fieldset[data-id]')]
        .find((row) => row.querySelector<HTMLInputElement>('.name')!.value === wanted)!.dataset.id, name);
    await harness.page.locator(`#groups fieldset[data-id="${id}"]`).focus();
    await harness.page.keyboard.press(i ? 'Shift+Enter' : 'Enter');
  }
  expect(await selection()).toEqual(names);
  // The next key must reach the model, not the card.
  await harness.page.evaluate(() => (document.activeElement as HTMLElement).blur());
}

async function setUp(selected = ['A', 'B', 'C']): Promise<void> {
  const { page } = harness;
  await harness.upload('#model', 'plate.stl', boxStl(80, 60, 10));
  await waitStatus('Click a flat face');
  await page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await harness.upload('#svg', 'plate.svg', plateSvg);
  await waitStatus('onto Face 1');
  await page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
  await page.check('input[name=scope][value=group]');
  await select(...selected);
}

/**
 * A face point where exactly `names` lie, topmost first, away from every handle.
 * With no names: a gap inside the box.
 */
async function clearPoint(...names: string[]): Promise<Point> {
  await handles();
  const found = await harness.page.evaluate((wanted) => {
    const nameOf = (id: string) => document.querySelector<HTMLInputElement>(`#groups fieldset[data-id="${id}"] .name`)!.value;
    const drawn = window.inlayr.handles()!;
    const screen = ([u, v]: [number, number]) => window.inlayr.faceScreenPoint(null, u, v)!;
    const grabs = [drawn.center, ...drawn.corners, ...drawn.edges].map(screen);
    const centre = screen(drawn.center), perMm = Math.hypot(screen([1, 0]).x - screen([0, 0]).x, screen([1, 0]).y - screen([0, 0]).y);
    const inside = (at: number, axis: 0 | 1) => drawn.corners.some((c) => c[axis] < at - 1) && drawn.corners.some((c) => c[axis] > at + 1);
    const is = (u: number, v: number) => window.inlayr.groupsAtPoint(u, v).map(nameOf).join() === wanted.join();
    for (let u = -38; u <= 38; u += 0.5) {
      for (let v = -28; v <= 28; v += 0.5) {
        if (!wanted.length && !(inside(u, 0) && inside(v, 1))) continue;
        if (![[0, 0], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].every(([du, dv]) => is(u + du, v + dv))) continue;
        const at = screen([u, v]);
        if (grabs.some((grab) => Math.hypot(grab.x - at.x, grab.y - at.y) < 22)) continue;
        if (drawn.ring && Math.abs(Math.hypot(at.x - centre.x, at.y - centre.y) - drawn.rotationRadius * perMm) < 16) continue;
        return [u, v] as [number, number];
      }
    }
    return null;
  }, names);
  if (!found) throw new Error(`No clear point on ${names.join() || 'a gap'}`);
  return found;
}

/** Presses at one face point, drags to another and releases; `held` sees the drag before the release. */
async function drag(from: Point, to: Point, held?: () => Promise<void>): Promise<void> {
  const { page } = harness;
  const a = await harness.pointOnFace(...from), b = await harness.pointOnFace(...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await held?.();
  await page.mouse.up();
}

async function click(at: Point): Promise<void> {
  const { x, y } = await harness.pointOnFace(...at);
  await harness.page.mouse.click(x, y);
}

const inactive = async (locator: Locator) => ({ disabled: await locator.isDisabled(), says: await describedAs(locator) });

/** What a screen reader says after the control's name. */
async function describedAs(locator: Locator): Promise<string | undefined> {
  const session = await harness.page.context().newCDPSession(harness.page);
  await locator.evaluate((element) => element.setAttribute('data-described', ''));
  const { result } = await session.send('Runtime.evaluate', { expression: 'document.querySelector("[data-described]")' });
  const { nodes } = await session.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
  await locator.evaluate((element) => element.removeAttribute('data-described'));
  await session.detach();
  return nodes[0].description?.value as string | undefined;
}

describe('pressing and dragging a selection', () => {
  it('a drag moves the selected groups and no other, in one undo step (AC1, AC17)', async () => {
    await setUp();
    const before = await places(), depth = await undoDepth();
    const from = await clearPoint('B');
    await drag(from, [from[0] + 15, from[1]]);
    await expectStep(before, { move: [15, 0] }, 0.05);
    expect(await selection()).toEqual(['A', 'B', 'C']);
    expect(await undoDepth()).toBe(depth + 1);

    // The spacing is exact: all three moved by the very same amount.
    const after = await places();
    for (const group of [1, 2]) {
      for (const axis of [0, 1]) {
        expect(after[group][0][axis] - after[0][0][axis]).toBeCloseTo(before[group][0][axis] - before[0][0][axis], 9);
      }
    }

    // Undo brings back the places and the selection of that moment.
    await select('D');
    await undo();
    expect(await places()).toEqual(before);
    expect(await selection()).toEqual(['A', 'B', 'C']);
  }, 240_000);

  it('a press keeps the selection, also under an unselected group, until a click picks one (AC7, AC8)', async () => {
    await setUp();
    let before = await places();
    const covered = await clearPoint('D', 'C');
    await drag(covered, [covered[0] + 6, covered[1]]);
    await expectStep(before, { move: [6, 0] }, 0.05);
    expect(await selection()).toEqual(['A', 'B', 'C']);

    before = await places();
    const gap = await clearPoint();
    await drag(gap, [gap[0], gap[1] - 5]);
    await expectStep(before, { move: [0, -5] }, 0.05);
    expect(await selection()).toEqual(['A', 'B', 'C']);

    // Released without moving, the press is a click: it picks the topmost group alone.
    before = await places();
    const depth = await undoDepth();
    await click(await clearPoint('D', 'C'));
    expect(await selection()).toEqual(['D']);
    await select('A', 'B', 'C');
    await click(await clearPoint('B'));
    expect(await selection()).toEqual(['B']);
    expect(await places()).toEqual(before);
    expect(await undoDepth()).toBe(depth);

    // An unselected group with no selected one under it moves alone.
    await select('A', 'B', 'C');
    const alone = await clearPoint('D');
    await drag(alone, [alone[0], alone[1] + 4]);
    const after = await places();
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(after[3][0][1] - before[3][0][1]).toBeCloseTo(4, 1);
    expect(await selection()).toEqual(['D']);
  }, 240_000);
});

describe('the fields edit a selection', () => {
  const layouts: { name: string; shared: Partial<Placement>; own: Partial<Placement>[] }[] = [
    { name: '443%, turned and mirrored', shared: { rotation: 37, scaleX: -4.43, scaleY: 4.43 }, own: NAMES.map(() => ({ scaleX: 0.3, scaleY: 0.3 })) },
    { name: 'stretched one way and turned', shared: { rotation: 37, scaleX: 4.43, scaleY: 1.2 }, own: NAMES.map(() => ({ scaleX: 0.3, scaleY: 0.5 })) },
    {
      name: 'different angles, one mirrored', shared: { rotation: -20, scaleX: 2, scaleY: 0.5 },
      own: [{ rotation: 30 }, { rotation: 75, x: 4, scaleX: 0.3 }, { rotation: -110, y: 6, scaleX: -0.7 }, { rotation: 12 }],
    },
  ];

  it.each(layouts.flatMap((layout) => [{ ...layout, units: 'metric' }, { ...layout, units: 'imperial' }]))(
    'moves, turns and resizes: $name, $units (AC2–AC5, AC26)', async ({ shared, own, units }) => {
      await setUp();
      const { page } = harness;
      // The layouts are written into a saved job, because no control mirrors one group.
      const [file] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
      const job = JSON.parse(await readFile((await file.path())!, 'utf8'));
      Object.assign(job.faces[0].shared, shared);
      job.faces[0].groups.forEach((group: { placement: Placement }, i: number) => Object.assign(group.placement, own[i]));
      await harness.upload('#projectFile', 'job.inlayr', JSON.stringify(job));
      await waitStatus('Opened');
      const inches = units === 'imperial';
      if (inches) {
        await openSection(page, 'settingsSection');
        await page.selectOption('#units', 'imperial');
      }
      await page.check('input[name=scope][value=group]');
      await select('A', 'B', 'C');
      const mm = (shown: string) => Number(shown) * (inches ? 25.4 : 1);

      for (const [axis, typed] of [['x', inches ? '0.250' : '7.50'], ['y', inches ? '-0.125' : '-3.25']] as const) {
        const before = await places();
        const from = (await onFace())[0][axis];
        await type(`#${axis}`, typed);
        await expectStep(before, { move: axis === 'x' ? [mm(typed) - from, 0] : [0, mm(typed) - from] });
        expect(await field(`#${axis}`).inputValue()).toBe(typed);
      }

      for (const [selector, side] of [['.widthInput', 'width'], ['.heightInput', 'height']] as const) {
        const before = await places(), { dimensions } = await sizeState(), about = (await handles())!.center;
        const typed = (dimensions[side] * 2 / (inches ? 25.4 : 1)).toFixed(inches ? 3 : 2);
        await type(selector, typed);
        await expectStep(before, { about, resize: mm(typed) / dimensions[side] });
        expect(await field(selector).inputValue()).toBe(typed);
      }

      const start = await places(), { dimensions } = await sizeState(), about = (await handles())!.center;
      const own0 = Number(await field('#rotation').inputValue());
      await type('#rotation', own0 + 90);
      await expectStep(start, { about, turn: 90 });
      expect(Number(await field('#rotation').inputValue())).toBe(own0 + 90);
      expect((await sizeState()).dimensions.width).toBeCloseTo(dimensions.width, 6);
      expect((await sizeState()).dimensions.height).toBeCloseTo(dimensions.height, 6);
      await type('#rotation', own0);
      await expectStep(start, {});
    }, 240_000,
  );

  it('each field edit is one undo step, and typing what is shown adds none (AC17)', async () => {
    await setUp();
    const steps: [string, string][] = [['#x', '3'], ['#y', '-2'], ['#rotation', '25'], ['.widthInput', '30'], ['.widthInput', '24'], ['.heightInput', '12']];
    for (const [selector, value] of steps) {
      const before = await places(), depth = await undoDepth();
      await type(selector, value);
      expect(await undoDepth(), selector).toBe(depth + 1);
      const after = await places();
      await undo();
      expect(await places(), selector).toEqual(before);
      await harness.page.click('#redo');
      expect(await places(), selector).toEqual(after);
      await field(selector).fill(await field(selector).inputValue());
      await harness.page.keyboard.press('Enter');
      expect(await undoDepth(), selector).toBe(depth + 1);
    }
  }, 240_000);

  it('X and Y read the group clicked last without ⇧, and stay when others are added, hidden or dropped (AC6, AC31)', async () => {
    await setUp(['B']);
    await type('#x', '4');
    await type('#rotation', '20');
    const shown = async () => Promise.all(['#x', '#y', '#rotation'].map((selector) => field(selector).inputValue()));
    const card = (name: string) => harness.page.evaluate((wanted) =>
      [...document.querySelectorAll<HTMLElement>('#groups fieldset')]
        .find((row) => row.querySelector<HTMLInputElement>('.name')!.value === wanted)!.querySelector<HTMLElement>('.summaryText')!.innerText, name);
    const before = await shown(), start = await places();
    expect(before).toEqual(['4.00', before[1], '20.0']);

    await select('B', 'A');
    expect(await shown()).toEqual(before);
    await select('B', 'A', 'C');
    expect(await shown()).toEqual(before);
    expect(await card('B')).toContain(`x ${Number(before[0]).toFixed(1)} · y ${Number(before[1]).toFixed(1)}`);

    // Taking the active group out makes the next one active. Nothing moves.
    const b = await clearPoint('B');
    await harness.page.keyboard.down('Shift');
    await click(b);
    await harness.page.keyboard.up('Shift');
    expect(await selection()).toEqual(['A', 'C']);
    expect(await shown()).not.toEqual(before);
    expect(await text('#xScope')).toBe('A');
    await select('A', 'B', 'C');
    expect(await text('#xScope')).toBe('A');
    expect(await places()).toEqual(start);
  }, 240_000);

  it('a hidden group moves along but is not measured; with all hidden the fields still work (AC6, AC16)', async () => {
    await setUp();
    const { page } = harness;
    const hide = async (name: string) => {
      const row = page.locator('#groups fieldset[data-id]').nth(NAMES.indexOf(name));
      if (!(await row.locator('.visible').isVisible())) await row.locator('.fold').click();
      await row.locator('.visible').uncheck();
      expect(await selection()).toEqual(['A', 'B', 'C']);
    };
    const shown = async () => Promise.all(['#x', '#y', '#rotation'].map((selector) => field(selector).inputValue()));
    const at = await shown(), whole = (await sizeState()).dimensions;
    await hide('B');
    expect(await shown()).toEqual(at);
    // A and C share a left edge, and C is the wider by 10 to 8 units; B reached 18.
    expect((await sizeState()).dimensions.width / whole.width).toBeCloseTo(10 / 18, 6);
    const before = await places();
    await type('#x', '5');
    await expectStep(before, { move: [5 - Number(at[0]), 0] });

    await hide('A');
    await hide('C');
    expect(await handles()).toBeNull();
    expect((await sizeState()).dimensions.width).toBeCloseTo(whole.width, 6);
    const width = whole.width * 1.5, last = await places();
    await type('.widthInput', width.toFixed(2));
    expect((await sizeState()).dimensions.width).toBeCloseTo(Number(width.toFixed(2)), 6);
    expect((await places())[0]).not.toEqual(last[0]);
    expect((await places())[3]).toEqual(last[3]);
  }, 240_000);
});

describe('after Generate, an edit redraws the artwork (spec 0013 AC8, #196)', () => {
  const COLOURS = ['#ff0000', '#00ff00', '#0000ff', '#ffff00'];
  type Box = { min: number[]; max: number[] };

  /** The box of each group's coloured body as drawn, in model millimetres. */
  const drawn = async (): Promise<Box[]> => {
    const bounds = await harness.page.evaluate(async () => {
      for (let i = 0; i < 2; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
      return window.inlayr.previewBounds();
    });
    return COLOURS.map((colour) => {
      const { min, max } = bounds.find(({ color }) => color === colour)!;
      return { min, max };
    });
  };
  const off = (a: Box, b: Box) => Math.max(...[...a.min, ...a.max].map((at, i) => Math.abs(at - [...b.min, ...b.max][i])));

  const generate = async () => {
    await harness.page.click('#generate');
    await harness.page.waitForFunction(() => window.inlayr.viewMode() === 'result', undefined, { timeout: 60_000 });
  };

  /** Set to a folder to save the pictures a PR needs. */
  const shoot = async (name: string) => {
    const folder = process.env.INLAYR_SHOTS;
    if (!folder) return;
    await mkdir(folder, { recursive: true });
    await harness.page.screenshot({ path: `${folder}/${name}.png` });
  };

  const cases: { name: string; select: string[]; moves: number[]; steps: [string, string][] }[] = [
    {
      name: 'one group', select: ['A'], moves: [0],
      steps: [['#x', '7.5'], ['#y', '-4'], ['#rotation', '30'], ['#scaleX', '150'], ['#scaleY', '70'], ['.widthInput', '9'], ['.heightInput', '5'], ['#depth', '-1.5'], ['#reset', '']],
    },
    {
      name: 'every selected group', select: ['A', 'B'], moves: [0, 1],
      steps: [['#x', '7.5'], ['#y', '-4'], ['#rotation', '30'], ['.widthInput', '15'], ['.heightInput', '8'], ['#reset', '']],
    },
  ];

  it.each(cases)('$name, from each Placement control', async ({ name, select: names, moves, steps }) => {
    await setUp(names);
    const { page } = harness;
    for (const [selector, value] of steps) {
      await generate();
      const before = await drawn();
      if (selector === '#x') await shoot(`0013-edit-after-generate-${name.replaceAll(' ', '-')}-1`);
      if (value) await type(selector, value);
      else await page.click(selector);
      const after = await drawn();
      if (selector === '#x') await shoot(`0013-edit-after-generate-${name.replaceAll(' ', '-')}-2`);
      for (const [group, box] of after.entries()) {
        const change = off(box, before[group]);
        if (moves.includes(group)) expect(change, `${selector} redraws ${NAMES[group]}`).toBeGreaterThan(0.2);
        else expect(change, `${selector} leaves ${NAMES[group]}`).toBeLessThan(0.05);
      }

      // Switching Draft preview off and on draws everything afresh, so it says where the artwork belongs.
      for (let i = 0; i < 2; i++) {
        await page.locator('#draft').evaluate((box) => (box as HTMLInputElement).click());
        await drawn();
      }
      const fresh = await drawn();
      for (const [group, box] of after.entries()) expect(off(box, fresh[group]), `${selector} places ${NAMES[group]}`).toBeLessThan(0.001);
    }
  }, 240_000);

  it('rebuilds the draft once, then only moves it', async () => {
    await setUp(['A', 'B']);
    await generate();
    await type('#x', '3');
    const start = await drawn();
    const builds = await harness.page.evaluate(() => window.inlayr.previewBuilds());
    await type('#x', '5');
    const moved = await drawn();
    for (const group of [0, 1]) expect(moved[group].min[0] - start[group].min[0]).toBeCloseTo(2, 3);
    expect(await harness.page.evaluate(() => window.inlayr.previewBuilds())).toBe(builds);
  }, 240_000);
});

describe('the Placement panel names what it edits', () => {
  it('with several selected, then with one again (AC12, AC14, AC29)', async () => {
    await setUp();
    const { page } = harness;
    const tags = () => page.locator('#groups .activeTag').allInnerTexts();
    expect(await text('#transformFor')).toBe('· 3 groups');
    expect(await text('#placementLine')).toBe('3 groups move, turn and resize together. X, Y and Rotation are those of A.');
    for (const id of ['x', 'y', 'rotation']) expect(await text(`#${id}Scope`)).toBe('A');
    for (const id of ['scaleX', 'scaleY']) {
      expect(await text(`#${id}Scope`)).toBe('use Width');
      expect(await field(`#${id}`).inputValue()).toBe('');
      expect(await inactive(field(`#${id}`))).toEqual({ disabled: true, says: 'Several groups keep their proportions. Use Width or Height.' });
    }
    expect(await field('.lockInput').isChecked()).toBe(true);
    expect(await inactive(field('.lockInput'))).toEqual({ disabled: true, says: 'Several groups keep their proportions.' });
    expect(await tags()).toEqual(['Active group · Placement edits the 3 selected groups', 'Also selected · moves with A', 'Also selected · moves with A']);

    expect(await text('#depthScope')).toBe('A only');
    const depths = () => page.evaluate((names) => names.map((name) => window.inlayr.groupDepth(window.inlayr.activeFaceId()!, name)), NAMES);
    const [, ...others] = await depths();
    await type('#depth', '-1.5');
    expect(await depths()).toEqual([-1.5, ...others]);

    await select('B');
    expect(await text('#transformFor')).toBe('· B');
    expect(await text('#placementLine')).toBe('Placement edits B only. ⇧-click another group to move several together.');
    expect(await text('#scaleXScope')).toBe('B');
    expect(await inactive(field('#scaleX'))).toEqual({ disabled: false, says: undefined });
    expect(await inactive(field('.lockInput'))).toEqual({ disabled: false, says: undefined });
    expect(Number(await field('#scaleX').inputValue())).toBeGreaterThan(0);

    // All groups keeps its own words, whatever is selected.
    await select('A', 'B');
    await page.check('input[name=scope][value=all]');
    expect(await text('#transformFor')).toBe('· all groups');
    expect(await page.locator('#placementLine').isVisible()).toBe(false);
    expect(await field('#scaleX').isDisabled()).toBe(false);
    expect(await tags()).toEqual(['Active group · Placement edits all groups', 'Also selected · ⇧/⌘-click to add or remove']);
  }, 240_000);

  it('does not mention ⇧-click on a touch screen', async () => {
    const { page } = harness;
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await session.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: true });
    expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true);
    await setUp(['B']);
    expect(await text('#placementLine')).toBe('Placement edits B only.');
  }, 240_000);

  it('an unlocked aspect ratio comes back after a selection of several', async () => {
    await setUp(['A']);
    await field('.lockInput').uncheck();
    await select('A', 'B');
    expect(await field('.lockInput').isChecked()).toBe(true);
    await select('A');
    expect(await field('.lockInput').isChecked()).toBe(false);
  }, 240_000);
});

describe('handles, wheel, keys and buttons act on a selection', () => {
  const towards = (from: Point, to: Point, by: number): Point => [from[0] + (to[0] - from[0]) * by, from[1] + (to[1] - from[1]) * by];

  it('a corner, an edge with Alt, the ring and the wheel (AC4, AC12, AC13, AC27)', async () => {
    await setUp();
    const { page } = harness;
    const start = await handles(), size = (await sizeState()).dimensions;
    /** One gesture: one undo step, about the centre of the box, which undo takes back. */
    const gesture = async (run: () => Promise<void>, step: () => Promise<Step>) => {
      const before = await places(), depth = await undoDepth();
      await run();
      await expectStep(before, { about: start!.center, ...await step() });
      expect(await undoDepth()).toBe(depth + 1);
      await undo();
      expect(await places()).toEqual(before);
      expect(await selection()).toEqual(['A', 'B', 'C']);
    };
    /** Evenly resized: the height followed the width. */
    const grown = async () => {
      const { width, height } = (await sizeState()).dimensions;
      expect(height / size.height).toBeCloseTo(width / size.width, 6);
      return { resize: width / size.width };
    };
    const readout = async () => {
      const { width, height } = (await sizeState()).dimensions;
      expect(width).toBeGreaterThan(size.width * 1.1);
      expect(await text('.readout')).toBe(`${width.toFixed(1)} × ${height.toFixed(1)} mm`);
    };
    await gesture(() => drag(start!.corners[2], towards(start!.center, start!.corners[2], 1.2), readout), grown);

    await page.keyboard.down('Alt');
    await gesture(() => drag(start!.edges[1], towards(start!.center, start!.edges[1], 1.2), readout), grown);
    await page.keyboard.up('Alt');

    const angle = Number(await field('#rotation').inputValue());
    const onRing = (degrees: number) => around([start!.center[0] + start!.rotationRadius, start!.center[1]], start!.center, degrees, 1);
    expect(start!.ring).toBe(true);
    await gesture(() => drag(onRing(20), onRing(50), async () => {
      const { width, height } = (await sizeState()).dimensions;
      expect(width).toBeCloseTo(size.width, 6);
      expect(height).toBeCloseTo(size.height, 6);
    }), async () => {
      const turn = (await onFace())[0].rotation - angle;
      expect(turn).toBeCloseTo(30, 0);
      return { turn };
    });

    await gesture(async () => {
      const at = await harness.pointOnFace(...start!.center);
      await page.mouse.move(at.x, at.y);
      await page.keyboard.down('Control');
      for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -60);
      await page.waitForFunction((width) => window.inlayr.placementSizeState().dimensions.width > width * 1.4, size.width);
      await page.keyboard.up('Control');
      // The gesture ends after a pause.
      await page.waitForTimeout(500);
    }, grown);
  }, 240_000);

  it('⇧ snaps the active group’s own angle to 15° and turns the rest by the same amount', async () => {
    await setUp(['A']);
    await type('#rotation', '7');
    await select('A', 'B', 'C');
    const before = await places(), { center, rotationRadius } = (await handles())!;
    const onRing = (degrees: number) => around([center[0] + rotationRadius, center[1]], center, degrees, 1);
    await harness.page.keyboard.down('Shift');
    await drag(onRing(20), onRing(45));
    await harness.page.keyboard.up('Shift');
    expect(await field('#rotation').inputValue()).toBe('30.0');
    await expectStep(before, { about: center, turn: 23 });
  }, 240_000);

  it('an arrow key, and a held one as one undo step (AC26, AC27, AC28)', async () => {
    await setUp();
    const { page } = harness;
    const before = await places(), depth = await undoDepth();
    await page.keyboard.press('ArrowRight');
    await expectStep(before, { move: [0.1, 0] }, 1e-6);
    await page.keyboard.press('Shift+ArrowUp');
    await expectStep(before, { move: [0.1, 1] }, 1e-6);
    expect(await undoDepth()).toBe(depth + 2);
    for (let i = 0; i < 5; i++) await page.keyboard.down('ArrowLeft');
    await page.keyboard.up('ArrowLeft');
    await expectStep(before, { move: [-0.4, 1] }, 1e-6);
    expect(await undoDepth()).toBe(depth + 3);
  }, 240_000);

  it('Fit, Centre and Reset (AC11, AC15, AC27, AC30)', async () => {
    await setUp();
    const { page } = harness;
    const added = await places();
    const centred = async () => {
      const { center } = (await handles())!;
      expect(Math.hypot(...center)).toBeLessThan(0.01);
      const [active] = await onFace();
      expect(Number(await field('#x').inputValue())).toBeCloseTo(active.x, 2);
      expect(Number(await field('#y').inputValue())).toBeCloseTo(active.y, 2);
      expect(Math.hypot(active.x, active.y)).toBeGreaterThan(1);
    };
    const steps = async (button: string, expected: number) => {
      const depth = await undoDepth();
      await page.click(button);
      expect(await undoDepth()).toBe(depth + expected);
    };

    await type('#x', '9');
    let before = await places(), { center } = (await handles())!;
    await steps('.centreBtn', 1);
    await expectStep(before, { move: [-center[0], -center[1]] });
    await centred();
    await steps('.centreBtn', 0);

    await type('#x', '-9');
    before = await places();
    ({ center } = (await handles())!);
    const { dimensions } = await sizeState();
    await steps('.fitBtn', 1);
    const fitted = (await sizeState()).dimensions;
    // 90% of the 80 × 60 mm face, by whichever side is reached first.
    expect(Math.max(fitted.width / 80, fitted.height / 60)).toBeCloseTo(0.9, 6);
    await expectStep(before, { about: center, resize: fitted.width / dimensions.width, move: [-center[0], -center[1]] });
    await centred();
    await steps('.centreBtn', 0);
    await steps('.fitBtn', 0);
    await undo();
    expect(await places()).toEqual(before);

    await type('#rotation', '40');
    await steps('#reset', 1);
    await expectStep(added, {});
    await waitStatus('3 groups are back where they were added.');
    await steps('#reset', 0);
    await undo();
    expect(await field('#rotation').inputValue()).toBe('40.0');
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press('r');
    await expectStep(added, {});
  }, 240_000);

  it('the smallest size keeps the proportions, and the drag comes back from it (AC18)', async () => {
    await setUp();
    const start = (await handles())!, before = await places();
    const { width, height } = (await sizeState()).dimensions;
    // Through the centre and out again in one drag.
    const { page } = harness;
    const corner = await harness.pointOnFace(...start.corners[2]), middle = await harness.pointOnFace(...start.center);
    await page.mouse.move(corner.x, corner.y);
    await page.mouse.down();
    await page.mouse.move(middle.x, middle.y, { steps: 4 });
    const least = (await sizeState()).dimensions;
    expect(least.width).toBeLessThan(width / 100);
    expect(least.width / least.height).toBeCloseTo(width / height, 6);
    await page.mouse.move(corner.x, corner.y, { steps: 4 });
    await page.mouse.up();
    await expectStep(before, {});
  }, 240_000);
});

it('one selected group turns and resizes about its own position, and Centre puts that position at 0, 0', async () => {
  await setUp(['B']);
  const [a, own, c, d] = await onFace();
  await type('#rotation', '35');
  await type('.widthInput', '20');
  const now = await onFace();
  expect(now[1]).toMatchObject({ x: own.x, y: own.y, rotation: 35 });
  expect(now[1].scaleX).toBeCloseTo(20 / 8, 6);
  expect(now[1].scaleY / own.scaleY).toBeCloseTo(now[1].scaleX / own.scaleX, 6);
  await type('#x', '6');
  await harness.page.click('.centreBtn');
  const centred = await onFace();
  expect(centred[1].x).toBeCloseTo(0, 9);
  expect(centred[1].y).toBeCloseTo(0, 9);
  expect([centred[0], centred[2], centred[3]]).toEqual([a, c, d]);
}, 240_000);
