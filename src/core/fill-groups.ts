import type { CrossSection, ManifoldToplevel, Rect, SimplePolygon } from 'manifold-3d';
import { manifoldKernel, sectionWithClearance } from './geometry';
import { createGroup, placeContour, type Group } from './groups';
import type { Artwork } from './svg-artwork';

/** Shapes drawn edge to edge can overlap by a rounding error: ignore under a thousandth of the smaller one. */
const MIN_SHARED = 1e-3;

/** More groups than this beyond one per colour, and the list is too long to work with (spec 0056). */
export const MAX_EXTRA_GROUPS = 8;

/**
 * Points of the outlines compared in one action, past which a drawing is too detailed to split (spec 0056).
 * Comparing takes about half a second per million. A count, not a time, so that a file groups the same everywhere.
 */
export const MAX_COMPARED_POINTS = 5_000_000;

/** Why groups were not split. */
export type Unsplit = 'too-many-groups' | 'too-detailed';

interface Footprint { section: CrossSection; box: Rect; area: number; points: number }

const apart = (a: Rect, b: Rect): boolean =>
  a.max[0] <= b.min[0] || b.max[0] <= a.min[0] || a.max[1] <= b.min[1] || b.max[1] <= a.min[1];

/**
 * False when no shape covers one of another colour, as in a picture traced with cut-out
 * colours. One pass over the drawing, however many boxes overlap in it. Can be true when
 * only several small overlaps add up to `MIN_SHARED` of a shape, never false when one does.
 */
function coloursOverlap(kernel: ManifoldToplevel, colours: Footprint[][]): boolean {
  const made: CrossSection[] = [];
  const keep = (section: CrossSection): CrossSection => { made.push(section); return section; };
  try {
    const rings: SimplePolygon[] = [];
    const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
    for (const shapes of colours) {
      const colour = keep(kernel.CrossSection.union(shapes.map(({ section }) => section)));
      if (colour.isEmpty()) continue;
      const box = colour.bounds();
      for (const axis of [0, 1]) {
        min[axis] = Math.min(min[axis], box.min[axis] - 1);
        max[axis] = Math.max(max[axis], box.max[axis] + 1);
      }
      for (const ring of colour.toPolygons()) rings.push(ring);
    }
    // Each colour winds once round what it fills. A clockwise box round them all takes one
    // off, so only what two colours fill stays positive.
    rings.push([[min[0], min[1]], [min[0], max[1]], [max[0], max[1]], [max[0], min[1]]]);
    const shared = keep(new kernel.CrossSection(rings));
    const pieces = shared.decompose().map((piece) => ({ box: keep(piece).bounds(), area: piece.area() }));
    // The boxes rule out nearly every shape of a cut-out picture, so few are cut.
    return colours.some((shapes) => shapes.some(({ section, box, area }) =>
      pieces.reduce((sum, piece) => (apart(box, piece.box) ? sum : sum + piece.area), 0) > MIN_SHARED * area
        && keep(section.intersect(shared)).area() > MIN_SHARED * area));
  } finally {
    for (const section of made) section.delete();
  }
}

/**
 * Splits groups so that whatever was drawn later prints on top (spec 0056).
 *
 * A group is one body and the later body wins, so white stripes under a blue corner and
 * white stars on it cannot share one. Each object joins the first group of its own that
 * comes after every differently coloured shape it covers, or starts a new group at the
 * end. The result stays in order of first shape, which `inDrawingOrder` keeps, and groups
 * that already print as drawn are returned as they are.
 *
 * Returns why not as soon as this takes more than `MAX_EXTRA_GROUPS` extra groups or
 * `MAX_COMPARED_POINTS`. Keep `groups` then, and say that shapes can be hidden. A drawing
 * in which no colours overlap has nothing to split, so neither limit applies to it.
 *
 * `groups` hold one placement each and are in order of first shape; `objects` is the
 * face's artwork as drawn. `compared` is the running total of points: pass the same one
 * to every call of one action.
 */
export function splitCovered(groups: Group[], objects: Artwork[], compared = { points: 0 }): Group[] | Unsplit {
  const kernel = manifoldKernel();
  const owner = new Map(groups.flatMap((group) => group.objects.map((object) => [object, group] as const)));
  const footprints = new Map<Artwork, Footprint>();
  const footprint = (object: Artwork): Footprint => {
    let known = footprints.get(object);
    if (!known) {
      const { placement, fillRule } = owner.get(object)!;
      const regions = object.regions.map((region) => region.map((ring) => placeContour(ring, placement)));
      const section = sectionWithClearance(kernel, { ...object, regions, fillRule });
      const points = object.regions.reduce((sum, region) => region.reduce((n, ring) => n + ring.length, sum), 0);
      footprints.set(object, known = { section, box: section.bounds(), area: section.area(), points });
    }
    return known;
  };
  // Comparing pairs finds an overlap early where there are many. After a tenth of the limit
  // without one, looking at the whole drawing at once is cheaper.
  const checkAt = Math.min(compared.points + MAX_COMPARED_POINTS / 10, MAX_COMPARED_POINTS);
  let overlap: boolean | undefined;
  const covers = (upper: Artwork, lower: Artwork): boolean => {
    const a = footprint(upper), b = footprint(lower);
    if (apart(a.box, b.box)) return false;
    compared.points += a.points + b.points;
    if (overlap === undefined && compared.points > checkAt) {
      const colours = new Map<string, Footprint[]>();
      for (const object of objects) {
        const { color } = owner.get(object)!;
        const list = colours.get(color);
        if (list) list.push(footprint(object)); else colours.set(color, [footprint(object)]);
      }
      overlap = coloursOverlap(kernel, [...colours.values()]);
    }
    // Either ends the search below, which then stops for good.
    if (overlap === false || compared.points > MAX_COMPARED_POINTS) return true;
    const shared = a.section.intersect(b.section);
    const area = shared.area();
    shared.delete();
    const covered = area > MIN_SHARED * Math.min(a.area, b.area);
    if (covered) overlap = true;
    return covered;
  };

  const parts: { of: Group; objects: Artwork[] }[] = [];
  let extra = 0;
  try {
    for (const object of objects) {
      const of = owner.get(object)!;
      const lowest = parts.findIndex((part) => part.of === of);
      let home: Artwork[] | undefined;
      for (let i = parts.length - 1; lowest >= 0 && i >= lowest; i--) {
        const part = parts[i];
        if (part.of === of) home = part.objects;
        else if (part.of.color !== of.color && part.objects.some((lower) => covers(object, lower))) break;
      }
      if (overlap === false) return groups;
      if (compared.points > MAX_COMPARED_POINTS) return 'too-detailed';
      if (home) { home.push(object); continue; }
      if (lowest >= 0 && ++extra > MAX_EXTRA_GROUPS) return 'too-many-groups';
      parts.push({ of, objects: [object] });
    }
  } finally {
    for (const { section } of footprints.values()) section.delete();
  }
  if (!extra) return groups;
  const seen = new Set<Group>();
  return parts.map(({ of, objects: members }) => {
    if (members.length === of.objects.length) return of;
    if (!seen.has(of)) { seen.add(of); return { ...of, objects: members }; }
    return { ...createGroup(of.name, members, of.color), visible: of.visible, placement: { ...of.placement } };
  });
}
