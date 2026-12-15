/**
 * Remembered settings: one versioned JSON document under one `localStorage` key.
 *
 * Pure: no DOM, no storage of its own. `src/app/preferences-store.ts` is the only
 * module that reads and writes the key, and it owns the legacy `welcomeDismissed`
 * migration. Everything here is a function of the stored string.
 */

export type UnitSystem = 'metric' | 'imperial';

export interface Preferences {
  version: 1;
  welcomeDismissed: boolean;
  units: UnitSystem;
}

export const PREFERENCES_KEY = 'inlayr.preferences';

/** Merge base for every read: a field costs itself, never the whole document. */
export const DEFAULT_PREFERENCES: Preferences = Object.freeze({
  version: 1,
  welcomeDismissed: false,
  units: 'metric',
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

  return { preferences, repaired };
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

/** Canonical JSON: fixed key order, `version` first, no whitespace. */
export function serializePreferences(preferences: Preferences): string {
  return JSON.stringify({
    version: preferences.version,
    welcomeDismissed: preferences.welcomeDismissed,
    units: preferences.units,
  });
}
