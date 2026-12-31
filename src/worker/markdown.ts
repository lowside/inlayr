/**
 * Builds the Markdown representation of an inlayr document.
 *
 * The app is a single-page client: the served HTML document is a shell whose
 * body is one empty `#app` div, so a DOM→Markdown conversion of the *body*
 * would produce an empty page. The Markdown variant therefore carries two
 * truthful parts:
 *
 *   1. The document's own metadata — title, description, canonical URL, the
 *      Open Graph fields — read by name and asserted in tests, never
 *      free-form scraping, so an HTML restructure changes the output
 *      visibly (and the tests fail) rather than silently.
 *   2. The app's product/help content (`site-text.ts`), curated from the
 *      user-facing Welcome, Help and Privacy copy in `src/app/template.ts` and
 *      pinned against it by a sync test, so the agent receives the site's
 *      real text rather than a bare shell summary.
 */

import { createDocument } from '@mixmark-io/domino';
import { renderSiteText } from './site-text';

/** Escapes characters that would otherwise start Markdown structure. */
function mdText(text: string): string {
  return text.replace(/([\\`*_{}[\]<>()#+\-!|])/g, '\\$1');
}

/** Reads one meta element's content, or null when absent or empty. */
function meta(doc: ReturnType<typeof createDocument>, selector: string): string | null {
  const el = doc.querySelector(selector);
  const content = el?.getAttribute('content');
  return content && content.trim() !== '' ? content : null;
}

/**
 * The Markdown body for a served HTML document.
 *
 * Fields absent from the document are omitted rather than faked; only a
 * document with neither title nor description produces nothing useful, and
 * the caller treats that as an error (no Markdown variant at all).
 */
export function markdownFor(html: string): string | null {
  const doc = createDocument(html);
  const title = doc.querySelector('title')?.textContent?.trim() ?? null;
  const description = meta(doc, 'meta[name="description"]');
  if (!title && !description) return null;

  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
  const ogTitle = meta(doc, 'meta[property="og:title"]');
  const ogDescription = meta(doc, 'meta[property="og:description"]');
  const ogImage = meta(doc, 'meta[property="og:image"]');
  const lines: string[] = [];

  lines.push(`# ${mdText(ogTitle ?? title ?? 'inlayr')}`, '');
  if (description) {
    lines.push(mdText(description), '');
  }
  const facts: string[] = [];
  if (canonical) facts.push(`- Canonical page: ${canonical}`);
  if (ogImage) facts.push(`- Preview image: ${ogImage}`);
  if (ogDescription && ogDescription !== description) facts.push(`- Summary: ${mdText(ogDescription)}`);
  if (facts.length > 0) lines.push(...facts, '');

  // The interactive app itself is client-rendered; the site text below is the
  // app's own product/help copy (see site-text.ts), so an agent receives the
  // site's content, not just the page metadata.
  lines.push('', renderSiteText(), '');
  return `${lines.join('\n').trim()}\n`;
}
