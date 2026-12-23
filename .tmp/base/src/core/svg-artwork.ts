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
import { viewBoxTransform } from './svg-viewport.js';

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
  /** Elements without a drawable fill that were skipped (text, images, ...). */
  skipped: string[];
  /** The document uses <text>, which only renders after converting to paths. */
  hasText: boolean;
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
}

/** Tags SVGLoader can turn into filled shapes. */
const DRAWABLE = ['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line', 'use'];

const tagOf = (node: Element): string => node.localName.toLowerCase();

/** `#id`, the element's own id, or the nearest named ancestor's id. */
function describeElement(node: Element): string {
  if (node.id) return `#${node.id}`;
  for (let p = node.parentElement; p && tagOf(p) !== 'svg'; p = p.parentElement) {
    if (p.id) return `#${p.id}`;
  }
  return tagOf(node);
}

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
 */
function strokeOutlines(path: ShapePath, strokeWidth: number): Vector2[][] {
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
    if (left.length < 3 || right.length < 3) continue;
    outlines.push([...left, ...right.reverse()]);
  }
  return outlines;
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
      }
      if (DRAWABLE.includes(tag) && inner) inner.elements.push(child.id || tag);
      walk(child, inner);
    }
  };
  walk(root, null);

  const objects: Artwork[] = [];
  const skipped: string[] = [];
  const usedNames = new Map<string, number>();
  // Unnamed drawables are labelled by tag, numbered per tag so rows stay distinct.
  const uniqueName = (tag: string): string => {
    const count = (usedNames.get(tag) ?? 0) + 1;
    usedNames.set(tag, count);
    return `${tag} ${count}`;
  };

  const strokeMode = options.strokeMode ?? 'fill';
  let strokeObjects = 0;

  for (const path of new SVGLoader().parse(text).paths as ShapePath[]) {
    const node = path.userData?.node as Element | undefined;
    if (!node) continue;
    const style = path.userData?.style as { fill?: string; stroke?: string; strokeWidth?: number } | undefined;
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
    const outlines = !filled && stroked && (strokeMode === 'stroke' || !closed);
    if (outlines) {
      // Faithful outline: bake the stroke width in, since extruding the bare
      // path would only give hairlines.
      for (const outline of strokeOutlines(path, strokeWidth)) contours.push(outline.map(map));
    } else {
      // Region geometry. A stroke-only path yields its silhouette, which is what
      // an inlay needs; the stroke itself contributes no area.
      for (const shape of path.toShapes() as Shape[]) {
        const points = shape.extractPoints(24);
        contours.push(points.shape.map(map));
        for (const hole of points.holes) contours.push(hole.map(map));
      }
    }
    if (!filled && stroked) strokeObjects++;
    if (!contours.length) {
      skipped.push(describeElement(node));
      continue;
    }
    const name = node.id || uniqueName(tagOf(node));
    // A stroke-only path has no fill colour; SVGLoader reports white. Use the
    // stroke's own colour so the outline keeps the artist's palette.
    const strokeColor = !filled && stroked && style?.stroke ? colorOf(style.stroke) : null;
    const bounds = contourBounds(contours);
    // Innermost <g> ancestor of the drawable, matched by structural key.
    let scope: string | null = null;
    for (let p = node.parentElement; p; p = p.parentElement) {
      const group = groupsByKey.get(keyOf(p));
      if (group) { scope = group.name; break; }
    }
    objects.push({
      name,
      color: strokeColor ?? `#${path.color.getHexString()}`,
      strokeWidth: outlines ? strokeWidth : undefined,
      contours,
      regions: [contours],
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

  return {
    objects,
    groups: groups.filter((g) => g.elements.length > 0),
    skipped,
    hasText: root.querySelector('text') !== null,
    strokeObjects,
    offCanvasGroups: groups.filter((g) => g.offCanvas && g.elements.length > 0).map((g) => g.name),
    viewport: viewportBox,
  };
}
