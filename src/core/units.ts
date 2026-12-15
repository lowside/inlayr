/**
 * The unit preference's presentation layer (spec 0023): pure conversion,
 * formatting and parsing, wired into nothing yet. Millimetres stay the only
 * stored and exported unit; every function here is a function of its arguments.
 */

import type { UnitSystem } from './preferences';

export type { UnitSystem };

/** International yard and pound agreement, 1959: 1 in = 25.4 mm exactly. */
export const MM_PER_INCH = 25.4;

/** A dimension in the chosen unit: metric passes through, imperial divides. */
export function toDisplay(valueMm: number, units: UnitSystem): number {
  return units === 'metric' ? valueMm : valueMm / MM_PER_INCH;
}

/**
 * The inverse: a typed dimension in the chosen unit to millimetres at full
 * double precision. Stored state is never rounded; display rounds.
 */
export function toMillimetres(value: number, units: UnitSystem): number {
  return units === 'metric' ? value : value * MM_PER_INCH;
}

/**
 * Half away from zero at `digits`, on the value already converted:
 * `sign(v) * round(|v| * 10ⁿ) / 10ⁿ`. `toFixed` alone rounds on binary noise;
 * this rule makes the tie case assertable (spec 0023).
 */
const roundHalfAwayFromZero = (value: number, digits: number): number => {
  const scale = 10 ** digits;
  return (Math.sign(value) * Math.round(Math.abs(value) * scale)) / scale;
};

/**
 * Inches at 3 decimals, with the spec's zero rules.
 *
 * A rounded zero prints unsigned — `0.000`, never `-0.000` — because the
 * signed form reads as a small negative depth rather than as nothing. While
 * the result is zero and the converted magnitude is non-zero, one more decimal
 * is added, to a hard cap of 6, so a non-zero depth never prints as zero;
 * below it (a stored value under ~0.000013 mm, which nothing produces) the
 * value prints `0.000`.
 */
const inches = (valueMm: number): string => {
  const converted = valueMm / MM_PER_INCH;
  let count = 3;
  let rounded = roundHalfAwayFromZero(converted, count);
  while (rounded === 0 && converted !== 0 && count < 6) {
    count += 1;
    rounded = roundHalfAwayFromZero(converted, count);
  }
  return rounded === 0 ? (0).toFixed(3) : rounded.toFixed(count);
};

/**
 * Millimetres as the UI shows them today, non-finite included: the metric path
 * is byte-identical to the existing `mm` helper in `group-rows.ts`, so the
 * wiring changes no shipped output (spec 0023).
 */
const metric = (valueMm: number, digits: number): string =>
  (Number.isFinite(valueMm) ? valueMm : 0).toFixed(digits);

/** Field values and statuses: metric 2 decimals, imperial 3 (spec 0023). */
export function formatField(valueMm: number, units: UnitSystem): string {
  return units === 'metric' ? metric(valueMm, 2) : inches(valueMm);
}

/** Summaries, warnings and picker rows: metric 1 decimal, imperial 3. */
export function formatSummary(valueMm: number, units: UnitSystem): string {
  return units === 'metric' ? metric(valueMm, 1) : inches(valueMm);
}

/** The unit word a rendered dimension carries. */
export function unitSuffix(units: UnitSystem): 'mm' | 'in' {
  return units === 'metric' ? 'mm' : 'in';
}

/**
 * A typed dimension, or `null` for "no change": a blank box is the user
 * clearing it to type, never a zero. Rejected with no result: a unit suffix
 * (`0.5in`), a comma decimal separator, a lone `-` or `.`, an exponent with no
 * number (`e5`), `NaN`, `Infinity` (spec 0023's input rule).
 */
export function parseDimension(raw: string): number | null {
  const text = raw.trim();
  if (text === '') return null;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * A `min`, `max` or `step` attribute for the chosen unit: metric passes
 * through; imperial converts and rounds to the nearest 0.001, the resolution
 * inch work is specified to — 0.1 mm → 0.004 in, 0.05 mm → 0.002 in,
 * 0.5 mm → 0.020 in, 1 mm → 0.039 in.
 */
export function convertStep(value: number, units: UnitSystem): number {
  return units === 'metric' ? value : roundHalfAwayFromZero(value / MM_PER_INCH, 3);
}
