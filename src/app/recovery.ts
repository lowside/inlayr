/**
 * Recovery drafts (spec 0040).
 *
 * While a job has unsaved work, the app keeps the exact bytes a Save would have
 * written in IndexedDB after a pause. Closing can interrupt the write. A draft
 * is never opened on its own: the strip beside the project controls offers
 * Restore or Discard, and both are an explicit click. Nothing here uses the
 * network, and nothing here reads project files.
 */

export const RECOVERY_DB = 'inlayr-recovery';
export const RECOVERY_STORE = 'drafts';
/** A change is written once editing pauses this long. */
export const DRAFT_DEBOUNCE_MS = 800;
/** Retention: at most this many jobs keep a draft, so the store cannot grow. */
export const MAX_DRAFTS = 3;
export const AUTOSAVE_OFF = 'Autosave is off: this browser refused to store a recovery draft. Save project… still works.';

/**
 * One draft. The record key *is* the job key, so writing the same job again
 * replaces its draft instead of adding another, and the key does not name a tab.
 */
export interface Draft {
  /** Tab-independent job identity: the model's hash plus the name a save would use. */
  key: string;
  /** `PROJECT_VERSION` of `bytes`; an older one opens through the normal migration. */
  version: number;
  /** SHA-256 of the model, as recorded inside `bytes`; a mismatch is refused. */
  modelHash: string;
  /** When the write happened, epoch ms. */
  savedAt: number;
  /** The project name the draft would be saved under; null when it came from a bare model. */
  projectName: string | null;
  /** Exactly the text `serialize()` produced, so a draft opens as a file would. */
  bytes: string;
}

/** What a tab hands the autosave: a draft without the timestamp it stamps on write. */
export type DraftSource = Omit<Draft, 'savedAt'>;

export interface DraftStore {
  list(): Promise<Draft[]>;
  put(draft: Draft): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Runtime shape of a stored record; a truncated or hand-edited one is not a draft. */
export function isDraft(value: unknown): value is Draft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as Partial<Draft>;
  return typeof draft.key === 'string' && draft.key !== ''
    && typeof draft.bytes === 'string' && draft.bytes !== ''
    && typeof draft.modelHash === 'string'
    && (draft.projectName === null || typeof draft.projectName === 'string')
    && typeof draft.version === 'number' && Number.isFinite(draft.version)
    && typeof draft.savedAt === 'number' && Number.isFinite(draft.savedAt);
}

/**
 * The key a draft is stored under: the model's hash and the name a save would use.
 * Deliberately holds no tab identity, so one job has one draft however many tabs
 * have it open, and two different jobs never share a record.
 */
export function jobKey(modelHash: string, stem: string): string {
  return `${modelHash}\u0000${stem}`;
}

export interface Autosave {
  /** True once a write failed: drafts stop, and the app says so once. */
  disabled: boolean;
  /**
   * Re-arms the debounce. `read` runs when the write that uses it starts, so it
   * sees live state; it must resolve `null` for "nothing worth recovering" and
   * must not throw (a read failure is the app's to report, not a storage failure).
   */
  schedule(read: () => Promise<DraftSource | null>): void;
  /** Writes now, cancelling the timer. Resolves when that write is done. */
  flush(): Promise<void>;
  /** Resolves when the write already in flight is done; starts none. */
  settled(): Promise<void>;
  /** End the previous job and track the restored record before its first edit. */
  replace(restoredKey?: string): void;
  /** Delete the offered or just-saved draft and cancel pending writes. */
  discard(key: string): Promise<void>;
}

/** Injected so a test drives the debounce without fake timers. */
export interface AutosaveTimers {
  set(callback: () => void, delay: number): number;
  clear(handle: number): void;
  now(): number;
}

/** `lib` is ES2022 here, so `Promise.withResolvers` is not available. */
function opened(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(RECOVERY_DB, 1);
    } catch (err) {
      reject(err);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RECOVERY_STORE)) db.createObjectStore(RECOVERY_STORE, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the recovery database'));
  });
}

/**
 * The real store. A quota failure surfaces as a rejected `put`, which is how the
 * autosave learns to stop; a blocked or broken database surfaces the same way and
 * costs only the draft.
 */
