# 0020 — Browser Support

**Status:** implemented · **Horizon:** Beta polish

## Story

As a user on an unsupported browser, I want a clear explanation of what is
missing so I know how to fix it, rather than a silent crash or blank page.

## Feature detection

`src/app/feature-detect.ts` exports:

```typescript
function checkFeatures(env: FeatureEnv): FeatureResult
```

`FeatureEnv` is an injectable object (`{ hasWasm, hasWebGL2, hasFetch }`) so the
function is pure and unit-testable. `readBrowserEnv()` reads the real browser.

Checked APIs: **WebAssembly**, **WebGL 2** (canvas.getContext('webgl2')),
**Fetch API**.

## Startup check

Runs synchronously at module load before `root.innerHTML` is set. If any API is
missing, `document.body.innerHTML` is replaced with a full-page panel that:
- Names the missing APIs
- Recommends current Chrome / Edge / Firefox / Safari on desktop
- Shows a collapsible diagnostics block (UA, flags)
- Provides "Copy diagnostics" and "Retry" buttons

## Runtime failures

- **WebGL context loss**: `canvas.addEventListener('webglcontextlost')` → `showRuntimeSupportPanel(reason)`
- **WASM init failure**: `kernelReady.catch(err)` → `showRuntimeSupportPanel(msg)`

Both show the same panel with a reload button.

## Small-viewport notice

If `window.innerWidth < 1000` **or** `matchMedia('(pointer: coarse)').matches`
and `sessionStorage.getItem('vpNoticeShown')` is not set, a dismissible top bar
(`#viewport-notice`) appears with the message
"inlayr works best on a desktop-sized screen." Clicking ✕ sets the session key
so it does not reappear within the tab session. At ≤599 px wide the bar takes its
own row above the app, so it never covers the logo or controls.

## Acceptance criteria

- **AC1** — `checkFeatures({ hasWasm: false, ... })` returns `{ ok: false, missing: ['WebAssembly'] }`.
- **AC2** — `checkFeatures` with all APIs present returns `{ ok: true, missing: [] }`.
- **AC3** — `checkFeatures` with no APIs reports all three missing.
- **AC4** — On a supported browser the app loads normally (no support panel shown).
- **AC5** — The viewport notice appears on page load with `window.innerWidth < 1000`.
- **AC6** — The notice does not reappear after dismissal (sessionStorage flag set).

## Test mapping

AC1–AC3: `test/feature-detect.test.ts` (pure detection).
AC4–AC6: `test/e2e/support.test.ts` (a real page at a narrow and a desktop
viewport; AC5/AC6 load, dismiss and reload). AC4's "no support panel" half is
also implied by every other e2e spec, each of which requires a rendered app.
