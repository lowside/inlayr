import { describe, expect, it } from 'vitest';
import { countText, layersOf, maxCountFor, signedCountText, snapToLayers, toMillimetresForm } from '../src/core/depth-form';

describe('printer layers', () => {
  it('derives counts and only snaps when requested', () => {
    expect(toMillimetresForm(0.2, 5)).toBe(1);
    expect(layersOf(0.2 * 5, 0.2).exact).toBe(true);
    expect(countText(-0.5, 0.2)).toBe('2.5');
    expect(snapToLayers(-0.5, 0.2)).toBeCloseTo(-0.6, 10);
    expect(snapToLayers(0.01, 0.2)).toBe(0.2);
  });

  describe('signedCountText (spec 0042 §2, AC3)', () => {
    it('shows negative count for inward depths', () => {
      expect(signedCountText(-1, 0.2)).toBe('-5');
    });
    it('shows positive count for outward depths', () => {
      expect(signedCountText(1, 0.2)).toBe('5');
    });
    it('shows fractional ratio with sign for off-grid depths', () => {
      expect(signedCountText(-0.5, 0.2)).toBe('-2.5');
      expect(signedCountText(0.5, 0.2)).toBe('2.5');
    });
    it('cap: maxCountFor limits to floor(100/height)', () => {
      expect(maxCountFor(0.2)).toBe(500);
      expect(maxCountFor(0.1)).toBe(1000);
    });
  });
});
