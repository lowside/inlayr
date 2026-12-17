/**
 * Builds the Markdown representation of an inlayr document.
 *
 * The app is a single-page client: the served HTML document is a shell whose
 * body is one empty `#app` div, so a DOM→Markdown conversion of the *body*
 * would produce an empty page. What the document genuinely says about the app
 * lives in its `head` — title, description, canonical URL, Open Graph and
 * Twitter cards — and this module turns exactly that into Markdown, prefixed
 * with the app's one-line identity, so an agent that asks for
 * `text/markdown` receives a truthful summary of the page instead of the
 * client bundle's mount point.
 *
 * The extraction is deliberately narrow: it reads named attributes it can
 * assert in tests, never free-form scraping of unknown elements, so an HTML
 * restructure changes the Markdown output visibly (and the tests fail)
 * rather than silently.
 */

import { createDocument } from '@mixmark-io/domino';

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
  // The SPA renders nothing server-side: say so, and point the agent at the
  // canonical page for anything interactive. Static sentence, not escaped:
  // it contains no document-derived text and no Markdown metacharacters.
  lines.push(
    'This page is a browser application; its content is rendered by JavaScript in the visitor’s browser, so this Markdown carries the page metadata rather than the rendered app.',
    '',
  );
  const facts: string[] = [];
  if (canonical) facts.push(`- Canonical page: ${canonical}`);
  if (ogImage) facts.push(`- Preview image: ${ogImage}`);
  if (ogDescription && ogDescription !== description) facts.push(`- Summary: ${mdText(ogDescription)}`);
  if (facts.length > 0) lines.push(...facts, '');
  return `${lines.join('\n').trim()}\n`;
}
