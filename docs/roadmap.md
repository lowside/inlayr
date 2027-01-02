# inlayr roadmap

Living document. Ordering is the owner's call; scope and acceptance criteria live
in `docs/specs/`. Architecture decisions are recorded in `docs/decisions.md`.

## Direction

The [product charter](charter.md) says who inlayr is for, what it should do well,
what it will not do and how ideas are approved. Flat faces are the first and main
use; curved faces are a goal. Opening older project files is best effort, with a
notice when a change alters or cannot open one.

### Public beta readiness — proposed, not released

A first-time maker should be able to try the demo, save a recoverable job and check a downloaded file before printing. Each row is reviewed separately against staging. A valid mesh can overlap another mesh. Neither a sealed edge trim nor a successful XML parse establishes slicer compatibility.

| ID | Job and acceptance criteria | Existing contracts |
|---|---|---|
| G | Measure the downloaded pocketed file. Check closed meshes separately from pairwise shared volume and the flush slab's material balance. Exercise deliberate overlap, holes, partial clipping, contact, raw source, bands and dense artwork. Name intersecting groups without altering artwork, blocking export or changing paint order. | [Baseline](specs/0001-baseline-inlay.md), [pockets](specs/0002-pocket-export.md), [example](specs/0018-example-loader.md), [underprint](specs/0025-underprint-layers.md) |
| S | Import identical hash-identified exports in Bambu Studio, OrcaSlicer and PrusaSlicer. Document exact versions, choices, repair, registration, names, colours, manual steps and layer evidence for the demo, small coupon, raised text, holes, bands and two faces. Check a slicer-authored input separately. Mark unobserved results untested. | [Materials](specs/0009-material-mapping.md), [3MF input](specs/0017-3mf-model-import.md) |
| R1 | Protect unsaved edits on close, reload and replacement. Cancel or failure retains the job. Only a successful project save or undo to the saved content makes edited work clean; a 3MF download does not. | [Project](specs/0003-project-file.md), [example](specs/0018-example-loader.md) |
| R2 | Offer local restore or discard, not automatic replacement. Debounce drafts in IndexedDB using the existing reader/writer; isolate tabs, preserve manual save on quota or corrupt data, migrate old files, explain retention and deletion, and test that no work leaves the browser. | [Privacy](specs/0021-privacy.md), [preferences](specs/0022-preferences-store.md) |
| U | At 1280×720 and 1280×900 keep the primary action, scope and scrollable warnings reachable by keyboard, with Generate unaccented until a face holds artwork and a state line that names the project state including a stale result (spec 0041 amendments). At 390×844 show the demo and desktop guidance. Retain the full demo alongside an introduction using at most four colours including the part. | [Sidebar](specs/0012-sidebar-layout.md), [support](specs/0020-browser-support.md), [welcome](specs/0024-welcome-dialog.md) |
| D | Set width or height before rotation and clipping, aspect locked initially. Measure a 25 mm result in exported local coordinates. Cover inches, both mirrors, rotation, scope, undo and reopening. Compare demo and import; fit with a margin or centre on request, never reposition old jobs on open. | [Handles](specs/0008-handles.md), [units](specs/0023-unit-preference.md), [layout](specs/0014-copy-paste-mirror-layout.md) |
| I | Tell the maker what an SVG import left out, changed or added, beside the artwork it came from, import straight stroked lines and give every stroke its true outline. Notes survive Generate, a nudge and a failed import, name the file, and never push a wall warning out of the folded list. Older projects open as saved where possible; inlayr says so when they cannot (best effort). | [0039](specs/0039-svg-diagnostics.md) Part 1, [0034](specs/0034-multi-svg-workflow.md) |
| V | Rehearse first use and editing a saved job; independently review geometry and data loss, reproduce findings and retest corrections. Separate app checks, slicing, physical prints and maker feedback before choosing invited or wider access. | [Play scenarios](../.agents/play-profile.md) |

