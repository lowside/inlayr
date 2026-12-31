/**
 * The filament slot table in Settings (spec 0009): source slot, one row per
 * slot, Merge into (spec 0038), Add slot and the slot warnings.
 *
 * Extracted from `main.ts`. Like the group rows, it takes everything it needs
 * through `SlotEditorContext` rather than reaching into module state.
 */

import { colorsNear } from '../core/color';
import { MAX_SLOTS, mergeSlot, slotBodies, visitPaints } from '../core/filaments';
import type { FilamentSlot } from '../core/groups';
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

  // Rows are updated in place, so a focused control keeps focus through a re-render.
  while (list.children.length > slots.length) list.lastElementChild!.remove();
  for (let n = 1; n <= slots.length; n++) {
    const row = (list.children[n - 1] as HTMLElement | undefined) ?? list.appendChild(buildSlotRow(n, context));
    syncSlotRow(row, n, used.has(n), context);
  }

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

/** One row of the table. `n` is the one-based slot number; handlers read the slot when they run. */
function buildSlotRow(n: number, context: SlotEditorContext): HTMLElement {
  const row = document.createElement('div');
  row.className = 'slotRow';
  row.dataset.slot = String(n);
  row.innerHTML = `<span class="slotNum">${n}</span>
      <input class="slotColor" type="color" title="Slot ${n} colour">
      <input class="slotName" type="text" placeholder="Filament ${n}" aria-label="Slot ${n} name">
      <span class="slotActions"></span>`;
  const slot = () => context.workspace().slots[n - 1];
  const colorInput = row.querySelector<HTMLInputElement>('.slotColor')!;
  const nameInput = row.querySelector<HTMLInputElement>('.slotName')!;

  // AC8: changing a slot colour recolours every group on that slot as one undo step.
  colorInput.oninput = () => {
    context.checkpoint(`slotColor:${n}`);
    slot().color = colorInput.value;
    if (n === context.workspace().sourceSlot) context.setSourceColor(slot().color);
    context.queuePreview();
  };
  colorInput.onchange = () => { context.seal(); context.renderGroups(); };
  nameInput.onchange = () => {
    context.checkpoint();
    slot().name = nameInput.value.trim() || `Filament ${n}`;
    context.renderGroups();
    context.queuePreview();
  };
  return row;
}

/** Brings a row up to date: values, the actions its state allows and any open merge form. */
function syncSlotRow(row: HTMLElement, n: number, used: boolean, context: SlotEditorContext): void {
  const workspace = context.workspace();
  const slot = workspace.slots[n - 1];
  const colorInput = row.querySelector<HTMLInputElement>('.slotColor')!;
  if (colorInput.value !== slot.color) colorInput.value = slot.color;
  const nameInput = row.querySelector<HTMLInputElement>('.slotName')!;
  if (nameInput.value !== slot.name) nameInput.value = slot.name;

  const kind = n === workspace.sourceSlot ? 'source' : used ? 'used' : 'unused';
  const actions = row.querySelector<HTMLElement>('.slotActions')!;
  if (actions.dataset.kind !== kind) {
    actions.dataset.kind = kind;
    actions.innerHTML = kind === 'source' ? '<span class="slotTag">Source</span>'
      : `<button class="slotMergeBtn" type="button" aria-label="Merge… slot ${n}" aria-expanded="false">Merge…</button>${
        kind === 'unused' ? `<button class="slotDelete" type="button" title="Remove slot ${n}" aria-label="Remove slot ${n}">✕</button>` : ''}`;
    actions.querySelector<HTMLButtonElement>('.slotMergeBtn')?.addEventListener('click', () => toggleMergeForm(row, n, context));
    actions.querySelector<HTMLButtonElement>('.slotDelete')?.addEventListener('click', () => removeSlot(row, n, context));
  }

  const form = row.querySelector<MergeForm>('.slotMerge');
  // A removal, undo or load puts another slot object on this row: the form no longer applies.
  if (!form) return;
  if (form.from !== slot || kind === 'source') closeMergeForm(row);
  else {
    actions.querySelector('.slotMergeBtn')!.setAttribute('aria-expanded', 'true');
    refreshMergeForm(form, n, context);
  }
}

type MergeForm = HTMLFormElement & { from: FilamentSlot };

