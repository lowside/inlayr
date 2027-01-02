// Writes the play-review seed fixtures to a directory so a walker can upload
// them with a real file chooser. The profile tells walkers to seed by setting
// files on #model and #svg; without this they have no files to set.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boxStl, twoGroupsSvg, oneGroupSvg } from '../test/e2e/fixtures.ts';

const out = process.argv[2] ?? '.tmp/play-seeds';
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'box.stl'), boxStl());
writeFileSync(join(out, 'two-groups.svg'), twoGroupsSvg);
writeFileSync(join(out, 'one-group.svg'), oneGroupSvg);

// A part with a round wall, so the `round-wall` scenario has something to click.
// A 24-sided prism: coarse enough that the wall is a few flat strips, which is
// what the app sees on a real exported cylinder. Built here because the e2e
// fixtures have no round part and the app cannot make one.
function prismStl(sides = 24, radius = 15, height = 30) {
  const tri = [];
  const ring = (y) =>
    Array.from({ length: sides }, (_, i) => {
      const a = (i / sides) * Math.PI * 2;
      return [Math.cos(a) * radius, y, Math.sin(a) * radius];
    });
  const bottom = ring(0), top = ring(height);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    tri.push([bottom[i], top[j], bottom[j]]);
    tri.push([bottom[i], top[i], top[j]]);
    tri.push([[0, 0, 0], bottom[i], bottom[j]]);
    tri.push([[0, height, 0], top[j], top[i]]);
  }
  const buf = Buffer.alloc(84 + tri.length * 50);
  buf.writeUInt32LE(tri.length, 80);
  let o = 84;
  for (const t of tri) {
    o += 12; // normal left zero: readers derive it from the winding
    for (const v of t) { for (const c of v) { buf.writeFloatLE(c, o); o += 4; } }
    o += 2;
  }
  return buf;
}
writeFileSync(join(out, 'round-wall.stl'), prismStl());
console.log(out);
