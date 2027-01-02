/**
 * The group list: one editable row per group of the active face.
 *
 * Extracted from `main.ts` because the row is the densest piece of UI in the app —
 * name, colour, visibility, depth, clearance, direction, move-to and delete, each
 * with its own undo key. It takes everything it needs through `GroupRowContext`
 * rather than reaching into module state, so the wiring stays visible.
 */

import type { FilamentSlot, Group, Outline, OutlineEdges, Placement, UnderLayer } from '../core/groups';
import {
    MAX_UNDERPRINT_LAYERS, createGroup, defaultOutline, defaultUnderLayer, directionOf, effectivePlacement,
    dominantColor, hasOutline, inDrawingOrder, moveObjects, regroupKeepingScale, stackDepth
} from '../core/groups';
import { assignSlots, dropEmptied, paintColor, slotLabel, useSlot } from '../core/filaments';
import type { Palette } from '../core/filaments';
import { applyColor, SLOTS_FULL, slotWarnings } from '../core/group-colors';
import type { ColorTarget } from '../core/group-colors';
import { bindSwatch, colorChip } from './color-controls';
import type { ColorControls } from './color-controls';
import { textOfGroup } from '../core/workspace';
import type { FaceWork } from '../core/workspace';
import type { Artwork } from '../core/svg-artwork';
import { maxCountFor, snapToLayers, type DepthDisplay, type DepthForm } from '../core/depth-form';
import { createDepthEntry, numericDraft, validCount, type DepthEntry } from './depth-entry';
import { depthDisplay, layerText, setGroupDepth } from './depth-display';
import { getPreferences } from './preferences-store';
import { convertStep, formatField, formatSummary, toMillimetres, unitSuffix } from '../core/units';

export interface GroupRowContext {
  face: FaceWork;
  colors?: ColorControls;
  clusters?: () => Group[][];
  syncBulk?: () => void;
  /** Records the state before an edit; the key lets continuous edits coalesce. */
  checkpoint: (key?: string | null) => void;
  /** Opens the text form on the text this group holds (spec 0049). */
  editText: (groupId: string) => void;
  renderFaces: () => void;
  renderGroups: () => void;
  queuePreview: () => void;
  syncTransformInputs: () => void;
  chooseDepthForm: (group: Group, form: DepthForm) => void;
  updateHandleSummary: () => void;
  /** Placement scope, so the active card can say which groups Placement edits. */
  scope: 'all' | 'group';
  /** Multi-group faces offer the same fold controls in both scopes. */
  summaryOnly: boolean;
  status(message: string): void;
  outlineStatus(id: string, message: string, failed: boolean): void;
  activeGroup: () => Group | null;
  /** Sets the active selection without re-clipping any preview (spec 0011). */
  applySelection: (ids: string[]) => void;
  /** Outlines a group on the model while its row is hovered (spec 0011 AC8). */
  onHoverGroup: (id: string | null) => void;
  deleteGroup: (groups: Group[], id: string) => Group[];
  /** Recomputes wall-warning persistent items for every group and updates the
   * warning area; called after any depth or direction change (R2).
   */
  refreshWallWarnings: () => void;
  /**
   * Names of the groups that share a shape with the group — its cluster — the
   * group itself first (spec 0026). An outline builds a band around the whole
   * shape, so a card must say which groups that reaches. Absent means the card
   * knows no neighbours and names the group alone.
   */
  shapeOf?: (id: string) => string[];
  /**
   * The device's outline preset (spec 0022's `outlinePreset`), or null when none
   * is set. The card offers **Use default** only while there is one, and applies
   * it to its own group only — never on its own, never on open.
   */
  outlinePreset?: () => Outline | null;
  /**
   * True when `next` on the group would erase its shape or a member of it (an
   * `inner`/`both` width at or past the cluster's thinnest half-width). The card
   * refuses such an edit at input with a named message, rather than letting
   * generate produce an empty body. Absent means no kernel to ask; nothing is refused.
   */
  outlineErases?: (group: Group, next: Outline) => boolean;
  /** The device's underprint preset (spec 0025 AC12); a copy the card may keep. */
  underprintPreset: () => UnderLayer[];
  /** Stores a stack as the device preset: one preferences write, no undo step. */
  saveUnderprintPreset: (layers: UnderLayer[]) => void;
  slots: () => FilamentSlot[];
  /** Redraws the slot table after an edit that leaves the cards as they are. */
  renderSlots: () => void;
  /** Every face, so a colour edit can tell whether something else uses a slot. */
  filaments: () => Palette;
}

/** Two stacks are the same preset when every layer's stored fields match. */
export function sameStack(a: readonly UnderLayer[], b: readonly UnderLayer[]): boolean {
  return a.length === b.length && a.every((layer, index) =>
    layer.thickness === b[index].thickness
    && layer.color.toLowerCase() === b[index].color.toLowerCase()
    && (layer.material || '') === (b[index].material || ''));
}

/** Layers copied out of a preset, so the group and the preset never share an object. */
const copyLayers = (layers: readonly UnderLayer[]): UnderLayer[] =>
  layers.map(({ thickness, color, material }) => material ? { thickness, color, material } : { thickness, color });

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]!));

/**
 * Plain millimetres, as the UI shows them until the unit preference lands (spec
 * 0023). Two decimals by default: a layer is 0.20 mm, not 0.2 mm.
 */
export function mm(value: number, digits = 2): string {
  const units = getPreferences().units;
  if (units === 'metric') return `${Number.isFinite(value) ? value.toFixed(digits) : '0.00'} mm`;
  return `${formatField(value, units)} in`;
}

/** Millimetres of base material a group carries past its own depth. */
export function underprintThickness(group: Group): number {
  return (group.underprint ?? []).reduce((total, layer) => total + layer.thickness, 0);
}

/** One-line underprint readout: `none`, or the layer count, its thickness and the total. */
export function underprintLine(group: Group): string {
  const layers = group.underprint ?? [];
  if (!layers.length) return 'Underprint · none';
  const display = depthDisplay(group);
  const formulation = display.form === 'printer-layers' ? ` (${layerText(stackDepth(group), display.height)})` : '';
  return `Underprint · ${layers.length} layer${layers.length === 1 ? '' : 's'} · ${mm(underprintThickness(group))} · total ${mm(stackDepth(group))}${formulation}`;
}

