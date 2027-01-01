/** How the app words what an SVG import left out, changed or added (spec 0039). */

import { MAX_EXTRA_GROUPS } from '../core/fill-groups';
import type { Unsplit } from '../core/fill-groups';
import { MAX_SLOTS } from '../core/filaments';
import type { Corrected, Correction, PlacedGroup, ReplaceRule, Replacement } from '../core/replace-artwork';
import type { MisreadDrawing } from '../core/old-drawings';
import { formatSummary, unitSuffix } from '../core/units';
import type { UnitSystem } from '../core/units';
import { NoShapesError } from '../core/workspace';
import type { FaceArtwork } from '../core/workspace';
import type { ImportNote, NoteCode } from '../core/import-notes';
import { SvgLayoutError } from '../core/svg-viewport';
import type { LeftOutPart } from '../core/threemf';

const NOTE_TEXT: Record<NoteCode, string> = {
  text: 'Text is not imported. Convert it to paths, or type it under Add text.',
  image: 'Pictures are not imported. Trace them to paths.',
  'broken-link': 'Points to something that is not in this file.',
  'stroke-lost': 'This line was not imported. Convert its stroke to a path.',
  'no-area': 'Has no area to inlay.',
  'stroke-dropped': 'The outline of a filled shape is not imported. Convert it to a path to keep it.',
  'stroke-filled': 'An outline became a solid shape. Choose Extrude outline to keep the line.',
  paint: 'Colour not supported, so it is white here. Set the group\'s colour.',
  clip: 'Imported whole. Its clip or mask is ignored.',
  realigned: 'Was outside the artboard, so it was moved onto the artwork.',
  hidden: 'Hidden in your file, but imported.',
  unpainted: 'Has no fill or stroke, but was imported as a solid.',
  definition: 'Part of a mask, clip or pattern, but imported as a shape.',
};

const SECTIONS: { heading: string; codes: NoteCode[] }[] = [
  { heading: 'Left out', codes: ['text', 'image', 'broken-link', 'stroke-lost', 'no-area', 'stroke-dropped'] },
  { heading: 'Changed', codes: ['stroke-filled', 'paint', 'clip', 'realigned'] },
  { heading: 'Not visible in your file', codes: ['hidden', 'unpainted', 'definition'] },
];

const NAMES_SHOWN = 5;

export const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

const PART_ROLES: Record<string, string> = {
  modifier_part: 'modifier', support_blocker: 'support blocker', support_enforcer: 'support enforcer',
};

/** What a slicer project's model was read without; empty when nothing was left out. */
export function leftOutSentence(parts: readonly LeftOutPart[]): string {
  if (!parts.length) return '';
  const named = parts.slice(0, NAMES_SHOWN).map(({ role, name }) =>
    `${PART_ROLES[role] ?? role}${name ? ` “${name}”` : ''}`);
  if (parts.length > NAMES_SHOWN) named.push(`${parts.length - NAMES_SHOWN} more`);
  return ` Left out of the model: ${named.join(', ')}.`;
}

const differs = (affected: number): string => `${plural(affected, 'part')} differ${affected === 1 ? 's' : ''} from your file`;

/** The sentence a load message ends with, for one file or several; empty when nothing differs. */
export function notesPointer({ name, affected }: Pick<FaceArtwork, 'name' | 'affected'>): string {
  return affected ? `${differs(affected)} — open the list under ${name}.` : '';
}

const RULE_TEXT: Record<ReplaceRule, string> = {
  'lined-up': 'Lined up with the old drawing’s page.',
  'page-differs': 'Fitted in the old drawing’s box, because the page is different.',
  'past-edge': 'Fitted in the old drawing’s box, because lined up by page it would pass the edge of the face.',
};

