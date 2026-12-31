// Slices the captured exports with OrcaSlicer and compares the plastic it lays
// down with test/slicer-gate/expected.json. OrcaSlicer exits 0 on broken files,
// so the volumes decide, and four bad files must fail the same comparison.
// See docs/slicer-compatibility.md.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const TOLERANCE = 0.01; // of each expected volume
const CENTRE = 100; // mm, the middle of the plate in machine.json
const MODEL = '3D/3dmodel.model';
const SETTINGS = fileURLToPath(new URL('../test/slicer-gate/', import.meta.url));
const EXPECTED = join(SETTINGS, 'expected.json');

const [dir, flag] = process.argv.slice(2);
const orca = process.env.ORCA_SLICER;
if (!dir || !orca || (flag !== undefined && flag !== '--record')) {
  console.error('Usage: ORCA_SLICER=/path/to/OrcaSlicer node scripts/slicer-gate.mjs CAPTURE_DIRECTORY [--record]');
  process.exit(2);
}

function replaceOnce(text, pattern, replacement) {
  if (text.split(pattern).length !== 2) throw new Error(`Expected exactly one ${pattern} in the export`);
  return text.replace(pattern, () => replacement);
}

/** Edits one body's `<object>` in the model part. */
function editBody(model, name, edit) {
  const object = model.match(/ *<object [\s\S]*?<\/object>\n/g)?.find((text) => text.includes(` name="${name}"`));
  if (!object) throw new Error(`The coupon has no body named ${name}`);
  return replaceOnce(model, object, edit(object));
}
const move = (axis, by) => (object) =>
  object.replace(new RegExp(`(<vertex [^>]*?\\b${axis}=")([^"]+)`, 'g'), (_, head, value) => head + (Number(value) + by));

const CONTROLS = {
  'broken mesh': (model) => editBody(model, 'Face 1: ring', (object) => {
    const triangles = object.match(/ *<triangle [^>]*>\n/g);
    return replaceOnce(object, triangles.join(''), triangles.slice(Math.ceil(triangles.length / 4)).join(''));
  }),
  'missing body': (model) => editBody(model, 'Face 1: ring base 1', () => ''),
  'shifted body': (model) => editBody(model, 'Face 1: ring', move('x', 1)),
  'overlapping body': (model) => editBody(model, 'Face 1: ring base 1', move('z', 0.4)),
};

/** The export as one object in mid-plate, with a filament per material. OrcaSlicer's
 * command line refuses the bodies as separate objects. Their meshes are untouched. */
function wrap(files, model) {
  const parts = [...model.matchAll(/<object id="(\d+)"[^>]* pindex="(\d+)"/g)];
  const components = parts.map(([, id]) => `<component objectid="${id}"/>`).join('');
  const wrapped = replaceOnce(model, '</resources>', `<object id="9999" type="model"><components>${components}</components></object></resources>`)
    .replace(/<build>[\s\S]*<\/build>/, `<build><item objectid="9999" transform="1 0 0 0 1 0 0 0 1 ${CENTRE} ${CENTRE} 0"/></build>`);
  const settings = parts.map(([, id, pindex]) =>
    `<part id="${id}" subtype="normal_part"><metadata key="extruder" value="${Number(pindex) + 1}"/></part>`).join('');
  return zipSync({
    ...files,
    '[Content_Types].xml': strToU8(replaceOnce(strFromU8(files['[Content_Types].xml']), '</Types>', '<Default Extension="config" ContentType="application/xml"/></Types>')),
    [MODEL]: strToU8(wrapped),
    'Metadata/model_settings.config': strToU8(`<config><object id="9999">${settings}</object></config>`),
  });
}

