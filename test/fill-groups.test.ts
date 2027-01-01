/** Spec 0056: By fill colour prints later shapes on top, and a group starts in the colour it shows most. */
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { assignSlots, sourcePalette } from '../src/core/filaments';
import { MAX_COMPARED_POINTS, splitCovered } from '../src/core/fill-groups';
import { kernelReady, manifoldKernel } from '../src/core/geometry';
import { dominantColor, groupsByColor, inDrawingOrder, type Group } from '../src/core/groups';
import { parse, serialize } from '../src/core/project';
import {
  addArtwork, createFace, importArtwork, regroupObjects, restoreWorkspace, type FaceWork, type Workspace,
} from '../src/core/workspace';
import { boxSolid, detailedSvg, FACE, FRAME, toMesh } from './fixtures';

await kernelReady;
const options = { DOMParser: new JSDOM().window.DOMParser as unknown as typeof globalThis.DOMParser };
const svg = (shapes: string, size = 100) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">${shapes}</svg>`;
const rect = (id: string, fill: string, x: number, y: number, width: number, height: number) =>
  `<rect id="${id}" fill="${fill}" x="${x}" y="${y}" width="${width}" height="${height}"/>`;
const RED = '#ff0000', WHITE = '#ffffff', BLUE = '#0000ff';

function faceOf(...files: string[]): FaceWork {
  const face = createFace({ frame: FRAME, contours: FACE, triangles: [0], picker: 2, balance: [0, 0] }, 'Top');
  files.forEach((text, i) => (i ? addArtwork : importArtwork)(face, text, `${i}.svg`, 'fill', options));
  return face;
}

const byFill = (face: FaceWork) => splitCovered(regroupObjects(face, groupsByColor), face.objects) as Group[];
const listed = (face: FaceWork) => byFill(face).map((group) => `${group.name}: ${group.objects.map((object) => object.name).join(' ')}`);