/**
 * The depth figure plus, when the group carries layers, the total the pocket is
 * cut to: `-0.50 mm inward, total 1.30 mm with 2 layers`.
 *
 * The insert's own depth stays the figure named first. A stack spends depth
 * invisibly, so the total is stated wherever the depth is (spec 0025).
 */
export function depthStatus(group: Group, depth = group.depth, display = depthDisplay(group)): string {
  const layers = (group.underprint ?? []).length;
  const units = getPreferences().units;
  const formulation = display.form === 'printer-layers' && depth !== 0 ? `${layerText(depth, display.height)} ${unitSuffix(units)} = ` : '';
  const head = `${formulation}${formatField(depth, units)} ${unitSuffix(units)} ${directionOf(depth)}`;
  if (!layers) return head;
  const total = Math.abs(depth) + underprintThickness(group);
  if (display.form === 'printer-layers') {
    const bands = group.underprint.map((layer) => `${layerText(layer.thickness, bandHeights.get(layer) ?? display.height)} ${unitSuffix(units)} base`).join(' + ');
    return `${head} insert, ${bands}, total ${mm(total)}`;
  }
  return `${head}, total ${mm(total)} with ${layers} layer${layers === 1 ? '' : 's'}`;
}

/**
 * The stack behind a group's total, for the wall warning: `0.5 mm insert + 2 ×
 * 0.4 mm underprint`. Null when the group carries no layers, so the warning keeps
 * its single-figure wording.
 */
export function depthBreakdown(group: Group): string | null {
  const layers = group.underprint ?? [];
  if (!layers.length) return null;
  const thicknesses = layers.map((layer) => layer.thickness);
  const even = thicknesses.every((thickness) => thickness === thicknesses[0]);
  const stack = even
    ? `${layers.length} × ${mm(thicknesses[0], 1)}`
    : thicknesses.map((thickness) => mm(thickness, 1)).join(' + ');
  return `${mm(Math.abs(group.depth), 1)} insert + ${stack} underprint`;
}

/**
 * The wall warning's sentence: the stack's total, and what makes it up when there
 * is a stack to name. `Ruby cuts through the part: 1.3 mm deep (0.5 mm insert +
 * 2 × 0.4 mm underprint), 1.0 mm of material at its thinnest.` (spec 0016, spec 0025).
 */
export function wallWarning(faceLabel: string, group: Group, total: number, wall: number): string {
  const breakdown = depthBreakdown(group);
  const display = depthDisplay(group);
  const units = getPreferences().units;
  const layers = display.form === 'printer-layers' ? `${layerText(Math.sign(group.depth) * total, display.height)} ${unitSuffix(units)}` : '';
  const detail = [layers, breakdown].filter(Boolean).join('; ');
  // Owner decision (finding 10): name the consequence ("cuts through"), state both
  // measurements plainly, end with "at its thinnest." so the sentence reads
  // correctly when the two numbers are equal.
  const depthPart = `${formatSummary(total, units)} ${unitSuffix(units)} deep${detail ? ` (${detail})` : ''}`;
  return `${faceLabel}: ${group.name} cuts through the part: ${depthPart}, ${formatSummary(wall, units)} ${unitSuffix(units)} of material at its thinnest.`;
}

/**
 * The thin-floor hint (spec 0037 Part A). Field precision, so what is left never
 * reads as a rounded zero, and "just under" where it would print as the minimum.
 */
export function floorHint(faceLabel: string, group: Group, left: number): string {
  const { units, minFloor } = getPreferences();
  // The slack keeps float noise on an exact 0.01 mm from reading as less.
  let amount = left < 0.01 - 1e-6 ? `less than ${formatField(0.01, units)}` : formatField(left, units);
  if (amount === formatField(minFloor, units)) amount = `just under ${amount}`;
  return `${faceLabel}: ${group.name} leaves ${amount} ${unitSuffix(units)} of material under it.`;
}

/** Said when a round wall's facets run inside the cylinder fitted to it (spec 0047). */
export function shallowHint(faceLabel: string, group: Group, total: number, shallower: number): string {
  const { units } = getPreferences(), unit = unitSuffix(units);
  return `${faceLabel}: ${group.name} comes out up to ${formatField(shallower, units)} ${unit} shallower than its ${formatSummary(total, units)} ${unit} in places. Depth is measured from the fitted circle, and the facets of this wall do not line up with its axis.`;
}

/** Said when artwork reaches past the round wall that was found, which can be less than the part has (spec 0047). */
export function trimmingHint(faceLabel: string, group: Group): string {
  return `${faceLabel}: ${group.name} reaches past the wall that was found, or into a hole, so that part will not be cut. Check the preview, then move or shrink it.`;
}

/** Said when the surface of a round wall carries on past it, as on a slight cone (spec 0047). */
export function taperHint(faceLabel: string, group: Group): string {
  return `${faceLabel}: ${group.name} is on a wall that is not evenly round, so the wall may end partway across the part. Generate bodies and check that the artwork is not cut short.`;
}

/** One-line transform readout, so a row can be understood without opening it. */
export function transformSummary(group: Group, shared: Placement): string {
  const { x, y, rotation, scaleX, scaleY } = effectivePlacement(group.placement, shared);
  const stretch = scaleX === scaleY ? `${(scaleX * 100).toFixed(0)}%` : `${(scaleX * 100).toFixed(0)}/${(scaleY * 100).toFixed(0)}%`;
  const display = depthDisplay(group);
  const units = getPreferences().units;
  const formulation = display.form === 'printer-layers' && group.depth !== 0 ? ` (${layerText(group.depth, display.height)})` : '';
  // Finding 19: depth=0 means the group is excluded from export; show that
  // explicitly rather than the misleading "0.0 mm" figure.
  const depthStr = group.depth === 0 ? 'excluded' : `${formatSummary(group.depth, units)} ${unitSuffix(units)}${formulation}`;
  const depth = `x ${formatSummary(x, units)} · y ${formatSummary(y, units)} · ${rotation.toFixed(0)}° · ${stretch} · ${depthStr}`;
  // The total is named as a total, only when there is a stack to total up.
  const total = (group.underprint ?? []).length ? ` · total ${mm(stackDepth(group))}` : '';
  const outline = hasOutline(group.outline) ? ` · outline ${units === 'metric' ? Number(group.outline.width.toFixed(2)) : formatField(group.outline.width, units)} ${unitSuffix(units)}` : '';
  return `${depth}${total}${outline}`;
}

