/**
 * The slice of opentype.js inlayr uses. The package ships no types; the ESM
 * build is imported by path because the package has no `exports` map and its
 * `main` is a UMD bundle without named exports in node.
 */
declare module 'opentype.js/dist/opentype.mjs' {
  export interface PathCommand {
    type: 'M' | 'L' | 'Q' | 'C' | 'Z';
    x?: number; y?: number;
    x1?: number; y1?: number;
    x2?: number; y2?: number;
  }

  export class Path {
    commands: PathCommand[];
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    quadraticCurveTo(x1: number, y1: number, x: number, y: number): void;
    bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void;
    close(): void;
  }

  export class Glyph {
    constructor(options: { name: string; unicode?: number; advanceWidth?: number; path?: Path });
    name: string | null;
    index: number;
    unicode?: number;
    advanceWidth?: number;
    getPath(x: number, y: number, fontSize: number): Path;
    getBoundingBox(): { x1: number; y1: number; x2: number; y2: number };
  }

  export interface RenderOptions {
    kerning?: boolean;
    /** Extra advance after every glyph, in em. */
    letterSpacing?: number;
  }

  export class Font {
    constructor(options: {
      familyName: string; styleName: string; unitsPerEm: number;
      ascender: number; descender: number; glyphs: Glyph[];
    });
    unitsPerEm: number;
    ascender: number;
    descender: number;
    outlinesFormat: 'truetype' | 'cff';
    tables: { os2?: { sCapHeight?: number }; hhea?: { lineGap?: number } };
    charToGlyph(char: string): Glyph;
    forEachGlyph(
      text: string, x: number, y: number, fontSize: number, options: RenderOptions,
      callback: (glyph: Glyph, x: number, y: number, fontSize: number) => void,
    ): number;
    getEnglishName(name: string): string | undefined;
    toArrayBuffer(): ArrayBuffer;
  }

  export function parse(buffer: ArrayBuffer): Font;
}
