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
`VITE_CF_ANALYTICS_TOKEN` is set at build time.

## Privacy dialog

`<dialog id="privacy">` linked from the footer. States only what is true:

| Fact | Detail |
|---|---|
| Local processing | STL/3MF/SVG files opened and processed in the browser; never uploaded |
| No accounts | No sign-in required |
| No cookies | None set |
| sessionStorage | One flag (`vpNoticeShown`) written when the small-screen notice is dismissed; cleared on tab close |
| localStorage | One flag (`welcomeDismissed` = `1`) written only when the user ticks "Do not show this again" in the welcome dialog and closes it; nothing is written on any other path |
| IndexedDB | Not used |
| Analytics | Cloudflare Web Analytics (cookieless, aggregate page-views) only when operator sets a token; disabled by default |
| Feedback | Only what the user submits + optional diagnostics (never file contents) |

## Acceptance criteria

- **AC1** — No cross-origin network requests during app load.
- **AC2** — No cross-origin network requests when loading the example.
- **AC3** — No cross-origin network requests during the full upload→generate flow.
- **AC4** — A visitor who never ticks "Do not show this again" ends the session with `localStorage.length === 0`, including one who dismisses the welcome with Esc or ✕. A ticked dismissal writes exactly one key, `welcomeDismissed`, and nothing else.
- **AC5** — The Privacy dialog opens from the footer link.

## Test mapping

AC1–AC4: `test/e2e/privacy.test.ts`. AC4's ticked-dismissal half also runs in
`test/e2e/welcome.test.ts`.
