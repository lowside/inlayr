/** `#RRGGBBAA` / `#RRGGBB` / `#RGB` -> `#rrggbb`. Falls back to white. */
export function normalizeColor(input: string | undefined, fallback = '#ffffff'): string {
  if (!input) return fallback;
  const hex = input.trim().replace(/^#/, '');
  if (hex.length === 6 || hex.length === 8) {
    if (!/^[0-9a-fA-F]+$/.test(hex.slice(0, 6))) return fallback;
    return `#${hex.slice(0, 6).toLowerCase()}`;
  }
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toLowerCase();
  }
  return fallback;
}

/** RGB Euclidean distance, shared by filament warnings and display names (ADR-0035). */
export function colorDistance(a: string, b: string): number {
  const left = parseInt(normalizeColor(a).slice(1), 16);
  const right = parseInt(normalizeColor(b).slice(1), 16);
  return Math.hypot((left >> 16) - (right >> 16), ((left >> 8) & 255) - ((right >> 8) & 255), (left & 255) - (right & 255));
}

export const colorsNear = (a: string, b: string): boolean => colorDistance(a, b) < 32;
