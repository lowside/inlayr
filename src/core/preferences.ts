/**
 * Remembered settings: one versioned JSON document under one `localStorage` key.
 *
 * Pure: no DOM, no storage of its own. `src/app/preferences-store.ts` is the only
 * module that reads and writes the key, and it owns the legacy `welcomeDismissed`
 * migration. Everything here is a function of the stored string.
 */

import type { Outline } from './groups';

export type UnitSystem = 'metric' | 'imperial';

export interface Preferences {
  version: 1;
  welcomeDismissed: boolean;
  units: UnitSystem;
  /**
   * The outline a group card applies by an explicit **Use default** (spec 0026):
   * a template, never applied on its own and never on project open. `null` is no
   * preset, and the card then offers no button.
   */
  outlinePreset: Outline | null;
}

export const PREFERENCES_KEY = 'inlayr.preferences';

/** Merge base for every read: a field costs itself, never the whole document. */
export const DEFAULT_PREFERENCES: Preferences = Object.freeze({
  version: 1,
  welcomeDismissed: false,
  units: 'metric',
  outlinePreset: null,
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

/**
 * Never throws. Returns the merged object and whether anything was repaired.
 *
 * A known field is copied only when its type matches exactly; a mistyped field is
 * defaulted and marks the document repaired. Unknown keys are dropped silently and
 * do not mark it, so a document from a later build still loads its known fields.
 */
export function parsePreferences(raw: string | null): { preferences: Preferences; repaired: boolean } {
  const document = readDocument(raw);
  if (document === null) return { preferences: { ...DEFAULT_PREFERENCES }, repaired: true };

  const preferences: Preferences = { ...DEFAULT_PREFERENCES };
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

  if (document.outlinePreset === null || isOutline(document.outlinePreset)) {
    preferences.outlinePreset = document.outlinePreset === null ? null : copyOutline(document.outlinePreset);
  } else if ('outlinePreset' in document) {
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
function copyOutline(outline: Outline): Outline {
  const copy: Outline = { width: outline.width, color: outline.color, edges: outline.edges };
  if (outline.material) copy.material = outline.material;
  return copy;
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
 * `outlinePreset` is written only when one is set, so a document that never had
 * one keeps the bytes it had before the field existed; absent parses as `null`.
 */
export function serializePreferences(preferences: Preferences): string {
  return JSON.stringify({
    version: preferences.version,
    welcomeDismissed: preferences.welcomeDismissed,
    units: preferences.units,
    ...(preferences.outlinePreset ? { outlinePreset: copyOutline(preferences.outlinePreset) } : {}),
  });
}