export function createDraftStore(factory: IDBFactory): DraftStore {
  let opening: Promise<IDBDatabase> | null = null;

  const database = (): Promise<IDBDatabase> => {
    if (!opening) opening = opened(factory);
    return opening;
  };

  async function run<T>(mode: IDBTransactionMode, make: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await database();
    const transaction = db.transaction(RECOVERY_STORE, mode);
    const request = make(transaction.objectStore(RECOVERY_STORE));
    // Wait for the transaction, not the request: a quota failure aborts the whole
    // transaction, and only that carries the error the user cares about.
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Recovery storage failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Recovery storage was aborted'));
    });
    return request.result;
  }

  return {
    list: () => run('readonly', (store) => store.getAll() as IDBRequest<Draft[]>),
    put: async (draft) => { await run('readwrite', (store) => store.put(draft)); },
    delete: async (key) => { await run('readwrite', (store) => store.delete(key)); },
  };
}

/**
 * Whether this browser already holds the recovery database. Read before opening,
 * because `open` creates an empty database and a visitor who never edits anything
 * should leave no storage behind at all (spec 0021).
 */
export async function recoveryExists(factory: IDBFactory): Promise<boolean> {
  if (typeof factory.databases !== 'function') return true;
  try {
    return (await factory.databases()).some((entry) => entry.name === RECOVERY_DB);
  } catch {
    // A browser that refuses to list is assumed to have it; `open` then creates it.
    return true;
  }
}

/** A store the app can talk to when the browser refuses IndexedDB at all. */
function unavailableDrafts(): DraftStore {
  return {
    list: () => Promise.resolve([]),
    put: () => Promise.reject(new Error('IndexedDB is unavailable')),
    delete: () => Promise.reject(new Error('IndexedDB is unavailable')),
  };
}

/** The app's store. Constructing it touches no storage; the first use opens. */
export function openRecovery(): DraftStore {
  try {
    if (typeof indexedDB === 'undefined') return unavailableDrafts();
    return createDraftStore(indexedDB);
  } catch {
    return unavailableDrafts();
  }
}

/**
 * The record to offer on arrival, or null when there is nothing to offer.
 *
 * The newest wins, but a damaged record does not veto the ones behind it: it is
 * deleted when the browser permits, and either way the next-newest is considered.
 * That needs to be independent of the delete, because a store can accept writes
 * and refuse deletes — a failed cleanup must never leave a reload with no offer at
 * all while a valid draft is still stored. Delete failures are silent by design:
 * they change nothing the user can act on, and the record is corrupt regardless.
 */
export async function findOffer(
  store: DraftStore,
  currentVersion: number,
): Promise<{ draft: Draft; usable: boolean } | null> {
  const drafts = (await store.list())
    .filter(isDraft)
    .sort((a, b) => b.savedAt - a.savedAt);
  for (const draft of drafts) {
    const verdict = inspectDraft(draft, currentVersion);
    if (verdict.usable === false && verdict.reason === 'corrupt') {
      try {
        await store.delete(draft.key);
      } catch { /* best effort: keeping a corrupt record must not hide a good one */ }
      continue;
    }
    return { draft, usable: verdict.usable };
  }
  return null;
}

/**
 * Whether a stored record can be opened, and if not, why.
 *
 * `corrupt` means the record or the project it holds is damaged, or the record's
 * model hash disagrees with the project's own: the record is deleted, because
 * nothing can be recovered from it. `newer` means the draft is intact but was
 * written by a later build: it is kept, and refused with the same words a file
 * would get (spec 0003 AC3). Everything else opens through `parse`, which is what
 * migrates an older draft (spec 0003's version chain).
 */
export function inspectDraft(draft: unknown, currentVersion: number): { usable: true } | { usable: false; reason: 'corrupt' | 'newer' } {
  if (!isDraft(draft)) return { usable: false, reason: 'corrupt' };
  let stored: { version?: unknown; model?: { sha256?: unknown } };
  try {
    stored = JSON.parse(draft.bytes) as typeof stored;
  } catch {
    return { usable: false, reason: 'corrupt' };
  }
  if (stored.version !== draft.version || stored.model?.sha256 !== draft.modelHash) return { usable: false, reason: 'corrupt' };
  return draft.version > currentVersion ? { usable: false, reason: 'newer' } : { usable: true };
}

const browserTimers: AutosaveTimers = {
  set: (callback, delay) => window.setTimeout(callback, delay),
  clear: (handle) => window.clearTimeout(handle),
  now: () => Date.now(),
};

