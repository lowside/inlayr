/**
 * End-to-end: copy / paste / mirror layout across faces (spec 0014).
 *
 * Uses the same box-STL + two-group-SVG fixture as the other e2e suites.
 * Both faces carry the same SVG so group names match, which is the knife-scale
 * use case. All assertions go through `window.inlayr` test hooks.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSection, startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string, timeout = 60_000) =>
  harness.page.waitForFunction(
    (needle) => document.getElementById('statusItems')!.innerText!.includes(needle),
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
  // Both fold once artwork is in; these tests work in the face rows and artwork list.
  await openSection(harness.page, 'filesSection');
  await openSection(harness.page, 'facesSection');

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

async function chooseTarget(id: string): Promise<void> {
  await openSection(harness.page, 'facesSection');
  const row = harness.page.locator('.face.active .layout-row');
  await row.locator('summary').click();
  await row.locator('.artwork-target').selectOption(id);
}

describe('two SVGs whose groups share a name (0034)', () => {
  it('keeps each at its own size through Copy layout and Paste layout', async () => {
    const { topId, bottomId } = await loadTwoFaces();
    const { page } = harness;
    const plain = (size: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="#ff0000"/></svg>`;
    for (const [id, sizes] of [[topId, [20, 600]], [bottomId, [600, 20]]] as const) {
      await clickFaceButton(id, 'activate');
      for (const size of sizes) {
        await page.setInputFiles('#svg', { name: `plain-${size}.svg`, mimeType: 'image/svg+xml', buffer: Buffer.from(plain(size)) });
        await waitStatus(`plain-${size}.svg`);
      }
    }
    const placements = (id: string) => page.evaluate((faceId) => {
      const face = window.inlayr.faces().find((candidate) => candidate.id === faceId)!;
      return { shared: window.inlayr.faceShared(faceId)!, face };
    }, id);
    const before = await placements(bottomId);
    await clickFaceButton(topId, 'copy-layout');
    await clickFaceButton(bottomId, 'paste-layout');
    await waitStatus('Pasted layout onto Face 2: 4 of 4');
    expect((await placements(bottomId)).shared.scaleX).toBeCloseTo(before.shared.scaleX, 9);
    await page.locator('input[name=scope][value=group]').check();
    const cards = page.locator('#groups fieldset.group');
    for (const card of [cards.nth(2), cards.nth(3)]) {
      await card.press('Enter');
      expect(await page.evaluate(() => window.inlayr.placementSizeState().dimensions.width)).toBeCloseTo(9, 1);
    }
  }, 240_000);
});

describe('apply artwork (0033)', () => {
  it('does not apply or record history from a collapsed sidebar with a destination still selected', async () => {
    const { topId } = await loadTwoFaces();
    const { page } = harness;
    await chooseTarget(topId);
    const before = await page.evaluate((id) => ({ shared: window.inlayr.faceShared(id), depth: window.inlayr.undoDepth() }), topId);
    await page.locator('#sidebarToggle').click();
    await page.keyboard.press('Control+Shift+Y');
    await page.keyboard.press('Meta+Shift+Y');
    expect(await page.evaluate((id) => ({ shared: window.inlayr.faceShared(id), depth: window.inlayr.undoDepth() }), topId)).toEqual(before);
    await page.locator('#sidebarToggle').click();
    await page.keyboard.press('Control+Shift+Y');
    // 0044: notice names replaced/source artworks (counter-prefixed by harness) and ends "Undo to restore."
    expect(await harness.text('.sc-transient')).toContain('on Face 1 with');
    expect(await harness.text('.sc-transient')).toContain('two.svg, layout mirrored on Y.');
    expect(await harness.text('.sc-transient')).toContain('Undo to restore.');
  }, 240_000);

  it.each(['x', 'y'] as const)('resizes the %s mirror and its retained text without flipping either layer', async (axis) => {
    const { topId, bottomId } = await loadTwoFaces();
    const { page } = harness;
    await page.locator('details.text summary').click();
    await page.locator('#textValue').fill('B');
    await page.locator('#textSize').fill('5');
    await page.locator('#addText').click();
    await waitStatus('Added "B"');
    await clickFaceButton(topId, 'activate');
    await chooseTarget(bottomId);
    await page.locator(`.apply-mirror-${axis}`).click();
    await clickFaceButton(bottomId, 'activate');
    await page.waitForFunction(() => !window.inlayr.cameraState().moving && window.inlayr.previewBounds().length === 3);
    const mirrored = axis === 'x' ? 'scaleX' : 'scaleY';
    const other = axis === 'x' ? 'scaleY' : 'scaleX';
    for (const scope of ['all', 'group']) {
      if (scope === 'group') {
        await page.locator('input[name=scope][value=group]').check();
        await page.locator('#groups fieldset.group').last().press('Enter');
        expect(await harness.text('#scaleXScope')).toBe('B');
      }
      const placement = () => page.evaluate(({ id, scope }) => scope === 'all'
        ? window.inlayr.faceShared(id)! : window.inlayr.groupPlacement(id, 'B')!, { id: bottomId, scope });
      const before = await placement();
      expect(before[mirrored]).toBeLessThan(0);
      const handles = (await page.evaluate(() => window.inlayr.handles()))!;
      const center = await harness.pointOnFace(...handles.center);
      const corner = await harness.pointOnFace(...handles.corners[2]);
      await page.mouse.move(corner.x, corner.y);
      await page.mouse.down();
      await page.mouse.move(center.x + 0.8 * (corner.x - center.x), center.y + 0.8 * (corner.y - center.y), { steps: 8 });
      await page.mouse.up();
      const after = await placement();
      expect(after[mirrored] / before[mirrored]).toBeCloseTo(0.8, 1);
      expect(after[other] / before[other]).toBeCloseTo(0.8, 1);
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -100);
      await page.keyboard.up('Control');
      await expect.poll(async () => (await placement())[mirrored]).toBeLessThan(after[mirrored]);
      await page.locator(`#${mirrored}`).fill('75');
      await page.locator(`#${mirrored}`).blur();
      expect((await placement())[mirrored]).toBe(-0.75);
    }
  }, 240_000);

  it('AC1-2: shows replacement hint when target is chosen, scoped to that target (0044)', async () => {
    const { bottomId } = await loadTwoFaces();
    const { page } = harness;
    // Face 2 (bottom) is active after loadTwoFaces. Replace its artwork with wolf.svg.
    await page.locator('.remove-artwork').click();
    await harness.upload('#svg', 'wolf.svg', oneGroupSvg);
    await waitStatus('onto Face 2');
    // Activate Face 1 (top) — the source with two.svg.
    await page.locator('.face:not(.active) .activate').click();
    await waitStatus('Face 1 active');
    // Open Layout actions and check the hint before and after selecting a target.
    const row = page.locator('.face.active .layout-row');
    await row.locator('summary').click();
    const hint = row.locator('.apply-artwork-hint');
    // Before selection: generic hint — does not name the specific artwork.
    expect(await hint.textContent()).not.toContain('wolf.svg');
    // AC1: once target with an artwork is chosen, hint names the artwork and face.
    await row.locator('.artwork-target').selectOption(bottomId);
    await page.waitForFunction(
      () => document.querySelector('.face.active .apply-artwork-hint')?.textContent?.includes('wolf.svg on Face 2'),
    );
    expect(await hint.textContent()).toContain('wolf.svg on Face 2');
    expect(await hint.textContent()).toContain('Keeps Face 2 colours');
    // Reset: clearing the selection reverts to the generic hint.
    await row.locator('.artwork-target').selectOption('');
    expect(await hint.textContent()).not.toContain('wolf.svg');
  }, 240_000);

  it('names every SVG that Apply replaces and says when typed text is kept (0044)', async () => {
    const { bottomId } = await loadTwoFaces();
    const { page } = harness;
    const hint = page.locator('.face.active .apply-artwork-hint');
    const activate = async (label: string) => {
      await page.locator('.face:not(.active) .activate').click();
      await waitStatus(`${label} active`);
    };
    // Face 2 is empty.
    await page.locator('.remove-artwork').click();
    await activate('Face 1');
    await chooseTarget(bottomId);
    expect(await hint.textContent()).toBe('Face 2 is empty. Add artwork or text to it before you apply.');

    // Typed text only.
    await activate('Face 2');
    await page.locator('details.text summary').click();
    await page.locator('#textValue').fill('B');
    await page.locator('#addText').click();
    await waitStatus('Added "B"');
    await activate('Face 1');
    await chooseTarget(bottomId);
    expect(await hint.textContent()).toBe('Adds this artwork to Face 2. Keeps Face 2 typed text.');

    // Two SVGs beside the text.
    await activate('Face 2');
    await harness.upload('#svg', 'wolf.svg', oneGroupSvg);
    await page.waitForFunction(() => document.querySelectorAll('.remove-artwork').length === 1);
    await harness.upload('#svg', 'badge.svg', oneGroupSvg);
    await page.waitForFunction(() => document.querySelectorAll('.remove-artwork').length === 2);
    await activate('Face 1');
    await chooseTarget(bottomId);
    // The harness prefixes uploaded names with a counter.
    expect(await hint.textContent()).toMatch(/^Replaces \d+-wolf\.svg and \d+-badge\.svg on Face 2\. Keeps Face 2 colours and typed text\.$/);
    await page.locator('.apply-artwork').click();
    expect(await harness.text('.sc-transient')).toMatch(/^Replaced \d+-wolf\.svg and \d+-badge\.svg on Face 2 with \d+-two\.svg\./);
  }, 240_000);

  it('AC3-5: success notice names the replaced artwork, recoloured groups, and Undo (0044)', async () => {
    const { bottomId } = await loadTwoFaces();
    const { page } = harness;
    // Face 2 (bottom) is active. Replace its artwork with wolf.svg (1 grey group "wolf").
    await page.locator('.remove-artwork').click();
    await harness.upload('#svg', 'wolf.svg', oneGroupSvg);
    await waitStatus('onto Face 2');
    // Activate Face 1 (source: two.svg with "red" and "green" groups).
    await page.locator('.face:not(.active) .activate').click();
    await waitStatus('Face 1 active');
    // Apply Face 1's artwork to Face 2 with Mirror X.
    await chooseTarget(bottomId);
    await page.locator('.apply-mirror-x').click();
    const notice = await harness.text('.sc-transient');
    // AC3: names the replaced artwork and target, ends "Undo to restore."
    // (harness counter-prefixes filenames, so check the meaningful suffix)
    expect(notice).toContain('wolf.svg on Face 2');
    expect(notice).toContain('Undo to restore.');
    // AC4: "red" inherits wolf's grey (name matched → colour kept from target) → disclosed.
    expect(notice).toContain('"red" keeps Face 2');
    // AC5: "green" keeps its SVG colour (not from target) → not disclosed.
    expect(notice).not.toContain('"green" keeps Face 2');
  }, 240_000);

  it('replaces the other SVG in one step, rebuilds draft and keeps the clipboard', async () => {
    const { topId, bottomId } = await loadTwoFaces();
    const { page } = harness;
    await page.locator('.remove-artwork').click();
    await harness.upload('#svg', 'wolf.svg', oneGroupSvg);
    await waitStatus('onto Face 2');
    await page.waitForFunction(() => window.inlayr.faces()[1].groups[0] === 'wolf');
    await clickFaceButton(bottomId, 'copy-layout');
    const clipboard = await page.evaluate(() => window.inlayr.layoutClipboard());
    await clickFaceButton(topId, 'activate');
    await page.waitForFunction(() => window.inlayr.previewBounds().length === 2);
    const sourceName = await harness.text('#svgLoaded');
    await chooseTarget(bottomId);
    const before = await page.evaluate(() => ({
      depth: window.inlayr.undoDepth(), builds: window.inlayr.previewBuilds(), shared: window.inlayr.faceShared(window.inlayr.activeFaceId()!),
    }));
    await page.locator('.apply-mirror-x').click();
    // 0044: notice names replaced artwork and ends "Undo to restore." (harness counter-prefixes filenames)
    expect(await harness.text('.sc-transient')).toContain('wolf.svg on Face 2');
    expect(await harness.text('.sc-transient')).toContain('Undo to restore.');
    expect(await page.evaluate(() => window.inlayr.activeFaceId())).toBe(topId);
    expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(before.depth + 1);
    expect(await page.evaluate(() => window.inlayr.layoutClipboard())).toEqual(clipboard);
    expect(await page.evaluate((id) => window.inlayr.faceShared(id), bottomId)).toMatchObject({ scaleX: -before.shared!.scaleX });
    await page.waitForFunction((builds) => window.inlayr.previewBuilds() > builds, before.builds);
    await clickFaceButton(bottomId, 'activate');
    await page.waitForFunction(() => window.inlayr.previewBounds().some((mesh) => mesh.id === window.inlayr.activeGroupId()));
    expect(await page.evaluate(() => window.inlayr.previewBounds())).toHaveLength(2);
    expect(await harness.text('#svgLoaded')).toBe(sourceName);
    expect(await page.isVisible('#faces .face.active:focus')).toBe(true);
    await page.keyboard.press('Control+Z');
    expect(await page.evaluate(() => window.inlayr.faces()[1].groups)).toEqual(['wolf']);
    expect(await page.evaluate(() => window.inlayr.layoutClipboard())).toEqual(clipboard);
  }, 240_000);

  it('applies as-is or mirrored on Y, with a shortcut only for an open, chosen destination outside fields', async () => {
    const { topId, bottomId } = await loadTwoFaces();
    const { page } = harness;
    const before = await page.evaluate(() => window.inlayr.undoDepth());
    const shortcut = () => page.keyboard.press('Control+Shift+Y');
    await chooseTarget(topId);
    await page.locator('.artwork-target').focus();
    await shortcut();
    await page.locator('.face.active summary').click();
    await shortcut();
    expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(before);
    await page.locator('.face.active summary').click();
    await shortcut();
    // 0044: naming the replaced artwork and "Undo to restore." (counter-prefix on filenames)
    expect(await harness.text('.sc-transient')).toContain('two.svg on Face 1 with');
    expect(await harness.text('.sc-transient')).toContain('two.svg, layout mirrored on Y.');
    expect(await harness.text('.sc-transient')).toContain('Undo to restore.');
    expect((await page.evaluate((id) => window.inlayr.faceShared(id), topId))!.scaleY).toBeLessThan(0);
    await chooseTarget(topId);
    await page.locator('.apply-artwork').click();
    // 0044: apply as-is also uses new grammar.
    expect(await harness.text('.sc-transient')).toContain('two.svg on Face 1 with');
    expect(await harness.text('.sc-transient')).toContain('Undo to restore.');
    expect(await page.evaluate((id) => window.inlayr.faceShared(id), topId)).toEqual(await page.evaluate((id) => window.inlayr.faceShared(id), bottomId));
    await chooseTarget(topId);
    await page.locator('.apply-mirror-y').click();
    expect((await page.evaluate((id) => window.inlayr.faceShared(id), topId))!.scaleY).toBeLessThan(0);
  }, 240_000);
});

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
      depth.dispatchEvent(new Event('change', { bubbles: true }));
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
      depth.dispatchEvent(new Event('change', { bubbles: true }));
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
      depth.dispatchEvent(new Event('change', { bubbles: true }));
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
    const statusText = await harness.page.locator('.sc-error .sc-text').last().innerText();
    expect(statusText).toMatch(/no groups/i);

    // Face 2 still has 0 groups.
    const afterFaces = await harness.page.evaluate(() => window.inlayr.faces());
    expect(afterFaces.find((f) => f.id === emptyId)!.groups).toHaveLength(0);

    await clickFaceButton(topId, 'activate');
    const depth = await harness.page.evaluate(() => window.inlayr.undoDepth());
    await chooseTarget(emptyId);
    await harness.page.locator('.apply-artwork').click();
    expect(await harness.page.locator('.sc-error .sc-text').last().innerText()).toBe('Face 2 has no groups to apply artwork to.');
    expect(await harness.page.evaluate(() => window.inlayr.undoDepth())).toBe(depth);
    expect(await harness.page.evaluate(() => window.inlayr.faces())).toEqual(afterFaces);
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
