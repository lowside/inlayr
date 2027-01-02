/**
 * Saved drawings whose older reading differs from the file (spec 0048). They keep that
 * reading until the maker corrects them.
 */

import type { Vec2 } from 'manifold-3d';
import { manifoldKernel } from './geometry.js';
import { newReading, parseArtwork } from './svg-artwork.js';
import type { Artwork, ParseOptions } from './svg-artwork.js';
import type { FaceArtwork, FaceWork } from './workspace.js';

export interface MisreadDrawing {
  name: string;
  text: string;
  /** The faces it is wrong on. */
  faces: FaceWork[];
  /** Ids as `#id`, unnamed shapes as in the new reading, such as "polygon 2". */
  shapes: string[];
}

/** Difference in covered area below which two outlines are the same but for rounding. */
const SAME = 1e-3;

/** What was found per text, then per reading and stroke mode, kept for the texts of the last call. */
let compared = new Map<string, Map<string, string[]>>();

/** Every drawing on an older reading that new files no longer get and that changed something. */
export function misreadDrawings(faces: FaceWork[], options: ParseOptions = {}): MisreadDrawing[] {
  const seen = new Map<string, Map<string, string[]>>();
  const found: MisreadDrawing[] = [];
  for (const face of faces) {
    for (const entry of face.artworks) {
      if (entry.parser >= newReading()) continue;
      const { name, text } = entry;
      const readings = seen.get(text) ?? compared.get(text) ?? new Map<string, string[]>();
      seen.set(text, readings);
      const key = `${entry.parser} ${newReading()} ${entry.strokeMode}`;
      const shapes = readings.get(key) ?? wrongShapes(entry, options);
      readings.set(key, shapes);
      if (!shapes.length) continue;
      const misread = found.find((other) => other.name === name && other.text === text);
      if (!misread) found.push({ name, text, faces: [face], shapes: [...shapes] });
      else {
        if (!misread.faces.includes(face)) misread.faces.push(face);
        misread.shapes.push(...shapes.filter((shape) => !misread.shapes.includes(shape)));
      }
    }
  }
  compared = seen;
  return found;
}

function wrongShapes({ text, strokeMode, parser }: FaceArtwork, options: ParseOptions): string[] {
  const read = (reading: number) => new Map(
    parseArtwork(text, { ...options, strokeMode, parser: reading, evenCurves: true }).objects.map((object) => [object.shape!, object]),
  );
  const was = read(parser), now = read(newReading());
  return [...new Set([...was.keys(), ...now.keys()])].sort((a, b) => a - b).flatMap((shape) => {
    const before = was.get(shape), after = now.get(shape);
    if (before && after && before.color === after.color && sameOutline(before, after)) return [];
    const { name } = (after ?? before)!;
    // A shape without an id is named by its tag and a number, which no id can hold: ids have no spaces.
    return /^\w+ \d+$/.test(name) ? name : `#${name}`;
  });
}

function sameOutline(a: Artwork, b: Artwork): boolean {
  const identical = a.contours.length === b.contours.length && a.contours.every((ring, i) =>
    ring.length === b.contours[i].length && ring.every(([x, y], j) => x === b.contours[i][j][0] && y === b.contours[i][j][1]));
  if (identical) return true;
  const { CrossSection } = manifoldKernel();
  const covered = (object: Artwork) => {
    const regions = (object.regions ?? [object.contours]).map((rings: Vec2[][]) => CrossSection.evenOdd(rings));
    const section = CrossSection.union(regions);
    for (const region of regions) region.delete();
    return section;
  };
  const was = covered(a), now = covered(b);
  const wasOnly = was.subtract(now), nowOnly = now.subtract(was);
  const same = wasOnly.area() + nowOnly.area() <= SAME * Math.max(was.area(), now.area());
  for (const section of [was, now, wasOnly, nowOnly]) section.delete();
  return same;
}
