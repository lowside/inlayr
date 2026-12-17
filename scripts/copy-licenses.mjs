/**
 * copy-licenses.mjs
 *
 * Copies license texts into public/licenses/ so they are reachable at
 * /licenses/ in the deployed Cloudflare Workers site.
 *
 * Run automatically as part of `npm run build`. Re-run manually when
 * adding a dependency or updating a license file. Commit the result.
 *
 * Sources (single source of truth):
 *   licenses/*.txt          — runtime dependency license texts
 *   THIRD_PARTY_LICENSES.md — the dependency table
 *   src/assets/fonts/AtkinsonHyperlegible-OFL.txt — bundled font license
 */

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync } from 'fs';
import { join, basename } from 'path';

const root = new URL('..', import.meta.url).pathname;
const dest = join(root, 'public', 'licenses');
mkdirSync(dest, { recursive: true });

// Copy dependency license texts.
const licDir = join(root, 'licenses');
for (const file of readdirSync(licDir)) {
  if (file.endsWith('.txt')) {
    copyFileSync(join(licDir, file), join(dest, file));
  }
}

// Copy bundled font license.
copyFileSync(
  join(root, 'src', 'assets', 'fonts', 'AtkinsonHyperlegible-OFL.txt'),
  join(dest, 'AtkinsonHyperlegible-OFL.txt'),
);

// Read THIRD_PARTY_LICENSES.md and render as a simple HTML index page.
const mdContent = readFileSync(join(root, 'THIRD_PARTY_LICENSES.md'), 'utf8');

// Convert the Markdown table rows to HTML rows (best-effort; this table is
// hand-maintained and consistent in format).
function mdTableToHtml(md) {
  const lines = md.split('\n');
  let inTable = false;
  let html = '';
  let isHeader = false;
  for (const line of lines) {
    if (line.startsWith('|')) {
      if (!inTable) {
        html += '<table>\n';
        inTable = true;
        isHeader = true;
      }
      // Skip separator rows (e.g. |---|---|)
      if (/^\|[-| ]+\|$/.test(line)) {
        isHeader = false;
        continue;
      }
      const cells = line.split('|').slice(1, -1);
      const tag = isHeader ? 'th' : 'td';
      html += '<tr>' + cells.map(c => {
        // Convert `code` and [link](url) in cells.
        let cell = c.trim()
          .replace(/`([^`]+)`/g, '<code>$1</code>')
          .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
        return `<${tag}>${cell}</${tag}>`;
      }).join('') + '</tr>\n';
    } else {
      if (inTable) { html += '</table>\n'; inTable = false; }
    }
  }
  if (inTable) html += '</table>\n';
  return html;
}

// Convert the whole document to HTML sections.
function mdToHtml(md) {
  let html = '';
  const lines = md.split('\n');
  let inTable = false;
  let tableLines = [];

  function flushTable() {
    if (tableLines.length) {
      html += mdTableToHtml(tableLines.join('\n'));
      tableLines = [];
      inTable = false;
    }
  }

  for (const line of lines) {
    if (line.startsWith('|')) {
      inTable = true;
      tableLines.push(line);
    } else {
      flushTable();
      if (line.startsWith('## ')) {
        html += `<h2>${line.slice(3)}</h2>\n`;
      } else if (line.startsWith('# ')) {
        html += `<h1>${line.slice(2)}</h1>\n`;
      } else if (line.trim() === '') {
        // ignore blank lines
      } else {
        // Inline formatting.
        let p = line
          .replace(/`([^`]+)`/g, '<code>$1</code>')
          .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
        html += `<p>${p}</p>\n`;
      }
    }
  }
  flushTable();
  return html;
}

const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Third-party licenses — inlayr</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 900px; margin: 2rem auto; padding: 0 1rem; color: #cdd6f4; background: #1e1e2e; }
    h1, h2 { color: #cba6f7; }
    a { color: #89b4fa; }
    table { border-collapse: collapse; width: 100%; margin: 1em 0; }
    th, td { border: 1px solid #45475a; padding: 0.4em 0.8em; text-align: left; }
    th { background: #313244; }
    code { background: #313244; padding: 0.1em 0.3em; border-radius: 3px; }
    p { line-height: 1.6; }
    nav { margin: 2rem 0 1rem; }
    nav a { margin-right: 1em; }
    footer { margin-top: 3rem; font-size: 0.85em; color: #585b70; }
  </style>
</head>
<body>
${mdToHtml(mdContent)}
<nav>
  <strong>License texts:</strong>
  <a href="three-MIT.txt">three (MIT)</a>
  <a href="manifold-3d-Apache-2.0.txt">manifold-3d (Apache-2.0)</a>
  <a href="opentype-MIT.txt">opentype.js (MIT)</a>
  <a href="fflate-MIT.txt">fflate (MIT)</a>
  <a href="domino-BSD-2-Clause-MIT.txt">@mixmark-io/domino (BSD-2-Clause AND MIT)</a>
  <a href="AtkinsonHyperlegible-OFL.txt">Atkinson Hyperlegible (OFL 1.1)</a>
</nav>
<footer>Generated from <code>THIRD_PARTY_LICENSES.md</code> and <code>licenses/</code>.</footer>
</body>
</html>
`;

writeFileSync(join(dest, 'index.html'), indexHtml, 'utf8');
console.log('public/licenses/ updated.');
