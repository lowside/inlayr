/** Printer-layer authoring over a signed millimetre depth. */
export type DepthForm = 'distance' | 'printer-layers';

export interface DepthDisplay {
  form: DepthForm;
  height: number;
}

export const toMillimetresForm = (height: number, count: number): number => height * count;

/** The tolerance is in millimetres, not layers. */
export function layersOf(mm: number, height: number): { count: number; exact: boolean } {
  if (!Number.isFinite(mm) || !Number.isFinite(height) || height <= 0) return { count: 0, exact: false };
  const count = Math.round(Math.abs(mm) / height);
  return { count, exact: Math.abs(Math.abs(mm) - count * height) <= 1e-6 };
}

export function snapToLayers(mm: number, height: number): number {
  const count = Math.max(1, Math.round(Math.abs(mm) / height + 1e-9));
  return (mm < 0 ? -1 : 1) * count * height;
}

export function countText(mm: number, height: number): string {
  const result = layersOf(mm, height);
  return result.exact ? String(result.count) : String(Number((Math.abs(mm) / height).toFixed(6)));
}

export function layerText(mm: number, height: number): string {
  return `${countText(mm, height)} × ${height}`;
}

export const heightText = (height: number): string => String(Number(height.toFixed(4)));
export const maxCountFor = (height: number): number => Math.floor(100 / height);

/**
 * Signed layer count for display: negative for inward depths, positive for outward.
 * Off-grid values show the fractional ratio with its sign.
 */
export function signedCountText(mm: number, height: number): string {
  const { count, exact } = layersOf(mm, height);
  const sign = mm < 0 ? -1 : 1;
  return exact ? String(sign * count) : String(Number((mm / height).toFixed(6)));
}
