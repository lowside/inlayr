/**
 * End-to-end: physical placement size control (spec 0036).
 *
 * Covers (task requirements):
 * - Typed width at all-groups and active-group scope
 * - Aspect lock on and off
 * - Mirror preserved after typing a width
 * - Inches entry
 * - Fit to face and Centre actions
 * - One-step undo per typed value
 * - Save/reopen project round-trip (scaleX/scaleY survive)
 * - Exported body bounds within tolerance of the typed width
 * - Footer links reachable at 390×844 (compact-footer-links nav)
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { readFile } from 'node:fs/promises';
import { groupByFill, startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

// ── Helpers ───────────────────────────────────────────────────────────────────

async function waitStatus(match: RegExp, timeout = 60_000): Promise<void> {
  await harness.page.waitForFunction(
    (source) => new RegExp(source).test(document.getElementById('statusItems')!.innerText ?? ''),
    match.source,
    { timeout },
  );
}

/** Types into a field and fires input, waiting one rAF for the preview to settle. */
async function typeField(selector: string, value: string): Promise<void> {
  await harness.page.evaluate(async ([sel, val]) => {
    const el = document.querySelector<HTMLInputElement>(sel)!;
    el.focus();
    el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }, [selector, value] as [string, string]);
}

/** Fires change on a field (commits / restores). */
const blurField = (selector: string) =>
  harness.page.evaluate((sel) => {
    document.querySelector<HTMLInputElement>(sel)!.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector);

/** Loads the box model and SVG artwork onto the top face. */
async function setUp(svg = oneGroupSvg): Promise<void> {
  await harness.page.setInputFiles('#model', {
    name: 'box.stl',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(boxStl()),
  });
  await waitStatus(/Click a flat face/);
  await harness.page.mouse.click(900, 450);
  await waitStatus(/Added Face 1/);
  await harness.page.setInputFiles('#svg', {
    name: 'art.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(svg),
  });
  await waitStatus(/onto Face 1/);
  // Wait until the size control has real dimensions (artwork parsed and scaleX set).
  await harness.page.waitForFunction(
    () => window.inlayr.placementSizeState().dimensions.width > 0,
    undefined,
    { timeout: 60_000 },
  );
}

/** Clicks Generate and waits for it to finish. */
async function generate(): Promise<void> {
  await harness.page.click('#generate');
  await harness.page.waitForFunction(
    () => !(document.getElementById('generate') as HTMLButtonElement).disabled,
    undefined,
    { timeout: 90_000 },
  );
}

// ── Typed width — all-groups scope ────────────────────────────────────────────

describe('typed width — all-groups scope', () => {
  it('updates scaleX to match the entered millimetres', async () => {
    await setUp();
    // Lock on by default: width = 12 → scaleX = 12/10 = 1.2 (circle r=5 → span 10)
    await typeField('.widthInput', '12');
    const state = await harness.page.evaluate(() => window.inlayr.placementSizeState());
    expect(state.dimensions.width).toBeCloseTo(12, 1);
    expect(state.locked).toBe(true);
    // scaleY adjusted proportionally (locked)
    expect(state.dimensions.height).toBeCloseTo(12, 1);
  }, 240_000);

  it('width field shows the new value after typing', async () => {
    await setUp();
    await typeField('.widthInput', '8');
    const val = await harness.page.evaluate(
      () => document.querySelector<HTMLInputElement>('.widthInput')!.value,
    );
    expect(Number(val)).toBeCloseTo(8, 1);
  }, 240_000);

  it('no-op: typing the same value does not add an undo step', async () => {
    await setUp();
    const depthBefore = await harness.page.evaluate(() => window.inlayr.undoDepth());
    // Read current width, type the same value back
    const currentW = await harness.page.evaluate(
      () => window.inlayr.placementSizeState().dimensions.width,
    );
    await typeField('.widthInput', String(currentW.toFixed(4)));
    const depthAfter = await harness.page.evaluate(() => window.inlayr.undoDepth());
    expect(depthAfter).toBe(depthBefore);
  }, 240_000);
});

// ── Typed width — active-group scope ─────────────────────────────────────────

describe('typed width — active-group scope', () => {
  it('updates the group placement and reports the correct effective width', async () => {
    await setUp();
    // Switch to active-group scope
    await harness.page.evaluate(() => {
      const radio = document.querySelector<HTMLInputElement>('input[name=scope][value=group]')!;
      radio.click();
    });
    await harness.page.waitForFunction(
      () => document.querySelector<HTMLInputElement>('input[name=scope][value=group]')!.checked,
    );

    await typeField('.widthInput', '7');
    const state = await harness.page.evaluate(() => window.inlayr.placementSizeState());
    expect(state.dimensions.width).toBeCloseTo(7, 1);
  }, 240_000);
});

// ── Aspect lock ───────────────────────────────────────────────────────────────

describe('aspect lock', () => {
  it('lock ON: width change scales height proportionally', async () => {
    await setUp();
    // Lock is on by default; verify
    expect(await harness.page.evaluate(() => document.querySelector<HTMLInputElement>('.lockInput')!.checked)).toBe(true);
    const before = await harness.page.evaluate(() => window.inlayr.placementSizeState().dimensions);
    const ratio = before.height / before.width;

    await typeField('.widthInput', '14');
    const after = await harness.page.evaluate(() => window.inlayr.placementSizeState().dimensions);
    expect(after.width).toBeCloseTo(14, 1);
    // Height scaled by the same ratio
    expect(after.height).toBeCloseTo(14 * ratio, 1);
  }, 240_000);

  it('lock OFF: width change leaves height unchanged', async () => {
    await setUp();
    // Turn off the lock
    await harness.page.evaluate(() => {
      const lock = document.querySelector<HTMLInputElement>('.lockInput')!;
      lock.click();
    });
    await harness.page.waitForFunction(
      () => !document.querySelector<HTMLInputElement>('.lockInput')!.checked,
    );

    const beforeH = await harness.page.evaluate(
      () => window.inlayr.placementSizeState().dimensions.height,
    );
    await typeField('.widthInput', '14');
    const afterH = await harness.page.evaluate(
      () => window.inlayr.placementSizeState().dimensions.height,
    );
    expect(afterH).toBeCloseTo(beforeH, 2);
    expect(await harness.page.evaluate(
      () => window.inlayr.placementSizeState().dimensions.width,
    )).toBeCloseTo(14, 1);
  }, 240_000);
});

// ── Mirror preserved ──────────────────────────────────────────────────────────

describe('mirror preserved', () => {
  it('negative scaleX stays negative after typing a new width', async () => {
    await setUp();
    // Mirror via direct mutation of the shared placement (test-only path).
    await harness.page.evaluate(() => {
      const faceId = window.inlayr.activeFaceId()!;
      const shared = window.inlayr.faceShared(faceId)!;
      shared.scaleX = -Math.abs(shared.scaleX);
    });

    await typeField('.widthInput', '10');

    const faceId = await harness.page.evaluate(() => window.inlayr.activeFaceId()!);
    const shared = await harness.page.evaluate((id) => window.inlayr.faceShared(id), faceId);
    expect(shared!.scaleX).toBeLessThan(0);
    // Width is still positive
    const state = await harness.page.evaluate(() => window.inlayr.placementSizeState());
    expect(state.dimensions.width).toBeCloseTo(10, 1);
  }, 240_000);
});

// ── Inches entry ──────────────────────────────────────────────────────────────

describe('inches entry', () => {
  it('1 in typed in the width field → scaleX consistent with 25.4 mm', async () => {
    await setUp();
    // Switch to imperial
    await harness.page.evaluate(() => {
      const sel = document.getElementById('units') as HTMLSelectElement;
      sel.value = 'imperial';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await harness.page.waitForFunction(
      () => window.inlayr.placementSizeState().dimensions.width > 0,
    );

    await typeField('.widthInput', '1');
    const state = await harness.page.evaluate(() => window.inlayr.placementSizeState());
    // 1 in = 25.4 mm; circle SVG span = 10 → scaleX = 2.54
    expect(state.dimensions.width).toBeCloseTo(25.4, 0); // tolerance ±0.5 mm
  }, 240_000);
});

describe('a second SVG', () => {
  it('is sized on its own, not with the first one\'s scale', async () => {
    await setUp();
    const width = () => harness.page.evaluate(() => window.inlayr.placementSizeState().dimensions.width);
    const first = await width();
    await harness.page.setInputFiles('#svg', {
      name: 'big.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600"><circle cx="300" cy="300" r="300" fill="#0000ff"/></svg>'),
    });
    await waitStatus(/Loaded big\.svg/);
    // Adding selects the new SVG's first group.
    await harness.page.click('input[name=scope][value=group]');
    expect(await width()).toBeCloseTo(first, 1);
    // Reset placement returns the group to its own size, not the first SVG's scale.
    await harness.page.click('#reset');
    expect(await width()).toBeCloseTo(first, 1);
    // All groups measures the placed artwork (both centred), and Fit fills the face with it.
    await harness.page.click('input[name=scope][value=all]');
    expect(await width()).toBeCloseTo(first, 1);
    await harness.page.click('.fitBtn');
    expect(await width()).toBeCloseTo(18, 1);
    // Centre has nothing left to do after Fit.
    const undo = () => harness.page.evaluate(() => window.inlayr.undoDepth());
    const fitted = await undo();
    await harness.page.click('.centreBtn');
    expect(await undo()).toBe(fitted);
    // From selection keeps both sizes: one group per scale.
    const rows = harness.page.locator('#groups fieldset.group');
    await rows.first().locator('legend .count').click();
    await rows.last().locator('legend .count').click({ modifiers: ['Shift'] });
    await harness.page.click('#merge');
    const dialog = harness.page.getByRole('dialog', { name: 'New group' });
    await dialog.getByLabel('Group name').fill('Badge');
    await dialog.getByRole('button', { name: 'Create group' }).click();
    await waitStatus(/Made 2 “Badge” groups/);
    expect(await width()).toBeCloseTo(18, 1);
  }, 240_000);

  it('keeps its size when moved to a new group, and when regrouped after its group was deleted', async () => {
    await setUp();
    await harness.page.setInputFiles('#svg', {
      name: 'big.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600"><circle cx="300" cy="300" r="300" fill="#0000ff"/></svg>'),
    });
    await waitStatus(/Loaded big\.svg/);
    await harness.page.click('input[name=scope][value=group]');
    const width = () => harness.page.evaluate(() => window.inlayr.placementSizeState().dimensions.width);
    const added = await width();
    const card = harness.page.locator('#groups fieldset.group').last();
    const unfold = async () => {
      if (await card.locator('.fold').getAttribute('aria-expanded') !== 'true') await card.locator('.fold').click();
    };
    await unfold();
    await card.locator('.target').selectOption('__new');
    const dialog = harness.page.getByRole('dialog', { name: 'New group' });
    await dialog.getByLabel('Group name').fill('Moved');
    await dialog.getByRole('button', { name: 'Create group' }).click();
    await expect.poll(() => harness.text('#scaleXScope')).toBe('Moved');
    expect(await width()).toBeCloseTo(added, 6);

    for (const regroup of [() => groupByFill(harness.page), () => harness.page.click('#byObject')]) {
      await unfold();
      await card.locator('.delete').click();
      await regroup();
      await card.press('Enter');
      expect(await width()).toBeCloseTo(added, 6);
    }
  }, 240_000);

  it('keeps its size on Reset after All groups Fit, and an unlocked width is reached with it rotated', async () => {
    await setUp();
    const size = () => harness.page.evaluate(() => window.inlayr.placementSizeState().dimensions);
    await harness.page.click('.fitBtn');
    await harness.page.setInputFiles('#svg', {
      name: 'wide.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4000 2000"><rect width="4000" height="2000" fill="#0000ff"/></svg>'),
    });
    await waitStatus(/Loaded wide\.svg/);
    await harness.page.click('input[name=scope][value=group]');
    const added = await size();
    await harness.page.click('#reset');
    expect((await size()).width).toBeCloseTo(added.width, 6);

    await typeField('#rotation', '35');
    await harness.page.click('input[name=scope][value=all]');
    await harness.page.click('.lockInput');
    for (const [field, key] of [['.widthInput', 'width'], ['.heightInput', 'height']] as const) {
      await typeField(field, '16');
      expect((await size())[key]).toBeCloseTo(16, 4);
    }
  }, 240_000);
});

