# 0021 — Privacy

**Status:** implemented · **Horizon:** Beta polish

## Network audit result

Playwright recorded every request during app load, example load, and
load→generate flow on the dev server (no analytics token configured).

**Result: zero cross-origin requests.** All requests were same-origin
(127.0.0.1). The app loads the following self-hosted assets only:
- `/src/app/main.ts` and bundled modules
- Atkinson Hyperlegible Bold font (`/assets/AtkinsonHyperlegible-Bold-*.ttf`)
- manifold-3d WebAssembly module (`/assets/manifold-*.wasm`)

No external CDN, tracking pixel, font CDN, or analytics beacon is loaded unless
one of two build-time opt-ins is set:

| Opt-in | When it loads | Origin |
|---|---|---|
| `VITE_CF_ANALYTICS_TOKEN` | On every page load, when set | `static.cloudflareinsights.com` (script), `cloudflareinsights.com` (beacon) |
| `VITE_TURNSTILE_SITE_KEY` | On every page load, when set (`src/app/feedback-form.ts` appends `turnstile/v0/api.js` when the app loads); the rendered widget is what uses it | `challenges.cloudflare.com` (script + iframe) |

Both are on in production, and the live CSP allows both
(`script-src … static.cloudflareinsights.com https://challenges.cloudflare.com`,
`frame-src 'self' https://challenges.cloudflare.com`). The network audit above
runs on the dev server with neither variable set, which is why it reports zero
cross-origin requests; it is a check on the app's own code, not on a
configured deployment.

**Cookies.** Turnstile was checked in a real browser against production on
2026-12-14: loading the page and opening the feedback form left
`context.cookies()` empty, so the "No cookies" claim below still holds. Re-check
the same way before keeping it if either opt-in's provider changes behaviour.

## Privacy dialog

`<dialog id="privacy">` linked from the More drawer, and from the compact links on a
phone. States only what is true:

| Fact | Detail |
|---|---|
| Local processing | STL/3MF/SVG files opened and processed in the browser; never uploaded |
| No accounts | No sign-in required |
| No cookies | None set |
| sessionStorage | One flag (`vpNoticeShown`) written when the small-screen notice is dismissed; cleared on tab close |
| localStorage | One versioned object under one key, `inlayr.preferences`, written only on a user action — ticking "Do not show this again" in the welcome dialog and closing it, setting or editing the default outline in Settings (spec 0026), pressing Save as default or Clear default in a group card's underprint block (spec 0025), or changing units, depth settings, model colour or the thin-floor minimum (spec 0037); reading it back never writes, so a visitor who changes nothing ends with an empty `localStorage` |
| IndexedDB | One database, `inlayr-recovery`, holding one draft per unsaved job (at most three). A write starts after 800 ms without edits; navigation or a crash can interrupt it. Drafts are removed on file save, explicit discard, confirmed replacement, corruption or eviction (spec 0040). Opened only on the first write or the first look for an existing draft, so a visitor who changes nothing leaves none |
| Analytics | Cloudflare Web Analytics (cookieless, aggregate page-views) only when operator sets a token; disabled by default |
| Feedback | Only what the user submits + optional diagnostics (never file contents) |
| Feedback CAPTCHA | When the operator sets `VITE_TURNSTILE_SITE_KEY`, the page loads Cloudflare Turnstile from `challenges.cloudflare.com` to gate the feedback form's human check; it sets no cookie |

## Acceptance criteria

- **AC1** — No cross-origin network requests during app load.
- **AC2** — No cross-origin network requests when loading the example.
- **AC3** — No cross-origin network requests during the full upload→generate flow.
- **AC4** — A visitor who never ticks "Do not show this again" ends the session with `localStorage.length === 0`, including one who dismisses the welcome with Esc or ✕. A ticked dismissal writes exactly one key, `inlayr.preferences`, whose object carries `welcomeDismissed: true`, and nothing else.
- **AC5** — The Privacy dialog opens from the More drawer (`#morePrivacy`) and
  states the storage, analytics, Turnstile and feedback facts in user-facing
  terms, distinguishing tab-lifetime notice dismissal from persistent settings,
  and names the recovery draft: where it is kept, that it never leaves the
  device, that only the most recent jobs keep one, that it is never opened on
  its own, and what deletes it.
- **AC6** — Loading the app and editing nothing writes no recovery record and
  creates no `inlayr-recovery` database; an edit does, and the draft is visible
  in the browser's own storage.

## Test mapping

AC1–AC6: `test/e2e/privacy.test.ts`. AC4's ticked-dismissal half also runs in
`test/e2e/welcome.test.ts`. AC6's "an edit does write one" half lives in
`test/e2e/recovery.test.ts`, where the record's shape is also asserted.

## Spec 0022 applied

Spec 0022 replaced the single `welcomeDismissed` key with one versioned
`inlayr.preferences` object holding every remembered setting, so the
`localStorage` row and AC4 above name the new key; the invariants did not change —
still one key, still written only on a user action, still nothing on a read. The
object's `units` field is present with its default and gains a control with spec
0023. The dialog copy in `src/app/main.ts` was changed in the same commit, because
it states the storage facts as prose and would otherwise be false. Spec 0026 adds
the second user action that writes the object — setting the default outline in
Settings — and the dialog copy names it; a preset that is off is not written, so
AC4's visitor who changes nothing still ends with an empty `localStorage`. Spec
0025 adds the third — saving a group's underprint layers as the device default —
and the dialog copy names it; an empty underprint preset is not written either.

## Spec 0040 applied

Spec [0040](0040-local-recovery.md) adds the second storage in the app: IndexedDB,
one `inlayr-recovery` database holding at most three project drafts. The
"IndexedDB — not used" row above becomes the draft row, the dialog gains a
**Recovery drafts** entry, and AC6 joins AC1–AC5. The invariants did not change:
nothing leaves the device, a read never writes (so a visitor who edits nothing
still leaves no storage behind), and a browser that refuses to store costs only
the draft.
