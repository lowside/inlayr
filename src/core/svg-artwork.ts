/**
 * SVG parsing into flat, group-aware artwork.
 *
 * Geometry comes from three's SVGLoader (transforms, viewBox, CSS rules and
 * holes already resolved) while group identity comes from the real document
 * tree, so nested `<g>` elements and fills are tracked per object.
 *
 * DOM-free: pass the `DOMParser` when running outside a browser.
 */

import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { Color, Vector2 } from 'three';
import type { ShapePath, Shape } from 'three';
import type { StrokeStyle } from 'three/examples/jsm/loaders/SVGLoader.js';
import type { Vec2 } from 'manifold-3d';
import { ImportNotes } from './import-notes.js';
import type { ImportNote, PathStyle } from './import-notes.js';
import { viewBoxTransform } from './svg-viewport.js';

/**
 * How an SVG is read. A project finds group members by object index, so a change
 * in which objects an SVG yields needs a new number, and older files keep theirs.
 *
 * 2: straight and single-elbow strokes import (spec 0039 Part 1).
 * 1: those strokes were dropped.
 */
export const ARTWORK_PARSER = 2;

export interface Bounds2 { min: Vec2; max: Vec2 }

export interface Artwork {
  name: string;
  color: string;
  /** Every contour of the object, outer and holes together. */
  contours: Vec2[][];
  /** Contours per drawable path; overlapping paths union instead of cancelling. */
  regions: Vec2[][][];
  fillRule: 'evenodd' | 'nonzero';
  direction: 'inward' | 'outward';
  depth: number;
  /** Innermost `<g>` group name, or null for top-level objects. */
  group: string | null;
  bounds: Bounds2;
  /** Outline width in SVG units when the object came from a stroke, not a fill. */
  strokeWidth?: number;
}

/** Mapped-space rectangle of the SVG viewport, so off-canvas content is detectable. */
export interface Rect { min: Vec2; max: Vec2 }

export interface ImportedGroup {
  /** `<g>` id, or `Group N` for unnamed groups. */
  name: string;
  /** Drawable element ids (or tags) owned by this group; nearest group wins. */
  elements: string[];
  /** Every object in this group lies outside the viewport, so nothing renders it. */
  offCanvas: boolean;
  /** Bounds in mapped space, for aligning off-canvas layers onto the artwork. */
  bounds?: Bounds2;
}

export interface ParsedArtwork {
  /** Top-level drawable objects, document order. */
  objects: Artwork[];
  /** Groups from `<g>` elements with drawable content, document order. */
  groups: ImportedGroup[];
  /** What came in differently from the drawing, one note per code (spec 0039). */
  notes: ImportNote[];
  /** Distinct elements that have a note. */
  affected: number;
  /** Paths drawn only with a stroke, whose mode the UI can switch. */
  strokeObjects: number;
  /** Groups whose artwork lies wholly outside the viewport: invisible when rendered. */
  offCanvasGroups: string[];
  /** Mapped-space rectangle of the SVG viewport. */
  viewport: Rect;
}

/**
 * How a path with `fill="none"` and a stroke is turned into a body.
 *
 * `fill` (default) treats the path as a region and ignores the stroke: for
 * inlays the artwork is the area to be inlaid, and a stroked line drawing is
 * really its filled silhouette. `stroke` bakes the stroke width into an outline
 * instead, which is faithful to the file but leaves only hairlines.
 */
export type StrokeMode = 'fill' | 'stroke';

export interface ParseOptions {
  /** Required outside a browser (tests); defaults to the global DOMParser. */
  DOMParser?: typeof globalThis.DOMParser;
  /** Stroke-only paths: fill their silhouette (default) or extrude the outline. */
  strokeMode?: StrokeMode;
  /** Reading to use; defaults to `ARTWORK_PARSER`. Saved projects pin theirs. */
  parser?: number;
}

/** Tags SVGLoader can turn into filled shapes. */
const DRAWABLE = ['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line', 'use'];

