/**
 * Recovery drafts in the app (spec 0040): the autosave, the arrival offer and
 * its Restore and Discard buttons. `recovery.ts` holds the store and the
 * debounce.
 *
 * Extracted from `main.ts`. Like the slot editor, it takes everything it needs
 * through `RecoveryContext` rather than reaching into module state.
 */

import { PROJECT_VERSION, sha256 } from '../core/project';
import type { Workspace } from '../core/workspace';
import { createAutosave, findOffer, jobKey, openRecovery, recoveryExists } from './recovery';
import type { Draft, DraftSource, DraftStore } from './recovery';

export interface RecoveryContext {
  /** The open model's file; null when none. Read, like the two below, at the point of use. */
  modelBytes: () => Uint8Array | null;
  /** The name a save would use, without its extension. */
  stem: () => string;
  projectName: () => string | null;
  /** A frozen copy of the work when a reload could lose it, else null. */
  unsaved: () => Workspace | null;
  /** The exact text a Save of `work` would write. */
  serialize: (work: Workspace) => Promise<string>;
  /** Opens a draft the way a project file opens. */
  restore: (draft: Draft) => void;
  /** Nothing was offered on arrival. */
  noDraft: () => void;
  openDrawer: () => void;
  closeDrawer: () => void;
  focusSkipLink: () => void;
  syncStateLine: () => void;
  status: (message: string) => void;
  success: (operation: string, message: string) => void;
  statusError: (operation: string, message: string) => void;
}

export interface RecoveryPanel {
  /** True once autosave has been disabled for this session. */
  readonly off: boolean;
  /** True while a draft is on offer and not yet acted on. */
  readonly offered: boolean;
  /** Re-arms the debounced write. */
  schedule(): void;
  /** Ends the previous job's draft; see `Autosave.replace`. */
  replace(restoredKey?: string): void;
  /** The job's draft key as of this call; null without a model. */
  key(): Promise<string> | null;
  /** Drops the draft a save has made redundant. */
  discardSaved(key: string): void;
  /** Withdraws the offer. */
  hide(): void;
  /** The one look for a draft, on arrival. */
  lookForDraft(): Promise<void>;
}

const find = <T extends Element = HTMLElement>(panel: HTMLElement, id: string) => panel.querySelector<T>(`#${id}`)!;

