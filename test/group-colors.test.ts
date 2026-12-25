import { describe, expect, it } from 'vitest';
import { slotWarnings } from '../src/core/group-colors';
import { createGroup, defaultOutline, defaultUnderLayer } from '../src/core/groups';

const slots = [
  { name: 'Filament 1', color: '#ff0000' },
  { name: 'Filament 2', color: '#00ff00' },
  { name: 'Filament 3', color: '#fa0505' },
];

function group(name: string, color: string, slot: number) {
  return Object.assign(createGroup(name, [], color), { slot, depth: -0.5 });
}

describe('slot warnings (spec 0045 AC8)', () => {
  it.each([
    ['equal artwork colours on different slots', '#ff0000', 2, []],
    ['different artwork colours on one slot', '#00ff00', 1, ['red and other share slot 1 and will print on the same filament.']],
    ['slots with near-identical colours', '#0000ff', 3, ['red and other use slots with similar colours; a slicer may print them on the same filament.']],
  ])('compares touching fills: %s', (_case, color, slot, expected) => {
    const red = group('red', '#ff0000', 1);
    const other = group('other', color, slot);
    expect(slotWarnings(new Set([red]), [[red, other]], slots)).toEqual(expected);
  });

  it.each([
    [2, []],
    [1, ['share slot 1 and will print on the same filament.']],
    [3, ['use slots with similar colours; a slicer may print them on the same filament.']],
  ])('compares base layers and outlines on slot %i with the fill', (slot, endings) => {
    const red = group('red', '#ff0000', 1);
    // Artwork colours equal to the fill must not matter.
    red.underprint = [{ ...defaultUnderLayer(), color: '#ff0000', slot }];
    red.outline = { ...defaultOutline(), color: '#ff0000', slot };
    expect(slotWarnings(new Set([red]), [], slots)).toEqual(endings.flatMap((ending) => [
      `red: the fill and base layer 1 ${ending}`, `red: the fill and the outline ${ending}`,
    ]));
  });

  it('says nothing about a group that is not exported', () => {
    const red = group('red', '#ff0000', 1);
    red.underprint = [{ ...defaultUnderLayer(), slot: 1 }];
    red.depth = 0;
    expect(slotWarnings(new Set([red]), [], slots)).toEqual([]);
  });
});
