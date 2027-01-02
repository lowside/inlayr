// Inventory the exact captured downloads; this does not measure slicer behavior.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';

const dir = process.argv[2];
if (!dir || process.argv.length !== 3) {
  console.error('Usage: node scripts/slicer-fixtures.mjs OUTPUT_DIRECTORY');
  process.exit(2);
}
// Objects and distinct colours each capture must hold.
const EXPECTED = {
  'example.3mf': [7, 7],
  'example-4-slots.3mf': [7, 4],
  'coupon.3mf': [4, 4],
  'hollow.3mf': [3, 3],
};
for (const [name, [expectedObjects, expectedColors]] of Object.entries(EXPECTED)) {
  const bytes = await readFile(resolve(dir, name));
  const entries = unzipSync(bytes);
  const model = entries['3D/3dmodel.model'];
  if (!model) throw new Error(`${name}: missing 3D/3dmodel.model`);
  const xml = strFromU8(model);
  const objectCount = [...xml.matchAll(/<object(?:\s|>)/g)].length;
  const colors = [...xml.matchAll(/displaycolor="([^"]+)"/g)].map((match) => match[1].toUpperCase());
  const uniqueColorCount = new Set(colors).size;
  if (objectCount !== expectedObjects || uniqueColorCount !== expectedColors) {
    throw new Error(`${name}: expected ${expectedObjects} objects and ${expectedColors} unique colours, got ${objectCount} and ${uniqueColorCount}`);
  }
  console.log(JSON.stringify({ file: name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), objectCount, uniqueColorCount, colors }));
}
