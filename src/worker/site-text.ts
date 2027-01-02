/**
 * The curated site text served in the Markdown variant of `/`.
 *
 * The rendered app is client-side, so the served HTML carries no product copy
 * — it lives in `src/app/template.ts` (the Welcome, Help and Privacy
 * dialogs). This module is the agent-facing rendering of that same copy: the
 * paragraphs below are drawn from those user-facing strings, and
 * `test/markdown-negotiation.test.ts` pins each substantive sentence against
 * `template.ts` so the two cannot drift apart silently — the same contract
 * `.agents/play-probes.sh` enforces for README phrases.
 *
 * What deliberately does not belong here: developer documentation, internal
 * specs, or anything a visitor cannot see in the app. If a dialog changes in
 * `template.ts`, update the matching line here in the same PR.
 */

/** One section of the site text: a Markdown heading plus its body lines. */
interface SiteSection {
  heading: string;
  /** Body lines; each is a full Markdown line (list items, paragraphs). */
  lines: string[];
}

const WELCOME_INTRO = 'inlayr cuts SVG artwork into the flat face of a 3D model and exports separate, coloured inlay bodies ready to slice.';
const QUICK_START = [
  'Load a model (STL or 3MF) or the bundled example.',
  'Click a flat face to add it, then place and size SVG artwork or typed text on it.',
  'Set the depth and Generate bodies, then export a 3MF.',
];
const CONCEPTS = [
  '**Faces** — a flat region of your model that you click to add. Each face holds its own artwork, groups, and placement.',
  '**Follow the surface** — shown when you click the outside of a round wall, such as the side of a mug. On takes inward artwork around the wall at an even depth; off cuts it straight in. It is off to start with.',
  '**Clip to owning body** — new faces clip artwork and cut pockets only on the connected body you clicked. Uncheck this on a face to let inward artwork span bodies. Older projects open with it off. Touching STL parts can weld into one body. Pocketed 3MF files list each source body separately; raw export keeps one untouched source.',
  '**Artwork** — add SVGs one at a time on one face, or select several to assign to different faces. Use Layout actions to copy the artwork list to another face as-is, mirrored left to right or top to bottom.',
  '**Colour groups** — regions from your SVG grouped by <g> elements (or by fill colour). Each group exports as one body with one colour.',
  '**Print slots** — each artwork colour gets its own. Choose a colour or a slot for each group, base and outline. Preview and 3MF use the assigned slots. Review the legend and colours in the slicer; automatic spool assignments are not guaranteed.',
  '**Depth — inward / outward** — negative depth (e.g. −0.5 mm) carves a pocket into the part. Positive depth stands the artwork proud of the surface. Zero excludes the group from export.',
  '**Clearance** — an optional per-group offset. Positive grows the insert for a looser fit; negative shrinks it for a tighter one.',
  '**Outline** — a solid border of a chosen width around the whole shape a group belongs to; groups that touch or overlap share one border.',
  '**One body per group** — all objects inside a group are unioned into one body. Use separate groups for separate colours in the slicer.',
  '**Underprint** — one or two base-colour layers stacked past a group\'s depth, so a translucent insert prints over a base instead of the part\'s own material.',
];
const INPUTS = [
  '**Models:** STL (binary and ASCII, assumed millimetres), 3MF (uses the file\'s own unit). A text (ASCII) STL with negative exponents or damaged numbers is not loaded; export it as a binary STL.',
  '**Artwork:** SVG (paths, shapes, nested groups); text as SVG requires conversion to paths first, or use the built-in text tool.',
  '**Fonts:** Atkinson Hyperlegible Bold is bundled; you can also load a local .ttf or .otf.',
];
const LIMITS = [
  'SVG import leaves out text, pictures, links to other files and the outline of a filled shape, turns gradients and patterns white, and ignores clips and masks; the app lists these under the SVG. It does not report partial opacity, filters, dash patterns or markers. Strokes import as outlines; a closed stroke imports as a solid unless you choose Extrude outline.',
  'Text layout is horizontal left-to-right only; one font per text block.',
  'One colour per group — mixed fills use the fill that shows the most area unless you change it.',
  'In raw export mode inward bodies overlap the model; designate them as negative parts in the slicer.',
];
const PRIVACY = [
  'STL, 3MF, and SVG files are opened and processed locally. Your files are never uploaded to any server.',
  'inlayr has no user accounts and requires no sign-in of any kind; it does not set cookies.',
  'Settings persist in your browser; if you use the feedback form, your message and any diagnostics you choose to include are sent to the site operator.',
];
const PROJECT = [
  'Save project… writes one .inlayr file: the model (embedded), each face\'s SVG or typed text, groups, placements, depths and clearances. Open project… restores all of it, so a job can be finished weeks later.',
];

/**
 * The site-text sections appended after the document metadata in the Markdown
 * variant. Keep in sync with the dialogs in `src/app/template.ts`; the sync test
 * fails when a pinned phrase disappears there.
 */
export const SITE_SECTIONS: ReadonlyArray<SiteSection> = [
  { heading: 'About inlayr', lines: [WELCOME_INTRO] },
  { heading: 'Quick start', lines: QUICK_START },
  { heading: 'Key concepts', lines: CONCEPTS },
  { heading: 'Supported inputs', lines: INPUTS },
  { heading: 'Limitations', lines: LIMITS },
  { heading: 'Saving your work', lines: PROJECT },
  { heading: 'Privacy', lines: PRIVACY },
];

/** Renders the site-text sections as Markdown. */
export function renderSiteText(): string {
  return SITE_SECTIONS.map(({ heading, lines }) => `## ${heading}\n\n${lines.join('\n\n')}`).join('\n\n');
}
