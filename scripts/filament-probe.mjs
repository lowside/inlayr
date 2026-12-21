// Spec 0009 AC10–11. Write only to a new temporary directory, never to a slicer.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import createManifold from 'manifold-3d';
import { runnerImport } from 'vite';

const { module: { writeFilament3mf } } = await runnerImport('./src/core/threemf.ts', { configFile: false });
const wasm = await createManifold();
wasm.setup();
const slots = [
  { name: 'Red', color: '#ff0000' },
  { name: 'Green', color: '#00ff00' },
  { name: 'Blue', color: '#0000ff' },
];
function block(name, slot, x, height) {
  const mesh = wasm.Manifold.cube([12, 12, height]).translate([x, 0, 0]).getMesh();
  return { name, slot, color: slots[slot - 1].color, mesh };
}
// Different heights identify the bodies even if an importer rearranges or renames them.
const bodies = [block('Source', 3, 0, 4), block('Medium green', 2, 16, 8), block('Tall red', 1, 32, 12)];
const directory = await mkdtemp(join(tmpdir(), 'inlayr-filaments-'));
for (const [file, probe] of [['01-objects', undefined], ['02-triangles', 'triangles'], ['03-extruders', 'extruders']]) {
  const { bytes } = writeFilament3mf(bodies, slots, probe);
  const path = join(directory, `${file}.3mf`);
  await writeFile(path, bytes);
  console.log(path);
}