/**
 * One sentence naming what the next generate will build around this group's shape
 * (spec 0026): `A: outline 0.4 mm inward, outer edge.`, and when the shape is more
 * than one group `A + B: outline 0.4 mm inward, outer edge (one shape).`, since
 * the setting then reaches the neighbours' geometry too.
 */
export function outlineStatus(shape: string[], group: Pick<Group, 'depth' | 'outline'>): string {
  const names = shape.join(' + ');
  const outline = group.outline;
  if (!hasOutline(outline)) return `${names}: no outline.`;
  const edges = outline.edges === 'inner' ? 'inner edge' : outline.edges === 'both' ? 'both sides' : 'outer edge';
  const units = getPreferences().units;
  const sentence = `${names}: outline ${units === 'metric' ? Number(outline.width.toFixed(2)) : formatField(outline.width, units)} ${unitSuffix(units)} ${directionOf(group.depth)}, ${edges}`;
  return shape.length > 1 ? `${sentence} (one shape).` : `${sentence}.`;
}

/**
 * Group cards the session has folded open. "All groups" scope folds them by
 * default (spec 0012): the list is the overview there and the Placement panel
 * already edits the shared transform, so the full form per card pushed the export
 * block below the fold. Sessions start with no ids in the set.
 */
const expanded = new Set<string>();

/** Open through the same fold transition as a click, then resolve the newly mounted editor. */
export function focusGroupDepth(list: HTMLElement, groupId: string): void {
  const card = `fieldset[data-id="${CSS.escape(groupId)}"]`;
  list.querySelector<HTMLButtonElement>(`${card} .fold[aria-expanded="false"]`)?.click();
  const editor = list.querySelector<HTMLInputElement>(
    `${card} .depthControl .distanceField:not([hidden]) .depth, ${card} .depthControl .layerFields:not([hidden]) .layers`,
  )!;
  editor.scrollIntoView({ block: 'center', inline: 'nearest' });
  editor.focus({ preventScroll: true });
}
const bandHeights = new WeakMap<UnderLayer, number>();

/**
 * A structural path from one element down to `element`, as
 * `tag.class:index>tag.class:index…`.
 *
 * A rebuild replaces every node with an equivalent one, so an identity that
 * survives it cannot be the node itself nor the first class it happens to carry:
 * the underprint block has one `.layerColor` per layer row, and "first `.layerColor`
 * in the card" restores focus to layer 1 when the user was editing layer 2. The path
 * does survive, because the row's DOM is derived deterministically from the group:
 * the same control is at the same place in the same card every time it is built.
 */
function focusPath(from: HTMLElement, element: HTMLElement): string {
  const parts: string[] = [];
  let node: HTMLElement | null = element;
  while (node && node !== from) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) return '';
    const className = typeof node.className === 'string' ? node.className.split(/\s+/).filter(Boolean)[0] : '';
    const index = [...parent.children].indexOf(node);
    parts.unshift(`${node.tagName.toLowerCase()}${className ? `.${className}` : ''}:${index}`);
    node = parent;
  }
  return node === from ? parts.join('>') : '';
}

/** Resolves a `focusPath` against a freshly built card; null if that node is gone. */
function focusByPath(from: HTMLElement, path: string): HTMLElement | null {
  if (!path) return null;
  let node: HTMLElement = from;
  for (const part of path.split('>')) {
    const at = part.lastIndexOf(':');
    if (at < 0) return null;
    const child = node.children[Number(part.slice(at + 1))] as HTMLElement | undefined;
    if (!child) return null;
    node = child;
  }
  return node === from ? null : node;
}

/** The invoking select may disappear when a move empties its source. */
export function nameGroup(invoker: HTMLElement, initial: string, create: (name: string) => string): void {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'New group');
  dialog.innerHTML = `<form method="dialog" class="dialog-body">
    <h2>New group</h2>
    <label>Group name <input name="name" required></label>
    <div class="feedback-actions"><button type="button" class="cancel">Cancel</button><button value="create">Create group</button></div>
  </form>`;
  const input = dialog.querySelector<HTMLInputElement>('input')!;
  input.value = initial;
  dialog.querySelector<HTMLButtonElement>('.cancel')!.onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (dialog.returnValue !== 'create') {
      invoker.focus();
      return;
    }
    const id = create(input.value.trim() || 'Group');
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`#groups fieldset[data-id="${id}"] .name`)?.focus());
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  input.select();
}

/** Rebuilds the whole list from the active face's groups. */
export function renderGroupRows(list: HTMLElement, context: GroupRowContext): void {
  const { face } = context;
  // A selection rebuilds the list, which would drop keyboard focus to the body and
  // make the second ⇧+Enter land nowhere. Remember which card held focus and put it
  // back after the swap, so selecting from the keyboard is repeatable.
  // Duck-typed rather than `instanceof HTMLElement`: the row builder also runs under
  // the unit tests' minimal DOM, where the global constructor is not defined.
  const focusedElement = list.ownerDocument.activeElement as HTMLElement | null;
  const previous = focusedElement && list.contains(focusedElement) ? focusedElement : null;
  const focusedCard = previous?.closest<HTMLElement>('fieldset[data-id]') ?? null;
  const focused = focusedCard?.dataset.id ?? null;
  // The exact control, not the first element sharing its class: a card holds one
  // `.layerColor` per underprint layer, so a class lookup would silently move focus
  // to a sibling layer's field.
  const control = previous && focusedCard && previous !== focusedCard ? focusPath(focusedCard, previous) : '';
  list.replaceChildren();
  if (!face.groups.length) {
    list.innerHTML = `<p class="hint inline-notice">No groups on ${escapeHtml(face.label)} yet. Load an SVG or add text.</p>`;
    return;
  }
  // Folded cards die with their group ids; ids are never reused, so the set stays
  // small without pruning.
  for (const [index, group] of face.groups.entries()) {
    list.appendChild(buildRow(index, group, context, !context.summaryOnly || expanded.has(group.id)));
  }
  if (focused) {
    const card = list.querySelector<HTMLElement>(`fieldset[data-id="${focused}"]`);
    const target = (card && focusByPath(card, control)) || card;
    target?.focus({ preventScroll: true });
  }
}

