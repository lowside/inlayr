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
for (const name of ['example.3mf', 'coupon.3mf']) {
  const bytes = await readFile(resolve(dir, name));
  const entries = unzipSync(bytes);
  const model = entries['3D/3dmodel.model'];
  if (!model) throw new Error(`${name}: missing 3D/3dmodel.model`);
  const xml = strFromU8(model);
  const objectCount = [...xml.matchAll(/<object(?:\s|>)/g)].length;
  const colors = [...xml.matchAll(/displaycolor="([^"]+)"/g)].map((match) => match[1].toUpperCase());
  const uniqueColorCount = new Set(colors).size;
  const expectedCount = name === 'example.3mf' ? 7 : 4;
  if (objectCount !== expectedCount || uniqueColorCount !== expectedCount) {
    throw new Error(`${name}: expected ${expectedCount} objects and ${expectedCount} unique colours, got ${objectCount} and ${uniqueColorCount}`);
  }
  console.log(JSON.stringify({ file: name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), objectCount, uniqueColorCount, colors }));
}
