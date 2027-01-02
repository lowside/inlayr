/**
 * Typed text as artwork.
 *
 * A font turns a string into glyph outlines; each glyph becomes one `Artwork`
 * whose contours keep their counters (the hole in `o`, the two in `B`). From
 * there text is ordinary artwork: grouping, colour, depth, direction, placement,
 * clipping and export all run the SVG code path unchanged.
 *
 * Coordinates are millimetres in the same y-up space SVG artwork is mapped to.
 * UI-free: the caller supplies font bytes, so node tests and the app share it.
 */

import { parse as parseOpenType } from 'opentype.js/dist/opentype.mjs';
import type { Font, Glyph, PathCommand } from 'opentype.js/dist/opentype.mjs';
import type { Vec2 } from 'manifold-3d';
import { centerArtwork } from './groups.js';
import { sha256 } from './project.js';
import { contourBounds } from './svg-artwork.js';
import type { Artwork } from './svg-artwork.js';

export type TextAlign = 'left' | 'center' | 'right';

/** Everything a text needs to re-render; this, not geometry, is what a project stores. */
export interface TextParams {
  /** The string; newlines start a new line. */
  text: string;
  fontId: string;
  /** Cap height in millimetres: the height of a capital `H`. */
  size: number;
  /** Extra space between letters in millimetres; negative tightens. */
  spacing: number;
  /** How lines line up against each other. */
  align: TextAlign;
}

export interface TextFont {
  id: string;
  name: string;
  font: Font;
  /** Bytes a project embeds so it opens anywhere; null for the bundled font every build ships. */
  bytes: Uint8Array | null;
}

/** Atkinson Hyperlegible Bold, SIL OFL 1.1, shipped in `src/assets/fonts`. */
export const BUNDLED_FONT_ID = 'atkinson-hyperlegible-bold';
export const BUNDLED_FONT_NAME = 'Atkinson Hyperlegible Bold';

/** Default fill for text: SVG's default fill, so text reads like unstyled artwork. */
export const TEXT_COLOR = '#000000';

/** Curve flattening tolerance in millimetres: far below a printed line width. */
const TOLERANCE = 0.01;

/** Contours enclosing less than this (mm²) are slivers that cannot become a body. */
const MIN_AREA = 1e-6;

/** Parses a TrueType/OpenType font once; the result renders any number of texts. */
export function loadFont(bytes: Uint8Array, id: string, embed: boolean): TextFont {
  let font: Font;
  try {
    font = parseOpenType(bytes.slice().buffer as ArrayBuffer);
  } catch (err) {
    throw new Error(`Not a usable font: ${(err as Error).message}`);
  }
  if (!(font.unitsPerEm > 0)) throw new Error('Not a usable font: no units per em');
  const name = font.getEnglishName('fullName') ?? font.getEnglishName('fontFamily') ?? id;
  return { id, name, font, bytes: embed ? bytes : null };
}

/** Content-derived id for a loaded font file, so the same file always matches itself. */
export async function fontIdOf(bytes: Uint8Array): Promise<string> {
  return `sha256-${(await sha256(bytes)).slice(0, 24)}`;
}

/** Group name for a text: its lines joined, so the row and body say what it reads. */
export function textName(text: string): string {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(' ');
}

export interface RenderedText {
  /** One object per drawn glyph, centred on the text's own box. */
  objects: Artwork[];
  /** Glyphs or contours left out, with the reason, for the status line. */
  dropped: string[];
  /** Where the first line's baseline sits in the objects' coordinates. */
  baseline: number;
}

/** Height of a capital letter in font units: OS/2 when the font states it, else the `H` itself. */
function capHeight(font: Font): number {
  const stated = font.tables.os2?.sCapHeight;
  if (stated && stated > 0) return stated;
  const box = font.charToGlyph('H').getBoundingBox();
  return box.y2 > 0 ? box.y2 : font.unitsPerEm * 0.7;
}

/** Segments needed so a curve with this control-polygon bend stays within the tolerance. */
function segments(bend: number): number {
  return Math.min(64, Math.max(1, Math.ceil(Math.sqrt(bend / (4 * TOLERANCE)))));
}

/**
 * Glyph path commands as closed polylines, y flipped to artwork space.
 *
 * Handles TrueType quadratics and CFF cubics. A contour ends at `Z` or at the
 * next `M`, since some fonts omit the close.
 */
function flatten(commands: PathCommand[]): Vec2[][] {
  const rings: Vec2[][] = [];
  let ring: Vec2[] = [];
  let x = 0, y = 0;
  const push = (px: number, py: number) => { ring.push([px, -py]); x = px; y = py; };
  const end = () => { if (ring.length) rings.push(ring); ring = []; };
  for (const command of commands) {
    const cx = command.x ?? 0, cy = command.y ?? 0;
    switch (command.type) {
      case 'M':
        end();
        push(cx, cy);
        break;
      case 'L':
        push(cx, cy);
        break;
      case 'Q': {
        const x1 = command.x1 ?? 0, y1 = command.y1 ?? 0;
        const x0 = x, y0 = y;
        const n = segments(Math.hypot(x0 - 2 * x1 + cx, y0 - 2 * y1 + cy));
        for (let i = 1; i <= n; i++) {
          const t = i / n, s = 1 - t;
          push(s * s * x0 + 2 * s * t * x1 + t * t * cx, s * s * y0 + 2 * s * t * y1 + t * t * cy);
        }
        break;
      }
      case 'C': {
        const x1 = command.x1 ?? 0, y1 = command.y1 ?? 0, x2 = command.x2 ?? 0, y2 = command.y2 ?? 0;
        const x0 = x, y0 = y;
        // In the quadratic's terms, a cubic bends at most 3x its larger second difference.
        const bend = 3 * Math.max(Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + cx, y1 - 2 * y2 + cy));
        const n = segments(bend);
        for (let i = 1; i <= n; i++) {
          const t = i / n, s = 1 - t;
          push(
            s * s * s * x0 + 3 * s * s * t * x1 + 3 * s * t * t * x2 + t * t * t * cx,
            s * s * s * y0 + 3 * s * s * t * y1 + 3 * s * t * t * y2 + t * t * t * cy,
          );
        }
        break;
      }
      case 'Z':
        end();
        break;
    }
  }
  end();
  return rings;
}