function buildRow(index: number, group: Group, context: GroupRowContext, expandedView: boolean): HTMLElement {
  const { face, checkpoint, queuePreview, status } = context;
  const underprintPreset = context.underprintPreset();
  const printed = (paint: { color: string; slot?: number }) => paintColor(context.slots(), paint);
  const printedStack = () => (group.underprint ?? []).map((layer) => ({ ...layer, color: printed(layer) }));
  const originals = new Set(group.objects.map((object) => object.color.toLowerCase()));
  const row = document.createElement('fieldset');
  row.className = 'group';
  row.dataset.id = group.id;
  // Three ranks, the same three the model draws: active (solid accent outline),
  // also selected (dashed), plain. A row is `selected` when either selection kind
  // applies and `active` only for the one the handles, fields and scope edit, so
  // colour alone never has to carry the difference (spec 0011).
  // An empty selection leaves every card idle.
  const active = face.selectedGroupIds[0] === group.id;
  const selected = face.selectedGroupIds.includes(group.id);
  if (selected) row.classList.add('selected');
  if (active) row.classList.add('active');
  row.dataset.rank = active ? 'active' : selected ? 'selected' : 'idle';
  if (!expandedView) row.classList.add('folded');
  // An outline builds a band around the whole shape this group belongs to, so the
  // card names its cluster before the band appears (spec 0026's cluster indicator).
  const shape = context.shapeOf?.(group.id) ?? [group.name];
  const preset = context.outlinePreset?.() ?? null;
  const units = getPreferences().units;
  const clusterTag = shape.length > 1
    ? `<p class="clusterTag">One shape with ${shape.slice(1).map(escapeHtml).join(', ')} — the outline runs around all ${shape.length}.</p>`
    : '';
  // The active card says which groups Placement edits. Without it "All groups"
  // reads as if the highlight were wrong.
  const several = face.selectedGroupIds.length;
  const edited = context.scope === 'all' ? 'all groups' : several > 1 ? `the ${several} selected groups` : 'this group';
  const lead = context.scope === 'group' ? context.activeGroup() : null;
  const activeTag = active && face.groups.length > 1
    ? `<p class="activeTag"><span class="rankGlyph" aria-hidden="true"></span>Active group · Placement edits ${edited}</p>`
    : selected && face.groups.length > 1
      ? `<p class="activeTag also"><span class="rankGlyph" aria-hidden="true"></span>Also selected · ${lead ? `moves with ${escapeHtml(lead.name)}` : '⇧/⌘-click to add or remove'}</p>`
      : '';
  const text = textOfGroup(face, group);
  const editText = text === null ? '' : typeof text === 'string'
    ? `<div class="editText blocked"><button class="editTextButton" type="button" disabled>Edit text</button><span class="hint">${escapeHtml(text)}</span></div>`
    : '<div class="editText"><button class="editTextButton" type="button">Edit text</button></div>';
  row.draggable = true;
  row.innerHTML = `
    <legend><input class="name" type="text" aria-label="Group name"><span class="count">${index + 1} · ${group.objects.length} object${group.objects.length === 1 ? '' : 's'}</span>${context.summaryOnly ? `<button class="fold" type="button" title="Show this group's depth, clearance and move controls" aria-expanded="${expandedView}"></button>` : ''}</legend>
    ${activeTag}<p class="stateLine" hidden><span class="stateBadge"></span></p><p class="transform"><span class="depthSwatch" aria-hidden="true"></span><span class="summaryText">${escapeHtml(transformSummary(group, face.shared))}</span></p>
    ${editText}
    ${originals.size > 1 ? `<p class="hint inline-notice oneColour">Its ${originals.size} artwork colours print in one. To print each in its own, use <strong>By fill colour</strong> above, which regroups this whole face.</p>` : ''}
    <div class="row">
      <label title="The colour this group prints in">Colour <input class="color" type="color"></label>
      <label>Print slot <select class="slotSelect"></select></label>
      <label class="toggle"><input class="visible" type="checkbox"> Visible</label>
      <label class="toggle"><input class="include" type="checkbox"> Include in export</label>
    </div>
    <div class="artworkColors" hidden></div>
    <div class="row depthRow">
      <div class="depthControl"></div>
      <p class="hint inline-notice">Negative depth or layers cut inward; positive values raise the artwork.</p>
    </div>
    <div class="includeEntry" hidden>
      <label>Enter the depth to include <span class="includeUnit"></span><input class="includeDepth" type="number" required></label>
      <div class="feedback-actions"><button class="cancelInclude" type="button">Cancel</button><button class="confirmInclude" type="button">Include</button></div>
    </div>
    <div class="row">
      <label title="Clearance offset: positive loosens the fit">Clearance (${unitSuffix(units)}) <input class="clearance" type="number" step="${convertStep(0.05, units)}"></label>
    </div>
    <section class="underprint">
      <p class="underprintLine">${escapeHtml(underprintLine(group))}</p>
      ${(group.underprint ?? []).map((_layer, index) => `
        <div class="layer" data-layer="${index}">
          <div class="layerDepth"></div>
          <label>Colour <input class="layerColor" type="color"></label>
          <label>Base print slot <select class="layerSlot"></select></label>
          <label>Material <input class="layerMaterial" type="text" placeholder="White base"></label>
          <button class="layerRemove" type="button" title="Remove this layer">Remove</button>
        </div>`).join('')}
      <div class="underprintActions">
        <button class="addLayer" type="button"${(group.underprint ?? []).length >= MAX_UNDERPRINT_LAYERS ? ' disabled title="Two layers is the cap"' : ''}>+ Add layer</button>
        ${underprintPreset.length && !sameStack(printedStack(), underprintPreset) ? `<button class="useDefault" type="button" title="Replace this group's layers with this device's default underprint">Use default</button>` : ''}
        ${!sameStack(printedStack(), underprintPreset) ? `<button class="saveDefault" type="button" title="${(group.underprint ?? []).length ? 'Remember these layers as this device’s default underprint' : 'Forget this device’s default underprint'}">${(group.underprint ?? []).length ? 'Save as default' : 'Clear default'}</button>` : ''}
      </div>
    </section>
    <div class="row">
      <label class="toggle" title="One solid border around the shape this group belongs to"><input class="outlineOn" type="checkbox"> Outline</label>
      ${preset ? '<button class="outlineDefault" type="button" title="Apply the default outline from Settings to this group">Use default</button>' : ''}
    </div>
    ${clusterTag}<div class="row three outlineFields">
      <label title="Distance into the band, measured from the cluster's edge">Width (${unitSuffix(units)}) <input class="outlineWidth" type="number" min="${units === 'metric' ? '0.01' : '0.0004'}" step="${convertStep(0.05, units)}"></label>
      <label title="Which edges the band follows">Edges <select class="outlineEdges"><option value="outer">Outer only</option><option value="inner">Inner only</option><option value="both">Both sides</option></select></label>
      <label title="The band is its own colour body">Outline colour <input class="outlineColor" type="color"></label>
    </div>
    <div class="row outlineFields">
      <label>Outline material <input class="outlineMaterial" type="text" placeholder="optional"></label>
      <label>Outline print slot <select class="outlineSlot"></select></label>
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
    const next = name.value.trim();
    if (!next || next === group.name) { name.value = group.name; return; }
    checkpoint();
    group.name = next;
    name.value = group.name;
    context.renderGroups();
    queuePreview();
  };

  // Each card folds independently of scope, selection and the other cards.
  row.querySelector<HTMLButtonElement>('.fold')?.addEventListener('click', (event) => {
    event.stopPropagation();
    const opening = !expanded.has(group.id);
    if (!opening) {
      expanded.delete(group.id);
    } else {
      expanded.add(group.id);
    }
    // Save the list reference before renderGroups replaces all children.
    const list = row.parentElement;
    context.renderGroups();
    // AC1 (spec 0045): scroll the depth input into view when a card is opened.
    if (opening && list) {
      const card = `fieldset[data-id="${CSS.escape(group.id)}"]`;
      list.querySelector<HTMLElement>(
        `${card} .depthControl .distanceField:not([hidden]) .depth, ${card} .depthControl .layerFields:not([hidden]) .layers`,
      )?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });

  const bindSlot = (select: HTMLSelectElement, paint: { color: string; slot?: number }) => {
    const slots = context.slots();
    for (const [i, slot] of slots.entries()) select.add(new Option(slotLabel(slot, i + 1), String(i + 1)));
    if (!paint.slot) return;
    select.value = String(paint.slot);
    select.style.borderLeft = `8px solid ${slots[paint.slot - 1].color}`;
    select.onchange = () => {
      checkpoint();
      useSlot(context.filaments(), [paint], Number(select.value));
      context.renderGroups();
      queuePreview();
      const warnings = slotWarnings(new Set([group]), paint === group ? context.clusters?.() ?? [] : [], slots);
      if (warnings.length) status(warnings.join(' '));
    };
  };
  bindSlot(row.querySelector<HTMLSelectElement>('.slotSelect')!, group);
  const color = row.querySelector<HTMLInputElement>('.color')!;
  color.value = printed(group);
  const artwork = row.querySelector<HTMLElement>('.artworkColors')!;
  const syncArtwork = () => {
    artwork.hidden = !originals.size || (originals.size === 1 && originals.has(printed(group)));
  };
  const editColor = (target: ColorTarget, key: string) => (hex: string, continuous: boolean) => {
    const result = applyColor(context.filaments(), [group], target, hex, () => checkpoint(continuous ? key : null));
    if (result.full) status(SLOTS_FULL);
    // A finished pick redraws every slot list; mid-drag that would unmount the swatch.
    if (!continuous) context.renderGroups();
    if (!result.changed) return;
    if (target === 'fill') {
      depthSwatch.style.background = printed(group);
      if (name.value !== group.name) {
        name.value = group.name;
        row.setAttribute('aria-label', `${group.name}, ${active ? 'active group' : selected ? 'also selected' : 'not selected'}`);
        for (const option of row.parentElement?.querySelectorAll<HTMLOptionElement>('.target option') ?? []) {
          if (option.value === group.id) option.textContent = group.name;
        }
        context.syncTransformInputs();
      }
      syncArtwork();
    }
    const message = target === 'outline' ? outlineStatus(shape, group) : `${group.name}: ${hex}.`;
    const warnings = slotWarnings(new Set([group]), target === 'fill' ? context.clusters?.() ?? [] : [], context.slots());
    status([message, ...warnings].join(' '));
    queuePreview();
  };
  const fill = editColor('fill', `color:${group.id}`);
  const syncFill = bindSwatch(color, fill, context.colors);
  const restore = (hex: string) => {
    color.value = hex;
    syncFill();
    fill(hex, false);
  };
  artwork.textContent = `Artwork: ${originals.size} colour${originals.size === 1 ? '' : 's'}`;
  for (const hex of originals) artwork.append(colorChip(hex, 'Artwork colour', restore));
  const useArtwork = document.createElement('button');
  useArtwork.type = 'button';
  useArtwork.className = 'useArtwork';
  useArtwork.textContent = 'Use artwork colour';
  useArtwork.onclick = () => restore(dominantColor(group.objects));
  artwork.append(useArtwork);
  syncArtwork();

  // State line and colour swatch are derived from group state; both update without
  // a full list rebuild so the card stays accurate as the user edits.
  const stateLine = row.querySelector<HTMLElement>('.stateLine')!;
  const stateBadge = row.querySelector<HTMLElement>('.stateBadge')!;
  const depthSwatch = row.querySelector<HTMLElement>('.depthSwatch')!;
  depthSwatch.style.background = printed(group);
  const summaryLine = () => {
    row.querySelector<HTMLElement>('.summaryText')!.textContent = transformSummary(group, face.shared);
  };
  const visible = row.querySelector<HTMLInputElement>('.visible')!;
  const include = row.querySelector<HTMLInputElement>('.include')!;
  const includeEntry = row.querySelector<HTMLElement>('.includeEntry')!;
  const input = row.querySelector<HTMLInputElement>('.includeDepth')!;
  const draft = numericDraft(input);
  const confirm = row.querySelector<HTMLButtonElement>('.confirmInclude')!;
  const bandEntries: DepthEntry[] = [];

  const savedDisplay = (): DepthDisplay => ({
    form: group.restoredForm!, height: group.restoredLayerHeight ?? depthDisplay(group).height,
  });
  const syncState = () => {
    const excluded = group.depth === 0;
    row.classList.toggle('excluded', excluded);
    include.checked = !excluded;
    visible.checked = group.visible;
    stateLine.hidden = !excluded && group.visible;
    if (!excluded) {
      stateBadge.textContent = group.visible ? '' : 'Hidden';
      return;
    }
    const saved = group.restoredDepth === undefined ? 'no saved depth'
      : `saved ${depthStatus(group, group.restoredDepth, savedDisplay())}`;
    stateBadge.textContent = `${group.visible ? 'Excluded' : 'Hidden · excluded'} · ${saved}`;
  };
  syncState();

  visible.onchange = () => {
    checkpoint();
    group.visible = visible.checked;
    // What prints changed, so the slot-count warning may have.
    context.renderSlots();
    syncState();
    context.syncTransformInputs();
    context.refreshWallWarnings();
    queuePreview();
  };

  const updateDepth = (value: number, display = depthDisplay(group)) => {
    if (Math.abs(value) > 100 || value === group.depth) return;
    checkpoint();
    setGroupDepth(group, value, display);
    context.renderSlots();
    includeEntry.hidden = true;
    syncState();
    entry.sync();
    for (const band of bandEntries) band.sync();
    summaryLine();
    row.querySelector<HTMLElement>('.underprintLine')!.textContent = underprintLine(group);
    context.syncTransformInputs();
    context.refreshWallWarnings();
    status(`${group.name}: ${value === 0 ? 'excluded from export' : depthStatus(group)}.`);
    queuePreview();
  };

  // An unknown prior value is a separate, explicit confirmation, never a
  // blur-commit. The signed count uses the group's exact (not displayed) ruler.
  const includeValue = (): number | null => {
    const value = draft.value();
    if (value === null || value === 0) return null;
    const { form, height } = depthDisplay(group);
    if (form === 'printer-layers') return validCount(value, height, true) ? value * height : null;
    const depth = toMillimetres(value, units);
    return Math.abs(depth) <= 100 ? depth : null;
  };
  include.onchange = () => {
    if (!include.checked) {
      updateDepth(0);
    } else if (group.restoredDepth !== undefined) {
      updateDepth(group.restoredDepth, savedDisplay());
    } else {
      const { form, height } = depthDisplay(group);
      const layers = form === 'printer-layers';
      const limit = layers ? maxCountFor(height) : convertStep(100, units);
      include.checked = false;
      input.value = '';
      draft.reset();
      input.min = String(-limit);
      input.max = String(limit);
      input.step = layers ? '1' : 'any';
      row.querySelector<HTMLElement>('.includeUnit')!.textContent = layers
        ? `Signed layers × ${units === 'metric' ? height : formatField(height, units)} ${unitSuffix(units)}`
        : `Signed distance (${unitSuffix(units)})`;
      confirm.disabled = true;
      includeEntry.hidden = false;
      input.focus();
    }
  };
  const cancelInclude = () => {
    includeEntry.hidden = true;
    input.value = '';
    draft.reset();
    include.focus();
  };
  input.oninput = () => { confirm.disabled = includeValue() === null; };
  confirm.onclick = () => {
    const value = includeValue();
    if (value === null) return;
    updateDepth(value);
    include.focus();
  };
  row.querySelector<HTMLButtonElement>('.cancelInclude')!.onclick = cancelInclude;
  includeEntry.onkeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelInclude();
    } else if (event.key === 'Enter' && event.target === input && !event.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      confirm.click();
    }
  };

  const entry = createDepthEntry(
    () => ({ display: depthDisplay(group), depth: group.depth, distanceText: units === 'metric' ? String(group.depth) : formatField(group.depth, units) }),
    {
      onForm: (form) => context.chooseDepthForm(group, form),
      onHeight: (height) => {
        if (depthDisplay(group).height === height) return;
        checkpoint();
        group.depthForm = 'printer-layers';
        group.layerHeight = height;
        includeEntry.hidden = true;
        for (const band of bandEntries) band.sync();
        summaryLine();
        row.querySelector<HTMLElement>('.underprintLine')!.textContent = underprintLine(group);
        context.refreshWallWarnings();
        context.syncTransformInputs();
      },
      onCount: (count) => updateDepth(count * depthDisplay(group).height),
      onDistance: (value) => updateDepth(value),
      onSnap: () => updateDepth(snapToLayers(group.depth, depthDisplay(group).height)),
    },
    {},
    { allowNegativeCount: true },
  );
  row.querySelector('.depthControl')!.append(entry.element);
  entry.sync();

  const clearance = row.querySelector<HTMLInputElement>('.clearance')!;
  clearance.value = units === 'metric' ? String(group.clearance) : formatField(group.clearance, units);
  clearance.oninput = () => {
    if (!clearance.value.trim()) return;
    const value = toMillimetres(Number(clearance.value), units);
    if (!Number.isFinite(value) || value === group.clearance) return;
    checkpoint(`clearance:${group.id}`);
    group.clearance = value;
    queuePreview();
    status(`${group.name}: clearance ${formatField(value, units)} ${unitSuffix(units)}.`);
  };

  // ---- Underprint stack (spec 0025) ----
  // One block under the depth row: a single line naming the stack while it is
  // empty, then one editor per layer and the button that adds one. Always visible,
  // because the button is the only way to start a stack.
  const layers = (): UnderLayer[] => (group.underprint ??= []);
  /** The summary line and the status both state the total, so keep them in step. */
  const refreshStack = (message?: string): void => {
    summaryLine();
    const caption = row.querySelector<HTMLElement>('.underprintLine');
    if (caption) caption.textContent = underprintLine(group);
    if (message) status(message);
    queuePreview();
  };

  row.querySelector<HTMLButtonElement>('.addLayer')?.addEventListener('click', (event) => {
    event.stopPropagation();
    if (layers().length >= MAX_UNDERPRINT_LAYERS) return;
    checkpoint();
    // The preset's layer at this position prefills the new one (spec 0025 AC12);
    // past the preset, or with none, it is the owner's first use case: 0.4 mm of
    // white, two 0.2 mm passes.
    const next = underprintPreset[group.underprint.length];
    group.underprint.push(next ? copyLayers([next])[0] : defaultUnderLayer());
    const added = `${group.name}: ${group.underprint.length} underprint layer${group.underprint.length === 1 ? '' : 's'}, total ${mm(stackDepth(group))}.`;
    // Rendering gives the new layers their slots.
    context.renderGroups();
    status([added, ...slotWarnings(new Set([group]), [], context.slots())].join(' '));
    queuePreview();
  });

  // Use default replaces this group's stack with the device preset. It is the only
  // path besides `+ Add layer` from the preset to a group, and it is always a click:
  // the preset never edits a group on its own, nor on project open.
  row.querySelector<HTMLButtonElement>('.useDefault')?.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!underprintPreset.length) return;
    checkpoint();
    const before = (group.underprint ?? []).map((layer) => layer.slot);
    group.underprint = copyLayers(underprintPreset);
    const applied = `${group.name}: default underprint applied, ${group.underprint.length} layer${group.underprint.length === 1 ? '' : 's'}, total ${mm(stackDepth(group))}.`;
    // The new layers take their slots before the replaced layers' empty ones go.
    assignSlots(context.filaments());
    dropEmptied(context.filaments(), before);
    context.renderGroups();
    status([applied, ...slotWarnings(new Set([group]), [], context.slots())].join(' '));
    queuePreview();
  });

  // Save as default writes this group's stack to the device preferences. It edits
  // no project state, so it takes no undo step; the store's change event re-renders.
  row.querySelector<HTMLButtonElement>('.saveDefault')?.addEventListener('click', (event) => {
    event.stopPropagation();
    const stack = copyLayers(printedStack());
    context.saveUnderprintPreset(stack);
    status(stack.length
      ? `Default underprint saved from ${group.name}: ${stack.length} layer${stack.length === 1 ? '' : 's'}, ${mm(underprintThickness(group))}.`
      : 'Default underprint cleared.');
  });

  for (const element of row.querySelectorAll<HTMLElement>('.layer')) {
    const index = Number(element.dataset.layer);
    const layer = group.underprint[index];

    const updateThickness = (value: number) => {
      if (!Number.isFinite(value) || value <= 0 || value > 100 || value === layer.thickness) return;
      checkpoint();
      layer.thickness = value;
      refreshStack(`${group.name}: base layer ${index + 1} ${mm(value)}, total ${mm(stackDepth(group))}.`);
    };
    const bandEntry = createDepthEntry(
      () => ({
        display: { form: depthDisplay(group).form, height: bandHeights.get(layer) ?? depthDisplay(group).height },
        depth: layer.thickness,
        distanceText: units === 'metric' ? String(layer.thickness) : formatField(layer.thickness, units),
      }),
      {
        onForm: (form) => context.chooseDepthForm(group, form),
        onHeight: (height) => { bandHeights.set(layer, height); },
        onCount: (count) => updateThickness(count * (bandHeights.get(layer) ?? depthDisplay(group).height)),
        onDistance: (value) => updateThickness(value),
        onSnap: () => updateThickness(snapToLayers(layer.thickness, bandHeights.get(layer) ?? depthDisplay(group).height)),
      },
    );
    bandEntry.element.querySelector('.depth')!.classList.add('layerThickness');
    bandEntry.element.querySelector('.distanceField')!.firstChild!.textContent = 'Thickness (mm) ';
    element.querySelector('.layerDepth')!.append(bandEntry.element);
    bandEntries.push(bandEntry);
    bandEntry.sync();

    const color = element.querySelector<HTMLInputElement>('.layerColor')!;
    color.value = printed(layer);
    bindSlot(element.querySelector<HTMLSelectElement>('.layerSlot')!, layer);
    bindSwatch(color, editColor(index === 0 ? 'base1' : 'base2', `layerColor:${group.id}:${index}`), context.colors);

    const material = element.querySelector<HTMLInputElement>('.layerMaterial')!;
    material.value = layer.material ?? '';
    material.onchange = () => {
      checkpoint();
      // An empty box means no material name, not an empty one; the field is free text.
      layer.material = material.value.trim() || undefined;
      status(`${group.name}: base layer ${index + 1} material ${layer.material ?? 'unnamed'}.`);
    };

    element.querySelector<HTMLButtonElement>('.layerRemove')!.addEventListener('click', (event) => {
      event.stopPropagation();
      checkpoint();
      group.underprint.splice(index, 1);
      status(`${group.name}: base layer removed${group.underprint.length ? `, total ${mm(stackDepth(group))}` : ''}.`);
      context.renderGroups();
      queuePreview();
    });
  }

  /* ---- Outline block: the band is the cluster's, not the group's (spec 0026) ---- */
  const outlineOn = row.querySelector<HTMLInputElement>('.outlineOn')!;
  const outlineWidth = row.querySelector<HTMLInputElement>('.outlineWidth')!;
  const outlineEdges = row.querySelector<HTMLSelectElement>('.outlineEdges')!;
  const outlineColor = row.querySelector<HTMLInputElement>('.outlineColor')!;
  const outlineMaterial = row.querySelector<HTMLInputElement>('.outlineMaterial')!;
  const outlineSlot = row.querySelector<HTMLSelectElement>('.outlineSlot')!;
  const syncOutlineName = bindSwatch(outlineColor, editColor('outline', `outlineColor:${group.id}`), context.colors);
  const syncOutline = () => {
    const outline = group.outline;
    row.classList.toggle('outlineOff', !hasOutline(outline));
    outlineOn.checked = hasOutline(outline);
    const width = outline?.width ?? defaultOutline().width;
    outlineWidth.value = units === 'metric' ? String(width) : formatField(width, units);
    outlineEdges.value = outline?.edges ?? 'outer';
    outlineColor.value = outline ? printed(outline) : defaultOutline().color;
    syncOutlineName();
    outlineMaterial.value = outline?.material ?? '';
    outlineSlot.replaceChildren();
    if (outline) bindSlot(outlineSlot, outline);
  };
  syncOutline();
  // Every outline field writes the whole `Outline`, never a partial one: a width
  // with no colour would be a band in whatever the swatch happened to show.
  // A mid-edit state — an outline on one group of a cluster only — is legal, and
  // the disagreement is what generate reports, so the card never blocks the edit.
  // Only a width that would erase the shape is refused here, by name.
  const setOutline = (next: Group['outline']) => {
    if (hasOutline(next) && context.outlineErases?.(group, next)) {
      const others = shape.length > 1 ? ` (one shape with ${shape.slice(1).join(', ')})` : '';
      const threshold = units === 'metric' ? `${Number((2 * next.width).toFixed(2))} mm` : mm(2 * next.width);
      const width = units === 'metric' ? `${next.width} mm` : mm(next.width);
      context.outlineStatus(group.id, `${group.name}${others} is narrower than ${threshold} somewhere; a ${width} ${next.edges === 'both' ? 'both-sides' : 'inner'} outline would erase it. Not applied.`, true);
      syncOutline();
      return;
    }
    checkpoint(`outline:${group.id}`);
    const before = group.outline?.slot;
    group.outline = next;
    if (next && !next.slot && context.slots().length) {
      // Only a preset replaces an outline's colour; the slot it empties goes (spec 0009).
      assignSlots(context.filaments());
      dropEmptied(context.filaments(), [before]);
      context.renderGroups();
    } else {
      syncOutline();
      // Turning the outline off can leave its slot unused.
      context.renderSlots();
    }
    context.syncBulk?.();
    summaryLine();
    queuePreview();
    context.outlineStatus(group.id, [outlineStatus(shape, group), ...slotWarnings(new Set([group]), [], context.slots())].join(' '), false);
  };
  outlineOn.onchange = () => {
    setOutline(outlineOn.checked
      ? { ...defaultOutline(), color: group.outline?.color ?? defaultOutline().color }
      : null);
  };
  row.querySelector<HTMLButtonElement>('.outlineDefault')?.addEventListener('click', (event) => {
    event.stopPropagation();
    // Read at click time: the preset may have changed since the card was drawn.
    const current = context.outlinePreset?.() ?? null;
    if (current) setOutline({ ...current });
  });
  outlineWidth.oninput = () => {
    const value = toMillimetres(Number(outlineWidth.value), units);
    // A cleared, non-numeric or non-positive width is not an outline; leave state
    // alone and let the box re-read from it, as every dimension field does.
    if (outlineWidth.value.trim() === '' || !Number.isFinite(value) || value <= 0) return;
    setOutline({ ...(group.outline ?? defaultOutline()), width: value });
  };
  outlineWidth.onchange = () => syncOutline();
  outlineEdges.onchange = () => {
    setOutline({ ...(group.outline ?? defaultOutline()), edges: outlineEdges.value as OutlineEdges });
  };
  outlineMaterial.onchange = () => {
    if (!hasOutline(group.outline)) return;
    checkpoint();
    const material = outlineMaterial.value.trim();
    group.outline = { ...group.outline, material: material || undefined };
    syncOutline();
    queuePreview();
  };

  const target = row.querySelector<HTMLSelectElement>('.target')!;
  target.onchange = () => {
    if (!group.objects.length) return;
    const move = (destination: Group, isNew: boolean) => {
      checkpoint();
      const next = isNew ? [...face.groups, destination] : face.groups;
      face.groups = inDrawingOrder(moveObjects(next, destination, group.objects), face.objects);
      face.selectedGroupIds = [destination.id];
      context.renderGroups();
      context.syncTransformInputs();
      queuePreview();
    };
    if (target.value !== '__new') {
      const destination = face.groups.find((other) => other.id === target.value);
      if (destination) move(destination, false);
      return;
    }
    target.value = '';
    nameGroup(target, 'Group', (name) => {
      const [destination] = regroupKeepingScale(group.objects, [group],
        (objects) => [{ ...createGroup(name, objects, group.color), slot: group.slot }]);
      move(destination, true);
      return destination.id;
    });
  };

  if (typeof text === 'object' && text) {
    row.querySelector<HTMLButtonElement>('.editTextButton')!.onclick = () => context.editText(group.id);
  }

  row.querySelector<HTMLButtonElement>('.delete')!.onclick = () => {
    const names = group.objects.map((object: Artwork) => object.name).join(', ');
    checkpoint();
    face.groups = context.deleteGroup(face.groups, group.id);
    // Deleting the last selected group moves the selection on; a cleared one stays cleared.
    if (face.selectedGroupIds.includes(group.id)) {
      face.selectedGroupIds = face.selectedGroupIds.filter((id) => id !== group.id);
      if (!face.selectedGroupIds.length && face.groups.length) face.selectedGroupIds = [face.groups[0].id];
    }
    context.renderGroups();
    context.syncTransformInputs();
    queuePreview();
    status(`Deleted group ${group.name}${names ? ` (${names})` : ''}.`);
  };

  const select = (additive: boolean): void => {
    // A selection change must not rebuild geometry; it moves handles and tint only.
    context.applySelection(additive
      ? face.selectedGroupIds.includes(group.id)
        ? face.selectedGroupIds.filter((id) => id !== group.id)
        : [...face.selectedGroupIds, group.id]
      : [group.id]);
  };

  row.onclick = (event) => {
    if ((event.target as HTMLElement).closest('input,select,button,label')) return;
    select(event.shiftKey || event.metaKey || event.ctrlKey);
  };

  // A card is a selectable item, so it has to be reachable and operable without a
  // pointer: Tab to it, Enter or Space selects (⇧ adds to the selection) exactly as
  // a click does. Its own fields stay separately tabbable inside it.
  row.tabIndex = 0;
  row.setAttribute('aria-label', `${group.name}, ${active ? 'active group' : selected ? 'also selected' : 'not selected'}`);
  // `aria-current` is the standard way to say "this is the one in effect", which is
  // exactly what the active card means; screen readers announce it on focus.
  if (active) row.setAttribute('aria-current', 'true');
  row.addEventListener('keydown', (event) => {
    if (event.target !== row || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    event.stopPropagation();
    select(event.shiftKey);
  });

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
    face.groups = inDrawingOrder(moveObjects(face.groups, group, from.objects), face.objects);
    face.selectedGroupIds = [group.id];
    context.renderGroups();
    context.syncTransformInputs();
    queuePreview();
  };
  return row;
}
