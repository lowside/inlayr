/** Import notes under the SVG row, and the messages that point to them (spec 0039). */
import { mkdir, readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSection, startHarness, type Harness } from './harness';
import { boxStl, mixedSvg, oneGroupSvg, twoGroupsSvg } from './fixtures';
import { parse3mf } from '../../src/core/threemf';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const differs = '1 part differs from your file';
const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
const summary = () => harness.page.locator('#artworkList .artwork-notes > summary');
const transient = (text: string) => harness.page.locator('.sc-transient').filter({ hasText: text });

async function loadBox() {
  await harness.upload('#model', 'box.stl', boxStl());
  await transient('Click a flat face').waitFor();
  await harness.page.mouse.click(900, 450);
  await transient('Added Face 1').waitFor();
}

async function addSecondFace() {
  const { page } = harness;
  await page.evaluate(() => window.inlayr.setView('bottom'));
  await page.waitForTimeout(500);
  const box = (await page.evaluate(() => window.inlayr.modelScreenBox()))!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await transient('Added Face 2').waitFor();
}

const pick = (...files: [name: string, content: string][]) => harness.page.locator('#svg').setInputFiles(
  files.map(([name, content]) => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(content) })),
);

async function load(name: string, content: string, face = 'Face 1') {
  await pick([name, content]);
  await transient(`Loaded ${name} onto ${face}`).waitFor();
}

async function generate() {
  await harness.page.click('#generate');
  await harness.page.waitForFunction(() => window.inlayr.viewMode() === 'result');
}

async function activate(index: number) {
  await openSection(harness.page, 'facesSection');
  await harness.page.locator('#faces .face').nth(index).locator('.activate').click();
}

/** Set to a folder to save the pictures a PR needs. */
async function shoot(name: string) {
  const folder = process.env.INLAYR_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await harness.page.screenshot({ path: `${folder}/${name}.png` });
}