describe('By fill colour', () => {
  const flag = svg([0, 1, 2, 3, 4].map((i) => rect(`stripe${i}`, i % 2 ? WHITE : RED, 0, i * 20, 100, 20)).join('') +
    rect('corner', BLUE, 0, 0, 50, 60) + rect('star1', WHITE, 10, 10, 5, 5) + rect('star2', WHITE, 30, 40, 5, 5));

  it('gives the stars of a flag their own group after the blue corner, on the slot of the stripes', () => {
    const face = faceOf(flag);
    face.groups = byFill(face);
    expect(face.groups.map((group) => [group.name, group.objects.length])).toEqual([['Red', 3], ['White', 2], ['Blue', 1], ['White', 2]]);
    const workspace: Workspace = { faces: [face], activeFaceId: face.id, ...sourcePalette() };
    assignSlots(workspace);
    const [, stripes, , stars] = face.groups;
    expect(stars.slot).toBe(stripes.slot);
    expect(stars.id).not.toBe(stripes.id);
    expect(stars.placement).toEqual(stripes.placement);
    // The order holds when a later change sorts the list again.
    expect(inDrawingOrder(face.groups, face.objects)).toEqual(face.groups);
    addArtwork(face, svg(rect('extra', RED, 0, 0, 9, 9)), 'more.svg', 'fill', options);
    expect(face.groups.slice(0, 4).map((group) => group.name)).toEqual(['Red', 'White', 'Blue', 'White']);
  });

  it('keeps one group per colour when nothing covers a shape of another colour drawn in between', () => {
    // Edge to edge, a rounding error over the edge, and a disc in the hole of a ring.
    expect(listed(faceOf(svg(rect('a', RED, 0, 0, 20, 20) + rect('b', BLUE, 20, 0, 20, 20) + rect('c', RED, 40, 0, 20, 20) +
      rect('d', BLUE, 59.99, 0, 20, 20))))).toEqual(['Red: a c', 'Blue: b d']);
    expect(listed(faceOf(svg(`<circle id="disc" cx="50" cy="50" r="20" fill="${BLUE}"/><path id="other" fill="${RED}" d="M0 0h9v9h-9z"/>
      <path id="ring" fill="${RED}" fill-rule="evenodd" d="M10 10h80v80h-80zM25 25h50v50h-50z"/>`)))).toEqual(['Blue: disc', 'Red: other ring']);
  });

  it('splits only the shapes on top, as often as the colours alternate', () => {
    expect(listed(faceOf(svg(rect('a', RED, 0, 0, 90, 90) + rect('b', BLUE, 10, 10, 60, 60) + rect('c', RED, 20, 20, 40, 40) +
      rect('d', BLUE, 30, 30, 20, 20) + rect('aside', RED, 92, 92, 8, 8)))))
      .toEqual(['Red: a aside', 'Blue: b', 'Red: c', 'Blue: d']);
  });

  it('makes 8 extra groups at most, and stops at the shape that needs a ninth', () => {
    // Squares inside each other in two colours: each one after the second needs an extra group.
    const nested = (count: number) => faceOf(svg(Array.from({ length: count }, (_, i) =>
      rect(`s${i}`, i % 2 ? BLUE : RED, i * 2, i * 2, 100 - i * 4, 100 - i * 4)).join('')));
    expect(byFill(nested(10)).map((group) => group.name)).toEqual(Array.from({ length: 10 }, (_, i) => (i % 2 ? 'Blue' : 'Red')));
    const over = nested(12);
    const groups = regroupObjects(over, groupsByColor);
    Object.defineProperty(over.objects[11], 'regions', { get() { throw new Error('measured after the limit was passed'); } });
    expect(splitCovered(groups, over.objects)).toBe('too-many-groups');
    expect(groups.map((group) => [group.name, group.objects.length])).toEqual([['Red', 6], ['Blue', 6]]);
  });

  it('compares 5 million points at most in one action, and stops at the pair that passes that', () => {
    const face = faceOf(svg(rect('a', RED, 0, 0, 90, 90) + rect('b', BLUE, 10, 10, 60, 60) + rect('c', RED, 20, 20, 40, 40) +
      rect('apart', RED, 92, 92, 8, 8) + rect('d', BLUE, 30, 30, 20, 20)));
    const groups = regroupObjects(face, groupsByColor);
    const names = (from: number) => {
      const compared = { points: from };
      const result = splitCovered(groups, face.objects, compared);
      return [Array.isArray(result) ? result.map((group) => group.name) : result, compared.points - from];
    };
    // Two pairs of squares overlap, c on b and d on c: 5 points a square, as a ring
    // ends where it starts. The box of the one aside is clear of the others.
    expect(MAX_COMPARED_POINTS).toBe(5_000_000);
    expect(names(0)).toEqual([['Red', 'Blue', 'Red', 'Blue'], 20]);
    expect(names(MAX_COMPARED_POINTS - 20)).toEqual([['Red', 'Blue', 'Red', 'Blue'], 20]);
    expect(names(MAX_COMPARED_POINTS - 19)).toEqual(['too-detailed', 20]);
    // Used up by an earlier drawing of the same action: nothing more is compared.
    expect(names(MAX_COMPARED_POINTS)).toEqual(['too-detailed', 10]);
    expect(groups.map((group) => [group.name, group.objects.length])).toEqual([['Red', 3], ['Blue', 2]]);
  });

  it('keeps one group per colour however detailed the drawing is, when no colours overlap', () => {
    const split = (text: string, from = 0) => {
      const face = faceOf(text);
      const groups = regroupObjects(face, groupsByColor);
      const result = splitCovered(groups, face.objects, { points: from });
      return result === groups ? 'as they were' : Array.isArray(result) ? result.map((group) => `${group.name} ${group.objects.length}`) : result;
    };
    // About 6.4 million points, were every pair compared.
    const apart = detailedSvg(40, 2000, false);
    expect(split(apart)).toBe('as they were');
    expect(split(apart, MAX_COMPARED_POINTS)).toBe('as they were');
    // Colours that run into each other by a rounding error, more in total than 1/1000 of the smallest shape.
    const edges = Array.from({ length: 50 }, (_, i) => rect(`e${i}`, i % 2 ? BLUE : RED, i * 2, 0, 2.0005, 60)).join('');
    expect(split(svg(edges + rect('dot', RED, 50, 90, 1, 1)), MAX_COMPARED_POINTS)).toBe('as they were');
    // One mark at the end of the drawing, on a band of the other colour.
    const marked = (text: string) => text.replace('</svg>', `${rect('mark', RED, 28, 40, 9, 9)}</svg>`);
    expect(split(marked(detailedSvg(20, 1000, false)))).toEqual(['Red 21', 'Blue 20', 'Red 1']);
    expect(split(marked(apart))).toBe('too-detailed');
  });

  it('sees shapes of two SVGs with different scales where they print', () => {
    // The second drawing is smaller on the face than its own units say, so only its scale tells what it covers.
    const face = faceOf(svg(rect('back', RED, 0, 0, 100, 100) + rect('middle', BLUE, 20, 20, 60, 60)),
      svg(rect('top', RED, 0, 0, 1000, 1000), 1000));
    const [red, , top] = byFill(face);
    expect(listed(face)).toEqual(['Red: back', 'Blue: middle', 'Red: top']);
    expect(top.placement.scaleX).not.toBeCloseTo(red.placement.scaleX, 3);
    // Blue drawn last in the small drawing covers the red one below it.
    expect(listed(faceOf(svg(rect('back', BLUE, 0, 0, 100, 100)), svg(rect('plate', RED, 0, 0, 1000, 1000) +
      rect('mark', BLUE, 400, 400, 200, 200), 1000)))).toEqual(['Blue: back', 'Red: plate', 'Blue: mark']);
  });
});

