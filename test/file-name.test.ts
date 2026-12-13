import { describe, expect, it } from 'vitest';
import { fileStem, safeStem } from '../src/core/file-name';

describe('download names', () => {
  it('drops only the last extension', () => {
    expect(fileStem('walk-project.inlayr')).toBe('walk-project');
    expect(fileStem('box.v2.stl')).toBe('box.v2');
    expect(fileStem('README')).toBe('README');
    // A dotfile has no stem to keep apart from its extension.
    expect(fileStem('.inlayr')).toBe('.inlayr');
  });

  it('replaces path separators and characters Windows refuses', () => {
    expect(safeStem('Ruby: v2/final')).toBe('Ruby- v2-final');
    expect(safeStem('a\\b*c?d"e<f>g|h')).toBe('a-b-c-d-e-f-g-h');
    expect(safeStem('tab\there\nnewline')).toBe('tab here newline');
  });

  it('trims dots and spaces at the ends, so the name cannot hide or vanish', () => {
    expect(safeStem('  ..job..  ')).toBe('job');
    expect(safeStem('...')).toBe('inlayr');
    expect(safeStem('')).toBe('inlayr');
  });

  it('keeps reserved device names usable and caps the length', () => {
    expect(safeStem('CON')).toBe('CON_');
    expect(safeStem('console')).toBe('console');
    expect(safeStem('x'.repeat(300))).toHaveLength(100);
  });
});
