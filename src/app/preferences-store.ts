/**
 * The only module that reads and writes the remembered-settings document.
 *
 * One key, one JSON object (spec 0022, ADR-0024). Reads never write, so a visit
 * that changes nothing leaves `localStorage` empty; the legacy `welcomeDismissed`
 * key is folded in on the first user write and removed only after that write
 * succeeds. Blocked storage degrades in memory instead of throwing.
 */

import {
  PREFERENCES_KEY,
  copyOutline,
  copyUnderprint,
  defaultPreferences,
  floorMinimum,
  parsePreferences,
  serializePreferences,
  storesWelcomeDismissed,
} from '../core/preferences';
import type { PreferenceStorage, Preferences } from '../core/preferences';

/** The single-flag key spec 0022 replaces; still honoured on read. */
const LEGACY_WELCOME_KEY = 'welcomeDismissed';

export interface PreferencesStore {
  /** Never throws. Never writes. */
  getPreferences(): Preferences;
  /** Writes the whole object once, then notifies subscribers. Never throws. */
  setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void;
  /** Registers a listener; returns the unsubscribe function. */
  onPreferencesChange(listener: (preferences: Preferences) => void): () => void;
}

/**
 * A store over one storage adapter. The app uses the module-level `localStorage`
 * instance below; tests inject a plain map, or one whose methods throw.
 */
export function createPreferencesStore(storage: PreferenceStorage): PreferencesStore {
  const listeners = new Set<(preferences: Preferences) => void>();
  /** Last value read or written — the session's truth when storage throws. */
  let memory: Preferences = defaultPreferences();
  /**
   * Storage refused a read or a write, so the bytes on disk are no longer the
   * session's truth and every later read must use the in-memory value instead.
   */
  let degraded = false;

  /**
   * The stored object, with the legacy flag applied only where the object carries
   * no boolean `welcomeDismissed`, so a returning visitor is never re-shown the
   * welcome and a visitor who never ticked the box is not retroactively dismissed.
   */
  function load(): Preferences {
    if (degraded) return memory;
    let raw: string | null;
    try {
      raw = storage.getItem(PREFERENCES_KEY);
    } catch {
      // Blocked read: the session keeps whatever it last saw.
      degraded = true;
      return memory;
    }
    const { preferences } = parsePreferences(raw);
    if (storesWelcomeDismissed(raw)) return (memory = preferences);
    let legacy: string | null = null;
    try {
      legacy = storage.getItem(LEGACY_WELCOME_KEY);
    } catch {
      // Blocked legacy read: no migration input, the object's own fields stand.
    }
    if (legacy === '1') preferences.welcomeDismissed = true;
    return (memory = preferences);
  }

  /** A caller's copy: mutating it, or either preset inside it, never reaches the store. */
  const copy = (preferences: Preferences): Preferences => ({
    ...preferences,
    outlinePreset: preferences.outlinePreset === null ? null : copyOutline(preferences.outlinePreset),
    underprintPreset: copyUnderprint(preferences.underprintPreset),
  });

  return {
    getPreferences: () => copy(load()),

    setPreference(key, value) {
      const next = copy({ ...load(), [key]: value } as Preferences);
      next.minFloor = floorMinimum(next.minFloor);
      let written = false;
      try {
        storage.setItem(PREFERENCES_KEY, serializePreferences(next));
        written = true;
      } catch {
        // Blocked write: the session keeps `next` in memory and the old bytes stay.
        degraded = true;
      }
      memory = next;
      // Only after the object is stored does the legacy key go; a blocked write or
      // a blocked remove leaves it, and the read precedence above already handles it.
      if (written) {
        try {
          storage.removeItem(LEGACY_WELCOME_KEY);
        } catch {
          // Legacy key lingers; reads still prefer the object.
        }
      }
      for (const listener of [...listeners]) listener(copy(next));
    },

    onPreferencesChange(listener) {
      listeners.add(listener);
      const unsubscribe = () => {
        listeners.delete(listener);
      };
      return unsubscribe;
    },
  };
}

/** Stands in for `localStorage` when the browser refuses to hand it over. */
const unavailableStorage: PreferenceStorage = {
  getItem() {
    throw new Error('localStorage is unavailable');
  },
  setItem() {
    throw new Error('localStorage is unavailable');
  },
  removeItem() {
    throw new Error('localStorage is unavailable');
  },
};

/**
 * The app's store, built on first use: importing this module must not touch
 * `localStorage`, which can throw before the page has one.
 */
let appStore: PreferencesStore | null = null;

function store(): PreferencesStore {
  if (appStore === null) {
    let storage = unavailableStorage;
    try {
      if (typeof localStorage !== 'undefined') storage = localStorage;
    } catch {
      // Storage access itself can throw (private mode, disabled site data).
    }
    appStore = createPreferencesStore(storage);
  }
  return appStore;
}

export function getPreferences(): Preferences {
  return store().getPreferences();
}

export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
  store().setPreference(key, value);
}

export function onPreferencesChange(listener: (preferences: Preferences) => void): () => void {
  return store().onPreferencesChange(listener);
}