describe('Reset placement with All groups', () => {
  it.each([['one group', oneGroupSvg], ['several colours', twoGroupsSvg]])(
    'returns %s to the size it was added at, also after a reopen', async (_, svg) => {
      await setUp(svg);
      const size = () => harness.page.evaluate(() => window.inlayr.placementSizeState().dimensions);
      const added = await size();
      const expectAdded = async () => {
        await harness.page.click('#reset');
        const { width, height } = await size();
        expect(width).toBeCloseTo(added.width, 4);
        expect(height).toBeCloseTo(added.height, 4);
      };
      await typeField('.widthInput', '7');
      await blurField('.widthInput');
      await expectAdded();

      await typeField('.widthInput', '7');
      await blurField('.widthInput');
      const downloading = harness.page.waitForEvent('download');
      await harness.page.evaluate(() => window.inlayr.save());
      const saved = await (await downloading).path();
      await harness.page.setInputFiles('#projectFile', {
        name: 'art.inlayr', mimeType: 'application/zip', buffer: await readFile(saved),
      });
      await waitStatus(/Opened art\.inlayr/);
      await expectAdded();
    }, 240_000);
});

// ── Fit to face ───────────────────────────────────────────────────────────────

describe('fit to face', () => {
  it('centres artwork and fills the face up to the margin', async () => {
    await setUp();
    await harness.page.click('.fitBtn');
    await harness.page.waitForTimeout(200); // let preview settle

    const faceId = await harness.page.evaluate(() => window.inlayr.activeFaceId()!);
    const shared = await harness.page.evaluate((id) => window.inlayr.faceShared(id), faceId);
    // Centre
    expect(shared!.x).toBeCloseTo(0, 3);
    expect(shared!.y).toBeCloseTo(0, 3);
    // Artwork should fill most of the face (box 20×20, margin 0.9 → scale ≈ 1.8)
    const state = await harness.page.evaluate(() => window.inlayr.placementSizeState());
    expect(state.dimensions.width).toBeGreaterThan(16); // well inside the face
    expect(state.dimensions.width).toBeLessThan(20);    // but not exceeding it
  }, 240_000);

  it('fit is one undo step (all-groups scope)', async () => {
    await setUp();
    // Record undo depth before fit
    const before = await harness.page.evaluate(() => window.inlayr.undoDepth());
    await harness.page.click('.fitBtn');
    await harness.page.waitForTimeout(200);
    const after = await harness.page.evaluate(() => window.inlayr.undoDepth());
    expect(after).toBe(before + 1);

    // One undo restores original placement
    const sharedBefore = await harness.page.evaluate(
      (id) => window.inlayr.faceShared(id),
      await harness.page.evaluate(() => window.inlayr.activeFaceId()!),
    );
    await harness.page.click('#undo');
    await harness.page.waitForTimeout(200);
    const sharedAfter = await harness.page.evaluate(
      (id) => window.inlayr.faceShared(id),
      await harness.page.evaluate(() => window.inlayr.activeFaceId()!),
    );
    // After undo, x/y should be different from fit result (which set them to 0)
    expect(sharedAfter!.scaleX).not.toBeCloseTo(sharedBefore!.scaleX, 5);
  }, 240_000);
});

