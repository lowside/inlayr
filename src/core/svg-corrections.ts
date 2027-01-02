/**
 * What SVGLoader 0.187 misreads, corrected around it (spec 0048, readings 4 and 5).
 *
 * The loader stays at 0.187 because readings 1 to 3 depend on it. No change here adds
 * or removes a shape, so the nth path of a drawing is the same in every reading.
 */

import { EllipseCurve } from 'three';
import type { Matrix3, ShapePath, Vector2 } from 'three';

/** Holds the tag an element had in the file when it is read as another one. */
const TAG = 'data-inlayr-tag';

/** The tag an element had in the file when it is read as another one; null for the rest. */
export const replacedTag = (node: Element): string | null => node.getAttribute(TAG);

/** Containers the loader looks through without taking their styles. */
const CONTAINERS = ['a', 'switch', 'symbol'];

/** Pixels in an inch: 96 in CSS, and 90 in the loader unless it is told otherwise. */
export const pixelsPerInch = (parser: number): number => (parser >= 5 ? 96 : 90);

/** How many of each unit make an inch. */
const UNITS: [string, number][] = [['mm', 25.4], ['cm', 2.54], ['in', 1], ['pt', 72], ['pc', 6]];

/** A length in pixels; NaN when there is none. */
function length(text: string | null, perInch: number): number {
  const unit = UNITS.find(([name]) => text?.endsWith(name));
  return parseFloat(text ?? '') * (unit ? perInch / unit[1] : 1);
}

/** Puts an element with the same attributes and children in the place of `node`. */
function readAs(node: Element, tag: string): Element {
  const copy = node.ownerDocument.createElementNS(node.namespaceURI, tag);
  for (const { namespaceURI, name, value } of Array.from(node.attributes)) copy.setAttributeNS(namespaceURI, name, value);
  copy.setAttribute(TAG, node.nodeName);
  copy.append(...Array.from(node.childNodes));
  node.replaceWith(copy);
  return copy;
}

/** A points list as SVG defines it: whole pairs, up to the first thing that is not a number. */
function pointPairs(text: string): string[] {
  const number = /\s*,?\s*([+-]?(?:\d*\.\d+|\d+(?![\d.]))(?:[eE][+-]?\d+)?)/y;
  const pairs: string[] = [];
  let x: number | undefined;
  for (let match = number.exec(text); match; match = number.exec(text)) {
    const value = Number(match[1]);
    if (x === undefined) x = value;
    else { pairs.push(`${x},${value}`); x = undefined; }
  }
  return pairs;
}

function correctRect(rect: Element, perInch: number): void {
  const width = length(rect.getAttribute('width'), perInch), height = length(rect.getAttribute('height'), perInch);
  const drawn = width > 0 && height > 0;
  if (!drawn) { rect.setAttribute('width', '0'); rect.setAttribute('height', '0'); }
  if (!rect.hasAttribute('rx') && !rect.hasAttribute('ry')) return;
  // A radius that is missing or not valid takes the other one.
  const [rx, ry] = ['rx', 'ry'].map((name) => length(rect.getAttribute(name), perInch)).map((radius) => (radius >= 0 ? radius : undefined));
  const across = rx ?? ry ?? 0, down = ry ?? rx ?? 0;
  const round = drawn && across > 0 && down > 0;
  rect.setAttribute('rx', String(round ? Math.min(across, width / 2) : 0));
  rect.setAttribute('ry', String(round ? Math.min(down, height / 2) : 0));
}

/**
 * Path data in which `S` and `T` bend as SVG defines them. They mirror the control point of
 * the curve before them, and start from the current point when that is not a curve of their
 * own kind. The loader mirrors whatever control point came last. A line to where the path
 * already is clears that point and draws nothing.
 */
function smoothCurves(data: string): string {
  let before = '';
  return data.replace(/[a-df-z]/gi, (command) => {
    const last = before;
    before = command.toLowerCase();
    const mirrored = { s: 'cs', t: 'qt' }[before];
    return mirrored && last && !mirrored.includes(last) ? `l0 0${command}` : command;
  });
}

