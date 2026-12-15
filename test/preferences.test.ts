import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_KEY,
  parsePreferences,
  serializePreferences,
} from '../src/core/preferences';
import type { PreferenceStorage, Preferences } from '../src/core/preferences';
import { createPreferencesStore } from '../src/app/preferences-store';

/** A `localStorage` stand-in over a plain map, with the keys a test can count. */
class FakeStorage implements PreferenceStorage {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  get length(): number {
    return this.map.size;
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
}

/** Storage whose reads and writes all throw, as a blocked browser store does. */
const blockedStorage: PreferenceStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
  removeItem() {
    throw new Error('blocked');
  },
};

const stored = (storage: FakeStorage): Preferences => {
  const raw = storage.getItem(PREFERENCES_KEY);
  if (raw === null) throw new Error('nothing stored');
  return parsePreferences(raw).preferences;
};

describe('preferences document', () => {
  it('AC1 — an empty store reads as the defaults and writes nothing', () => {
    const storage = new FakeStorage();
    expect(createPreferencesStore(storage).getPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(storage.length).toBe(0);
  });

  it('AC2 — a written setting survives into a fresh store over the same storage', () => {
    const storage = new FakeStorage();
    createPreferencesStore(storage).setPreference('units', 'imperial');
    // A fresh store stands in for a reload: only the stored bytes carry over.
    expect(createPreferencesStore(storage).getPreferences()).toEqual({
      version: 1,
      welcomeDismissed: false,
      units: 'imperial',
      outlinePreset: null,
    });
  });

  it('AC3 — unreadable or non-object documents are the defaults, not an exception', () => {
    for (const raw of [null, '{', 'null', '[]', '42', '"metric"']) {
      expect(() => parsePreferences(raw)).not.toThrow();
      expect(parsePreferences(raw)).toEqual({ preferences: DEFAULT_PREFERENCES, repaired: true });
    }
  });

  it('AC4 — a mistyped field costs that field only, and marks the document repaired', () => {
    const { preferences, repaired } = parsePreferences('{"version":1,"units":"imperial","welcomeDismissed":"1"}');
    expect(preferences).toEqual({ version: 1, welcomeDismissed: false, units: 'imperial', outlinePreset: null });
    expect(repaired).toBe(true);
  });

  it('AC5 — an unknown key is dropped without marking the document repaired', () => {
    const { preferences, repaired } = parsePreferences('{"version":1,"units":"imperial","theme":"dark"}');
    expect(preferences).toEqual({ version: 1, welcomeDismissed: false, units: 'imperial', outlinePreset: null });
    expect('theme' in preferences).toBe(false);
    expect(repaired).toBe(false);
  });

  it('AC6 — a newer version gates the whole document back to the defaults', () => {
    expect(parsePreferences('{"version":2,"units":"imperial"}')).toEqual({
      preferences: DEFAULT_PREFERENCES,
      repaired: true,
    });
  });

  it('serialises in canonical form: version first, no whitespace', () => {
    expect(serializePreferences({ version: 1, welcomeDismissed: true, units: 'imperial', outlinePreset: null }))
      .toBe('{"version":1,"welcomeDismissed":true,"units":"imperial"}');
    // Round-trips without repair, so bytes written by the store read back clean.
    const text = serializePreferences(DEFAULT_PREFERENCES);
    expect(parsePreferences(text)).toEqual({ preferences: DEFAULT_PREFERENCES, repaired: false });
  });
});

describe('legacy welcomeDismissed migration', () => {
  it('AC7 — a legacy flag keeps the welcome closed and folds into the first write', () => {
    const storage = new FakeStorage();
    storage.setItem('welcomeDismissed', '1');
    const store = createPreferencesStore(storage);
    expect(store.getPreferences().welcomeDismissed).toBe(true);
    // Reading the legacy key must not write or clean up.
    expect(storage.keys()).toEqual(['welcomeDismissed']);

    store.setPreference('units', 'imperial');
    expect(storage.keys()).toEqual([PREFERENCES_KEY]);
    expect(stored(storage)).toEqual({ version: 1, welcomeDismissed: true, units: 'imperial', outlinePreset: null });
  });

  it('an object without the flag also folds in the legacy value', () => {
    const storage = new FakeStorage();
    storage.setItem('welcomeDismissed', '1');
    storage.setItem(PREFERENCES_KEY, '{"version":1,"units":"imperial"}');
    const store = createPreferencesStore(storage);
    expect(store.getPreferences()).toEqual({ version: 1, welcomeDismissed: true, units: 'imperial', outlinePreset: null });
    store.setPreference('units', 'metric');
    expect(storage.keys()).toEqual([PREFERENCES_KEY]);
    expect(stored(storage).welcomeDismissed).toBe(true);
  });

  it('an explicit false in the object wins over the legacy flag', () => {
    const storage = new FakeStorage();
    storage.setItem('welcomeDismissed', '1');
    storage.setItem(PREFERENCES_KEY, '{"version":1,"welcomeDismissed":false,"units":"metric"}');
    expect(createPreferencesStore(storage).getPreferences().welcomeDismissed).toBe(false);
  });

  it('a mistyped flag in the object is defaulted and the legacy value decides', () => {
    const storage = new FakeStorage();
    storage.setItem('welcomeDismissed', '1');
    storage.setItem(PREFERENCES_KEY, '{"version":1,"welcomeDismissed":"yes","units":"metric"}');
    expect(createPreferencesStore(storage).getPreferences().welcomeDismissed).toBe(true);
  });
});

describe('preference writes', () => {
  it('AC8 — any sequence of writes leaves exactly one key', () => {
    const storage = new FakeStorage();
    storage.setItem('welcomeDismissed', '1');
    const store = createPreferencesStore(storage);
    store.setPreference('welcomeDismissed', true);
    store.setPreference('units', 'imperial');
    store.setPreference('units', 'metric');
    store.setPreference('welcomeDismissed', false);
    expect(storage.keys()).toEqual([PREFERENCES_KEY]);
    expect(stored(storage)).toEqual({ version: 1, welcomeDismissed: false, units: 'metric', outlinePreset: null });
  });

  it('AC10 — every subscriber hears each write once, and stops after unsubscribing', () => {
    const storage = new FakeStorage();
    const store = createPreferencesStore(storage);
    const first: Preferences[] = [];
    const second: Preferences[] = [];
    store.onPreferencesChange((preferences) => first.push(preferences));
    const unsubscribeSecond = store.onPreferencesChange((preferences) => second.push(preferences));

    store.setPreference('units', 'imperial');
    store.setPreference('welcomeDismissed', true);
    // The object handed over is the one now stored.
    expect(first).toEqual([
      { version: 1, welcomeDismissed: false, units: 'imperial', outlinePreset: null },
      { version: 1, welcomeDismissed: true, units: 'imperial', outlinePreset: null },
    ]);
    expect(second).toEqual(first);

    unsubscribeSecond();
    store.setPreference('units', 'metric');
    expect(first).toHaveLength(3);
    expect(second).toHaveLength(2);
    expect(first[2]).toEqual(stored(storage));
  });

  it('notifies after the write, so a listener can read the stored value back', () => {
    const storage = new FakeStorage();
    const store = createPreferencesStore(storage);
    let seen: Preferences | null = null;
    store.onPreferencesChange(() => {
      seen = store.getPreferences();
    });
    store.setPreference('units', 'imperial');
    expect(seen).toEqual({ version: 1, welcomeDismissed: false, units: 'imperial', outlinePreset: null });
  });
});

describe('blocked storage', () => {
  it('AC11 — a throwing adapter still reads defaults and accepts a write for the session', () => {
    const store = createPreferencesStore(blockedStorage);
    expect(store.getPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(() => store.setPreference('units', 'imperial')).not.toThrow();
    expect(store.getPreferences().units).toBe('imperial');
    expect(() => store.setPreference('welcomeDismissed', true)).not.toThrow();
    expect(store.getPreferences()).toEqual({ version: 1, welcomeDismissed: true, units: 'imperial', outlinePreset: null });
  });

  it('a blocked read after a successful write keeps the in-memory value', () => {
    const storage = new FakeStorage();
    const store = createPreferencesStore(storage);
    store.setPreference('units', 'imperial');
    storage.getItem = () => {
      throw new Error('blocked');
    };
    expect(store.getPreferences().units).toBe('imperial');
  });
});

describe('outline preset (spec 0026 AC12, store half)', () => {
  it('defaults to null on a fresh device, and a null preset writes no field', () => {
    const store = createPreferencesStore(new FakeStorage());
    expect(store.getPreferences().outlinePreset).toBeNull();
    // The canonical bytes of a document with no preset are the pre-0026 bytes.
    expect(serializePreferences(DEFAULT_PREFERENCES)).toBe('{"version":1,"welcomeDismissed":false,"units":"metric"}');
  });

  it('keeps width, colour, edges and material exactly, in one key', () => {
    const storage = new FakeStorage();
    createPreferencesStore(storage).setPreference('outlinePreset', { width: 0.45, color: '#e8e8e8', edges: 'both', material: 'White base' });
    expect(storage.keys()).toEqual([PREFERENCES_KEY]);
    expect(createPreferencesStore(storage).getPreferences().outlinePreset)
      .toEqual({ width: 0.45, color: '#e8e8e8', edges: 'both', material: 'White base' });
    // Clearing it goes back to the bytes of a document that never had one.
    const store = createPreferencesStore(storage);
    store.setPreference('outlinePreset', null);
    expect(storage.getItem(PREFERENCES_KEY)).toBe('{"version":1,"welcomeDismissed":false,"units":"metric"}');
  });

  it('a mistyped preset costs that field only', () => {
    for (const bad of ['"thin"', '{"width":0,"color":"#ffffff","edges":"outer"}', '{"width":0.4,"color":"white","edges":"outer"}', '{"width":0.4,"color":"#ffffff","edges":"middle"}', '{"width":0.4,"color":"#ffffff","edges":"outer","material":3}']) {
      const { preferences, repaired } = parsePreferences(`{"version":1,"units":"imperial","outlinePreset":${bad}}`);
      expect(preferences).toEqual({ version: 1, welcomeDismissed: false, units: 'imperial', outlinePreset: null });
      expect(repaired).toBe(true);
    }
  });

  it('drops unknown keys inside the preset', () => {
    const { preferences, repaired } = parsePreferences('{"version":1,"outlinePreset":{"width":0.4,"color":"#ffffff","edges":"outer","dash":true}}');
    expect(preferences.outlinePreset).toEqual({ width: 0.4, color: '#ffffff', edges: 'outer' });
    expect(repaired).toBe(false);
  });
});