/** Tags a straight stroke can come from; a flat rect or circle is not drawn at all. */
const LINES = ['path', 'line', 'polyline', 'polygon'];

const tagOf = (node: Element): string => node.localName.toLowerCase();

/**
 * Douglas-Peucker simplification of a polyline.
 *
 * Stroke tessellation emits roughly a triangle per input point, so a detailed
 * line drawing produces hundreds of thousands of them. Dropping points that stay
 * within `tolerance` of the chord is invisible at artwork scale and keeps the
 * outline cheap enough to extrude per drag frame.
 */
function simplify(points: Vector2[], tolerance: number): Vector2[] {
  if (points.length < 3 || tolerance <= 0) return points;
  const first = points[0], last = points[points.length - 1];
  const dx = last.x - first.x, dy = last.y - first.y;
  const length = Math.hypot(dx, dy);
  let index = 0, max = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const distance = length
      ? Math.abs(dy * points[i].x - dx * points[i].y + last.x * first.y - last.y * first.x) / length
      : Math.hypot(points[i].x - first.x, points[i].y - first.y);
    if (distance > max) { max = distance; index = i; }
  }
  if (max <= tolerance) return [first, last];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}

/** Tolerance in SVG units for stroke outlines: far below one printed millimetre. */
const STROKE_TOLERANCE = 0.1;

/**
 * Outline of one stroked path, so stroke-only artwork (a line drawing with
 * `fill="none"`) becomes a real region instead of a hairline extrusion.
 *
 * three's tessellator emits the stroke as a quad strip: vertices 0, 3, 6, ... walk
 * one edge of the outline and 1, 4, 7, ... walk the other. Walking both edges and
 * joining them gives a single closed ring per subpath, which keeps the ring count
 * equal to the number of strokes instead of the number of triangles. Joins, caps
 * and miter limits still match the way the SVG renders.
 *
 * A straight or single-elbow segment is too short for that walk. With `straight`,
 * such a subpath takes its ring from the boundary of the triangles instead, and is
 * listed there too.
 */
function strokeOutlines(path: ShapePath, strokeWidth: number, straight?: Vector2[][]): Vector2[][] {
  const pathStyle = (path.userData?.style ?? {}) as Partial<StrokeStyle> & { stroke?: string };
  const style: StrokeStyle = {
    strokeColor: pathStyle.strokeColor ?? pathStyle.stroke ?? '#000000',
    strokeWidth,
    strokeLineJoin: pathStyle.strokeLineJoin ?? 'miter',
    strokeLineCap: pathStyle.strokeLineCap ?? 'butt',
    strokeMiterLimit: pathStyle.strokeMiterLimit ?? 4,
  };
  const outlines: Vector2[][] = [];
  const same = (a: Vector2, x: number, y: number) => Math.abs(a.x - x) < 1e-6 && Math.abs(a.y - y) < 1e-6;
  for (const subPath of path.subPaths) {
    const points = simplify(subPath.getPoints(), STROKE_TOLERANCE);
    if (points.length < 2) continue;
    const geometry = SVGLoader.pointsToStroke(points, style, 8, 1e-4);
    if (!geometry) continue;
    const position = geometry.getAttribute('position');
    const left: Vector2[] = [], right: Vector2[] = [];
    for (let i = 0; i + 1 < position.count; i += 3) {
      const x = position.getX(i), y = position.getY(i);
      if (!left.length || !same(left[left.length - 1], x, y)) left.push(new Vector2(x, y));
      const rx = position.getX(i + 1), ry = position.getY(i + 1);
      if (!right.length || !same(right[right.length - 1], rx, ry)) right.push(new Vector2(rx, ry));
    }
    geometry.dispose();
    if (left.length >= 3 && right.length >= 3) {
      outlines.push([...left, ...right.reverse()]);
    } else if (straight) {
      const rings = boundaryRings(position);
      straight.push(...rings);
      outlines.push(...rings);
    }
  }
  return outlines;
}

/**
 * Closed loops around a triangle list: the edges no neighbouring triangle shares.
 *
 * The tessellator winds every triangle the same way, so a shared edge appears once
 * in each direction and cancels. Repeats collapse, so a line drawn there and back
 * keeps one outline.
 */
