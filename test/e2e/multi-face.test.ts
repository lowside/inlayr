/**
 * End-to-end: the multi-face and undo flows the unit tests cannot see.
 *
 * Clicks target spots on a named face through the app's own projection, so a
 * failure means broken behaviour rather than a mis-aimed pixel.
 */

import { readFile } from 'node:fs/promises';
import { signedVolume } from '../../src/core/mesh';
import { parseStl } from '../../src/core/stl';
import { parse3mf, write3mf } from '../../src/core/threemf';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSection, startHarness, type Harness } from './harness';
import { boxStl, hollowBoxStl, oneGroupSvg, splitTopStl, twoGroupsSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); }, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const faces = () => harness.page.evaluate(() => window.inlayr.faces());
const waitStatus = (text: string) =>
  harness.page.locator('.sc-transient').filter({ hasText: text }).waitFor();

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
  it('adds one whole face wherever a flat face split by thin triangles is clicked (spec 0004 AC7)', async () => {
    const { page } = harness;
    await harness.upload('#model', 'split.stl', splitTopStl());
    await waitStatus('Click a flat face');
    await page.evaluate(() => window.inlayr.setView('top'));
    await page.waitForTimeout(500);
    const model = await page.evaluate(() => window.inlayr.modelScreenBox()!);
    const at = (y: number) => [model.x + model.width / 2, model.y + model.height * y] as const;
    await page.mouse.click(...at(0.75));
    await waitStatus('Added Face 1');
    expect((await faces()).map((face) => face.triangles)).toEqual([6]);
    await page.mouse.click(...at(0.25));
    await page.waitForTimeout(300);
    expect(await faces()).toHaveLength(1);
  });

  it('scopes preview and pocketed export to the picked body, invalidates on toggle and preserves raw export', async () => {
    const { page } = harness;
    const pair = write3mf([0, 30].map((x) => ({
      name: `Imported ${x}`, color: '#ff0000', mesh: parseStl(boxStl(20, 20, 10, [x, 0, 0]).buffer as ArrayBuffer),
    })));
    await harness.upload('#model', 'pair.3mf', pair);
    await waitStatus('Click a flat face');
    await page.evaluate(() => window.inlayr.setView('top'));
    // setView with animate:false (default) moves the camera instantly with no
    // flight, so cameraState().moving never becomes true. Use a plain timeout
    // (same pattern as copy-paste.test.ts) to let the render loop update the
    // camera matrices before we read modelScreenBox.
    await page.waitForTimeout(500);
    const model = await page.evaluate(() => window.inlayr.modelScreenBox()!);
    // Body 2 center is at world x=30, which is at fraction 0.8 of the model's
    // x-range [-10,40]. Use 0.88 to stay well inside body 2 (x=[20,40]).
    await page.mouse.click(model.x + model.width * 0.88, model.y + model.height / 2);
    await waitStatus('Body 2 of 2');
    const scope = page.getByRole('checkbox', { name: /Clip to owning body/ });
    expect(await scope.isChecked()).toBe(true);
    await harness.upload('#svg', 'mark.svg', '<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"><g id=\"stripe\"><rect width=\"10\" height=\"10\" fill=\"red\"/></g></svg>');
    await waitStatus('onto Face 1');
    await openSection(page, 'facesSection');
    await page.click('#settingsSection summary');
    await page.click('#addSlot');
    await page.selectOption('#sourceSlot', '3');
    await page.fill('#x', '-15');
    await page.fill('#scaleX', '500');
    await page.fill('#scaleY', '40');
    await page.fill('#depth', '-2');
    await page.uncheck('#draft');

    const generate = async () => {
      await page.click('#generate');
      await page.waitForFunction(() => window.inlayr.viewMode() === 'result');
      return page.evaluate(() => window.inlayr.previewBounds()[0]);
    };
    const download = async () => {
      const [file] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
      const bytes = new Uint8Array(await readFile((await file.path())!));
      return parse3mf(bytes.buffer);
    };

    expect((await generate()).min[0]).toBeCloseTo(20);
    expect(await harness.text('.sc-other')).toContain('Trimmed to owning body: Face 1: stripe');
    const scoped = await download();
    expect(scoped.map(({ name }) => name)).toEqual(['Model 1', 'Model 2', 'Face 1: stripe']);
    expect(scoped.slice(0, 2).map(({ color }) => color)).toEqual(['#888888', '#888888']);
    expect(scoped.map(({ mesh }) => Math.round(signedVolume(mesh)))).toEqual([4000, 3840, 160]);
    await page.click('.sc-export summary');
    expect(await harness.text('.sc-export')).not.toMatch(/split|share colour|overlap/);

    await scope.uncheck();
    expect(await page.evaluate(() => window.inlayr.viewMode())).toBe('placement');
    expect(await page.isDisabled('#export3mf')).toBe(true);
    expect(await harness.text('.sc-other')).toContain('Previous generate: Trimmed to owning body: Face 1: stripe');
    await page.click('#undo');
    expect(await scope.isChecked()).toBe(true);
    await page.click('#redo');
    expect(await scope.isChecked()).toBe(false);
    expect((await generate()).min[0]).toBeCloseTo(-10);
    const whole = await download();
    expect(whole.map(({ mesh }) => Math.round(signedVolume(mesh)))).toEqual([3840, 3840, 320]);
    expect(await page.locator('.sc-other').filter({ hasText: 'Trimmed' }).count()).toBe(0);

    await page.evaluate(() => window.inlayr.setRawExport(true));
    const raw = await download();
    expect(raw.map(({ name }) => name)).toEqual(['Model', 'Face 1: stripe']);
    expect(raw[0].color).toBe('#888888');
    expect(raw.map(({ mesh }) => Math.round(signedVolume(mesh)))).toEqual([8000, 320]);
    await page.evaluate(() => window.inlayr.setRawExport(false));
    await scope.check();
    await page.fill('#depth', '-11');
    await generate();
    await download();
    if (await page.isVisible('#statusToggle[aria-expanded="false"]')) await page.click('#statusToggle');
    expect(await harness.text('.sc-export')).toContain('split Body 2 into 2 pieces');
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('exports a model with a sealed cavity as one hollow body', async () => {
    const { page } = harness;
    await harness.upload('#model', 'hollow.stl', hollowBoxStl());
    await waitStatus('Click a flat face');
    await page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.upload('#svg', 'mark.svg', oneGroupSvg);
    await waitStatus('onto Face 1');
    await openSection(page, 'facesSection');
    expect(await page.locator('#faces .face').count()).toBe(1);
    expect(await page.locator('.body-scope').count()).toBe(0);
    await page.fill('#depth', '-1');
    await page.click('#generate');
    await page.waitForFunction(() => window.inlayr.viewMode() === 'result');
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
    const [model, insert, ...rest] = parse3mf(new Uint8Array(await readFile((await file.path())!)).buffer);
    expect([model.name, insert.name, rest.length]).toEqual(['Model', 'Face 1: wolf', 0]);
    expect(signedVolume(insert.mesh)).toBeGreaterThan(0);
    // 6,384 mm³ of walls less the pocket; filled solid it would be 12,000.
    expect(signedVolume(model.mesh) + signedVolume(insert.mesh)).toBeCloseTo(40 * 30 * 10 - 36 * 26 * 6, 0);
    expect(harness.failures).toEqual([]);
  }, 240_000);

  it('keeps the latest file selection when earlier reads finish late', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.page.evaluate(() => {
      const original = File.prototype.text;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      (window as unknown as { releaseArtwork: () => void }).releaseArtwork = release;
      File.prototype.text = async function () {
        if (this.name !== 'slow.svg') return original.call(this);
        await gate;
        const text = await original.call(this);
        document.body.dataset.artworkReadFinished = 'yes';
        return text;
      };
    });
    await harness.page.locator('#svg').setInputFiles({ name: 'slow.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg) });
    await harness.page.locator('#svg').setInputFiles({ name: 'fast.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(twoGroupsSvg) });
    await waitStatus('onto Face 1');
    await harness.page.evaluate(() => (window as unknown as { releaseArtwork: () => void }).releaseArtwork());
    await harness.page.waitForFunction(() => document.body.dataset.artworkReadFinished === 'yes');
    expect((await faces())[0].groups).toEqual(['red', 'green']);
    expect(await harness.page.locator('#svgLoaded').textContent()).toBe('fast.svg');

    // A newer multi-file intent supersedes a pending single-file read even if cancelled.
    await harness.page.evaluate(() => {
      const original = File.prototype.text;
      delete document.body.dataset.artworkReadFinished;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      (window as unknown as { releaseArtwork: () => void }).releaseArtwork = release;
      File.prototype.text = async function () {
        if (this.name !== 'pending.svg') return original.call(this);
        await gate;
        const text = await original.call(this);
        document.body.dataset.artworkReadFinished = 'yes';
        return text;
      };
    });
    await harness.page.locator('#svg').setInputFiles({ name: 'pending.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg) });
    await harness.page.locator('#svg').setInputFiles([
      { name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg) },
      { name: 'b.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(twoGroupsSvg) },
    ]);
    const dialog = harness.page.getByRole('dialog', { name: 'Assign SVG files to faces' });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await harness.page.evaluate(() => (window as unknown as { releaseArtwork: () => void }).releaseArtwork());
    await harness.page.waitForFunction(() => document.body.dataset.artworkReadFinished === 'yes');
    expect((await faces())[0].groups).toEqual(['red', 'green']);
  }, 240_000);

  it('isolates dialog shortcuts and freezes assignments until a read fails or is cancelled', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.page.evaluate(() => window.inlayr.setView('bottom'));
    await harness.page.waitForTimeout(500);
    const box = (await harness.page.evaluate(() => window.inlayr.modelScreenBox()))!;
    await harness.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 2');
    await harness.upload('#svg', 'old.svg', oneGroupSvg);
    await waitStatus('onto Face 2');
    const before = await faces();
    const x = await harness.page.locator('#x').inputValue();
    const depth = await harness.page.evaluate(() => window.inlayr.undoDepth());
    await harness.page.evaluate(() => {
      const original = File.prototype.text;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      (window as unknown as { releaseArtwork: () => void }).releaseArtwork = release;
      File.prototype.text = async function () {
        if (this.name === 'bad.svg') await gate;
        return original.call(this);
      };
    });
    const files = [
      { name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(twoGroupsSvg) },
      { name: 'bad.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg></svg>') },
    ];
    await harness.page.locator('#svg').setInputFiles(files);
    const dialog = harness.page.getByRole('dialog', { name: 'Assign SVG files to faces' });
    await dialog.getByRole('button', { name: 'Cancel' }).focus();
    await harness.page.keyboard.press('ArrowRight');
    await harness.page.keyboard.press('ControlOrMeta+z');
    await harness.page.keyboard.press('1');
    expect(await harness.page.locator('#x').inputValue()).toBe(x);
    expect(await harness.page.evaluate(() => window.inlayr.undoDepth())).toBe(depth);
    expect(await faces()).toEqual(before);
    await dialog.getByRole('button', { name: 'Import artwork' }).click();
    expect(await dialog.locator('select').first().isDisabled()).toBe(true);
    expect(await dialog.locator('select').last().isDisabled()).toBe(true);
    await harness.page.evaluate(() => (window as unknown as { releaseArtwork: () => void }).releaseArtwork());
    await harness.page.waitForFunction(() => document.querySelector('.assignment-error')?.textContent?.includes('bad.svg'));
    expect(await dialog.locator('select').first().isEnabled()).toBe(true);
    expect(await dialog.locator('select').last().isEnabled()).toBe(true);
    expect(await faces()).toEqual(before);
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // Cancel while a fresh read is pending; resolving it cannot commit.
    await harness.page.evaluate(() => {
      const original = File.prototype.text;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      (window as unknown as { releaseArtwork: () => void }).releaseArtwork = release;
      File.prototype.text = async function () {
        if (this.name !== 'a.svg') return original.call(this);
        await gate;
        const text = await original.call(this);
        document.body.dataset.artworkReadFinished = 'yes';
        return text;
      };
    });
    await harness.page.locator('#svg').setInputFiles(files);
    await dialog.getByRole('button', { name: 'Import artwork' }).click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await harness.page.evaluate(() => (window as unknown as { releaseArtwork: () => void }).releaseArtwork());
    await harness.page.waitForFunction(() => document.body.dataset.artworkReadFinished === 'yes');
    expect(await faces()).toEqual(before);
    expect(await harness.page.evaluate(() => window.inlayr.undoDepth())).toBe(depth);
  }, 240_000);
  it('assigns multiple files atomically, supports remapping, cancellation and undo', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.page.evaluate(() => window.inlayr.setView('bottom'));
    await harness.page.waitForTimeout(500);
    const box = (await harness.page.evaluate(() => window.inlayr.modelScreenBox()))!;
    await harness.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 2');
    await harness.upload('#svg', 'old.svg', oneGroupSvg);
    await waitStatus('onto Face 2');
    const upload = (entries: { name: string; content: string }[]) => harness.page.locator('#svg').setInputFiles(
      entries.map(({ name, content }) => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(content) })),
    );
    const files = [{ name: 'z.svg', content: oneGroupSvg }, { name: 'a.svg', content: twoGroupsSvg }];
    await upload(files);
    const dialog = harness.page.getByRole('dialog', { name: 'Assign SVG files to faces' });
    expect(await dialog.locator('select').allTextContents()).toHaveLength(2);
    const first = dialog.getByLabel('Face for a.svg');
    const second = dialog.getByLabel('Face for z.svg');
    const ids = await faces();
    expect(await first.inputValue()).toBe(ids[1].id);
    expect(await second.inputValue()).toBe(ids[0].id);
    expect(await first.locator('option:checked').textContent()).toContain('old.svg');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect((await faces()).map((face) => face.groups)).toEqual([[], ['wolf']]);

    await upload(files);
    await first.selectOption(ids[0].id);
    await second.selectOption(ids[0].id);
    await dialog.getByRole('button', { name: 'Import artwork' }).click();
    expect(await dialog.getByRole('alert').textContent()).toContain('different face');
    expect((await faces()).map((face) => face.groups)).toEqual([[], ['wolf']]);
    await second.selectOption(ids[1].id);
    await dialog.getByRole('button', { name: 'Import artwork' }).click();
    await waitStatus('Loaded 2 SVG files');
    expect((await faces()).map((face) => face.groups)).toEqual([['red', 'green'], ['wolf']]);
    expect(await harness.page.locator('#svgLoaded').textContent()).toBe('z.svg');
    await harness.page.locator('#undo').click();
    expect((await faces()).map((face) => face.groups)).toEqual([[], ['wolf']]);
    await harness.page.locator('#redo').click();
    expect((await faces()).map((face) => face.groups)).toEqual([['red', 'green'], ['wolf']]);

    await harness.page.locator('#generate').click();
    await waitStatus('Ready to export');
    expect(await harness.page.locator('#export3mf').isEnabled()).toBe(true);
    const [exported] = await Promise.all([
      harness.page.waitForEvent('download'), harness.page.locator('#export3mf').click(),
    ]);
    expect(exported.suggestedFilename()).toBe('0-box-pocketed.3mf');
    const archive = unzipSync(new Uint8Array(await readFile((await exported.path())!)));
    const model = strFromU8(archive['3D/3dmodel.model']);
    const names = [...model.matchAll(/<object[^>]*name="([^"]*)"/g)].map((match) => match[1]);
    expect(names).toEqual(expect.arrayContaining(['Face 1: red', 'Face 1: green', 'Face 2: wolf']));

    const [saved] = await Promise.all([
      harness.page.waitForEvent('download'), harness.page.evaluate(() => window.inlayr.save()),
    ]);
    expect(saved.suggestedFilename()).toBe('0-box.inlayr');
    const project = await readFile((await saved.path())!);

    // Replacing artwork through the assignment flow invalidates the generated result.
    await upload(files);
    await first.selectOption(ids[1].id);
    await second.selectOption(ids[0].id);
    await dialog.getByRole('button', { name: 'Import artwork' }).click();
    await waitStatus('Loaded 2 SVG files');
    expect((await faces()).map((face) => face.groups)).toEqual([['wolf'], ['red', 'green']]);
    expect(await harness.page.locator('#export3mf').isDisabled()).toBe(true);

    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    await harness.page.locator('#projectFile').setInputFiles({
      name: 'assigned.inlayr', mimeType: 'application/octet-stream', buffer: project,
    });
    await waitStatus('Opened assigned.inlayr');
    expect((await faces()).map((face) => ({ label: face.label, groups: face.groups }))).toEqual([
      { label: 'Face 1', groups: ['red', 'green'] },
      { label: 'Face 2', groups: ['wolf'] },
    ]);
    expect(await harness.page.locator('#svgLoaded').textContent()).toBe('z.svg');
    await harness.page.evaluate(() => {
      const row = [...document.querySelectorAll<HTMLElement>('#faces .face')]
        .find((entry) => entry.querySelector<HTMLInputElement>('.label')!.value === 'Face 1')!;
      row.querySelector<HTMLButtonElement>('.activate')!.click();
    });
    expect(await harness.page.locator('#svgLoaded').textContent()).toBe('a.svg');
    expect(await harness.page.locator('#export3mf').isDisabled()).toBe(true);
    await harness.page.locator('#generate').click();
    await waitStatus('Ready to export');
    const [reopenedExport] = await Promise.all([
      harness.page.waitForEvent('download'), harness.page.locator('#export3mf').click(),
    ]);
    expect(reopenedExport.suggestedFilename()).toBe('assigned-pocketed.3mf');
    const reopened = unzipSync(new Uint8Array(await readFile((await reopenedExport.path())!)));
    const reopenedModel = strFromU8(reopened['3D/3dmodel.model']);
    const reopenedNames = [...reopenedModel.matchAll(/<object[^>]*name="([^"]*)"/g)].map((match) => match[1]);
    expect(reopenedNames).toEqual(expect.arrayContaining(['Face 1: red', 'Face 1: green', 'Face 2: wolf']));
  }, 240_000);

  it('0044 AC6-7: too-few-faces dialog guard — Import disabled when files > faces', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    const dialog = harness.page.getByRole('dialog', { name: 'Assign SVG files to faces' });

    // AC6: 2 files, 1 face → status message shown, Import disabled.
    await harness.page.locator('#svg').setInputFiles([
      { name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg) },
      { name: 'b.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(twoGroupsSvg) },
    ]);
    expect(await dialog.getByRole('button', { name: 'Import artwork' }).isDisabled()).toBe(true);
    const info = dialog.locator('.assignment-info');
    expect(await info.textContent()).toContain('2 files need 2 faces');
    expect(await info.textContent()).toContain('you have 1');
    // No duplicate-assignment alert shown (that fires only on bad submit, which cannot happen here).
    expect(await dialog.locator('.assignment-error').textContent()).toBe('');
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // AC7: 2 files, 2 faces → no status message, Import enabled.
    await harness.page.evaluate(() => window.inlayr.setView('bottom'));
    await harness.page.waitForTimeout(500);
    const box = (await harness.page.evaluate(() => window.inlayr.modelScreenBox()))!;
    await harness.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 2');
    await harness.page.locator('#svg').setInputFiles([
      { name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg) },
      { name: 'b.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(twoGroupsSvg) },
    ]);
    expect(await dialog.getByRole('button', { name: 'Import artwork' }).isDisabled()).toBe(false);
    expect(await dialog.locator('.assignment-info').count()).toBe(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  }, 240_000);

  it('0044 AC8: replacement hint only shown when at least one face has an existing artwork', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await harness.page.evaluate(() => window.inlayr.setView('bottom'));
    await harness.page.waitForTimeout(500);
    const box = (await harness.page.evaluate(() => window.inlayr.modelScreenBox()))!;
    await harness.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 2');
    const dialog = harness.page.getByRole('dialog', { name: 'Assign SVG files to faces' });

    // Both faces empty: replacement hint must NOT appear.
    await harness.page.locator('#svg').setInputFiles([
      { name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg) },
      { name: 'b.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(twoGroupsSvg) },
    ]);
    expect(await dialog.locator('.dialog-body').textContent()).not.toContain('Only the first SVG');
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // Load an artwork onto the active face (Face 2) → now one face has artwork → hint must appear.
    await harness.upload('#svg', 'wolf.svg', oneGroupSvg);
    await waitStatus('onto Face 2');
    await harness.page.locator('#svg').setInputFiles([
      { name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(oneGroupSvg) },
      { name: 'b.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(twoGroupsSvg) },
    ]);
    expect(await dialog.locator('.dialog-body').textContent()).toContain('Only the first SVG');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  }, 240_000);

  it('rejects excess files and invalid SVG without changing any face', async () => {
    await loadModel();
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    const upload = (files: { name: string; content: string }[]) => harness.page.locator('#svg').setInputFiles(
      files.map(({ name, content }) => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(content) })),
    );
    const dialog = harness.page.getByRole('dialog', { name: 'Assign SVG files to faces' });
    // 0044 AC6: too few faces → error shown immediately, Import disabled (never click it).
    await upload([{ name: 'a.svg', content: oneGroupSvg }, { name: 'b.svg', content: twoGroupsSvg }]);
    expect(await dialog.getByRole('button', { name: 'Import artwork' }).isDisabled()).toBe(true);
    expect(await dialog.locator('.assignment-info').textContent()).toContain('2 files need 2 faces');
    expect(await dialog.locator('.assignment-info').textContent()).toContain('you have 1');
    expect((await faces())[0].groups).toEqual([]);
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await harness.page.evaluate(() => window.inlayr.setView('bottom'));
    await harness.page.waitForTimeout(500);
    const box = (await harness.page.evaluate(() => window.inlayr.modelScreenBox()))!;
    await harness.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 2');
    await upload([{ name: 'a.svg', content: oneGroupSvg }, { name: 'b.svg', content: '<svg></svg>' }]);
    await dialog.getByRole('button', { name: 'Import artwork' }).click();
    await dialog.getByRole('alert').waitFor();
    await harness.page.waitForFunction(() => document.querySelector('.assignment-error')?.textContent?.includes('b.svg'));
    expect((await faces()).map((face) => face.groups)).toEqual([[], []]);
    // Spec 0039 AC7: the dialog says it once, and nothing is left behind it.
    const alert = dialog.getByRole('alert');
    expect(await alert.textContent()).toMatch(/^b\.svg was not added: /);
    const errors = harness.page.locator('.sc-error');
    expect(await errors.count()).toBe(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(await errors.count()).toBe(0);
  }, 240_000);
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

  /** Where the model sits on screen and which way the camera looks at it, once a moved camera has been drawn. */
  const view = () => harness.page.evaluate(async () => {
    for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
    const { x, y, width, height } = window.inlayr.modelScreenBox()!;
    const { direction, up } = window.inlayr.cameraState();
    return { box: [x, y, width, height].map(Math.round), look: [...direction, ...up].map((value) => Math.round(value * 100) + 0) };
  });
  async function clickModel(label: string) {
    const { box: [x, y, width, height] } = await view();
    await harness.page.mouse.click(x + width / 2, y + height / 2);
    await waitStatus(`Added ${label}`);
  }
  async function deleteActiveFace(label: string) {
    await openSection(harness.page, 'facesSection');
    await harness.page.locator('#faces .face.active .delete').click();
    await waitStatus(`Deleted ${label}`);
  }

  it('undo and redo of adding a clicked face put the view back (#125, #170)', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 720 });
    await loadModel();
    const before = await view();
    await clickModel('Face 1');
    await expect.poll(view).not.toEqual(before);
    const added = await view();
    await page.click('#undo');
    await expect.poll(view).toEqual(before);
    await page.click('#redo');
    expect(await faces()).toHaveLength(1);
    await expect.poll(view).toEqual(added);
    await page.click('#undo');
    await expect.poll(view).toEqual(before);
  });

  /** Drags empty canvas, clear of the model and any artwork; returns the view it leaves. */
  async function orbit() {
    const { page } = harness;
    const from = await view();
    const rect = await page.evaluate(() => window.inlayr.canvasRect());
    const start = { x: rect.x + 20, y: rect.y + rect.height - 80 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 80, start.y + 40, { steps: 8 });
    await page.mouse.up();
    const to = await view();
    expect(to.look).not.toEqual(from.look);
    return to;
  }

  it('undo of removing the only face leaves the view where it was orbited to (#170)', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 720 });
    await loadModel();
    await clickModel('Face 1');
    const before = await view();
    await deleteActiveFace('Face 1');
    expect(await faces()).toHaveLength(0);
    expect(await view()).toEqual(before);
    const orbited = await orbit();
    await page.click('#undo');
    expect(await faces()).toHaveLength(1);
    expect(await view()).toEqual(orbited);
  });

  it('redo of removing the only face leaves the view where it was orbited to (#170)', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 720 });
    await loadModel();
    await clickModel('Face 1');
    await deleteActiveFace('Face 1');
    await page.click('#undo');
    expect(await faces()).toHaveLength(1);
    const orbited = await orbit();
    await page.click('#redo');
    expect(await faces()).toHaveLength(0);
    expect(await view()).toEqual(orbited);
  });

  it('removing the last face forgets the view of an earlier removal of it that was undone (#170)', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 720 });
    await loadModel();
    await clickModel('Face 1');
    await page.evaluate(() => window.inlayr.setView('bottom'));
    await clickModel('Face 2');
    await deleteActiveFace('Face 2');
    await page.click('#undo');
    await page.locator('#faces .face:not(.active) .delete').click();
    await waitStatus('Deleted Face 1');
    await deleteActiveFace('Face 2');
    expect(await faces()).toHaveLength(0);
    let orbited = await orbit();
    await page.click('#undo');
    expect(await faces()).toHaveLength(1);
    expect(await view()).toEqual(orbited);
    orbited = await orbit();
    await page.click('#redo');
    expect(await faces()).toHaveLength(0);
    expect(await view()).toEqual(orbited);
  });

  it('undo and redo of a placement, depth or colour change leave the view alone (#170)', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 720 });
    await loadModel();
    await clickModel('Face 1');
    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    await waitStatus('onto Face 1');
    await waitHandles();
    await page.locator('#groups fieldset.group .fold').first().click();
    for (const [selector, value] of [['#x', '3.00'], ['#depth', '-1.00'], ['#groups .color', '#123456']]) {
      const field = page.locator(selector).first();
      const original = await field.inputValue();
      await field.fill(value);
      await field.blur();
      const edited = await field.inputValue();
      expect(edited, selector).not.toBe(original);
      let orbited = await orbit();
      await page.click('#undo');
      expect(await field.inputValue(), selector).toBe(original);
      expect(await view(), selector).toEqual(orbited);
      orbited = await orbit();
      await page.click('#redo');
      expect(await field.inputValue(), selector).toBe(edited);
      expect(await view(), selector).toEqual(orbited);
    }
  });

  it('undo and redo of removing one of three faces follow the view each step left (#170)', async () => {
    const { page } = harness;
    await page.setViewportSize({ width: 1280, height: 720 });
    await loadModel();
    await clickModel('Face 1');
    await page.evaluate(() => window.inlayr.setView('bottom'));
    await clickModel('Face 2');
    const bottom = await view();
    await page.evaluate(() => window.inlayr.setView('front'));
    await clickModel('Face 3');
    await openSection(page, 'facesSection');
    await page.locator('#faces .face .activate').first().click();
    const before = await orbit();
    // Face 2 is next in the list, so removing Face 1 frames it.
    await deleteActiveFace('Face 1');
    await expect.poll(view).toEqual(bottom);
    await orbit();
    await page.click('#undo');
    await expect.poll(view).toEqual(before);
    await orbit();
    await page.click('#redo');
    expect(await faces()).toHaveLength(2);
    await expect.poll(view).toEqual(bottom);
  });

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
        depth.dispatchEvent(new Event('change', { bubbles: true }));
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