/**
 * Debounced draft writing.
 *
 * `schedule` is called on every authoring edit, so a burst of edits writes once.
 * A read that resolves to null means there is nothing worth recovering, and the
 * stored draft is deleted rather than left behind. Any storage failure disables
 * autosave for the session and reports it once; manual save never depends on it.
 */
export function createAutosave(options: {
  store: DraftStore;
  onDisabled: (message: string) => void;
  delay?: number;
  timers?: AutosaveTimers;
}): Autosave {
  const { store, onDisabled, delay = DRAFT_DEBOUNCE_MS, timers = browserTimers } = options;
  let timer: number | null = null;
  let read: (() => Promise<DraftSource | null>) | null = null;
  /** Set by an edit, cleared by the write that consumes it: a queued write is a no-op. */
  let dirty = false;
  /** The draft this tab has stored, so "nothing to recover" can delete exactly that. */
  let key: string | null = null;
  let writing: Promise<void> | null = null;
  // A subsequent edit may start a fresh draft, but cannot revive a serialization
  // that began before Save, Discard or a confirmed job replacement.
  let generation = 0;

  const autosave: Autosave = { disabled: false, schedule, flush, settled: () => writing ?? Promise.resolve(), replace, discard };

  function stop(): void {
    if (timer !== null) {
      timers.clear(timer);
      timer = null;
    }
    read = null;
  }

  function schedule(next: () => Promise<DraftSource | null>): void {
    if (autosave.disabled) return;
    read = next;
    dirty = true;
    if (timer !== null) timers.clear(timer);
    timer = timers.set(() => { timer = null; void flush(); }, delay);
  }

  /**
   * Keeps the store bounded: the newest few jobs, oldest evicted.
   *
   * Every caller treats a failure here as "cleanup did not happen", never as "the
   * draft was not written": retention is housekeeping, and a browser that accepts a
   * `put` but refuses a `delete` must not cost the session its autosave, or the
   * draft it just accepted.
   */
  async function prune(): Promise<void> {
    try {
      const all = await store.list();
      if (all.length <= MAX_DRAFTS) return;
      const keep = new Set([...all].sort((a, b) => b.savedAt - a.savedAt).slice(0, MAX_DRAFTS).map((draft) => draft.key));
      for (const draft of all) if (!keep.has(draft.key)) await store.delete(draft.key);
    } catch {
      // The newest records are already stored; the store is merely over its bound
      // until a later write prunes successfully.
    }
  }

  async function write(): Promise<void> {
    const source = read;
    if (autosave.disabled || !source || !dirty) return;
    dirty = false;
    const started = generation;
    let next: DraftSource | null;
    try {
      next = await source();
    } catch {
      // The app could not produce a draft. That is not a storage failure, and the
      // last good draft has to survive it.
      return;
    }
    try {
      if (started !== generation) return;
      if (next === null) {
        if (key !== null) {
          // Also cleanup, not a write: a refused delete keeps the key so a later
          // write retries, and leaves the session's autosave alone.
          try {
            await store.delete(key);
            if (started === generation) key = null;
          } catch { /* the stale record survives; nothing worth recovering is left */ }
        }
      } else {
        // A replacement during this transaction must queue its delete after
        // this put, even if the transaction has not finished yet.
        key = next.key;
        await store.put({ ...next, savedAt: timers.now() });
        // Separate from the put on purpose: a failure here is cleanup only, so
        // autosave stays enabled and the draft this write stored stays intact.
        await prune();
      }
    } catch {
      // Only a failed `put` reaches this: that is the browser refusing to store,
      // which is what the one notice is for.
      autosave.disabled = true;
      stop();
      onDisabled(AUTOSAVE_OFF);
    }
    // An edit that landed while this write was in flight has its own timer armed,
    // and a flush queued behind this write re-reads it; this write stops here.
  }

  function flush(): Promise<void> {
    writing = (writing ?? Promise.resolve()).then(write);
    return writing;
  }

  function replace(restoredKey?: string): void {
    const previous = key;
    generation++;
    stop();
    key = restoredKey ?? null;
    if (previous !== null && previous !== key) void store.delete(previous).catch(() => {});
  }

  async function discard(target: string): Promise<void> {
    generation++;
    stop();
    if (target === key) key = null;
    await store.delete(target);
  }

  return autosave;
}
