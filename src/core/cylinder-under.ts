import type { ManifoldToplevel, Vec2 } from 'manifold-3d';
import type { CylinderWall } from './cylinder-wall';
import { AREA_TOLERANCE, foldBefore, foldX, shifts, wallUnder } from './cylinder-wrap';
import type { Own } from './cylinder-wrap';
import { depthMagnitude, sectionWithClearance } from './geometry';
import type { Artwork, Vec3 } from './geometry';

export interface WallFit {
  /** The part of the drawing past the wall, which the cut leaves out. */
  outside: Vec2[][];
  /** Depth lost, in millimetres, where the artwork comes out shallowest. */
  lost: number;
}

/** What wrapping would do to one artwork, without cutting anything. */
export function fitOnWall(m: ManifoldToplevel, wall: CylinderWall, art: Artwork): WallFit {
  const owned: { delete(): void }[] = [];
  const own: Own = (value) => { owned.push(value); return value; };
  try {
    const drawn = own(sectionWithClearance(m, art));
    if (drawn.isEmpty()) return { outside: [], lost: 0 };
    const box = drawn.bounds(), { area, near } = wallUnder(m, own, wall, box);
    // Nothing is cut off within the margin, so a drawing drawn flush with an edge is not outside.
    const outside = own(drawn.subtract(near)).area() > AREA_TOLERANCE ? own(drawn.subtract(area)).toPolygons() : [];
    // Folded along the part's own facets, the drawing lies on the skin.
    if (wall.exact) return { outside, lost: 0 };

    const facets: { ring: Vec2[]; plane: CylinderWall['planes'][number]; most: number }[] = [];
    wall.region.forEach((ring, i) => {
      const xs = ring.map(([x]) => x), ys = ring.map(([, y]) => y);
      if (Math.min(...ys) >= box.max[1] || Math.max(...ys) <= box.min[1]) return;
      const at = { min: [Math.min(...xs), 0], max: [Math.max(...xs), 0] } as typeof box;
      if (shifts(box, at, wall.period).length) facets.push({ ring, plane: wall.planes[i], most: deepest(wall, wall.planes[i], ring) });
    });
    // Deepest facet first, so only the few that could still matter are clipped.
    facets.sort((a, b) => b.most - a.most);
    let below = 0;
    for (const { ring, plane, most } of facets) {
      if (most <= below) break;
      const facet = own(new m.CrossSection([ring]));
      for (const x of shifts(box, facet.bounds(), wall.period)) {
        for (const part of own(own(drawn.translate([-x, 0])).intersect(facet)).toPolygons()) below = Math.max(below, deepest(wall, plane, part));
      }
    }
    // The skin lies below the drawing, so the layer at the top goes first.
    return { outside, lost: Math.min(Math.max(below - (art.offset ?? 0), 0), depthMagnitude(art)) };
  } finally {
    for (const value of owned) value.delete();
  }
}

/**
 * How far below the drawing's own surface a facet lies, at most, within `ring`.
 * That distance runs straight between fold lines, so corners and crossings do.
 */
function deepest(wall: CylinderWall, { normal, offset }: CylinderWall['planes'][number], ring: Vec2[]): number {
  let most = 0;
  const count = wall.folds.length - 1;
  const look = (x: number, y: number): void => {
    const i = foldBefore(wall, x), from = foldX(wall, i), k = i - Math.floor(i / count) * count;
    const a = wall.folds[k], b = wall.folds[k + 1], f = (x - from) / (b.x - a.x);
    const mixed = (p: Vec3, q: Vec3): number => normal.reduce((sum, n, c) => sum + n * (p[c] + (q[c] - p[c]) * f), 0);
    const up = normal[0] * wall.up[0] + normal[1] * wall.up[1] + normal[2] * wall.up[2];
    most = Math.max(most, (mixed(a.base, b.base) + up * y - offset) / mixed(a.lift, b.lift));
  };
  ring.forEach(([x, y], j) => {
    look(x, y);
    const [u, v] = ring[(j + 1) % ring.length], right = Math.max(x, u);
    for (let i = foldBefore(wall, Math.min(x, u)) + 1, at = foldX(wall, i); at < right; at = foldX(wall, ++i)) look(at, y + (v - y) * (at - x) / (u - x));
  });
  return most;
}
