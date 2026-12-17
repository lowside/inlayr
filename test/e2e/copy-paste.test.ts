/**
 * End-to-end: copy / paste / mirror layout across faces (spec 0014).
 *
 * Uses the same box-STL + two-group-SVG fixture as the other e2e suites.
 * Both faces carry the same SVG so group names match, which is the knife-scale
 * use case. All assertions go through `window.inlayr` test hooks.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string, timeout = 60_000) =>
  harness.page.waitForFunction(
    (needle) => document.getElementById('status')!.textContent!.includes(needle),
    text, { timeout },
  );

/** Loads the model, picks the top face, loads the two-group SVG, adds a bottom face with the same SVG. */
async function loadTwoFaces(): Promise<{ topId: string; bottomId: string }> {
  await harness.upload('#model', 'box.stl', boxStl());
  await harness.page.waitForFunction(() => window.inlayr !== undefined);
  await waitStatus('Click a flat face');

  // Pick top face.
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await harness.upload('#svg', 'two.svg', twoGroupsSvg);
  await waitStatus('onto Face 1');

  // Navigate to bottom face.
  await harness.page.evaluate(() => window.inlayr.setView('bottom'));
  await harness.page.waitForTimeout(500);
  const model = await harness.page.evaluate(() => window.inlayr.modelScreenBox());
  expect(model).not.toBeNull();
  await harness.page.mouse.click(model!.x + model!.width / 2, model!.y + model!.height / 2);
  await waitStatus('Added Face 2');
  await harness.upload('#svg', 'two.svg', twoGroupsSvg);
  await waitStatus('onto Face 2');

  const faces = await harness.page.evaluate(() => window.inlayr.faces());
  return { topId: faces[0]!.id, bottomId: faces[1]!.id };
}

/** Click the named button on the face row for the given face id. */
async function clickFaceButton(faceId: string, buttonClass: string): Promise<void> {
  await harness.page.evaluate(
    ([id, cls]) => {
      const row = document.querySelector<HTMLElement>(`.face[data-id="${id}"] .${cls}`);
      if (!row) throw new Error(`Button .${cls} not found on face ${id}`);
      row.click();
    },
    [faceId, buttonClass],
  );
}

