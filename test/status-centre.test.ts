import { describe, expect, it } from 'vitest';
import { revealScroll, revealTarget } from '../src/app/status-centre';

describe('Show all reaches the newest notice that was out of view (#169)', () => {
  const kinds = (...list: Parameters<typeof revealTarget>[0][number]['kind'][]) => list.map((kind) => ({ kind }));

  it('takes the last added, whatever its rank', () => {
    expect(revealTarget(kinds('wall', 'outline', 'trimming'))).toEqual({ kind: 'trimming' });
    expect(revealTarget(kinds())).toBeUndefined();
  });

  it('passes over the stale notice unless it is the only one', () => {
    expect(revealTarget(kinds('outline', 'stale'))).toEqual({ kind: 'outline' });
    expect(revealTarget(kinds('stale'))).toEqual({ kind: 'stale' });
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
