/**
 * End-to-end: a typed or shown X/Y is face millimetres in both Placement scopes
 * (issue 128). A group stores its own offset in the shared layer's units, so
 * every case here gives that layer a scale, turn, mirror or offset first.
 */

import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { effectivePlacement, type Placement } from '../../src/core/groups';
import { editNumber, openSection, startHarness, type Harness } from './harness';
import { boxStl, lShapeStl, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string) =>
  harness.page.waitForFunction(
    (needle) => document.getElementById('statusItems')!.innerText!.includes(needle),
    text, { timeout: 60_000 },
  );

async function setUp(): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await waitStatus('Click a flat face');
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await harness.upload('#svg', 'two.svg', twoGroupsSvg);
  await waitStatus('onto Face 1');
}

const type = (field: 'x' | 'y' | 'rotation' | 'scaleX' | 'scaleY', value: string) =>
  editNumber(harness.page.locator(`#${field}`), value);

const scope = (value: 'all' | 'group') => harness.page.check(`input[name=scope][value=${value}]`);

/** Moves, turns and stretches the layer every group sits on. */
async function transformAll(): Promise<void> {
  await scope('all');
  const fitted = Number(await harness.page.locator('#scaleX').inputValue());
  await type('rotation', '30');
  await type('scaleX', (fitted * 1.5).toFixed(1));
  await type('scaleY', (fitted * 0.8).toFixed(1));
  await type('x', '1');
  await type('y', '-2');
}

const stored = (group: string) => harness.page.evaluate((name) => {
  const face = window.inlayr.activeFaceId()!;
  return { shared: window.inlayr.faceShared(face)!, own: window.inlayr.groupPlacement(face, name)! };
}, group);

/** Where the group's origin is on the face, in millimetres. */
async function onFace(group: string): Promise<Placement> {
  const { shared, own } = await stored(group);
  return effectivePlacement(own, shared);
}

const fields = async () => [await harness.page.locator('#x').inputValue(), await harness.page.locator('#y').inputValue()];

/** The group is at (x, y) on the face, and the fields and its card say so. */
async function expectAt(group: string, x: number, y: number, inches = false): Promise<void> {
  const at = await onFace(group);
  expect(at.x).toBeCloseTo(x, 5);
  expect(at.y).toBeCloseTo(y, 5);
  const show = (mm: number) => (inches ? (mm / 25.4).toFixed(3) : mm.toFixed(2));
  expect(await fields()).toEqual([show(x), show(y)]);
  const short = (mm: number) => (inches ? (mm / 25.4).toFixed(3) : mm.toFixed(1));
  await expect.poll(() => harness.page.locator('#groups .summaryText').allInnerTexts())
    .toContainEqual(expect.stringContaining(`x ${short(x)} · y ${short(y)}`));
}

describe('the zero of a lopsided face (spec 0053)', () => {
  /** The top of `lShapeStl`, and the middle of its width and height, in world millimetres. */
  const PART = { min: [40, 25], max: [100, 70] }, MIDDLE = [70, 47.5];

  const drawn = () => harness.page.evaluate(() => {
    const boxes = window.inlayr.previewBounds();
    return {
      min: [0, 1].map((k) => Math.min(...boxes.map((box) => box.min[k]))),
      max: [0, 1].map((k) => Math.max(...boxes.map((box) => box.max[k]))),
    };
  });
  const expectDrawnAt = async (x: number, y: number) => {
    await expect.poll(async () => {
      const { min, max } = await drawn();
      return [0, 1].map((k) => ((min[k] + max[k]) / 2).toFixed(3));
    }).toEqual([x.toFixed(3), y.toFixed(3)]);
  };
  const undoDepth = () => harness.page.evaluate(() => window.inlayr.undoDepth());

  it('is the middle for new artwork, Fit, Centre and typed X and Y, and after reopening', async () => {
    const { page } = harness;
    await harness.upload('#model', 'bracket.stl', lShapeStl());
    await waitStatus('Click a flat face');
    await page.evaluate(() => window.inlayr.setView('top'));
    await page.waitForTimeout(500);
    const model = (await page.evaluate(() => window.inlayr.modelScreenBox()))!;
    await page.mouse.click(model.x + model.width * 0.1, model.y + model.height / 2);
    await waitStatus('Added Face 1');
    await harness.upload('#svg', 'two.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');
    expect(await fields()).toEqual(['0.00', '0.00']);
    await expectDrawnAt(MIDDLE[0], MIDDLE[1]);

    await page.click('.fitBtn');
    expect(await fields()).toEqual(['0.00', '0.00']);
    await expectDrawnAt(MIDDLE[0], MIDDLE[1]);
    const { min, max } = await drawn();
    for (const k of [0, 1]) {
      expect(min[k]).toBeGreaterThanOrEqual(PART.min[k]);
      expect(max[k]).toBeLessThanOrEqual(PART.max[k]);
    }
    let steps = await undoDepth();
    await page.click('.centreBtn');
    expect(await undoDepth()).toBe(steps);

    await type('x', '10');
    await type('y', '-5');
    await expectDrawnAt(MIDDLE[0] + 10, MIDDLE[1] - 5);

    const [file] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    const text = await readFile((await file.path())!, 'utf8');
    // The file measures from the balance point, 7.5 mm down and left of the middle.
    expect(JSON.parse(text).faces[0].shared).toMatchObject({ x: 17.5, y: 2.5 });
    await harness.upload('#projectFile', 'job.inlayr', text);
    await waitStatus('Opened');
    expect(await fields()).toEqual(['10.00', '-5.00']);
    await expectDrawnAt(MIDDLE[0] + 10, MIDDLE[1] - 5);

    await scope('group');
    await page.click('.centreBtn');
    await expectAt('red', 0, 0);
    steps = await undoDepth();
    await page.click('.centreBtn');
    expect(await undoDepth()).toBe(steps);
  }, 240_000);

  it('opens an older project with its artwork in place, read from the middle', async () => {
    const { page } = harness;
    await harness.upload('#projectFile', 'plates.inlayr', await readFile(new URL('../project-v16-plates.inlayr', import.meta.url), 'utf8'));
    await waitStatus('Opened');
    await page.evaluate(() => {
      const row = [...document.querySelectorAll<HTMLElement>('#faces .face')]
        .find((entry) => entry.querySelector<HTMLInputElement>('.label')!.value === 'L')!;
      row.querySelector<HTMLButtonElement>('.activate')!.click();
    });
    expect(await fields()).toEqual(['-7.50', '-7.50']);
    const shared = await page.evaluate(() => window.inlayr.faceShared(window.inlayr.activeFaceId()!)!);
    expect(shared.x).toBeCloseTo(-7.5, 5);
    expect(shared.y).toBeCloseTo(-7.5, 5);
  }, 240_000);
});

