import { describe, expect, it } from 'vitest';
import {
  AUTOSAVE_OFF, DRAFT_DEBOUNCE_MS, MAX_DRAFTS, RECOVERY_STORE, createAutosave, createDraftStore, findOffer,
  inspectDraft, isDraft, jobKey,
} from '../src/app/recovery';
import type { AutosaveTimers, Draft, DraftStore, DraftSource } from '../src/app/recovery';

/** A store the test reads after the app writes through it. */
function fakeStore(failOnPut = false): DraftStore & { records: Map<string, Draft> } {
  const records = new Map<string, Draft>();
  return {
    records,
    list: () => Promise.resolve([...records.values()]),
    put: async (draft) => {
      if (failOnPut) throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
      records.set(draft.key, draft);
    },
    delete: async (key) => { records.delete(key); },
  };
}

/**
 * A store that accepts writes and refuses deletes — the one shape a real browser
 * can take (a blocked or failing cleanup) that a plain `fakeStore` cannot model.
 *
 * It is a real `IDBFactory` from `createDraftStore`'s point of view: the same
 * open → transaction → objectStore → request choreography, resolved in a microtask
 * so the store's listeners are attached before the outcome fires.
 */
function refusingDeletes(): { factory: IDBFactory; records: Map<string, Draft> } {
  const records = new Map<string, Draft>();
  const database = {
    objectStoreNames: { contains: (name: string) => name === RECOVERY_STORE },
    transaction: () => {
      const transaction: Record<string, unknown> = {
        error: null,
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => objectStore,
      };
      const abort = (): void => {
        transaction.error = new Error('The delete was refused');
        queueMicrotask(() => (transaction.onerror as (() => void) | null)?.());
      };
      const objectStore = {
        getAll: () => {
          queueMicrotask(() => (transaction.oncomplete as (() => void) | null)?.());
          return { result: [...records.values()] };
        },
        put: (draft: Draft) => {
          records.set(draft.key, draft);
          queueMicrotask(() => (transaction.oncomplete as (() => void) | null)?.());
          return { result: draft.key };
        },
        // The defect: a write is accepted, its cleanup is not.
        delete: () => { abort(); return { result: undefined }; },
      };
      return transaction;
    },
  };
  return {
    records,
    factory: {
      open: () => {
        const request = { result: database, onupgradeneeded: null, onsuccess: null, onerror: null };
        queueMicrotask(() => {
          (request.onupgradeneeded as (() => void) | null)?.();
          (request.onsuccess as (() => void) | null)?.();
        });
        return request;
      },
    } as unknown as IDBFactory,
  };
}

/** A clock whose timers fire only when the test advances it. */
function fakeClock(): { timers: AutosaveTimers; advance(ms: number): void; pending(): number } {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  return {
    timers: {
      set(callback, delay) {
        const handle = next++;
        timers.set(handle, { at: now + delay, callback });
        return handle;
      },
      clear(handle) { timers.delete(handle); },
      now: () => now,
    },
    advance(ms) {
      for (const [handle, timer] of [...timers]) {
        if (timer.at > now + ms) continue;
        timers.delete(handle);
        timer.callback();
      }
      now += ms;
    },
    pending: () => timers.size,
  };
}

const source = (over: Partial<DraftSource> = {}): DraftSource => ({
  key: jobKey('abc', 'scales'), version: 7, modelHash: 'abc', projectName: null, bytes: '{"version":7}\n', ...over,
});

/** The debounce callback is synchronous; the write it starts is what to await. */
async function fire(clock: ReturnType<typeof fakeClock>, autosave: ReturnType<typeof createAutosave>): Promise<void> {
  clock.advance(DRAFT_DEBOUNCE_MS);
  await autosave.settled();
}

