/**
 * The group list: one editable row per group of the active face.
 *
 * Extracted from `main.ts` because the row is the densest piece of UI in the app —
 * name, colour, visibility, depth, clearance, direction, move-to and delete, each
 * with its own undo key. It takes everything it needs through `GroupRowContext`
 * rather than reaching into module state, so the wiring stays visible.
 */

import type { Group, Placement } from '../core/groups';
import { createGroup, directionOf, effectivePlacement, exportsGroup, moveObjects } from '../core/groups';
import type { FaceWork } from '../core/workspace';
import type { Artwork } from '../core/svg-artwork';

export interface GroupRowContext {
  face: FaceWork;
  /** Records the state before an edit; the key lets continuous edits coalesce. */
  checkpoint: (key?: string | null) => void;
  renderFaces: () => void;
  renderGroups: () => void;
  queuePreview: () => void;
  syncTransformInputs: () => void;
  updateHandleSummary: () => void;
  /** Placement scope, so the active card can say which groups Placement edits. */
  scope: 'all' | 'group';
  /**
   * True in "All groups" scope: the Placement panel edits the shared transform,
   * so cards fold to a one-line summary (name, count, transform) with a button to
   * open the full form (spec 0012).
   */
  summaryOnly: boolean;
  status: (message: string, tone?: 'info' | 'ok' | 'error') => void;
  /** Status text with any wall warnings appended. */
  withWarnings: (message: string) => string;
  activeGroup: () => Group | null;
  /** Sets the active selection without re-clipping any preview (spec 0011). */
  applySelection: (ids: string[]) => void;
  /** Outlines a group on the model while its row is hovered (spec 0011 AC8). */
  onHoverGroup: (id: string | null) => void;
  deleteGroup: (groups: Group[], id: string) => Group[];
  /**
   * Recomputes wall-warning persistent items for every group and updates the
   * warning area; called after any depth or direction change (R2).
   */
  refreshWallWarnings: () => void;
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]!));

/** One-line transform readout, so a row can be understood without opening it. */
export function transformSummary(group: Group, shared: Placement): string {
  const { x, y, rotation, scaleX, scaleY } = effectivePlacement(group.placement, shared);
  const stretch = scaleX === scaleY ? `${(scaleX * 100).toFixed(0)}%` : `${(scaleX * 100).toFixed(0)}/${(scaleY * 100).toFixed(0)}%`;
  return `x ${x.toFixed(1)} · y ${y.toFixed(1)} · ${rotation.toFixed(0)}° · ${stretch} · ${group.depth.toFixed(1)} mm`;
}

/**
 * Group cards the session has folded open. "All groups" scope folds them by
 * default (spec 0012): the list is the overview there and the Placement panel
 * already edits the shared transform, so the full form per card pushed the export
 * block below the fold. Sessions start with no ids in the set.
 */
const expanded = new Set<string>();

/** Rebuilds the whole list from the active face's groups. */
export function renderGroupRows(list: HTMLElement, context: GroupRowContext): void {
  const { face } = context;
  list.replaceChildren();
  if (!face.groups.length) {
    list.innerHTML = `<p class="hint">No groups on ${escapeHtml(face.label)} yet. Load an SVG or add text.</p>`;
    return;
  }
  // Folded cards die with their group ids; ids are never reused, so the set stays
  // small without pruning.
  for (const [index, group] of face.groups.entries()) {
    list.appendChild(buildRow(index, group, context, !context.summaryOnly || expanded.has(group.id)));
  }
}

