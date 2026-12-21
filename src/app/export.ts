/**
 * The export path: which bodies a download holds, what it is called, and the two
 * export buttons.
 *
 * Extracted from `main.ts` like `group-rows.ts`: it reads app state only through
 * `ExportContext`, at click time, so the inputs to an export stay visible.
 */

import { write3mf } from '../core/threemf';
import type { ExportBody } from '../core/threemf';
import { cutPockets } from '../core/geometry';
import type { MeshData } from '../core/mesh';
import { firstArtworkOverlap } from '../core/overlap';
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
  sourceColor: string;
}

export interface ExportContext {
  state: () => ExportState;
  status: (message: string) => void;
  /** Called for errors; defaults to status when omitted. */
  statusError?: (message: string) => void;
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
 * Pocketing unions every face's inward inserts and cuts them out of the one
 * source, so the file slices as one solid with no boolean work in CAD. There is
 * deliberately no seat gap.
 *
 * `name` says what the file holds, because both play walks asked whether an
 * export carried the model with its inlay or only the artwork: `-pocketed` when
 * pockets were cut into the model, `-inlay` when the model is left whole.
 * `summary` is the same answer in words for the status line.
 */
export async function output(
  { source, result, generated, mode, stem, sourceColor }: ExportState,
): Promise<{ bodies: ExportBody[]; name: string; summary: string }> {
  if (!source) throw new Error('Load a model first');
  if (!generated || !result) throw new Error('Generate bodies before exporting');
  const inward = result.inserts.filter((entry) => entry.art.direction === 'inward');
  const count = result.bodies.length;
  // Outline bands are bodies too (spec 0026), one per outlined shape; say how many
  // so a file with more bodies than groups is not a surprise in the slicer.
  const outlines = result.inserts.filter((entry) => entry.art.outlineBand).length;
  const banded = outlines ? `, ${outlines} of them outline${outlines === 1 ? '' : 's'}` : '';
  const artwork = `${count} artwork bod${count === 1 ? 'y' : 'ies'}${banded}`;
  // Count pockets by group, not by body: a layered group's insert and its base
  // layers are one pocket cut to the whole stack (spec 0025).
  const pockets = new Set(inward.map((entry) => entry.art.group.id)).size;
  if (mode === 'raw' || !inward.length) {
    return {
      bodies: [{ name: 'Source', color: sourceColor, mesh: source }, ...result.bodies],
      name: `${stem}-inlay.3mf`,
      summary: `the model${pockets ? ', with no pockets cut,' : ''} plus ${artwork}.`,
    };
  }
  const pocketed = await cutPockets(source, inward);
  const pieces = pocketed.pieces > 1 ? ` The pockets split the model into ${pocketed.pieces} pieces.` : '';
  return {
    bodies: [{ name: 'Source', color: sourceColor, mesh: pocketed.mesh }, ...result.bodies],
    name: `${stem}-pocketed.3mf`,
    summary: `the model with ${pockets} pocket${pockets === 1 ? '' : 's'} cut for its inward artwork, plus ${artwork}.${pieces}`,
  };
}

/** An advisory only: failure to check must not turn a completed download into an error. */
function overlapNotice(artwork: ExportBody[]): string {
  try {
    const pair = firstArtworkOverlap(artwork);
    return pair ? ` ${pair[0]} and ${pair[1]} overlap. Check which colour prints in the shared area.` : '';
  } catch {
    return ' Could not check for overlapping artwork. Check the layers in your slicer.';
  }
}

/** Wires the 3MF export button. */
export function wireExportButtons(threeMf: HTMLElement, ctx: ExportContext): void {
  const { state, status } = ctx;
  const err_status = ctx.statusError ?? status;
  threeMf.onclick = async () => {
    try {
      status('Building the 3MF…');
      const { bodies, name, summary } = await output(state());
      download(write3mf(bodies), name, 'model/3mf');
      // Only artwork competes for the same material. In raw mode the uncut
      // source intentionally contains every inward insert.
      const artwork = bodies.slice(1);
      const same = artwork.filter((body) => body.color.toLowerCase() === bodies[0].color.toLowerCase());
      const warning = same.length ? ` The model and ${same.map((body) => body.name).join(', ')} share colour ${bodies[0].color}, so a slicer puts them on one filament.` : '';
      status(`Exported ${name}: ${summary} Open it in your slicer.${overlapNotice(artwork)}${warning}`);
    } catch (err) { err_status(String(err)); }
  };
}
