/**
 * Remembered settings: one versioned JSON document under one `localStorage` key.
 *
 * Pure: no DOM, no storage of its own. `src/app/preferences-store.ts` is the only
 * module that reads and writes the key, and it owns the legacy `welcomeDismissed`
 * migration. Everything here is a function of the stored string.
 */

import { MAX_UNDERPRINT_LAYERS } from './groups.js';
import type { Outline, UnderLayer } from './groups.js';
import type { DepthForm } from './depth-form.js';

export type UnitSystem = 'metric' | 'imperial';

export interface Preferences {
  version: 1;
  welcomeDismissed: boolean;
  units: UnitSystem;
  sourceColor: string;
  depthForm: DepthForm;
  layerHeight: number;
  /** Thin-floor hint threshold in millimetres (spec 0037 Part A); 0 turns it off. */
  minFloor: number;
  /**
   * The outline a group card applies by an explicit **Use default** (spec 0026):
   * a template, never applied on its own and never on project open. `null` is no
   * preset, and the card then offers no button.
   */
  outlinePreset: Outline | null;
  /**
   * The device's underprint template (spec 0025): applied to a group only by an
   * explicit **Use default** or the first `+ Add layer`, never on project open.
   */
  underprintPreset: UnderLayer[];
}

export const PREFERENCES_KEY = 'inlayr.preferences';
export const DEFAULT_SOURCE_COLOR = '#aab5c4';

/** Merge base for every read: a field costs itself, never the whole document. */
export const DEFAULT_PREFERENCES: Preferences = Object.freeze({
  version: 1,
  welcomeDismissed: false,
  units: 'metric',
  sourceColor: DEFAULT_SOURCE_COLOR,
  depthForm: 'distance',
  layerHeight: 0.2,
  minFloor: 0.4,
  outlinePreset: null,
  underprintPreset: Object.freeze([]) as unknown as UnderLayer[],
} as Preferences);

/** The part of `localStorage` the store uses, so a test can inject a plain map. */
export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * The stored document as a plain object, or `null` when there is nothing usable.
 *
 * `version` gates the whole object: absent, unreadable, or not exactly `1` means
 * the document's fields have unknown meaning, and a partially applied newer
 * document is worse than a reset one (ADR-0024).
 */
function readDocument(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const document = value as Record<string, unknown>;
  return document.version === 1 ? document : null;
}

/** Under 0.005 mm the Settings box reads 0.00, so such a thin-floor minimum is 0: off. */
export const floorMinimum = (mm: number): number => (mm < 0.005 ? 0 : mm);

/**
 * Never throws. Returns the merged object and whether anything was repaired.
 *
 * A known field is copied only when its type matches exactly; a mistyped field is
 * defaulted and marks the document repaired. Unknown keys are dropped silently and
 * do not mark it, so a document from a later build still loads its known fields.
 */
export function parsePreferences(raw: string | null): { preferences: Preferences; repaired: boolean } {
  const document = readDocument(raw);
  if (document === null) return { preferences: defaultPreferences(), repaired: true };

  const preferences: Preferences = defaultPreferences();
  let repaired = false;

  if (typeof document.welcomeDismissed === 'boolean') {
    preferences.welcomeDismissed = document.welcomeDismissed;
  } else if ('welcomeDismissed' in document) {
    repaired = true;
  }

  if (document.units === 'metric' || document.units === 'imperial') {
    preferences.units = document.units;
  } else if ('units' in document) {
    repaired = true;
  }

  if (typeof document.sourceColor === 'string' && /^#[0-9a-f]{6}$/i.test(document.sourceColor)) {
    preferences.sourceColor = document.sourceColor.toLowerCase();
  } else if ('sourceColor' in document) {
    repaired = true;
  }

  if (document.depthForm === 'distance' || document.depthForm === 'printer-layers') {
    preferences.depthForm = document.depthForm;
  } else if ('depthForm' in document) {
    repaired = true;
  }

  if (typeof document.layerHeight === 'number' && Number.isFinite(document.layerHeight) && document.layerHeight > 0) {
    preferences.layerHeight = document.layerHeight;
  } else if ('layerHeight' in document) {
    repaired = true;
  }

  if (typeof document.minFloor === 'number' && Number.isFinite(document.minFloor) && document.minFloor >= 0) {
    preferences.minFloor = floorMinimum(document.minFloor);
  } else if ('minFloor' in document) {
    repaired = true;
  }

  if (document.outlinePreset === null || isOutline(document.outlinePreset)) {
    preferences.outlinePreset = document.outlinePreset === null ? null : copyOutline(document.outlinePreset);
  } else if ('outlinePreset' in document) {
    repaired = true;
  }

  const preset = parseUnderprintPreset(document.underprintPreset);
  if (preset !== null) {
    preferences.underprintPreset = preset;
  } else if ('underprintPreset' in document) {
    repaired = true;
  }

  return { preferences, repaired };
}

