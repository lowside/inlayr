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
import type { CubicBezierCurve, Curve, EllipseCurve, Path, QuadraticBezierCurve, ShapePath, Shape } from 'three';
import type { StrokeStyle } from 'three/examples/jsm/loaders/SVGLoader.js';
import type { Vec2 } from 'manifold-3d';
import { manifoldKernel } from './geometry.js';
import { ImportNotes, paints } from './import-notes.js';
import type { ImportNote, PathStyle } from './import-notes.js';
import { newFiles } from './new-files.js';
import { strokeRegions, touches } from './stroke-outline.js';
import type { Point } from './stroke-outline.js';
import { correctArcs, correctSvg, pixelsPerInch, replacedTag } from './svg-corrections.js';
import { documentKey, viewBoxTransform } from './svg-viewport.js';
import type { ViewBoxTransform } from './svg-viewport.js';

/**
 * The newest way inlayr knows to read an SVG. A project finds group members by object
 * index, so a change in which objects an SVG yields needs a new number, and older files
 * keep theirs. So does a change in their outlines, or a saved project would change when opened.
 *
 * 5: smooth curves after another kind of command, arcs that are mirrored, skewed or
 *    stretched, and lengths in mm, cm, in, pt and pc come in as drawn too (spec 0048).
 * 4: shapes come in as drawn: 0.187's misreadings are corrected and a path that
 *    crosses itself keeps what its fill rule fills (spec 0048). A curve gets only the
 *    points it needs (`curvePieces`), not always 24 pieces (spec 0056).
 * 3: shapes the file does not show are left out (spec 0039 Part 2).
 * 2: a stroke imports as the area it covers (spec 0039 Part 1).
 * 1: straight and single-elbow strokes were dropped, and most others malformed.
 */
export const ARTWORK_PARSER = 5;

/** The reading a drawing gets when it is loaded now. */
export const newReading = (): number => (newFiles.svgAsDrawn ? ARTWORK_PARSER : 3);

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
  /** Which of the SVG's shapes this is, left-out ones counted: the same in every reading. */
  shape?: number;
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
  /** The file has shapes and every one is hidden. */
  allHidden: boolean;
  /** Paths drawn only with a stroke, whose mode the UI can switch. */
  strokeObjects: number;
  /** Groups whose artwork lies wholly outside the viewport: invisible when rendered. */
  offCanvasGroups: string[];
  /** Mapped-space rectangle of the SVG viewport. */
  viewport: Rect;
  /** How user units map to mapped space, and which page they are on (spec 0050). */
  page: ViewBoxTransform & { key: string | null };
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
  /** Reading to use; defaults to `newReading()`. Saved projects pin theirs. */
  parser?: number;
  /** Cuts every curve into 24 pieces, as readings before 4 do, so that outlines of two readings can be compared. */
  evenCurves?: boolean;
}

/** Tags SVGLoader can turn into filled shapes. */
const DRAWABLE = ['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line', 'use'];

/** Tags a line without area can come from; a flat rect or circle is not drawn at all. */
const LINES = ['path', 'line', 'polyline', 'polygon'];

const tagOf = (node: Element): string => (replacedTag(node) ?? node.localName).toLowerCase();

/**
 * Douglas-Peucker simplification of a polyline.
 *
 * Stroke tessellation emits roughly a triangle per input point, so a detailed
 * line drawing produces hundreds of thousands of them. Dropping points that stay
 * within `tolerance` of the chord is invisible at artwork scale and keeps the
 * outline cheap enough to extrude per drag frame.
 *
 * With `ends`, a point beyond either end of the chord counts from that end, so a
 * line that runs back over itself keeps its full length. Reading 1 lost it.
 */
