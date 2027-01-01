import { colorDistance, normalizeColor } from './color.js';
import { hasOutline } from './groups.js';
import type { ExportGroup, FilamentSlot, Outline, UnderLayer } from './groups.js';
import { DEFAULT_SOURCE_COLOR } from './preferences.js';

export const MAX_SLOTS = 16;

export interface Paint { color: string; slot?: number }
interface Printable extends Paint { underprint?: UnderLayer[]; outline?: Outline | null }
export interface Palette {
  slots: FilamentSlot[];
  sourceSlot: number;
  faces: { groups: Printable[] }[];
}

const defaultName = (slot: number) => `Filament ${slot}`;

export function sourcePalette(color = DEFAULT_SOURCE_COLOR) {
  return { slots: [{ color, name: defaultName(1) }], sourceSlot: 1 };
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
 * source slot, and differs from `to`. Outlines take the colour of the slot they
 * now share, as when a slot is chosen, so one shape's borders can still agree.
 * Returns the number `to` has afterwards.
 */
export function mergeSlot(palette: Palette, from: number, to: number): number {
  const renumber = (slot: number) => slot > from ? slot - 1 : slot;
  const target = renumber(to);
  palette.slots.splice(from - 1, 1);
  // A name that is the default for the old number follows the new one. Any other was typed.
  for (let i = from - 1; i < palette.slots.length; i++) {
    const slot = palette.slots[i];
    if (slot.name === defaultName(i + 2)) slot.name = defaultName(i + 1);
  }
  palette.sourceSlot = renumber(palette.sourceSlot);
  const moved: Paint[] = [];
  visitPaints(palette.faces, (paint) => {
    if (paint.slot === from) moved.push(paint);
    else paint.slot = renumber(paint.slot!);
  });
  useSlot(palette, moved, target);
  return target;
}

/** Removes slot `n`, never the source: its bodies move to the source slot and later slots renumber. */
export function removeSlot(palette: Palette, n: number): void {
  const { slots, faces } = palette;
  slots.splice(n - 1, 1);
  // A name that is the default for the old number follows the new one. Any other was typed.
  for (let i = n - 1; i < slots.length; i++) {
    if (slots[i].name === defaultName(i + 2)) slots[i].name = defaultName(i + 1);
  }
  if (palette.sourceSlot > n) palette.sourceSlot--;
  visitPaints(faces, (paint) => {
    if (paint.slot === n) paint.slot = palette.sourceSlot;
    else if (paint.slot! > n) paint.slot = paint.slot! - 1;
  });
}

/** The colour a paint prints in and the app shows. Its own colour only seeds the slot. */
export function paintColor(slots: readonly FilamentSlot[], paint: Paint): string {
  return (paint.slot ? slots[paint.slot - 1].color : paint.color).toLowerCase();
}

export function useSlot({ slots, faces }: Palette, paints: Iterable<Paint>, slot: number): void {
  for (const paint of paints) paint.slot = slot;
  // Outlines of one shape are refused unless their stored colours match too.
  for (const face of faces) for (const { outline } of face.groups) {
    if (outline?.slot === slot) outline.color = slots[slot - 1].color;
  }
}

/**
 * The maker's named spools keep their colour; only a slot still named for its own number
 * follows an edit. Any other name was typed, another slot's default included.
 */
const unnamed = (slots: readonly FilamentSlot[], slot: number) => slots[slot - 1].name === defaultName(slot);

/**
 * Prints `paints` in `color` without recolouring anything else: on a slot that already has
 * the colour, else on their own slot, else on a new one. Changing their own slot in place
 * also keeps a swatch drag from adding a slot per step.
 *
 * Returns false, before `checkpoint` and with nothing changed, when no slot can take it.
 */
export function printIn(palette: Palette, paints: ReadonlySet<Paint>, color: string, checkpoint: () => void): boolean {
  const { slots, sourceSlot, faces } = palette;
  const left = new Set([...paints].map((paint) => paint.slot!));
  const kept = new Set([sourceSlot]);
  visitPaints(faces, (paint) => { if (!paints.has(paint)) kept.add(paint.slot!); });
  const own = [...left].filter((slot) => !kept.has(slot));
  const slot = slots.findIndex((entry) => entry.color.toLowerCase() === color) + 1
    || own.find((entry) => unnamed(slots, entry))
    || (slots.length < MAX_SLOTS ? slots.length + 1 : own[0]);
  if (!slot) return false;
  checkpoint();
  if (slot > slots.length) slots.push({ color, name: defaultName(slot) });
  slots[slot - 1].color = color;
  useSlot(palette, paints, slot);
  // A drag that lands on another slot's colour would strand the slot it had just added.
  kept.add(slot);
  for (let last = slots.length; left.has(last) && !kept.has(last) && unnamed(slots, last); last--) slots.pop();
  return true;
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
