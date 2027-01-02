# 0022 — One versioned preferences object in localStorage

**Status:** implemented (`src/core/preferences.ts`, `src/app/preferences-store.ts`,
`test/preferences.test.ts`) · **Horizon:** P1.6 · **Owner need:** each remembered setting
gets its own `localStorage` key and its own read/write path. The units setting
(spec 0023) would be the second, and the welcome flag already pays the cost of the
first: read at module load, written in a `close` handler, documented by hand in the
privacy dialog.

## Current state — as verified before this spec landed

Verified in `src/app/main.ts` on `staging` before the change; kept as the record of
what the migration replaced. The single-key state is gone from the tree.

- **One key, `welcomeDismissed`, value `'1'`.** `WELCOME_KEY` is declared next to
  the welcome wiring and is the only `localStorage` name the app uses.
- **Read** once at module load, `localStorage.getItem(WELCOME_KEY) === '1'`, in a
  `try`/`catch` that returns `false` when storage throws. The result decides
  whether `<dialog id="welcome">` gets `showModal()`.
- **Written** from the welcome's `close` event, and only when
  `#welcomeDismiss` is checked. Esc, ✕, the example button and the Help link all
  close without a write. The write is in a `try`/`catch`: blocked storage means the
  welcome returns next visit, never an error.
- **`sessionStorage` holds `vpNoticeShown`** for the small-viewport notice. That is
  per-tab UI state, not a preference, and it stays there.
- **Nothing else is stored**: no cookies, no IndexedDB (spec 0021).

The cost is now visible: the key is named in the privacy dialog copy
(`main.ts`, the localStorage `<dd>`), in spec 0021's storage table and AC4, and in
two e2e assertions that compare `{...localStorage}` and `localStorage.length`
exactly. A second setting duplicates all four.

## Story

As the maintainer, I want every remembered setting in one versioned document behind
one API, so a new setting is a field and a default rather than a fifth place that
knows a storage key.

## Model

One key, one JSON object. `src/core/preferences.ts` (pure, no DOM, no storage of
its own):

```ts
export type UnitSystem = 'metric' | 'imperial';

export interface Preferences {
  version: 1;
  welcomeDismissed: boolean;
  units: UnitSystem;
}

export const PREFERENCES_KEY = 'inlayr.preferences';

export const DEFAULT_PREFERENCES: Preferences = {
  version: 1,
  welcomeDismissed: false,
  units: 'metric',
};

/** Never throws. Returns the merged object and whether anything was repaired. */
export function parsePreferences(raw: string | null): { preferences: Preferences; repaired: boolean };

/** Canonical JSON: fixed key order, `version` first, no whitespace. */
export function serializePreferences(preferences: Preferences): string;
```

The storage adapter is injected so the parser is testable without jsdom:

```ts
export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
```

`src/app/preferences-store.ts` is the only module that touches `localStorage` for
settings, and exports three functions:

```ts
export function getPreferences(): Preferences;
export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void;
export function onPreferencesChange(listener: (preferences: Preferences) => void): () => void;
```

`welcomeDismissed` and `units` are both plain fields; the welcome path and the
units toggle call `setPreference` and nothing else.

**Later additions ride the same version.** Spec 0025 adds `underprintPreset`
(`UnderLayer[]`, default `[]`) and spec 0026 adds `outlinePreset`
(`Outline | null`, default `null`) — the templates a group card applies by an
explicit **Use default**, never automatically and never on project open
(`outlinePreset` is built: a valid preset has a positive finite width, a `#rrggbb`
colour, a known `edges` and an optional string material, or the field alone
falls back to `null`; a `null` preset is omitted from the stored bytes, so a
document that never had one keeps its pre-0026 canonical form; `underprintPreset`
is built the same way: an array of at most two layers, each with a positive finite
thickness, a `#rrggbb` colour and an optional string material, or the field alone
falls back to `[]`; it is set from a group card's **Save as default** rather than a
Settings editor, and an empty preset is omitted from the stored bytes too). Spec
[0027](0027-extrusion-layer-form.md) adds `depthForm` (`DepthForm`, default
`'distance'`, today's behaviour) and `layerHeight` (number, default `0.2`,
millimetres, must be finite and positive or that field alone falls back), and spec
[0037](0037-printability-hints.md) adds `minFloor` (number, default `0.4`,
millimetres, finite and zero or more, under `0.005` read as `0`; omitted from
the stored bytes at the default). All are
additive fields of version 1 and take **no version bump**: the parse rule below
("fills defaults, copies a stored field only when its type matches") already makes
an older document load with the defaults, and a bump would instead reset every
setting on a downgrade. The privacy dialog's one `localStorage` sentence keeps
naming one key and does not list every field.