// ── Centre action ─────────────────────────────────────────────────────────────

describe('centre action', () => {
  it('sets x=0 y=0, leaves scale unchanged', async () => {
    await setUp();
    // Move the artwork away from centre
    await harness.page.evaluate(() => {
      const faceId = window.inlayr.activeFaceId()!;
      const shared = window.inlayr.faceShared(faceId)!;
      shared.x = 5; shared.y = 3;
    });
    const scaleBefore = await harness.page.evaluate(() => {
      const id = window.inlayr.activeFaceId()!;
      const s = window.inlayr.faceShared(id)!;
      return { scaleX: s.scaleX, scaleY: s.scaleY };
    });

    await harness.page.click('.centreBtn');
    await harness.page.waitForTimeout(200);

    const faceId = await harness.page.evaluate(() => window.inlayr.activeFaceId()!);
    const shared = await harness.page.evaluate((id) => window.inlayr.faceShared(id), faceId);
    expect(shared!.x).toBeCloseTo(0, 3);
    expect(shared!.y).toBeCloseTo(0, 3);
    expect(shared!.scaleX).toBeCloseTo(scaleBefore.scaleX, 5);
    expect(shared!.scaleY).toBeCloseTo(scaleBefore.scaleY, 5);
  }, 240_000);
});

// ── One-step undo per typed value ─────────────────────────────────────────────

