import { bandsOf, colorName, exportsGroup, flattenGroups, hasOutline } from './groups.js';
import type { FilamentSlot, Group } from './groups.js';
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

function colorAt(group: Group, target: ColorTarget): string | undefined {
  if (target === 'fill') return group.color;
  if (target === 'outline') return hasOutline(group.outline) ? group.outline.color : undefined;
  return group.underprint[target === 'base1' ? 0 : 1]?.color;
}

/** Only an existing target can be changed; its print slot is independent. */
function setColor(group: Group, target: ColorTarget, color: string): void {
  if (target === 'fill') {
    if (group.name === colorName(group.color)) group.name = colorName(color);
    group.color = color;
  } else if (target === 'outline') {
    group.outline!.color = color;
  } else {
    group.underprint[target === 'base1' ? 0 : 1].color = color;
  }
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
export function applyColor(groups: Group[], target: ColorTarget, color: string, checkpoint: () => void) {
  const applied: Group[] = [], skipped: Group[] = [];
  const hex = normalizeColor(color);
  let changed = false;
  for (const group of groups) {
    const previous = colorAt(group, target);
    if (!previous) { skipped.push(group); continue; }
    applied.push(group);
    if (normalizeColor(previous) === hex) continue;
    if (!changed) checkpoint();
    changed = true;
    setColor(group, target, hex);
  }
  return { applied, skipped, changed };
}

/** Match exact hex only, including on hidden groups. Source is a device preference. */
export function replaceColor(workspace: Workspace, from: string, to: string, checkpoint: () => void): Set<Group> {
  const old = normalizeColor(from), color = normalizeColor(to);
  const touched = new Set<Group>();
  if (old === color) return touched;
  for (const face of workspace.faces) for (const group of face.groups) {
    for (const target of targets) {
      const previous = colorAt(group, target);
      if (!previous || normalizeColor(previous) !== old) continue;
      if (!touched.size) checkpoint();
      touched.add(group);
      setColor(group, target, color);
    }
  }
  return touched;
}

export interface Palette {
  used: Map<string, string[]>;
  artwork: Set<string>;
}

/** Body names double as the replacement count: one outline per shape, not per card. */
export function paletteOf(workspace: Workspace, sourceColor: string): Palette {
  const used = new Map<string, string[]>();
  const add = (color: string, name: string) => {
    const hex = normalizeColor(color);
    const names = used.get(hex);
    if (names) names.push(name); else used.set(hex, [name]);
  };
  for (const face of workspace.faces) {
    if (face.groups.some((group) => exportsGroup(group) && hasOutline(group.outline))) {
      // A refused band isn't a body. Use exactly the same plan as Generate.
      const plan = planOutlines(flattenGroups(face.groups, face.shared));
      for (const art of plan.bodies) add(art.color, bandName(face, art));
    } else {
      for (const group of face.groups) {
        if (!exportsGroup(group)) continue;
        const name = bodyName(face, group);
        for (const band of bandsOf(group)) add(band.color, band.layer ? `${name} base ${band.layer}` : name);
      }
    }
  }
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
 * refuse an edit. The export assigns filaments by print slot, so artwork colours don't
 * count: recolouring leaves the slot alone, and different colours can share one.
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