function boundaryRings(position: { count: number; getX(i: number): number; getY(i: number): number }): Vector2[][] {
  const key = (i: number) => `${position.getX(i)},${position.getY(i)}`;
  const next = new Map<string, Map<string, number>>();
  for (let i = 0; i < position.count; i += 3) {
    for (let k = 0; k < 3; k++) {
      const from = i + k, to = i + (k + 1) % 3;
      const a = key(from), b = key(to);
      if (a === b || next.get(b)?.delete(a)) continue;
      const edges = next.get(a) ?? new Map<string, number>();
      next.set(a, edges.set(b, from));
    }
  }
  const rings: Vector2[][] = [];
  for (const start of next.keys()) {
    const ring: Vector2[] = [];
    let at = start;
    for (let edges = next.get(at); edges?.size; edges = next.get(at)) {
      const [to, index] = edges.entries().next().value!;
      edges.delete(to);
      ring.push(new Vector2(position.getX(index), position.getY(index)));
      at = to;
      if (at === start) break;
    }
    if (at === start && ring.length >= 3) rings.push(ring);
  }
  return rings;
}

/** False for a line's own path, whose fill encloses nothing beyond rounding. */
function enclosesArea(contours: Vec2[][]): boolean {
  const { min, max } = contourBounds(contours);
  const extent = Math.max(max[0] - min[0], max[1] - min[1]);
  return contours.some((ring) => {
    let area = 0;
    for (let i = 1; i + 1 < ring.length; i++) {
      area += (ring[i][0] - ring[0][0]) * (ring[i + 1][1] - ring[0][1]) - (ring[i + 1][0] - ring[0][0]) * (ring[i][1] - ring[0][1]);
    }
    return Math.abs(area) > extent * extent * 1e-9;
  });
}

