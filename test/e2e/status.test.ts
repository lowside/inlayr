/**
 * End-to-end: status tone, stale state feedback, persistent warnings, and the
 * Text block summary label. Covers B1, B2, B3, B4, R2, C3 from the 2026-12-13
 * review (item 2 of the implementation plan).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (match: string | RegExp) =>
  harness.page.waitForFunction(
    (source) => typeof source === 'string'
      ? document.getElementById('status')!.textContent!.includes(source)
      : new RegExp(source).test(document.getElementById('status')!.textContent ?? ''),
    typeof match === 'string' ? match : match.source,
    { timeout: 60_000 },
  );

function put(selector: string, name: string, data: string | Uint8Array): Promise<void> {
  return harness.page.setInputFiles(selector, { name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
}

async function type(selector: string, value: string): Promise<void> {
  await harness.page.evaluate(async ([sel, next]) => {
    const input = document.querySelector<HTMLInputElement>(sel)!;
    input.focus();
    input.value = next;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }, [selector, value] as [string, string]);
}

async function generate(): Promise<void> {
  await harness.page.click('#generate');
  await harness.page.waitForFunction(
    () => !(document.getElementById('generate') as HTMLButtonElement).disabled,
    undefined, { timeout: 60_000 },
  );
}

async function setUp(): Promise<void> {
  await put('#model', 'box.stl', boxStl());
  await waitStatus('Click a flat face to add it');
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await put('#svg', 'blocks.svg', twoGroupsSvg);
  await waitStatus(/onto Face 1/);
  await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });
}

/** Returns the current status element's text, tone, and preview attribute. */
const readStatus = () => harness.page.evaluate(() => {
  const el = document.getElementById('status')!;
  return { text: el.textContent ?? '', tone: el.dataset.tone ?? '', preview: el.dataset.preview };
});

/** Returns the warnings list items' text, or [] when the list is hidden. */
const readWarnings = () => harness.page.evaluate(() => {
  const list = document.getElementById('warnings') as HTMLUListElement;
  if (list.hidden) return [];
  return [...list.querySelectorAll('li')].map((li) => li.textContent ?? '');
});

// ─── B1: stale state ─────────────────────────────────────────────────────────

describe('B1: status after artwork edit when already generated', () => {
  it('shows an info-tone stale message after a nudge following a generate', async () => {
    await setUp();
    await type('#depth', '-1');

    await generate();
    // After a successful generate the status says "Ready to export".
    const afterGenerate = await readStatus();
    expect(afterGenerate.text).toContain('Ready to export');
    expect(afterGenerate.tone).toBe('ok');
    expect((await harness.page.evaluate(() => (document.getElementById('export3mf') as HTMLButtonElement).disabled))).toBe(false);

    // A nudge calls checkpoint → invalidate; the status must reflect the stale state.
    await harness.page.keyboard.press('ArrowRight');
    await harness.page.waitForTimeout(100);

    const afterNudge = await readStatus();
    expect(afterNudge.text).toContain('regenerate to export');
    expect(afterNudge.tone).toBe('info');
    // Export buttons must now be disabled.
    expect(await harness.page.evaluate(() => (document.getElementById('export3mf') as HTMLButtonElement).disabled)).toBe(true);
  }, 240_000);

  it('does not stamp a stale message on the first invalidate before any generate', async () => {
    await setUp();
    // Editing depth before any generate should not show a stale notice.
    await type('#depth', '-2');
    const s = await readStatus();
    expect(s.text).not.toContain('regenerate to export');
  }, 240_000);
});

// ─── B3: error tone ───────────────────────────────────────────────────────────

describe('B3: error tone on catch-site errors', () => {
  it('renders a failed model load with error tone', async () => {
    // A file too short to be a valid STL (< 84 bytes).
    await put('#model', 'bad.stl', new Uint8Array(10));
    await harness.page.waitForFunction(
      () => document.getElementById('status')!.dataset.tone === 'error',
      undefined, { timeout: 60_000 },
    );
    const s = await readStatus();
    expect(s.tone).toBe('error');
    expect(s.text.length).toBeGreaterThan(0);
  }, 60_000);

  it('renders an SVG parse error with error tone', async () => {
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');

    // Load a file that is not valid SVG.
    await put('#svg', 'bad.svg', new Uint8Array([0xff, 0xfe, 0x00]));
    await harness.page.waitForFunction(
      () => document.getElementById('status')!.dataset.tone === 'error',
      undefined, { timeout: 60_000 },
    );
    const s = await readStatus();
    expect(s.tone).toBe('error');
  }, 60_000);
});

// ─── B4: Text block summary ───────────────────────────────────────────────────

