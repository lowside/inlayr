# Branding

Visual identity for inlayr: the mark, its palette, the vector assets, and how
to wire them into the app.

## The mark

The mark is an isometric cube — the mesh surface artwork is applied onto — with a
bright acid-lime "inlay" set into its edge and top, reading as the flat vector
shape becoming a dimensional pocket (the transform the app performs).

Primary mark (raster concept sheet):

![Primary app icon (mark 01)](assets/branding-app-icon-primary-mark.png)

## Vector assets

| File | ViewBox | Use |
|---|---|---|
| `logo-mark.svg` | 120×120 | Standalone cube mark — headers, avatars, anything ≥ 32px |
| `favicon-16.svg` | 120×120 (renders 16×16) | Optical browser favicon: widened stem-to-dot gap and brighter lime so the "i" stays legible at 16px |
| `logo-lockup.svg` | 360×120 | Mark + lowercase "inlayr" wordmark, auto light/dark via `--inlayr-text` and `prefers-color-scheme` |
| `public/examples/inlayr-lockup.svg` | 350×120 | Lockup grouped for the SVG importer (one `<g>` per fill); the built-in example |
| `app-icon.svg` | 180×180 | Rounded-square app icon (`rx="40"`) on a `#18191C` charcoal container |

Public assets served at the site root (in `public/`): `favicon-16.svg`,
`logo-mark.svg`, `favicon-16x16.png`, `favicon-32x32.png`, `favicon.ico`,
`apple-touch-icon.png`, `icon-192x192.png`, `icon-512x512.png`, and
`site.webmanifest`.

Source-only SVGs live in `src/assets/images/`: `app-icon.svg` and
`logo-lockup.svg` (both bundled — the lockup is imported as raw markup for the
header, the app icon as a URL for the welcome dialog).
`logo-lockup_pure_vector.svg` is **design source only**: nothing imports it and
the build does not include it, so editing or deleting it never changes the app.

### Example artwork

`public/examples/inlayr-lockup.svg` is the lockup built for the app's own SVG
importer, and doubles as the reference for how to group a file for it:

- One `<g>` per fill colour, with the **literal** `fill` on the group. The
  importer takes each innermost `<g>` as one app group and reads the colour its
  shapes inherit, so a group per colour arrives as a group per colour.
- The wordmark is a single compound path with `fill-rule="evenodd"`, keeping the
  counter of the "a" a real hole.
- No `<style>`, `class=`, `var(--…)` or `prefers-color-scheme`: an imported
  document gets none of the app shell's custom properties, so a themed fill
  would arrive as a fallback or as white. The wordmark uses `#18191C`, the
  light-surface value, which reads on the light-grey preview surface; geometry is
  identical to `logo-lockup_pure_vector.svg`.

## Color tokens

### Isometric cube (light and dark mode)

| Token | Hex | Role |
|---|---|---|
| `--cube-top` | `#545B66` | Top isometric facet |
| `--cube-left` | `#3E444D` | Left isometric facet |
| `--cube-right` | `#2E323A` | Right isometric facet |

### Acid-lime inlay accent

| Token | Hex | Role |
|---|---|---|
| `--inlay-top` | `#B8F200` | Primary mark top dot and stem cap |
| `--inlay-side` | `#99CC00` | Primary mark shaded vertical stem |
| `--inlay-favicon-top` | `#C6FF00` | High-contrast 16px favicon top dot and cap |
| `--inlay-favicon-side` | `#A3D900` | High-contrast 16px favicon vertical stem |

### Wordmark and surfaces

| Token | Light | Dark | Role |
|---|---|---|---|
| `--inlayr-text` | `#18191C` | `#F6F6F5` | Lowercase "inlayr" wordmark |
| `--surface-bg` | `#F6F6F5` | `#111215` | Recommended app background |

## Favicon integration

Serve `favicon-16.svg` for 16px tabs and `logo-mark.svg` for 32px and up:

```html
<link rel="icon" type="image/svg+xml" sizes="16x16" href="/favicon-16.svg" />
<link rel="icon" type="image/svg+xml" sizes="32x32" href="/logo-mark.svg" />
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
```

## Theme override for the lockup

If the app toggles themes with a class or data attribute (e.g. `[data-theme="dark"]`)
rather than OS `prefers-color-scheme`, inline the SVG or set `--inlayr-text` on the
parent container:

```css
:root {
  --inlayr-text: #18191C;
}

.dark,
[data-theme="dark"] {
  --inlayr-text: #F6F6F5;
}
```

## Source

- Root-served favicon/app icons and manifest: `public/`
- Source-only SVGs (bundled): `src/assets/images/`
- PWA manifest: `public/site.webmanifest`
- Raster concept sheet: `docs/assets/branding-app-icon-primary-mark.png` (864 × 1152)
