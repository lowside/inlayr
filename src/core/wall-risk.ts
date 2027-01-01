/** What can go wrong with artwork on a round wall, told before it is cut (spec 0047). */

import type { ManifoldToplevel, Vec2 } from 'manifold-3d';
import type { CylinderWall } from './cylinder-wall';
import { shifts } from './cylinder-wrap';
import { sectionWithClearance, throughPart, wallSamples } from './geometry';
import type { Artwork, Frame } from './geometry';
import type { MeshData } from './mesh';
import { along, onSurface, onWall } from './round-wall';
import type { MeasuredWall } from './round-wall';

export interface WrapRisk {
  /** Least material from the fitted cylinder to the far side of the part, in millimetres. */
  material: number;
  /** Most depth a pocket loses where the facets run inside that cylinder; 0 when that is too little to matter. */
  shallower: number;
}

/** What to know about artwork on a wall before it is cut. `art` is placed by `onWall`. */
export function wrapRisk(m: ManifoldToplevel, mesh: MeshData, { wall }: MeasuredWall, art: Artwork): WrapRisk {
  const section = sectionWithClearance(m, art), box = section.bounds();
  const turns = shiftsOnto(wall, [box.min[0], box.max[0]]);
  try {
    let material = Infinity;
    // Rays start outside the highest corner of the wall.
    const above = wall.tolerance + 1;
    for (const point of wallSamples(section.toPolygons())) {
      if (!turns.some((turn) => isInside(wall.region, [point[0] - turn, point[1]]))) continue;
      const { at, out } = onSurface(wall, point);
      const through = throughPart(mesh, along(at, out, above), [-out[0], -out[1], -out[2]]);
      if (through) material = Math.min(material, through.leaves - above);
    }
    const met = wall.sunken.find(({ facet }) => turns.some((turn) => {
      const x = facet.map((p) => p[0] + turn), y = facet.map((p) => p[1]);
      if (Math.max(...x) <= box.min[0] || Math.min(...x) >= box.max[0] || Math.max(...y) <= box.min[1] || Math.min(...y) >= box.max[1]) return false;
      const piece = new m.CrossSection([facet.map(([px, py]): Vec2 => [px + turn, py])]), shared = piece.intersect(section);
      piece.delete();
      const meets = shared.area() > 1e-6;
      shared.delete();
      return meets;
    }));
    return { material, shallower: met?.by ?? 0 };
  } finally {
    section.delete();
  }
}

/** True when any of the regions, placed on the flat face, reaches past the wall or into a hole in it. */
export function runsOffWall(m: ManifoldToplevel, { wall }: MeasuredWall, frame: Frame, regions: Vec2[][][]): boolean {
  const art = onWall({ name: '', color: '', contours: [], regions, fillRule: 'nonzero', direction: 'inward', depth: 0 }, frame, wall);
  let section = sectionWithClearance(m, art);
  const box = section.bounds(), support = m.CrossSection.nonZero(wall.region);
  for (const turn of shiftsOnto(wall, [box.min[0], box.max[0]])) {
    const placed = support.translate([turn, 0]), rest = section.subtract(placed);
    placed.delete(); section.delete();
    section = rest;
  }
  // As on a flat face, slivers where a letter touches the edge are not an overhang.
  const off = section.area() > 0.01;
  support.delete(); section.delete();
  return off;
}

/** Whole turns that bring the wall under a stretch of the drawing. */
function shiftsOnto(wall: CylinderWall, [left, right]: [number, number]): number[] {
  const xs = wall.region.flatMap((ring) => ring.map(([x]) => x));
  const low = xs.reduce((a, b) => Math.min(a, b), Infinity), high = xs.reduce((a, b) => Math.max(a, b), -Infinity);
  return shifts({ min: [left, 0], max: [right, 0] }, { min: [low, 0], max: [high, 0] }, wall.period);
}

/** True inside outlines wound counter-clockwise round the shape and clockwise round its holes. */
function isInside(rings: Vec2[][], [x, y]: Vec2): boolean {
  let winding = 0;
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j], [bx, by] = ring[i];
    if (ay <= y === by <= y) continue;
    if (ax + (y - ay) * (bx - ax) / (by - ay) > x) winding += by > ay ? 1 : -1;
  }
  return winding !== 0;
}