/** Volumes in mm³ by filament and by layer, or the reason there are none. */
function slice(files, model) {
  const work = mkdtempSync(join(tmpdir(), 'inlayr-slicer-gate-'));
  try {
    const input = join(work, 'input.3mf');
    writeFileSync(input, wrap(files, model));
    const filaments = model.match(/<base /g).map(() => join(SETTINGS, 'filament.json')).join(';');
    const run = spawnSync(orca, [
      '--datadir', join(work, 'data'), '--debug', '1',
      '--load-settings', `${join(SETTINGS, 'machine.json')};${join(SETTINGS, 'process.json')}`, '--load-filaments', filaments,
      '--arrange', '0', '--orient', '0', '--slice', '0', '--export-statistics', '--outputdir', work, input,
    // A home of its own keeps a local run away from the user's profiles.
    ], { encoding: 'utf8', timeout: 120_000, env: { ...process.env, HOME: work, CFFIXED_USER_HOME: work } });
    if (run.error) throw run.error;
    if (run.status !== 0) return { failure: `OrcaSlicer exited ${run.status ?? run.signal}: ${(run.stdout + run.stderr).trim().slice(-2000)}` };
    const { generator, summary, layers } = JSON.parse(readFileSync(join(work, 'plate_1.statistics.json'), 'utf8'));
    return {
      generator,
      filaments: Object.fromEntries(summary.filaments.map(({ id, model: { volume } }) => [id, volume])),
      layers: layers.map(({ volume }) => volume),
    };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

function differences(expected, actual) {
  if (actual.failure) return [actual.failure];
  const off = (a, b) => Math.abs(a - b) > TOLERANCE * a;
  const found = [];
  for (const id of new Set([...Object.keys(expected.filaments), ...Object.keys(actual.filaments)])) {
    const a = expected.filaments[id] ?? 0, b = actual.filaments[id] ?? 0;
    if (off(a, b)) found.push(`filament ${id}: expected ${a} mm³, got ${b}`);
  }
  if (expected.layers.length !== actual.layers.length) found.push(`expected ${expected.layers.length} layers, got ${actual.layers.length}`);
  const layers = expected.layers.flatMap((a, i) => i < actual.layers.length && off(a, actual.layers[i]) ? [i] : []);
  if (layers.length) {
    const [i] = layers;
    found.push(`${layers.length} layers differ, the first is layer ${i + 1}: expected ${expected.layers[i]} mm³, got ${actual.layers[i]}`);
  }
  return found;
}

const read = (name) => {
  const files = unzipSync(readFileSync(resolve(dir, `${name}.3mf`)));
  return { files, model: strFromU8(files[MODEL]) };
};
const coupon = read('coupon');
const exports = { example: read('example'), coupon };
const measured = Object.fromEntries(Object.entries(exports).map(([name, { files, model }]) => [name, slice(files, model)]));

if (flag === '--record') {
  const lines = Object.entries(measured).map(([name, result]) => {
    if (result.failure) throw new Error(`${name}: ${result.failure}`);
    const used = Object.values(result.filaments).filter((volume) => volume > 0).length;
    if (used !== exports[name].model.match(/<base /g).length) throw new Error(`${name}: a filament has no plastic`);
    return ` ${JSON.stringify(name)}: ${JSON.stringify(result)}`;
  });
  writeFileSync(EXPECTED, `{\n${lines.join(',\n')}\n}\n`);
  process.exit(0);
}

const expected = JSON.parse(readFileSync(EXPECTED, 'utf8'));
let failed = false;
const report = (ok, name, details) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${details.map((line) => `\n       ${line}`).join('')}`);
  if (ok) return;
  failed = true;
  if (process.env.GITHUB_ACTIONS) console.log(`::warning title=Slicer gate::${name}: ${details.join('; ').replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`);
};
for (const [name, result] of Object.entries(measured)) {
  const found = differences(expected[name], result);
  if (!result.failure && result.generator !== expected[name].generator) {
    found.unshift(`expected.json was recorded with ${expected[name].generator}, this is ${result.generator}`);
  }
  report(!found.length, name, found);
  console.log(`       measured ${JSON.stringify(result.filaments ?? {})}, ${result.layers?.length ?? 0} layers`);
}
for (const [name, damage] of Object.entries(CONTROLS)) {
  const found = differences(expected.coupon, slice(coupon.files, damage(coupon.model)));
  report(found.length > 0, `control: ${name}`, found.length ? found : ['the comparison did not notice it']);
}
if (failed) process.exit(1);
