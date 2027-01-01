/**
 * Mountable placement-size control (spec 0036, D1).
 *
 * Shows width and height in the active unit, an aspect-lock checkbox (default
 * checked), and Fit / Centre action buttons. Reports user edits through
 * callbacks; never owns placement state.
 *
 * Lifecycle (D2 / U wiring):
 *   1. Create once: `const ctrl = createPlacementSizeControl(read, handlers)`.
 *   2. Append `ctrl.element` to the placement section (#transform).
 *   3. Call `ctrl.sync(readState())` after any placement, scope, or unit change:
 *      inside syncTransformInputs(), onPreferencesChange(), and restore().
 *
 * No main.ts or CSS edits in this first pass.
 */

import type { ArtworkDimensions } from '../core/dimensions.js';
import { convertStep, formatField, parseDimension, toMillimetres, unitSuffix } from '../core/units.js';
import { getPreferences } from './preferences-store.js';

/** Callbacks fired by user interaction; callers own the undo step and state update. */
export interface PlacementSizeHandlers {
  /** User typed a width; `mm` is the parsed millimetre value. */
  onWidth(mm: number): void;
  /** User typed a height; `mm` is the parsed millimetre value. */
  onHeight(mm: number): void;
  /** User toggled the aspect-lock checkbox. */
  onLockChange(locked: boolean): void;
  /** User pressed "Fit to face". */
  onFit(): void;
  /** User pressed "Centre". */
  onCenter(): void;
}

/** Current state the control reads on every sync and commit. */
export interface PlacementSizeState {
  dimensions: ArtworkDimensions;
  /** Whether the aspect-lock checkbox is on. */
  locked: boolean;
  /** Why the lock cannot be changed now; absent when it can. */
  lockReason?: string;
}

export interface PlacementSizeControl {
  element: HTMLElement;
  /**
   * Writes every field from the given state.
   *
   * Fields the user is currently editing are never overwritten (matches the
   * `depth-entry.ts` convention: a half-typed value must not be clobbered).
   */
  sync(state: PlacementSizeState): void;
}

/**
 * Builds the control element and returns a handle for mounting and syncing.
 *
 * `read` is called on each commit (onchange) to restore a field that was
 * rejected or committed without a change, keeping it consistent with state.
 */
export function createPlacementSizeControl(
  read: () => PlacementSizeState,
  handlers: PlacementSizeHandlers,
): PlacementSizeControl {
  const element = document.createElement('div');
  element.className = 'placementSize';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Artwork dimensions');

  element.innerHTML = `
    <label class="widthLabel"><span>Width (<span class="sizeUnit">mm</span>)</span>
      <input class="widthInput" type="number" min="0.001" step="0.1" aria-label="Artwork width">
    </label>
    <label class="heightLabel"><span>Height (<span class="sizeUnit">mm</span>)</span>
      <input class="heightInput" type="number" min="0.001" step="0.1" aria-label="Artwork height">
    </label>
    <label class="lockLabel">
      <input class="lockInput" type="checkbox" checked>
      Lock aspect ratio
    </label>
    <button type="button" class="fitBtn">Fit to face</button>
    <button type="button" class="centreBtn">Centre</button>`;

  const widthInput = element.querySelector<HTMLInputElement>('.widthInput')!;
  const heightInput = element.querySelector<HTMLInputElement>('.heightInput')!;
  const lockLabel = element.querySelector<HTMLLabelElement>('.lockLabel')!;
  const lockInput = element.querySelector<HTMLInputElement>('.lockInput')!;
  const fitBtn = element.querySelector<HTMLButtonElement>('.fitBtn')!;
  const centreBtn = element.querySelector<HTMLButtonElement>('.centreBtn')!;

  /**
   * Refreshes unit labels, step, and min attributes to match the active unit.
   * Called on every sync so a unit switch takes effect without a reload.
   */
  function updateUnits(): void {
    const units = getPreferences().units;
    const suffix = unitSuffix(units);
    for (const span of element.querySelectorAll<HTMLElement>('.sizeUnit')) {
      span.textContent = suffix;
    }
    // step follows the unit's resolution (0.1 mm → 0.004 in), min is the
    // smallest non-zero displayable value in that unit.
    const step = String(convertStep(0.1, units));
    const min = String(convertStep(0.001, units));
    widthInput.step = step;
    heightInput.step = step;
    widthInput.min = min;
    heightInput.min = min;
  }

  widthInput.oninput = () => {
    const parsed = parseDimension(widthInput.value);
    if (parsed !== null && parsed > 0) {
      handlers.onWidth(toMillimetres(parsed, getPreferences().units));
    }
  };

  widthInput.onchange = () => {
    const state = read();
    const units = getPreferences().units;
    widthInput.value = state.dimensions.width > 0 ? formatField(state.dimensions.width, units) : '';
  };

  heightInput.oninput = () => {
    const parsed = parseDimension(heightInput.value);
    if (parsed !== null && parsed > 0) {
      handlers.onHeight(toMillimetres(parsed, getPreferences().units));
    }
  };

  heightInput.onchange = () => {
    const state = read();
    const units = getPreferences().units;
    heightInput.value = state.dimensions.height > 0 ? formatField(state.dimensions.height, units) : '';
  };

  lockInput.onchange = () => {
    handlers.onLockChange(lockInput.checked);
  };

  fitBtn.onclick = () => handlers.onFit();
  centreBtn.onclick = () => handlers.onCenter();

  updateUnits();

  const sync = (state: PlacementSizeState): void => {
    const units = getPreferences().units;
    updateUnits();
    lockInput.checked = state.locked;
    lockInput.disabled = state.lockReason !== undefined;
    // On the label for the pointer, on the box as its description for a screen reader.
    lockLabel.title = lockInput.title = state.lockReason ?? '';

    // Never overwrite a field the user is currently typing into; it would fight
    // their keystrokes (same rule as depth-entry.ts and applyTransformInputs).
    if (document.activeElement !== widthInput) {
      widthInput.value = state.dimensions.width > 0
        ? formatField(state.dimensions.width, units) : '';
    }
    if (document.activeElement !== heightInput) {
      heightInput.value = state.dimensions.height > 0
        ? formatField(state.dimensions.height, units) : '';
    }

    const hasArtwork = state.dimensions.width > 0 || state.dimensions.height > 0;
    widthInput.disabled = !(state.dimensions.width > 0);
    heightInput.disabled = !(state.dimensions.height > 0);
    fitBtn.disabled = !hasArtwork;
    centreBtn.disabled = !hasArtwork;
  };

  return { element, sync };
}