/** Why By fill colour kept one group per colour, and what that does to the print (spec 0056). */
export const UNSPLIT_TEXT: Record<Unsplit, string> = {
  'too-many-groups': `Some shapes will be hidden by others. Showing them all takes more than ${MAX_EXTRA_GROUPS} extra groups, ` +
    'so each colour has one group. If this is a traced picture, trace it again without stacking the colours.',
  'too-detailed': 'The artwork is too detailed to split where colours overlap, so each colour has one group. ' +
    'Some shapes may print under others. Check the preview before you print.',
};

/** After Replace, when both drawings together were too detailed and the new one alone may not be (spec 0056). */
const RETRY_TEXT = 'By fill colour may still split it, as it compares the new drawing alone.';

/** `a`, `a and b`, `a, b and c`; the tail of a long list is counted, not named. */
function listed(names: string[]): string {
  if (!names.length) return 'none';
  const shown = names.length > NAMES_SHOWN ? [...names.slice(0, NAMES_SHOWN), `${names.length - NAMES_SHOWN} more`] : names;
  return shown.length < 2 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** What a drawing swap did (spec 0050). `others` are the other faces still on the old file. */
export function replacedMessage(
  report: Replacement, { from, to, face, others }: { from: string; to: string; face: string; others: string[] }, units: UnitSystem,
): string {
  const size = ([width, height]: readonly number[]) =>
    `${formatSummary(width, units)} × ${formatSummary(height, units)} ${unitSuffix(units)}`;
  // A colour can go from several groups to fewer (spec 0056): it is not gone.
  const kept = new Set(report.kept);
  const fewer = [...new Set(report.gone.filter((group) => kept.has(group)))];
  const gone = report.gone.filter((group) => !kept.has(group));
  const sentences = [
    // First, so that long names cannot push it out of the box.
    ...(report.unsplit ? [UNSPLIT_TEXT[report.unsplit]] : []),
    ...(report.retry ? [RETRY_TEXT] : []),
    `Replaced ${from} with ${to} on ${face}.`,
    RULE_TEXT[report.rule],
    `Size ${size(report.size)} (was ${size(report.was)}).`,
    report.byHand
      ? 'Group settings were not kept: the groups had been merged or split by hand, or with One per object.'
      : `Kept settings for ${listed(report.kept)}. New: ${listed(report.added)}. Gone: ${listed(gone)}.`,
  ];
  if (fewer.length) sentences.push(`${listed(fewer)} ${fewer.length === 1 ? 'has' : 'have'} fewer groups now, so the settings of the extra ones are gone.`);
  if (report.recoloured) sentences.push('Matched groups keep their colours, not the new ones in the file.');
  if (report.separateLost) sentences.push('A colour you had moved, turned or sized on its own is back with the rest.');
  if (others.length) sentences.push(`${listed(others)} still ${others.length === 1 ? 'uses' : 'use'} ${from}.`);
  const notes = notesPointer({ name: to, affected: report.parsed.affected });
  if (notes) sentences.push(notes);
  return sentences.join(' ');
}

/** What an older reading got wrong in a saved drawing (spec 0048). */
export function misreadText({ name, faces, shapes }: MisreadDrawing): string {
  const shown = shapes.length > 3 ? [...shapes.slice(0, 3), `${shapes.length - 3} more`] : shapes;
  return `${name} on ${listed(faces.map((face) => face.label))} is not drawn as in the file: `
    + `${listed(shown)} ${shapes.length === 1 ? 'is' : 'are'} wrong. It is kept as you saved it.`;
}

/** What Correct drawing did, on every face that holds the drawing. */
export function correctedMessage(name: string, { drawings: done, took, kept, full, closest }: Corrected): string {
  const reports = done.map(({ report }) => report);
  const on = (items: Correction[]) => listed([...new Set(items.map(({ face }) => face.label))]);
  const names = (pick: (report: Replacement) => string[]) => [...new Set(reports.flatMap(pick))];
  const added = names((report) => report.added), gone = names((report) => report.gone);
  const faces = new Set(done.map(({ face }) => face));
  const groups = (items: PlacedGroup[]) => listed(items.map(({ face, group }) => (faces.size > 1 ? `${group.name} on ${face.label}` : group.name)));
  const had = (items: PlacedGroup[]) => (items.length === 1 ? 'keeps the colour it had' : 'keep the colours they had');
  const moved = done.filter(({ report }) => report.rule !== 'lined-up');
  const sentences = [`${name} on ${on(done)} is now drawn as in the file.`];
  if (added.length) sentences.push(`New groups: ${listed(added)}.`);
  if (gone.length) sentences.push(`Gone: ${listed(gone)}.`);
  if (moved.length) sentences.push(`On ${on(moved)} it was fitted in the old drawing’s box, because it would pass the edge of the face.`);
  if (took.length) sentences.push(`${plural(took.length, 'group')} took the corrected colour: ${groups(took)}.`);
  if (kept.length) sentences.push(`${plural(kept.length, 'group')} ${had(kept)}, not the corrected one${kept.length === 1 ? '' : 's'}: ${groups(kept)}.`);
  if (full.length || closest.length) {
    const limit = `All ${MAX_SLOTS} print slots are in use, so`;
    if (full.length) sentences.push(`${limit} ${groups(full)} still ${full.length === 1 ? 'has' : 'have'} the wrong colour.`);
    if (closest.length) sentences.push(`${limit} ${groups(closest)} will print in the closest slot colour.`);
    sentences.push('Choose a colour a slot already has, or free a slot in Settings and choose Use artwork colour.');
  }
  if (reports.some((report) => report.separateLost)) sentences.push('A colour you had moved, turned or sized on its own is back with the rest.');
  const notes = notesPointer({ name, affected: reports[0].parsed.affected });
  if (notes) sentences.push(notes);
  return sentences.join(' ');
}

/** Why `name` was not added and what to do about it. */
export function importError(name: string, error: unknown, refusal = 'was not added'): string {
  let reason = 'it is not a readable SVG. Export it as SVG again from your drawing app.';
  if (error instanceof NoShapesError) {
    const steps = error.notes.filter(({ code }) => code === 'text' || code === 'image' || code === 'stroke-lost');
    reason = `it has no shapes to inlay. ${steps.length
      ? steps.map(({ code }) => NOTE_TEXT[code]).join(' ')
      : error.allHidden ? 'Its layers or shapes are all hidden. Show them, then export it again.'
        : 'Draw a filled or outlined shape, then export it again.'}`;
  } else if (error instanceof SvgLayoutError) {
    reason = error.advice;
  }
  return `${name} ${refusal}: ${reason}`;
}

function noteItem({ code, count, names }: ImportNote): HTMLLIElement {
  const item = document.createElement('li');
  const text = document.createElement('p');
  text.textContent = NOTE_TEXT[code];
  const where = document.createElement('p');
  where.className = 'note-names';
  const more = count - NAMES_SHOWN;
  // Names come from the file: text only, never markup.
  where.textContent = `${plural(count, 'part')}: ${names.slice(0, NAMES_SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  item.append(text, where);
  return item;
}

/** Lists a maker opened stay open while the row is redrawn; undo keeps the same notes. */
const opened = new WeakSet<ImportNote[]>();

/** The disclosure under an SVG's row, or null when it came in as drawn. */
export function renderImportNotes({ notes, affected }: FaceArtwork): HTMLDetailsElement | null {
  if (!affected) return null;
  const details = document.createElement('details');
  details.className = 'artwork-notes';
  details.open = opened.has(notes);
  details.addEventListener('toggle', () => { if (details.open) opened.add(notes); else opened.delete(notes); });
  const summary = document.createElement('summary');
  summary.textContent = differs(affected);
  details.append(summary);
  for (const { heading, codes } of SECTIONS) {
    const found = notes.filter(({ code }) => codes.includes(code));
    if (!found.length) continue;
    const title = document.createElement('h3');
    title.textContent = heading;
    const list = document.createElement('ul');
    list.append(...found.map(noteItem));
    details.append(title, list);
  }
  return details;
}
