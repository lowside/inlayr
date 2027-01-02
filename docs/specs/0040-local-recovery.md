# 0040 — Local recovery drafts

**Status:** implemented (`src/app/recovery.ts`, `src/app/recovery-panel.ts`, `src/app/main.ts`,
`test/recovery.test.ts`, `test/e2e/recovery.test.ts`) · **Horizon:** Beta polish
**Owner need:** a reload, a crash or a closed tab destroys the work (roadmap item 2,
spec 0003). Spec 0003 AC8 warns before a reload, but a warning is not recovery: a
browser crash, a closed laptop or an accepted warning still loses the job.

**Depends on:** spec [0003](0003-project-file.md) (the project document and its
version chain), spec [0021](0021-privacy.md) (the storage promises), spec
[0022](0022-preferences-store.md) (how the app already degrades when storage
refuses), spec [0018](0018-example-loader.md) (the one-click job that also has to
survive a reload).

## Story

As the maker, I want to come back to the tab and get my unsaved work back, so a
crash or a closed window costs me a minute rather than the evening.

## Model

A draft is **the exact bytes a Save would have written**, plus the metadata that
identifies the job it belongs to. Nothing about the project format changes.

```ts
// src/app/recovery.ts
export interface Draft {
  /** Tab-independent job identity: the model hash plus the name a save would use. */
  key: string;
  /** `PROJECT_VERSION` of `bytes`; an older value opens through the normal migration. */
  version: number;
  /** SHA-256 of the model, as recorded inside `bytes`; a mismatch is refused. */
  modelHash: string;
  /** When the write happened, epoch ms. */
  savedAt: number;
  /** The name the draft would be saved under; null for a job with no project name. */
  projectName: string | null;
  /** Exactly the text `serialize()` produced: a draft opens as a file would. */
  bytes: string;
}
```

Storage: one IndexedDB database, `inlayr-recovery`, one object store `drafts`,
keyed by `key`. `src/app/recovery.ts` owns every access. Nothing else in the app
touches IndexedDB.

```
inlayr-recovery (version 1)
└─ drafts (keyPath: 'key')
   ├─ "<model sha256>\0<save stem>" → Draft     // this job
   └─ "<other sha256>\0<other stem>" → Draft    // another job, retained
```

**No format hop.** A draft is not a variant of the project document: it holds the
document verbatim, so opening one runs `parse()` — the same parse, migration, hash
check and validation an opened file runs, sharing `prepareProject()` in `main.ts`.
A draft newer than the reader is refused with the wording in spec 0003 AC3.
Older drafts migrate exactly like files, including per-face scope, artwork lists
and the print palette (specs 0032, 0034 and 0009).

### The key names the job, never the tab

`key` is the model's SHA-256 plus the stem a save would use. Two tabs on the same
job therefore write **one** record, and two different jobs never share one. A tab
identity in the key would let a second tab's draft shadow the first, and would grow
one record per tab. Retention is the only bound the store needs (below).

Each tab writes only its own key: a tab editing job A while another edits job B
leaves both records intact. A tab that has the *same* job open as another tab
writes the same key, so the two converge on the newer draft rather than
duplicating it — which is the honest answer, because they hold the same job.

## Behaviour