function simplify(points: Vector2[], tolerance: number, ends = false): Vector2[] {
  if (points.length < 3 || tolerance <= 0) return points;
  const first = points[0], last = points[points.length - 1];
  const dx = last.x - first.x, dy = last.y - first.y;
  const length = Math.hypot(dx, dy);
  let index = 0, max = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const along = (points[i].x - first.x) * dx + (points[i].y - first.y) * dy;
    const beyond = ends && (along < 0 || along > length * length);
    const distance = beyond ? points[i].distanceTo(along < 0 ? first : last) : length
      ? Math.abs(dy * points[i].x - dx * points[i].y + last.x * first.y - last.y * first.x) / length
      : Math.hypot(points[i].x - first.x, points[i].y - first.y);
    if (distance > max) { max = distance; index = i; }
  }
  if (max <= tolerance) return [first, last];
  return [...simplify(points.slice(0, index + 1), tolerance, ends).slice(0, -1), ...simplify(points.slice(index), tolerance, ends)];
}

/** Tolerance in SVG units for stroke outlines: far below one printed millimetre. */
const STROKE_TOLERANCE = 0.1;

/** Pieces per curve before reading 4, and the most a curve gets now. */
const CURVE_PIECES = 24;

/**
 * How far a filled outline may leave the drawn curve, as part of the drawing's longer side:
 * 0.002 mm on artwork 100 mm wide. One distance for the whole drawing. With one per shape,
 * two shapes would follow the edge they share differently, and overlap.
 */
const CURVE_ERROR = 2e-5;

/** Longer side of the box round the ends of every curve. */
function extentOf(paths: Path[]): number {
  const { min, max } = contourBounds(paths.map((path) => path.getPoints(1).map(({ x, y }): Vec2 => [x, y])));
  return Math.max(0, max[0] - min[0], max[1] - min[1]);
}

/**
 * Straight pieces that keep a curve within `tolerance`. A chord over 1/n of a curve is off
 * by at most |B''| / 8n². A curve drawn the other way round gets the same points, so
 * shapes that share an edge still share it.
 */
function curvePieces(curve: Curve<Vector2>, tolerance: number): number {
  const turn = (a: Vector2, b: Vector2, c: Vector2) => Math.hypot(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y);
  let bend: number;
  if ((curve as CubicBezierCurve).isCubicBezierCurve) {
    const { v0, v1, v2, v3 } = curve as CubicBezierCurve;
    bend = 0.75 * Math.max(turn(v0, v1, v2), turn(v1, v2, v3));
  } else if ((curve as QuadraticBezierCurve).isQuadraticBezierCurve) {
    const { v0, v1, v2 } = curve as QuadraticBezierCurve;
    bend = 0.25 * turn(v0, v1, v2);
  } else return (curve as EllipseCurve).isEllipseCurve ? 2 * CURVE_PIECES : 1;
  return tolerance > 0 ? Math.min(CURVE_PIECES, Math.max(1, Math.ceil(Math.sqrt(bend / tolerance)))) : CURVE_PIECES;
}

/** The ring a filled path draws, within `tolerance` of its curves, or with 24 pieces for each when that is 0. */
function ringOf(path: Path, tolerance: number): Vector2[] {
  const ring: Vector2[] = [];
  for (const curve of path.curves) {
    for (const point of curve.getPoints(curvePieces(curve, tolerance))) if (!ring.at(-1)?.equals(point)) ring.push(point);
  }
  return ring;
}

const isClosed = (points: Vector2[]): boolean =>
  points.length >= 2 && points[0].distanceTo(points[points.length - 1]) < 1e-6;

/** Regions covering a path's stroke; a line drawing has no other area to extrude. */
function strokeOutlines(path: ShapePath, style: StrokeStyle): Point[][][] {
  const tolerance = Math.min(STROKE_TOLERANCE, style.strokeWidth / 10);
  return path.subPaths.flatMap((subPath) => strokeRegions(simplify(subPath.getPoints(48), tolerance, true), {
    width: style.strokeWidth, join: style.strokeLineJoin, cap: style.strokeLineCap, miterLimit: style.strokeMiterLimit,
  }));
}

