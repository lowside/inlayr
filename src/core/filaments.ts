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
  const moved: Paint[] = [];
  visitPaints(palette.faces, (paint) => { if (paint.slot === from) moved.push(paint); });
  useSlot(palette, moved, to);
  dropSlot(palette, from);
  return to > from ? to - 1 : to;
}

/** Takes slot `from`, which no body is on, out of the table; later ones move up. */
function dropSlot(palette: Palette, from: number): void {
  const renumber = (slot: number) => slot > from ? slot - 1 : slot;
  palette.slots.splice(from - 1, 1);
  // A name that is the default for the old number follows the new one. Any other was typed.
  for (let i = from - 1; i < palette.slots.length; i++) {
    const slot = palette.slots[i];
    if (slot.name === defaultName(i + 2)) slot.name = defaultName(i + 1);
  }
  palette.sourceSlot = renumber(palette.sourceSlot);
  visitPaints(palette.faces, (paint) => { paint.slot = renumber(paint.slot!); });
}

/** Every slot a body is on, the model's included; bodies in `moving` do not count. */
export function heldSlots({ faces, sourceSlot }: Palette, moving?: ReadonlySet<Paint>): Set<number> {
  const held = new Set([sourceSlot]);
  visitPaints(faces, (paint) => { if (paint.slot && !moving?.has(paint)) held.add(paint.slot); });
  return held;
}

/**
 * Removes the slots in `left` that a colour change emptied (spec 0009). A slot the maker
 * named, added or coloured stays.
 */
export function dropEmptied(palette: Palette, left: Iterable<number | undefined>): void {
  const used = heldSlots(palette);
  // Highest first, so the numbers still to go do not move.
  for (const slot of [...new Set(left)].sort((a, b) => b! - a!)) {
    if (slot && !used.has(slot) && automatic(palette.slots, slot)) dropSlot(palette, slot);
  }
}

/**
 * A project file does not record which slots the maker set up. A slot looks automatic only if
 * it holds bodies and all of them store its colour; mark the rest as the maker's on open
 * (spec 0009).
 */
export function markMakerSlots({ slots, faces }: Palette): void {
  const held = new Set<number>(), other = new Set<number>();
  visitPaints(faces, (paint) => {
    held.add(paint.slot!);
    if (normalizeColor(paint.color) !== slots[paint.slot! - 1].color.toLowerCase()) other.add(paint.slot!);
  });
  slots.forEach((slot, i) => { if (!held.has(i + 1) || other.has(i + 1)) slot.byMaker = true; });
}

/** Removes slot `n`, never the source: its bodies move to the source slot and later slots renumber. */
export function removeSlot(palette: Palette, n: number): void {
  visitPaints(palette.faces, (paint) => { if (paint.slot === n) paint.slot = palette.sourceSlot; });
  dropSlot(palette, n);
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

/** A slot inlayr made for a colour, which the maker has not named, added or coloured. */
const automatic = (slots: readonly FilamentSlot[], slot: number) => unnamed(slots, slot) && !slots[slot - 1].byMaker;

/**
 * Prints `paints` in `color` without recolouring anything else: on a slot that already has
 * the colour, else on their own slot, else on a new one. Changing their own slot in place
 * also keeps a swatch drag from adding a slot per step.
 *
 * Returns false, before `checkpoint` and with nothing changed, when no slot can take it.
 */
export function printIn(palette: Palette, paints: ReadonlySet<Paint>, color: string, checkpoint: () => void): boolean {
  const { slots } = palette;
  const left = new Set([...paints].map((paint) => paint.slot!));
  const kept = heldSlots(palette, paints);
  const own = [...left].filter((slot) => !kept.has(slot));
  const slot = slots.findIndex((entry) => entry.color.toLowerCase() === color) + 1
    || own.find((entry) => unnamed(slots, entry))
    || (slots.length < MAX_SLOTS ? slots.length + 1 : own[0]);
  if (!slot) return false;
  checkpoint();
  if (slot > slots.length) slots.push({ color, name: defaultName(slot) });
  slots[slot - 1].color = color;
  useSlot(palette, paints, slot);
  dropEmptied(palette, left);
  return true;
}

/**
 * Prints each set of paints in its colour, as one edit: any of them can take a slot that
 * others leave (spec 0048). `held` are the slots in use before the edit. Those it empties take
 * a colour or go, except a slot the maker set up, which stays as it is.
 *
 * Returns the colours no slot can take. Their paints are unchanged.
 */
export function printEach(palette: Palette, edits: ReadonlyMap<string, Paint[]>, held: ReadonlySet<number>): Set<string> {
  const { slots } = palette;
  const colors = [...edits.keys()];
  const slotOf = (color: string) => slots.findIndex((entry) => entry.color.toLowerCase() === color) + 1;
  /** The emptied slots `going` can be printed on, or null when it needs more than the table has. */
  const freedFor = (going: string[]): number[] | null => {
    const taken = heldSlots(palette, new Set(going.flatMap((color) => edits.get(color)!)));
    for (const color of going) taken.add(slotOf(color));
    const freed = [...held].filter((slot) => !taken.has(slot) && automatic(slots, slot));
    return going.filter((color) => !slotOf(color)).length <= freed.length + MAX_SLOTS - slots.length ? freed : null;
  };
  let going = colors, freed = freedFor(colors);
  if (!freed) {
    going = [];
    for (let next: string | undefined; (next = colors.find((color) => !going.includes(color) && freedFor([...going, color])));) going.push(next);
    freed = freedFor(going)!;
  }
  for (const color of going) {
    const paints = edits.get(color)!;
    let slot = slotOf(color);
    if (!slot) {
      // Its own slot where that is free, so the filament keeps its number.
      const own = freed.findIndex((entry) => paints.some((paint) => paint.slot === entry));
      [slot = slots.length + 1] = freed.splice(Math.max(own, 0), 1);
      if (slot > slots.length) slots.push({ color, name: defaultName(slot) });
      slots[slot - 1].color = color;
    }
    for (const paint of paints) paint.color = color;
    useSlot(palette, paints, slot);
  }
  dropEmptied(palette, held);
  return new Set(colors.filter((color) => !going.includes(color)));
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