function closeMergeForm(row: HTMLElement): void {
  const form = row.querySelector('.slotMerge');
  if (!form) return;
  const focused = form.contains(document.activeElement);
  form.remove();
  const button = row.querySelector<HTMLButtonElement>('.slotMergeBtn');
  button?.setAttribute('aria-expanded', 'false');
  if (focused) button?.focus();
}

/** Opens the one inline merge form under a row, or closes it (spec 0038). */
function toggleMergeForm(row: HTMLElement, n: number, context: SlotEditorContext): void {
  const wasOpen = !!row.querySelector('.slotMerge');
  for (const other of row.parentElement!.children) closeMergeForm(other as HTMLElement);
  if (wasOpen) return;
  const form = document.createElement('form') as MergeForm;
  form.from = context.workspace().slots[n - 1];
  form.className = 'slotMerge';
  form.setAttribute('aria-label', `Merge slot ${n}`);
  form.innerHTML = `<label>Merge into <select></select></label>
    <p class="hint slotMergeSummary" role="status"></p>
    <div class="slotMergeButtons"><button type="submit">Merge</button><button class="slotMergeCancel" type="button">Cancel</button></div>`;
  const select = form.querySelector('select')!;
  select.onchange = () => refreshMergeForm(form, n, context);
  form.querySelector<HTMLButtonElement>('.slotMergeCancel')!.onclick = () => closeMergeForm(row);
  form.onsubmit = (event) => {
    event.preventDefault();
    if (select.value) merge(row, n, Number(select.value), context);
  };
  row.append(form);
  row.querySelector('.slotMergeBtn')!.setAttribute('aria-expanded', 'true');
  refreshMergeForm(form, n, context);
  select.focus();
}

/** Lists the other slots and, once one is chosen, says what the merge would move. */
function refreshMergeForm(form: MergeForm, from: number, context: SlotEditorContext): void {
  const { slots, sourceSlot, faces } = context.workspace();
  const select = form.querySelector('select')!;
  const to = Number(select.value);
  const placeholder = new Option('Choose a slot', '');
  placeholder.disabled = true;
  select.replaceChildren(placeholder, ...slots.flatMap(({ name }, i) => i + 1 === from ? [] : new Option(`${i + 1} · ${name}`, String(i + 1))));
  select.value = to ? String(to) : '';
  form.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled = !to;
  const summary = form.querySelector<HTMLElement>('.slotMergeSummary')!;
  if (!to) { summary.textContent = ''; return; }

  const names = slotBodies(faces, from);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const last = slots.length;
  const sentences = [names.length ? `Moves ${list} to slot ${to} · ${slots[to - 1].name}.` : `No body uses slot ${from}.`];
  if (from === last - 1) sentences.push(`Slot ${last} becomes ${last - 1}.`);
  else if (from < last) sentences.push(`Slots ${from + 1}–${last} become ${from}–${last - 1}.`);
  if (to === sourceSlot && names.length) sentences.push('This is the model\'s colour, so these will not show.');
  summary.textContent = sentences.join(' ');
}

const slotsLeft = (count: number) => `${count} slot${count === 1 ? '' : 's'} left.`;

/** Focus for a row whose previous control has gone: its Merge…, or the source row's name. */
function focusRow(list: Element, n: number): void {
  const row = list.children[n - 1];
  (row.querySelector<HTMLElement>('.slotMergeBtn') ?? row.querySelector<HTMLElement>('.slotName')!).focus();
}

/** One undo step: the bodies move, the slot goes and later slots renumber (spec 0038). */
function merge(row: HTMLElement, from: number, to: number, context: SlotEditorContext): void {
  const list = row.parentElement!;
  const workspace = context.workspace();
  closeMergeForm(row);
  context.checkpoint();
  mergeSlot(workspace, from, to);
  context.renderGroups();
  context.queuePreview();
  context.status(`Merged slot ${from} into slot ${to}. ${slotsLeft(workspace.slots.length)}`);
  focusRow(list, to > from ? to - 1 : to);
}

/** Removes a slot no body uses; later slots renumber. */
function removeSlot(row: HTMLElement, n: number, context: SlotEditorContext): void {
  const list = row.parentElement!;
  const workspace = context.workspace();
  context.checkpoint();
  mergeSlot(workspace, n, workspace.sourceSlot);
  context.renderGroups();
  context.queuePreview();
  context.status(`Removed slot ${n}. ${slotsLeft(workspace.slots.length)}`);
  focusRow(list, Math.min(n, workspace.slots.length));
}