/**
 * The rings reading 1 made of a stroke, for projects saved with it.
 *
 * It walks three's triangles as if they were a plain quad strip: vertices 0, 3, 6, ...
 * for one edge and 1, 4, 7, ... for the other. Joins and caps break that pattern, so
 * most of these rings cross themselves, and a line with fewer than two bends has none.
 */
function walkedOutlines(path: ShapePath, style: StrokeStyle): Point[][] {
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

/** The rings that enclose something beyond rounding, at the size of the whole. */
function ringsWithArea(contours: Vec2[][]): Vec2[][] {
  const { min, max } = contourBounds(contours);
  const extent = Math.max(max[0] - min[0], max[1] - min[1]);
  return contours.filter((ring) => {
    let area = 0;
    for (let i = 1; i + 1 < ring.length; i++) {
      area += (ring[i][0] - ring[0][0]) * (ring[i + 1][1] - ring[0][1]) - (ring[i + 1][0] - ring[0][0]) * (ring[i][1] - ring[0][1]);
    }
    return Math.abs(area) > extent * extent * 1e-9;
  });
}

/**
 * The outlines of what a path fills when its lines cross or touch, or null when none do.
 * three reads each subpath as one plain ring, which empties the middle of a star and
 * drops a bow tie whose halves cancel. Outlines that only nest are right as three has them.
 */
function crossedFill(path: ShapePath, evenOdd: boolean, tolerance: number): Vec2[][] | null {
  const rings = path.subPaths.map((subPath) => {
    const points = ringOf(subPath, tolerance);
    return points.filter((point, i) => !point.equals(points[(i + 1) % points.length]));
  }).filter((ring) => ring.length > 2);
  // Damaged path data gives points that are no number; the kernel cannot hold those.
  if (!rings.flat().every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)) || !touches(rings)) return null;
  const { CrossSection } = manifoldKernel();
  const contours = rings.map((ring) => ring.map(({ x, y }): Vec2 => [x, y]));
  const section = evenOdd ? CrossSection.evenOdd(contours) : CrossSection.nonZero(contours);
  const filled = ringsWithArea(section.toPolygons());
  section.delete();
  return filled;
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
  const parser = options.parser ?? newReading();
  const xml = new Parser().parseFromString(text, 'image/svg+xml');
  if (xml.querySelector('parsererror')) throw new Error('Invalid SVG');
  const root = xml.documentElement;
  if (tagOf(root) !== 'svg') throw new Error('Not an SVG document');
  if (parser >= 4) correctSvg(root, parser);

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
      // An element only read as a `<g>` keeps its own tag here, so it makes no group.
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
  let strokeObjects = 0;

  const loader = new SVGLoader();
  loader.defaultDPI = pixelsPerInch(parser);
  const loaded = loader.parse(parser >= 4 ? root.outerHTML : text);
  if (parser >= 5) correctArcs(loaded.paths as ShapePath[], root, (plain) => loader.parse(plain.outerHTML).paths as ShapePath[]);
  const notes = new ImportNotes(loaded.xml as unknown as Element, parser);
  // The page limits it, so a stray shape far outside does not make the rest coarse. Zero gives every curve 24 pieces.
  const page = viewBoxRect ? Math.max(viewBoxRect.max[0] - viewBoxRect.min[0], viewBoxRect.max[1] - viewBoxRect.min[1]) : Infinity;
  const tolerance = parser < 4 || options.evenCurves ? 0 : CURVE_ERROR * Math.min(page, extentOf((loaded.paths as ShapePath[]).flatMap((path) => path.subPaths)));
  for (const [index, path] of (loaded.paths as ShapePath[]).entries()) {
    const node = path.userData?.node as Element | undefined;
    if (!node) continue;
    const found = path.userData?.style as (PathStyle & Partial<StrokeStyle>) | undefined;
    const written = parser < 4 || !found ? found
      : { ...found, fill: notes.resolved(index, found.fill), stroke: notes.resolved(index, found.stroke) };
    // From reading 3 a clear fill or stroke reads as `none`: the shape is built from what shows.
    const style = parser < 3 || !written ? written : {
      ...written,
      fill: paints(written.fill, written.fillOpacity, parser) ? written.fill : 'none',
      stroke: paints(written.stroke, written.strokeOpacity, parser) ? written.stroke : 'none',
    };
    if (parser >= 3 && notes.unseen(index, style ?? {})) continue;
    const stroked = style?.stroke !== undefined && style.stroke !== 'none';
    const filled = (style?.fill ?? 'none') !== 'none';
    const strokeWidth = typeof style?.strokeWidth === 'number' && style.strokeWidth > 0 ? style.strokeWidth : 1;
    const contours: Vec2[][] = [];
    // Filling an open path is meaningless: the fill rule closes it with a chord,
    // which turns a line drawing into a solid slab. Those always become outlines.
    const closed = path.subPaths.every((subPath) => isClosed(subPath.getPoints()));
    let outlines = !filled && stroked && (strokeMode === 'stroke' || !closed);
    // By what it is read as: a polygon without points is an empty rectangle, never a line.
    const line = stroked && LINES.includes(node.localName);
    const drawnLine = line && style.strokeWidth !== 0;
    const regions: Vec2[][][] = [];
    const outline = () => {
      const strokeStyle: StrokeStyle = {
        strokeColor: style?.stroke ?? '#000000',
        strokeWidth,
        strokeLineJoin: style?.strokeLineJoin ?? 'miter',
        strokeLineCap: style?.strokeLineCap ?? 'butt',
        strokeMiterLimit: style?.strokeMiterLimit ?? 4,
      };
      const walked = parser >= 2 && drawnLine ? [] : walkedOutlines(path, strokeStyle);
      // Strokes the drawing does not show gain no body reading 1 did not give them.
      const built = parser < 2 ? [walked] : drawnLine || walked.length ? strokeOutlines(path, strokeStyle) : [];
      for (const region of built) if (region.length) regions.push(region.map((ring) => ring.map(map)));
      return regions.flat();
    };
    if (outlines) {
      // Faithful outline: bake the stroke width in, since extruding the bare
      // path would only give hairlines.
      contours.push(...outline());
    } else {
      // Region geometry. A stroke-only path yields its silhouette, which is what
      // an inlay needs; the stroke itself contributes no area.
      const crossed = parser >= 4 ? crossedFill(path, style?.fillRule === 'evenodd', tolerance) : null;
      if (crossed) {
        contours.push(...crossed.map((ring) => ring.map(([x, y]) => map({ x, y }))));
      } else {
        for (const shape of path.toShapes() as Shape[]) {
          for (const ring of [shape, ...shape.holes]) contours.push(ringOf(ring, tolerance).map(map));
        }
      }
      // A line has nothing to fill, so what the drawing shows is its stroke.
      if (parser >= 2 && drawnLine && !ringsWithArea(contours).length) {
        const rings = outline();
        if (rings.length) { contours.splice(0, Infinity, ...rings); outlines = true; }
      }
      if (!outlines) regions.push(contours);
    }
    if (!filled && stroked) strokeObjects++;
    if (!contours.length) {
      notes.dropped(index, line);
      continue;
    }
    const name = node.id || uniqueName(tagOf(node));
    // A stroke-only path has no fill colour; SVGLoader reports white. Use the
    // stroke's own colour so the outline keeps the artist's palette.
    const strokeColor = (!filled || outlines) && stroked && style.stroke ? colorOf(style.stroke) : null;
    const fillColor = found?.fill === written?.fill ? null : colorOf(written!.fill!);
    const color = strokeColor ?? fillColor ?? `#${path.color.getHexString()}`;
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
      shape: index,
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
    allHidden: notes.allHidden,
    strokeObjects,
    offCanvasGroups,
    viewport: viewportBox,
    page: { ...viewport, key: documentKey(root.getAttribute('viewBox'), root.getAttribute('width'), root.getAttribute('height')) },
  };
}
