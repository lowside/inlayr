/**
 * The depth entry control: a raw millimetre figure, or printer layer height × count.
 *
 * One implementation for both surfaces that edit a depth — the Placement panel and
 * each group card — so the refusals, the formulation and the snap offer cannot drift
 * between them (spec 0027). The control only reports what the user did; the caller
 * owns the stored millimetres, the undo step and the geometry.
 *
 * A form switch and a height change re-express the value that is already stored.
 * Only a typed count moves it, and only an explicit Snap moves a value off the grid.
 */

import {
  countText, heightText, layersOf, maxCountFor, signedCountText, snapToLayers,
  type DepthDisplay, type DepthForm,
} from '../core/depth-form';
import { getPreferences } from './preferences-store';
import { convertStep, formatField, toDisplay, toMillimetres, unitSuffix } from '../core/units';

export interface DepthEntryHandlers {
  /** A form chosen for this depth. Never moves the stored value. */
  onForm(form: DepthForm): void;
  /** A ruler typed for this depth. The count follows; the millimetres do not move. */
  onHeight(height: number): void;
  /** A whole count typed; the sign comes from the direction, never from the count. */
  onCount(count: number): void;
  /** A millimetres figure typed in distance mode. */
  onDistance(depth: number): void;
  /** The explicit snap the user asked for; never applied behind their back. */
  onSnap(): void;
}

/** What the control shows, read fresh on every paint so it cannot go stale. */
export interface DepthEntryState {
  display: DepthDisplay;
  /** Signed stored millimetres; the one truth. */
  depth: number;
  /** How this surface writes the millimetre figure in its box. */
  distanceText: string;
}

export interface DepthEntry {
  element: HTMLElement;
  /** Writes every box from the current state: after another surface edited it. */
  sync(force?: boolean): void;
  /** Refreshes the readout and the snap offer without touching a box being typed. */
  repaint(): void;
}

