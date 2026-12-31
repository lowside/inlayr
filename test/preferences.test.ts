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
      ...DEFAULT_PREFERENCES,
      units: 'imperial',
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
    expect(preferences).toEqual({ ...DEFAULT_PREFERENCES, units: 'imperial' });
    expect(repaired).toBe(true);
  });

  it('AC5 — an unknown key is dropped without marking the document repaired', () => {
    const { preferences, repaired } = parsePreferences('{"version":1,"units":"imperial","theme":"dark"}');
    expect(preferences).toEqual({ ...DEFAULT_PREFERENCES, units: 'imperial' });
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
    expect(serializePreferences({ ...DEFAULT_PREFERENCES, welcomeDismissed: true, units: 'imperial' }))
      .toBe('{"version":1,"welcomeDismissed":true,"units":"imperial","sourceColor":"#aab5c4"}');
    // Both presets, when set, follow the fixed fields in a fixed order.
    expect(serializePreferences({
      ...DEFAULT_PREFERENCES, welcomeDismissed: true, units: 'metric',
      outlinePreset: { width: 0.4, color: '#000000', edges: 'outer' },
      underprintPreset: [{ thickness: 0.4, color: '#ffffff' }],
    })).toBe('{"version":1,"welcomeDismissed":true,"units":"metric","sourceColor":"#aab5c4","outlinePreset":{"width":0.4,"color":"#000000","edges":"outer"},"underprintPreset":[{"thickness":0.4,"color":"#ffffff"}]}');
    // Round-trips without repair, so bytes written by the store read back clean.
    const text = serializePreferences(DEFAULT_PREFERENCES);
    expect(parsePreferences(text)).toEqual({ preferences: DEFAULT_PREFERENCES, repaired: false });
  });
});

describe('model colour preference', () => {
  it('normalises valid colours and repairs invalid fields independently', () => {
    expect(parsePreferences('{"version":1,"sourceColor":"#1A2B3C"}').preferences.sourceColor).toBe('#1a2b3c');
    expect(parsePreferences('{"version":1}').repaired).toBe(false);
    for (const sourceColor of ['grey', '#abc', 42, null]) {
      const result = parsePreferences(JSON.stringify({ version: 1, units: 'imperial', sourceColor }));
      expect(result.repaired).toBe(true);
      expect(result.preferences).toMatchObject({ sourceColor: '#aab5c4', units: 'imperial' });
    }
  });
});

describe('printer layer preferences', () => {
  it.each([0, -1, '0.2'])('repairs an invalid height %s without losing other settings', (height) => {
    const { preferences, repaired } = parsePreferences(JSON.stringify({
      version: 1, units: 'imperial', depthForm: 'printer-layers', layerHeight: height,
    }));
    expect(repaired).toBe(true);
    expect(preferences).toMatchObject({ units: 'imperial', depthForm: 'printer-layers', layerHeight: 0.2 });
  });

  it('persists both settings in the existing document', () => {
    const storage = new FakeStorage();
    const store = createPreferencesStore(storage);
    store.setPreference('depthForm', 'printer-layers');
    store.setPreference('layerHeight', 0.1);
    expect(storage.keys()).toEqual([PREFERENCES_KEY]);
    expect(createPreferencesStore(storage).getPreferences()).toMatchObject({ depthForm: 'printer-layers', layerHeight: 0.1 });
  });
});

