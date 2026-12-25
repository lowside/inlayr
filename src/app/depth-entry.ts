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
  /** A signed insert count or a positive base count. */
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
  /**
   * When set, the depth input shows this text as a placeholder and the count
   * input echoes it. Used by the placement panel in all-groups scope to signal
   * that counted groups have different depths ("Mixed").
   */
  placeholder?: string;
}

export interface DepthEntry {
  element: HTMLElement;
  /** Writes every box from the current state: after another surface edited it. */
  sync(force?: boolean): void;
}

/** Chromium exposes `2.` as 2 and filters letters out of number inputs. Keep
 * those unfinished/invalid edits out of the model, even on an explicit commit. */
export function numericDraft(input: HTMLInputElement) {
  let partial = false;
  let invalid = false;
  let beforeDelete = '';
  const reset = () => { partial = invalid = false; beforeDelete = ''; };
  input.addEventListener('beforeinput', (event) => {
    const text = event.data ?? '';
    if (event.inputType.startsWith('delete')) reset();
    beforeDelete = event.inputType === 'deleteContentBackward' ? input.value : '';
    partial = text.endsWith('.');
    if (/[^0-9eE.+-]/.test(text)) invalid = true;
  });
  input.addEventListener('input', () => {
    // Backspacing the last digit of `0.7` also leaves an unfinished `0.`.
    if (beforeDelete && beforeDelete.slice(0, -2) === input.value && beforeDelete.at(-2) === '.') partial = true;
    beforeDelete = '';
  });
  return {
    reset,
    value: () => partial || invalid || !Number.isFinite(input.valueAsNumber) ? null : input.valueAsNumber,
  };
}

/** Enter and blur commit one complete edit. Never re-parse rounded display text
 * on a subsequent blur, or mutate the targets while a prefix is being typed. */
function bindEdit(input: HTMLInputElement, apply: (value: number) => void, sync: (force: boolean) => void): void {
  const draft = numericDraft(input);
  let editing = false;
  input.oninput = () => { editing = true; };
  const finish = (commit: boolean) => {
    const value = editing && commit ? draft.value() : null;
    editing = false;
    draft.reset();
    if (value !== null) apply(value);
    sync(true);
  };
  input.onchange = () => finish(true);
  input.onblur = () => finish(true);
  input.onkeydown = (event) => {
    if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key === 'Enter');
  };
}

export function validCount(value: number, height: number, signed: boolean): boolean {
  return Number.isSafeInteger(value) && (signed ? value !== 0 : value > 0) && Math.abs(value) <= maxCountFor(height);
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
      <label class="countField" title="${allowNegativeCount ? 'Whole printer layers; negative = inward' : 'Positive whole printer layers'}">Layers <input class="layers" type="number" min="1" step="1"></label>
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
    const { display, depth, placeholder } = read();
    const layerMode = display.form === 'printer-layers';
    const height = display.height;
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
    // Mixed depths: suppress the layers summary to avoid showing "= 0.00 mm" for a
    // meaningless zero (the placeholder already communicates the state).
    if (placeholder) {
      output.textContent = '';
      snap.hidden = true;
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
    // Off the grid is reported, never fixed: moving it would change a pocket.
    const snapped = snapToLayers(depth, height);
    const offGrid = depth !== 0 && Math.abs(snapped) <= 100 && !layersOf(depth, height).exact;
    snap.hidden = !offGrid;
    if (offGrid) {
      const signedSnap = allowNegativeCount ? signedCountText(snapped, height) : countText(snapped, height);
      snap.textContent = `Snap to ${signedSnap} × ${heightText(toDisplay(height, units))} ${unitSuffix(units)} (${formatField(snapped, units)} ${unitSuffix(units)})`;
    }
  };

  const sync = (force = false): void => {
    const state = read();
    // A box the user is typing into is never rewritten: the other surface's edit
    // must not eat a half-typed "-1." or move the caret. It is corrected on blur.
    if (force || document.activeElement !== depthInput) {
      depthInput.value = state.distanceText;
      depthInput.placeholder = state.placeholder ?? '';
    }
    if (force || document.activeElement !== heightInput) {
      const units = getPreferences().units;
      const value = toDisplay(state.display.height, units);
      heightInput.value = units === 'imperial' ? formatField(state.display.height, units) : heightText(value);
    }
    if (force || document.activeElement !== countInput) {
      countInput.placeholder = state.placeholder ?? '';
      countInput.value = state.depth === 0 ? '' : (allowNegativeCount ? signedCountText(state.depth, state.display.height) : countText(state.depth, state.display.height));
    }
    paint();
  };

  formDistance.onclick = () => { handlers.onForm('distance'); sync(); };
  formLayers.onclick = () => { handlers.onForm('printer-layers'); sync(); };

  bindEdit(depthInput, (value) => {
    const depth = toMillimetres(value, getPreferences().units);
    if (Math.abs(depth) <= 100 && (allowNegativeCount || depth > 0)) handlers.onDistance(depth);
  }, sync);
  bindEdit(heightInput, (value) => {
    const height = toMillimetres(value, getPreferences().units);
    if (Number.isFinite(height) && height > 0) handlers.onHeight(height);
  }, sync);
  bindEdit(countInput, (value) => {
    if (validCount(value, shownHeight(), allowNegativeCount)) handlers.onCount(value);
  }, sync);

  snap.onclick = () => { handlers.onSnap(); sync(); };

  return { element, sync };
}