describe('C2: per-face artwork list', () => {
  async function addFaceAndSvg(name: string, svg: string): Promise<void> {
    await harness.page.mouse.click(900, 450);
    await waitStatus('Added Face');
    await harness.page.locator('#svg').setInputFiles([{ name, mimeType: 'image/svg+xml', buffer: Buffer.from(svg) }]);
    await waitStatus('onto Face');
  }

  async function loadModelC2(): Promise<void> {
    await harness.upload('#model', 'box.stl', boxStl());
    await harness.page.waitForFunction(() => window.inlayr !== undefined);
    await waitStatus('Click a flat face to add it');
  }

  // AC2: two artworks on one face — objects concatenate, group objectIndexes valid,
  // export produces one body per group with no index drift.
  it('AC2: two artworks on one face concatenate objects and export correctly', async () => {
    await loadModelC2();
    await addFaceAndSvg('a.svg', oneGroupSvg);       // wolf (1 group)
    await harness.page.locator('#svg').setInputFiles([{ name: 'b.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(twoGroupsSvg) }]); // adds red+green (2 groups) additively
    // waitStatus('onto Face') would match the stale message from addFaceAndSvg; wait for real state.
    await harness.page.waitForFunction(() => window.inlayr.faces()[0].groups.length === 3, undefined, { timeout: 60_000 });

    const [face] = await faces();
    // Both artworks' groups appear
    expect(face.groups).toEqual(expect.arrayContaining(['wolf', 'red', 'green']));
    expect(face.groups).toHaveLength(3);

    // Artwork list in sidebar shows 2 entries
    const artworkNames = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#artworkList .artwork-name')].map((el) => el.textContent),
    );
    expect(artworkNames).toEqual(['a.svg', 'b.svg']);

    // Generate and export should produce 3 bodies with no index errors
    await harness.page.locator('#generate').click();
    await waitStatus('Ready to export');
    expect(await harness.page.locator('#export3mf').isEnabled()).toBe(true);
    const [file] = await Promise.all([harness.page.waitForEvent('download'), harness.page.click('#export3mf')]);
    expect(file.suggestedFilename()).toBe('0-box-pocketed.3mf');
    const model = parse3mf(new Uint8Array(await readFile((await file.path())!)).buffer);
    expect(model.map(({ name }) => name)).toEqual(['Model', 'Face 1: wolf', 'Face 1: red', 'Face 1: green']);
  }, 240_000);

  // AC3: removing an artwork deletes only its groups and re-indexes survivors.
  it('AC3: removing an artwork deletes only its groups, survivors intact', async () => {
    await loadModelC2();
    await addFaceAndSvg('wolf.svg', oneGroupSvg);
    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    // waitStatus('onto Face') would match the stale message from addFaceAndSvg; wait for real state.
    await harness.page.waitForFunction(() => window.inlayr.faces()[0].groups.length === 3, undefined, { timeout: 60_000 });

    // 3 groups: wolf, red, green
    expect((await faces())[0].groups).toHaveLength(3);

    // Click the Remove button for the first artwork (wolf)
    await harness.page.evaluate(() => {
      const btns = document.querySelectorAll<HTMLButtonElement>('#artworkList .remove-artwork');
      (btns[0] as HTMLButtonElement).click();
    });

    await harness.page.waitForTimeout(300);
    const [faceAfter] = await faces();
    // Only red and green survive
    expect(faceAfter.groups).toEqual(expect.arrayContaining(['red', 'green']));
    expect(faceAfter.groups).not.toContain('wolf');
    expect(faceAfter.groups).toHaveLength(2);

    // Can still generate after removal
    await harness.page.locator('#generate').click();
    await waitStatus('Ready to export');
    expect(await harness.page.locator('#export3mf').isEnabled()).toBe(true);
  }, 240_000);

  // AC4: a version-8 project opens as a one-artwork face with byte-identical groups.
  it('AC4: saved project reopens with the same artworks and groups', async () => {
    await loadModelC2();
    await addFaceAndSvg('wolf.svg', oneGroupSvg);
    await harness.page.locator('#svg').setInputFiles([{ name: 'blocks.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(twoGroupsSvg) }]);
    // waitStatus('onto Face') would match the stale message from addFaceAndSvg; wait for real state.
    await harness.page.waitForFunction(() => window.inlayr.faces()[0].groups.length === 3, undefined, { timeout: 60_000 });

    const [saved] = await Promise.all([
      harness.page.waitForEvent('download'), harness.page.evaluate(() => window.inlayr.save()),
    ]);
    const projectBytes = await readFile((await saved.path())!);

    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    await harness.page.locator('#projectFile').setInputFiles({
      name: 'c2.inlayr', mimeType: 'application/octet-stream', buffer: projectBytes,
    });
    await waitStatus('Opened c2.inlayr');

    const [reopened] = await faces();
    expect(reopened.groups).toHaveLength(3);
    expect(reopened.groups).toEqual(expect.arrayContaining(['wolf', 'red', 'green']));

    const artworkNames = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#artworkList .artwork-name')].map((el) => el.textContent),
    );
    expect(artworkNames).toEqual(['wolf.svg', 'blocks.svg']);
  }, 240_000);

  // AC5: saving twice is byte-identical (spec 0003 AC5 holds).
  it('AC5: saving twice produces byte-identical files', async () => {
    await loadModelC2();
    await addFaceAndSvg('wolf.svg', oneGroupSvg);
    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    // waitStatus('onto Face') would match the stale message from addFaceAndSvg; wait for real state.
    await harness.page.waitForFunction(() => window.inlayr.faces()[0].groups.length === 3, undefined, { timeout: 60_000 });

    const [first] = await Promise.all([harness.page.waitForEvent('download'), harness.page.evaluate(() => window.inlayr.save())]);
    const [second] = await Promise.all([harness.page.waitForEvent('download'), harness.page.evaluate(() => window.inlayr.save())]);
    const a = await readFile((await first.path())!);
    const b = await readFile((await second.path())!);
    expect(a.toString()).toBe(b.toString());
  }, 240_000);

  // AC6: per-artwork stroke mode round-trips independently.
  it('AC6: per-artwork stroke mode round-trips', async () => {
    await loadModelC2();
    const stroked = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="none" stroke="red" stroke-width="1" d="M0 0H8V8H0Z"/></svg>';
    const { page } = harness;
    // Pick both faces before the centre placement handle can intercept a click.
    await page.mouse.click(900, 450);
    await waitStatus('Added Face 1');
    await page.evaluate(() => window.inlayr.setView('bottom'));
    await page.waitForTimeout(500);
    const box = await page.evaluate(() => window.inlayr.modelScreenBox()!);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitStatus('Added Face 2');
    await harness.upload('#svg', 'target.svg', oneGroupSvg);
    await waitStatus('onto Face 2');
    await openSection(page, 'facesSection');
    await page.locator('#faces .face').first().locator('.activate').click();
    await page.locator('#svg').setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(stroked) });
    await waitStatus('onto Face 1');
    await page.locator('#svg').setInputFiles({ name: 'b.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(stroked) });
    await page.getByLabel('Stroke mode for b.svg').selectOption('stroke');
    await waitStatus('Stroke mode updated for b.svg');
    expect(await page.getByLabel('Stroke mode for a.svg').inputValue()).toBe('fill');
    await openSection(page, 'facesSection');
    await page.locator('.face.active .layout-row summary').click();
    await page.locator('.artwork-target').selectOption((await faces())[1].id);
    await page.locator('.apply-mirror-y').click();
    await waitStatus('layout mirrored on Y');
    await page.locator('.face').last().locator('.activate').click();
    expect(await page.getByLabel('Stroke mode for b.svg').inputValue()).toBe('stroke');
    expect(Number(await page.inputValue('#scaleY'))).toBeLessThan(0);
    const [saved] = await Promise.all([harness.page.waitForEvent('download'), harness.page.evaluate(() => window.inlayr.save())]);
    const projectBytes = await readFile((await saved.path())!);
    await harness.page.reload();
    await harness.page.waitForSelector('#view canvas');
    await harness.page.locator('#projectFile').setInputFiles({
      name: 'ac6.inlayr', mimeType: 'application/octet-stream', buffer: projectBytes,
    });
    await waitStatus('Opened ac6.inlayr');
    const namesAfter = await harness.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#artworkList .artwork-name')].map((el) => el.textContent),
    );
    expect(namesAfter).toEqual(['a.svg', 'b.svg']);
    expect(await page.getByLabel('Stroke mode for a.svg').inputValue()).toBe('fill');
    expect(await page.getByLabel('Stroke mode for b.svg').inputValue()).toBe('stroke');
    expect(Number(await page.inputValue('#scaleY'))).toBeLessThan(0);
    await openSection(page, 'filesSection');
    await openSection(page, 'facesSection');
    await page.locator('.remove-artwork').first().click();
    await page.locator('.face').first().locator('.activate').click();
    expect(await page.locator('.artwork-name').allTextContents()).toEqual(['a.svg', 'b.svg']);
  }, 240_000);

  // Undo removes an additively-added artwork.
  it('undo removes an additively-added artwork', async () => {
    await loadModelC2();
    await addFaceAndSvg('wolf.svg', oneGroupSvg);
    await harness.upload('#svg', 'blocks.svg', twoGroupsSvg);
    // waitStatus('onto Face') would match the stale message from addFaceAndSvg; wait for real state.
    await harness.page.waitForFunction(() => window.inlayr.faces()[0].groups.length === 3, undefined, { timeout: 60_000 });
    expect((await faces())[0].groups).toHaveLength(3);

    await harness.page.locator('#undo').click();
    await harness.page.waitForTimeout(300);
    expect((await faces())[0].groups).toHaveLength(1);
    expect((await faces())[0].groups).toEqual(['wolf']);

    await harness.page.locator('#redo').click();
    await harness.page.waitForTimeout(300);
    expect((await faces())[0].groups).toHaveLength(3);
  }, 240_000);
});
