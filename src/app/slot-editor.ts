/**
 * The filament slot table in Settings (spec 0009): source slot, one row per
 * slot, Merge into (spec 0038), Add slot and the slot warnings.
 *
 * Extracted from `main.ts`. Like the group rows, it takes everything it needs
 * through `SlotEditorContext` rather than reaching into module state.
 */

import { colorsNear } from '../core/color';
import { MAX_SLOTS, mergeSlot, slotBodies, slotLabel, visitPaints } from '../core/filaments';
import { printingSlots } from '../core/group-colors';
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
    slots.push({ color: '#888888', name: `Filament ${n}`, byMaker: true });
    context.renderGroups();
    context.queuePreview();
    context.status(`Added filament slot ${n}.`);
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
  // Rows belong to positions, the merge form to a slot: find it before rows go.
  const form = list.querySelector<MergeForm>('.slotMerge');
  while (list.children.length > slots.length) list.lastElementChild!.remove();
  for (let n = 1; n <= slots.length; n++) {
    const row = (list.children[n - 1] as HTMLElement | undefined) ?? list.appendChild(buildSlotRow(n, context));
    syncSlotRow(row, n, used.has(n), context);
  }
  if (form) placeMergeForm(form, list, context);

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
  // Only slots something prints from need a spool. Four or fewer in the table cannot exceed it.
  const printing = slots.length > 4 ? printingSlots(workspace).size : slots.length;
  const overAms = printing > 4 ? `${printing} slots exceed a four-spool AMS.` : null;
  if (overAms) messages.push(overAms);
  if (slots.length === MAX_SLOTS) messages.push('Slot limit reached. New colours use the closest existing slot.');
  warning.textContent = messages.join(' ');
  warning.hidden = !messages.length;
  // Live risk on the canvas, independent of Generate (finding 11). Null clears it.
  context.setSlotNotice(overAms);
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
    slot().byMaker = true;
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

/** Brings a row up to date: its values and the actions its state allows. */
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
}

/** The open merge form and the slots it is about, held as objects because removals renumber. */
type MergeForm = HTMLFormElement & { from: FilamentSlot; to?: FilamentSlot };

const setExpanded = (row: Element | null, open: boolean) =>
  row?.querySelector('.slotMergeBtn')?.setAttribute('aria-expanded', String(open));

/**
 * Moves the form under its slot's row, wherever that is now, and brings it up to
 * date. It closes once either slot is gone (removal, undo, redo, another job) or
 * its own slot has become the source.
 */
function placeMergeForm(form: MergeForm, list: HTMLElement, context: SlotEditorContext): void {
  const { slots, sourceSlot } = context.workspace();
  const from = slots.indexOf(form.from) + 1;
  if (!from || from === sourceSlot || (form.to && !slots.includes(form.to))) return closeMergeForm(form);
  const row = list.children[from - 1];
  if (form.parentElement !== row) {
    setExpanded(form.parentElement, false);
    row.append(form);
  }
  setExpanded(row, true);
  refreshMergeForm(form, context);
}

function closeMergeForm(form: MergeForm): void {
  const row = form.parentElement;
  const focused = form.contains(document.activeElement);
  form.remove();
  setExpanded(row, false);
  if (focused) row?.querySelector<HTMLButtonElement>('.slotMergeBtn')?.focus();
}

/** Opens the one inline merge form under a row, or closes it (spec 0038). */
function toggleMergeForm(row: HTMLElement, n: number, context: SlotEditorContext): void {
  const list = row.parentElement!;
  const open = list.querySelector<MergeForm>('.slotMerge');
  const wasHere = open?.parentElement === row;
  if (open) closeMergeForm(open);
  if (wasHere) return;
  const form = document.createElement('form') as MergeForm;
  form.from = context.workspace().slots[n - 1];
  form.className = 'slotMerge';
  form.innerHTML = `<label>Merge into <select></select></label>
    <p class="hint slotMergeSummary" role="status"></p>
    <div class="slotMergeButtons"><button type="submit">Merge</button><button class="slotMergeCancel" type="button">Cancel</button></div>`;
  const select = form.querySelector('select')!;
  const buttons = form.querySelector('.slotMergeButtons')!;
  select.onchange = () => {
    form.to = context.workspace().slots[Number(select.value) - 1];
    refreshMergeForm(form, context);
    // The summary pushes Merge down, past what a phone's short sidebar shows.
    buttons.scrollIntoView({ block: 'nearest' });
  };
  form.querySelector<HTMLButtonElement>('.slotMergeCancel')!.onclick = () => closeMergeForm(form);
  form.onsubmit = (event) => {
    event.preventDefault();
    if (form.to) merge(form, context);
  };
  row.append(form);
  setExpanded(row, true);
  refreshMergeForm(form, context);
  select.focus();
  buttons.scrollIntoView({ block: 'nearest' });
}

/** Lists the other slots and, once one is chosen, says what the merge would move. */
function refreshMergeForm(form: MergeForm, context: SlotEditorContext): void {
  const { slots, sourceSlot, faces } = context.workspace();
  const select = form.querySelector('select')!;
  const from = slots.indexOf(form.from) + 1;
  const to = form.to ? slots.indexOf(form.to) + 1 : 0;
  form.setAttribute('aria-label', `Merge slot ${from}`);
  const placeholder = new Option('Choose a slot', '');
  placeholder.disabled = true;
  select.replaceChildren(placeholder, ...slots.flatMap((slot, i) => i + 1 === from ? [] : new Option(slotLabel(slot, i + 1), String(i + 1))));
  select.value = to ? String(to) : '';
  select.style.borderLeft = to ? `8px solid ${slots[to - 1].color}` : '';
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

/**
 * Focus for a row whose previous control has gone: its Merge…, or the source row's
 * colour. Not its name: a text box would keep Ctrl/⌘+Z from undoing the merge.
 */
function focusRow(list: Element, n: number): void {
  const row = list.children[n - 1];
  (row.querySelector<HTMLElement>('.slotMergeBtn') ?? row.querySelector<HTMLElement>('.slotColor')!).focus();
}

/** One undo step: the bodies move, the slot goes and later slots renumber (spec 0038). */
function merge(form: MergeForm, context: SlotEditorContext): void {
  const list = form.closest('.slotRow')!.parentElement!;
  const workspace = context.workspace();
  const from = workspace.slots.indexOf(form.from) + 1;
  const to = workspace.slots.indexOf(form.to!) + 1;
  closeMergeForm(form);
  context.checkpoint();
  const target = mergeSlot(workspace, from, to);
  context.renderGroups();
  context.queuePreview();
  // The number the target has now; its old one is said too when it moved.
  const into = target === to ? `slot ${to}` : `slot ${to}, now slot ${target}`;
  context.status(`Merged slot ${from} into ${into}. ${slotsLeft(workspace.slots.length)}`);
  focusRow(list, target);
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
