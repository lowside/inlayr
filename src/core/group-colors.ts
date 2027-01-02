import { bandsOf, colorName, exportsGroup, flattenGroups, hasOutline } from './groups.js';
import type { FilamentSlot, Group, Outline, UnderLayer } from './groups.js';
import { paintColor, printIn, printSlot } from './filaments.js';
import type { Paint, Palette as Filaments } from './filaments.js';
import { planOutlines } from './geometry.js';
import { bandName, bodyName } from './workspace.js';
import type { Workspace } from './workspace.js';
import { colorsNear, normalizeColor } from './color.js';

/** What the model is called wherever bodies are listed: the exported 3MF, its legend and the palette. */
export const MODEL_BODY = 'Model';

export const colorTargets = {
  fill: 'Fill', base1: 'Base layer 1', base2: 'Base layer 2', outline: 'Outline',
};
export type ColorTarget = keyof typeof colorTargets;
const targets = Object.keys(colorTargets) as ColorTarget[];

export const SLOTS_FULL = 'Colour not changed: all 16 print slots are in use. Choose a colour a slot already has, or remove a slot in Settings.';

type Target = Group | UnderLayer | Outline;

/** Only an existing target can be changed. */
function targetOf(group: Group, target: ColorTarget): Target | undefined {
  if (target === 'fill') return group;
  if (target === 'outline') return hasOutline(group.outline) ? group.outline : undefined;
  return group.underprint[target === 'base1' ? 0 : 1];
}

/**
 * Changes what the targets print in, as one checkpoint. `changed` is false when they already
 * print that way; `full` when no print slot can take the colour, so nothing changed.
 */
function recolor(filaments: Filaments, all: Target[], color: string, checkpoint: () => void) {
  const edits = all.filter((paint) => normalizeColor(paint.color) !== color || paintColor(filaments.slots, paint) !== color);
  if (!edits.length) return { changed: false, full: false };
  // An unassigned paint takes its slot from its colour, like an import.
  const moving = new Set<Paint>(edits.filter((paint) => paint.slot && paintColor(filaments.slots, paint) !== color));
  if (!moving.size) checkpoint();
  else if (!printIn(filaments, moving, color, checkpoint)) return { changed: false, full: true };
  for (const paint of edits) {
    if ('objects' in paint && paint.name === colorName(paint.color)) paint.name = colorName(color);
    paint.color = color;
  }
  return { changed: true, full: false };
}

/** Offer once per shape, even when several selected groups share it. */
export function extendOutlines(
  selected: Group[], clusters: Group[][], offer: (members: Group[], others: Group[]) => boolean,
): Group[] {
  const result = [...selected];
  const chosen = new Set(selected);
  for (const cluster of clusters) {
    const members = cluster.filter((group) => chosen.has(group) && hasOutline(group.outline));
    if (!members.length) continue;
    const others = cluster.filter((group) => !chosen.has(group) && hasOutline(group.outline));
    if (others.length && offer(members, others)) result.push(...others);
  }
  return result;
}

/** No checkpoint for missing targets or an unchanged colour, one for the whole edit otherwise. */
export function applyColor(filaments: Filaments, groups: Group[], target: ColorTarget, color: string, checkpoint: () => void) {
  const applied: Group[] = [], skipped: Group[] = [];
  for (const group of groups) (targetOf(group, target) ? applied : skipped).push(group);
  const result = recolor(filaments, applied.map((group) => targetOf(group, target)!), normalizeColor(color), checkpoint);
  return { applied, skipped, ...result };
}

/** Match exact printed hex only, including on hidden groups. The source keeps its slot. */
export function replaceColor(workspace: Workspace, from: string, to: string, checkpoint: () => void) {
  const old = normalizeColor(from);
  const touched = new Set<Group>();
  const paints: Target[] = [];
  for (const face of workspace.faces) for (const group of face.groups) {
    for (const target of targets) {
      const paint = targetOf(group, target);
      if (!paint || paintColor(workspace.slots, paint) !== old) continue;
      touched.add(group);
      paints.push(paint);
    }
  }
  return { touched, ...recolor(workspace, paints, normalizeColor(to), checkpoint) };
}

export interface Palette {
  used: Map<string, string[]>;
  artwork: Set<string>;
}

/** Visits every body the artwork exports, in export's order; the model's body is not one. */
function visitBodies(faces: Workspace['faces'], visit: (paint: Paint, name: string) => void): void {
  for (const face of faces) {
    if (face.groups.some((group) => exportsGroup(group) && hasOutline(group.outline))) {
      // A refused band isn't a body. Use exactly the same plan as Generate.
      const plan = planOutlines(flattenGroups(face.groups, face.shared));
      for (const art of plan.bodies) visit({ color: art.color, slot: printSlot(art) }, bandName(face, art));
    } else {
      for (const group of face.groups) {
        if (!exportsGroup(group)) continue;
        const name = bodyName(face, group);
        for (const { layer } of bandsOf(group)) {
          visit(layer ? group.underprint[layer - 1] : group, layer ? `${name} base ${layer}` : name);
        }
      }
    }
  }
}

/** The slots something prints from: the model's and those of the exported bodies. */
export function printingSlots(workspace: Workspace): Set<number> {
  const slots = new Set([workspace.sourceSlot]);
  visitBodies(workspace.faces, (paint) => { slots.add(paint.slot!); });
  return slots;
}

/** Body names double as the replacement count: one outline per shape, not per card. */
export function paletteOf(workspace: Workspace, sourceColor: string): Palette {
  const used = new Map<string, string[]>();
  const add = (color: string, name: string) => {
    const hex = normalizeColor(color);
    const names = used.get(hex);
    if (names) names.push(name); else used.set(hex, [name]);
  };
  visitBodies(workspace.faces, (paint, name) => add(paintColor(workspace.slots, paint), name));
  add(sourceColor, MODEL_BODY);
  const artwork = new Set<string>();
  const active = workspace.faces.find((face) => face.id === workspace.activeFaceId);
  for (const object of active?.objects ?? []) {
    const hex = normalizeColor(object.color);
    if (!used.has(hex)) artwork.add(hex);
  }
  return { used, artwork };
}

/**
 * Says when bodies that should look different end up on one filament. Never a reason to
 * refuse an edit. The export assigns filaments by print slot, so artwork colours don't count.
 */
export function slotWarnings(groups: Set<Group>, clusters: Group[][], slots: readonly FilamentSlot[]): string[] {
  const warnings: string[] = [];
  const compare = (a: { slot?: number }, b: { slot?: number }, names: string) => {
    if (!a.slot || !b.slot) return;
    if (a.slot === b.slot) warnings.push(`${names} share slot ${a.slot} and will print on the same filament.`);
    else if (colorsNear(slots[a.slot - 1].color, slots[b.slot - 1].color)) {
      warnings.push(`${names} use slots with similar colours; a slicer may print them on the same filament.`);
    }
  };
  for (const group of groups) {
    if (!exportsGroup(group)) continue;
    for (const [i, layer] of group.underprint.entries()) compare(group, layer, `${group.name}: the fill and base layer ${i + 1}`);
    if (hasOutline(group.outline)) compare(group, group.outline, `${group.name}: the fill and the outline`);
  }
  for (const cluster of clusters) {
    for (const [i, a] of cluster.entries()) for (const b of cluster.slice(i + 1)) {
      if (groups.has(a) || groups.has(b)) compare(a, b, `${a.name} and ${b.name}`);
    }
  }
  return warnings;
}