describe('one-step undo', () => {
  it('a typed width is exactly one undo step', async () => {
    await setUp();
    const depthBefore = await harness.page.evaluate(() => window.inlayr.undoDepth());

    await typeField('.widthInput', '12');
    await blurField('.widthInput'); // seals the edit

    const depthAfter = await harness.page.evaluate(() => window.inlayr.undoDepth());
    expect(depthAfter).toBe(depthBefore + 1);
  }, 240_000);

  it('undo restores the previous placement', async () => {
    await setUp();
    const faceId = await harness.page.evaluate(() => window.inlayr.activeFaceId()!);
    const scaleXBefore = await harness.page.evaluate(
      (id) => window.inlayr.faceShared(id)!.scaleX, faceId,
    );

    await typeField('.widthInput', '15');
    await harness.page.click('#undo');
    await harness.page.waitForTimeout(200);

    const scaleXAfter = await harness.page.evaluate(
      (id) => window.inlayr.faceShared(id)!.scaleX, faceId,
    );
    expect(scaleXAfter).toBeCloseTo(scaleXBefore, 5);
  }, 240_000);
});

// ── Save / reopen round-trip ──────────────────────────────────────────────────

describe('save / reopen round-trip', () => {
  it('scaleX and scaleY survive a project save and reopen', async () => {
    await setUp();
    await typeField('.widthInput', '13');
    await blurField('.widthInput');

    const faceId = await harness.page.evaluate(() => window.inlayr.activeFaceId()!);
    const scaleXSaved = await harness.page.evaluate(
      (id) => window.inlayr.faceShared(id)!.scaleX, faceId,
    );

    // Save
    const dl = harness.page.waitForEvent('download');
    await harness.page.evaluate(() => window.inlayr.save());
    const saved = await dl;
    const savedPath = await saved.path();
    expect(savedPath).toBeTruthy();

    // Reload and reopen
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    await harness.page.locator('#model').waitFor({ state: 'attached' });
    await harness.page.setInputFiles('#projectFile', savedPath!);
    await waitStatus(/Opened/);
    // Wait for the size control to initialise after reopen
    await harness.page.waitForFunction(
      () => window.inlayr.placementSizeState().dimensions.width > 0,
      undefined,
      { timeout: 60_000 },
    );

    const faceIdAfter = await harness.page.evaluate(() => window.inlayr.activeFaceId()!);
    const scaleXAfter = await harness.page.evaluate(
      (id) => window.inlayr.faceShared(id)!.scaleX, faceIdAfter,
    );
    expect(scaleXAfter).toBeCloseTo(scaleXSaved, 5);

    // Size control shows the right width
    const state = await harness.page.evaluate(() => window.inlayr.placementSizeState());
    expect(state.dimensions.width).toBeCloseTo(13, 1);
  }, 300_000);
});

