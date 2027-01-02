import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { editNumber, openSection, startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

async function setUp(svg = twoGroupsSvg, [x, y] = [900, 450]) {
  const { page } = harness;
  await harness.upload('#model', 'box.stl', boxStl());
  await page.locator('.sc-transient').filter({ hasText: 'Click a flat face' }).waitFor();
  await page.mouse.click(x, y);
  await page.locator('.sc-transient').filter({ hasText: 'Added Face 1' }).waitFor();
  expect(await harness.text('#textLoaded')).toBe('onto Face 1');
  await harness.upload('#svg', 'blocks.svg', svg);
  await page.locator('.sc-transient').filter({ hasText: 'onto Face 1' }).waitFor();
  await page.waitForFunction(() => window.inlayr.handles() !== null);
}

async function generate() {
  const { page } = harness;
  await page.click('#generate');
  await page.waitForSelector('#generate:enabled');
}

async function fillDepth(value: string): Promise<void> {
  await editNumber(harness.page.locator('#depth'), value);
}

const settle = () => harness.page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

async function showAll() {
  const toggle = harness.page.locator('#statusToggle[aria-expanded="false"]');
  if (await toggle.isVisible()) await toggle.click();
}

describe('feedback lifetimes', () => {
  it('keeps loading until the request finishes, pauses success on hover and focus, then expires', async () => {
    const { page } = harness;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/examples/slab.stl', async route => { await gate; await route.continue(); });
    await page.clock.install();
    await page.click('#moreBtn');
    await page.click('#moreHelp');
    await page.click('#helpExample');
    await page.clock.fastForward(7000);
    expect(await harness.text('.sc-progress')).toBe('Loading example…');
    expect(await page.getAttribute('#helpExample', 'aria-busy')).toBe('true');
    release();
    const loaded = page.locator('.sc-transient').filter({ hasText: 'Example loaded' });
    await loaded.waitFor();
    expect(await page.locator('.sc-progress').count()).toBe(0);
    await loaded.hover();
    await page.clock.fastForward(7000);
    expect(await loaded.isVisible()).toBe(true);
    await page.locator('#statusList').focus();
    await page.mouse.move(20, 20);
    await page.clock.fastForward(7000);
    expect(await loaded.isVisible()).toBe(true);
    await page.locator('#generate').focus();
    await page.clock.fastForward(6100);
    expect(await loaded.isVisible()).toBe(false);
  });

  it('times a passing message from when it is drawn, not from before the page was held up', async () => {
    const { page } = harness;
    await setUp();
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('#byObject')!.click();
      // Stands in for drawing the preview of a very detailed drawing.
      requestAnimationFrame(() => { for (const end = performance.now() + 7000; performance.now() < end;); });
    });
    await page.waitForTimeout(1000);
    expect(await page.locator('.sc-transient').innerText()).toContain('one per object');
  });

  it('renders actionable model and SVG failures; only the matching retry clears an error', async () => {
    const { page } = harness;
    await harness.upload('#model', 'invalid.stl', new Uint8Array(10));
    const error = page.locator('.sc-error .sc-text');
    await error.waitFor();
    expect(await error.innerText()).toMatch(/STL/);
    await setUp();
    expect(await error.count()).toBe(0);
    await harness.upload('#svg', 'bad.svg', 'not SVG');
    await error.waitFor();
    const message = await error.innerText();
    expect(message).toMatch(/bad\.svg was not added: it is not a readable SVG\./);
    await generate();
    expect(await page.isEnabled('#export3mf')).toBe(true);
    expect(await error.innerText()).toBe(message);
    // Spec 0039 AC6: a refused file touches nothing, not even the fresh result.
    const job = () => page.evaluate(() => ({
      faces: window.inlayr.faces(), undo: window.inlayr.undoDepth(),
      canExport: !(document.getElementById('export3mf') as HTMLButtonElement).disabled,
    }));
    const before = await job();
    expect(before.canExport).toBe(true);
    const refused: [string, string, string][] = [
      ['torn.svg', '<svg', 'it is not a readable SVG. Export it as SVG again from your drawing app.'],
      ['label.svg', '<svg xmlns="http://www.w3.org/2000/svg"><text>Hi</text></svg>',
        'it has no shapes to inlay. Text is not imported. Convert it to paths, or type it under Add text.'],
      ['empty.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'it has no shapes to inlay. Draw a filled or outlined shape, then export it again.'],
      ['wide.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" width="100%"><rect width="9" height="9"/></svg>',
        'its page size is not usable. Set the width and height in px or mm, then export it again.'],
    ];
    for (const [name, content, reason] of refused) {
      await page.locator('#svg').setInputFiles({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(content) });
      await expect.poll(() => error.innerText()).toBe(`${name} was not added: ${reason}`);
      expect(await job()).toEqual(before);
    }
    await harness.upload('#svg', 'good.svg', oneGroupSvg);
    await page.locator('.sc-transient').filter({ hasText: 'onto Face 1' }).waitFor();
    expect(await error.count()).toBe(0);
  });

  it('survives subsequent edits, preview changes and a failed retry; success and replacement clear stale', async () => {
    const { page } = harness;
    const stale = page.locator('.sc-stale');
    await setUp();
    await fillDepth('-1');
    expect(await stale.count()).toBe(0);
    await generate();
    await page.keyboard.press('ArrowRight');
    expect(await stale.innerText()).toContain('regenerate to export');
    await fillDepth('0');
    await page.click('#draft');
    await generate();
    expect(await harness.text('.sc-error')).toContain('Generated no bodies');
    expect(await page.locator('.sc-progress').count()).toBe(0);
    expect(await stale.isVisible()).toBe(true);
    // All-groups depth skips excluded groups. Include restores each saved depth.
    const rows = page.locator('#groups fieldset.group');
    expect(await rows.count()).toBe(2);
    for (const row of await rows.all()) {
      await row.locator('.fold').click();
      expect(await row.locator('.include').isChecked()).toBe(false);
      await row.locator('.include').check();
      expect(await row.locator('.depthControl .depth').inputValue()).toBe('-1');
    }
    expect(await stale.isVisible()).toBe(true);
    await generate();
    expect(await page.locator('.sc-error,.sc-stale').count()).toBe(0);
    await page.keyboard.press('ArrowUp');
    expect(await stale.isVisible()).toBe(true);
    page.once('dialog', dialog => dialog.accept());
    await harness.upload('#model', 'replacement.stl', boxStl());
    await page.locator('.sc-transient').filter({ hasText: 'replacement.stl' }).waitFor();
    expect(await stale.count()).toBe(0);
  });

  it('shows the active face in Text and limits the draft suffix to preview updates', async () => {
    const { page } = harness;
    expect(await harness.text('#textLoaded')).toBe('');
    await setUp();
    expect(await harness.text('#textLoaded')).toBe('onto Face 1');
    const transient = page.locator('.sc-transient');
    expect(await transient.getAttribute('data-preview')).toBeNull();
    await page.click('#draft');
    expect(await transient.getAttribute('data-preview')).toBe('exact');
    await page.click('#draft');
    expect(await transient.getAttribute('data-preview')).toBe('draft');
    await page.evaluate(() => window.inlayr.setRawExport(true));
    expect(await transient.getAttribute('data-preview')).toBeNull();
  });
});

