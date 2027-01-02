import type { Artwork } from './svg-artwork.js';

/** Rows sampled across each object's own height: fewer in a large drawing, where errors average out. */
const MAX_ROWS = 64, MIN_ROWS = 8, TOTAL_ROWS = 20_000;

/**
 * Adds the filled [start, end, ...] spans of an object to `rows`, row `r` lying at
 * `bottom + (r + 0.5) * step`. Even-odd per region, as bodies are built, so holes stay
 * open; the spans of separate regions may overlap.
 */
function addSpans(object: Artwork, bottom: number, step: number, rows: number[][]): void {
  for (const region of object.regions) {
    const crossings: (number[] | undefined)[] = [];
    for (const ring of region) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, ay] = ring[j], [bx, by] = ring[i];
        const from = Math.max(0, Math.ceil((Math.min(ay, by) - bottom) / step - 0.5));
        const to = Math.min(rows.length, Math.ceil((Math.max(ay, by) - bottom) / step - 0.5));
        for (let r = from; r < to; r++) {
          (crossings[r] ??= []).push(ax + ((bottom + (r + 0.5) * step - ay) * (bx - ax)) / (by - ay));
        }
      }
    }
    crossings.forEach((at, r) => { for (const x of at!.sort((a, b) => a - b)) rows[r].push(x); });
  }
}

/** Length covered by a list of [start, end, ...] spans, counting overlaps once. */
function covered(spans: number[]): number {
  const order: number[] = [];
  for (let k = 0; k + 1 < spans.length; k += 2) order.push(k);
  order.sort((a, b) => spans[a] - spans[b]);
  let length = 0, reached = -Infinity;
  for (const k of order) {
    const end = spans[k + 1];
    if (end <= reached) continue;
    length += end - Math.max(reached, spans[k]);
    reached = end;
  }
  return length;
}

/**
 * The area of each object that later objects in the list leave uncovered. Sampled on rows
 * of its own, so a hairline is measured as finely as a plate, and without the boolean
 * kernel, which an opening project does not wait for.
 */
export function visibleAreas(objects: Artwork[]): number[] {
  const count = Math.round(Math.min(MAX_ROWS, Math.max(MIN_ROWS, TOTAL_ROWS / objects.length)));
  return objects.map((object, i) => {
    const { min, max } = object.bounds;
    const step = (max[1] - min[1]) / count;
    if (!(step > 0)) return 0;
    const above: number[][] = Array.from({ length: count }, () => []);
    for (let j = i + 1; j < objects.length; j++) {
      const { min: low, max: high } = objects[j].bounds;
      if (low[0] < max[0] && high[0] > min[0] && low[1] < max[1] && high[1] > min[1]) addSpans(objects[j], min[1], step, above);
    }
    const all = above.map((spans) => [...spans]);
    addSpans(object, min[1], step, all);
    return step * all.reduce((sum, spans, r) => sum + covered(spans) - covered(above[r]), 0);
  });
}