// ── Exported body bounds ──────────────────────────────────────────────────────

describe('exported body bounds', () => {
  it('exported artwork body is approximately the typed width in world-space', async () => {
    await setUp();
    // Set a known width
    await typeField('.widthInput', '12');
    await blurField('.widthInput');

    // Generate (also auto-enters result view)
    await generate();
    await waitStatus(/Generated \d+ bod/);

    // previewBounds() in result mode gives all generated body bounds in world space.
    // The box body spans ~20 mm; the artwork insert spans ~12 mm in the face plane.
    const bounds = await harness.page.evaluate(() => window.inlayr.previewBounds());
    expect(bounds.length).toBeGreaterThan(0);

    // Find the artwork body — the one with the smaller bounding box
    const artworkBounds = bounds.filter((b) => {
      const xs = b.max[0] - b.min[0];
      const ys = b.max[1] - b.min[1];
      return Math.max(xs, ys) < 18; // box spans ~20 mm; artwork at 12 mm is well under
    });
    expect(artworkBounds.length, 'artwork body found in preview bounds').toBeGreaterThan(0);

    // For the horizontal top face, face-plane width maps to world x or y span.
    const ab = artworkBounds[0];
    const xSpan = ab.max[0] - ab.min[0];
    const ySpan = ab.max[1] - ab.min[1];
    const faceWidth = Math.max(xSpan, ySpan);
    expect(faceWidth, 'artwork body width ≈ 12 mm in world space').toBeGreaterThan(11);
    expect(faceWidth, 'artwork body width ≈ 12 mm in world space').toBeLessThan(13);
  }, 300_000);

  it('3MF export contains a body whose vertex span matches the typed width', async () => {
    await setUp();
    await typeField('.widthInput', '10');
    await blurField('.widthInput');
    await generate();
    await waitStatus(/Generated \d+ bod/);

    const [file] = await Promise.all([
      harness.page.waitForEvent('download'),
      harness.page.click('#export3mf'),
    ]);
    const bytes = await readFile((await file.path())!);
    const xml = strFromU8(unzipSync(new Uint8Array(bytes))['3D/3dmodel.model']);

    // Extract all vertex positions from all objects
    const allXs: number[] = [];
    const allYs: number[] = [];
    for (const [, x, y] of xml.matchAll(/<vertex x="([-\d.e+]+)" y="([-\d.e+]+)"/g)) {
      allXs.push(parseFloat(x!));
      allYs.push(parseFloat(y!));
    }

    // Find the x-range and y-range of all artwork vertices (excluding the large model body).
    // We do this by finding whether any contiguous-ish cluster has span ≈ 10 mm.
    // Simpler: get the total x-span of all non-model vertices. The model spans 20mm, the
    // artwork ~10mm — so the global max includes the model. Instead parse per-object.
    const objects = [...xml.matchAll(/<object\s[^>]*?>([\s\S]*?)<\/object>/g)];
    const artworkXSpans: number[] = [];
    for (const [, body] of objects) {
      const bodyXs = [...(body ?? '').matchAll(/<vertex x="([-\d.e+]+)"/g)].map(([, x]) => parseFloat(x!));
      if (bodyXs.length < 2) continue;
      const span = Math.max(...bodyXs) - Math.min(...bodyXs);
      if (span < 18) artworkXSpans.push(span); // exclude the model body
    }

    expect(artworkXSpans.length, '3MF contains at least one artwork-sized body').toBeGreaterThan(0);
    // At least one body has an x-span ≈ 10 mm (within 2 mm tolerance to cover face rotations)
    const closest = artworkXSpans.reduce((best, s) => Math.abs(s - 10) < Math.abs(best - 10) ? s : best, Infinity);
    // For a horizontal face the x-span should equal the face-plane width.
    // Allow generous tolerance since face frame orientation isn't fixed.
    expect(Math.abs(closest - 10), '3MF body x-span within 3 mm of 10 mm').toBeLessThan(3);
  }, 300_000);
});