describe('recovery drafts', () => {
  it('writes one record for a burst of edits, shaped as the store expects', async () => {
    const store = fakeStore();
    const clock = fakeClock();
    const autosave = createAutosave({ store, onDisabled: () => {}, timers: clock.timers });
    for (let i = 0; i < 5; i++) autosave.schedule(() => Promise.resolve(source()));
    expect(clock.pending()).toBe(1);
    clock.advance(DRAFT_DEBOUNCE_MS - 1);
    expect(store.records.size).toBe(0);
    await fire(clock, autosave);
    expect([...store.records.values()]).toEqual([{
      key: 'abc\u0000scales', version: 7, modelHash: 'abc', projectName: null,
      bytes: '{"version":7}\n', savedAt: clock.timers.now(),
    }]);
  });

  it('reads live state when the timer fires, not when it was scheduled', async () => {
    const store = fakeStore();
    const clock = fakeClock();
    const autosave = createAutosave({ store, onDisabled: () => {}, timers: clock.timers });
    let latest = source({ bytes: 'first' });
    autosave.schedule(() => Promise.resolve(latest));
    latest = source({ bytes: 'second' });
    await fire(clock, autosave);
    expect(store.records.get('abc\u0000scales')!.bytes).toBe('second');
  });

  it('deletes the draft once there is nothing worth recovering', async () => {
    const store = fakeStore();
    const clock = fakeClock();
    const autosave = createAutosave({ store, onDisabled: () => {}, timers: clock.timers });
    autosave.schedule(() => Promise.resolve(source()));
    await fire(clock, autosave);
    expect(store.records.size).toBe(1);
    autosave.schedule(() => Promise.resolve(null));
    await fire(clock, autosave);
    expect(store.records.size).toBe(0);
  });

  it('keeps at most the newest few jobs, so the store cannot grow', async () => {
    const store = fakeStore();
    const clock = fakeClock();
    const autosave = createAutosave({ store, onDisabled: () => {}, timers: clock.timers });
    for (let i = 0; i <= MAX_DRAFTS; i++) {
      autosave.schedule(() => Promise.resolve(source({ key: `job-${i}` })));
      await fire(clock, autosave);
    }
    expect(store.records.size).toBe(MAX_DRAFTS);
    expect(store.records.has('job-0')).toBe(false);
    expect(store.records.has(`job-${MAX_DRAFTS}`)).toBe(true);
  });

  it('keeps the draft and autosave when only the cleanup delete fails', async () => {
    const { factory, records } = refusingDeletes();
    const store = createDraftStore(factory);
    // Three older jobs are already stored, so the next write must prune one.
    for (let i = 0; i < MAX_DRAFTS; i++) {
      records.set(`old-${i}`, { key: `old-${i}`, version: 7, modelHash: 'h', savedAt: i, projectName: null, bytes: '{}' });
    }
    const clock = fakeClock();
    const notices: string[] = [];
    const autosave = createAutosave({ store, onDisabled: (message) => notices.push(message), timers: clock.timers });
    autosave.schedule(() => Promise.resolve(source()));
    await fire(clock, autosave);

    // The put succeeded, so the write succeeded: a refused prune is housekeeping.
    expect(records.has('abc\u0000scales')).toBe(true);
    expect(autosave.disabled).toBe(false);
    expect(notices).toEqual([]);
    // Autosave keeps working: the next edit writes again.
    autosave.schedule(() => Promise.resolve(source({ bytes: '{"version":7,"later":true}\n' })));
    expect(clock.pending()).toBe(1);
    await fire(clock, autosave);
    expect(records.get('abc\u0000scales')!.bytes).toContain('"later":true');
    expect(notices).toEqual([]);
  });

  it('offers the next-newest draft when a corrupt record cannot be deleted', async () => {
    const { factory, records } = refusingDeletes();
    const store = createDraftStore(factory);
    const valid: Draft = {
      key: 'good', version: 7, modelHash: 'h', savedAt: 10, projectName: 'scales',
      bytes: JSON.stringify({ version: 7, model: { sha256: 'h' }, faces: [] }),
    };
    records.set('good', valid);
    // Newer, but damaged — and the browser will not let the app remove it.
    records.set('broken', { key: 'broken', version: 7, modelHash: 'h', savedAt: 20, projectName: null, bytes: '{"version":7,' });

    const offer = await findOffer(store, 7);
    // The good draft is still offered; the corrupt one stays, since deleting failed.
    expect(offer).toEqual({ draft: valid, usable: true });
    expect(records.has('broken')).toBe(true);
    expect(records.has('good')).toBe(true);
  });

  it('disables autosave on a quota failure, says so once, and leaves later edits alone', async () => {
    const store = fakeStore(true);
    const clock = fakeClock();
    const notices: string[] = [];
    const autosave = createAutosave({ store, onDisabled: (message) => notices.push(message), timers: clock.timers });
    autosave.schedule(() => Promise.resolve(source()));
    await fire(clock, autosave);
    expect(autosave.disabled).toBe(true);
    expect(notices).toEqual([AUTOSAVE_OFF]);
    autosave.schedule(() => Promise.resolve(source({ bytes: 'later' })));
    expect(clock.pending()).toBe(0);
    await autosave.flush();
    expect(notices).toHaveLength(1);
  });

  it('writes again when an edit lands while a write is in flight', async () => {
    const store = fakeStore();
    const clock = fakeClock();
    const autosave = createAutosave({ store, onDisabled: () => {}, timers: clock.timers });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    autosave.schedule(async () => { await gate; return source({ bytes: 'slow' }); });
    clock.advance(DRAFT_DEBOUNCE_MS);
    autosave.schedule(() => Promise.resolve(source({ bytes: 'newer' })));
    release();
    await autosave.settled();
    // The newer edit's own debounce is still armed, and the record is not stale.
    expect(clock.pending()).toBe(1);
    await fire(clock, autosave);
    expect(store.records.get('abc\u0000scales')!.bytes).toBe('newer');
  });

  it('forgets a restored draft on replacement before its first debounce, without deleting another job', async () => {
    const store = fakeStore();
    const clock = fakeClock();
    const autosave = createAutosave({ store, onDisabled: () => {}, timers: clock.timers });
    await store.put({ ...source(), savedAt: 10 });
    await store.put({ ...source({ key: 'other' }), savedAt: 5 });
    autosave.replace(source().key);
    autosave.schedule(async () => source());
    autosave.replace();
    autosave.schedule(async () => source({ key: 'new' }));
    await fire(clock, autosave);
    expect([...store.records.keys()]).toEqual(['other', 'new']);
  });

  it('does not publish a pending snapshot after saving, even if the next edit re-arms autosave', async () => {
    const store = fakeStore();
    const clock = fakeClock();
    const autosave = createAutosave({ store, onDisabled: () => {}, timers: clock.timers });
    let release!: (value: DraftSource) => void;
    const pending = new Promise<DraftSource>((resolve) => { release = resolve; });
    autosave.schedule(() => pending);
    const writing = autosave.flush();
    await Promise.resolve();
    await autosave.discard(source().key);
    autosave.schedule(async () => source({ bytes: 'new edit' }));
    release(source({ bytes: 'before save' }));
    await writing;
    expect(store.records.has(source().key)).toBe(false);
    await fire(clock, autosave);
    expect(store.records.get(source().key)?.bytes).toBe('new edit');
  });

  it('never resurrects a draft discarded while its write was under way', async () => {
    const store = fakeStore();
    const clock = fakeClock();
    const autosave = createAutosave({ store, onDisabled: () => {}, timers: clock.timers });
    autosave.schedule(() => Promise.resolve(source()));
    await fire(clock, autosave);
    expect(store.records.size).toBe(1);
    await autosave.discard('abc\u0000scales');
    expect(store.records.size).toBe(0);
    // A write armed before the discard must not put the draft back.
    let release!: (value: DraftSource) => void;
    const held = new Promise<DraftSource>((resolve) => { release = resolve; });
    autosave.schedule(() => held);
    clock.advance(DRAFT_DEBOUNCE_MS);
    await autosave.discard('abc\u0000scales');
    release(source());
    await autosave.settled();
    await autosave.settled();
    expect(store.records.size).toBe(0);
    // A later edit is a new draft, and storing it is allowed again.
    autosave.schedule(() => Promise.resolve(source({ bytes: 'later' })));
    await fire(clock, autosave);
    expect(store.records.get('abc\u0000scales')!.bytes).toBe('later');
  });
});