describe('thin-floor minimum (spec 0037)', () => {
  it('A6 — 0.4 mm unless written; a written value, zero included, survives a new store', () => {
    const storage = new FakeStorage();
    expect(createPreferencesStore(storage).getPreferences().minFloor).toBe(0.4);
    for (const minFloor of [0.2, 0]) {
      createPreferencesStore(storage).setPreference('minFloor', minFloor);
      expect(createPreferencesStore(storage).getPreferences().minFloor).toBe(minFloor);
    }
  });

  it('a document from before the field loads unrepaired, and keeps its bytes', () => {
    const raw = '{"version":1,"welcomeDismissed":true,"units":"imperial","sourceColor":"#aab5c4"}';
    const { preferences, repaired } = parsePreferences(raw);
    expect(preferences.minFloor).toBe(0.4);
    expect(repaired).toBe(false);
    expect(serializePreferences(preferences)).toBe(raw);
  });

  it('A11 — a minimum that would read 0.00 is 0, so what shows is what applies', () => {
    for (const [minFloor, expected] of [[0.004, 0], [0.005, 0.005]] as const) {
      for (const storage of [new FakeStorage(), blockedStorage]) {
        const store = createPreferencesStore(storage);
        store.setPreference('minFloor', minFloor);
        expect(store.getPreferences().minFloor).toBe(expected);
      }
    }
    const { preferences, repaired } = parsePreferences('{"version":1,"minFloor":0.002}');
    expect(preferences.minFloor).toBe(0);
    expect(repaired).toBe(false);
  });

  it.each([-0.1, '0.2', null])('repairs an invalid minimum %s without losing other settings', (minFloor) => {
    const { preferences, repaired } = parsePreferences(JSON.stringify({ version: 1, units: 'imperial', minFloor }));
    expect(repaired).toBe(true);
    expect(preferences).toMatchObject({ units: 'imperial', minFloor: 0.4 });
  });
});

describe('underprint preset (spec 0025 AC12)', () => {
  const preset = [
    { thickness: 0.4, color: '#ffffff', material: 'White base' },
    { thickness: 0.2, color: '#e8e8e8' },
  ];

  it('is [] on a fresh device, and a v1 document from before the field loads with []', () => {
    expect(createPreferencesStore(new FakeStorage()).getPreferences().underprintPreset).toEqual([]);
    const { preferences, repaired } = parsePreferences('{"version":1,"welcomeDismissed":true,"units":"metric"}');
    expect(preferences.underprintPreset).toEqual([]);
    expect(repaired).toBe(false);
  });

  it('round-trips through one key, layer order and fields exact', () => {
    const storage = new FakeStorage();
    createPreferencesStore(storage).setPreference('underprintPreset', preset);
    expect(storage.keys()).toEqual([PREFERENCES_KEY]);
    expect(createPreferencesStore(storage).getPreferences().underprintPreset).toEqual(preset);
    const { repaired } = parsePreferences(storage.getItem(PREFERENCES_KEY));
    expect(repaired).toBe(false);
  });

  it('a malformed preset costs that field only and marks the document repaired', () => {
    for (const bad of [
      '{}',
      '"white"',
      '[{"thickness":0,"color":"#ffffff"}]',
      '[{"thickness":-0.1,"color":"#ffffff"}]',
      '[{"thickness":"0.4","color":"#ffffff"}]',
      '[{"thickness":0.4,"color":"white"}]',
      '[{"thickness":0.4,"color":"#ffffff","material":3}]',
      '[null]',
      // More layers than a group may carry is not a preset a card could apply.
      '[{"thickness":0.4,"color":"#ffffff"},{"thickness":0.4,"color":"#ffffff"},{"thickness":0.4,"color":"#ffffff"}]',
    ]) {
      const { preferences, repaired } = parsePreferences(`{"version":1,"units":"imperial","underprintPreset":${bad}}`);
      expect(preferences.underprintPreset).toEqual([]);
      expect(preferences.units).toBe('imperial');
      expect(repaired).toBe(true);
    }
  });

  it('drops unknown layer keys and an empty material without marking repair', () => {
    const { preferences, repaired } = parsePreferences(
      '{"version":1,"underprintPreset":[{"thickness":0.4,"color":"#FFFFFF","material":"","glow":true}]}',
    );
    expect(preferences.underprintPreset).toEqual([{ thickness: 0.4, color: '#FFFFFF' }]);
    expect(repaired).toBe(false);
  });

  it('hands out copies: mutating a read or the written array never reaches the store', () => {
    const storage = new FakeStorage();
    const store = createPreferencesStore(storage);
    const written = preset.map((layer) => ({ ...layer }));
    store.setPreference('underprintPreset', written);
    written[0].thickness = 9;
    const read = store.getPreferences();
    read.underprintPreset[0].color = '#000000';
    read.underprintPreset.push({ thickness: 1, color: '#123456' });
    expect(store.getPreferences().underprintPreset).toEqual(preset);
    // The outline preset is copied the same way.
    store.setPreference('outlinePreset', { width: 0.4, color: '#000000', edges: 'outer' });
    store.getPreferences().outlinePreset!.width = 9;
    expect(store.getPreferences().outlinePreset).toEqual({ width: 0.4, color: '#000000', edges: 'outer' });
    expect(store.getPreferences().underprintPreset).toEqual(preset);
    // The frozen defaults are never handed out either.
    const fresh = createPreferencesStore(new FakeStorage()).getPreferences();
    fresh.underprintPreset.push({ thickness: 1, color: '#123456' });
    expect(DEFAULT_PREFERENCES.underprintPreset).toEqual([]);
  });

  it('notifies subscribers with the stored preset', () => {
    const store = createPreferencesStore(new FakeStorage());
    const seen: Preferences[] = [];
    store.onPreferencesChange((preferences) => seen.push(preferences));
    store.setPreference('underprintPreset', preset);
    expect(seen.map((preferences) => preferences.underprintPreset)).toEqual([preset]);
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
    expect(stored(storage)).toEqual({ ...DEFAULT_PREFERENCES, welcomeDismissed: true, units: 'imperial' });
  });

  it('an object without the flag also folds in the legacy value', () => {
    const storage = new FakeStorage();
    storage.setItem('welcomeDismissed', '1');
    storage.setItem(PREFERENCES_KEY, '{"version":1,"units":"imperial"}');
    const store = createPreferencesStore(storage);
    expect(store.getPreferences()).toEqual({ ...DEFAULT_PREFERENCES, welcomeDismissed: true, units: 'imperial' });
    store.setPreference('units', 'metric');
    expect(storage.keys()).toEqual([PREFERENCES_KEY]);
    expect(stored(storage).welcomeDismissed).toBe(true);
  });

  it('an explicit false in the object wins over the legacy flag', () => {
    const storage = new FakeStorage();
    storage.setItem('welcomeDismissed', '1');
    storage.setItem(PREFERENCES_KEY, '{"version":1,"welcomeDismissed":false,"units":"metric","sourceColor":"#aab5c4"}');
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
    expect(stored(storage)).toEqual({ ...DEFAULT_PREFERENCES });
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
      { ...DEFAULT_PREFERENCES, units: 'imperial' },
      { ...DEFAULT_PREFERENCES, welcomeDismissed: true, units: 'imperial' },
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
    expect(seen).toEqual({ ...DEFAULT_PREFERENCES, units: 'imperial' });
  });
});