/** A field's usable value, or null for blank and half-typed text. */
function numberIn(input: HTMLInputElement): number | null {
  const raw = input.value.trim();
  if (raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function createDepthEntry(
  read: () => DepthEntryState,
  handlers: DepthEntryHandlers,
  ids: { depth?: string; height?: string; count?: string } = {},
  options: { allowNegativeCount?: boolean } = {},
): DepthEntry {
  const { allowNegativeCount = false } = options;
  const element = document.createElement('div');
  element.className = 'depthEntry';
  element.innerHTML = `
    <span class="formSwitch" role="group" aria-label="Depth form">
      <button type="button" class="formDistance">mm</button>
      <button type="button" class="formLayers">layers</button>
    </span>
    <label class="distanceField">Depth (mm) <input class="depth" type="number" min="-100" step="0.1"></label>
    <span class="layerFields">
      <label class="heightField" title="This printer's layer height">Height (mm) <input class="height" type="number" min="0.001" step="0.01"></label>
      <label class="countField" title="Whole printer layers; negative = inward">Layers <input class="layers" type="number" min="1" step="1"></label>
    </span>
    <span class="layerOutput"></span>
    <button type="button" class="snap" hidden></button>`;

  const depthInput = element.querySelector<HTMLInputElement>('.depth')!;
  const heightInput = element.querySelector<HTMLInputElement>('.height')!;
  const countInput = element.querySelector<HTMLInputElement>('.layers')!;
  const formDistance = element.querySelector<HTMLButtonElement>('.formDistance')!;
  const formLayers = element.querySelector<HTMLButtonElement>('.formLayers')!;
  const output = element.querySelector<HTMLElement>('.layerOutput')!;
  const snap = element.querySelector<HTMLButtonElement>('.snap')!;
  const distanceField = element.querySelector<HTMLElement>('.distanceField')!;
  const layerFields = element.querySelector<HTMLElement>('.layerFields')!;
  if (ids.depth) depthInput.id = ids.depth;
  if (ids.height) heightInput.id = ids.height;
  if (ids.count) countInput.id = ids.count;

  const shownHeight = (): number => read().display.height;

  const paint = (): void => {
    const { display, depth } = read();
    const layerMode = display.form === 'printer-layers';
    const height = shownHeight();
    const units = getPreferences().units;
    const heightLabel = element.querySelector<HTMLElement>('.heightField')!;
    heightLabel.firstChild!.textContent = `Height (${unitSuffix(units)}) `;
    const caption = distanceField.firstChild!.textContent!.startsWith('Thickness') ? 'Thickness' : 'Depth';
    distanceField.firstChild!.textContent = `${caption} (${unitSuffix(units)}) `;
    formDistance.textContent = unitSuffix(units);
    depthInput.min = String(convertStep(-100, units));
    depthInput.step = String(convertStep(0.1, units));
    heightInput.step = units === 'metric' ? '0.01' : '0.0004';
    heightInput.min = units === 'metric' ? '0.001' : '0.00004';
    element.dataset.form = display.form;
    formDistance.setAttribute('aria-pressed', String(!layerMode));
    formLayers.setAttribute('aria-pressed', String(layerMode));
    distanceField.hidden = layerMode;
    layerFields.hidden = !layerMode;
    output.hidden = !layerMode;
    if (!layerMode) {
      snap.hidden = true;
      output.textContent = '';
      return;
    }
    // Millimetres never disappear: they are what the wall and the file are measured in.
    // A zero depth has no direction to name; it excludes the group, as it always has.
    output.textContent = `= ${formatField(depth, units)} ${unitSuffix(units)}${depth === 0 ? '' : ` ${depth < 0 ? 'inward' : 'outward'}`}`;
    const maxCount = maxCountFor(height);
    countInput.max = String(maxCount);
    // Signed insert depth: count carries the direction (negative = inward).
    // Underprint bands are positive-only (spec 0042 §2).
    if (allowNegativeCount) {
      countInput.min = String(-maxCount);
    }
    // The count follows the height: 5 layers at 0.2 is 10 at 0.1, same millimetres.
    // Never while it is being typed into, or the box would fight the keystrokes.
    // A zero depth has no count at all: the box empties, rather than reading "0
    // layers", which would be mistaken for "no pocket" (spec 0027).
    if (document.activeElement !== countInput) {
      countInput.value = depth === 0 ? '' : (allowNegativeCount ? signedCountText(depth, height) : countText(depth, height));
    }
    // Off the grid is reported, never fixed: moving it would change a pocket.
    const snapped = snapToLayers(depth, height);
    const offGrid = depth !== 0 && Math.abs(snapped) <= 100 && !layersOf(depth, height).exact;
    snap.hidden = !offGrid;
    if (offGrid) {
      const signedSnap = allowNegativeCount ? signedCountText(snapped, height) : countText(snapped, height);
      snap.textContent = `Snap to ${signedSnap} × ${heightText(toDisplay(height, units))} ${unitSuffix(units)} (${formatField(Math.abs(snapped), units)} ${unitSuffix(units)})`;
    }
  };

  const sync = (force = false): void => {
    const state = read();
    // A box the user is typing into is never rewritten: the other surface's edit
    // must not eat a half-typed "-1." or move the caret. It is corrected on blur.
    if (force || document.activeElement !== depthInput) depthInput.value = state.distanceText;
    if (force || document.activeElement !== heightInput) {
      const units = getPreferences().units;
      const value = toDisplay(state.display.height, units);
      heightInput.value = units === 'imperial' ? formatField(state.display.height, units) : heightText(value);
    }
    if (force || document.activeElement !== countInput) {
      countInput.value = state.depth === 0 ? '' : (allowNegativeCount ? signedCountText(state.depth, state.display.height) : countText(state.depth, state.display.height));
    }
    paint();
  };

  formDistance.onclick = () => { handlers.onForm('distance'); sync(); };
  formLayers.onclick = () => { handlers.onForm('printer-layers'); sync(); };

  depthInput.oninput = () => {
    // A blank box is the user clearing it to type; a half-typed number is not a
    // depth. Either way nothing is stored and no undo step is recorded. The box is
    // never rewritten here, or typing "-0.5" would lose its minus sign.
    const value = numberIn(depthInput);
    if (value !== null) handlers.onDistance(toMillimetres(value, getPreferences().units));
    paint();
  };
  // A commit re-reads the box from state, whatever holds the focus: a real blur
  // has already moved it, but an Enter-commit has not, so the guard above (which
  // protects a box mid-typing) must not apply to the value the user committed.
  depthInput.onchange = () => { depthInput.value = read().distanceText; paint(); };

  heightInput.oninput = () => {
    const value = numberIn(heightInput);
    // A ruler has to measure something: zero, a negative and junk are refused. The
    // caller is not touched, so the stored depth and the undo depth stay put.
    if (value !== null && value > 0) handlers.onHeight(toMillimetres(value, getPreferences().units));
    paint();
  };
  // A commit re-reads the box from state: an Enter-commit keeps the focus, so the
  // mid-typing guard must not leave a refused value (0, a negative, junk) sitting
  // in the ruler's box as if the app had accepted it.
  heightInput.onchange = () => {
    const units = getPreferences().units;
    const value = toDisplay(read().display.height, units);
    heightInput.value = units === 'imperial' ? formatField(read().display.height, units) : heightText(value);
    paint();
  };

  countInput.oninput = () => {
    const value = numberIn(countInput);
    const height = shownHeight();
    const max = maxCountFor(height);
    if (allowNegativeCount) {
      // Insert depth: signed integer, nonzero, within ±cap (spec 0042 §2).
      if (value === null || value === 0 || !Number.isSafeInteger(value) || Math.abs(value) > max) return;
    } else {
      // Underprint: positive integer only (spec 0042 §2).
      if (value === null || value < 1 || !Number.isSafeInteger(value) || value > max) return;
    }
    handlers.onCount(value);
    paint();
  };
  // A commit re-reads the box from state, refusals included: an Enter-commit keeps
  // the focus, so the mid-typing guard must not leave a refused value in the box.
  countInput.onchange = () => {
    const state = read();
    countInput.value = state.depth === 0 ? '' : (allowNegativeCount ? signedCountText(state.depth, state.display.height) : countText(state.depth, state.display.height));
    paint();
  };

  snap.onclick = () => { handlers.onSnap(); sync(); };

  return { element, sync, repaint: paint };
}
