import { colorDistance, normalizeColor } from './color.js';
import { hasOutline } from './groups.js';
import type { ExportGroup, FilamentSlot, Outline, UnderLayer } from './groups.js';
import { DEFAULT_SOURCE_COLOR } from './preferences.js';

export const MAX_SLOTS = 16;

interface Paint { color: string; slot?: number }
interface Printable extends Paint { underprint?: UnderLayer[]; outline?: Outline | null }
interface Palette {
  slots: FilamentSlot[];
  sourceSlot: number;
  faces: { groups: Printable[] }[];
}

const DEFAULT_NAME = /^Filament \d+$/;
const defaultName = (slot: number) => `Filament ${slot}`;

export function sourcePalette(color = DEFAULT_SOURCE_COLOR) {
  return { slots: [{ color, name: defaultName(1) }], sourceSlot: 1 };
}

/** A `Filament N` name is nobody's typing, so it follows the slot's number (spec 0038). */
export function numberDefaultNames(slots: FilamentSlot[]): void {
  for (const [i, slot] of slots.entries()) if (DEFAULT_NAME.test(slot.name)) slot.name = defaultName(i + 1);
}

/** The one-based slot `n` as the Print slot and Merge into lists name it. */
export const slotLabel = (slot: FilamentSlot, n: number) => `${n} · ${slot.name} · ${slot.color}`;

/** Visit inserts first, in face/group order. Additional bands must not renumber them. */
export function visitPaints(faces: Palette['faces'], visit: (paint: Paint) => void): void {
  for (const face of faces) for (const group of face.groups) visit(group);
  for (const face of faces) for (const group of face.groups) {
    group.underprint?.forEach(visit);
    if (group.outline) visit(group.outline);
  }
}

/** Extend, never rebuild: print assignments survive artwork edits and duplicate spool colours. */
export function assignSlots({ slots, faces }: Palette): void {
  visitPaints(faces, (paint) => {
    if (paint.slot !== undefined) return;
    const color = normalizeColor(paint.color);
    let index = slots.findIndex((entry) => entry.color.toLowerCase() === color);
    if (index < 0 && slots.length < MAX_SLOTS) {
      index = slots.length;
      slots.push({ color, name: defaultName(index + 1) });
    } else if (index < 0) {
      // Keep the original artwork intact at capacity; the editor flags the limit.
      let best = Infinity;
      for (const [i, slot] of slots.entries()) {
        const distance = colorDistance(color, slot.color);
        if (distance < best) { best = distance; index = i; }
      }
    }
    paint.slot = index + 1;
  });
}

interface NamedFace {
  label: string;
  groups: (Printable & { name: string; visible: boolean; depth: number })[];
}

/** Every body set to print from `slot`, named as export names it, hidden and excluded ones included. */
export function slotBodies(faces: NamedFace[], slot: number): string[] {
  const names: string[] = [];
  for (const face of faces) {
    for (const group of face.groups) {
      const state = [!group.visible && 'hidden', group.depth === 0 && 'excluded'].filter(Boolean).join(', ');
      const add = (paint: Paint, part: string) => {
        if (paint.slot === slot) names.push(`${face.label}: ${group.name}${part}${state && ` (${state})`}`);
      };
      add(group, '');
      group.underprint?.forEach((layer, i) => add(layer, ` base ${i + 1}`));
      if (hasOutline(group.outline)) add(group.outline, ' outline');
    }
  }
  return names;
}

/**
 * Moves every fill, base layer and outline on slot `from` to slot `to`, then
 * removes `from` and renumbers later slots (spec 0038). `from` is never the
 * source slot, and differs from `to`. Returns the number `to` has afterwards.
 */
export function mergeSlot(palette: Palette, from: number, to: number): number {
  const renumber = (slot: number) => slot > from ? slot - 1 : slot;
  const target = renumber(to);
  palette.slots.splice(from - 1, 1);
  numberDefaultNames(palette.slots);
  palette.sourceSlot = renumber(palette.sourceSlot);
  visitPaints(palette.faces, (paint) => { paint.slot = paint.slot === from ? target : renumber(paint.slot!); });
  return target;
}

export function validateSlots(project: Palette): void {
  const { slots, sourceSlot, faces } = project;
  if (!Array.isArray(slots) || !slots.length || slots.length > MAX_SLOTS || slots.some((slot) =>
    typeof slot?.name !== 'string' || !/^#[\da-f]{6}$/i.test(slot.color))) throw new Error('Invalid filament palette');
  const check = (slot?: number) => {
    if (!Number.isInteger(slot) || !slots[slot! - 1]) throw new Error(`Invalid filament slot: ${slot}`);
  };
  check(sourceSlot);
  visitPaints(faces, (paint) => check(paint.slot));
}

export function printSlot(art: ExportGroup): number {
  const paint = art.outlineBand ? art.group.outline! : art.layer ? art.group.underprint[art.layer - 1] : art.group;
  return paint.slot!;
}
