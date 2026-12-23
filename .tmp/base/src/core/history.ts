/**
 * Bounded undo/redo over snapshots of authoring state.
 *
 * Snapshots rather than inverse operations: every edit in the app mutates plain
 * data, so restoring a copy undoes any of them without a command per edit kind.
 *
 * Continuous edits (a drag, typing in a field, held arrow keys) must cost one
 * entry, not one per pointer move: `record` with the key of the entry still open
 * is skipped, until `seal` closes it or an edit with another key arrives.
 */
export class History<T> {
  private readonly past: T[] = [];
  private future: T[] = [];
  private openKey: string | null = null;
  private readonly limit: number;

  constructor(limit = 50) {
    this.limit = limit;
  }

  /**
   * Records the state before an edit. `take` is only called when an entry is
   * actually added, so coalesced edits never pay for a snapshot.
   */
  record(take: () => T, key: string | null = null): void {
    if (key !== null && key === this.openKey) return;
    this.past.push(take());
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.openKey = key;
  }

  /** Ends the open continuous edit, so the next one starts a new entry. */
  seal(): void {
    this.openKey = null;
  }

  /** The state to restore, or null when there is nothing to undo. `current` becomes redoable. */
  undo(current: T): T | null {
    const previous = this.past.pop();
    if (previous === undefined) return null;
    this.future.push(current);
    this.openKey = null;
    return previous;
  }

  /** The state to restore, or null when there is nothing to redo. `current` becomes undoable. */
  redo(current: T): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(current);
    this.openKey = null;
    return next;
  }

  clear(): void {
    this.past.length = 0;
    this.future = [];
    this.openKey = null;
  }

  /** Recorded undo steps. Used by tests to prove an action was not an edit. */
  get depth(): number { return this.past.length; }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }
}