describe('draft records', () => {
  it('refuses a truncated or hand-edited record', () => {
    const valid = { key: 'k', version: 7, modelHash: 'h', savedAt: 1, projectName: null, bytes: '{}' };
    expect(isDraft(valid)).toBe(true);
    for (const broken of [
      null, undefined, 0, '', '{}', [], {},
      { ...valid, bytes: '' },
      { ...valid, key: '' },
      { ...valid, modelHash: undefined },
      { ...valid, version: '7' },
      { ...valid, savedAt: Number.NaN },
    ]) {
      expect(isDraft(broken), JSON.stringify(broken)).toBe(false);
    }
  });

  it('offers the newest draft, whichever tab wrote it', async () => {
    const store = fakeStore();
    const draft = (key: string, savedAt: number): Draft => ({
      key, version: 7, modelHash: 'h', savedAt, projectName: null,
      bytes: JSON.stringify({ version: 7, model: { sha256: 'h' } }),
    });
    for (const one of [draft('a', 10), draft('b', 30), draft('c', 20)]) store.records.set(one.key, one);
    expect((await findOffer(store, 7))!.draft.key).toBe('b');
    store.records.clear();
    store.records.set('a', draft('a', 10));
    expect((await findOffer(store, 7))!.draft.key).toBe('a');
    store.records.clear();
    expect(await findOffer(store, 7)).toBeNull();
  });

  it('skips a damaged record to reach a good one behind it', async () => {
    const store = fakeStore();
    const good: Draft = {
      key: 'good', version: 7, modelHash: 'h', savedAt: 5, projectName: 'scales',
      bytes: JSON.stringify({ version: 7, model: { sha256: 'h' } }),
    };
    store.records.set('good', good);
    store.records.set('broken', { key: 'broken', version: 7, modelHash: 'h', savedAt: 9, projectName: null, bytes: '{"version":7,' });
    // A deleting store still removes the damaged record, as spec 0040 requires.
    expect(await findOffer(store, 7)).toEqual({ draft: good, usable: true });
    expect(store.records.has('broken')).toBe(false);
  });

  it('separates a damaged record from one a later build wrote', () => {
    const bytes = (version: number) => JSON.stringify({ version, model: { sha256: 'h' } });
    const draft = (over: Partial<Draft> = {}): Draft => ({
      key: 'k', version: 7, modelHash: 'h', savedAt: 1, projectName: null, bytes: bytes(7), ...over,
    });
    expect(inspectDraft(draft(), 7)).toEqual({ usable: true });
    // An older draft is usable: it migrates exactly as a file would.
    expect(inspectDraft(draft({ version: 6, bytes: bytes(6) }), 7)).toEqual({ usable: true });
    // A later build's draft is intact; it is refused, not deleted.
    expect(inspectDraft(draft({ version: 8, bytes: bytes(8) }), 7)).toEqual({ usable: false, reason: 'newer' });
    for (const broken of [
      { ...draft(), bytes: '{"version":7,' },
      draft({ bytes: bytes(6) }),
      draft({ modelHash: 'other' }),
      { ...draft(), savedAt: undefined },
    ]) {
      expect(inspectDraft(broken, 7), JSON.stringify(broken)).toEqual({ usable: false, reason: 'corrupt' });
    }
  });

  it('keys a draft by the job, never by the tab', () => {
    expect(jobKey('abc', 'scales')).toBe('abc\u0000scales');
    // Two tabs on the same job write one record; two jobs never collide.
    expect(jobKey('abc', 'scales')).toBe(jobKey('abc', 'scales'));
    expect(jobKey('abc', 'scales')).not.toBe(jobKey('abc', 'ruby'));
    expect(jobKey('abc', 'scales')).not.toBe(jobKey('def', 'scales'));
  });
});
