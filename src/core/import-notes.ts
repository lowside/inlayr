/**
 * What an SVG import left out, changed or added (spec 0039 Part 1).
 *
 * SVGLoader reports paths, not what it passed over, and a path does not say
 * whether the drawing shows it. This walks the loader's own tree in the loader's
 * own order, so the nth shape met here is its nth path.
 */

import { Color } from 'three';
import { replacedTag } from './svg-corrections.js';

/**
 * In the order they are listed: left out, changed, not visible in the file.
 * The last three come only from readings 1 and 2; reading 3 does not import those shapes.
 */
export const NOTE_CODES = [
  'text', 'image', 'broken-link', 'stroke-lost', 'no-area', 'stroke-dropped',
  'stroke-filled', 'paint', 'clip', 'realigned',
  'hidden', 'unpainted', 'definition',
] as const;
export type NoteCode = typeof NOTE_CODES[number];

export interface ImportNote {
  code: NoteCode;
  count: number;
  /** One per element, in document order. */
  names: string[];
}

/** The part of SVGLoader's resolved style the import reads. */
export interface PathStyle {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  fillOpacity?: number;
  strokeOpacity?: number;
  fillRule?: string;
}

interface Context {
  /** `display:none` or zero opacity on it or anything around it. */
  gone: boolean;
  visibility: string;
  clipped: boolean;
  /** Inside a mask, clip path, pattern, marker or symbol nobody asked to draw. */
  definition: boolean;
  /** The CSS `color` that `currentColor` stands for. */
  color: string;
}

interface Shape { node: Element; hidden: boolean; clipped: boolean; definition: boolean; color: string }

const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line']);
const DEFINITIONS = new Set(['mask', 'clipPath', 'pattern', 'marker', 'symbol']);
const XLINK = 'http://www.w3.org/1999/xlink';

/** `#id`, the element's own id, or the nearest named ancestor's id, else its tag. */
function describeElement(node: Element): string {
  if (node.id) return `#${node.id}`;
  for (let p = node.parentElement; p && p.localName !== 'svg'; p = p.parentElement) {
    if (p.id) return `#${p.id}`;
  }
  return replacedTag(node) ?? node.localName;
}

/**
 * A CSS colour whose alpha is zero, in any notation. Only the outermost alpha
 * counts: a clear colour inside `color-mix()` does not make the mix clear.
 */
