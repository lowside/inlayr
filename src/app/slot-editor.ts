/**
 * The filament slot table in Settings (spec 0009): source slot, one row per
 * slot, Add slot and the slot warnings.
 *
 * Extracted from `main.ts`. Like the group rows, it takes everything it needs
 * through `SlotEditorContext` rather than reaching into module state.
 */

import { colorsNear } from '../core/color';
import { MAX_SLOTS, visitPaints } from '../core/filaments';
import type { Workspace } from '../core/workspace';

export interface SlotEditorContext {
  /** Read at the point of use: undo and loading replace the workspace. */
  workspace: () => Workspace;
  hasModel: () => boolean;
  /** Records the state before an edit; the key lets continuous edits coalesce. */
  checkpoint: (key?: string | null) => void;
  /** Ends a continuous edit, so the next one records its own undo step. */
  seal: () => void;
  renderGroups: () => void;
  queuePreview: () => void;
  status(message: string): void;
  setSourceColor: (color: string) => void;
  /** The lasting canvas notice for too many slots; null clears it. */
  setSlotNotice: (message: string | null) => void;
}

const find = <T extends Element = HTMLElement>(editor: HTMLElement, id: string) => editor.querySelector<T>(`#${id}`)!;

/** Binds the controls that outlive a render; call once. */
export function wireSlotEditor(editor: HTMLElement, context: SlotEditorContext): void {
  find<HTMLButtonElement>(editor, 'addSlot').onclick = () => {
    const { slots } = context.workspace();
    if (slots.length >= MAX_SLOTS) return;
    context.checkpoint();
    const n = slots.length + 1;
    slots.push({ color: '#888888', name: `Filament ${n}` });
    context.renderGroups();
    context.queuePreview();
    context.status(`Added filament slot ${n}.${n > 4 ? ' More than four slots exceed a four-spool AMS.' : ''}`);
  };
}

/** Renders the slot table rows and near-identical colour warnings. */
export function renderSlotEditor(editor: HTMLElement, context: SlotEditorContext): void {
  const workspace = context.workspace();
  const { slots } = workspace;
  const list = find(editor, 'slotsList');
  const warning = find(editor, 'slotsWarning');
  find(editor, 'slotsCount').textContent = slots.length ? `(${slots.length})` : '';
  (editor as HTMLFieldSetElement).disabled = !context.hasModel();
  find<HTMLButtonElement>(editor, 'addSlot').disabled = slots.length >= MAX_SLOTS;
  const sourceSelect = find<HTMLSelectElement>(editor, 'sourceSlot');
  sourceSelect.replaceChildren(...slots.map(({ name }, i) => new Option(`${i + 1} · ${name}`, String(i + 1))));
  sourceSelect.value = String(workspace.sourceSlot);
  sourceSelect.onchange = () => {
    context.checkpoint();
    context.workspace().sourceSlot = Number(sourceSelect.value);
    context.renderGroups();
    context.queuePreview();
  };
  if (context.hasModel()) context.setSourceColor(slots[workspace.sourceSlot - 1].color);

  // Collect which slot indices are actually used by any group or by the source body.
  const used = new Set<number>([workspace.sourceSlot]);
  visitPaints(workspace.faces, (paint) => used.add(paint.slot!));

  list.replaceChildren();
  for (let n = 1; n <= slots.length; n++) list.appendChild(buildSlotRow(n, context));

  // Warn when two used slots look the same to a colour-matching slicer (spec 0009 AC6).
  const usedSlots = slots.map((s, i) => ({ slot: i + 1, color: s.color })).filter(({ slot }) => used.has(slot));
  const nearPairs: string[] = [];
  for (let a = 0; a < usedSlots.length; a++) {
    for (let b = a + 1; b < usedSlots.length; b++) {
      if (colorsNear(usedSlots[a].color, usedSlots[b].color)) {
        nearPairs.push(`Slot ${usedSlots[a].slot} and Slot ${usedSlots[b].slot}`);
      }
    }
  }
  const messages = [];
  if (nearPairs.length) messages.push(`Near-identical colours: ${nearPairs.join('; ')}. A colour-matching slicer may map both to one filament.`);
  if (slots.length > 4) messages.push(`${slots.length} slots exceed a four-spool AMS.`);
  if (slots.length === MAX_SLOTS) messages.push('Slot limit reached. New colours use the closest existing slot.');
  warning.textContent = messages.join(' ');
  warning.hidden = !messages.length;
  // Live risk on the canvas: visible whenever the slot count exceeds the AMS limit,
  // independent of Generate (finding 11). Null clears it when ≤ 4.
  context.setSlotNotice(slots.length > 4 ? `${slots.length} slots exceed a four-spool AMS.` : null);
}

/** One row of the table. `n` is the one-based slot number. */
function buildSlotRow(n: number, context: SlotEditorContext): HTMLElement {
  const workspace = context.workspace();
  const slot = workspace.slots[n - 1];
  const row = document.createElement('div');
  row.className = 'slotRow';
  row.dataset.slot = String(n);
  const isSource = n === workspace.sourceSlot;
  row.innerHTML = `<span class="slotNum">${n}</span>
      <input class="slotColor" type="color" title="Slot ${n} colour">
      <input class="slotName" type="text" placeholder="Filament ${n}" aria-label="Slot ${n} name">
      ${isSource ? '<span class="slotTag">Source</span>' : `<button class="slotDelete" type="button" title="Remove slot ${n}">✕</button>`}`;
  const colorInput = row.querySelector<HTMLInputElement>('.slotColor')!;
  colorInput.value = slot.color;
  const nameInput = row.querySelector<HTMLInputElement>('.slotName')!;
  nameInput.value = slot.name;

  // AC8: changing a slot colour recolours every group on that slot as one undo step.
  colorInput.oninput = () => {
    context.checkpoint(`slotColor:${n}`);
    slot.color = colorInput.value;
    if (isSource) context.setSourceColor(slot.color);
    context.queuePreview();
  };
  colorInput.onchange = () => { context.seal(); context.renderGroups(); };
  nameInput.onchange = () => {
    context.checkpoint();
    slot.name = nameInput.value.trim() || `Filament ${n}`;
    context.renderGroups();
    context.queuePreview();
  };

  row.querySelector<HTMLButtonElement>('.slotDelete')?.addEventListener('click', () => removeSlot(n, context));
  return row;
}

/** Removes a slot: its bodies move to the source slot and later slots renumber. */
function removeSlot(n: number, context: SlotEditorContext): void {
  const workspace = context.workspace();
  if (workspace.slots.length <= 1) return;
  context.checkpoint();
  workspace.slots.splice(n - 1, 1);
  if (workspace.sourceSlot > n) workspace.sourceSlot--;
  visitPaints(workspace.faces, (paint) => {
    if (paint.slot === n) paint.slot = workspace.sourceSlot;
    else if (paint.slot! > n) paint.slot = paint.slot! - 1;
  });
  context.renderGroups();
  context.queuePreview();
  context.status(`Removed slot ${n}. Its bodies now use source slot ${workspace.sourceSlot}.`);
}
