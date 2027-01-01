// Slices the captured exports with OrcaSlicer and compares the plastic it lays
// down with test/slicer-gate/expected.json. OrcaSlicer exits 0 on broken files,
// so the volumes decide, and four bad files must fail the same comparison.
// It also checks which filament each part of the untouched exports gets.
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
  const groups = [...model.matchAll(/<m:colorgroup id="(\d+)"/g)].map(([, id]) => id);
  const parts = [...model.matchAll(/<object id="(\d+)"[^>]* pid="(\d+)"/g)];
  const components = parts.map(([, id]) => `<component objectid="${id}"/>`).join('');
  const wrapped = replaceOnce(model, '</resources>', `<object id="9999" type="model"><components>${components}</components></object></resources>`)
    .replace(/<build>[\s\S]*<\/build>/, `<build><item objectid="9999" transform="1 0 0 0 1 0 0 0 1 ${CENTRE} ${CENTRE} 0"/></build>`);
  const settings = parts.map(([, id, pid]) =>
    `<part id="${id}" subtype="normal_part"><metadata key="extruder" value="${groups.indexOf(pid) + 1}"/></part>`).join('');
  return zipSync({
    ...files,
    '[Content_Types].xml': strToU8(replaceOnce(strFromU8(files['[Content_Types].xml']), '</Types>', '<Default Extension="config" ContentType="application/xml"/></Types>')),
    [MODEL]: strToU8(wrapped),
    'Metadata/model_settings.config': strToU8(`<config><object id="9999">${settings}</object></config>`),
  });
}

/** Runs OrcaSlicer on one 3MF and reads its result, or returns the reason there is none. */
function runOrca(bytes, count, action, result) {
  const work = mkdtempSync(join(tmpdir(), 'inlayr-slicer-gate-'));
  try {
    const input = join(work, 'input.3mf');
    writeFileSync(input, bytes);
    const filaments = Array(count).fill(join(SETTINGS, 'filament.json')).join(';');
    const run = spawnSync(orca, [
      '--datadir', join(work, 'data'), '--debug', '1',
      '--load-settings', `${join(SETTINGS, 'machine.json')};${join(SETTINGS, 'process.json')}`, '--load-filaments', filaments,
      '--arrange', '0', '--orient', '0', ...action, '--outputdir', work, input,
    // A home of its own keeps a local run away from the user's profiles.
    ], { encoding: 'utf8', timeout: 120_000, env: { ...process.env, HOME: work, CFFIXED_USER_HOME: work } });
    if (run.error) throw run.error;
    if (run.status !== 0) return { failure: `OrcaSlicer exited ${run.status ?? run.signal}: ${(run.stdout + run.stderr).trim().slice(-2000)}` };
    return result(work);
  } finally { rmSync(work, { recursive: true, force: true }); }
}

/** Volumes in mm³ by filament and by layer. */
const slice = (files, model) => runOrca(wrap(files, model), model.match(/<m:colorgroup /g).length, ['--slice', '0', '--export-statistics'], (work) => {
  const { generator, summary, layers } = JSON.parse(readFileSync(join(work, 'plate_1.statistics.json'), 'utf8'));
  return {
    generator,
    filaments: Object.fromEntries(summary.filaments.map(({ id, model: { volume } }) => [id, volume])),
    layers: layers.map(({ volume }) => volume),
  };
});

/** Part name → filament number, as the file means it: its colour, and the slot number in
 * that material's name. The captures have no two filaments of one colour. */
function meantFilaments(model) {
  const slots = Object.fromEntries([...model.matchAll(/<base name="Filament (\d+) [^"]*" displaycolor="([^"]+)"/g)].map(([, slot, color]) => [color, slot]));
  const colors = Object.fromEntries([...model.matchAll(/<m:colorgroup id="(\d+)">\s*<m:color color="([^"]+)"/g)].map(([, id, color]) => [id, color]));
  return Object.fromEntries([...model.matchAll(/<object [^>]*name="([^"]*)" pid="(\d+)"/g)].map(([, name, pid]) => [name, slots[colors[pid]]]));
}

/** Part name → filament number, as OrcaSlicer's own project says after loading the export. */
const loadedFilaments = (files, model) => runOrca(zipSync({ ...files, [MODEL]: strToU8(model) }), model.match(/<base /g).length, ['--export-3mf', 'loaded.3mf'], (work) => {
  const config = strFromU8(unzipSync(readFileSync(join(work, 'loaded.3mf')))['Metadata/model_settings.config']);
  return Object.fromEntries([...config.matchAll(/<object [^>]*>\s*<metadata key="name" value="([^"]*)"\/>\s*<metadata key="extruder" value="(\d+)"\/>/g)].map(([, name, filament]) => [name, filament]));
});

function misassigned(meant, loaded) {
  if (loaded.failure) return [loaded.failure];
  return Object.entries(meant).flatMap(([name, filament]) =>
    loaded[name] === filament ? [] : [`${name}: expected filament ${filament}, got ${loaded[name]}`]);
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
for (const [name, { files, model }] of Object.entries({ ...exports, 'example-4-slots': read('example-4-slots'), hollow: read('hollow') })) {
  const loaded = loadedFilaments(files, model);
  const found = misassigned(meantFilaments(model), loaded);
  report(!found.length, `filaments: ${name}`, found.length ? found : [JSON.stringify(loaded)]);
}
{
  // Base materials alone, as exports had before issue 158.
  const plain = coupon.model.replace(/ *<m:colorgroup[\s\S]*?<\/m:colorgroup>\n/g, '').replace(/ pid="\d+"/g, ' pid="1"');
  const found = misassigned(meantFilaments(coupon.model), loadedFilaments(coupon.files, plain));
  report(found.length > 0, 'control: no colour groups', found.length ? found : ['the comparison did not notice it']);
}
if (failed) process.exit(1);
