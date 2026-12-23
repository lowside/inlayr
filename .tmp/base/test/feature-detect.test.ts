import { describe, it, expect } from 'vitest';
import { checkFeatures, type FeatureEnv } from '../src/app/feature-detect';

const full: FeatureEnv = { hasWasm: true, hasWebGL2: true, hasFetch: true };

describe('checkFeatures', () => {
  it('returns ok when all APIs present', () => {
    expect(checkFeatures(full)).toEqual({ ok: true, missing: [] });
  });

  it('reports missing WebAssembly', () => {
    const result = checkFeatures({ ...full, hasWasm: false });
    expect(result.ok).toBe(false);
    expect(result.missing).toContain('WebAssembly');
  });

  it('reports missing WebGL2', () => {
    const result = checkFeatures({ ...full, hasWebGL2: false });
    expect(result.ok).toBe(false);
    expect(result.missing).toContain('WebGL 2');
  });

  it('reports missing Fetch API', () => {
    const result = checkFeatures({ ...full, hasFetch: false });
    expect(result.ok).toBe(false);
    expect(result.missing).toContain('Fetch API');
  });

  it('reports all missing APIs together', () => {
    const result = checkFeatures({ hasWasm: false, hasWebGL2: false, hasFetch: false });
    expect(result.ok).toBe(false);
    expect(result.missing).toHaveLength(3);
    expect(result.missing).toContain('WebAssembly');
    expect(result.missing).toContain('WebGL 2');
    expect(result.missing).toContain('Fetch API');
  });
});
