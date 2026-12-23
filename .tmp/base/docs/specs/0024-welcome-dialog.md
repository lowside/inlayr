# 0024 — Welcome dialog

**Status:** implemented (`src/app/main.ts`, `test/e2e/welcome.test.ts`) · **Horizon:** Beta polish
**Owner need:** a first-time visitor sees an empty viewport and a sidebar of
controls, with no statement of what the tool does or in what order to use it.

## Story

As someone who has never seen inlayr, I want the first visit to say what the app
does and how to start, so I have a next action before I own an STL and an SVG.

## Behaviour

A native `<dialog id="welcome">` opens as a modal on the first visit, before any
model is loaded. It is the only automatic dialog in the app: Help, Privacy and
Feedback all require a click.

| Element | Behaviour |
|---|---|
| Intro line | One sentence: cuts SVG artwork into the flat face of a model and exports separate, coloured inlay bodies ready to slice |
| Three steps | (1) Load an STL/3MF or the example. (2) Click a face, place and size the artwork. (3) Set the depth, Generate bodies, export a 3MF |
| `#welcomeExample` | Closes the dialog and runs the one `loadExample()` path (spec 0018). A hand-off is not a dismissal: nothing is written to storage |
| `#welcomeHelp` ("Learn more") | Closes the dialog, then opens Help with focus landing inside it |
| `#welcomeDismiss` ("Do not show this again") | A checkbox, not a button. It only takes effect when the dialog is closed with it ticked |
| ✕ / Esc / backdrop click | Closes the dialog. Storage is written **only** if the checkbox is ticked |

## Storage

One field, `welcomeDismissed`, of the single versioned `inlayr.preferences`
document in `localStorage` (spec 0022), written on the dialog's `close` event and
only when the checkbox is ticked (spec 0021 AC4 pins the no-interaction path to
zero writes). Reading the document to decide whether to open never writes. A
blocked storage API means the welcome simply returns on the next visit; it never
throws.

## Acceptance criteria

- **AC1** — On a fresh visit with no stored flag, `#welcome` is open, and it
  carries the one-line description, the three steps, `#welcomeExample`,
  `#welcomeDismiss` and `#welcomeHelp`.
- **AC2** — Closing with Esc or ✕ leaves `localStorage.length === 0`.
- **AC3** — Ticking `#welcomeDismiss` and closing writes exactly one key,
  `inlayr.preferences`, whose object carries `welcomeDismissed: true`, and the
  dialog stays closed after a reload.
- **AC4** — `#welcomeExample` closes the dialog, loads the example and writes
  nothing (spec 0018 AC5).
- **AC5** — `#welcomeHelp` closes the dialog, opens Help, and focus is inside
  `#help`.
- **AC6** — Closing the welcome leaves the page usable: a canvas click still
  reaches the app (no focus trap).

## Test mapping

AC1–AC6: `test/e2e/welcome.test.ts`.