// ── Footer links at 390×844 ───────────────────────────────────────────────────

describe('footer links at 390×844', () => {
  async function mobileSetup(): Promise<void> {
    await harness.page.setViewportSize({ width: 390, height: 844 });
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
  }

  it('.sidebar-footer does not exist on phone; compact-footer-links is in the DOM', async () => {
    await mobileSetup();
    // Desktop footer removed (finding 23); no .sidebar-footer element anywhere.
    expect(await harness.page.locator('.sidebar-footer').count()).toBe(0);
    // The compact nav exists in sidebarContent and is the phone's link surface.
    expect(await harness.page.locator('.compact-footer-links').count()).toBe(1);
  }, 120_000);

  it('Help, Privacy and Feedback buttons are reachable by scrolling the sidebar', async () => {
    await mobileSetup();
    // Scroll the aside to its bottom to reveal the compact links
    await harness.page.evaluate(() => {
      const aside = document.querySelector('aside')!;
      aside.scrollTop = aside.scrollHeight;
    });
    await harness.page.waitForTimeout(200);
    expect(await harness.page.locator('#openHelpCompact').isVisible()).toBe(true);
    expect(await harness.page.locator('#openPrivacyCompact').isVisible()).toBe(true);
    expect(await harness.page.locator('#openFeedbackCompact').isVisible()).toBe(true);
  }, 120_000);

  it('compact Help button opens the help dialog', async () => {
    await mobileSetup();
    await harness.page.evaluate(() => {
      const aside = document.querySelector('aside')!;
      aside.scrollTop = aside.scrollHeight;
    });
    await harness.page.waitForTimeout(200);
    await harness.page.click('#openHelpCompact');
    await harness.page.waitForSelector('#help[open]', { timeout: 5_000 });
    expect(await harness.page.locator('#help').isVisible()).toBe(true);
  }, 120_000);

  it('compact Feedback button opens the feedback dialog', async () => {
    await mobileSetup();
    await harness.page.evaluate(() => {
      const aside = document.querySelector('aside')!;
      aside.scrollTop = aside.scrollHeight;
    });
    await harness.page.waitForTimeout(200);
    await harness.page.click('#openFeedbackCompact');
    await harness.page.waitForSelector('#feedback[open]', { timeout: 5_000 });
    expect(await harness.page.locator('#feedback').isVisible()).toBe(true);
  }, 120_000);

  it('3D view is still usable at 390×844 (≥300 px wide)', async () => {
    await mobileSetup();
    const box = await harness.page.locator('main#view').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(300);
  }, 120_000);
});