/** Creates the autosave and binds the offer's buttons; call once. */
export function wireRecoveryPanel(panel: HTMLElement, offNotice: HTMLElement, context: RecoveryContext): RecoveryPanel {
  /**
   * A draft is the exact bytes a Save would write, plus what identifies the job it
   * belongs to. The store is opened lazily: loading the app touches no IndexedDB
   * (spec 0021), and only a write or a look for an existing draft opens it.
   */
  const draftStore: DraftStore = openRecovery();
  let disabled = false;
  let offeredDraft: Draft | null = null;
  /** The job key, computed once per model: hashing megabytes on every draft would not pay. */
  let keyed: { bytes: Uint8Array; stem: string; hash: Promise<string> } | null = null;

  function draftParts(): { hash: Promise<string>; stem: string } | null {
    const bytes = context.modelBytes();
    if (!bytes) return null;
    const stem = context.stem();
    if (!keyed || keyed.bytes !== bytes || keyed.stem !== stem) {
      keyed = { bytes, stem, hash: sha256(bytes) };
    }
    return keyed;
  }

  const autosave = createAutosave({
    store: draftStore,
    onDisabled: (message) => {
      disabled = true;
      offNotice.textContent = message;
      offNotice.hidden = false;
      context.syncStateLine();
      context.status(message);
    },
  });

  /** The live job as a draft, or null when there is nothing a reload could lose. */
  async function draftSource(): Promise<DraftSource | null> {
    const parts = draftParts();
    if (!parts) return null;
    // Freeze the same state a Save would: an edit during the hash is not part of it.
    const saving = context.unsaved();
    if (!saving) return null;
    const bytes = await context.serialize(saving);
    return { key: jobKey(await parts.hash, parts.stem), version: PROJECT_VERSION, modelHash: await parts.hash, projectName: context.projectName(), bytes };
  }

  /** Best effort only: the browser can tear down the tab before the transaction commits. */
  window.addEventListener('pagehide', () => { void autosave.flush(); });

  function hide(): void {
    const wasOffered = offeredDraft !== null;
    offeredDraft = null;
    panel.hidden = true;
    context.syncStateLine();
    // Close the More drawer that displayed the recovery callout.
    context.closeDrawer();
    // Return focus to the skip link only when a draft was on offer (AC16/AC12:
    // Tab after Restore/Discard reaches Generate). A plain file load must not
    // capture focus here; it returns focus to the trigger button instead.
    if (wasOffered) context.focusSkipLink();
  }

  /**
   * The offer, shown once on arrival. Restore and Discard are both clicks; nothing
   * replaces the empty job, and a draft that cannot be opened is either deleted as
   * damaged or offered with the same refusal a file would get (spec 0003 AC3).
   *
   * The More drawer opens with the callout at the top and focus on Restore (or
   * Discard for a newer draft). The state line shows "Draft" while the offer stands.
   */
  function offerDraft(draft: Draft, usable: boolean): void {
    offeredDraft = draft;
    const when = new Date(draft.savedAt).toLocaleString();
    find<HTMLButtonElement>(panel, 'recoveryRestore').hidden = !usable;
    // Unhide before writing the text, so the live region is on screen when it
    // changes; a region revealed in the same task as its content is not announced.
    panel.hidden = false;
    find(panel, 'recoveryText').textContent = usable
      ? `Unsaved draft of ${draft.projectName ?? 'this job'} from ${when}.`
      : `A draft of ${draft.projectName ?? 'this job'} from ${when} was written by a newer inlayr and cannot be opened here.`;
    // Open the More drawer so the callout is visible; focus on Restore (or Discard).
    context.openDrawer();
    context.syncStateLine();
  }

  find(panel, 'recoveryRestore').addEventListener('click', () => {
    const draft = offeredDraft;
    if (!draft) return;
    hide();
    context.restore(draft);
  });

  find(panel, 'recoveryDiscard').addEventListener('click', () => {
    const draft = offeredDraft;
    if (!draft) return;
    hide();
    void autosave.discard(draft.key).then(
      () => context.success('discard', 'Recovery draft discarded.'),
      () => context.statusError('discard', 'Could not delete the recovery draft. It may be offered again.'),
    );
  });

  return {
    get off() { return disabled; },
    get offered() { return offeredDraft !== null; },
    schedule: () => autosave.schedule(draftSource),
    replace: (restoredKey) => autosave.replace(restoredKey),
    key() {
      const parts = draftParts();
      return parts && parts.hash.then((hash) => jobKey(hash, parts.stem));
    },
    discardSaved(key) {
      void autosave.discard(key).catch(() => {});
    },
    hide,
    async lookForDraft() {
      if (typeof indexedDB === 'undefined') {
        context.noDraft();
        return;
      }
      let offered = false;
      try {
        // Listing first, because opening would create an empty database for a visitor
        // who has never made a draft (spec 0021's no-storage-on-load invariant).
        // `findOffer` skips a damaged record and deletes it on a best-effort basis, so
        // a browser that refuses deletes still offers the newest good draft behind it.
        if (await recoveryExists(indexedDB)) {
          const found = await findOffer(draftStore, PROJECT_VERSION);
          if (found) {
            offerDraft(found.draft, found.usable);
            offered = true;
          }
        }
      } catch {
        // A browser that refuses to read its database has no draft to offer; the
        // write path reports the same failure once, beside the project controls.
      }
      if (!offered) context.noDraft();
    },
  };
}