describe('copy / paste layout', () => {
  it('AC1 — paste copies shared placement and group depth to target face', async () => {
    const { topId, bottomId } = await loadTwoFaces();

    // Activate Face 1 (top) and modify its shared placement and a group's depth.
    await harness.page.evaluate((id) => {
      const row = document.querySelector<HTMLElement>(`.face[data-id="${id}"] .activate`);
      row?.click();
    }, topId);
    await waitStatus('Face 1 active');

    // Set shared x = 2 via the placement input.
    await harness.page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('#x')!;
      input.value = '2';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // Set the first group's depth to -0.8.
    await harness.page.evaluate(() => {
      const depth = document.querySelector<HTMLInputElement>('#groups fieldset:first-child .depth')!;
      depth.value = '-0.8';
      depth.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Copy layout from Face 1.
    await clickFaceButton(topId, 'copy-layout');
    await waitStatus('Copied layout from Face 1');

    // Clipboard is now populated.
    const clipboard = await harness.page.evaluate(() => window.inlayr.layoutClipboard());
    expect(clipboard).not.toBeNull();
    expect(clipboard!.shared.x).toBeCloseTo(2, 1);

    // Paste onto Face 2.
    await clickFaceButton(bottomId, 'paste-layout');
    await waitStatus('Pasted layout onto Face 2');

    // AC1: shared placement transferred.
    const shared = await harness.page.evaluate((id) => window.inlayr.faceShared(id), bottomId);
    expect(shared!.x).toBeCloseTo(2, 1);

    // AC1: group depth transferred (both groups use name matching).
    const redDepth = await harness.page.evaluate(
      ([id, name]) => window.inlayr.groupDepth(id, name),
      [bottomId, 'red'] as [string, string],
    );
    expect(redDepth).toBeCloseTo(-0.8, 2);
  }, 240_000);

  it('AC2 — paste+mirror-X negates shared.x, rotation, scaleX; depth unchanged', async () => {
    const { topId, bottomId } = await loadTwoFaces();

    // Activate top face and set a non-trivial shared placement.
    await harness.page.evaluate((id) => {
      document.querySelector<HTMLElement>(`.face[data-id="${id}"] .activate`)?.click();
    }, topId);
    await waitStatus('Face 1 active');

    await harness.page.evaluate(() => {
      const ix = document.querySelector<HTMLInputElement>('#x')!;
      ix.value = '3'; ix.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await harness.page.evaluate(() => {
      const ir = document.querySelector<HTMLInputElement>('#rotation')!;
      ir.value = '20'; ir.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // Set depth on first group.
    await harness.page.evaluate(() => {
      const depth = document.querySelector<HTMLInputElement>('#groups fieldset:first-child .depth')!;
      depth.value = '-0.75';
      depth.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await clickFaceButton(topId, 'copy-layout');
    await waitStatus('Copied layout from Face 1');

    await clickFaceButton(bottomId, 'paste-mirror');
    await waitStatus('Pasted layout onto Face 2');

    const shared = await harness.page.evaluate((id) => window.inlayr.faceShared(id), bottomId);
    expect(shared!.x).toBeCloseTo(-3, 1);          // negated
    expect(shared!.rotation).toBeCloseTo(-20, 1);  // negated
    expect(shared!.scaleX).toBeLessThan(0);         // negated

    // Depth must NOT be negated.
    const redDepth = await harness.page.evaluate(
      ([id, name]) => window.inlayr.groupDepth(id, name),
      [bottomId, 'red'] as [string, string],
    );
    expect(redDepth).toBeCloseTo(-0.75, 2);
  }, 240_000);

  it('pastes a layout mirrored on Y from the face disclosure', async () => {
    const { topId, bottomId } = await loadTwoFaces();
    await harness.page.evaluate((id) => document.querySelector<HTMLButtonElement>(`.face[data-id="${id}"] .activate`)!.click(), topId);
    await waitStatus('Face 1 active');
    await harness.page.evaluate(() => {
      const y = document.querySelector<HTMLInputElement>('#y')!;
      y.value = '3';
      y.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await harness.page.locator(`.face[data-id="${topId}"] summary`).click();
    await harness.page.locator(`.face[data-id="${topId}"] .copy-layout`).click();
    await harness.page.locator(`.face[data-id="${bottomId}"] summary`).click();
    await harness.page.locator(`.face[data-id="${bottomId}"] .paste-mirror-y`).click();
    await waitStatus('Layout mirrored on Y');
    const shared = await harness.page.evaluate((id) => window.inlayr.faceShared(id), bottomId);
    expect(shared!.y).toBeCloseTo(-3, 1);
    expect(shared!.scaleY).toBeLessThan(0);
  }, 240_000);

  it('AC3 — group on target not in clipboard keeps its pre-paste placement', async () => {
    const { topId, bottomId } = await loadTwoFaces();

    // loadTwoFaces ends with Face 2 (bottomId) active. Rename its "green" group
    // so it won't match the clipboard's "green".
    await harness.page.evaluate(() => {
      const name = document.querySelectorAll<HTMLInputElement>('#groups fieldset .name')[1]!;
      name.value = 'unique';
      name.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Set a known placement on "unique" so we can check it survived the paste.
    await harness.page.evaluate(() => {
      const depth = document.querySelectorAll<HTMLInputElement>('#groups fieldset .depth')[1]!;
      depth.value = '-1.5';
      depth.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Copy from Face 1.
    await harness.page.evaluate((id) => {
      document.querySelector<HTMLElement>(`.face[data-id="${id}"] .activate`)?.click();
    }, topId);
    await waitStatus('Face 1 active');
    await clickFaceButton(topId, 'copy-layout');
    await waitStatus('Copied layout from Face 1');

    // Paste onto Face 2.
    await clickFaceButton(bottomId, 'paste-layout');
    await waitStatus('Pasted layout onto Face 2');

    // "unique" should retain its depth of -1.5.
    const uniqueDepth = await harness.page.evaluate(
      ([id, name]) => window.inlayr.groupDepth(id, name),
      [bottomId, 'unique'] as [string, string],
    );
    expect(uniqueDepth).toBeCloseTo(-1.5, 2);
  }, 240_000);

  it('AC4 — copy is not an undo step; paste is one undo step', async () => {
    const { topId, bottomId } = await loadTwoFaces();

    // Activate top face.
    await harness.page.evaluate((id) => {
      document.querySelector<HTMLElement>(`.face[data-id="${id}"] .activate`)?.click();
    }, topId);
    await waitStatus('Face 1 active');

    const depthBefore = await harness.page.evaluate(
      ([id, name]) => window.inlayr.groupDepth(id, name),
      [bottomId, 'red'] as [string, string],
    );

    const undoBefore = await harness.page.evaluate(() => window.inlayr.undoDepth());

    // Copy is non-destructive.
    await clickFaceButton(topId, 'copy-layout');
    await waitStatus('Copied layout from Face 1');
    const undoAfterCopy = await harness.page.evaluate(() => window.inlayr.undoDepth());
    expect(undoAfterCopy).toBe(undoBefore);

    // Paste records one step.
    await clickFaceButton(bottomId, 'paste-layout');
    await waitStatus('Pasted layout onto Face 2');
    const undoAfterPaste = await harness.page.evaluate(() => window.inlayr.undoDepth());
    expect(undoAfterPaste).toBe(undoBefore + 1);

    // Undo the paste restores Face 2's previous depth.
    await harness.page.keyboard.press('Control+Z');
    await harness.page.waitForTimeout(200);
    const depthAfterUndo = await harness.page.evaluate(
      ([id, name]) => window.inlayr.groupDepth(id, name),
      [bottomId, 'red'] as [string, string],
    );
    expect(depthAfterUndo).toBeCloseTo(depthBefore!, 2);
  }, 240_000);

  it('AC5 — clipboard survives paste (paste buttons remain enabled)', async () => {
    const { topId, bottomId } = await loadTwoFaces();

    await clickFaceButton(topId, 'copy-layout');
    await waitStatus('Copied layout from Face 1');
    await clickFaceButton(bottomId, 'paste-layout');
    await waitStatus('Pasted layout onto Face 2');

    // After paste the clipboard is still populated.
    const clipboard = await harness.page.evaluate(() => window.inlayr.layoutClipboard());
    expect(clipboard).not.toBeNull();

    // The paste button on Face 1 is still enabled.
    const disabled = await harness.page.evaluate((id) => {
      return document.querySelector<HTMLButtonElement>(`.face[data-id="${id}"] .paste-layout`)!.disabled;
    }, topId);
    expect(disabled).toBe(false);
  }, 240_000);

  it('AC6 — Ctrl+Shift+C copies from active face; Ctrl+Shift+V pastes onto it', async () => {
    const { topId, bottomId } = await loadTwoFaces();

    // Activate Face 1, set a known x.
    await harness.page.evaluate((id) => {
      document.querySelector<HTMLElement>(`.face[data-id="${id}"] .activate`)?.click();
    }, topId);
    await waitStatus('Face 1 active');
    await harness.page.evaluate(() => {
      const ix = document.querySelector<HTMLInputElement>('#x')!;
      ix.value = '4'; ix.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Ctrl+Shift+C copies.
    await harness.page.keyboard.press('Control+Shift+C');
    await waitStatus('Copied layout from Face 1');

    // Switch to Face 2, paste with Ctrl+Shift+V.
    await harness.page.evaluate((id) => {
      document.querySelector<HTMLElement>(`.face[data-id="${id}"] .activate`)?.click();
    }, bottomId);
    await waitStatus('Face 2 active');
    await harness.page.keyboard.press('Control+Shift+V');
    await waitStatus('Pasted layout onto Face 2');

    const shared = await harness.page.evaluate((id) => window.inlayr.faceShared(id), bottomId);
    expect(shared!.x).toBeCloseTo(4, 1);
  }, 240_000);

  it('AC6 — Ctrl+Shift+M pastes + mirrors on the active face', async () => {
    const { topId, bottomId } = await loadTwoFaces();

    await harness.page.evaluate((id) => {
      document.querySelector<HTMLElement>(`.face[data-id="${id}"] .activate`)?.click();
    }, topId);
    await waitStatus('Face 1 active');
    await harness.page.evaluate(() => {
      const ix = document.querySelector<HTMLInputElement>('#x')!;
      ix.value = '5'; ix.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await harness.page.keyboard.press('Control+Shift+C');
    await waitStatus('Copied layout from Face 1');

    await harness.page.evaluate((id) => {
      document.querySelector<HTMLElement>(`.face[data-id="${id}"] .activate`)?.click();
    }, bottomId);
    await waitStatus('Face 2 active');
    await harness.page.keyboard.press('Control+Shift+M');
    await waitStatus('Pasted layout onto Face 2');

    const shared = await harness.page.evaluate((id) => window.inlayr.faceShared(id), bottomId);
    expect(shared!.x).toBeCloseTo(-5, 1);
  }, 240_000);

  it('AC7 — paste onto a face with no groups shows error and makes no change', async () => {
    // Add a third empty face.
    await harness.upload('#model', 'box.stl', boxStl());
    await harness.page.waitForFunction(() => window.inlayr !== undefined);
    await waitStatus('Click a flat face');

    // Pick one face with artwork.
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.upload('#svg', 'two.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');

    // Add a second face but no SVG (zero groups).
    await harness.page.evaluate(() => window.inlayr.setView('bottom'));
    await harness.page.waitForTimeout(500);
    const model = await harness.page.evaluate(() => window.inlayr.modelScreenBox());
    await harness.page.mouse.click(model!.x + model!.width / 2, model!.y + model!.height / 2);
    await waitStatus('Added Face 2');

    const faces = await harness.page.evaluate(() => window.inlayr.faces());
    const topId = faces[0]!.id;
    const emptyId = faces[1]!.id;

    await clickFaceButton(topId, 'copy-layout');
    await waitStatus('Copied layout from Face 1');

    await clickFaceButton(emptyId, 'paste-layout');
    // Status must be an error message.
    const statusText = await harness.text('#status');
    expect(statusText).toMatch(/no groups/i);

    // Face 2 still has 0 groups.
    const afterFaces = await harness.page.evaluate(() => window.inlayr.faces());
    expect(afterFaces.find((f) => f.id === emptyId)!.groups).toHaveLength(0);
  }, 240_000);

  it('AC9 — Copy layout button is disabled when a face has no groups', async () => {
    await harness.upload('#model', 'box.stl', boxStl());
    await harness.page.waitForFunction(() => window.inlayr !== undefined);
    await waitStatus('Click a flat face');

    // Add an empty face (no SVG loaded).
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');

    const faces = await harness.page.evaluate(() => window.inlayr.faces());
    const id = faces[0]!.id;
    const disabled = await harness.page.evaluate((faceId) => {
      return document.querySelector<HTMLButtonElement>(`.face[data-id="${faceId}"] .copy-layout`)!.disabled;
    }, id);
    expect(disabled).toBe(true);
  }, 240_000);
});
