/**
 * Download names derived from what is open.
 *
 * The browser writes whatever name it is given, so a project called
 * `Ruby: v2/final` must not produce a path separator or a name Windows refuses.
 */

const CORRECTED = ' (corrected)';

/** The name of a job opened without all the faces its file has, so a save or draft keeps the original. */
export function correctedName(stem: string): string {
  return safeStem(stem).slice(0, MAX_STEM - CORRECTED.length).trimEnd() + CORRECTED;
}

/** Characters no common filesystem accepts in a name, plus control characters. */
const UNSAFE = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;
/** Device names Windows reserves with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_STEM = 100;

/** A file name without its last extension: `walk-project.inlayr` → `walk-project`. */
export function fileStem(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * A stem safe to download on Windows, macOS and Linux: runs of whitespace become
 * one space, other unsafe characters `-`, leading and trailing dots and spaces are
 * dropped, and the length is capped. Empty input falls back to `inlayr`.
 */
export function safeStem(stem: string): string {
  const cleaned = stem
    .replace(/\s+/g, ' ')
    .replace(UNSAFE, '-')
    .slice(0, MAX_STEM)
    .replace(/^[\s.]+|[\s.]+$/g, '');
  if (!cleaned) return 'inlayr';
  return RESERVED.test(cleaned) ? `${cleaned}_` : cleaned;
}
