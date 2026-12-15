import { describe, expect, it } from 'vitest';
import {
  convertStep,
  formatField,
  formatSummary,
  MM_PER_INCH,
  parseDimension,
  toDisplay,
  toMillimetres,
} from '../src/core/units';

describe('toDisplay and toMillimetres', () => {
  it('pass millimetres through unchanged in metric', () => {
    for (const value of [0, -0.5, 12.7, 123.456, -100, 1e-9]) {
      expect(toDisplay(value, 'metric')).toBe(value);
      expect(toMillimetres(value, 'metric')).toBe(value);
    }
  });

  it('divide and multiply by exactly 25.4', () => {
    expect(MM_PER_INCH).toBe(25.4);
    expect(toDisplay(25.4, 'imperial')).toBe(1);
    expect(toMillimetres(1, 'imperial')).toBe(25.4);
  });

  it('round-trip a typed inch value to millimetres and back bit-identically', () => {
    for (const typed of [0, 0.5, -0.5, 1, 3.937, 12.7, 0.039, 0.004, 0.020]) {
      expect(toDisplay(toMillimetres(typed, 'imperial'), 'imperial')).toBe(typed);
    }
  });

  it('round-trip metric millimetres through the display unit without mutation', () => {
    for (const value of [0, 0.5, -0.5, 12.7, 0.01, 0.001, 25.4, 123.45, 3.3]) {
      expect(toDisplay(toMillimetres(toDisplay(value, 'imperial'), 'imperial'), 'imperial')).toBe(
        toDisplay(value, 'imperial'),
      );
    }
  });
});

describe('metric formatting is byte-identical to today', () => {
  it('keeps two decimals for fields and one for summaries, including toFixed quirks', () => {
    expect(formatField(12.7, 'metric')).toBe('12.70');
    expect(formatField(-0.5, 'metric')).toBe('-0.50');
    expect(formatField(0, 'metric')).toBe('0.00');
    // The existing helpers' non-finite branch prints a plain zero figure.
    expect(formatField(Number.NaN, 'metric')).toBe('0.00');
    expect(formatField(Number.POSITIVE_INFINITY, 'metric')).toBe('0.00');
    expect(formatSummary(12.4, 'metric')).toBe('12.4');
    expect(formatSummary(-0.04, 'metric')).toBe('-0.0'); // today's -0 behaviour
    expect(formatSummary(Number.NaN, 'metric')).toBe('0.0');
  });
});

describe('imperial formatting (spec 0023 AC4)', () => {
  it('formats the spec table at 3 decimals', () => {
    expect(formatField(0.5, 'imperial')).toBe('0.020');
    expect(formatField(12.7, 'imperial')).toBe('0.500');
    expect(formatField(25.4, 'imperial')).toBe('1.000');
    expect(formatField(-0.5, 'imperial')).toBe('-0.020');
  });

  it('rounds half away from zero, so the tie case is assertable', () => {
    // 0.0127 mm is exactly 0.0005 in: a tie, away from zero is 0.001.
    expect(formatField(0.0127, 'imperial')).toBe('0.001');
    expect(formatField(-0.0127, 'imperial')).toBe('-0.001');
  });

  it('never prints -0.000: an imperial zero is unsigned', () => {
    expect(formatField(0, 'imperial')).toBe('0.000');
    expect(formatField(-0, 'imperial')).toBe('0.000');
    // A stored zero stays unsigned; a negative stored value that hits the cap
    // keeps its sign only through the escalation rule below, and a value too
    // small to show (under 13 nm) prints the unsigned zero too.
    expect(formatField(-1e-7, 'imperial')).toBe('0.000');
    expect(formatField(-0, 'imperial')).not.toContain('-');
  });

  it('never prints a non-zero value as zero: decimals escalate to a cap of 6', () => {
    expect(formatField(0.01, 'imperial')).toBe('0.0004');
    expect(formatField(0.001, 'imperial')).toBe('0.00004');
    expect(formatField(0.0001, 'imperial')).toBe('0.000004');
    // A value below anything a field produces (under 13 nm) hits the cap and
    // prints 0.000 — a hard cap, not an open-ended one.
    expect(formatField(1e-7, 'imperial')).toBe('0.000');
  });

  it('uses 3 decimals for summaries too', () => {
    expect(formatSummary(12.7, 'imperial')).toBe('0.500');
    expect(formatSummary(-0.5, 'imperial')).toBe('-0.020');
  });
});

describe('input parsing (spec 0023 AC7)', () => {
  it('accepts plain numbers with optional sign and exponent', () => {
    expect(parseDimension('0.5')).toBe(0.5);
    expect(parseDimension(' -1.25 ')).toBe(-1.25);
    expect(parseDimension('+2')).toBe(2);
    expect(parseDimension('.5')).toBe(0.5);
    expect(parseDimension('5.')).toBe(5);
    expect(parseDimension('1e2')).toBe(100);
    expect(parseDimension('2.5E-1')).toBe(0.25);
  });

  it('treats a blank box as no change, never zero', () => {
    expect(parseDimension('')).toBeNull();
    expect(parseDimension('   ')).toBeNull();
  });

  it('rejects a suffix, a comma separator, a lone sign or dot, and non-finite values', () => {
    expect(parseDimension('0.5in')).toBeNull();
    expect(parseDimension('0.5 in')).toBeNull();
    expect(parseDimension('0,5')).toBeNull();
    expect(parseDimension('-')).toBeNull();
    expect(parseDimension('.')).toBeNull();
    expect(parseDimension('e5')).toBeNull();
    expect(parseDimension('NaN')).toBeNull();
    expect(parseDimension('Infinity')).toBeNull();
    expect(parseDimension('-Infinity')).toBeNull();
  });
});

describe('min, max and step conversion', () => {
  it('passes metric steps through', () => {
    expect(convertStep(0.1, 'metric')).toBe(0.1);
    expect(convertStep(-100, 'metric')).toBe(-100);
  });

  it('converts the spec steps to the nearest thousandth of an inch', () => {
    expect(convertStep(0.1, 'imperial')).toBe(0.004);
    expect(convertStep(0.05, 'imperial')).toBe(0.002);
    expect(convertStep(0.5, 'imperial')).toBe(0.020);
    expect(convertStep(1, 'imperial')).toBe(0.039);
    expect(convertStep(-100, 'imperial')).toBe(-3.937);
  });
});