| Moment | What happens |
|---|---|
| An authoring edit | `invalidate()` re-arms an 800 ms debounce. A burst of edits, a drag or a typed field writes once. |
| The debounce fires | The app serialises its current state (the same snapshot a Save takes), writes one record, and prunes. |
| Nothing worth recovering | The reader resolves `null` — no model, or a job equal to its saved baseline — and any stored draft for that key is **deleted**, so a clean job leaves nothing behind. |
| `pagehide` | Request a flush without waiting for the debounce. This is best effort: navigation, termination or a crash can interrupt serialization or the IndexedDB transaction. |
| A replacement is confirmed in the app | Cancel pending writes for the outgoing job and remove its draft, including one just restored. Cancelling the replacement leaves both intact. |
| A successful Save | The file is the record: the draft for that key is deleted. |
| Load on arrival | The app reads the store **once** and offers the newest draft, which is then the first thing on screen. The first-run welcome (spec 0024) opens only when there is no offer, so a modal never covers the offer; the dismissal flag is not written, so the welcome is due again on the next clean visit. |
| Restore | A click. The draft is parsed by the project-open path, so the job arrives as an opened file would, and is **unsaved**: spec 0003's dirty guard warns. The stored draft stays as it is until the job changes, and autosave resumes with that change. |
| Discard | A click. The record is deleted, and a write already armed cannot resurrect it. |
| A failed write | Autosave stops for the session, one notice appears beside the project controls, and manual Save is untouched (spec 0022's precedent). |

**Recovery window.** Only a committed draft is recoverable. Accepting the browser's
leave warning does not save the job or explicitly delete a draft. A reload before
a write finishes can offer an older snapshot, or none if no write finished.
Cancel the warning and save to a file to preserve the latest edits.

**Never automatic.** A draft never replaces the job on screen: not on load, not
after a crash, not when the offer appears. Restore and Discard are both clicks, and
an offer that is ignored stays ignored until the page is reloaded.

**Seen before anything that would hide it.** The offer is not a status line buried
under an onboarding modal. When the welcome is due *and* a draft exists, the draft
wins the screen: `#recovery` is shown and `#recoveryRestore` takes focus, and the
welcome does not open at all for that visit. The maker's first sight is the work
they can get back, and one Enter restores it — no dismissing a dialog first, no
guessing that a hidden bar exists behind it. Declining an unrelated tour is not
the price of recovering work, and the welcome loses nothing: its flag is untouched,
so the next visit that finds no draft still shows it.

### What is offered

The newest record wins. Before offering, the app classifies it:

| Record | Result |
|---|---|
| Shape valid, `bytes` parse, `version` and model hash agree with the record, `version <= PROJECT_VERSION` | Offered with **Restore** and **Discard**. |
| Shape invalid (missing field, wrong type, truncated JSON), or the model hash disagrees with the document inside | Deleted, skipped, and the next-newest record is considered: nothing can be recovered from it, and a corrupt record must not block a good one. If the browser refuses the delete, the record is left in place and the next-newest is still offered. |
| Intact, but `version > PROJECT_VERSION` | Offered with **Discard** only, and the same "saved by a newer version" wording a file gets (spec 0003 AC3). Kept, because a later build could still open it. |

The scan is `findOffer()`, which sorts by `savedAt` and returns the first record it
can offer. Deleting a damaged record is **best effort and separate from the
offer**: a store can accept writes and refuse deletes, and that must not leave a
reload with no offer at all while a valid draft is still stored. A failed delete is
silent — the user can act on nothing about it, and the record is corrupt either way.

A record whose `bytes` parse but whose face or group values are malformed is
refused by the same validation a project open runs, and reported as a status
error: the app keeps the old job, as spec 0003 AC8 requires.

### Retention and deletion

One draft per job key, and at most `MAX_DRAFTS` (3) jobs, newest kept, oldest
evicted on write. The store therefore cannot grow without bound however long the
app is used. A draft is deleted when:

- the project is saved to a file (the file is now the record),
- the user presses **Discard** or confirms discarding unsaved work for a replacement,
- the record is corrupt (see above),
- another job's draft pushes it past the retention limit,
- or the user clears this site's data in the browser.

### When storage refuses

A `put` that fails — quota exceeded, a blocked database, IndexedDB denied entirely
— disables autosave for the session and shows one line, `Autosave is off: this
browser refused to store a recovery draft. Save project… still works.` It is the
same shape as spec 0022's blocked-`localStorage` rule: the session degrades,
nothing throws, and no user action becomes unavailable. **Manual save never depends
on recovery**: it writes a download, not a record.

**Cleanup is not a write.** Retention and the "nothing worth recovering" deletion
are housekeeping, so a failed `delete` after a successful `put` changes nothing the
user sees: the draft just written stays, autosave stays enabled, and no notice
appears. The store is briefly over its bound, and a later write prunes it. Only a
refused `put` — the browser declining to store work — is worth the one notice.

A read failure is quieter: a browser that cannot read its database has no draft to
offer, and the offer is simply absent. A failed delete during the arrival scan is
quieter still: the corrupt record is skipped, and the scan moves on.

## Privacy

The dialog (spec 0021) gains one row. It says what is stored, where, that it never
leaves the device, that only the three most recent jobs keep a draft, that a draft
is never opened on its own, when it is deleted and when edits may be lost. The IndexedDB row
changes from "Not used" to naming this database.

**No network transfer.** Drafts are read and written through IndexedDB only;
nothing is uploaded, and the offer is built from local state. `test/e2e/recovery.test.ts`
records every request while drafting, restoring and saving and asserts none is
cross-origin.

**No write on load.** Listing the databases before opening one means a visitor who
never edits anything leaves no `inlayr-recovery` behind — the same invariant spec
0021 AC4 and spec 0022 AC9 hold for `localStorage`.

## Acceptance criteria

- **AC1** — An authoring edit writes at most one draft per 800 ms of quiet, and the
  record carries `key`, `version`, `modelHash`, `savedAt`, `projectName` and
  `bytes`, where `bytes` is byte-identical to what Save would produce for that
  state.
- **AC2** — The debounce reads live state when it fires, not when it was armed: an
  edit during the wait is in the draft.
- **AC3** — A job equal to its saved baseline deletes its draft instead of writing
  one, and a successful Save deletes the draft for its job key.
- **AC4** — At most `MAX_DRAFTS` records exist; the oldest `savedAt` is evicted. A
  failed eviction is housekeeping: it leaves the records it could not remove and
  does not count as a failed write.
- **AC5** — Two tabs on different jobs each keep their own record, and neither
  write removes the other's. Two tabs on the same job converge on one record.
- **AC6** — On arrival the newest draft is offered; the job on screen is untouched
  until **Restore** is pressed. **Discard** deletes the record, and a write already
  armed cannot put it back. The offer is actionable on arrival, without dismissing
  any other dialog: when spec 0024's welcome is also due, the welcome does not open
  for that visit, `#recoveryRestore` holds focus, and `#recoveryText` announces the
  draft through its `status` role. Skipping the tour writes no preference, so a
  later visit with no draft still shows the welcome.
- **AC7** — A restored draft is unsaved work: spec 0003's dirty guard warns on
  reload, and autosave continues from the first change. Until then the stored
  record is not rewritten. Nothing about the draft is loaded from the network.
- **AC8** — A corrupt or truncated record is never offered, and is deleted when the
  browser permits. When the delete fails the record stays, and the next-newest
  record is still considered, so a valid draft behind a damaged one is offered. A
  record from a newer `version` is kept, refused with spec 0003 AC3's wording, and
  offers Discard only. An older draft opens through the normal migration path, or is
  refused exactly as the same file would be.
- **AC9** — A failing `put` disables autosave, shows one notice beside the project
  controls (and states it once in the status line), stops writing, and leaves
  manual Save working. A failing cleanup `delete` does none of that: the draft it
  followed stays stored and autosave keeps working.
- **AC10** — Loading the app and interacting with nothing creates no
  `inlayr-recovery` database and writes no record.
- **AC11** — Drafting, restoring and saving make no cross-origin request.

## Test mapping

AC1–AC6, AC8: `test/recovery.test.ts`, with an injected store, a fake clock and a
fake timer set for the debounce, so nothing waits on wall time. AC3's `null`-reader
deletion, AC6's discard-versus-armed-write, AC8's record classification and AC4's
retention are unit cases; AC5's keying is the `jobKey` case plus the two-tab e2e.
AC7, AC8's visible halves, AC9, AC10 and AC11: `test/e2e/recovery.test.ts`.
AC4's and AC9's store-refuses-deletes halves are unit cases driving the real
`createDraftStore()` through a fake `IDBFactory` that accepts `put` and rejects
`delete`; so is AC8's "a damaged record cannot be deleted, a good one behind it is
offered".
AC6's welcome interaction has its own case there: a fresh context with the flag
absent keeps its draft, and the reload offers it with no dialog over it, focus on
Restore and the welcome not open; a clean first visit still opens the welcome and
stores nothing.
AC10's no-write-on-load also sits in `test/e2e/privacy.test.ts`, beside the
`localStorage` invariant it parallels.

## Non-goals

- Automatic restore. A draft never replaces a clean or dirty job: it is offered,
  and the user decides.
- Restoring *beside* the current job, or merging two drafts.
- History of drafts, named drafts, or one draft per save. One most-recent draft per
  job is the whole retention story.
- Cross-tab live sync of a draft through `BroadcastChannel` or `storage`.
- Compressing, encrypting or expiring a draft. It is a local file-sized JSON string
  for a handful of jobs.
- Autosaving to a server, or any cloud account. Nothing leaves the browser.
- Keeping the draft after a save. The file is the record; a leftover draft would be
  a stale duplicate that offers to overwrite newer work.

## Seams touched

`src/app/recovery.ts` (new: record type, store, retention, debounce, classification),
`src/app/recovery-panel.ts` (the offer and its buttons, the draft source, the
`pagehide` flush),
`src/app/main.ts` (`invalidate()` arming the debounce, the Save path deleting its
draft, `prepareProject()` shared by file and draft, the Privacy row),
`docs/specs/0021-privacy.md` (the IndexedDB row and AC5),
`test/recovery.test.ts`, `test/e2e/recovery.test.ts`, `test/e2e/privacy.test.ts`.

## Risks

- **A stale draft offering to overwrite newer work.** The offer is text, not a
  restore: the job on screen is untouched until the click, and R1's dirty guard
  then asks before anything is replaced. A restored draft is marked unsaved, so it
  cannot be mistaken for a clean job.
- **A second tab making the offer wrong.** Retention is per job key, and the offer
  is the newest record, so a second tab can only ever add its own job's draft.
- **A write in flight outliving a Discard.** A save, discard or replacement
  invalidates pending serialization. An already submitted write is followed by
  deletion in transaction order. If storage refuses deletion a draft may reappear.
- **IndexedDB being slow on first open.** Opening is deferred until the first write
  or the first look for an existing database, so the app's own load path is
  unchanged for a visitor with no draft.
- **Privacy copy drifting from behaviour.** The dialog names the retention limit,
  the four deletion triggers and "never opened on its own", and
  `test/e2e/privacy.test.ts` asserts the draft sentence is present — the same
  contract spec 0021 already enforces for `localStorage`.
