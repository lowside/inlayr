import { describe, expect, it } from 'vitest';
import { revealScroll, revealTarget } from '../src/app/status-centre';

describe('Show all reaches the highest-priority notice that was out of view (#169)', () => {
  type Kind = Parameters<typeof revealTarget>[0][number]['kind'];
  const kinds = (...list: Kind[]) => list.map((kind, added) => ({ kind, added }));

  it('takes a wall warning over the trim report made after it', () => {
    // 'other' is where Generate's trim reports go. Given oldest first, then the other way round.
    expect(revealTarget(kinds('wall', 'other'))?.kind).toBe('wall');
    expect(revealTarget(kinds('other', 'wall'))?.kind).toBe('wall');
  });

  it('follows the priority list from error down to stale', () => {
    const ranked: Kind[] = ['error', 'model', 'drawing', 'wall', 'overlap', 'outline', 'trimming', 'floor', 'taper', 'shallow', 'other', 'slots', 'stale'];
    for (let i = 0; i < ranked.length; i++) expect(revealTarget(kinds(...ranked.slice(i).reverse()))?.kind).toBe(ranked[i]);
    expect(revealTarget(kinds())).toBeUndefined();
  });

  it('takes the first of two alike', () => {
    expect(revealTarget(kinds('other', 'wall', 'wall'))).toEqual({ kind: 'wall', added: 1 });
  });

  it('scrolls only as far as shows the notice', () => {
    // Already in view from where the list opens.
    expect(revealScroll(40, 50, 90, 100)).toBe(40);
    // Below the view: its end meets the view's end.
    expect(revealScroll(0, 150, 200, 100)).toBe(100);
    // Above it: its start meets the view's start.
    expect(revealScroll(120, 60, 100, 100)).toBe(60);
  });

  it('shows the start of a notice taller than the view', () => {
    expect(revealScroll(0, 150, 300, 100)).toBe(150);
  });
});