## Read, write and parse rules

- **Defaults are the merge base.** Parse fills `DEFAULT_PREFERENCES`, then copies
  a stored field only when its type matches exactly. A bad field costs that field,
  not the whole object.
- **`version` gates the whole object.** Absent, not exactly `1`, or a newer number
  means defaults, because a later schema's fields have unknown meaning; a
  partially applied newer document is worse than a reset one. `version` is written
  as `1` and never inferred.
- **Corrupt input is defaults, not an exception.** `null`, a `JSON.parse` throw,
  `null`/`[]`/a number/a string as the document, or a document whose fields are all
  wrong: all yield `DEFAULT_PREFERENCES` with `repaired: true`. The stored bytes
  are left alone on read; the next user action overwrites them.
- **Unknown keys are dropped silently** and do not set `repaired`, so a document
  written by a later build with an extra field still loads its known fields.
- **Reads never write.** Loading the app on a machine with no stored document
  leaves `localStorage.length === 0`, which is spec 0021 AC4's invariant and the
  reason the welcome can be dismissed without persisting anything.
- **Writes are one `setItem` of the whole object**, so there is no window in which
  a key set is half updated.
- **Blocked storage degrades in memory.** Every `getItem`/`setItem`/`removeItem`
  call is wrapped; a throw leaves the session on the in-memory value and the write
  is dropped. Nothing throws out of `getPreferences`/`setPreference`.

## Migration from `welcomeDismissed`

- **Read precedence.** The object wins when it holds a boolean
  `welcomeDismissed`. Only when the object is missing or that field is not a
  boolean does the legacy `welcomeDismissed === '1'` decide. A returning visitor
  is therefore never shown the welcome again after the upgrade, and a visitor who
  never ticked the box is not retroactively dismissed.
- **Fold in on the next write.** `setPreference` merges the legacy value into the
  object when the object carries none, writes `inlayr.preferences`, and only after
  that write succeeds calls `removeItem('welcomeDismissed')`. A failed write or a
  blocked `removeItem` leaves the legacy key in place, which the read precedence
  already handles.
- **No eager migration at startup.** That would write on the no-interaction path
  and break spec 0021 AC4. The legacy key may coexist with the new one until the
  first user action; reads stay correct either way.

## Change events

`setPreference` serialises, writes, updates the in-memory value, then notifies each
subscriber once with the new object. Subscribers get an unsubscribe function.
Notification is synchronous and after the write, so a handler that reads
`getPreferences()` sees the stored value. A `storage` event from another tab is
**not** wired up in this spec (non-goal), so two open tabs can disagree until
reload; each tab writes the whole object, so the last write wins.

## Acceptance criteria

- **AC1** — Empty storage: `getPreferences()` equals `DEFAULT_PREFERENCES`, and
  `localStorage.length` is still `0` (no write on read).
- **AC2** — `setPreference('units', 'imperial')` then a fresh load returns
  `{ version: 1, welcomeDismissed: false, units: 'imperial' }`.
- **AC3** — `parsePreferences` returns defaults, without throwing, for each of:
  `null`, `'{'`, `'null'`, `'[]'`, `'42'`, `'"metric"'`.
- **AC4** — `'{"version":1,"units":"imperial","welcomeDismissed":"1"}'` yields
  `units: 'imperial'` and `welcomeDismissed: false` (valid field kept, mistyped
  field defaulted, `repaired: true`).