describe('import notes', () => {
  it('AC4, AC5, B1: names the file once, then stays under its row through every later step', async () => {
    const { page } = harness;
    await loadBox();
    await load('mixed.svg', mixedSvg);
    const message = await harness.text('.sc-transient');
    expect(message).toBe(`Loaded mixed.svg onto Face 1: 2 shapes in 1 group. ${differs} — open the list under mixed.svg.`);
    const previous: string[] = [];
    const check = async () => {
      expect(await summary().innerText()).toBe(differs);
      if (await page.isVisible('#statusToggle[aria-expanded="false"]')) await page.click('#statusToggle');
      previous.push(...(await page.locator('.sc-item').allTextContents()).filter((text) => text.includes('Previous generate')));
    };
    await check();
    await page.mouse.move(20, 20);
    await page.locator('#generate').focus();
    await page.waitForTimeout(6500);
    expect(await page.locator('.sc-transient').count()).toBe(0);
    await check();
    await generate();
    await check();
    await page.locator('#generate').focus();
    await page.keyboard.press('ArrowRight');
    await page.locator('.sc-stale').waitFor();
    await check();
    await generate();
    await check();
    for (const text of previous) expect(text).not.toMatch(/svg|differ|your file/i);
    // B1: one body beside the model, and none of it is the background's white.
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
    const bytes = new Uint8Array(await readFile(await file.path()));
    expect(parse3mf(bytes.buffer).slice(1).map(({ name, color }) => [name, color])).toEqual([['Face 1: art', '#ff0000']]);

    await summary().click();
    expect(await page.locator('.artwork-notes h3').allTextContents()).toEqual(['Left out']);
    expect(await page.locator('.artwork-notes li').allInnerTexts()).toEqual([
      expect.stringMatching(/^Pictures are not imported\. Trace them to paths\.\s+1 part: #photo$/),
    ]);
    // Reading the list must survive a redraw of the row.
    await page.click('#undo');
    expect(await page.locator('.artwork-notes').getAttribute('open')).not.toBeNull();
  });

  it('AC2, AC3: shows nothing for a clean file, and five names then the rest', async () => {
    await loadBox();
    await load('blocks.svg', twoGroupsSvg);
    expect(await harness.text('.sc-transient')).toBe('Loaded blocks.svg onto Face 1: 2 shapes in 2 groups. Place the artwork, then Generate bodies.');
    expect(await harness.page.locator('.artwork-notes').count()).toBe(0);
    await load('many.svg', svg(`${'<image/>'.repeat(3)}${'<text>a</text>'.repeat(7)}<rect width="5" height="5"/>`));
    // Only this file's groups count, not the ones already on the face.
    expect(await harness.text('.sc-transient')).toContain('1 shape in 1 group. 10 parts differ');
    await summary().click();
    expect(await harness.page.locator('.note-names').allTextContents()).toEqual([
      '7 parts: text, text, text, text, text and 2 more', '3 parts: image, image, image',
    ]);
  });

  it('AC2: shows no list for the bundled example', async () => {
    await harness.page.click('#moreBtn');
    await harness.page.click('#moreHelp');
    await harness.page.click('#helpExample');
    await transient('Example loaded').waitFor();
    expect(await harness.page.locator('#artworkList .artwork-entry').count()).toBe(1);
    expect(await harness.page.locator('.artwork-notes').count()).toBe(0);
  });

  it('AC5: says the same about several files, naming each file and its face', async () => {
    await loadBox();
    await addSecondFace();
    await activate(0);
    await pick(['b-clean.svg', oneGroupSvg], ['a-mixed.svg', mixedSvg]);
    await harness.page.getByRole('button', { name: 'Import artwork' }).click();
    await transient('Loaded 2 SVG files').waitFor();
    expect(await harness.text('.sc-transient')).toBe(
      `Loaded 2 SVG files onto 2 faces. a-mixed.svg on Face 1: ${differs} — open the list under a-mixed.svg.`,
    );
    expect(await summary().innerText()).toBe(differs);
    await activate(1);
    expect(await summary().count()).toBe(0);
  });

  it('B2, B4: a version 13 project keeps its invisible shapes and says so, until the SVG is loaded again', async () => {
    const { page } = harness;
    await harness.upload('#projectFile', 'job.inlayr', await readFile(new URL('../project-v13.inlayr', import.meta.url)));
    await transient('job.inlayr: 1 face, 4 groups').waitFor();
    expect((await page.evaluate(() => window.inlayr.faces()))[0].groups).toEqual(['art', 'guides', 'memo', 'Ungrouped']);
    await openSection(page, 'filesSection');
    expect(await summary().innerText()).toBe('5 parts differ from your file');
    await summary().click();
    expect(await page.locator('.artwork-notes h3').allTextContents()).toEqual(['Left out', 'Not visible in your file']);
    expect(await page.locator('.note-names').allTextContents()).toEqual([
      '1 part: #photo', '2 parts: #guide, #scribble', '1 part: #background', '1 part: #fogged',
    ]);
    await shoot('saved-project-open-1280x900');
    await page.locator('.remove-artwork').click();
    const { text } = JSON.parse(await readFile(new URL('../project-v13.inlayr', import.meta.url), 'utf8')).faces[0].artworks[0];
    await load('mixed.svg', text);
    expect((await page.evaluate(() => window.inlayr.faces()))[0].groups).toEqual(['art']);
    expect(await summary().innerText()).toBe(differs);
  });

  it('AC8: Extrude outline clears the solid-shape note and Undo brings it back', async () => {
    const { page } = harness;
    await loadBox();
    await load('frame.svg', svg('<path id="frame" d="M20 20H80V80H20Z" fill="none" stroke="#f00" stroke-width="4"/>'));
    expect(await summary().innerText()).toBe('1 part differs from your file');
    expect(await page.locator('.artwork-notes li').textContent()).toContain('An outline became a solid shape.');
    await page.getByLabel('Stroke mode for frame.svg').selectOption('stroke');
    await transient('Stroke mode updated').waitFor();
    expect(await summary().count()).toBe(0);
    await page.click('#undo');
    expect(await summary().innerText()).toBe('1 part differs from your file');
  });

  it('AC9: an applied copy carries its own notes, through removal and undo', async () => {
    const { page } = harness;
    await loadBox();
    await addSecondFace();
    await load('target.svg', oneGroupSvg, 'Face 2');
    await activate(0);
    await load('mixed.svg', mixedSvg);
    const listed = () => page.locator('.artwork-notes li').allTextContents();
    const source = await listed();
    expect(source).toHaveLength(1);
    await page.locator('.face.active .layout-row summary').click();
    await page.locator('.artwork-target').selectOption((await page.evaluate(() => window.inlayr.faces()))[1].id);
    await page.locator('.apply-artwork').click();
    await transient('Replaced target.svg on Face 2 with mixed.svg.').waitFor();
    await activate(1);
    expect(await listed()).toEqual(source);
    await page.locator('.remove-artwork').click();
    expect(await summary().count()).toBe(0);
    await activate(0);
    expect(await listed()).toEqual(source);
    // Undo also returns to the face the edit was made on.
    await page.click('#undo');
    expect(await page.locator('#faces .face').nth(1).getAttribute('class')).toContain('active');
    expect(await listed()).toEqual(source);
  });

  it('AC10: lists a hostile id as text', async () => {
    const { page } = harness;
    await loadBox();
    await load('hostile.svg', svg('<text id="&lt;img src=x onerror=alert(1)&gt;">a</text><rect width="5" height="5"/>'));
    await summary().click();
    expect(await page.locator('.note-names').textContent()).toBe('1 part: #<img src=x onerror=alert(1)>');
    expect(await page.locator('.artwork-notes img').count()).toBe(0);
    expect(harness.failures).toEqual([]);
  });

  it('AC11: stays in view, works from the keyboard and never widens the page', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 720 });
    await loadBox();
    await load('mixed.svg', mixedSvg);
    const box = await summary().evaluate((element) => {
      const { top, bottom, left, width } = element.getBoundingClientRect();
      return { top, bottom, scroll: document.getElementById('sidebarContent')!.scrollTop, hit: element.contains(document.elementFromPoint(left + Math.min(60, width / 2), (top + bottom) / 2)) };
    });
    expect(box).toMatchObject({ scroll: 0, hit: true });
    expect(box.bottom).toBeLessThan(720);
    await shoot('import-notes-closed-1280x720');
    const open = () => page.locator('.artwork-notes').evaluate((element) => (element as HTMLDetailsElement).open);
    await summary().focus();
    for (const key of ['Enter', 'Space']) for (const expected of [true, false]) {
      await page.keyboard.press(key);
      expect(await open()).toBe(expected);
      expect(await summary().evaluate((element) => element === document.activeElement)).toBe(true);
    }
    await page.keyboard.press('Enter');
    await shoot('import-notes-open-1280x720');
    await page.setViewportSize({ width: 390, height: 844 });
    const showRow = () => page.locator('.artwork-entry').evaluate((row) => row.scrollIntoView({ block: 'start' }));
    await showRow();
    await shoot('import-notes-open-390x844');
    await page.keyboard.press('Enter');
    await showRow();
    await shoot('import-notes-closed-390x844');

    const long = 'w'.repeat(56);
    await load(`${long}.svg`, svg(`<text id="${long}long">a</text><rect width="5" height="5"/>`));
    await summary().last().click();
    for (const [width, height] of [[1280, 720], [390, 844]]) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => {
        const inner = document.getElementById('sidebarContent')!.getBoundingClientRect().right;
        return {
          page: document.documentElement.scrollWidth - innerWidth,
          sidebar: ['sidebar', 'sidebarContent'].map((id) => document.getElementById(id)!).filter((el) => el.scrollWidth > el.clientWidth).length,
          list: [...document.querySelectorAll('#artworkList *, .sc-text')].filter((el) => el.closest('#artworkList') ? el.getBoundingClientRect().right > inner + 1 : el.scrollWidth > el.clientWidth + 1).map((el) => el.className || el.tagName),
        };
      })).toEqual({ page: 0, sidebar: 0, list: [] });
    }
  });

  it('AC12, B5: a class fill imports in its own colour, and class rules hide shapes', async () => {
    await loadBox();
    const style = '<style>.brand{fill:#12ab34} .off{display:none}</style>';
    await load('styled.svg', svg(`${style}<rect class="brand" width="40" height="40"/><rect class="brand off" width="90" height="90"/>`));
    expect(await harness.text('.sc-transient')).toContain('1 shape in 1 group.');
    expect(await summary().count()).toBe(0);
    expect(await harness.page.locator('#groups fieldset.group input[type=color]').first().inputValue()).toBe('#12ab34');
    await pick(['guides.svg', svg(`${style}<rect id="guide" class="brand off" width="40" height="40"/>`)]);
    const error = harness.page.locator('.sc-error .sc-text');
    await error.waitFor();
    expect(await error.innerText()).toBe('guides.svg was not added: it has no shapes to inlay. Its layers or shapes are all hidden. Show them, then export it again.');
    expect(await harness.page.locator('#artworkList .artwork-entry').count()).toBe(1);
  });
});
