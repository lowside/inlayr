/**
 * The export path: which bodies a download holds, what it is called, and the two
 * export buttons.
 *
 * Extracted from `main.ts` like `group-rows.ts`: it reads app state only through
 * `ExportContext`, at click time, so the inputs to an export stay visible.
 */

import { writeFilament3mf } from '../core/threemf';
import { colorsNear } from '../core/color';
import type { AssignedBody, ExportBody } from '../core/threemf';
import { cutPockets } from '../core/geometry';
import type { MeshData } from '../core/mesh';
import type { FilamentSlot } from '../core/groups';
import { printSlot } from '../core/filaments';
import { MODEL_BODY } from '../core/group-colors';
import { overlapSearch } from '../core/overlap';
import type { Generated } from '../core/workspace';

/** App state an export reads, taken fresh for every click. */
export interface ExportState {
  source: MeshData | null;
  /** Bodies from the last generate. */
  result: Generated | null;
  /** True while `result` still matches the authoring state. */
  generated: boolean;
  mode: 'pocketed' | 'raw';
  /** Download name stem: the open project, else the model. */
  stem: string;
  slots: FilamentSlot[];
  /** 1-based slot for the source body (spec 0009). */
  sourceSlot: number;
}

export interface ExportContext {
  state: () => ExportState;
  begin(): () => void;
  nextPaint(): Promise<void>;
  onError(message: string): void;
  onExportComplete(summaryWithLegend: string): void;
}