const OUTLINE_EDGES: readonly unknown[] = ['outer', 'inner', 'both'];

/**
 * An outline the app could build: a finite positive width, a `#rrggbb` colour,
 * a known edge choice and, when present, a string material. Anything else is a
 * mistyped field and costs only this field (spec 0022's field-by-field rule).
 */
function isOutline(value: unknown): value is Outline {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const outline = value as Record<string, unknown>;
  return typeof outline.width === 'number' && Number.isFinite(outline.width) && outline.width > 0
    && typeof outline.color === 'string' && /^#[0-9a-f]{6}$/i.test(outline.color)
    && OUTLINE_EDGES.includes(outline.edges)
    && (outline.material === undefined || typeof outline.material === 'string');
}

/** The known fields only, in a fixed order, so unknown keys never round-trip. */
export function copyOutline(outline: Outline): Outline {
  const copy: Outline = { width: outline.width, color: outline.color, edges: outline.edges };
  if (outline.material) copy.material = outline.material;
  return copy;
}

/** A fresh, mutable copy of the defaults: no caller can reach the frozen object. */
export function defaultPreferences(): Preferences {
  return { ...DEFAULT_PREFERENCES, underprintPreset: [] };
}

/** A deep copy of a preset, so a group and the stored document never share a layer. */
export function copyUnderprint(layers: readonly UnderLayer[]): UnderLayer[] {
  return layers.map((layer) => {
    const copy: UnderLayer = { thickness: layer.thickness, color: layer.color };
    if (layer.material) copy.material = layer.material;
    return copy;
  });
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * A stored preset, or `null` when it is not one. The field is one value: a preset
 * with any malformed layer, or more layers than a group may carry, is dropped
 * whole rather than applied in part, the same rule the version gate follows.
 */
function parseUnderprintPreset(value: unknown): UnderLayer[] | null {
  if (!Array.isArray(value) || value.length > MAX_UNDERPRINT_LAYERS) return null;
  const layers: UnderLayer[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
    const { thickness, color, material } = item as Record<string, unknown>;
    if (typeof thickness !== 'number' || !Number.isFinite(thickness) || thickness <= 0) return null;
    if (typeof color !== 'string' || !HEX_COLOR.test(color)) return null;
    if (material !== undefined && typeof material !== 'string') return null;
    const layer: UnderLayer = { thickness, color };
    if (material) layer.material = material;
    layers.push(layer);
  }
  return layers;
}

/**
 * Whether the stored document itself carries a boolean `welcomeDismissed`.
 *
 * The store's read precedence needs this to tell an explicit `false` (which wins)
 * from an absent or mistyped field (where the legacy key decides).
 */
export function storesWelcomeDismissed(raw: string | null): boolean {
  const document = readDocument(raw);
  return document !== null && typeof document.welcomeDismissed === 'boolean';
}

/**
 * Canonical JSON: fixed key order, `version` first, no whitespace.
 *
 * `outlinePreset` is written only when one is set, and `underprintPreset` only
 * when it has layers, so a document that never had either keeps the bytes it had
 * before the fields existed; absent parses as `null` and `[]`.
 */
export function serializePreferences(preferences: Preferences): string {
  return JSON.stringify({
    version: preferences.version,
    welcomeDismissed: preferences.welcomeDismissed,
    units: preferences.units,
    sourceColor: preferences.sourceColor,
    ...(preferences.depthForm !== 'distance' ? { depthForm: preferences.depthForm } : {}),
    ...(preferences.layerHeight !== 0.2 ? { layerHeight: preferences.layerHeight } : {}),
    ...(preferences.minFloor !== 0.4 ? { minFloor: preferences.minFloor } : {}),
    ...(preferences.outlinePreset ? { outlinePreset: copyOutline(preferences.outlinePreset) } : {}),
    ...(preferences.underprintPreset.length ? { underprintPreset: copyUnderprint(preferences.underprintPreset) } : {}),
  });
}