/** An arc as written in the file, with its transform applied to the points on it. */
class PlacedArc extends EllipseCurve {
  constructor(arc: EllipseCurve, private readonly matrix: Matrix3) {
    super(arc.aX, arc.aY, arc.xRadius, arc.yRadius, arc.aStartAngle, arc.aEndAngle, arc.aClockwise, arc.aRotation);
  }

  override getPoint(t: number, target?: Vector2): Vector2 {
    return super.getPoint(t, target).applyMatrix3(this.matrix);
  }
}

/**
 * Puts right the arcs of paths that are mirrored, skewed or stretched, for which the loader
 * works out the wrong angles or tilt. What it makes of them cannot be undone, so the arcs are
 * taken from a second `load` of the drawing without its transforms. Few drawings need one.
 */
export function correctArcs(paths: ShapePath[], root: Element, load: (root: Element) => ShapePath[]): void {
  const isArc = (curve: object): curve is EllipseCurve => 'isEllipseCurve' in curve;
  const wrong = paths.flatMap((path, index) => {
    // Turned, moved or sized evenly, the matrix is [a -b; b a] and the loader is right.
    const [a, b, , c, d] = (path.userData!.transform as Matrix3).elements;
    return (a !== d || b !== -c) && (path.userData!.node as Element).localName === 'path'
      && path.subPaths.some((subPath) => subPath.curves.some(isArc)) ? [index] : [];
  });
  if (!wrong.length) return;
  const plain = root.cloneNode(true) as Element;
  for (const node of [plain, ...Array.from(plain.querySelectorAll('[transform], use'))]) {
    for (const name of node.nodeName === 'use' ? ['transform', 'x', 'y'] : ['transform']) node.removeAttribute(name);
  }
  const written = load(plain);
  for (const index of wrong) {
    const { subPaths, userData } = paths[index];
    subPaths.forEach((subPath, i) => {
      subPath.curves = subPath.curves.map((curve, j) => (
        isArc(curve) ? new PlacedArc(written[index].subPaths[i].curves[j] as EllipseCurve, userData!.transform as Matrix3) : curve));
    });
  }
}

/** Changes a parsed SVG in place. `currentColor` is left to `ImportNotes`, which follows each `<use>`. */
export function correctSvg(root: Element, parser: number): void {
  const perInch = pixelsPerInch(parser);
  for (const node of Array.from(root.querySelectorAll(`[${TAG}]`))) node.removeAttribute(TAG);
  for (const tag of CONTAINERS) {
    for (const node of Array.from(root.getElementsByTagName(tag))) readAs(node, 'g');
  }
  // The loader applies a rule only to shapes that come after it.
  root.prepend(...Array.from(root.getElementsByTagName('style')));
  for (const node of Array.from(root.querySelectorAll('[transform]'))) {
    node.setAttribute('transform', node.getAttribute('transform')!.replace(/\)\s*,?\s*/g, ') ').replace(/([a-zA-Z])\s+\(/g, '$1('));
  }
  for (const rect of Array.from(root.getElementsByTagName('rect'))) correctRect(rect, perInch);
  for (const node of Array.from(root.querySelectorAll('circle, ellipse'))) {
    for (const name of ['r', 'rx', 'ry']) if (length(node.getAttribute(name), perInch) < 0) node.setAttribute(name, '0');
  }
  if (parser >= 5) {
    for (const path of Array.from(root.querySelectorAll('path[d]'))) path.setAttribute('d', smoothCurves(path.getAttribute('d')!));
  }
  for (const node of Array.from(root.querySelectorAll('polygon, polyline'))) {
    const pairs = pointPairs(node.getAttribute('points') ?? '');
    if (pairs.length) { node.setAttribute('points', pairs.join(' ')); continue; }
    // The loader stops at an empty list. An empty rectangle holds the shape's place instead.
    const empty = readAs(node, 'rect');
    for (const name of ['width', 'height', 'rx', 'ry']) empty.setAttribute(name, '0');
  }
}
