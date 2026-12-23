import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { parse3mf } from '../../src/core/threemf';
import { boxStl, twoGroupsSvg } from './fixtures';
import { startHarness, type Harness } from './harness';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); });
afterEach(async () => { await harness?.close(); });

const waitStatus = (text: string) => harness.page.waitForFunction(
  (needle) => document.getElementById('status')!.textContent!.includes(needle), text,
);

async function generate(svg: string) {
  await harness.upload('#model', 'box.stl', boxStl());
  await waitStatus('Click a flat face');
  await harness.page.mouse.click(900, 450);
  await waitStatus('Added Face 1');
  await harness.upload('#svg', 'blocks.svg', svg);
  await waitStatus('onto Face 1');
  await harness.page.click('#generate');
  await waitStatus('Ready to export');
}

async function exportFile() {
  const [file] = await Promise.all([harness.page.waitForEvent('download'), harness.page.click('#export3mf')]);
  await waitStatus('Exported');
  const bytes = await readFile(await file.path());
  const bodies = parse3mf(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  expect(harness.failures).toEqual([]);
  return { name: file.suggestedFilename(), status: await harness.text('#status'), bodies };
}

it('names overlapping colours only at export and still downloads both bodies', async () => {
  await generate(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 6">
    <g id="Ruby"><rect width="8" height="6" fill="#ff0000"/></g>
    <g id="Jade"><rect x="4" width="8" height="6" fill="#00ff00"/></g>
  </svg>`);
  expect(await harness.text('#status')).not.toMatch(/overlap/i);
  const pocketed = await exportFile();
  expect(pocketed.name).toMatch(/-pocketed\.3mf$/);
  expect(pocketed.bodies.map((body) => body.name)).toEqual(['Source', 'Face 1: Ruby', 'Face 1: Jade']);
  expect(pocketed.status).toContain('Face 1: Ruby and Face 1: Jade overlap');
  await harness.page.evaluate(() => window.inlayr.setRawExport(true));
  const raw = await exportFile();
  expect(raw.name).toMatch(/-inlay\.3mf$/);
  expect(raw.bodies.slice(1)).toEqual(pocketed.bodies.slice(1));
  expect(raw.status).toContain('Face 1: Ruby and Face 1: Jade overlap');
});

it('does not warn about the intentional intersection with the uncut raw model', async () => {
  await generate(twoGroupsSvg);
  await harness.page.evaluate(() => window.inlayr.setRawExport(true));
  const raw = await exportFile();
  expect(raw.status).toContain('no pockets cut');
  expect(raw.status).not.toMatch(/overlap/i);
  expect(raw.bodies.map((body) => body.name)).toEqual(['Source', 'Face 1: red', 'Face 1: green']);
});