describe('B4: text block summary label', () => {
  it('shows "onto Face 1" in the Text summary with model + face, no SVG loaded', async () => {
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');

    // No SVG loaded; the Text block should still say "onto Face 1".
    const label = await harness.page.locator('#textLoaded').innerText();
    expect(label).toBe('onto Face 1');
  }, 120_000);

  it('shows the face label after SVG is loaded', async () => {
    await setUp();
    const label = await harness.page.locator('#textLoaded').innerText();
    expect(label).toBe('onto Face 1');
  }, 120_000);

  it('shows nothing when no model is loaded', async () => {
    const label = await harness.page.locator('#textLoaded').innerText();
    expect(label).toBe('');
  }, 60_000);
});

// ─── B2: wall warning from panel depth ───────────────────────────────────────

describe('B2: single-group panel depth edit produces a wall warning', () => {
  it('warns when the panel depth reaches through the material', async () => {
    // Use a single-group SVG to exercise the single-target path.
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await put('#svg', 'one.svg', oneGroupSvg);
    await waitStatus(/onto Face 1/);
    await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });

    // Switch to group scope so single target is used.
    await harness.page.click('label:has(input[name=scope][value=group])');

    // box is 10 mm tall; a depth of 11 mm punches through.
    // Wall warnings are now keyed risk items in the status centre, not appended to
    // the status text; they sync to #warnings for backward-compat (spec 0041 B, B2).
    await type('#depth', '-11');
    const warnings = await readWarnings();
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0]).toContain('mm of material');
  }, 240_000);
});

// ─── R2: persistent warning area ─────────────────────────────────────────────

describe('R2: persistent warning area', () => {
  it('a wall warning survives an intervening trivial status message', async () => {
    // oneGroupSvg: single group for simpler wall math.
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await put('#svg', 'one.svg', oneGroupSvg);
    await waitStatus(/onto Face 1/);
    await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });

    // Push depth through the material.
    await harness.page.click('label:has(input[name=scope][value=group])');
    await type('#depth', '-11');
    const warnings1 = await readWarnings();
    expect(warnings1.length).toBeGreaterThan(0);
    expect(warnings1[0]).toMatch(/mm of material/);

    // A trivial status message (scope toggle) must not clear the warning area.
    await harness.page.click('label:has(input[name=scope][value=all])');
    const warnings2 = await readWarnings();
    expect(warnings2.length).toBeGreaterThan(0);
    expect(warnings2[0]).toMatch(/mm of material/);
  }, 240_000);

  it('wall warning disappears when depth is reduced below the wall', async () => {
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await put('#svg', 'one.svg', oneGroupSvg);
    await waitStatus(/onto Face 1/);
    await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });

    await harness.page.click('label:has(input[name=scope][value=group])');
    await type('#depth', '-11');
    expect(await readWarnings()).toHaveLength(1);

    // Reduce depth; warning should clear.
    await type('#depth', '-1');
    expect(await readWarnings()).toHaveLength(0);
  }, 240_000);

  it('warnings cleared wholesale on invalidate', async () => {
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await put('#svg', 'one.svg', oneGroupSvg);
    await waitStatus(/onto Face 1/);
    await harness.page.waitForFunction(() => window.inlayr.handles() !== null, undefined, { timeout: 60_000 });

    await harness.page.click('label:has(input[name=scope][value=group])');
    await type('#depth', '-11');
    expect((await readWarnings()).length).toBeGreaterThan(0);

    // Loading a new SVG calls loadArtwork → history.record → invalidate.
    // The B4 / warning area: load a fresh SVG that overwrites the existing one.
    await put('#svg', 'new.svg', twoGroupsSvg);
    await waitStatus(/onto Face 1/);
    expect(await readWarnings()).toHaveLength(0);
  }, 240_000);
});

// ─── C3: draft-preview suffix ────────────────────────────────────────────────

describe('C3: draft-preview suffix not on unrelated messages', () => {
  it('face-pick and SVG-load messages carry no draft-preview suffix', async () => {
    // Load model and pick a face: "Added Face 1" must not stamp data-preview.
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    expect((await readStatus()).preview).toBeUndefined();

    // Load artwork: the "Loaded N objects..." message is not preview-related either.
    await put('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus(/onto Face 1/);
    expect((await readStatus()).preview).toBeUndefined();
  }, 180_000);

  it('draft toggle sets the suffix; a following non-preview message clears it', async () => {
    await setUp();
    // Toggle draft off: statusPreview stamps data-preview=exact.
    await harness.page.click('#draft');
    await harness.page.waitForTimeout(100);
    expect((await readStatus()).preview).toBe('exact');

    // Toggle back on: statusPreview stamps data-preview=draft.
    await harness.page.click('#draft');
    await harness.page.waitForTimeout(100);
    expect((await readStatus()).preview).toBe('draft');

    // The rawExport toggle calls status() without any queuePreview, so it cannot
    // schedule a future rAF that would re-stamp the attribute. This proves that
    // status() itself clears dataset.preview (C3).
    await harness.page.click('#rawExport');
    await harness.page.waitForTimeout(50);
    expect((await readStatus()).preview).toBeUndefined();
  }, 240_000);
});