function buildRow(index: number, group: Group, context: GroupRowContext, expandedView: boolean): HTMLElement {
  const { face, checkpoint, queuePreview, status, withWarnings } = context;
  const row = document.createElement('fieldset');
  row.className = 'group';
  row.dataset.id = group.id;
  if (face.selectedGroupIds.includes(group.id)) row.classList.add('selected');
  if (!exportsGroup(group)) row.classList.add('excluded');
  if (!expandedView) row.classList.add('folded');
  // The highlighted card is the active group in either scope: its handles colour
  // and the "Active group" scope follow it. Label it, or "All groups" reads as if
  // the highlight were wrong.
  const active = face.groups.length > 1 && context.activeGroup()?.id === group.id;
  const activeTag = active
    ? `<p class="activeTag">Active group · Placement edits ${context.scope === 'all' ? 'all groups' : 'this group'}</p>`
    : '';
  row.draggable = true;
  row.innerHTML = `
    <legend><input class="name" type="text" aria-label="Group name"><span class="count">${index + 1} · ${group.objects.length} object${group.objects.length === 1 ? '' : 's'}</span>${context.summaryOnly ? `<button class="fold" type="button" title="Show this group's depth, clearance and move controls" aria-expanded="${expandedView}"></button>` : ''}</legend>
    ${activeTag}<p class="transform">${transformSummary(group, face.shared)}</p>
    <div class="row">
      <label title="Dominant fill colour">Colour <input class="color" type="color"></label>
      <label class="toggle"><input class="visible" type="checkbox"> Visible</label>
    </div>
    <div class="row three">
      <label title="Signed: negative carves into the part, positive stands proud of it">Depth (mm) <input class="depth" type="number" min="-100" step="0.1"></label>
      <label title="Clearance offset: positive loosens the fit">Clearance (mm) <input class="clearance" type="number" step="0.05"></label>
      <label>Direction <select class="direction"><option value="outward">Outward</option><option value="inward">Inward</option></select></label>
    </div>
    <div class="row">
      <select class="target" aria-label="Move objects to group"><option value="">Move objects to…</option>${face.groups
        .filter((other) => other.id !== group.id)
        .map((other) => `<option value="${other.id}">${escapeHtml(other.name)}</option>`).join('')}<option value="__new">New group…</option></select>
      <button class="delete" type="button" title="Delete group">Delete</button>
    </div>
    <p class="objects">${group.objects.map((object) => escapeHtml(object.name)).join(', ')}</p>`;

  const name = row.querySelector<HTMLInputElement>('.name')!;
  name.value = group.name;
  name.onchange = () => {
    group.name = name.value.trim() || group.name;
    name.value = group.name;
    context.renderGroups();
    queuePreview();
  };

  // The fold toggle only exists in summary scope; it opens one card at a time so
  // the list stays an overview rather than a second form panel.
  row.querySelector<HTMLButtonElement>('.fold')?.addEventListener('click', (event) => {
    event.stopPropagation();
    if (expanded.has(group.id)) {
      expanded.delete(group.id);
    } else {
      expanded.add(group.id);
    }
    context.renderGroups();
  });

  const color = row.querySelector<HTMLInputElement>('.color')!;
  color.value = group.color;
  color.oninput = () => { checkpoint(`color:${group.id}`); group.color = color.value; queuePreview(); };

  const visible = row.querySelector<HTMLInputElement>('.visible')!;
  visible.checked = group.visible;
  visible.onchange = () => {
    checkpoint();
    group.visible = visible.checked;
    row.classList.toggle('excluded', !exportsGroup(group));
    queuePreview();
  };

  const depth = row.querySelector<HTMLInputElement>('.depth')!;
  depth.value = String(group.depth);
  depth.oninput = () => {
    // A blank box is the user clearing it to type a new number; it is not a depth
    // of 0, and neither is a half-typed "-". Any finite number is a real depth.
    const raw = depth.value.trim();
    const value = Number(raw);
    if (raw === '' || !Number.isFinite(value)) return;
    checkpoint(`depth:${group.id}`);
    group.depth = value;
    group.direction = directionOf(value);
    row.querySelector<HTMLSelectElement>('.direction')!.value = group.direction;
    row.classList.toggle('excluded', !exportsGroup(group));
    // The summary line repeats the depth; update it in place rather than leaving
    // the card disagreeing with its own input until the next full render.
    const summary = row.querySelector<HTMLElement>('.transform');
    if (summary) summary.textContent = transformSummary(group, context.face.shared);
    status(withWarnings(`${group.name}: ${value === 0 ? 'excluded from export' : `${value.toFixed(2)} mm ${group.direction}`}.`));
    context.refreshWallWarnings();
    // The Placement panel shows the active group's depth too; leave it in step.
    context.syncTransformInputs();
    queuePreview();
  };
  depth.onchange = () => {
    // Any numeric depth is valid: positive extrudes outward, negative carves inward,
    // zero excludes. A rejected or half-typed value is still in the box, so show
    // the depth that is actually stored.
    if (!Number.isFinite(Number(depth.value)) || depth.value.trim() === '') depth.value = String(group.depth);
  };

  const clearance = row.querySelector<HTMLInputElement>('.clearance')!;
  clearance.value = String(group.clearance);
  clearance.oninput = () => {
    const value = Number(clearance.value);
    if (!Number.isFinite(value)) return;
    checkpoint(`clearance:${group.id}`);
    group.clearance = value;
    queuePreview();
    status(`${group.name}: clearance ${value.toFixed(2)} mm.`);
  };

  const direction = row.querySelector<HTMLSelectElement>('.direction')!;
  direction.value = group.direction;
  direction.onchange = () => {
    // The sign of the depth is the direction, so choosing one flips the sign: the
    // two controls cannot disagree, and a group flipped to inward becomes a pocket.
    const next = direction.value as Group['direction'];
    if (next === group.direction) return;
    checkpoint();
    group.direction = next;
    group.depth = next === 'inward' ? -Math.abs(group.depth) : Math.abs(group.depth);
    depth.value = String(group.depth);
    row.classList.toggle('excluded', !exportsGroup(group));
    const summary = row.querySelector<HTMLElement>('.transform');
    if (summary) summary.textContent = transformSummary(group, context.face.shared);
    context.syncTransformInputs();
    queuePreview();
    status(withWarnings(`${group.name}: ${next === 'inward' ? 'inward, set into the part' : 'outward, raised from the surface'}.`));
    context.refreshWallWarnings();
  };

  const target = row.querySelector<HTMLSelectElement>('.target')!;
  target.onchange = () => {
    if (!group.objects.length) return;
    const destination = target.value === '__new'
      ? createGroup(window.prompt('New group name', 'Group') || 'Group', group.objects, group.color)
      : face.groups.find((other) => other.id === target.value);
    if (!destination) return;
    checkpoint();
    const next = target.value === '__new' ? [...face.groups, destination] : face.groups;
    face.groups = moveObjects(next, destination, group.objects);
    context.renderGroups();
    queuePreview();
  };

  row.querySelector<HTMLButtonElement>('.delete')!.onclick = () => {
    const names = group.objects.map((object: Artwork) => object.name).join(', ');
    checkpoint();
    face.groups = context.deleteGroup(face.groups, group.id);
    face.selectedGroupIds = face.selectedGroupIds.filter((id) => id !== group.id);
    context.renderGroups();
    context.syncTransformInputs();
    queuePreview();
    status(`Deleted group ${group.name}${names ? ` (${names})` : ''}.`);
  };

  row.onclick = (event) => {
    if ((event.target as HTMLElement).closest('input,select,button')) return;
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    // A selection change must not rebuild geometry; it moves handles and tint only.
    context.applySelection(additive
      ? face.selectedGroupIds.includes(group.id)
        ? face.selectedGroupIds.filter((id) => id !== group.id)
        : [...face.selectedGroupIds, group.id]
      : [group.id]);
  };

  // Hovering a row outlines that group on the model, so "which shape is Skin?"
  // is answered without dragging anything (spec 0011 AC8). Leaving the row (or
  // its list, which fires leave on the row) clears it.
  row.addEventListener('pointerenter', () => context.onHoverGroup(group.id));
  row.addEventListener('pointerleave', () => context.onHoverGroup(null));

  row.ondragstart = (event) => event.dataTransfer?.setData('text/plain', group.id);
  row.ondragover = (event) => { event.preventDefault(); row.classList.add('drop'); };
  row.ondragleave = () => row.classList.remove('drop');
  row.ondrop = (event) => {
    event.preventDefault();
    row.classList.remove('drop');
    const from = face.groups.find((other) => other.id === event.dataTransfer?.getData('text/plain'));
    if (!from || from.id === group.id || !from.objects.length) return;
    checkpoint();
    face.groups = moveObjects(face.groups, group, from.objects);
    face.selectedGroupIds = [group.id];
    context.renderGroups();
    context.syncTransformInputs();
    queuePreview();
  };
  return row;
}
