import { describe, expect, it } from 'vitest';
import { countText, layersOf, snapToLayers, toMillimetresForm } from '../src/core/depth-form';

describe('printer layers', () => {
  it('derives counts and only snaps when requested', () => {
    expect(toMillimetresForm(0.2, 5)).toBe(1);
    expect(layersOf(0.2 * 5, 0.2).exact).toBe(true);
    expect(countText(-0.5, 0.2)).toBe('2.5');
    expect(snapToLayers(-0.5, 0.2)).toBeCloseTo(-0.6, 10);
    expect(snapToLayers(0.01, 0.2)).toBe(0.2);
  });
});