/** Signed shoelace area; positive is counter-clockwise in y-up space. */
export function signedArea(ring: Vec2[]): number {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return area / 2;
}

/**
 * Drops repeated points (including the closing repeat) and returns null for a
 * contour that encloses nothing: fewer than three points, a non-finite
 * coordinate, or no area. Such a contour cannot be extruded.
 */
function clean(ring: Vec2[]): Vec2[] | null {
  const out: Vec2[] = [];
  for (const point of ring) {
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
    const last = out[out.length - 1];
    if (!last || Math.abs(last[0] - point[0]) > 1e-9 || Math.abs(last[1] - point[1]) > 1e-9) out.push(point);
  }
  while (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) <= 1e-9 && Math.abs(out[0][1] - out[out.length - 1][1]) <= 1e-9) out.pop();
  if (out.length < 3 || Math.abs(signedArea(out)) < MIN_AREA) return null;
  return out;
}

/**
 * Lays out and outlines a text, one object per glyph.
 *
 * Each glyph is its own region, so glyphs that touch or overlap (tight or
 * negative spacing, script fonts) union instead of cancelling, while a glyph's
 * own counters stay holes. Glyph contours use the non-zero rule, which is how
 * fonts are defined to fill. Kerning and the font's standard ligatures apply.
 *
 * Throws only for unusable parameters. A character the font lacks, or a glyph
 * or contour that collapses to nothing, is left out and listed in `dropped`.
 */
export function renderText(font: TextFont, params: TextParams): RenderedText {
  if (font.id !== params.fontId) throw new Error(`Font ${font.id} cannot render text set in ${params.fontId}`);
  if (!textName(params.text)) throw new Error('Type some text first');
  if (!(params.size > 0) || !Number.isFinite(params.size)) throw new Error('Text size must be a positive number');
  if (!Number.isFinite(params.spacing)) throw new Error('Letter spacing must be a number');
  const { font: face } = font;
  const em = (params.size * face.unitsPerEm) / capHeight(face);
  const lineHeight = ((face.ascender - face.descender + (face.tables.hhea?.lineGap ?? 0)) / face.unitsPerEm) * em;
  const group = textName(params.text);
  const objects: Artwork[] = [];
  const dropped: string[] = [];
  const missing = new Set<string>();
  const counts = new Map<string, number>();

  for (const [index, line] of params.text.split(/\r?\n/).entries()) {
    for (const char of line) {
      if (/\s/.test(char) || missing.has(char)) continue;
      if (face.charToGlyph(char).index === 0) missing.add(char);
    }
    const placed: { glyph: Glyph; x: number }[] = [];
    const end = face.forEachGlyph(line, 0, 0, em, { kerning: true, letterSpacing: params.spacing / em }, (glyph, x) => {
      placed.push({ glyph, x });
    });
    // forEachGlyph adds spacing after the last glyph too; that is not part of the line.
    const width = placed.length ? end - params.spacing : 0;
    const offset = params.align === 'center' ? -width / 2 : params.align === 'right' ? -width : 0;
    for (const { glyph, x } of placed) {
      if (glyph.index === 0) continue;
      const rings = flatten(glyph.getPath(x + offset, index * lineHeight, em).commands);
      if (!rings.length) continue;
      const label = glyph.unicode !== undefined ? String.fromCodePoint(glyph.unicode) : glyph.name ?? `glyph ${glyph.index}`;
      const contours = rings.map(clean).filter((ring): ring is Vec2[] => ring !== null);
      if (!contours.length) {
        dropped.push(`"${label}": outline collapses to nothing`);
        continue;
      }
      if (contours.length < rings.length) {
        const lost = rings.length - contours.length;
        dropped.push(`"${label}": ${lost} degenerate contour${lost === 1 ? '' : 's'} left out`);
      }
      const count = (counts.get(label) ?? 0) + 1;
      counts.set(label, count);
      objects.push({
        name: count === 1 ? label : `${label} ${count}`,
        color: TEXT_COLOR,
        contours,
        regions: [contours],
        fillRule: 'nonzero',
        direction: 'outward',
        depth: -0.5,
        group,
        bounds: contourBounds(contours),
      });
    }
  }
  for (const char of missing) dropped.unshift(`"${char}": not in ${font.name}`);
  // The first baseline is laid out at y = 0, so it moves as far as any glyph does.
  const laidOut = objects[0]?.bounds.min[1] ?? 0;
  centerArtwork(objects);
  return { objects, dropped, baseline: (objects[0]?.bounds.min[1] ?? 0) - laidOut };
}