describe('blocked storage', () => {
  it('AC11 — a throwing adapter still reads defaults and accepts a write for the session', () => {
    const store = createPreferencesStore(blockedStorage);
    expect(store.getPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(() => store.setPreference('units', 'imperial')).not.toThrow();
    expect(store.getPreferences().units).toBe('imperial');
    expect(() => store.setPreference('welcomeDismissed', true)).not.toThrow();
    expect(store.getPreferences()).toEqual({ ...DEFAULT_PREFERENCES, welcomeDismissed: true, units: 'imperial' });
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
    // An absent preset adds no outline field.
    expect(serializePreferences(DEFAULT_PREFERENCES)).toBe('{"version":1,"welcomeDismissed":false,"units":"metric","sourceColor":"#aab5c4"}');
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
    expect(storage.getItem(PREFERENCES_KEY)).toBe('{"version":1,"welcomeDismissed":false,"units":"metric","sourceColor":"#aab5c4"}');
  });

  it('a mistyped preset costs that field only', () => {
    for (const bad of ['"thin"', '{"width":0,"color":"#ffffff","edges":"outer"}', '{"width":0.4,"color":"white","edges":"outer"}', '{"width":0.4,"color":"#ffffff","edges":"middle"}', '{"width":0.4,"color":"#ffffff","edges":"outer","material":3}']) {
      const { preferences, repaired } = parsePreferences(`{"version":1,"units":"imperial","outlinePreset":${bad}}`);
      expect(preferences).toEqual({ ...DEFAULT_PREFERENCES, units: 'imperial' });
      expect(repaired).toBe(true);
    }
  });

  it('drops unknown keys inside the preset', () => {
    const { preferences, repaired } = parsePreferences('{"version":1,"outlinePreset":{"width":0.4,"color":"#ffffff","edges":"outer","dash":true}}');
    expect(preferences.outlinePreset).toEqual({ width: 0.4, color: '#ffffff', edges: 'outer' });
    expect(repaired).toBe(false);
  });
});
