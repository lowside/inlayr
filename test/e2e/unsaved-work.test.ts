import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { boxStl, oneGroupSvg } from './fixtures';

let harness: Harness;
beforeEach(async () => {
  harness = await startHarness();
  // Playwright intercepts file pickers only while something listens, and turning that on
  // takes a moment. Listening from the start keeps the first Ctrl+O from being cancelled.
  harness.page.on('filechooser', () => {});
}, 180_000);
afterEach(async () => { await harness?.close(); }, 60_000);

const put = (selector: string, name: string, data: string | Uint8Array) =>
  harness.page.setInputFiles(selector, { name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
const waitStatus = (text: string) => harness.page.waitForFunction(
  (needle) => document.getElementById('statusItems')!.innerText!.includes(needle), text,
);
const wouldWarn = () => harness.page.evaluate(() =>
  !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

async function job(): Promise<void> {
  await put('#model', 'box.stl', boxStl());
  await waitStatus('Loaded box.stl');
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await put('#svg', 'wolf.svg', oneGroupSvg);
  await waitStatus('onto Face 1');
}

async function save(): Promise<Buffer> {
  const { page } = harness;
  const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.inlayr.save())]);
  return readFile((await download.path())!);
}

async function discard(action: () => Promise<unknown>, accept: boolean): Promise<string> {
  const dialog = harness.page.waitForEvent('dialog').then(async (prompt) => {
    if (accept) await prompt.accept(); else await prompt.dismiss();
    expect(prompt.type()).toBe('confirm');
    return prompt.message();
  });
  const [message] = await Promise.all([dialog, action()]);
  return message;
}

const example = async () => {
  await harness.page.click('#moreBtn');
  await harness.page.click('#moreHelp');
  await harness.page.click('#helpExample');
};