export function download(data: Uint8Array, name: string, type: string): void {
  const blob = new Blob([new Uint8Array(data)], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Bodies to write: the source (pocketed unless raw mode) plus one per group on
 * every face.
 *
 * Pocketing unions inward inserts from all faces of each source body.
 * There is deliberately no seat gap. Raw keeps the original merged model.
 *
 * `name` says what the file holds, because both play walks asked whether an
 * export carried the model with its inlay or only the artwork: `-pocketed` when
 * pockets were cut into the model, `-inlay` when the model is left whole.
 * `summary` is the same answer in words for the status line.
 */
export async function output(
  { source, result, generated, mode, stem, slots, sourceSlot }: ExportState,
): Promise<{ bodies: AssignedBody[]; name: string; summary: string }> {
  if (!source) throw new Error('Load a model first');
  if (!generated || !result) throw new Error('Generate bodies before exporting');
  const inward = result.inserts.filter((entry) => entry.art.direction === 'inward');
  const count = result.bodies.length;
  const sourceMaterial = { source: true, color: slots[sourceSlot - 1].color, slot: sourceSlot };
  const inserts = result.bodies.map((body, index) => ({ ...body, slot: printSlot(result.inserts[index].art) }));
  // Outline bands are bodies too (spec 0026), one per outlined shape; say how many
  // so a file with more bodies than groups is not a surprise in the slicer.
  const outlines = result.inserts.filter((entry) => entry.art.outlineBand).length;
  const banded = outlines ? `, ${outlines} of them outline${outlines === 1 ? '' : 's'}` : '';
  const artwork = `${count} artwork bod${count === 1 ? 'y' : 'ies'}${banded}`;
  // Count pockets by group, not by body: a layered group's insert and its base
  // layers are one pocket cut to the whole stack (spec 0025).
  const pockets = new Set(inward.map((entry) => entry.art.group.id)).size;
  if (mode === 'raw') {
    return {
      bodies: [{ name: MODEL_BODY, ...sourceMaterial, mesh: source }, ...inserts],
      name: `${stem}-inlay.3mf`,
      summary: `the model${pockets ? ', with no pockets cut,' : ''} plus ${artwork}.`,
    };
  }
  // Wrapped pockets are cut already, with their inserts. Cutting one again from its
  // insert would leave a film of skin over the artwork.
  const pocketed = await cutPockets(source, inward.filter((entry) => !entry.wrapped), result.wrapped);
  const sources = pocketed.map(({ mesh }, index) => ({
    name: pocketed.length === 1 ? MODEL_BODY : `${MODEL_BODY} ${index + 1}`, ...sourceMaterial, mesh,
  }));
  const splits = pocketed.map(({ pieces }, index) => {
    if (pieces <= 1) return '';
    const part = pocketed.length === 1 ? 'the model' : `Body ${index + 1}`;
    return ` The pockets split ${part} into ${pieces} pieces.`;
  }).join('');
  return {
    bodies: [...sources, ...inserts],
    name: `${stem}-${pockets ? 'pocketed' : 'inlay'}.3mf`,
    summary: pockets
      ? `the model with ${pockets} pocket${pockets === 1 ? '' : 's'} cut for its inward artwork, plus ${artwork}.${splits}`
      : `the model plus ${artwork}.`,
  };
}

/** Pairs named in the status line before the rest are only counted. */
const NAMED_OVERLAPS = 5;

/** Generate and Export ask about the same bodies; intersect them once. */
const overlapWarnings = new WeakMap<ExportBody[], string>();
/** How long the check holds the page before it lets input and paint through. */
const SLICE_MS = 16;

/**
 * Names the artwork bodies that share material, and those that did before they were
 * cut into one wall together; empty when none do, or once `wanted` turns false
 * part-way. An advisory only: failure to check must not turn a completed generate
 * or download into an error.
 */
export async function overlapWarning({ bodies: artwork, overlaps }: Pick<Generated, 'bodies' | 'overlaps'>, wanted = () => true): Promise<string> {
  let warning = overlapWarnings.get(artwork);
  if (warning !== undefined) return warning;
  try {
    const search = overlapSearch(artwork);
    let slice = performance.now();
    let step = search.next();
    while (!step.done) {
      if (performance.now() - slice >= SLICE_MS) {
        await new Promise((resolve) => setTimeout(resolve));
        if (!wanted()) {
          search.return([]);
          return '';
        }
        slice = performance.now();
      }
      step = search.next();
    }
    warning = describeOverlaps([...overlaps, ...step.value]);
  } catch {
    warning = `${describeOverlaps(overlaps)} Could not check for overlapping artwork. Check the layers in your slicer.`.trimStart();
  }
  overlapWarnings.set(artwork, warning);
  return warning;
}

function describeOverlaps(pairs: [string, string][]): string {
  if (!pairs.length) return '';
  // Pairs arrive in file order, and a slicer prints the later of two bodies (spec 0009).
  const named = pairs.slice(0, NAMED_OVERLAPS).map(([under, over]) => `${over} prints over ${under}`).join('; ');
  const rest = pairs.length - NAMED_OVERLAPS;
  const more = rest > 0 ? `; and ${rest} more overlapping pair${rest === 1 ? '' : 's'}` : '';
  return `${named}${more}${pairs.length === 1 ? ' where they overlap' : ''}. Check the shared area${pairs.length === 1 ? '' : 's'} in your slicer.`;
}

/** Wires the 3MF export button. */
export function wireExportButtons(threeMf: HTMLElement, ctx: ExportContext): void {
  const { state } = ctx;
  threeMf.onclick = async () => {
    if (threeMf.hasAttribute('aria-busy')) return;
    const inputs = state();
    const finish = ctx.begin();
    try {
      await ctx.nextPaint();
      if (state().source !== inputs.source) return;
      if (state().result !== inputs.result) throw new Error('The artwork changed. Generate bodies again.');
      const { bodies, name, summary } = await output(inputs);
      if (state().source !== inputs.source) return;
      if (!state().generated || state().result !== inputs.result) throw new Error('The artwork changed. Generate bodies again.');
      const { bytes, legend, warnings } = writeFilament3mf(bodies, inputs.slots);
      download(bytes, name, 'model/3mf');
      // Exclude every source component, including the uncut raw model.
      const artwork = inputs.result!.bodies;
      const same = artwork.filter((body) => colorsNear(body.color, inputs.slots[inputs.sourceSlot - 1].color));
      if (same.length) warnings.push(`The model and ${same.map((body) => body.name).join(', ')} share colour or a close match, so a slicer may put them on one filament.`);
      const overlap = await overlapWarning(inputs.result!);
      if (state().source !== inputs.source) return;
      finish();
      ctx.onExportComplete(`${name}: ${summary}${overlap && ` ${overlap}`} ${legend} ${warnings.join(' ')}`.trimEnd());
    } catch (err) {
      if (state().source === inputs.source) ctx.onError(String(err));
    } finally {
      finish();
    }
  };
}
