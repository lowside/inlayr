import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Branding drift guard: the UI must stay on the palette and mark documented in
 * docs/branding.md. These tests read the source, doc and public assets and fail
 * when the token values, the accent, the header mark, or the root-served icon
 * wiring drift out of sync.
 */

const root = fileURLToPath(new URL('..', import.meta.url));

const read = (rel: string) => readFileSync(`${root}/${rel}`, 'utf8');
// style.css is only the ordered list of the surface files; read what it imports.
const styleImports = [...read('src/app/style.css').matchAll(/^@import '\.\/styles\/([\w-]+\.css)';$/gm)]
  .map((m) => m[1]);
const styleCss = styleImports.map((file) => read(`src/app/styles/${file}`)).join('');
const templateTs = read('src/app/template.ts');
const viewportTs = read('src/app/viewport.ts');
const viewCubeTs = read('src/app/view-cube.ts');
const indexHtml = read('index.html');
const brandingMd = read('docs/branding.md');

/** `--token` -> hexes, parsed from a Markdown table or CSS `:root` block. */
function tokens(text: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  // CSS: `--a:#111111;--b:#222222` — one hex right after each token name.
  for (const m of text.matchAll(/--([a-z-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)) {
    const name = `--${m[1]}`;
    const values = map.get(name) ?? [];
    values.push(m[2]);
    map.set(name, values);
  }
  // Markdown table rows: `| --token | #hex | role |` — hexes on the token's row.
  const rows = text.split('\n').filter((line) => line.includes('--'));
  for (const line of rows) {
    const hexes = [...line.matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => m[0]);
    if (!hexes.length) continue;
    for (const m of line.matchAll(/--[a-z-]+/g)) {
      if (!map.has(m[0])) map.set(m[0], hexes);
    }
  }
  return map;
}

const docTokens = tokens(brandingMd);
const cssTokens = tokens(styleCss);

// Tokens whose documented value is a single hex (the cube and the inlay accent).
const SINGLE = ['--cube-top', '--cube-left', '--cube-right', '--inlay-top', '--inlay-side'];
// Tokens the doc gives a light and a dark value for; the app may use either.
const DUAL = ['--inlayr-text', '--surface-bg'];

describe('the style checks see every stylesheet', () => {
  it('style.css imports each file in styles/ exactly once, and holds no rules itself', () => {
    expect([...styleImports].sort()).toEqual(readdirSync(`${root}/src/app/styles`).sort());
    const rest = read('src/app/style.css').replace(/\/\*[\s\S]*?\*\/|^@import .*;$/gm, '');
    expect(rest.trim()).toBe('');
  });
});

describe('branding tokens match docs/branding.md', () => {
  for (const token of SINGLE) {
    it(`${token} equals its documented value`, () => {
      const doc = docTokens.get(token);
      expect(doc, `${token} missing from docs/branding.md`).toBeTruthy();
      expect(doc?.length, `${token} should have one documented hex`).toBe(1);
      expect(cssTokens.get(token)).toEqual(doc);
    });
  }

  for (const token of DUAL) {
    it(`${token} uses one of its two documented values`, () => {
      const doc = docTokens.get(token);
      expect(doc, `${token} missing from docs/branding.md`).toBeTruthy();
      expect(doc?.length).toBe(2);
      expect(doc).toContain(cssTokens.get(token)?.[0]);
    });
  }

  it('the UI accent follows the inlay accent', () => {
    expect(cssTokens.get('--accent')).toEqual(cssTokens.get('--inlay-top'));
  });
});

describe('the old cyan accent has no drift-back path', () => {
  it('no #00ddff accent remains in the app styles or 3D view', () => {
    for (const source of [styleCss, viewportTs, viewCubeTs]) {
      expect(source.toLowerCase()).not.toContain('00ddff');
    }
  });
});

describe('header renders the logo lockup', () => {
  it('template.ts imports and renders the lockup inside an accessible h1', () => {
    expect(templateTs).toContain("import lockupRaw from '../assets/images/logo-lockup.svg?raw'");
    expect(templateTs).toContain('<h1 class="app-logo" aria-label="inlayr">');
    expect(templateTs).toContain('${lockupRaw}');
  });

  it('the referenced lockup asset exists', () => {
    expect(existsSync(`${root}/src/assets/images/logo-lockup.svg`)).toBe(true);
  });
});

describe('head wiring and root-served assets', () => {
  it('index.html wires the manifest, favicons, og image and theme colour', () => {
    expect(indexHtml).toContain('rel="manifest" href="/site.webmanifest"');
    expect(indexHtml).toContain('href="/favicon-16.svg"');
    expect(indexHtml).toContain('href="/logo-mark.svg"');
    expect(indexHtml).toContain('property="og:image" content="%VITE_SITE_URL%/og-image.png"');
    expect(indexHtml).toContain('name="twitter:image" content="%VITE_SITE_URL%/og-image.png"');
    expect(indexHtml).toContain('name="theme-color" content="#18191C"');
  });

  it('every absolute asset the head references exists under public/', () => {
    const refs = new Set<string>();
    for (const m of indexHtml.matchAll(/href="(\/[^"]+)"/g)) refs.add(m[1]);
    for (const m of indexHtml.matchAll(/(?:og:image|twitter:image)" content="(\/[^"]+)"/g)) refs.add(m[1]);
    for (const m of indexHtml.matchAll(/rel="manifest" href="(\/[^"]+)"/g)) refs.add(m[1]);
    expect(refs.size).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(existsSync(`${root}/public${ref}`), `public${ref} referenced but missing`).toBe(true);
    }
  });
});
