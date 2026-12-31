/** How the app words what an SVG import left out, changed or added (spec 0039 Part 1). */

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

/** Why `name` was not added and what to do about it. */
export function importError(name: string, error: unknown): string {
  let reason = 'it is not a readable SVG. Export it as SVG again from your drawing app.';
  if (error instanceof NoShapesError) {
    const steps = error.notes.filter(({ code }) => code === 'text' || code === 'image' || code === 'stroke-lost');
    reason = `it has no shapes to inlay. ${steps.length
      ? steps.map(({ code }) => NOTE_TEXT[code]).join(' ')
      : 'Draw a filled or outlined shape, then export it again.'}`;
  } else if (error instanceof SvgLayoutError) {
    reason = error.advice;
  }
  return `${name} was not added: ${reason}`;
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
