/**
 * Binary STL writer for e2e fixtures.
 *
 * The box is deliberately **offset from the world origin**. A box centred on the
 * origin has an identity face basis on its top face, which hid five real bugs in
 * the placement maths: a double-subtracted face origin, a missing inverse in the
 * draft matrix, and drag deltas converted in the wrong units all pass with an
 * identity basis and fail on a real model.
 */

export const BOX_OFFSET: [number, number, number] = [40, 25, 7];

export function boxStl(width = 20, depth = 20, height = 10, offset: [number, number, number] = BOX_OFFSET): Uint8Array {
  const hx = width / 2, hy = depth / 2;
  // z from -height to 0 before the offset, so the top face sits on z = offset[2].
  const v = [
    [-hx, -hy, -height], [hx, -hy, -height], [hx, hy, -height], [-hx, hy, -height],
    [-hx, -hy, 0], [hx, -hy, 0], [hx, hy, 0], [-hx, hy, 0],
  ].map(([x, y, z]) => [x + offset[0], y + offset[1], z + offset[2]]);
  const faces: [number, number, number][] = [
    [0, 2, 1], [0, 3, 2], // bottom
    [4, 5, 6], [4, 6, 7], // top
    [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
    [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
  ];
  const buffer = new ArrayBuffer(84 + faces.length * 50);
  const view = new DataView(buffer);
  view.setUint32(80, faces.length, true);
  faces.forEach((face, index) => {
    let at = 84 + index * 50 + 12;
    for (const vertex of face) {
      for (let axis = 0; axis < 3; axis++) {
        view.setFloat32(at, v[vertex][axis], true);
        at += 4;
      }
    }
  });
  return new Uint8Array(buffer);
}

export const twoGroupsSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30">
  <g id="red"><rect x="-8" y="-8" width="6" height="6" fill="#ff0000"/></g>
  <g id="green"><rect x="2" y="2" width="6" height="6" fill="#00ff00"/></g>
</svg>`;

/**
 * Three overlapping groups for the picker and hover specs (spec 0011).
 *
 * A is drawn first and C last, so at the shared centre the topmost group is C and
 * the picker must offer C, B, A in that order. Each rectangle is a distinct colour
 * so a screenshot check can tell them apart.
 */
export const overlappingGroupsSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 24 24">
  <g id="A"><rect x="-7" y="-7" width="8" height="8" fill="#ff0000"/></g>
  <g id="B"><rect x="-4" y="-4" width="8" height="8" fill="#00ff00"/></g>
  <g id="C"><rect x="-1" y="-1" width="6" height="6" fill="#0000ff"/></g>
</svg>`;

export const oneGroupSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 20 20">
  <g id="wolf"><circle cx="0" cy="0" r="5" fill="#808080"/></g>
</svg>`;

/**
 * Imports as two shapes in one group with one difference (spec 0039): the picture
 * is left out. The unpainted background was a solid until reading 3 (Part 2).
 */
export const mixedSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="art">
  <rect id="background" width="100" height="100" fill="none"/>
  <rect id="square" x="20" y="20" width="30" height="30" fill="#ff0000"/>
  <line id="rule" x1="10" y1="80" x2="90" y2="80" stroke="#0000ff" stroke-width="4"/>
  <image id="photo" x="60" y="20" width="20" height="20" href="data:image/gif;base64,R0lGODlhAQABAAAAACw="/>
</g></svg>`;