/** Axis-aligned bounds of every point in a set of contours. */
export function contourBounds(contours: Vec2[][]): Bounds2 {
  const bounds: Bounds2 = { min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
  for (const ring of contours) {
    for (const [x, y] of ring) {
      if (x < bounds.min[0]) bounds.min[0] = x;
      if (y < bounds.min[1]) bounds.min[1] = y;
      if (x > bounds.max[0]) bounds.max[0] = x;
      if (y > bounds.max[1]) bounds.max[1] = y;
    }
  }
  return bounds;
}

/** `#rrggbb` for any CSS colour three understands; null when it does not parse. */
function colorOf(value: string): string | null {
  try {
    return `#${new Color(value).getHexString()}`;
  } catch {
    return null;
  }
}

export function parseArtwork(text: string, options: ParseOptions = {}): ParsedArtwork {
  const Parser = options.DOMParser ?? globalThis.DOMParser;
  if (!Parser) throw new Error('No DOMParser available to read SVG');
  // SVGLoader reaches for the global parser directly, so hand it ours in tests.
  if (!globalThis.DOMParser) globalThis.DOMParser = Parser;
  const xml = new Parser().parseFromString(text, 'image/svg+xml');
  if (xml.querySelector('parsererror')) throw new Error('Invalid SVG');
  const root = xml.documentElement;
  if (tagOf(root) !== 'svg') throw new Error('Not an SVG document');

  const viewport = viewBoxTransform(
    root.getAttribute('viewBox'),
    root.getAttribute('width'),
    root.getAttribute('height'),
    root.getAttribute('preserveAspectRatio'),
  );
  // The viewBox in SVG user units, before the viewport transform. Content outside
  // it is painted nowhere, which is how browser renderers behave too.
  const viewBoxNumbers = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
  const viewBoxRect = viewBoxNumbers.length === 4 && viewBoxNumbers.every(Number.isFinite)
    ? { min: [viewBoxNumbers[0], viewBoxNumbers[1]] as Vec2, max: [viewBoxNumbers[0] + viewBoxNumbers[2], viewBoxNumbers[1] + viewBoxNumbers[3]] as Vec2 }
    : null;

  const map = (p: { x: number; y: number }): Vec2 => [
    viewport.x + p.x * viewport.sx,
    -(viewport.y + p.y * viewport.sy),
  ];

  // SVGLoader reparses the document, so element identity cannot be compared
  // across the two trees: both sides derive the same structural key instead
  // (`g[1]/rect[2]`), and a drawable inherits the key of its innermost <g>.
  const groups: ImportedGroup[] = [];
  const groupsByKey = new Map<string, ImportedGroup>();
  const groupNodes = new Map<ImportedGroup, Element>();
  const keyOf = (node: Element): string => {
    const steps: string[] = [];
    for (let n: Element | null = node; n && n !== root; n = n.parentElement) {
      const parent = n.parentElement;
      if (!parent) break;
      steps.unshift(`${tagOf(n)}[${Array.prototype.indexOf.call(parent.children, n)}]`);
    }
    return steps.join('/');
  };
  let unnamed = 0;
  const walk = (node: Element, scope: ImportedGroup | null) => {
    for (const child of Array.from(node.children)) {
      const tag = tagOf(child);
      let inner = scope;
      if (tag === 'g') {
        inner = { name: child.id || `Group ${++unnamed}`, elements: [], offCanvas: false };
        groups.push(inner);
        groupsByKey.set(keyOf(child), inner);
        groupNodes.set(inner, child);
      }
      if (DRAWABLE.includes(tag) && inner) inner.elements.push(child.id || tag);
      walk(child, inner);
    }
  };
  walk(root, null);

  const objects: Artwork[] = [];
  const usedNames = new Map<string, number>();
  // Unnamed drawables are labelled by tag, numbered per tag so rows stay distinct.
  const uniqueName = (tag: string): string => {
    const count = (usedNames.get(tag) ?? 0) + 1;
    usedNames.set(tag, count);
    return `${tag} ${count}`;
  };

  const strokeMode = options.strokeMode ?? 'fill';
  const importsStraight = (options.parser ?? ARTWORK_PARSER) >= 2;
  let strokeObjects = 0;

  const loaded = new SVGLoader().parse(text);
  const notes = new ImportNotes(loaded.xml as unknown as Element);
  for (const [index, path] of (loaded.paths as ShapePath[]).entries()) {
    const node = path.userData?.node as Element | undefined;
    if (!node) continue;
    const style = path.userData?.style as PathStyle | undefined;
    const stroked = style?.stroke !== undefined && style.stroke !== 'none';
    const filled = (style?.fill ?? 'none') !== 'none';
    const strokeWidth = typeof style?.strokeWidth === 'number' && style.strokeWidth > 0 ? style.strokeWidth : 1;
    const contours: Vec2[][] = [];
    // Filling an open path is meaningless: the fill rule closes it with a chord,
    // which turns a line drawing into a solid slab. Those always become outlines.
    const closed = path.subPaths.every((subPath) => {
      const points = subPath.getPoints();
      if (points.length < 2) return false;
      const first = points[0], last = points[points.length - 1];
      return Math.hypot(first.x - last.x, first.y - last.y) < 1e-6;
    });
    let outlines = !filled && stroked && (strokeMode === 'stroke' || !closed);
    // A zero-width stroke is invisible, so it gains no body here.
    const straight: Vector2[][] | undefined =
      importsStraight && stroked && style.strokeWidth !== 0 && LINES.includes(tagOf(node)) ? [] : undefined;
    // Straight rings can cross the others in the path; each needs its own region.
    const regions: Vec2[][][] = [];
    const outline = () => {
      const crossing: Vec2[][] = [], main: Vec2[][] = [];
      for (const ring of strokeOutlines(path, strokeWidth, straight)) {
        (straight?.includes(ring) ? crossing : main).push(ring.map(map));
      }
      if (main.length) regions.push(main);
      regions.push(...crossing.map((ring) => [ring]));
      return [...main, ...crossing];
    };
    if (outlines) {
      // Faithful outline: bake the stroke width in, since extruding the bare
      // path would only give hairlines.
      contours.push(...outline());
    } else {
      // Region geometry. A stroke-only path yields its silhouette, which is what
      // an inlay needs; the stroke itself contributes no area.
      for (const shape of path.toShapes() as Shape[]) {
        const points = shape.extractPoints(24);
        contours.push(points.shape.map(map));
        for (const hole of points.holes) contours.push(hole.map(map));
      }
      // A line has nothing to fill, so what the drawing shows is its stroke.
      if (straight && !enclosesArea(contours)) {
        const rings = outline();
        if (rings.length) { contours.splice(0, Infinity, ...rings); outlines = true; }
      }
      if (!outlines) regions.push(contours);
    }
    if (!filled && stroked) strokeObjects++;
    if (!contours.length) {
      notes.dropped(index, stroked && LINES.includes(tagOf(node)));
      continue;
    }
    const name = node.id || uniqueName(tagOf(node));
    // A stroke-only path has no fill colour; SVGLoader reports white. Use the
    // stroke's own colour so the outline keeps the artist's palette.
    const strokeColor = (!filled || outlines) && stroked && style.stroke ? colorOf(style.stroke) : null;
    const color = strokeColor ?? `#${path.color.getHexString()}`;
    notes.imported(index, style ?? {}, outlines, color);
    const bounds = contourBounds(contours);
    // Innermost <g> ancestor of the drawable, matched by structural key.
    let scope: string | null = null;
    for (let p = node.parentElement; p; p = p.parentElement) {
      const group = groupsByKey.get(keyOf(p));
      if (group) { scope = group.name; break; }
    }
    objects.push({
      name,
      color,
      strokeWidth: outlines ? strokeWidth : undefined,
      contours,
      regions,
      fillRule: 'evenodd',
      direction: 'outward',
      depth: -0.5,
      group: scope,
      bounds,
    });
  }

  // A group whose artwork sits entirely outside the viewport never renders in a
  // browser; such files (common from drawing apps that park colour layers beside
  // the artboard) would otherwise export bodies nobody can see.
  const source = viewBoxRect ?? { min: [0, 0] as Vec2, max: [Infinity, Infinity] as Vec2 };
  const viewportBox: Rect = {
    min: [viewport.x + source.min[0] * viewport.sx, -(viewport.y + source.max[1] * viewport.sy)],
    max: [viewport.x + source.max[0] * viewport.sx, -(viewport.y + source.min[1] * viewport.sy)],
  };
  const groupBounds = new Map<string, Bounds2>();
  for (const object of objects) {
    if (!object.group) continue;
    const current = groupBounds.get(object.group);
    if (!current) {
      groupBounds.set(object.group, { min: [...object.bounds.min] as Vec2, max: [...object.bounds.max] as Vec2 });
      continue;
    }
    for (let k = 0; k < 2; k++) {
      current.min[k] = Math.min(current.min[k], object.bounds.min[k]);
      current.max[k] = Math.max(current.max[k], object.bounds.max[k]);
    }
  }
  for (const group of groups) {
    const bounds = groupBounds.get(group.name);
    group.offCanvas = bounds !== undefined && (
      bounds.max[0] < viewportBox.min[0] || bounds.min[0] > viewportBox.max[0] ||
      bounds.max[1] < viewportBox.min[1] || bounds.min[1] > viewportBox.max[1]
    );
  }

  for (const group of groups) group.bounds = groupBounds.get(group.name);
  const parked = groups.filter((g) => g.offCanvas && g.elements.length > 0);
  const offCanvasGroups = parked.map((g) => g.name);
  // Groups are aligned onto the artwork on the artboard; without any, nothing moves.
  if (objects.some((object) => !object.group || !offCanvasGroups.includes(object.group))) {
    for (const group of parked) notes.add('realigned', groupNodes.get(group)!);
  }

  return {
    objects,
    groups: groups.filter((g) => g.elements.length > 0),
    notes: notes.list(),
    affected: notes.affected,
    strokeObjects,
    offCanvasGroups,
    viewport: viewportBox,
  };
}