describe('typed position in Active group scope', () => {
  it('moves a group on a scaled and turned face exactly, through undo and reopen', async () => {
    await setUp();
    const { page } = harness;
    await transformAll();
    await scope('group');
    const green = await onFace('green');
    const start = await onFace('red');
    await expectAt('red', start.x, start.y);

    await type('x', '3');
    await expectAt('red', 3, start.y);
    await type('y', '-4.5');
    await expectAt('red', 3, -4.5);
    await type('x', '0');
    await expectAt('red', 0, -4.5);
    expect(await onFace('green')).toEqual(green);

    await page.click('#undo');
    await expectAt('red', 3, -4.5);

    // All groups still edits and shows the shared offset itself.
    await scope('all');
    expect(await fields()).toEqual(['1.00', '-2.00']);
    await scope('group');

    const before = await stored('red');
    const [file] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    await harness.upload('#projectFile', 'job.inlayr', await readFile((await file.path())!, 'utf8'));
    await waitStatus('Opened');
    const after = await stored('red');
    for (const layer of ['shared', 'own'] as const) {
      for (const key of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) {
        expect(after[layer][key]).toBeCloseTo(before[layer][key], 5);
      }
    }
    await expectAt('red', 3, -4.5);
  }, 240_000);

  it('reads and takes inches', async () => {
    await setUp();
    const { page } = harness;
    await transformAll();
    await scope('group');
    await openSection(page, 'settingsSection');
    await page.selectOption('#units', 'imperial');
    const start = await onFace('red');
    await expectAt('red', start.x, start.y, true);
    await type('x', '0.125');
    await expectAt('red', 3.175, start.y, true);
    await type('y', '-0.2');
    await expectAt('red', 3.175, -5.08, true);
  }, 240_000);

  it('holds on a mirrored face and on a face the layout was copied to', async () => {
    await setUp();
    const { page } = harness;
    await transformAll();
    await scope('group');
    await type('x', '4');
    await page.locator('#x').blur();
    await page.keyboard.press('Control+Shift+C');
    await page.keyboard.press('Control+Shift+M');
    await waitStatus('Layout mirrored on X');
    expect((await stored('red')).shared.scaleX).toBeLessThan(0);
    const mirrored = await onFace('red');
    expect(mirrored.x).toBeCloseTo(-4, 5);
    await expectAt('red', -4, mirrored.y);
    await type('x', '2.5');
    await expectAt('red', 2.5, mirrored.y);
    await type('y', '1.25');
    await expectAt('red', 2.5, 1.25);

    await page.evaluate(() => window.inlayr.setView('bottom'));
    await page.waitForTimeout(500);
    const model = (await page.evaluate(() => window.inlayr.modelScreenBox()))!;
    await page.mouse.click(model.x + model.width / 2, model.y + model.height / 2);
    await waitStatus('Added Face 2');
    await harness.upload('#svg', 'two.svg', twoGroupsSvg);
    await waitStatus('onto Face 2');
    await page.keyboard.press('Control+Shift+V');
    await waitStatus('Pasted layout onto Face 2');
    // The clipboard holds the layout as copied, before the mirror on Face 1.
    await expectAt('red', 4, mirrored.y);
    await type('x', '-1.5');
    await expectAt('red', -1.5, mirrored.y);
  }, 240_000);

  it('moves typed text exactly on a scaled face', async () => {
    await setUp();
    const { page } = harness;
    await transformAll();
    await page.locator('details.text summary').click();
    await page.locator('#textValue').fill('B');
    await page.locator('#textSize').fill('5');
    await page.locator('#addText').click();
    await waitStatus('Added "B"');
    await scope('group');
    // Text is added on the shared origin.
    await expectAt('B', 1, -2);
    await type('x', '6');
    await expectAt('B', 6, -2);
    await type('y', '3');
    await expectAt('B', 6, 3);
  }, 240_000);
});
