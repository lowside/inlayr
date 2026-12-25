/**
 * End-to-end: what the sidebar says is open, what downloads are called, and that
 * the group card fits the sidebar. Found by the 2026-12-12 play review (roadmap
 * 13–16): the pickers said "No file chosen" after a project open, every export
 * downloaded as `artwork.3mf`, and the card scrolled the sidebar sideways.
 */

import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const waitStatus = (text: string) =>
  harness.page.waitForFunction((needle) => document.getElementById('statusItems')!.innerText!.includes(needle), text, { timeout: 60_000 });

/**
 * Uploads under an exact file name. `harness.upload` prefixes a counter to keep
 * temp files apart, and these specs assert on the name the app sees.
 */
const put = (selector: string, name: string, data: string | Uint8Array) =>
  harness.page.setInputFiles(selector, { name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });

async function download(button: string): Promise<{ name: string; path: string }> {
  const action = button === '#save'
    ? harness.page.evaluate(() => window.inlayr.save())
    : harness.page.locator(button).click();
  const [file] = await Promise.all([harness.page.waitForEvent('download'), action]);
  return { name: file.suggestedFilename(), path: (await file.path())! };
}

/**
 * Types one depth into every group row, which also sets its direction: a positive
 * depth stands proud of the surface, a negative one carves into it.
 */
const allDepths = (value: string) => harness.page.evaluate((next) => {
  for (const depth of document.querySelectorAll<HTMLInputElement>('#groups fieldset .depth')) {
    depth.value = next;
    depth.dispatchEvent(new Event('input', { bubbles: true }));
    depth.dispatchEvent(new Event('change', { bubbles: true }));
  }
}, value);

/** Sets every group on the active face inward, so the export cuts pockets. */
const allInward = () => allDepths('-1');

/** Sets every group outward, so the model is exported whole. */
const allOutward = () => allDepths('1');

async function generate(): Promise<void> {
  await harness.page.locator('#generate').click();
  await waitStatus('Ready to export');
}