function clear(color: string): boolean {
  if (color === 'transparent' || /^#([\da-f]{3}0|[\da-f]{6}00)$/.test(color)) return true;
  const alpha = (/^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(.*\/\s*([^\s/(),]+)\s*\)$/s.exec(color)
    ?? /^(?:rgba?|hsla?)\((?:[^,()]*,){3}\s*([^\s/(),]+)\s*\)$/.exec(color))?.[1];
  // A negative alpha is clamped to zero, and `none` renders as zero.
  return alpha !== undefined && (alpha === 'none' || Number(alpha.replace(/%$/, '')) <= 0);
}

/** Whether a fill or stroke puts anything on the page. Readings 1 and 2 know fewer clear colours. */
export function paints(paint: string | undefined, opacity: number | undefined, parser: number): boolean {
  if (paint === undefined || paint === 'none' || opacity === 0) return false;
  return parser >= 3 ? !clear(paint.trim().toLowerCase())
    : !/^(transparent|(rgb|hsl)a\(.*,\s*0(\.0*)?\s*\))$/i.test(paint.trim());
}

const strokeShows = (style: PathStyle, parser: number): boolean =>
  style.strokeWidth !== 0 && paints(style.stroke, style.strokeOpacity, parser);

/** three leaves a colour white when it cannot read the value, so ask again from black. */
const unreadable = (paint: string, color: string): boolean =>
  color === '#ffffff' && new Color(0).setStyle(paint).getHex() !== 0xffffff;

export class ImportNotes {
  private readonly found = new Map<NoteCode, Set<Element>>();
  private readonly shapes: Shape[] = [];
  /** Single class and id rules, the only ones the loader applies. */
  private readonly rules = new Map<string, CSSStyleDeclaration[]>();

  private readonly parser: number;

  constructor(root: Element, parser: number) {
    this.parser = parser;
    for (const node of root.querySelectorAll('style')) {
      for (const rule of (node as unknown as HTMLStyleElement).sheet?.cssRules ?? []) {
        if (rule.type !== 1) continue;
        const { selectorText, style } = rule as CSSStyleRule;
        for (const selector of selectorText.split(',')) {
          const list = this.rules.get(selector.trim());
          if (list) list.push(style); else this.rules.set(selector.trim(), [style]);
        }
      }
    }
    this.visit(root, { gone: false, visibility: 'visible', clipped: false, definition: false, color: '#000000' });
  }

  /** `paint` with `currentColor` replaced by what it stands for on the loader's `index`th path. */
  resolved(index: number, paint: string | undefined): string | undefined {
    return paint?.trim().toLowerCase() === 'currentcolor' ? this.shapes[index].color : paint;
  }

  get affected(): number {
    return new Set([...this.found.values()].flatMap((nodes) => [...nodes])).size;
  }

  /** Definitions are not drawn in the first place, so they do not count either way. */
  get allHidden(): boolean {
    const drawn = this.shapes.filter((shape) => !shape.definition);
    return drawn.length > 0 && drawn.every((shape) => shape.hidden);
  }

  list(): ImportNote[] {
    return NOTE_CODES.flatMap((code) => {
      const nodes = this.found.get(code);
      return nodes ? [{ code, count: nodes.size, names: [...nodes].map(describeElement) }] : [];
    });
  }

  add(code: NoteCode, node: Element): void {
    const nodes = this.found.get(code);
    if (nodes) nodes.add(node); else this.found.set(code, new Set([node]));
  }

  /**
   * True when the file does not show the loader's `index`th path. Reading 3 leaves
   * those out without a note, except a zero-width line: someone drew that one.
   */
  unseen(index: number, style: PathStyle): boolean {
    const { node, hidden, definition } = this.shapes[index];
    if (hidden || definition) return true;
    if (paints(style.fill, style.fillOpacity, this.parser) || strokeShows(style, this.parser)) return false;
    if (paints(style.stroke, style.strokeOpacity, this.parser)) this.add('stroke-lost', node);
    return true;
  }

  /** The loader's `index`th path gave no contour. */
  dropped(index: number, stroked: boolean): void {
    const { node, hidden, definition } = this.shapes[index];
    if (!hidden && !definition) this.add(stroked ? 'stroke-lost' : 'no-area', node);
  }

  /** The loader's `index`th path became an object of `color`, from its stroke or its fill. */
  imported(index: number, style: PathStyle, outlined: boolean, color: string): void {
    const { node, hidden, clipped, definition } = this.shapes[index];
    const { fill = 'none', stroke = 'none' } = style;
    const stroked = strokeShows(style, this.parser);
    if (!stroked && !paints(fill, style.fillOpacity, this.parser)) {
      this.add('unpainted', node);
    } else {
      const fromStroke = outlined || fill === 'none';
      if (!outlined && stroked) {
        if (fill === 'none') this.add('stroke-filled', node);
        else if (!hidden && !definition) this.add('stroke-dropped', node);
      }
      if (unreadable(fromStroke ? stroke : fill, color)) this.add('paint', node);
    }
    if (clipped) this.add('clip', node);
    if (hidden) this.add('hidden', node);
    if (definition) this.add('definition', node);
  }

  /** Same precedence as the loader: inline style, then id, then class, then attribute. */
  private property(node: Element, name: string): string {
    const inline = (node as SVGElement).style?.getPropertyValue(name);
    if (inline) return inline;
    if (this.rules.size) {
      for (const selector of [`#${node.id}`, ...[...node.classList].reverse().map((entry) => `.${entry}`)]) {
        const value = this.rules.get(selector)?.map((style) => style.getPropertyValue(name)).filter(Boolean).at(-1);
        if (value) return value;
      }
    }
    return node.getAttribute(name) ?? '';
  }

  private visit(node: Element, around: Context, used = false): void {
    const tag = replacedTag(node) ?? node.nodeName;
    if (tag === 'defs') {
      // The loader skips definitions but looks through nested <defs>.
      for (const child of node.children) if (child.nodeName === 'defs') this.visit(child, around);
      return;
    }
    const applies = (name: string) => !['', 'none'].includes(this.property(node, name));
    const color = this.property(node, 'color');
    const context: Context = {
      gone: around.gone || this.property(node, 'display') === 'none' || parseFloat(this.property(node, 'opacity')) === 0,
      visibility: this.property(node, 'visibility') || around.visibility,
      clipped: around.clipped || applies('clip-path') || applies('mask') || applies('mask-image'),
      definition: around.definition || (DEFINITIONS.has(tag) && !(used && tag === 'symbol')),
      color: /^(inherit|unset|currentcolor)?$/i.test(color.trim()) ? around.color : color,
    };
    const hidden = context.gone || context.visibility === 'hidden' || context.visibility === 'collapse';
    const shown = !hidden && !context.definition;
    if (SHAPES.has(tag)) {
      // The loader makes no path of an empty one.
      if (tag !== 'path' || !['', 'none'].includes(node.getAttribute('d') ?? '')) {
        this.shapes.push({ node, hidden, clipped: context.clipped, definition: context.definition, color: context.color });
      }
    } else if (tag === 'text' || tag === 'image') {
      if (shown) this.add(tag, node);
    } else if (tag === 'use') {
      const href = node.getAttributeNS(XLINK, 'href') || node.getAttribute('href') || '';
      const target = (node as SVGElement).viewportElement as SVGSVGElement | null;
      const linked = target?.getElementById(href.substring(1));
      if (linked) this.visit(linked, context, true);
      else if (shown) this.add('broken-link', node);
    }
    for (const child of node.children) this.visit(child, context);
  }
}