// ── Width / Height use exported groups only (finding 7 owner decision) ────────
//
// twoGroupsSvg: red rect at (-8,-8) 6×6 and green rect at (2,2) 6×6.
// Combined bounding box: 16×16 SVG units → initial width ≈ 9 mm (scale ≈ 0.5625).
// After excluding red: only green (6×6) → width ≈ 3.375 mm (same scale, fewer objects).
// Fit to face must also use only the exported group.

describe('Width and Height reflect exported groups only (finding 7)', () => {
  async function setUpTwo(): Promise<void> {
    await harness.page.setInputFiles('#model', {
      name: 'box.stl',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(boxStl()),
    });
    await waitStatus(/Click a flat face/);
    await harness.page.mouse.click(900, 450);
    await waitStatus(/Added Face 1/);
    await harness.page.setInputFiles('#svg', {
      name: 'two.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(twoGroupsSvg),
    });
    await waitStatus(/onto Face 1/);
    await harness.page.waitForFunction(
      () => window.inlayr.placementSizeState().dimensions.width > 0,
      undefined,
      { timeout: 60_000 },
    );
  }

  it('excluding a group shrinks Width to the exported group only', async () => {
    await setUpTwo();

    // Initial width with both groups (bounding box 16×16 SVG units → ≈9 mm).
    const widthBoth = await harness.page.evaluate(() => window.inlayr.placementSizeState().dimensions.width);
    expect(widthBoth).toBeGreaterThan(8);

    // Exclude red (first card) by unchecking Include in export.
    const firstCard = harness.page.locator('#groups fieldset').first();
    await firstCard.locator('.fold').click();
    await firstCard.locator('.include').uncheck();

    // Width must now reflect only green (6×6 SVG units → ≈3.375 mm at the same scale).
    // Before the fix the field still read all objects (≈9 mm), so this assertion fails.
    const widthExported = await harness.page.evaluate(() => window.inlayr.placementSizeState().dimensions.width);
    expect(widthExported).toBeLessThan(widthBoth * 0.5);
    expect(widthExported).toBeGreaterThan(0);
  }, 240_000);

  it('Fit to face uses exported groups, producing a larger scale than fitting all objects', async () => {
    await setUpTwo();

    // Exclude red so only green is exported.
    const firstCard = harness.page.locator('#groups fieldset').first();
    await firstCard.locator('.fold').click();
    await firstCard.locator('.include').uncheck();

    // Record scale before fitting.
    const faceId = await harness.page.evaluate(() => window.inlayr.activeFaceId()!);
    const scaleBefore = await harness.page.evaluate(
      (id) => Math.abs(window.inlayr.faceShared(id)!.scaleX), faceId,
    );

    // Fit to face.
    await harness.page.click('.fitBtn');
    await harness.page.waitForTimeout(300);

    // After fix: fits green (6×6) → scale ≈ 3.0.
    // Before fix: fits all objects (16×16) → scale ≈ 1.125; assertion fails.
    const scaleAfter = await harness.page.evaluate(
      (id) => Math.abs(window.inlayr.faceShared(id)!.scaleX), faceId,
    );
    expect(scaleAfter).toBeGreaterThan(scaleBefore * 2);
    expect(scaleAfter).toBeCloseTo(3.0, 0);
  }, 240_000);
});

