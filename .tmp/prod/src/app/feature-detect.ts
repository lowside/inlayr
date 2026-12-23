/**
 * Browser feature detection for inlayr.
 *
 * All detection logic is a pure function over an injectable environment object
 * so it can be unit-tested without a browser.
 */

export interface FeatureEnv {
  /** `typeof WebAssembly` */
  hasWasm: boolean;
  /** `canvas.getContext('webgl2') !== null` */
  hasWebGL2: boolean;
  /** Whether the top-level `fetch` API is available */
  hasFetch: boolean;
}

export interface FeatureResult {
  ok: boolean;
  missing: string[];
}

/**
 * Returns `ok: true` when every required API is present. Otherwise returns
 * `ok: false` and a list of human-readable names of what is missing.
 */
export function checkFeatures(env: FeatureEnv): FeatureResult {
  const missing: string[] = [];
  if (!env.hasWasm) missing.push('WebAssembly');
  if (!env.hasWebGL2) missing.push('WebGL 2');
  if (!env.hasFetch) missing.push('Fetch API');
  return { ok: missing.length === 0, missing };
}

/**
 * Reads the real browser environment for feature detection.
 * Returns null for the WebGL2 check if canvas creation itself fails (e.g. in
 * environments where document is not available, which is not a browser).
 */
export function readBrowserEnv(): FeatureEnv {
  let hasWebGL2 = false;
  try {
    const canvas = document.createElement('canvas');
    hasWebGL2 = canvas.getContext('webgl2') !== null;
  } catch {
    hasWebGL2 = false;
  }
  return {
    hasWasm: typeof WebAssembly === 'object',
    hasWebGL2,
    hasFetch: typeof fetch === 'function',
  };
}