- **AC5** — `'{"version":1,"units":"imperial","theme":"dark"}'` yields no `theme`
  property and `repaired: false`.
- **AC6** — `'{"version":2,"units":"imperial"}'` yields `DEFAULT_PREFERENCES`
  (`version: 1`, `units: 'metric'`).
- **AC7** — Legacy `welcomeDismissed = '1'` with no object: the app does not show
  the welcome. After `setPreference('units', 'imperial')`, storage holds exactly
  one key, `inlayr.preferences`, whose `welcomeDismissed` is `true`.
- **AC8** — Any sequence of `setPreference` calls leaves exactly one
  `localStorage` key.
- **AC9** — Loading the app and interacting with nothing leaves
  `localStorage.length === 0`; dismissing the welcome unticked also leaves it at
  `0` (spec 0021 AC4 is preserved, not weakened).
- **AC10** — Two subscribers both receive exactly one notification per
  `setPreference`, with the object that is now stored; after the returned
  unsubscribe runs, that subscriber receives none.
- **AC11** — With a storage adapter whose `getItem` and `setItem` throw,
  `getPreferences()` returns the defaults and `setPreference` completes without an
  exception; the value is readable from `getPreferences()` for the rest of the
  session.
- **AC12** — Ticking "Do not show this again" and closing writes
  `welcomeDismissed: true` in the object and nothing else; Esc and ✕ still write
  nothing.

## Test mapping

AC1–AC6, AC8, AC10 and AC11 are new cases in `test/preferences.test.ts`, in the
style of `test/project.test.ts`: a fake `PreferenceStorage` map, no DOM. AC7 and
AC12 run as e2e in `test/e2e/welcome.test.ts`, whose `{...localStorage}`
expectations become the single-key object. AC9 stays in
`test/e2e/privacy.test.ts`, where the storage assertions change from
`{ length: 1, flag: '1' }` to one key whose parsed value carries
`welcomeDismissed: true`.

## Non-goals

- A settings UI beyond the controls each setting needs.
- Applying a preset to a project or a group automatically. Presets are templates,
  and an automatic base layer would spend a group's depth budget without a user
  action (spec 0025, spec 0026).
- Cross-tab sync via the `storage` event, or a `BroadcastChannel`.
- Moving `sessionStorage`'s `vpNoticeShown` (per-tab UI state) or the Cloudflare
  analytics token (a build-time operator setting) into the object.
- Encrypting, compressing or expiring the document. It holds two booleans and an
  enum.
- IndexedDB, cookies, or a server-side profile (spec 0021).
- A migration framework for hypothetical future versions; version 1 is a gate, and
  a version 2 gets its own hop when a field needs one.

## Seams touched

`src/core/preferences.ts` (new: types, defaults, parse, serialise),
`src/app/preferences-store.ts` (new: the only `localStorage` access, events),
`src/app/main.ts` (`WELCOME_KEY`, `welcomeAlreadyDismissed` and the `close` handler
collapse into `getPreferences()` / `setPreference('welcomeDismissed', true)`;
privacy dialog's localStorage copy), `docs/specs/0021-privacy.md` (storage row and
AC4), `test/preferences.test.ts` (new), `test/e2e/welcome.test.ts`,
`test/e2e/privacy.test.ts`.

## Risks

- **The privacy promises get a second key name.** Spec 0021's dialog says exactly
  what is stored; the copy, its table and the e2e assertions must change in the
  same commit, or the app states something untrue.
- **Reads never write is easy to lose.** Any "self-healing on load" or eager
  legacy migration breaks AC9 and the unticked-dismissal path. The migration rule
  above is deliberately write-on-user-action only.
- **A single key makes a corrupt document total.** One unparseable JSON string
  loses both settings, where two keys lost one each. Falling back to defaults is
  the accepted price; the document is one `setItem` of a small object and is only
  rewritten by user action.
- **Version gating is all-or-nothing.** A future build's document resets on an
  older build. Accepted: downgrades in a local-only tool are rare, and this is the
  same stance as project files refusing a newer `version` (spec 0003 AC3).
