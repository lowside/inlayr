/**
 * Guards the bundled example artwork: it is the inlayr logo lockup, and the
 * importer must read it as one app group per fill colour with the letter
 * counters as real holes.
 *
 * The file is hand-built from `src/assets/images/logo-lockup_pure_vector.svg`,
 * so the checks here also pin the edits that file needs to import well: no
 * CSS class or `var()` fill (neither resolves in an imported document), the
 * wordmark merged into one compound path, and non-overlapping cube colours.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import createManifold from 'manifold-3d';
import { parseArtwork } from '../src/core/svg-artwork';
import { artworkBounds, centerArtwork, fitScale, fitScaleInBox, groupsFromSvg } from '../src/core/groups';

const root = fileURLToPath(new URL('..', import.meta.url));
const example = readFileSync(`${root}/public/examples/inlayr-lockup.svg`, 'utf8');
const intro = readFileSync(`${root}/public/examples/intro.svg`, 'utf8');
const source = readFileSync(`${root}/src/assets/images/logo-lockup_pure_vector.svg`, 'utf8');

const dom = new JSDOM('<!doctype html><html></html>');
const parse = (text: string) =>
  parseArtwork(text, { DOMParser: dom.window.DOMParser as unknown as typeof globalThis.DOMParser });

const imported = () => {
  const parsed = parse(example);
  centerArtwork(parsed.objects);
  return { parsed, groups: groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name)) };
};


describe('bundled example artwork', () => {
  it('imports as one group per fill colour, named for the part of the mark it is', () => {
    const { groups } = imported();
    expect(groups.map((group) => group.name)).toEqual([
      'cube-top', 'cube-left', 'cube-right', 'inlay-top', 'inlay-side', 'wordmark',
    ]);
    // Each group's colour is the fill its shapes inherit, not a fallback.
    expect(groups.map((group) => group.color)).toEqual([
      '#545b66', '#3e444d', '#2e323a', '#b8f200', '#99cc00', '#18191c',
    ]);
  });

  it('keeps the two lime accents in one group rather than splitting them by object', () => {
    const { groups } = imported();
    const inlayTop = groups.find((group) => group.name === 'inlay-top')!;
    expect(inlayTop.objects).toHaveLength(2);
  });

  it('carries no CSS fill the importer cannot resolve', () => {
    expect(example).not.toContain('<style');
    expect(example).not.toContain('class=');
    expect(example).not.toContain('var(--');
    expect(example).not.toContain('@media');
  });

  it('merges the wordmark into one compound path whose counter is a hole', () => {
    // Uncentred, so the rings can be matched against the source's own coordinates.
    const wordmark = parse(example).objects.find((object) => object.name === 'wordmark-path')!;
    expect(wordmark.contours).toHaveLength(8);
    // Mapped space is y-up, so a source y of 58.6–74.5 arrives negative.
    const bounds = (ring: [number, number][]) => {
      const xs = ring.map(([x]) => x), ys = ring.map(([, y]) => y);
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    };
    // Ring around "a"'s counter: source x 233.5–246.3, y 58.6–74.5.
    const counter = wordmark.contours.find((ring) => {
      const [x0, x1, y0, y1] = bounds(ring);
      return x0 > 233 && x1 < 247 && y0 > -75 && y1 < -58;
    });
    expect(counter).toBeTruthy();
    // Its glyph (source x 222.2–257.6) contains it, which is what makes it a hole
    // under the group's evenodd rule rather than a second filled shape.
    const glyph = wordmark.contours.find((ring) => {
      const [x0, x1, y0, y1] = bounds(ring);
      return x0 > 222 && x1 < 258 && y0 > -82 && y1 < -45 && ring !== counter;
    })!;
    expect(glyph.length).toBeGreaterThan(counter!.length);
    const [gx0, gx1, gy0, gy1] = bounds(glyph), [cx0, cx1, cy0, cy1] = bounds(counter!);
    expect([cx0 > gx0, cx1 < gx1, cy0 > gy0, cy1 < gy1]).toEqual([true, true, true, true]);
  });

  it('preserves the visible cube colours without overlapping lime and gray bodies', async () => {
    const wasm = await createManifold();
    wasm.setup();
    const original = parse(source).objects;
    const updated = parse(example).objects;
    const colors = ['#545b66', '#3e444d', '#2e323a', '#b8f200', '#99cc00'];
    const section = (objects: typeof original, color: string) => {
      const parts = objects.filter((object) => object.color.toLowerCase() === color)
        .flatMap((object) => object.regions.map((region) =>
          object.fillRule === 'evenodd' ? wasm.CrossSection.evenOdd(region) : wasm.CrossSection.nonZero(region)));
      const result = wasm.CrossSection.union(parts);
      parts.forEach((part) => part.delete());
      return result;
    };
    const originalSections = colors.map((color) => section(original, color));
    const updatedSections = colors.map((color) => section(updated, color));
    const lime = wasm.CrossSection.union(originalSections.slice(3));
    for (let i = 0; i < colors.length; i++) {
      expect(originalSections[i].area(), `${colors[i]} original area`).toBeGreaterThan(0);
      const expected = i < 3 ? originalSections[i].subtract(lime) : originalSections[i];
      const missing = expected.subtract(updatedSections[i]);
      const extra = updatedSections[i].subtract(expected);
      expect(missing.area(), `${colors[i]} missing area`).toBeCloseTo(0, 5);
      expect(extra.area(), `${colors[i]} extra area`).toBeCloseTo(0, 5);
      missing.delete();
      extra.delete();
      if (i < 3) {
        const overlap = updatedSections[i].intersect(lime);
        expect(overlap.area(), `${colors[i]} overlaps lime`).toBeCloseTo(0, 5);
        overlap.delete();
        expected.delete();
      }
    }
    lime.delete();
    originalSections.forEach((value) => value.delete());
    updatedSections.forEach((value) => value.delete());
  });

  it('retains the original wordmark path', () => {
    const parser = new dom.window.DOMParser();
    const originalPath = parser.parseFromString(source, 'image/svg+xml').querySelector('path');
    const examplePath = parser.parseFromString(example, 'image/svg+xml').querySelector('#wordmark-path');
    expect(examplePath?.getAttribute('d')).toBe(originalPath?.getAttribute('d'));
  });

  it('imports as drawn, so loading either example shows no import notes', () => {
    const { parsed } = imported();
    expect(parsed.strokeObjects).toBe(0);
    expect(parsed.notes).toEqual([]);
    expect(parse(intro).notes).toEqual([]);
  });

  it('fills most of a 60x25 mm face once fitted by its bounding box', () => {
    // The app's default fit uses the face radius, which under-sizes this 2.9:1
    // artwork; loadExample re-fits the box, so this pins the difference.
    const objects = imported().groups.flatMap((group) => group.objects);
    const { min, max } = artworkBounds(objects);
    const width = max[0] - min[0];
    const scale = fitScaleInBox(objects, { width: 60, height: 25 });
    expect(scale * width).toBeCloseTo(54, 6);
    // The radius fit the importer applies on its own would leave it far smaller.
    expect(fitScale(objects, 30) * width).toBeLessThan(40);
  });
});
