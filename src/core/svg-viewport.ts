export interface ViewBoxTransform { x: number; y: number; sx: number; sy: number }

/** A readable SVG whose page setup cannot be placed. `advice` tells the maker what to change. */
export class SvgLayoutError extends Error {
  constructor(message: string, readonly advice: string) { super(message); }
}
const SIZE_ADVICE = 'its page size is not usable. Set the width and height in px or mm, then export it again.';

/**
 * The page an SVG was drawn on: its viewBox, or its width and height without
 * one. Two files with the same key hold their shapes in the same coordinates
 * (spec 0050). `null` when the file states neither.
 */
export function documentKey(viewBox: string | null, width: string | null, height: string | null): string | null {
  if (viewBox) return `viewBox ${viewBox.trim().split(/[\s,]+/).map(Number).join(' ')}`;
  const length = (value: string) => value.trim().toLowerCase().replace(/px$/, '').trim();
  return width && height ? `size ${length(width)} ${length(height)}` : null;
}

/** Maps root SVG user coordinates through its viewport and preserveAspectRatio. */
export function viewBoxTransform(viewBox: string | null, width: string | null, height: string | null, preserve: string | null): ViewBoxTransform {
  if (!viewBox) return {x:0,y:0,sx:1,sy:1};
  const values=viewBox.trim().split(/[\s,]+/).map(Number);
  if(values.length!==4 || values.some(value=>!Number.isFinite(value)) || values[2]<=0 || values[3]<=0) throw new SvgLayoutError('Invalid SVG viewBox', 'its viewBox is not usable. Export it as SVG again from your drawing app.');
  const [minX,minY,boxWidth,boxHeight]=values;
  const length=(value:string|null, fallback:number) => {
    if(!value) return fallback;
    const match=/^\s*([\d.+-]+(?:e[+-]?\d+)?)\s*(px|mm|cm|in|pt|pc)?\s*$/i.exec(value);
    if(!match) throw new SvgLayoutError(`Unsupported SVG viewport length: ${value}`, SIZE_ADVICE);
    const factor: Record<string,number>={px:1,mm:96/25.4,cm:96/2.54,in:96,pt:96/72,pc:16};
    const result=Number(match[1])*(factor[(match[2]??'px').toLowerCase()]);
    if(!(result>0) || !Number.isFinite(result)) throw new SvgLayoutError(`Invalid SVG viewport length: ${value}`, SIZE_ADVICE);
    return result;
  };
  const w=length(width,boxWidth), h=length(height,boxHeight);
  let sx=w/boxWidth, sy=h/boxHeight, x=0, y=0;
  const parts=(preserve??'xMidYMid meet').trim().split(/\s+/);
  const align=parts[0]==='defer' ? parts[1] : parts[0];
  const mode=parts[0]==='defer' ? parts[2] : parts[1];
  if(mode==='slice') throw new SvgLayoutError('SVG preserveAspectRatio slice is not supported; convert it to a clipped path', 'its page is cropped with “slice”, which is not supported. Crop the artwork in your drawing app, then export it again.');
  if(align!=='none') {
    const s=Math.min(sx,sy); sx=s; sy=s;
    const dx=w-boxWidth*s,dy=h-boxHeight*s;
    x=align.includes('xMax')?dx:align.includes('xMid')?dx/2:0;
    y=align.includes('YMax')?dy:align.includes('YMid')?dy/2:0;
  }
  return {x:x-minX*sx,y:y-minY*sy,sx,sy};
}