Row S has an advisory CI check: [OrcaSlicer slices two exports](slicer-compatibility.md#automated-check-orcaslicer-in-ci). It does not block a merge, and the manual imports are still needed.

Material slots, group colours, per-body clipping, independent artwork copies and multiple SVGs have shipped ([0009](specs/0009-material-mapping.md), [0029](specs/0029-group-colour-editing.md), [0032](specs/0032-object-scoped-inlay.md), [0033](specs/0033-apply-artwork-to-face.md), [0034](specs/0034-multi-svg-workflow.md)). Recheck exports and project recovery after a format change. **[0039](specs/0039-svg-diagnostics.md) Part 1 is a release gate** (owner, 2026-12-25; implemented): a maker must be told what an SVG import left out, changed or added, and straight stroked lines must import. Filament-slot merging (0038) and print hints (0037) are not gates. Templates, batch jobs, exploded views, curved faces and vendor-specific export are outside this launch.

## Horizons

### P0 — finish the current job (ship-quality for one user)

| # | Item | Spec | Why |
|---|------|------|-----|
| 1 | **Pocket export** — cut each inward insert's volume out of the source and emit inserts, so the 3MF is print-ready (no seat gap: the print fuses into one solid) · **done** | [0002](specs/0002-pocket-export.md) | Today the source and inserts overlap; the pocket subtraction still happens in CAD |
| 2 | **Project file** — save/open model + SVG + groups + placement · **done** | [0003](specs/0003-project-file.md) | Every reload destroys the work; reopening a job weeks later is impossible |
| 3 | **Baseline lock** — pin existing behaviour with tests so P0 work cannot regress it, including curved-edge overlap · **done** (AC1–AC5 all asserted in `test/geometry.test.ts`) | [0001](specs/0001-baseline-inlay.md) | The tool's core (intersect to follow a chamfer) already works; it must not silently change |

### P1 — the next real jobs

| # | Item | Spec | Why |
|---|------|------|-----|
| 4 | **Multi-face with different artwork per face** · **done** (project files are version 2; version 1 opens as one face) | [0004](specs/0004-multi-face.md) | Parts often come in pairs or need art on both sides |
| 5 | **Clearance offset** — per-group outward/inward gap in mm · **done** | [0005](specs/0005-clearance.md) | Makes the tool useful for wood/acrylic inlays |
| 6 | **Undo/redo** for placement, group and face edits · **done** | — | Needed before multi-face made mistakes expensive |

### P1.5 — UI polish (owner request, 2026-12-12)

Two things are unintuitive in daily use. Both are about *seeing* the tool state
rather than about geometry, so they can be built and verified without touching
the clipper.

| # | Item | Spec | Why |
|---|------|------|-----|
| 10 | **View cube** — a real orientation widget: a labelled cube with FRONT/TOP/LEFT faces, click a face to look at it, arrows for 90° turns, home to fit the model · **done** | [0007](specs/0007-view-cube.md) | The current nav is seven text buttons (`ISO/T/B/F/BK/L/R`). Fusion's cube answers "which way am I looking, and where is the face I want" at a glance; nine letters do not |
| 11 | **Transform handles that read as handles** — larger grab targets, distinct cursor per operation, visible anchor for rotate, live readout while dragging. Per-axis stretch on Alt+edge via `Placement.scaleX`/`scaleY`, project version 6 · **done** (shipped: `HANDLE_PIXELS = 12`, `HANDLE_HIT_PIXELS = 14`, `src/app/viewport.ts`) | [0008](specs/0008-handles.md) | At the time, corners were 9 px squares with an 11 px hit radius, all three operations shared one grab area, and nothing said which control you were over. Every mis-grab read as a bug |

### P1.5b — found by the 2026-12-12 play review

Two walks (first-run, edit-and-export) produced 20 findings; five were defects and are
fixed. These are the ones that are design work rather than bugs.

| # | Item | Why |
|---|------|-----|
| 13 | **Face-pick affordance** — highlight the planar face under the cursor, and say why the artwork picker is disabled · **done** | Walkers could not tell whether any click worked or a specific "flat face" had to be found, and the disabled picker gave no reason |
| 14 | **Copy in the user's words** — "free edges" → "watertight", "source"/"clipping" → plain terms, status that says what to do next · **done** (the 3MF body, first left as `Source`, is named `Model` since spec 0045; owner, 2026-12-25) | Walk steps 14–15: the status described mesh internals and never named the next step |
| 15 | **Show what is open** — loaded model and artwork names beside their pickers, project name in the title · **done** (`test/e2e/open-state.test.ts`) | A returning user could not confirm which project was loaded; the name lived only in a status line that scrolled away |
| 16 | **Export naming** — name the download after the open project or model, not `artwork.3mf` · **done**: `<project or model>-pocketed.3mf` or `-inlay.3mf`; Save proposes the same name | Both walks asked whether the file held the model with the inlay or only the artwork |

### Fixed after the same review

- **Z-fighting on a flush insert** — fixed with `polygonOffset` on the preview
  material, verified in an ISO screenshot. The exported mesh was never affected;
  only the viewport depth test was.

| # | Item | Spec | Why |
|---|------|------|-----|
| 17 | **Sidebar layout** — the Text form behind a collapsed row, group cards folded in All groups scope, labelled GROUPS/EXPORT sections · **done** | [0012](specs/0012-sidebar-layout.md) | Both walks scrolled a sidebar where Text sat in the main flow and every group card showed its full form; Generate dropped below the fold |
| 0013 | **Result view** — after Generate the viewport shows the generated bodies; "← Edit placement" toggles back, and any edit returns automatically · **done** | [0013](specs/0013-result-view.md) | The user could not see what they had made without exporting and reimporting it elsewhere |

### Fixed after the 2026-12-24 play review

- **Dropped files** open in the app instead of being downloaded or opened by the
  browser ([0012](specs/0012-sidebar-layout.md) AC9).
- **Wall warnings** no longer miss a depth exactly equal to the wall because of
  float rounding ([0016](specs/0016-wall-thickness-warnings.md) AC2).
- **The face tint** no longer shows through the part from below
  ([0011](specs/0011-hover-and-selection.md)).

### P1.6 — Units (owner request, 2026-12-14)

Two rows, in this order: the second needs the first's single stored document.

| # | Item | Spec | Why |
|---|------|------|-----|
| 22 | **Preferences object** — one versioned `localStorage` document behind one read/write API with change events, absorbing the `welcomeDismissed` flag · **done** | [0022](specs/0022-preferences-store.md) | Each remembered setting otherwise adds its own key, its own read/write path and its own sentence in the privacy dialog |
| 23 | **Units toggle** — millimetres or inches on user-visible dimensions, persisted per device; geometry, project files and exports stay in millimetres · **done** | [0023](specs/0023-unit-preference.md) | Calipers and print notes arrive in inches, so every number is converted by hand before it is typed |

### P1.7 — print colour and depth control (owner request, 2026-12-14)

Three rows, in this order: the first two add group-level colour volumes (bodies at
the group's own depth, project version 7, pocket still free of seat allowance);
the third is the formulation every depth in the app is entered in.

| # | Item | Spec | Why |
|---|------|------|-----|
| 0025 | **Underprint layers** — one or two base-colour layers past a group's extrusion depth, per group · **done** | [0025](specs/0025-underprint-layers.md) | Translucent inlays on a dark part show the part's colour through the insert, so clear red prints as maroon. The base has to be modelled and pocketed with the insert or the slicer has nowhere to put it |
| 0026 | **Outline around the overall shape** — a solid border of a chosen width on the outer edge, the inner edge or both, running around the union silhouette of groups that touch or intersect, with holes outlined on their own perimeter · **done** | [0026](specs/0026-group-outline.md) | A keyline reads as a finished mark, and the border has to follow the shape the maker sees rather than one group at a time; today the only section modifier grows the fill as well |
| 0027 | **Depth as layer height × count** — enter and read an extrusion as printer layers, per group with a device default, while millimetres stay the stored truth · **done** | [0027](specs/0027-extrusion-layer-form.md) | A slicer deposits whole layers, so a 1.25 mm floor becomes 5 or 6 by the printer's choice; the maker does that division by hand today, for every group |

### P1.8 — colour control (owner request, 2026-12-15)

Two rows, independent of each other. Neither adds a project field: the first is a
device preference, the second edits colours the project already stores. They
seed the print assignments in spec 0009; subsequent edits are independent.

| # | Item | Spec | Why |
|---|------|------|-----|
| 0028 | **Model colour** — a Settings colour picker for the colour the model itself exports and previews in, remembered on the device; today's blue-grey `#aab5c4` stays the default · **done** (BambuStudio mapping awaits owner verification) | [0028](specs/0028-source-colour.md) | The part always opens in the slicer as grey whatever it prints in, so it is re-assigned by hand on every export; a slicer that matches colours to filaments needs the spool's real colour to find |
| 0029 | **Group colour editing** — bulk apply, job palette, pick from artwork or screen where supported, colour names, replace everywhere, and keep colour through moves and merges · **done** | [0029](specs/0029-group-colour-editing.md) | Set up several groups for the same filament without editing each card or losing the chosen colour when regrouping by hand |
| 0030 | **Robots and sitemap** — publish `robots.txt` (RFC 9309: neutral `User-agent: *` with `Content-Signal: ai-train=no, search=yes, ai-input=no`, `Allow: /` / `Disallow: /api/`, plus the owner's AI policy — search crawlers `OAI-SearchBot`/`Claude-SearchBot` mirror `*`, training crawlers `GPTBot`/`ClaudeBot`/`Google-Extended` are `Disallow: /`) and `sitemap.xml` (Sitemaps 0.9, the one canonical app URL) from `public/`, so `/robots.txt` and `/sitemap.xml` stop falling through to the SPA fallback's `text/html` 200. `Sitemap: https://inlayr3d.com/sitemap.xml` references the published sitemap (owner requirement: a published sitemap is always referenced) · **done** | [0030](specs/0030-robots-sitemap.md) | Before this, both URLs answered `index.html` as `text/html`, which is neither the RFC 9309 plain-text format nor crawlable XML, and there is no crawl policy |

### P1.9 — agent-facing content negotiation (2026-12-16)

| # | Item | Spec | Why |
|---|------|------|-----|
| 0031 | **Markdown content negotiation** — `GET /` answers `text/markdown` for agents that name it in Accept: page metadata plus the app's own product/help copy (`site-text.ts`, pinned to `src/app/main.ts` by a sync test), `Vary: Accept`, 406 only when every offered type is `q=0`; browsers keep HTML unchanged, no Cloudflare paid Markdown service involved · **done** | [0031](specs/0031-markdown-negotiation.md) | The page's body is an empty SPA mount point, so an agent fetching it as Markdown got a shell; the paid Cloudflare setting was the only offered path |

### P2.1 — multi-body artwork (owner report, 2026-12-17)

A read-only requirements report on object-scoped inlay investigated three
requests and verified six Manifold-4.0.0 experiments against this repo's own
dependency. The initial body identity is a connected shell, not an imported
object name. STL position welding can join touching parts.

| # | Item | Spec | Why |
|---|------|------|-----|
| 0032 | **Object-scoped inlay** — owning body by default for new faces, optional whole source; separate pocketed source objects and per-body split counts; a sealed cavity stays with the body around it · **done** | [0032](specs/0032-object-scoped-inlay.md) | Avoid a second shell on a neighbour; version 8 preserves older prints |
| 0033 | **Apply artwork to another face** — independent copies of all SVGs and layout as-is or mirrored on X or Y · **done** | [0033](specs/0033-apply-artwork-to-face.md) | Make a matched pair while retaining target colours and text |
| 0034 | **Multi-SVG workflow** — editable, atomic assignment to distinct faces (C1), additive SVG lists and per-artwork stroke mode (C2, version 9) · **done** | [0034](specs/0034-multi-svg-workflow.md) | Load a pair together or add several designs to one face |


### Decided proposals (owner, 2026-12-25)

All six recommendations were accepted on 2026-12-25, so none of these carries an open question. Order:

1. [0039](specs/0039-svg-diagnostics.md) — say what an SVG import left out, changed or added.
   **Part 1, the public-beta release gate, is implemented** (project version 13), including straight
   stroked lines and correct outlines for every other stroke. **Part 2**, which stops importing shapes
   the file does not show, is implemented (project version 14).
2. [0038](specs/0038-colour-consolidation.md) — **"Merge slot into…" only** · **done**. Print slots, slot
   colours, bulk Apply and Replace everywhere already cover the rest of the first draft.
3. [0037](specs/0037-printability-hints.md) — thin-floor hint **on by default below 0.4 mm,
   adjustable**; **narrow pieces are a later opt-in**; the layer-alignment check is dropped, since
   group cards already show an off-grid depth and offer Snap.
   **Part A (thin-floor hint) is done**; Part B (narrow pieces) is open.

The owner also approved the two layout designs on 2026-12-25:

| Spec | State |
|---|---|
| [0041](specs/0041-action-bar-status-centre.md) | **owner-approved v5 with four amendments**: Generate unaccented until artwork, a state line reading No model loaded / No unsaved changes, the stale cue in that line, and the desktop sidebar footer moved into More and Help with the Beta badge, while the phone keeps its links. Increments 1–2 and the amendments are implemented. |
| [0042](specs/0042-depth-direction-scope.md) | **owner-approved and implemented** (project version 12) |
| [0043](specs/0043-first-use-cues.md) | **owner-approved and implemented**: first-use cues in the state line, the action accents, the example messages, Placement and Help (findings 2, 8, 15, 20) |
| [0044](specs/0044-apply-artwork-disclosure.md) | **implemented** (findings 12, 13, 14 — apply-artwork disclosure and multi-file guard) |
| [0045](specs/0045-sidebar-legend-polish.md) | **implemented** (findings 21, 22, 24, 25, 27 — card scroll, section markers, legend, Discard, face count, colorWarnings) |

### P2 — later

| # | Item | Spec | Why |
|---|------|------|-----|
| 7 | **Text support** (via font-to-path) · **done** (opentype.js, bundled Atkinson Hyperlegible Bold under OFL 1.1; project files are version 3) | [0006](specs/0006-text.md) | Most common artwork people have; currently "convert to paths first" |
| 12 | **Hover preview / selection highlight** for a group under the pointer · **done**, including the click-and-hold picker for overlapping groups, and the three-rank visual language below (AC11–AC14) | [0011](specs/0011-hover-and-selection.md) | With several groups overlapping, a drag currently grabs *the active group*, whichever that is. Hover feedback would make the target unambiguous |
| 8 | **Print-ready material mapping** — project slots, preview, standard 3MF materials and legend implemented (version 10); **OrcaSlicer filament mapping done** and checked by the owner in both windows (2027-01-01); the AC10 record is partial and AC11 unverified | [0009](specs/0009-material-mapping.md) | Bambu Studio takes filaments and colours; OrcaSlicer takes filament numbers and shows its own palette (accepted, [#158](https://github.com/lowside/inlayr/issues/158)). A chosen colour, and each colour split **By fill colour**, prints in its own slot. Private extruders remain probe-only |
| 9 | **V-bit / chamfer profile** for engraved lettering · **deferred, out of scope** (owner, 2026-12-12) | [0010](specs/0010-vbit-profile.md) (deferred) | Engraving is a secondary job and wants a V floor, not a flat one |
| 0047 | **Curved faces** — flat faces come first; round walls next, then more complex curvature. Round walls: **Follow the surface** takes inward artwork around them · **done in `next`** (2027-01-01, [PR 179](https://github.com/lowside/inlayr/pull/179)); more complex curvature remains. [Known limits](#known-limits--round-walls-0047) | [0047](specs/0047-wrap-onto-cylinder.md) | A flat inlay pushed into a round wall is deep in the middle and shallow at the sides |
| — | **Preserve first-class imported body identities** — explore retaining source body identities separately from derived mesh components, after initial object-scoped inlay | — | Derived components cannot distinguish STL bodies fused by position welding, and import currently drops 3MF body identity |

### Known limit — text STL numbers

A new text STL with a damaged number is refused on load. Numbers with negative
exponents are read as written, and a saved project that an earlier version read
wrongly opens corrected with a notice ([0048](specs/0048-correct-readers.md),
ADR-0043) · **done in `next`**.

### Known limits — round walls (0047)

- A part cut after it was meshed, such as a cup with a drilled hole, can give a partial wall: a strip where the
  surface is whole is left out. inlayr now warns when artwork reaches past the wall that was found.
- Where the facets do not line up with the wall's axis, a pocket can come out up to 0.17 mm shallower than set
  (named in a warning above 0.05 mm).
- A wall of 1.2 million triangles takes seconds: measuring runs for about 5–8 s with a message and **Cancel**;
  the switch and Generate then hold the page for seconds, with a message that cannot be cancelled.
- An ellipse close to a circle can be read as round.

### Since 0.2.0

**Released in 0.2.1** (done): the fixes for preview order, outline conflicts,
clicks that moved artwork, shift-click on the model, mirrored paste, X and Y in
face millimetres, overlap warnings and slot names.

**In `next`, not yet released** (the project format there is version 17):

| Item | Spec | Status |
|---|---|---|
| Files read correctly: text STLs and mirrored 3MFs as written ([PR 144](https://github.com/lowside/inlayr/pull/144), project version 15); SVGs as drawn, with an offer to correct saved ones ([PR 178](https://github.com/lowside/inlayr/pull/178)); curves, arcs and millimetre lengths ([PR 187](https://github.com/lowside/inlayr/pull/187)) | [0048](specs/0048-correct-readers.md) | done 2027-01-01 |
| Follow a round wall with inlaid artwork (project version 17, [PR 179](https://github.com/lowside/inlayr/pull/179)) | [0047](specs/0047-wrap-onto-cylinder.md) | done 2027-01-01 |
| Selected groups move, turn and resize together ([PR 177](https://github.com/lowside/inlayr/pull/177)) | [0051](specs/0051-selected-groups.md) PR 1 | done 2027-01-01 |
| **By fill colour** prints as drawn: at most 8 extra groups, at most 5 million points compared, a progress message, and curves flattened to the drawing's size ([PR 155](https://github.com/lowside/inlayr/pull/155)) | [0056](specs/0056-colours-as-drawn.md) | done 2027-01-01 |
| Edit text after placing it | [0049](specs/0049-edit-text.md) | done |
| Swap a drawing and keep its settings | [0050](specs/0050-swap-drawing.md) | done |
| Whole flat face selected wherever it is clicked (project version 16, [PR 159](https://github.com/lowside/inlayr/pull/159)) | ADR-0044 | done 2027-01-01 |
| Cheaper overlap check on detailed artwork ([PR 161](https://github.com/lowside/inlayr/pull/161)) | — | done 2027-01-01 |
| Slot tidy: a colour change drops the slots it empties, and apply keeps chosen colours ([PR 162](https://github.com/lowside/inlayr/pull/162)) | [0009](specs/0009-material-mapping.md) | done 2027-01-01 |
| Each part on its own filament in OrcaSlicer | [0009](specs/0009-material-mapping.md), [0054](specs/0054-one-object-export.md) | done |
| Zero step 1: X and Y measured from the middle of the face ([PR 171](https://github.com/lowside/inlayr/pull/171)) | [0053](specs/0053-measure-from.md) | done 2027-01-01 |
| Keyboard face picking ([PR 172](https://github.com/lowside/inlayr/pull/172); VoiceOver not run) | [0055](specs/0055-keyboard-face-choice.md) | done 2027-01-01 |
| Outline reasons, the model and controls stay in view ([PR 160](https://github.com/lowside/inlayr/pull/160)) | — | done 2027-01-01 |
| Overlap warning and outline reason readable on a phone ([PR 174](https://github.com/lowside/inlayr/pull/174)) | [0041](specs/0041-action-bar-status-centre.md) | done 2027-01-01 |
| SVG shapes the file hides or never paints are left out on import (project version 14) | [0039](specs/0039-svg-diagnostics.md) Part 2 | done |
| Thin-floor hint under an inlay | [0037](specs/0037-printability-hints.md) Part A | done |
| Merge one filament slot into another | [0038](specs/0038-colour-consolidation.md) | done |
| No permanent test covers wrapped artwork together with the draft preview (PR 179 review) | [0047](specs/0047-wrap-onto-cylinder.md) | open |
| The Chromium outline comparison can miss a dropped curve point ([#188](https://github.com/lowside/inlayr/issues/188)) | [0048](specs/0048-correct-readers.md) | open |

**Still open:**

| Item | Spec |
|---|---|
| Zero steps 2 and 3: show the zero while in use, then measure from a hole | [0053](specs/0053-measure-from.md) |
| Reading files correctly: files exported from Inkscape, Illustrator and Figma (AC9) and the three upgrade (AC16) | [0048](specs/0048-correct-readers.md) |
| Select in Files for selected groups (PR 2, AC22 to AC25) | [0051](specs/0051-selected-groups.md) |
| Curved faces beyond straight round walls: cones, domes, insides of holes, raised artwork | [0047](specs/0047-wrap-onto-cylinder.md) |
| Whole-wall tint, dragging and handles along the wall (proposed, not built) | [0052](specs/0052-round-faces.md) |
| The "choose Yes" sentence after export | [0054](specs/0054-one-object-export.md) |

### Won't do (deliberately)

The list is the charter's [What it will not do](charter.md#what-it-will-not-do),
including:

- **Mesh editing** (moving vertices, sculpting). Groups are SVG-level.
- **A hosted multi-user service**, accounts or cloud sync.
- **Uploading models or artwork** for processing.
- **Private slicer metadata** in normal exports.
- **Undo for boolean results.** Generating bodies is deterministic and cheap to
  re-run; undo is for authoring state, not derived meshes.

### Test layers

| Layer | Command | Covers |
|---|---|---|
| Unit / geometry | `npm test` (fast, no browser) | group state, clipping, pockets, projects, workspace, undo, text outlines |
| Browser (e2e) | `npm run test:e2e` (Playwright Chromium) | face picking, multi-face artwork, drag, undo, typed text — the flows unit tests cannot see |

Clicks in e2e target a spot on a named face through the app's own projection
(`window.inlayr`), so a failure means broken behaviour rather than a mis-aimed pixel.

## Consolidation after the parallel features (2026-12-12)

Five features were built in parallel and merged. The merge surfaced real overlap:

- `relativePlacement` and `faceDeltaToLayer` were the same rotate-then-divide
  maths for two intents. Now `toLayerUnits`, with `relativePlacement` composing it.
- The group list had become the densest UI in the app. It lives in
  `src/app/group-rows.ts` behind a `GroupRowContext`.
- Five test files had each grown the same frame, rectangle, face and box. One
  `test/fixtures.ts` now owns them.

Left deliberately, with reasons:

- **The export path** (`output()`, `download()` and the two export handlers) moved
  to `src/app/export.ts` when export naming (R16) changed it.
- **Project files have a version hop per shipped field change** (v1 through v17
  today). That is correct, not debt: each hop has a test and none was renumbered.

Line counts and test counts are deliberately not recorded here: they rot within a
week. Ask the tree instead — `wc -l src/app/main.ts`, `npm test`,
`npm run test:e2e`.

## Current state (2026-12-12)

Owner's workflow is covered end to end: place artwork on one or more faces,
generate, export a pocketed print-ready 3MF, save and reopen the job, undo
mistakes. The suites (`npm test`, `npm run test:e2e`) also cover a real stroked
SVG (`Ruby-Aviator-white-top - stroked.svg`), a 15-group synthetic file, and a
two-face box (separate SVGs per face, face-prefixed 3MF body names, project
round-trip, undo of drags, field edits, group and face deletes).

Clearance (0005) is done — project files gained `clearance` at version 4, and the
current writer emits **version 17** (round wall and **Follow the surface** at 17; whole flat face at 16; corrected model reading at 15; shapes the file does not show left out at 14; pinned SVG reading at 13; depth form and exact restoration ruler at 12; restoration fields at 11; material mapping at 10; signed depth at 5; per-axis scale at 6);
per-group clearance survives save/open. The P1.5 UI work (0007, 0008) and the
P1.5b fixes from the play review (R13-R16) have since shipped.

## Beta polish (2026-12-13)

| # | Item | Spec | Done |
|---|------|------|------|
| 18 | **Example loader** — bundled slab STL + the inlayr logo lockup SVG (six fill groups); Load example button in the Welcome dialog and Help (not the left panel); same code path as user upload | [0018](specs/0018-example-loader.md) | ✓ |
| 19 | **Help / Footer / Feedback** — Help dialog (5-step quick start, concepts, limitations, shortcuts), slim footer with Beta badge + version string injected at build, feedback form → GitHub issue via a Worker route, SHOW_SOURCE_LINK for AGPL compliance | [0019](specs/0019-help-footer-feedback.md) | ✓ |
| 20 | **Browser support** — WebGL2/WASM/Fetch detection at startup; full-page panel naming what is missing; WebGL context-loss + WASM-init-failure handlers; dismissible small-viewport notice (< 1000 px or coarse pointer) | [0020](specs/0020-browser-support.md) | ✓ |
| 21 | **Privacy** — network audit (zero cross-origin requests on the unconfigured dev server); privacy dialog stating facts (local processing, no cookies, `sessionStorage` notice flag + `localStorage` welcome flag, optional analytics, Turnstile for feedback); no-cross-origin e2e test | [0021](specs/0021-privacy.md) | ✓ |
| 0024 | **Welcome dialog** — first-run modal: one-line description, three steps, the example, a Learn-more hand-off to Help, and a "Do not show this again" opt-out; the only storage write is `welcomeDismissed`, and only when the box is ticked | [0024](specs/0024-welcome-dialog.md) | ✓ |

## Selection clarity (owner report, 2026-12-16)

> "the highlighting when selecting e.g. different groups is not at all
> intuitive, I can't tell what's being actually selected and what isn't."

The state existed but only one thing was ever drawn: hover replaced the active
group's outline instead of adding to it, and a multi-selection was invisible on
the model. Fixed as one visual language rather than a tweak — the same three
ranks on the model, the group cards and the picker (ADR-0037):

| Rank | Meaning | On the model | On the card |
|---|---|---|---|
| Active | the group the handles, Placement fields and Active-group scope edit (`selectedGroupIds[0]`, or the first group before any click) | solid accent outline, own colour lit | solid accent border, filled disc, "Active group · …" |
| Also selected | ⇧-click / ⇧+Enter extras, what "From selection" merges | dashed accent outline | dashed border, hollow ring, "Also selected" |
| Hover / pick candidate | the group under the pointer, or the picker row the arrow keys are on | fine white dotted outline, no tint | (hover only; the picker badges the row that is already active) |

Pattern and weight carry the rank, so nothing depends on telling two hues apart;
each overlay draws a dark halo so its pattern reads over a saturated group colour;
group cards gained focus, Enter/⇧+Enter selection and `aria-current`, and the
picker gained `aria-activedescendant` plus an "active" badge. A group that exports
nothing now says why ("No body (depth 0 mm)" / "Hidden") instead of only fading.
**Updated by spec 0042:** badge text is now "Excluded · saved <depth>", "Excluded · no saved depth",
or "Hidden · excluded" with the same saved-depth detail; "No body (depth 0 mm)" is superseded.
Behaviour is unchanged: hover still selects nothing, Escape still leaves the
selection alone, and no path re-clips geometry.

## Deferred UI review outcomes

Findings from the 2026-12-13 UI/UX review:

- **B1, R2, B2, B3, C3** — canvas feedback keeps live wall risks separate from previous trims, stale output, errors and progress. Latest export retains filament colours and body names · **done** ([warnings](specs/0016-wall-thickness-warnings.md), [legend](specs/0009-material-mapping.md)).
- **R3** — scope decoupling, folds preserved across scope switches, scope radio above fields · **done** (spec 0042 §1).
- **R4** — depth and direction grouped and explained on each group card · **done**. Direction dropdown removed; signed layer counts in both editors (spec 0042 §2).
- **R6** — viewport chip (two-way "Generated result · Edit placement" / "View result") at canvas top-left; hold-to-pick hint near pointer on first multi-group press · **done** (Increment 1, spec 0041 A, D).
- **R8** — Go to group reveals the owning face and card and focuses distance or layer count without changing values · **done** ([warnings](specs/0016-wall-thickness-warnings.md)).
- **R7** — exact reclip on release remains manual. A warm local synthetic measurement took 8–36 ms for 6–30 simple groups but 187 ms for one 200-ring group; automatically blocking after every release is not safe for complex artwork. The Draft preview toggle remains available.
- **R9** — face layout actions folded into a disclosure; Mirror Y exposed alongside X · **done**.
- **R10** — in-app group naming dialog · **done** (both naming paths share the same in-app dialog, spec 0042 §5). Include in export checkbox, exclusion restoration, project version 12 (spec 0042 §3).
- **C1** — export wording explains the uncut model and overlapping inserts · **done**.
- **C2** — sidebar shrinks on narrow windows and can be collapsed · **done**.

## How features get added

1. An idea is approved as the charter's [How ideas are approved](charter.md#how-ideas-are-approved) describes.
2. Write or update a spec in `docs/specs/` with testable acceptance criteria.
3. Add it to a horizon here with a one-line reason.
4. Implement, with the ACs as tests where the behaviour is pure state or geometry.

Anything not on this page is not planned, however reasonable.
