import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg } from './fixtures';

let h: Harness;
beforeEach(async () => { h = await startHarness(); });
afterEach(async () => { await h?.close(); });

async function model() {
  await h.upload('#model', 'box.stl', boxStl());
  await h.page.waitForFunction(() => window.inlayr.viewCubeState() !== null);
}
async function artwork() {
  await model();
  await h.page.mouse.click(900, 450);
  await h.page.waitForFunction(() => window.inlayr.faces().length === 1);
  await h.upload('#svg', 'blocks.svg', twoGroupsSvg);
  await h.page.waitForFunction(() => window.inlayr.handles() !== null);
}
async function cubeClick(target: [number, number, number] | 'home' | 'ring' | 'up' | 'down' | 'left' | 'right') {
  const point = await h.page.evaluate((value) => window.inlayr.viewCubePoint(value), target);
  expect(point).not.toBeNull();
  await h.page.mouse.click(point!.x, point!.y);
  await h.page.waitForFunction(() => !window.inlayr.cameraState().moving);
}

describe('orientation and placement', () => {
  it('turns to cube faces, edges and corners and frames on home', async () => {
    expect(await h.page.evaluate(() => window.inlayr.viewCubeState())).toBeNull();
    await model();
    expect(await h.page.locator('#nav button').count()).toBe(0);
    await h.page.evaluate(() => window.inlayr.setView('front'));
    for (const target of [[0, -1, 0], [1, -1, 0], [1, -1, 1]] as [number, number, number][]) {
      await h.page.evaluate(() => window.inlayr.setView('front'));
      await cubeClick(target);
      const dir = await h.page.evaluate(() => window.inlayr.cameraDirection());
      const length = Math.hypot(...target);
      target.forEach((value, i) => expect(dir[i]).toBeCloseTo(-value / length, 2));
    }
    await cubeClick('home');
    const box = await h.page.evaluate(() => window.inlayr.modelScreenBox());
    const rect = await h.page.evaluate(() => window.inlayr.canvasRect());
    expect(box!.x).toBeGreaterThanOrEqual(rect.x);
    expect(box!.x + box!.width).toBeLessThanOrEqual(rect.x + rect.width);
    expect(box!.y).toBeGreaterThanOrEqual(rect.y);
    expect(box!.y + box!.height).toBeLessThanOrEqual(rect.y + rect.height);
  });

  it('preserves direction while dragging the cube ring and supports each face', async () => {
    await model();
    const views = [
      ['front', [0, -1, 0]], ['back', [0, 1, 0]], ['left', [-1, 0, 0]],
      ['right', [1, 0, 0]], ['top', [0, 0, 1]], ['bottom', [0, 0, -1]],
    ] as const;
    for (const [view, direction] of views) {
      await h.page.evaluate((name) => window.inlayr.setView(name), view);
      await cubeClick([...direction]);
      const actual = await h.page.evaluate(() => window.inlayr.cameraDirection());
      direction.forEach((n, i) => expect(actual[i], `${view} axis ${i}`).toBeCloseTo(-n, 2));
      expect((await h.page.evaluate(() => window.inlayr.viewCubeState()))!.centreFace).toBe(view.toUpperCase());
    }
    await h.page.evaluate(() => window.inlayr.setView('front'));
    const start = (await h.page.evaluate(() => window.inlayr.viewCubePoint('ring', Math.PI / 4)))!;
    const end = (await h.page.evaluate(() => window.inlayr.viewCubePoint('ring', 3 * Math.PI / 4)))!;
    const before = await h.page.evaluate(() => window.inlayr.cameraState());
    await h.page.mouse.move(start.x, start.y); await h.page.mouse.down();
    await h.page.mouse.move(end.x, end.y, { steps: 20 }); await h.page.mouse.up();
    const after = await h.page.evaluate(() => window.inlayr.cameraState());
    before.direction.forEach((n, i) => expect(after.direction[i]).toBeCloseTo(n, 2));
    expect(Math.abs(after.up[0] - before.up[0])).toBeGreaterThan(0.5);
    expect(await h.page.evaluate(() => window.inlayr.faces())).toHaveLength(0);
  });
  it('orbits smoothly under the model, with no dead spot or flip at the poles', async () => {
    await model();
    const rect = await h.page.evaluate(() => window.inlayr.canvasRect());
    const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
    const state = () => h.page.evaluate(() => window.inlayr.cameraState());
    const sweep = async (from: { x: number; y: number }, dx: number, dy: number, steps: number) => {
      await h.page.mouse.move(from.x, from.y);
      await h.page.mouse.down();
      const samples: { direction: number[]; up: number[] }[] = [];
      for (let i = 1; i <= steps; i++) {
        await h.page.mouse.move(from.x + (dx * i) / steps, from.y + (dy * i) / steps, { steps: 1 });
        samples.push(await state());
      }
      await h.page.mouse.up();
      return samples;
    };

    // The front view used to sit on OrbitControls' turntable pole: a horizontal
    // drag did nothing at all.
    await h.page.evaluate(() => window.inlayr.setView('front'));
    const front = await sweep({ x: cx, y: cy }, 240, 0, 12);
    expect(Math.hypot(...front[0]!.direction)).toBeGreaterThan(0);
    expect(front.at(-1)!.direction[0]).not.toBeCloseTo(0, 1);

    // Dragging up from the bottom view passes the point where world +Y lies
    // along the line of sight. The old turntable flipped the view there and
    // then stuck; up must stay orthogonal to the view and the sweep continuous.
    await h.page.evaluate(() => window.inlayr.setView('bottom'));
    const up = await sweep({ x: cx, y: cy }, 0, -480, 24);
    for (const sample of up) {
      // Up orthogonal to the view direction: no gimbal degeneracy anywhere.
      expect(Math.abs(sample.up[0] * sample.direction[0] + sample.up[1] * sample.direction[1] + sample.up[2] * sample.direction[2]))
        .toBeLessThan(0.05);
    }
    // Continuous sweep: consecutive samples advance a little each, and the whole
    // drag carries the view well past the ±Y degeneracy — where the old
    // turntable flipped — rather than sticking at or near it.
    const dots = up.map((sample, i) => i === 0 ? 1
      : sample.direction.reduce((sum, value, axis) => sum + value * up[i - 1]!.direction[axis], 0));
    expect(Math.min(...dots)).toBeGreaterThan(0.9);
    const firstToLast = up.at(-1)!.direction.reduce((sum, value, axis) => sum + value * up[0]!.direction[axis], 0);
    expect(Math.acos(Math.max(-1, Math.min(1, firstToLast)))).toBeGreaterThan((3 * Math.PI) / 4);

    // A view-cube arrow still turns 90° from the bottom view: `turn`'s basis
    // is the camera's own up/right, so it is pole-proof by construction, and
    // this pins that the arrow keeps working from the bottom view.
    await h.page.evaluate(() => window.inlayr.setView('bottom'));
    const beforeArrow = await state();
    await cubeClick('up');
    const afterArrow = await state();
    expect(afterArrow.up[2]).toBeGreaterThan(0.9);
    expect(afterArrow.up.reduce((sum, value, axis) => sum + value * beforeArrow.up[axis], 0)).toBeLessThan(0.1);
  });
  
  it('shows handle cursors, scales uniformly and constrains shift drags', async () => {
    await artwork();
    const getHandles = async () => (await h.page.evaluate(() => window.inlayr.handles()))!;
    const screen = async ([u, v]: [number, number]) => h.pointOnFace(u, v);
    let handles = await getHandles();
    const centre = await screen(handles.center), corner = await screen(handles.corners[2]), edge = await screen(handles.edges[0]);
    for (const [point, cursor] of [[centre, 'grab'], [corner, 'nesw-resize'], [edge, 'ns-resize']] as const) {
      await h.page.mouse.move(point.x, point.y);
      await expect.poll(() => h.page.evaluate(({ x, y }) => window.inlayr.cursorAt(x, y), point)).toBe(cursor);
    }
    const ratio = (corners: [number, number][]) => Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1])
      / Math.hypot(corners[3][0] - corners[0][0], corners[3][1] - corners[0][1]);
    const initial = ratio(handles.corners);
    await h.page.mouse.move(corner.x, corner.y); await h.page.mouse.down();
    await h.page.mouse.move(corner.x + 35, corner.y - 35, { steps: 8 }); await h.page.mouse.up();
    handles = await getHandles();
    expect(ratio(handles.corners)).toBeCloseTo(initial, 2);
    const edge2 = await screen(handles.edges[0]);
    await h.page.mouse.move(edge2.x, edge2.y); await h.page.mouse.down();
    await h.page.mouse.move(edge2.x, edge2.y + 35, { steps: 8 }); await h.page.mouse.up();
    handles = await getHandles();
    expect(ratio(handles.corners)).toBeCloseTo(initial, 2);
    const moveStart = await screen(handles.center);
    const beforeY = Number(await h.page.locator('#y').inputValue());
    await h.page.keyboard.down('Shift');
    await h.page.mouse.move(moveStart.x, moveStart.y); await h.page.mouse.down();
    await h.page.mouse.move(moveStart.x + 70, moveStart.y + 20, { steps: 8 }); await h.page.mouse.up();
    await h.page.keyboard.up('Shift');
    expect(Number(await h.page.locator('#y').inputValue())).toBeCloseTo(beforeY, 1);
    handles = await getHandles();
    const ring = await screen([handles.center[0], handles.center[1] + handles.rotationRadius]);
    await h.page.keyboard.down('Shift');
    await h.page.mouse.move(ring.x, ring.y); await h.page.mouse.down();
    await h.page.mouse.move(ring.x + 70, ring.y + 20, { steps: 8 });
    const label = await h.page.locator('.readout').innerText();
    const rotation = Number(await h.page.locator('#rotation').inputValue());
    expect(rotation / 15).toBeCloseTo(Math.round(rotation / 15), 3);
    expect(label).toBe(`${rotation.toFixed(1)}°`);
    await h.page.mouse.up(); await h.page.keyboard.up('Shift');
  });
  
  it('starts scaling 10 pixels from a corner but not 16 pixels away', async () => {
    await artwork();
    const getScale = async () => Number(await h.page.locator('#scaleX').inputValue());
    const handles = (await h.page.evaluate(() => window.inlayr.handles()))!;
    const centre = await h.pointOnFace(...handles.center);
    const corner = await h.pointOnFace(...handles.corners[2]);
    const dx = corner.x - centre.x, dy = corner.y - centre.y, length = Math.hypot(dx, dy);
    const x = dx / length, y = dy / length;
    const before = await getScale();
    await h.page.mouse.move(corner.x + 16 * x, corner.y + 16 * y);
    await h.page.mouse.down(); await h.page.mouse.move(corner.x + 36 * x, corner.y + 36 * y, { steps: 8 }); await h.page.mouse.up();
    expect(await getScale()).toBe(before);
    await h.page.mouse.move(corner.x + 10 * x, corner.y + 10 * y);
    await h.page.mouse.down(); await h.page.mouse.move(corner.x + 30 * x, corner.y + 30 * y, { steps: 8 }); await h.page.mouse.up();
    expect(await getScale()).not.toBe(before);
  });

  it('stretches one axis only when Alt is held on an edge handle', async () => {
    await artwork();
    const read = () => h.page.evaluate(() => ({
      scaleX: Number((document.getElementById('scaleX') as HTMLInputElement).value),
      scaleY: Number((document.getElementById('scaleY') as HTMLInputElement).value),
    }));
    // The scope defaults to all groups, whose shared placement starts isotropic;
    // the fitted scale does not matter, only the ratio between the two axes.
    let handles = (await h.page.evaluate(() => window.inlayr.handles()))!;
    const edge0 = await h.pointOnFace(...handles.edges[0]);
    // Edge0 runs along the artwork's x, so Alt-dragging it moves in y: the stretch
    // changes Y only, however the face is oriented on screen.
    const centre = await h.pointOnFace(...handles.center);
    const outward = { x: edge0.x - centre.x, y: edge0.y - centre.y };
    const length = Math.hypot(outward.x, outward.y);
    const before = await read();
    expect(before.scaleX).toBeCloseTo(before.scaleY, 1);
    await h.page.keyboard.down('Alt');
    await h.page.mouse.move(edge0.x, edge0.y); await h.page.mouse.down();
    await h.page.mouse.move(edge0.x + (outward.x / length) * 30, edge0.y + (outward.y / length) * 30, { steps: 8 });
    await h.page.mouse.up();
    await h.page.keyboard.up('Alt');
    const stretched = await read();
    expect(stretched.scaleY).toBeGreaterThan(before.scaleY);
    expect(stretched.scaleX).toBeCloseTo(before.scaleX, 1);
    // The drawn handles grew in one direction only.
    handles = (await h.page.evaluate(() => window.inlayr.handles()))!;
    const width = Math.hypot(handles.corners[1][0] - handles.corners[0][0], handles.corners[1][1] - handles.corners[0][1]);
    const height = Math.hypot(handles.corners[3][0] - handles.corners[0][0], handles.corners[3][1] - handles.corners[0][1]);
    expect(height / width).toBeGreaterThan((before.scaleY / before.scaleX) * 1.1);
    // One undo step: the whole drag is one edit, so one undo returns both axes.
    await h.page.locator('#view canvas').focus();
    await h.page.keyboard.press('ControlOrMeta+z');
    await h.page.waitForTimeout(300);
    expect(await read()).toEqual(before);
  }, 240_000);

  it('keeps tiny artwork controls separate and preserves keyboard shortcuts', async () => {
    await artwork();
    await h.page.locator('#scaleX').fill('1');
    await h.page.waitForTimeout(300);
    const handles = (await h.page.evaluate(() => window.inlayr.handles()))!;
    expect(handles.edges).toHaveLength(0);
    expect(handles.ring).toBe(false);
    const centre = await h.pointOnFace(...handles.center);
    const points = await Promise.all(handles.corners.map((corner) => h.pointOnFace(...corner)));
    for (const point of points) expect(Math.hypot(point.x - centre.x, point.y - centre.y)).toBeGreaterThanOrEqual(25.9);
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
      expect(Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y)).toBeGreaterThanOrEqual(27.9);
    }
    await h.page.locator('#view canvas').focus();
    await h.page.keyboard.press('r');
    await h.page.keyboard.press('ArrowRight');
    expect(Number(await h.page.locator('#x').inputValue())).toBeCloseTo(0.1, 1);
    await h.page.keyboard.press('ControlOrMeta+z');
    expect(Number(await h.page.locator('#x').inputValue())).toBeCloseTo(0, 1);
    // Digit keys match the numbers on the group cards: '1' is the first group and
    // '2' the second, so each card's number toggles that card, not the next one.
    const visible = () => h.page.evaluate(() =>
      [...document.querySelectorAll<HTMLInputElement>('#groups input.visible')].map((box) => box.checked));
    await h.page.keyboard.press('1');
    expect(await visible()).toEqual([false, true]);
    await h.page.keyboard.press('2');
    expect(await visible()).toEqual([false, false]);
    // '0' is the tenth group; with two groups it toggles nothing.
    await h.page.keyboard.press('0');
    expect(await visible()).toEqual([false, false]);
    await h.page.keyboard.press('1');
    expect(await visible()).toEqual([true, false]);
  });

  it('moves and rotates from the artwork body but not empty canvas', async () => {
    await artwork();
    const read = () => h.page.evaluate(() => Object.fromEntries(['x', 'y', 'rotation', 'scaleX', 'scaleY'].map((id) => [id, Number((document.getElementById(id) as HTMLInputElement).value)])));
    const handles = (await h.page.evaluate(() => window.inlayr.handles()))!;
    const u = handles.center[0] + 2.2, v = handles.center[1] + 1.4;
    const start = await h.pointOnFace(u, v), end = await h.pointOnFace(u + 3, v);
    const before = await read();
    const cameraBefore = await h.page.evaluate(() => window.inlayr.cameraDirection());
    await h.page.mouse.move(start.x, start.y); await h.page.mouse.down();
    await h.page.mouse.move(end.x, end.y, { steps: 10 }); await h.page.mouse.up();
    const moved = await read();
    expect(moved.x - before.x).toBeCloseTo(3, 0);
    const cameraAfter = await h.page.evaluate(() => window.inlayr.cameraDirection());
    cameraAfter.forEach((value, i) => expect(value).toBeCloseTo(cameraBefore[i], 4));
    const newStart = await h.pointOnFace(u + 3, v);
    await h.page.mouse.move(newStart.x, newStart.y); await h.page.mouse.down({ button: 'right' });
    await h.page.mouse.move(newStart.x, newStart.y + 60, { steps: 10 }); await h.page.mouse.up({ button: 'right' });
    const rotated = await read();
    expect(rotated.rotation).not.toBe(moved.rotation);
    expect(rotated.scaleX).toBe(moved.scaleX);
    expect(rotated.scaleY).toBe(moved.scaleY);
    const rect = await h.page.evaluate(() => window.inlayr.canvasRect());
    // The sidebar toggle occupies the upper-left corner; start on the canvas itself.
    const orbitStart = { x: rect.x + 20, y: rect.y + rect.height - 80 };
    expect(await h.page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.matches('#view canvas'), orbitStart)).toBe(true);
    await h.page.mouse.move(orbitStart.x, orbitStart.y); await h.page.mouse.down();
    await h.page.mouse.move(orbitStart.x + 80, orbitStart.y + 40, { steps: 8 }); await h.page.mouse.up();
    expect(await read()).toEqual(rotated);
    const cameraOrbit = await h.page.evaluate(() => window.inlayr.cameraDirection());
    expect(cameraOrbit.some((value, i) => Math.abs(value - cameraAfter[i]) > 0.05)).toBe(true);
  });
});
