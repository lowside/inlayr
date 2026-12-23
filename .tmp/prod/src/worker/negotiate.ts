/**
 * Accept-header content negotiation for the Worker's Markdown variant.
 *
 * Proactive negotiation per RFC 9110 §12.5.1, scoped to the two document
 * representations the app serves:
 *
 *   - `text/html` — the SPA document (the default, what browsers ask for).
 *   - `text/markdown` — the Markdown-for-agents variant this Worker builds
 *     from the document's own metadata, standing in for Cloudflare's paid
 *     Markdown for Agents service.
 *
 * Rules, in order:
 *
 *   1. A range that *names* a served type elects it; `q=0` on such a range
 *      excludes it. Quality values decide between named types; at equal q a
 *      non-wildcard range beats a wildcard one, and a tie between the two
 *      variants resolves to Markdown — an agent that named Markdown wants it.
 *   2. A wildcard range (either star form) elects the HTML variant only: HTML
 *      is the default representation a wildcard stands for, so no unnamed
 *      request ever receives Markdown.
 *   3. When no range is acceptable, the RFC lets the server answer 406 or
 *      send a default representation. This negotiation answers 406 only when
 *      every offered type was *explicitly excluded* (`q=0`), which is the case
 *      honoring q=0 is about; an Accept header that merely lists unrelated
 *      types (no wildcard, nothing offered named) gets the default HTML, so
 *      existing clients that never asked for Markdown see no behaviour change.
 *   4. No `Accept` header means any representation is acceptable — HTML.
 */

/** Document representations the Worker can produce. */
export type DocumentVariant = 'html' | 'markdown';

/** Negotiation outcome for a document request. */
export type NegotiatedDocument =
  | { variant: DocumentVariant }
  /** No offered type is acceptable (every one was excluded with q=0): answer 406. */
  | { variant: 'none' };

/**
 * The served types per variant. Markdown is listed first so an Accept header
 * naming both variants at the same quality resolves to Markdown.
 */
const SERVED: ReadonlyArray<{ variant: DocumentVariant; type: string; wildcardable: boolean }> = [
  { variant: 'markdown', type: 'text/markdown', wildcardable: false },
  { variant: 'html', type: 'text/html', wildcardable: true },
];

/** One parsed media range from an Accept header. */
interface AcceptRange {
  /** Lower-cased full type; a subtype wildcard collapses to just the type. */
  type: string;
  q: number;
  /** Whether the range used a star for type or subtype. */
  wildcard: boolean;
}

/** Parses the q-value (`;q=0.5`) out of a range's parameter list. */
function qualityOf(params: readonly string[]): number {
  for (const param of params) {
    const eq = param.indexOf('=');
    if (eq < 0 || param.slice(0, eq).trim().toLowerCase() !== 'q') continue;
    const raw = param.slice(eq + 1).trim();
    if (!/^\d{1,3}(?:\.\d+)?$/.test(raw)) continue; // malformed q is ignored
    return Math.min(Number.parseFloat(raw), 1);
  }
  return 1;
}

/** Splits an Accept header into parsed ranges; unparsable parts are skipped. */
function parseAccept(header: string): AcceptRange[] {
  const ranges: AcceptRange[] = [];
  for (const part of header.split(',')) {
    const [mediaRange, ...params] = part.split(';');
    const pieces = mediaRange.trim().toLowerCase().split('/');
    if (pieces.length !== 2) continue;
    const [type, subtype] = pieces;
    if (type === '' || subtype === '') continue;
    ranges.push({
      type: subtype === '*' ? type : `${type}/${subtype}`,
      q: qualityOf(params),
      wildcard: type === '*' || subtype === '*',
    });
  }
  return ranges;
}

/** Whether a parsed range matches a served type, and how specifically. */
function matches(range: AcceptRange, type: string, wildcardable: boolean): boolean {
  if (range.type === type) return true;
  // A wildcard covers the type only when the variant is the default
  // representation a wildcard stands for.
  return wildcardable && range.wildcard && (range.type === '*' || range.type === type.split('/')[0]);
}

/**
 * The best representation for a document request (see the module comment for
 * the precedence and 406 rules).
 */
export function negotiateDocument(accept: string | null): NegotiatedDocument {
  if (accept === null || accept.trim() === '') return { variant: 'html' };
  const ranges = parseAccept(accept);
  if (ranges.length === 0) return { variant: 'html' };

  let bestVariant: DocumentVariant | undefined;
  let bestScore = 0;
  let excludedAny = false;
  for (const { variant, type, wildcardable } of SERVED) {
    let variantScore = 0;
    for (const range of ranges) {
      if (!matches(range, type, wildcardable)) continue;
      if (range.q === 0) {
        excludedAny = true;
        continue;
      }
      // Non-wildcard ranges outrank wildcards at equal q (§12.5.1 precedence).
      const score = range.q * 2 + (range.wildcard ? 0 : 1);
      if (score > variantScore) variantScore = score;
    }
    if (variantScore > bestScore) {
      bestScore = variantScore;
      bestVariant = variant;
    }
  }
  if (bestVariant !== undefined) return { variant: bestVariant };
  // Nothing acceptable was *named*; 406 only when something was explicitly
  // excluded, otherwise send the default representation (§12.5.1 permits it).
  if (excludedAny) return { variant: 'none' };
  return { variant: 'html' };
}