it('preserves concurrent notices, keyboard focus and hit targets across size and collapse transitions', async () => {
  await setUp();
  const { page } = harness;
  await generate();
  const toggle = page.locator('#statusToggle');
  const geometry = () => page.evaluate(() => {
    const canvas = document.querySelector('#view canvas')!;
    const view = canvas.getBoundingClientRect();
    const centre = document.getElementById('statusCentre')!.getBoundingClientRect();
    const blocked: string[] = [];
    const overlaps = (id: string) => {
      const box = document.getElementById(id)!.getBoundingClientRect();
      return centre.left < box.right && centre.right > box.left && centre.top < box.bottom && centre.bottom > box.top;
    };
    for (const key of ['home', 'up', 'down', 'left', 'right'] as const) {
      const at = window.inlayr.viewCubePoint(key)!;
      if (document.elementFromPoint(at.x, at.y) !== canvas) blocked.push(key);
    }
    const handles = window.inlayr.handles();
    if (handles) for (const p of [handles.center, ...handles.corners, ...handles.edges]) {
      const at = window.inlayr.faceScreenPoint(null, ...p)!;
      if (at.x < 0 || at.y < 0 || at.x >= view.width || at.y >= view.height) continue;
      if (document.elementFromPoint(view.x + at.x, view.y + at.y) !== canvas) blocked.push(`handle ${p}`);
    }
    const button = document.getElementById('statusToggle')!;
    return {
      blocked, height: centre.height, cap: Math.min(192, view.height * .4), width: view.width,
      coversActions: overlaps('actionBar') || overlaps('moreDrawer'),
      fits: view.bottom <= innerHeight + 1 && centre.bottom <= view.bottom && centre.left >= view.left && centre.right <= view.right,
      clipped: button.scrollWidth > button.clientWidth + 1,
    };
  });
  const check = async () => {
    await settle();
    const g = await geometry();
    expect(g.blocked).toEqual([]);
    expect(g.coversActions).toBe(false);
    expect(g.fits).toBe(true);
    expect(g.clipped).toBe(false);
    expect(g.height).toBeGreaterThan(0);
    expect(g.height).toBeLessThanOrEqual(g.cap + .5);
    return g;
  };
  for (const width of [600, 601, 390, 599]) {
    await page.setViewportSize({ width, height: 844 });
    await check();
    await page.getByRole('button', { name: 'Generated result · Edit placement' }).click();
    await page.getByRole('button', { name: 'View result' }).click();
  }
  await page.setViewportSize({ width: 600, height: 844 });
  await fillDepth('-11');
  await harness.upload('#svg', 'broken.svg', 'not SVG');
  await page.locator('.sc-error').waitFor();
  // The long error leaves no whole line for a wall, so both fold rather than cut. A wide font
  // leaves none for the stale notice either, and then it is counted too.
  const staleBelow = await page.locator('.sc-stale').evaluate((stale) =>
    stale.getBoundingClientRect().top >= document.getElementById('statusList')!.getBoundingClientRect().bottom);
  expect(await toggle.innerText()).toContain(`4 notices: 1 error · 1 stale · 2 risks · ${staleBelow ? 3 : 2} hidden — Show all`);
  const visible = page.locator('.sc-item:visible');
  const kinds = () => visible.evaluateAll(nodes => nodes.map(el => el.getAttribute('data-kind')));
  expect(await kinds()).toEqual(['error', 'stale']);
  const error = await page.locator('.sc-error').elementHandle();
  const initial = await visible.allInnerTexts();
  for (const key of ['Enter', 'Space']) {
    await toggle.press(key);
    expect(await kinds()).toEqual(['error', 'wall', 'wall', 'stale']);
    expect(await visible.allInnerTexts()).toEqual([initial[0], expect.stringContaining('red'), expect.stringContaining('green'), initial[1]]);
    expect(await page.evaluate(el => el!.isConnected, error)).toBe(true);
    expect(await page.isVisible('#statusToggle:focus')).toBe(true);
    await page.keyboard.press('Escape');
    expect(await page.isVisible('#statusToggle:focus')).toBe(true);
    expect(await kinds()).toEqual(['error', 'stale']);
  }
  await toggle.click();
  for (const [width, height] of [[600, 844], [601, 844], [768, 844], [640, 240], [390, 844], [599, 844], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    const before = await check();
    if (width >= 600) {
      const scroll = () => page.locator('#sidebarContent').evaluate(el => el.scrollTop);
      const start = await scroll();
      await page.click('#sidebarToggle');
      expect((await check()).width).toBe(width);
      await page.click('#moreBtn');
      await settle();
      // The open drawer occupies the left side of the canvas, never the notices.
      const open = await geometry();
      expect(open.width).toBe(width);
      expect(open.coversActions).toBe(false);
      expect(open.height).toBeGreaterThan(0);
      await page.keyboard.press('Escape');
      await check();
      await page.click('#sidebarToggle');
      expect((await check()).width).toBe(before.width);
      expect(await scroll()).toBe(start);
    }
    expect(await toggle.getAttribute('aria-expanded')).toBe('true');
    expect(await kinds()).toEqual(['error', 'wall', 'wall', 'stale']);
    if (height === 240) {
      await toggle.hover();
      await page.mouse.wheel(0, 1600);
      await expect.poll(() => page.locator('.sc-stale').evaluate(el => {
        const r = el.getBoundingClientRect(), list = document.querySelector('#statusList')!.getBoundingClientRect();
        return r.top >= list.top - 1 && r.bottom <= list.bottom + 1;
      })).toBe(true);
    }
  }
  await page.fill('#x', '7.5');
  await page.fill('#y', '-5');
  await check();
  await page.click('.sc-dismiss');
  expect(await page.isVisible('#statusToggle:focus')).toBe(true);
  await page.keyboard.press('Escape');
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
});

describe('short screens', () => {
  /** Visible notices that the list's lower edge cuts through. */
  const cut = () => harness.page.evaluate(() => {
    const bottom = document.getElementById('statusList')!.getBoundingClientRect().bottom;
    return [...document.querySelectorAll('.sc-item')].map(el => el.getBoundingClientRect())
      .filter(box => box.height > 0 && box.top < bottom - 1 && box.bottom > bottom + 1).length;
  });

  it('folds a further warning rather than cutting the stale notice in half at 1280×720 (#125)', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 720 });
    await setUp(twoGroupsSvg, [820, 360]);
    await fillDepth('-11');
    await generate();
    await page.keyboard.press('ArrowRight');
    await page.locator('.sc-stale').waitFor();
    await settle();
    expect(await page.locator('.sc-item:visible').evaluateAll(items => items.map(el => el.getAttribute('data-kind'))))
      .toEqual(['wall', 'stale']);
    expect(await cut()).toBe(0);
  });

  it('keeps the logo, the model and Merge in view on a 390×844 phone (#123)', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.locator('#viewport-notice').waitFor();
    const box = (selector: string) => page.locator(selector).first().boundingBox().then(rect => rect!);
    const banner = await box('#viewport-notice');
    expect((await box('.app-logo')).y).toBeGreaterThanOrEqual(banner.y + banner.height);

    await harness.upload('#model', 'box.stl', boxStl());
    await page.locator('.sc-transient').filter({ hasText: 'Click a flat face' }).waitFor();
    await page.mouse.click(190, 660);
    await page.locator('.sc-transient').filter({ hasText: 'Added Face 1' }).waitFor();
    const colours = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff'];
    await harness.upload('#svg', 'five.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 10">${
      colours.map((fill, i) => `<g id="g${i}"><rect x="${i * 10}" width="8" height="8" fill="${fill}"/></g>`).join('')}</svg>`);
    await page.locator('.sc-transient').filter({ hasText: 'onto Face 1' }).waitFor();
    await fillDepth('-11');
    await generate();

    // Five walls would stack over the model; they wait behind the one button.
    await expect.poll(() => page.locator('#statusToggle').innerText()).toMatch(/^\d+ notices — Show all$/);
    expect(await page.locator('#statusRisks .sc-item:visible').count()).toBe(0);
    const view = await box('#view');
    expect((await box('#statusCentre')).y).toBeGreaterThan(view.y + view.height * .7);

    await showAll();
    await page.getByRole('button', { name: 'Open filament slots' }).click();
    await page.locator('.slotMergeBtn').first().click();
    await page.selectOption('.slotMerge select', '3');
    const submit = await box('.slotMerge button[type=submit]');
    const sidebar = await box('#sidebarContent');
    expect(submit.y + submit.height).toBeLessThanOrEqual(sidebar.y + sidebar.height + 1);
  });
});

describe('live wall risks', () => {
  it('tracks a single panel target across scope, additive artwork, depth and undo', async () => {
    const { page } = harness;
    await setUp(oneGroupSvg);
    await page.check('input[name=scope][value=group]');
    await fillDepth('-11');
    const wall = page.locator('.sc-wall');
    expect(await wall.innerText()).toMatch(/wolf.*mm of material/);
    await page.check('input[name=scope][value=all]');
    await harness.upload('#svg', 'new.svg', twoGroupsSvg);
    await page.locator('.sc-transient').filter({ hasText: 'new.svg onto Face 1: 2 shapes in 2 groups' }).waitFor();
    expect(await wall.innerText()).toContain('wolf');
    await fillDepth('-1');
    await wall.waitFor({ state: 'detached' });
    await page.click('#undo');
    expect(await wall.innerText()).toContain('wolf');
  });

  it('retains both walls and labels both old trims after a nudge; only the fixed risk goes away', async () => {
    const { page } = harness;
    await setUp();
    await fillDepth('-11');
    await generate();
    await page.keyboard.press('ArrowRight');
    await showAll();
    const walls = page.locator('.sc-wall:visible');
    const trims = page.locator('.sc-other:visible');
    expect(await walls.allInnerTexts()).toEqual([expect.stringContaining('red'), expect.stringContaining('green')]);
    expect(await trims.allInnerTexts()).toEqual(['Previous generate: Trimmed to owning body: Face 1: red', 'Previous generate: Trimmed to owning body: Face 1: green']);
    expect(await page.isVisible('.sc-stale')).toBe(true);
    await page.click('#moreBtn');
    await walls.first().getByRole('button').click();
    expect(await page.isVisible('#moreDrawer')).toBe(false);
    const first = page.locator('#groups fieldset.group').first();
    expect(await first.locator('.fold').getAttribute('aria-expanded')).toBe('true');
    expect(await first.locator('.depth:focus').inputValue()).toBe('-11');
    await editNumber(first.locator('.depthControl .depth'), '-1');
    await expect.poll(() => walls.allInnerTexts()).toEqual([expect.stringContaining('green')]);
    expect(await trims.count()).toBe(2);
    await generate();
    expect(await trims.allInnerTexts()).toEqual(['Trimmed to owning body: Face 1: green']);
  });

  it('Go to group reveals sidebar and focuses folded depth without mutation, selection, scope or undo', async () => {
    const { page } = harness;
    await setUp();
    const red = page.locator('#groups fieldset.group').first();
    await red.locator('.fold').click();
    await editNumber(red.locator('.depth'), '-11');
    await red.locator('.depthControl .formLayers').click();
    await red.locator('.fold').click();
    const state = () => page.evaluate(() => ({
      undo: window.inlayr.undoDepth(), face: window.inlayr.activeFaceId(), active: window.inlayr.activeGroupId(),
      scope: document.querySelector<HTMLInputElement>('input[name=scope]:checked')!.value,
      values: [...document.querySelectorAll<HTMLInputElement>('#groups .depthControl input,#groups .visible')].map(el => [el.value, el.checked]),
    }));
    await generate();
    await page.keyboard.press('ArrowRight');
    await page.locator('.sc-stale').waitFor();
    const before = await state();
    await page.locator('#groupsSection > summary').click();
    await page.locator('#model').scrollIntoViewIfNeeded();
    await page.click('#sidebarToggle');
    await showAll();
    const wallBtn = page.locator('.sc-wall').filter({ hasText: /red/ }).getByRole('button');
    await wallBtn.click();
    expect(await page.getAttribute('#sidebarToggle', 'aria-expanded')).toBe('true');
    expect(await state()).toEqual(before);
    expect(await red.locator('.fold').getAttribute('aria-expanded')).toBe('true');
    expect(await page.isVisible('#groupsSection[open]')).toBe(true);
    // Navigation must still own focus and scroll after the sidebar layout settles.
    await settle();
    const focused = red.locator('.depthControl .layers:focus');
    expect(await focused.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.height > 0 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
    })).toBe(true);
  });

});

describe('thin floor (spec 0037 Part A)', () => {
  const hint = (name: string, left = '0.30 mm') => `Face 1: ${name} leaves ${left} of material under it.`;
  const floors = () => harness.page.locator('.sc-floor .sc-text');
  const rows = () => harness.page.locator('#groups fieldset.group');

  async function setRowDepth(index: number, value: string): Promise<void> {
    const row = rows().nth(index);
    if (await row.locator('.fold').getAttribute('aria-expanded') === 'false') await row.locator('.fold').click();
    await editNumber(row.locator('.depthControl .depth'), value);
  }

  async function setMinimum(value: string): Promise<void> {
    await openSection(harness.page, 'settingsSection');
    await editNumber(harness.page.locator('#minFloor'), value);
    await settle();
  }

  it('A4, A9 — on by default at 0.40 mm, follows the depth without Generate and never blocks Export', async () => {
    const { page } = harness;
    await setUp(oneGroupSvg);
    expect(await page.inputValue('#minFloor')).toBe('0.40');
    await fillDepth('-9.7');
    await expect.poll(() => floors().allTextContents()).toEqual([hint('wolf')]);
    await fillDepth('-5');
    await expect.poll(() => floors().count()).toBe(0);
    await fillDepth('-9.7');
    await generate();
    expect(await page.isEnabled('#export3mf')).toBe(true);
    await page.keyboard.press('ArrowRight');
    await page.locator('.sc-stale').waitFor();
    expect(await floors().allTextContents()).toEqual([hint('wolf')]);
    await generate();
    expect(await page.isEnabled('#export3mf')).toBe(true);
    expect(await floors().allTextContents()).toEqual([hint('wolf')]);
  });

  it('A5 — a later cut-through sorts first, and both count as risks beside an error', async () => {
    const { page } = harness;
    await setUp();
    await setRowDepth(0, '-9.7');
    await expect.poll(() => floors().allTextContents()).toEqual([hint('red')]);
    await setRowDepth(1, '-11');
    await page.locator('.sc-wall').waitFor();
    await harness.upload('#svg', 'broken.svg', 'not SVG');
    await page.locator('.sc-error').waitFor();
    expect(await page.locator('#statusToggle').innerText()).toContain('1 error · 2 risks');
    const kinds = await page.locator('.sc-item').evaluateAll(items => items.map(item => item.getAttribute('data-kind')));
    expect(kinds.filter(kind => kind !== 'transient')).toEqual(['error', 'wall', 'floor']);
    // The same group moving from hint to cut-through gets one warning, never both.
    await setRowDepth(0, '-10');
    await expect.poll(() => page.locator('.sc-wall').count()).toBe(2);
    expect(await floors().count()).toBe(0);
  });

  it('A6 — the minimum is a remembered device setting that no project carries', async () => {
    const { page } = harness;
    await setUp(oneGroupSvg);
    await fillDepth('-9.7');
    await page.locator('.sc-floor').waitFor();
    await setMinimum('0');
    expect(await floors().count()).toBe(0);
    await setMinimum('0.4');
    expect(await floors().count()).toBe(1);
    await setMinimum('0.2');
    expect(await floors().count()).toBe(0);
    for (const bad of ['-1', '', 'e']) {
      await setMinimum(bad);
      expect(await page.inputValue('#minFloor')).toBe('0.20');
    }
    const [saved] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
    expect(await readFile((await saved.path())!, 'utf8')).not.toContain('minFloor');
    await page.reload();
    await page.waitForSelector('#view canvas');
    expect(await page.inputValue('#minFloor')).toBe('0.20');
    // A9: with the stored preferences gone, the default comes back.
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForSelector('#view canvas');
    expect(await page.inputValue('#minFloor')).toBe('0.40');
  });

  it('A11, A12 — a minimum that reads 0.00 is off, and the setting says what 0 does', async () => {
    const { page } = harness;
    await setUp(oneGroupSvg);
    await fillDepth('-9.998');
    await expect.poll(() => floors().allTextContents()).toEqual([hint('wolf', 'less than 0.01 mm')]);
    await setMinimum('0.004');
    expect(await page.inputValue('#minFloor')).toBe('0.00');
    expect(await floors().count()).toBe(0);
    expect(await page.locator('label.minFloor').innerText()).toContain('(0 turns it off)');
  });

  it('A7 — hidden, excluded and outward groups give no hint; Go to group only focuses the depth', async () => {
    const { page } = harness;
    await setUp();
    await setRowDepth(0, '-9.7');
    await setRowDepth(1, '-9.7');
    await expect.poll(() => floors().count()).toBe(2);
    const red = rows().first();
    for (const [off, on] of [
      [() => red.locator('.visible').uncheck(), () => red.locator('.visible').check()],
      [() => red.locator('.include').uncheck(), () => red.locator('.include').check()],
      [() => setRowDepth(0, '9.7'), () => setRowDepth(0, '-9.7')],
    ]) {
      await off();
      await expect.poll(() => floors().allTextContents()).toEqual([hint('green')]);
      await on();
      await expect.poll(() => floors().count()).toBe(2);
    }
    await red.locator('.fold').click();
    const state = () => page.evaluate(() => ({
      undo: window.inlayr.undoDepth(), active: window.inlayr.activeGroupId(),
      values: [...document.querySelectorAll<HTMLInputElement>('#groups .depthControl input,#groups .visible')].map(el => [el.value, el.checked]),
    }));
    const before = await state();
    await showAll();
    await page.locator('.sc-floor').filter({ hasText: 'red' }).getByRole('button', { name: 'Go to group' }).click();
    await settle();
    expect(await red.locator('.depthControl .depth:focus').inputValue()).toBe('-9.7');
    expect(await state()).toEqual(before);
  });

  it('A8 — inches show the hint and the setting at inch precision', async () => {
    const { page } = harness;
    await setUp();
    await fillDepth('-9.7');
    await expect.poll(() => floors().count()).toBe(2);
    await page.selectOption('#units', 'imperial');
    await expect.poll(() => floors().allTextContents()).toEqual([hint('red', '0.012 in'), hint('green', '0.012 in')]);
    expect(await page.inputValue('#minFloor')).toBe('0.016');
    expect(await page.textContent('#minFloorUnit')).toBe('in');
  });
});

it('finding 9 — transient updates are not counted in the persistent-notice tally', async () => {
  await setUp();
  const { page } = harness;
  const toggle = page.locator('#statusToggle');

  // Set both groups deep enough to get wall and trim notices, then generate.
  // Persistent after generate: 2 wall risks + 2 trim risks = 4.
  // Short-lived: 1 transient "Generated …". It must not swell the count.
  await fillDepth('-11');
  await generate();
  // The transient may be hidden behind the visible-item limit; check DOM attachment.
  await page.locator('.sc-transient').waitFor({ state: 'attached' });

  const textBefore = await toggle.innerText();
  // The count at the start of the toggle text must equal the persistent count.
  const countBefore = parseInt(textBefore, 10);

  // The old code appended "1 update" to the parts list; the new one must not.
  expect(textBefore).not.toContain('update');

  // After the transient expires the count must be unchanged (not drop by one).
  await page.locator('.sc-transient').waitFor({ state: 'detached', timeout: 10_000 });
  const textAfter = await toggle.innerText();
  const countAfter = parseInt(textAfter, 10);
  expect(countBefore).toBe(countAfter);
  expect(textAfter).not.toContain('update');
});

it('never shows a zero count when only a short-lived update is left', async () => {
  await setUp();
  const { page } = harness;
  const toggle = page.locator('#statusToggle');
  await fillDepth('-11');
  await page.waitForFunction(() => document.querySelectorAll('.sc-wall').length === 2);
  await fillDepth('-1');
  await page.waitForFunction(() => document.querySelectorAll('.sc-wall').length === 0);
  expect(await page.locator('.sc-item').evaluateAll((items) => items.map((item) => item.getAttribute('data-kind')))).toEqual(['transient']);
  expect(await toggle.isHidden()).toBe(true);
});
