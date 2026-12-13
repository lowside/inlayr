import { describe, expect, it } from 'vitest';
import { viewBoxTransform } from '../src/core/svg-viewport';

describe('SVG viewport', () => {
  it('applies the viewBox origin and default aspect-ratio alignment', () => {
    expect(viewBoxTransform('10 20 100 50','200','200',null)).toEqual({x:-20,y:10,sx:2,sy:2});
  });
  it('supports nonuniform scaling for preserveAspectRatio none', () => {
    expect(viewBoxTransform('10 20 100 50','200','200','none')).toEqual({x:-20,y:-80,sx:2,sy:4});
  });
  it('reports unsupported slice clipping instead of exporting the wrong shape', () => {
    expect(()=>viewBoxTransform('0 0 10 10','100','200','xMidYMid slice')).toThrow('slice');
  });
});