describe('starting colour', () => {
  const TAN = '#d2b48c', GREEN = '#008000';
  const colourOf = (shapes: string) => dominantColor(faceOf(svg(shapes)).objects);
  const decal = svg(rect('bar', GREEN, 0, 40, 100, 20) + rect('line1', TAN, 0, 30, 100, 0.5) + rect('line2', TAN, 0, 70, 100, 0.5));

  it('is the colour that shows the most area, not the one with the most shapes', () => {
    expect(faceOf(decal).groups.map((group) => group.color)).toEqual([GREEN]);
    // Covered by a later shape, open through a hole, and equal areas.
    expect(colourOf(rect('backing', TAN, 0, 0, 100, 100) + rect('front', GREEN, 5, 5, 90, 90))).toBe(GREEN);
    expect(colourOf(`<path fill="${TAN}" fill-rule="evenodd" d="M0 0h100v100h-100zM5 5h90v90h-90z"/>${rect('small', GREEN, 30, 30, 50, 50)}`)).toBe(GREEN);
    expect(colourOf(rect('first', TAN, 0, 0, 30.1, 30.1) + rect('second', GREEN, 50.3, 41.7, 30.1, 30.1))).toBe(TAN);
    // Lines alone, thinner than any fixed sampling step.
    expect(colourOf(rect('thin', TAN, 0, 0, 100, 0.01) + rect('thick', GREEN, 0, 99, 100, 0.02))).toBe(GREEN);
    expect(dominantColor([])).toBe('#ffffff');
  });

  it('leaves the groups and colours of a saved project alone', async () => {
    const face = faceOf(decal);
    // As a version that counted shapes, and hid the shapes on top, would have saved it.
    face.groups[0].color = TAN;
    const workspace: Workspace = { faces: [face], activeFaceId: face.id, ...sourcePalette() };
    assignSlots(workspace);
    const { project } = await parse(await serialize({ ...workspace, model: { name: 'box.stl', bytes: new Uint8Array([1]) } }));
    const solid = boxSolid(manifoldKernel());
    const mesh = toMesh(solid);
    solid.delete();
    const [group, ...others] = restoreWorkspace(project, mesh, options).faces[0].groups;
    expect(others).toEqual([]);
    expect(group).toMatchObject({ name: face.groups[0].name, color: TAN, slot: face.groups[0].slot });
    expect(group.objects).toHaveLength(3);
  });
});
