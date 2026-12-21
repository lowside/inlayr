import { describe, expect, it } from 'vitest';
import {
  AUTOSAVE_OFF, DRAFT_DEBOUNCE_MS, MAX_DRAFTS, createAutosave, inspectDraft, isDraft, jobKey, pickDraft,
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

  it('offers the newest draft, whichever tab wrote it', () => {
    const draft = (key: string, savedAt: number): Draft => ({
      key, version: 7, modelHash: 'h', savedAt, projectName: null, bytes: '{}',
    });
    expect(pickDraft([draft('a', 10), draft('b', 30), draft('c', 20)])!.key).toBe('b');
    expect(pickDraft([draft('a', 10)])!.key).toBe('a');
    expect(pickDraft([])).toBeNull();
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