describe('open state and export names', () => {
  it('shows the open model, artwork and project, and names downloads after them', async () => {
    const { page } = harness;
    const text = (id: string) => page.locator(`#${id}`).innerText();

    // Before a face exists the artwork picker is disabled, and says why beside it.
    expect(await page.locator('#svg').isDisabled()).toBe(true);
    expect(await text('svgLoaded')).toBe('Load a model first');
    expect(await text('modelLoaded')).toBe('None loaded');

    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    expect(await text('modelLoaded')).toBe('box.stl');
    expect(await text('svgLoaded')).toBe('Click a flat face on the model first');
    expect(await page.locator('#svg').getAttribute('title')).toBe('Click a flat face on the model first');
    expect(await text('projectLoaded')).toBe('No project open');
    expect(await page.title()).toBe('inlayr');

    await page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    expect(await page.locator('#svg').isDisabled()).toBe(false);
    expect(await text('svgLoaded')).toBe('None loaded');

    await put('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');
    expect(await text('svgLoaded')).toBe('blocks.svg');

    // Outward artwork leaves the model whole: the name says so. New groups default
    // to an inward depth, so this is stated rather than assumed.
    await allOutward();
    await generate();
    expect(await harness.text('.sc-transient')).toContain('All watertight.');
    const whole = await download('#export3mf');
    expect(whole.name).toBe('box-inlay.3mf');
    await waitStatus('Exported box-inlay.3mf: the model plus 2 artwork bodies.');

    // Inward artwork is cut out of the model.
    await allInward();
    await generate();
    expect((await download('#export3mf')).name).toBe('box-pocketed.3mf');
    await waitStatus('the model with 2 pockets cut for its inward artwork');

    // Without a project, Save proposes the model's name and sets projectName (finding 5).
    const saved = await download('#save');
    expect(saved.name).toBe('box.inlayr');
    expect(await text('projectLoaded')).toBe('Project: box');
    expect(await page.title()).toBe('box — inlayr');

    // Open it under a name no filesystem accepts as-is.
    await put('#projectFile', 'Ruby: v2.inlayr', await readFile(saved.path));
    await waitStatus('Opened Ruby: v2.inlayr');
    expect(await page.title()).toBe('Ruby: v2 — inlayr');
    expect(await text('projectLoaded')).toBe('Project: Ruby: v2');
    expect(await text('modelLoaded')).toBe('box.stl');
    // The picker shows the artwork the project carries, not "No file chosen".
    expect(await text('svgLoaded')).toBe('blocks.svg');

    await generate();
    expect((await download('#export3mf')).name).toBe('Ruby- v2-pocketed.3mf');
    expect((await download('#save')).name).toBe('Ruby- v2.inlayr');

    // Loading a model on its own closes the project: faces cleared, Add SVG disabled again.
    await put('#model', 'other.stl', boxStl(30, 30, 10));
    await waitStatus('Loaded other.stl');
    expect(await text('projectLoaded')).toBe('No project open');
    expect(await page.title()).toBe('inlayr');
    expect(await text('svgLoaded')).toBe('Click a flat face on the model first');
    // The old face and count are cleared after a model reload (P1 regression); the row
    // stays, disabled, with the reason beside it.
    expect(await page.locator('#svgSource').isVisible()).toBe(true);
    expect(await page.locator('#svgLoaded').isVisible()).toBe(true);
    expect(await page.locator('#addSvgBtn').isDisabled()).toBe(true);
    expect(await page.locator('#svg').isDisabled()).toBe(true);
    expect(await page.locator('#svgFaceCount').isVisible()).toBe(false);
    expect(await page.locator('#svgFaceCount').textContent()).toBe('');
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('fits the group card in the sidebar at 1280x900 and labels the active group', async () => {
    const { page } = harness;
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await put('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');

    const layout = await page.evaluate(() => {
      const aside = document.querySelector('aside')!;
      const content = aside.getBoundingClientRect().right - parseFloat(getComputedStyle(aside).paddingRight);
      return {
        scrollWidth: aside.scrollWidth,
        clientWidth: aside.clientWidth,
        cards: [...document.querySelectorAll('#groups fieldset.group')].map((card) => ({
          card: card.getBoundingClientRect().right,
          deleteButton: card.querySelector('.delete')!.getBoundingClientRect().right,
          content,
        })),
      };
    });
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
    expect(layout.cards).toHaveLength(2);
    for (const { card, deleteButton, content } of layout.cards) {
      expect(card).toBeLessThanOrEqual(content + 0.5);
      expect(deleteButton).toBeLessThanOrEqual(card);
    }
    // In All groups scope the cards are folded to a summary line (spec 0012): the
    // full form is one fold button away, not laid out under every card. The list
    // still shows two cards, each with its name and summary.
    expect(await page.locator('#groups fieldset.group').count()).toBe(2);
    expect(await page.locator('#groups fieldset.group.folded').count()).toBe(2);
    let clearanceRows = await page.locator('#groups fieldset.group .row:visible label', { hasText: 'Clearance (mm)' }).count();
    expect(clearanceRows).toBe(0);

    // The fold opens one card; the others stay folded.
    await page.locator('#groups fieldset.group .fold').first().click();
    expect(await page.locator('#groups fieldset.group.folded').count()).toBe(1);
    clearanceRows = await page.locator('#groups fieldset.group .row:visible label', { hasText: 'Clearance (mm)' }).count();
    expect(clearanceRows).toBe(1);
    await page.locator('#groups fieldset.group .fold').first().click();
    expect(await page.locator('#groups fieldset.group.folded').count()).toBe(2);

    // The highlighted card is labelled with what Placement edits in each scope.
    const tags = () => page.locator('#groups .activeTag').allInnerTexts();
    expect(await tags()).toEqual(['Active group · Placement edits all groups']);
    await page.locator('input[name=scope][value=group]').check();
    expect(await tags()).toEqual(['Active group · Placement edits this group']);
    // Fold state is preserved on scope switch (spec 0042 §1, AC1): both cards still folded.
    expect(await page.locator('#groups fieldset.group.folded').count()).toBe(2);
    // Open all cards to verify their content is accessible.
    for (const foldBtn of await page.locator('#groups fieldset.group .fold').all()) await foldBtn.click();
    expect(await page.locator('#groups fieldset.group label', { hasText: 'Clearance (mm)' }).count()).toBe(2);
  }, 240_000);

  it('shows Generate and the export button inside the initial 1280×900 viewport with a 2-group SVG (item 4)', async () => {
    const { page } = harness;
    await put('#model', 'box.stl', boxStl());
    await waitStatus('Click a flat face to add it');
    await page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await put('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');

    // Export section is pinned to the bottom of the sidebar; Generate and both
    // export buttons must be visible without scrolling (R1, item 4 acceptance).
    const bottoms = await page.evaluate(() => ({
      generateTop: document.getElementById('generate')!.getBoundingClientRect().top,
      generate: document.getElementById('generate')!.getBoundingClientRect().bottom,
      export3mf: document.getElementById('export3mf')!.getBoundingClientRect().bottom,
    }));
    expect(bottoms.generateTop).toBeGreaterThanOrEqual(0);
    expect(bottoms.generate).toBeLessThanOrEqual(900);
    expect(bottoms.export3mf).toBeLessThanOrEqual(900);
    expect(harness.failures).toEqual([]);
  }, 180_000);
});
