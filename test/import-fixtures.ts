/** One SVG construct per import note (spec 0039 AC1), each beside a plain rectangle. */
export const svg = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">${body}</svg>`;

const plain = '<rect id="plain" x="60" y="60" width="20" height="20" fill="#336699"/>';
const beside = (body: string): string => svg(`${body}${plain}`);

export const noteFixtures = {
  text: { svg: beside('<text id="label" x="5" y="20">Hi</text>'), names: ['#label'] },
  image: { svg: beside('<image id="photo" width="10" height="10" xlink:href="data:,"/>'), names: ['#photo'] },
  'broken-link': { svg: beside('<use id="ghost" xlink:href="#missing"/>'), names: ['#ghost'] },
  // Zero width: the one straight stroke that has no body to build (spec 0039 Part 1).
  'stroke-lost': { svg: beside('<path id="hair" d="M0 0H50" fill="none" stroke="#000" stroke-width="0"/>'), names: ['#hair'] },
  'no-area': { svg: beside('<line id="bare" x2="50"/>'), names: ['#bare'] },
  'stroke-dropped': { svg: beside('<circle id="ringed" cx="20" cy="20" r="10" fill="#f00" stroke="#00f"/>'), names: ['#ringed'] },
  'stroke-filled': { svg: beside('<path id="frame" d="M2 2H12V12H2Z" fill="none" stroke="#f00"/>'), names: ['#frame'] },
  paint: {
    svg: beside('<defs><linearGradient id="fade"><stop stop-color="#f00"/></linearGradient></defs><rect id="shaded" width="10" height="10" fill="url(#fade)"/>'),
    names: ['#shaded'],
  },
  clip: {
    svg: beside('<defs><clipPath id="cut"><circle r="5"/></clipPath></defs><g clip-path="url(#cut)"><rect id="cropped" width="10" height="10" fill="#0f0"/></g>'),
    names: ['#cropped'],
  },
  realigned: { svg: beside('<g id="parked"><rect x="360" y="60" width="20" height="20" fill="#f00"/></g>'), names: ['#parked'] },
  hidden: { svg: beside('<g id="guides" style="display:none"><rect width="10" height="10" fill="#f00"/></g>'), names: ['#guides'] },
  unpainted: { svg: beside('<rect id="background" width="100" height="100" fill="none"/>'), names: ['#background'] },
  definition: { svg: beside('<mask id="fog"><rect width="10" height="10" fill="#fff"/></mask>'), names: ['#fog'] },
};

/** Strokes c07ac9d imported. Reading 1 keeps these exact rings; reading 2 only the filled ones. */
export const strokeFixtures = {
  square: svg('<path d="M2 2H12V12H2Z" fill="none" stroke="#f00"/>'),
  triangle: svg('<polygon points="10,10 30,10 20,30" fill="none" stroke="#f00"/>'),
  // The turn whose ring the walk finds; its mirror image is the one that was dropped.
  elbow: svg('<path d="M0 20H50V0" fill="none" stroke="#000" stroke-width="2"/>'),
  bends: svg('<path d="M0 0L20 0L20 20L40 20" fill="none" stroke="#000" stroke-width="2"/>'),
  curve: svg('<path d="M0 0C10 30 40 30 50 0" fill="none" stroke="#000" stroke-width="2"/>'),
  roundCap: svg('<path d="M0 0H50" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round"/>'),
  roundJoin: svg('<path d="M0 0H50V20" fill="none" stroke="#000" stroke-width="2" stroke-linejoin="round"/>'),
  zeroWidthBends: svg('<path d="M0 0L20 0L20 20L40 20" fill="none" stroke="#000" stroke-width="0"/>'),
  filledElbow: svg('<path d="M0 0H50V20" stroke="#f00" stroke-width="2"/>'),
};

const line = (id: string, d: string, attributes = '', y = 0): string =>
  `<path id="${id}" transform="translate(0 ${y})" d="${d}" fill="none" stroke="#000" stroke-width="2" ${attributes}/>`;

/** One group of strokes c07ac9d built wrongly: every open kind, and squares drawn both ways. */
export const brokenStrokesSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 200"><g id="lines">${[
  line('cap', 'M0 0H50', 'stroke-linecap="round"'),
  line('elbow', 'M0 20H50V0', '', 10),
  line('join', 'M0 0H50V20', 'stroke-linejoin="round"', 40),
  line('bends', 'M0 0L20 0L20 20L40 20', '', 70),
  line('curve', 'M0 0C10 30 40 30 50 0', '', 100),
  line('frame', 'M2 2H12V12H2Z', '', 130),
  line('reversed', 'M2 2V12H12V2Z', '', 150),
].join('')}</g></svg>`;
