/**
 * What SVGLoader 0.187 misreads, rewritten as SVG it reads (spec 0048, reading 4).
 *
 * The loader stays at 0.187 because readings 1 to 3 depend on it. No change here adds
 * or removes a shape, so the nth path of a drawing is the same in every reading.
 */

/** Holds the tag an element had in the file when it is read as another one. */
const TAG = 'data-inlayr-tag';

/** The tag an element had in the file when it is read as another one; null for the rest. */
export const replacedTag = (node: Element): string | null => node.getAttribute(TAG);

/** Containers the loader looks through without taking their styles. */
const CONTAINERS = ['a', 'switch', 'symbol'];

/** The loader's units in pixels, at its 90 per inch. */
const UNITS: [string, number][] = [['mm', 90 / 25.4], ['cm', 90 / 2.54], ['in', 90], ['pt', 90 / 72], ['pc', 90 / 6], ['px', 1]];

/** A length in pixels; NaN when there is none. */
function length(text: string | null): number {
  const scale = UNITS.find(([unit]) => text?.endsWith(unit))?.[1] ?? 1;
  return parseFloat(text ?? '') * scale;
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

function correctRect(rect: Element): void {
  const width = length(rect.getAttribute('width')), height = length(rect.getAttribute('height'));
  const drawn = width > 0 && height > 0;
  if (!drawn) { rect.setAttribute('width', '0'); rect.setAttribute('height', '0'); }
  if (!rect.hasAttribute('rx') && !rect.hasAttribute('ry')) return;
  // A radius that is missing or not valid takes the other one.
  const [rx, ry] = ['rx', 'ry'].map((name) => length(rect.getAttribute(name))).map((radius) => (radius >= 0 ? radius : undefined));
  const across = rx ?? ry ?? 0, down = ry ?? rx ?? 0;
  const round = drawn && across > 0 && down > 0;
  rect.setAttribute('rx', String(round ? Math.min(across, width / 2) : 0));
  rect.setAttribute('ry', String(round ? Math.min(down, height / 2) : 0));
}

/** Changes a parsed SVG in place. `currentColor` is left to `ImportNotes`, which follows each `<use>`. */
export function correctSvg(root: Element): void {
  for (const node of Array.from(root.querySelectorAll(`[${TAG}]`))) node.removeAttribute(TAG);
  for (const tag of CONTAINERS) {
    for (const node of Array.from(root.getElementsByTagName(tag))) readAs(node, 'g');
  }
  // The loader applies a rule only to shapes that come after it.
  root.prepend(...Array.from(root.getElementsByTagName('style')));
  for (const node of Array.from(root.querySelectorAll('[transform]'))) {
    node.setAttribute('transform', node.getAttribute('transform')!.replace(/\)\s*,?\s*/g, ') ').replace(/([a-zA-Z])\s+\(/g, '$1('));
  }
  for (const rect of Array.from(root.getElementsByTagName('rect'))) correctRect(rect);
  for (const node of Array.from(root.querySelectorAll('circle, ellipse'))) {
    for (const name of ['r', 'rx', 'ry']) if (length(node.getAttribute(name)) < 0) node.setAttribute(name, '0');
  }
  for (const node of Array.from(root.querySelectorAll('polygon, polyline'))) {
    const pairs = pointPairs(node.getAttribute('points') ?? '');
    if (pairs.length) { node.setAttribute('points', pairs.join(' ')); continue; }
    // The loader stops at an empty list. An empty rectangle holds the shape's place instead.
    const empty = readAs(node, 'rect');
    for (const name of ['width', 'height', 'rx', 'ry']) empty.setAttribute(name, '0');
  }
}
