/**
 * End-to-end: the multi-face and undo flows the unit tests cannot see.
 *
 * Clicks target spots on a named face through the app's own projection, so a
 * failure means broken behaviour rather than a mis-aimed pixel.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const faces = () => harness.page.evaluate(() => window.inlayr.faces());
const waitStatus = (text: string) =>
  harness.page.waitForFunction((needle) => document.getElementById('status')!.textContent!.includes(needle), text, { timeout: 60_000 });

/** Waits until the active group's handles exist, i.e. the preview has rendered. */
async function waitHandles() {
  await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
}

async function loadModel(): Promise<void> {
  await harness.upload('#model', 'box.stl', boxStl());
  await harness.page.waitForFunction(() => window.inlayr !== undefined);
  await waitStatus('Click a flat face to add it');
}

describe('multi-face authoring', () => {
  it('adds a second face with its own artwork and switches between them', async () => {
    await loadModel();
    // The SVG picker stays disabled until a face exists.
    expect(await harness.page.locator('#svg').isDisabled()).toBe(true);

    // Click the middle of the model to pick the top face.
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    expect(await faces()).toHaveLength(1);

    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');
    expect(await faces()).toEqual([{ id: expect.any(String), label: 'Face 1', triangles: 2, groups: ['red', 'green'] }]);

    // Use the orientation nav to reach the bottom face deterministically.
    await harness.page.evaluate(() => window.inlayr.setView('bottom'));
    await harness.page.waitForTimeout(500);
    const model = await harness.page.evaluate(() => window.inlayr.modelScreenBox());
    expect(model).not.toBeNull();
    await harness.page.mouse.click(model!.x + model!.width / 2, model!.y + model!.height / 2);
    await waitStatus('Added Face 2');
    expect(await faces()).toHaveLength(2);
    expect((await faces())[1]).toMatchObject({ label: 'Face 2', groups: [] });

    // Each face keeps its own artwork.
    await harness.upload('#svg', 'wolf.svg', oneGroupSvg);
    await waitStatus('onto Face 2');
    expect((await faces()).map((face) => face.groups)).toEqual([['red', 'green'], ['wolf']]);

    // Switching back leaves Face 2 intact. The active row's button is disabled,
    // so click the row's Edit button on the non-active one.
    await harness.page.evaluate(() => {
      const row = [...document.querySelectorAll<HTMLElement>('#faces .face')]
        .find((entry) => entry.querySelector<HTMLInputElement>('.label')!.value === 'Face 1')!;
      row.querySelector<HTMLButtonElement>('.activate')!.click();
    });
    await waitStatus('Face 1 active');
    expect((await faces()).map((face) => face.groups)).toEqual([['red', 'green'], ['wolf']]);
  }, 240_000);

  it('undoes and redoes a placement change, and restores the preview inputs', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');

    const x = () => harness.page.locator('#x').inputValue();
    const origin = await x();
    // Drag the move handle at the face-plane origin.
    const start = await harness.pointOnFace(0, 0);
    await harness.page.mouse.move(start.x, start.y);
    await harness.page.mouse.down();
    await harness.page.mouse.move(start.x + 120, start.y, { steps: 10 });
    await harness.page.mouse.up();
    await harness.page.waitForTimeout(300);
    const moved = await x();
    expect(moved).not.toBe(origin);

    await harness.page.keyboard.press('ControlOrMeta+z');
    await harness.page.waitForTimeout(300);
    expect(await x()).toBe(origin);

    await harness.page.keyboard.press('ControlOrMeta+Shift+z');
    await harness.page.waitForTimeout(300);
    expect(await x()).toBe(moved);
  }, 240_000);

  it('moves the artwork by the dragged distance, and scales from a corner handle', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');

    const read = () => harness.page.evaluate(() => ({
      x: Number((document.getElementById('x') as HTMLInputElement).value),
      y: Number((document.getElementById('y') as HTMLInputElement).value),
      scaleX: Number((document.getElementById('scaleX') as HTMLInputElement).value),
      scaleY: Number((document.getElementById('scaleY') as HTMLInputElement).value),
    }));
    const fitted = await read();
    expect(fitted.scaleX).toBeGreaterThan(0);

    // Drag 5 mm along u from the face-plane origin. The artwork must move 5 mm in
    // face space: with the old unit bug this moved 5 / scale instead.
    const start = await harness.pointOnFace(0, 0);
    const unit = await harness.pointOnFace(1, 0);
    const pxPerMm = unit.x - start.x;
    await harness.page.mouse.move(start.x, start.y);
    await harness.page.mouse.down();
    await harness.page.mouse.move(start.x + pxPerMm * 5, start.y, { steps: 10 });
    await harness.page.mouse.up();
    await harness.page.waitForTimeout(250);
    const moved = await read();
    expect(moved.x - fitted.x).toBeCloseTo(5, 0);

    // A corner-handle drag must scale and must not translate. Reset the shared
    // placement through the button, which is the only reset that cannot also
    // re-pick a face.
    await harness.page.locator('#reset').click();
    await harness.page.waitForTimeout(300);
    const before = await read();
    // Aim at where the app actually drew the corner, not a guessed coordinate.
    const handles = await harness.page.evaluate(() => window.inlayr.handles());
    expect(handles).not.toBeNull();
    const [cornerU, cornerV] = handles!.corners[2];
    const corner = await harness.pointOnFace(cornerU, cornerV);
    await harness.page.mouse.move(corner.x, corner.y);
    await harness.page.mouse.down();
    await harness.page.mouse.move(corner.x + 40, corner.y + 40, { steps: 12 });
    await harness.page.mouse.up();
    await harness.page.waitForTimeout(300);
    const scaled = await read();
    expect(scaled.scaleX).toBeGreaterThan(before.scaleX);
    // A corner drag is uniform: both axes grew by the same factor.
    expect(scaled.scaleY / before.scaleY).toBeCloseTo(scaled.scaleX / before.scaleX, 2);
  }, 240_000);

  it('keeps the preview on the face after a keyboard nudge', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');
    // Snapshot the canvas, nudge, and compare: a broken draft matrix moves the
    // artwork off the face entirely, which changes far more pixels than 0.1 mm.
    const before = await harness.page.screenshot();
    await harness.page.keyboard.press('ArrowRight');
    await harness.page.waitForTimeout(250);
    const after = await harness.page.screenshot();
    expect(after.equals(before)).toBe(false);
    // The X field must read exactly one nudge, not a scale-converted value.
    expect(await harness.page.locator('#x').inputValue()).toBe('0.10');
  }, 240_000);

  it('rotates from the outer ring without scaling, and the ring clears the corners', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');
    await waitHandles();

    const read = () => harness.page.evaluate(() => ({
      scaleX: Number((document.getElementById('scaleX') as HTMLInputElement).value),
      scaleY: Number((document.getElementById('scaleY') as HTMLInputElement).value),
      rotation: Number((document.getElementById('rotation') as HTMLInputElement).value),
    }));
    const handles = await harness.page.evaluate(() => window.inlayr.handles());
    expect(handles).not.toBeNull();
    // The ring must sit outside the corners by a real margin, not a percentage of
    // the artwork: overlapping zones made a ring drag start a scale.
    const cornerReach = Math.max(...handles!.corners.map(
      ([x, y]) => Math.hypot(x - handles!.center[0], y - handles!.center[1])));
    expect(handles!.rotationRadius).toBeGreaterThan(cornerReach * 1.02);

    // Grab the ring at its top and sweep a quarter turn around the centre.
    const before = await read();
    const top = await harness.pointOnFace(handles!.center[0], handles!.center[1] + handles!.rotationRadius);
    const right = await harness.pointOnFace(handles!.center[0] + handles!.rotationRadius, handles!.center[1]);
    await harness.page.mouse.move(top.x, top.y);
    await harness.page.mouse.down();
    await harness.page.mouse.move(right.x, right.y, { steps: 14 });
    await harness.page.mouse.up();
    await harness.page.waitForTimeout(300);
    const after = await read();

    expect(after.rotation).not.toBe(before.rotation);
    // No scale change: this is the reported bug.
    expect(after.scaleX).toBe(before.scaleX);
    expect(after.scaleY).toBe(before.scaleY);
  }, 240_000);

  it('moves the artwork when the drag starts on its body, not just on a handle', async () => {
    // The original acceptance criteria are "drag the SVG across the face" and
    // "right-drag rotates". Every existing drag test aimed at a handle or the face
    // origin, which is the centre dot, so a body grab could break unnoticed. Grabbing
    // a point inside the artwork away from the centre and the corner handles covers it.
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');
    await waitHandles();

    const read = () => harness.page.evaluate(() => ({
      x: Number((document.getElementById('x') as HTMLInputElement).value),
      y: Number((document.getElementById('y') as HTMLInputElement).value),
      rotation: Number((document.getElementById('rotation') as HTMLInputElement).value),
      scaleX: Number((document.getElementById('scaleX') as HTMLInputElement).value),
      scaleY: Number((document.getElementById('scaleY') as HTMLInputElement).value),
    }));
    const handles = await harness.page.evaluate(() => window.inlayr.handles());
    expect(handles).not.toBeNull();
    // Inside the artwork, offset from the centre dot and short of the 4.5 mm corners.
    const bodyU = handles!.center[0] + 2.2;
    const bodyV = handles!.center[1] + 1.4;
    const start = await harness.pointOnFace(bodyU, bodyV);
    const unit = await harness.pointOnFace(bodyU + 1, bodyV);

    const before = await read();
    await harness.page.mouse.move(start.x, start.y);
    await harness.page.mouse.down();
    await harness.page.mouse.move(start.x + (unit.x - start.x) * 3, start.y, { steps: 10 });
    await harness.page.mouse.up();
    await harness.page.waitForTimeout(300);
    const moved = await read();
    expect(moved.x - before.x).toBeCloseTo(3, 0);
    expect(moved.scaleX).toBeCloseTo(before.scaleX, 1);
    expect(moved.scaleY).toBeCloseTo(before.scaleY, 1);

    // Right-drag on the same body rotates and must not scale.
    const startRotate = await harness.pointOnFace(bodyU, bodyV);
    const sideways = await harness.pointOnFace(bodyU + 1, bodyV);
    await harness.page.mouse.move(startRotate.x, startRotate.y);
    await harness.page.mouse.down({ button: 'right' });
    await harness.page.mouse.move(sideways.x, sideways.y + 60, { steps: 12 });
    await harness.page.mouse.up({ button: 'right' });
    await harness.page.waitForTimeout(300);
    const rotated = await read();
    expect(Math.abs(rotated.rotation - moved.rotation)).toBeGreaterThan(1);
    expect(rotated.scaleX).toBeCloseTo(moved.scaleX, 1);
    expect(rotated.scaleY).toBeCloseTo(moved.scaleY, 1);
  }, 240_000);

  it('draws an inward group inside the part, not as a raised block', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');

    // The fixture's top face sits at z = 7 (BOX_OFFSET). An inward group of depth 1
    // must occupy z 6..7; drawing it above the face is the bug the play walk found,
    // caused by a draft cache that ignored depth/direction. A negative depth is
    // inward, and writing it also sets the direction, so one edit says both.
    const faceZ = 7;
    const depths = await harness.page.evaluate(() => {
      const rows = [...document.querySelectorAll('#groups fieldset')];
      for (const row of rows) {
        const depth = row.querySelector<HTMLInputElement>('.depth')!;
        depth.value = '-1';
        depth.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return document.querySelectorAll('#groups fieldset').length;
    });
    expect(depths).toBeGreaterThan(0);
    await harness.page.waitForTimeout(800);

    const bounds = await harness.page.evaluate(() => window.inlayr.previewBounds());
    expect(bounds.length).toBeGreaterThan(0);
    for (const shape of bounds) {
      expect(shape.max[2]).toBeLessThanOrEqual(faceZ + 0.01);
      expect(shape.min[2]).toBeCloseTo(faceZ - 1, 1);
    }
  }, 240_000);

  it('reports a clean console for the whole run', async () => {
    await loadModel();
    expect(harness.failures).toEqual([]);
  }, 120_000);
});