describe('unsaved project work', () => {
  it('protects reload and close; exporting is not saving, and undo can get back to clean', async () => {
    const { page } = harness;
    expect(await wouldWarn()).toBe(false);
    await job();
    expect(await wouldWarn()).toBe(true);
    expect(await harness.text('#projectLoaded')).toContain('Unsaved changes');
    await page.click('#generate');
    await waitStatus('Ready to export');
    await Promise.all([page.waitForEvent('download'), page.click('#export3mf')]);
    expect(await wouldWarn()).toBe(true);
    for (const leave of [() => page.evaluate(() => location.reload()), () => page.close({ runBeforeUnload: true })]) {
      await page.click('#viewResult');
      const warning = page.waitForEvent('dialog').then(async (dialog) => {
        await dialog.dismiss();
        return dialog.type();
      });
      await leave();
      expect(await warning).toBe('beforeunload');
      expect(await harness.text('#svgLoaded')).toBe('wolf.svg');
    }
    await save();
    expect(await wouldWarn()).toBe(false);
    expect(await harness.text('#projectLoaded')).not.toContain('Unsaved changes');
    await page.keyboard.press('ArrowRight');
    expect(await wouldWarn()).toBe(true);
    await page.keyboard.press('Control+z');
    expect(await wouldWarn()).toBe(false);
    await page.keyboard.press('Control+Shift+z');
    expect(await wouldWarn()).toBe(true);
    await page.keyboard.press('ArrowLeft');
    expect(await wouldWarn()).toBe(false);
    await page.evaluate(() => window.inlayr.setRawExport(true));
    await page.selectOption('#units', 'imperial');
    expect(await wouldWarn()).toBe(false);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('undoes a group rename to saved content without recording a no-op rename', async () => {
    const { page } = harness;
    await job();
    await save();
    const name = page.locator('#groups .name');
    const before = await page.evaluate(() => window.inlayr.undoDepth());
    await name.fill(' wolf ');
    await name.blur();
    expect(await name.inputValue()).toBe('wolf');
    expect(await page.evaluate(() => window.inlayr.undoDepth())).toBe(before);
    expect(await wouldWarn()).toBe(false);
    await name.fill('Badge');
    await name.blur();
    expect(await wouldWarn()).toBe(true);
    await page.click('#undo');
    expect(await name.inputValue()).toBe('wolf');
    expect(await wouldWarn()).toBe(false);
  }, 180_000);

  it('keeps the job, result and undo history on cancel, then accepts a replacement', async () => {
    const { page } = harness;
    await job();
    const file = await save();
    await page.keyboard.press('ArrowRight');
    await page.click('#generate');
    await waitStatus('Ready to export');
    const state = () => page.evaluate(() => ({
      faces: window.inlayr.faces(), undo: window.inlayr.undoDepth(), view: window.inlayr.viewMode(),
      x: (document.getElementById('x') as HTMLInputElement).value,
    }));
    const before = await state();
    const replace = () => put('#model', 'other.stl', boxStl(30));
    const open = async () => {
      const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]);
      await picker.setFiles({ name: 'saved.inlayr', mimeType: 'application/json', buffer: file });
    };
    for (const action of [replace, example, open]) {
      expect(await discard(action, false)).toMatch(/discard unsaved changes/i);
      expect(await state()).toEqual(before);
      expect(await page.isEnabled('#export3mf')).toBe(true);
      expect(await wouldWarn()).toBe(true);
    }
    await discard(open, true);
    await waitStatus('Opened saved.inlayr');
    expect(await wouldWarn()).toBe(false);
    expect(await page.isDisabled('#undo')).toBe(true);
    await page.keyboard.press('ArrowRight');
    await discard(example, true);
    await waitStatus('Example loaded');
    expect(await wouldWarn()).toBe(false);
    await page.keyboard.press('ArrowRight');
    await discard(replace, true);
    await waitStatus('Loaded other.stl');
    expect(await harness.text('#projectLoaded')).toBe('No project open');
    expect(await wouldWarn()).toBe(false);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('refuses broken inputs before committing even part of a replacement', async () => {
    const { page } = harness;
    await job();
    const file = await save();
    await put('#projectFile', 'original.inlayr', file);
    await waitStatus('Opened original.inlayr');
    await page.keyboard.press('ArrowRight');
    const project = JSON.parse(file.toString());
    await put('#model', 'bad.stl', 'not an STL');
    await waitStatus('Not a valid STL');
    await put('#projectFile', 'broken.inlayr', '{');
    await waitStatus('Not a project file');
    await put('#projectFile', 'font.inlayr', JSON.stringify({ ...project, fonts: [{ id: 'bad', name: 'bad', data: 'QQ==' }] }));
    await waitStatus('Not a usable font');
    const broken = JSON.parse(file.toString());
    delete broken.faces[0].shared.rotation;
    await put('#projectFile', 'placement.inlayr', JSON.stringify(broken));
    await waitStatus('invalid face or group settings');
    project.faces[0].triangle = 500;
    await put('#projectFile', 'faces.inlayr', JSON.stringify(project));
    await waitStatus('Invalid face index');
    await page.route('**/examples/inlayr-lockup.svg', (route) => route.fulfill({ body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }));
    await example();
    await page.click('#statusToggle');
    await waitStatus('Example:');
    expect(await page.title()).toBe('original — inlayr');
    expect(await harness.text('#modelLoaded')).toBe('box.stl');
    expect(await harness.text('#svgLoaded')).toBe('wolf.svg');
    expect(await wouldWarn()).toBe(true);
    const retained = JSON.parse((await save()).toString());
    expect(retained.model).toEqual(project.model);
    expect(retained.faces[0].shared.x).toBe(0.1);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('asks about edits made while a replacement was being read', async () => {
    const { page } = harness;
    await job();
    await save();
    await page.route('**/examples/slab.stl', async (route) => {
      await page.keyboard.press('ArrowRight');
      await route.continue();
    });
    expect(await discard(example, false)).toMatch(/discard unsaved changes/i);
    expect(await harness.text('#modelLoaded')).toBe('box.stl');
    expect(await wouldWarn()).toBe(true);
  }, 180_000);

  it('ignores an outstanding model read after picker cancellation and keeps a failed save dirty', async () => {
    const { page } = harness;
    await job();
    await save();
    // Deliver the other picker's native cancellation at the end of the file
    // read, before the awaiting replacement can commit. No timer races.
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        File.prototype.arrayBuffer = read;
        const bytes = await read.call(this);
        document.getElementById('projectFile')!.dispatchEvent(new Event('cancel'));
        return bytes;
      };
    });
    await put('#model', 'late.stl', boxStl(30));
    await waitStatus('Cancelled.');
    expect(await harness.text('#modelLoaded')).toBe('box.stl');
    expect(await wouldWarn()).toBe(false);
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => {
      const create = URL.createObjectURL;
      URL.createObjectURL = () => {
        URL.createObjectURL = create;
        throw new Error('Download unavailable');
      };
    });
    await page.evaluate(() => window.inlayr.save());
    await waitStatus('Download unavailable');
    expect(await wouldWarn()).toBe(true);
    await page.click('#undo');
    expect(await wouldWarn()).toBe(false);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('saves the keyboard shortcut snapshot, not edits arriving during the hash', async () => {
    const { page } = harness;
    await job();
    // Hold only this digest, then finish it with the browser's real implementation.
    await page.evaluate(() => {
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest = async (algorithm, data) => {
        crypto.subtle.digest = digest;
        await new Promise<void>((resolve) => window.addEventListener('resume-save', () => resolve(), { once: true }));
        return digest(algorithm, data);
      };
    });
    const pending = page.waitForEvent('download');
    await page.evaluate(() => window.inlayr.save());
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => window.dispatchEvent(new Event('resume-save')));
    const saved = JSON.parse(await readFile((await (await pending).path())!, 'utf8'));
    expect(saved.faces[0].shared.x).toBe(0);
    expect(await wouldWarn()).toBe(true);
    await page.keyboard.press('Control+z');
    expect(await wouldWarn()).toBe(false);
    expect(harness.failures).toEqual([]);
  }, 180_000);

  it('opening an STL as a project shows an actionable message, not a JSON parser error', async () => {
    const { page } = harness;
    // Set up a job so we can verify it is unchanged after the failed open.
    await job();
    const modelBefore = await harness.text('#modelLoaded');

    // Bypass the picker's .inlayr filter and open an STL as a project file.
    await put('#projectFile', 'box.stl', boxStl());

    // Error notice must appear and start with the standard prefix.
    await waitStatus('Not a project file');

    // The raw JSON parser output must not be surfaced to the user.
    const statusText = await page.evaluate(
      () => document.getElementById('statusItems')!.innerText,
    );
    expect(statusText).not.toMatch(/JSON|token/i);

    // The current job must be unchanged.
    expect(await harness.text('#modelLoaded')).toBe(modelBefore);
    expect(harness.failures).toEqual([]);
  }, 180_000);
});