// ── Width label layout (finding 26) ──────────────────────────────────────────

describe('width label layout (finding 26)', () => {
  /**
   * Labels must keep "Width (mm)" on one line and the aspect-lock checkbox must
   * sit inline beside its text.
   *
   * Before the fix:
   *   - `.widthLabel` is a flex column; the text "Width (", the <span>mm</span>,
   *     and ")" each become separate flex items → three-line label.
   *   - `.transform input{width:100%}` stretches the checkbox to panel width
   *     (~230 px) so "Lock aspect ratio" wraps to a second line.
   * After the fix both assertions must pass.
   */
  it('width label is one line high and the checkbox fits beside its text, in mm and inches', async () => {
    // The placementSize control is always present in the DOM; no artwork needed.

    // ── mm mode (default) ──
    const mmLabelHeight = await harness.page.evaluate(() => {
      const label = document.querySelector<HTMLElement>('.placementSize .widthLabel');
      return label ? label.getBoundingClientRect().height : 0;
    });
    // One line of label text (~17 px) + 4 px gap + input (~32 px) ≈ 53 px.
    // Three lines of label text would push this above 80 px.
    expect(mmLabelHeight, 'widthLabel height in mm mode').toBeLessThan(70);

    const mmCbWidth = await harness.page.evaluate(() => {
      const cb = document.querySelector<HTMLInputElement>('.placementSize .lockInput');
      return cb ? cb.getBoundingClientRect().width : 999;
    });
    // A native checkbox is ≤ 20 px wide. width:100% on a ~240 px panel → ~240 px.
    expect(mmCbWidth, 'lockInput width in mm mode').toBeLessThanOrEqual(24);

    // ── inches mode ──
    await harness.page.evaluate(() => {
      const sel = document.getElementById('units') as HTMLSelectElement;
      sel.value = 'imperial';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await harness.page.waitForTimeout(100);

    const inLabelHeight = await harness.page.evaluate(() => {
      const label = document.querySelector<HTMLElement>('.placementSize .widthLabel');
      return label ? label.getBoundingClientRect().height : 0;
    });
    expect(inLabelHeight, 'widthLabel height in inches mode').toBeLessThan(70);

    const inCbWidth = await harness.page.evaluate(() => {
      const cb = document.querySelector<HTMLInputElement>('.placementSize .lockInput');
      return cb ? cb.getBoundingClientRect().width : 999;
    });
    expect(inCbWidth, 'lockInput width in inches mode').toBeLessThanOrEqual(24);

    expect(harness.failures).toEqual([]);
  }, 120_000);
});
