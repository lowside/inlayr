import type { CrossSection, Rect } from 'manifold-3d';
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
 * Splits groups so that whatever was drawn later prints on top (spec 0056).
 *
 * A group is one body and the later body wins, so white stripes under a blue corner and
 * white stars on it cannot share one. Each object joins the first group of its own that
 * comes after every differently coloured shape it covers, or starts a new group at the
 * end. The result stays in order of first shape, which `inDrawingOrder` keeps, and groups
 * that already print as drawn are returned as they are.
 *
 * Returns why not as soon as this takes more than `MAX_EXTRA_GROUPS` extra groups or
 * `MAX_COMPARED_POINTS`. Keep `groups` then, and say that shapes can be hidden.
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
  const covers = (upper: Artwork, lower: Artwork): boolean => {
    const a = footprint(upper), b = footprint(lower);
    if (apart(a.box, b.box)) return false;
    compared.points += a.points + b.points;
    // Ends the search below, which then stops for good.
    if (compared.points > MAX_COMPARED_POINTS) return true;
    const shared = a.section.intersect(b.section);
    const area = shared.area();
    shared.delete();
    return area > MIN_SHARED * Math.min(a.area, b.area);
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
