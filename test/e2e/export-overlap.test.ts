import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { parse3mf } from '../../src/core/threemf';
import { boxStl, twoGroupsSvg } from './fixtures';
import { startHarness, type Harness } from './harness';

let harness: Harness;
beforeEach(async () => { harness = await startHarness(); });
afterEach(async () => { await harness?.close(); });

const waitStatus = (text: string) => harness.page.locator('.sc-transient').filter({ hasText: text }).waitFor();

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
  const details = harness.page.locator('.sc-export-details');
  if (!await details.evaluate(el => el.hasAttribute('open'))) await details.locator('summary').click();
  await details.locator('p').waitFor();
  const bytes = await readFile(await file.path());
  const bodies = parse3mf(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  expect(harness.failures).toEqual([]);
  const status = await details.innerText();
  for (const body of bodies) {
    expect(status).toContain(body.color);
    expect(status).toContain(body.name);
  }
  return { name: file.suggestedFilename(), status, bodies };
}

it('names overlapping colours only at export and still downloads both bodies', async () => {
  await generate(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 6">
    <g id="Ruby"><rect width="8" height="6" fill="#ff0000"/></g>
    <g id="Jade"><rect x="4" width="8" height="6" fill="#00ff00"/></g>
  </svg>`);
  expect(await harness.text('#statusItems')).not.toMatch(/overlap/i);
  const pocketed = await exportFile();
  expect(pocketed.name).toMatch(/-pocketed\.3mf$/);
  expect(pocketed.bodies.map((body) => body.name)).toEqual(['Model', 'Face 1: Ruby', 'Face 1: Jade']);
  expect(pocketed.status).toContain('Face 1: Ruby and Face 1: Jade overlap');
  expect(await harness.page.isVisible('#holdHint')).toBe(false);
  await harness.page.mouse.move(20, 20);
  await harness.page.locator('#generate').focus();
  await harness.page.locator('.sc-transient').waitFor({ state: 'detached', timeout: 10_000 });
  expect(await harness.text('.sc-export-details')).toBe(pocketed.status);
  await harness.page.evaluate(() => window.inlayr.setRawExport(true));
  const raw = await exportFile();
  expect(raw.name).toMatch(/-inlay\.3mf$/);
  expect(raw.status).not.toContain(pocketed.name);
  expect(raw.bodies.slice(1)).toEqual(pocketed.bodies.slice(1));
  expect(raw.status).toContain('Face 1: Ruby and Face 1: Jade overlap');
});

it('shortens a long list of overlapping pairs with a count', async () => {
  const groups = ['A', 'B', 'C', 'D'].map((id, i) =>
    `<g id="${id}"><rect x="${i}" width="8" height="6" fill="#${['ff0000', '00ff00', '0000ff', 'ffff00'][i]}"/></g>`);
  await generate(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 11 6">${groups.join('')}</svg>`);
  const file = await exportFile();
  expect(file.bodies).toHaveLength(5);
  expect(file.status).toContain('Face 1: A and Face 1: B; Face 1: A and Face 1: C; Face 1: A and Face 1: D; ' +
    'Face 1: B and Face 1: C; Face 1: B and Face 1: D; and 1 more pair overlap. Check which colour prints in the shared areas.');
});

it('exports in drawing order after a colour split, a merge, a new group and undo', async () => {
  const { page } = harness;
  const order = async () => (await exportFile()).bodies.slice(1).map((body) => body.name.replace('Face 1: ', ''));
  const cards = () => page.locator('#groups .name').evaluateAll((all) => all.map((el) => (el as HTMLInputElement).value));
  const regenerate = async () => {
    await page.click('#generate');
    await page.waitForFunction(() => window.inlayr.viewMode() === 'result');
  };
  const create = async (name: string) => {
    const dialog = page.getByRole('dialog', { name: 'New group' });
    await dialog.getByLabel('Group name').fill(name);
    await dialog.getByRole('button', { name: 'Create group' }).click();
    await dialog.waitFor({ state: 'detached' });
  };
  // White on both sides of the dark disc in the drawing, and so in the file.
  await generate(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <g id="plate"><rect width="100" height="100" fill="#ffffff"/></g>
    <g id="disc"><circle cx="50" cy="50" r="45" fill="#111111"/></g>
    <g id="star"><rect x="30" y="30" width="40" height="40" fill="#ffffff"/></g>
  </svg>`);
  expect(await order()).toEqual(['plate', 'disc', 'star']);

  await page.check('input[name=scope][value=group]');
  const rows = page.locator('#groups fieldset.group');
  await rows.nth(1).locator('legend .count').click();
  await rows.nth(2).locator('legend .count').click({ modifiers: ['Shift'] });
  await page.click('#merge');
  await create('Badge');
  await expect.poll(cards).toEqual(['plate', 'Badge']);
  await regenerate();
  expect(await order()).toEqual(['plate', 'Badge']);

  await page.click('#undo');
  await expect.poll(cards).toEqual(['plate', 'disc', 'star']);
  if (await rows.first().locator('.fold').getAttribute('aria-expanded') !== 'true') await rows.first().locator('.fold').click();
  await rows.first().locator('.target').selectOption('__new');
  await create('Base');
  await expect.poll(cards).toEqual(['Base', 'disc', 'star']);
  await regenerate();
  expect(await order()).toEqual(['Base', 'disc', 'star']);

  await page.click('#byColor');
  await expect.poll(async () => (await cards()).length).toBe(2);
  await regenerate();
  expect((await exportFile()).bodies.slice(1).map((body) => body.color)).toEqual(['#ffffff', '#111111']);
}, 120_000);

it('does not warn about the intentional intersection with the uncut raw model', async () => {
  await generate(twoGroupsSvg);
  await harness.page.evaluate(() => window.inlayr.setRawExport(true));
  const raw = await exportFile();
  expect(raw.status).toContain('no pockets cut');
  expect(raw.status).not.toMatch(/overlap/i);
  expect(raw.bodies.map((body) => body.name)).toEqual(['Model', 'Face 1: red', 'Face 1: green']);
});
