# 0029 — Colour editing for groups: bulk apply, palette, eyedropper, names

**Status:** implemented · **Horizon:** P1.8 · **Owner need:** 2026-12-15 — the owner
asked for a colour picker to change the colours of groups and SVG objects, and
whether the one that exists should be improved or extended. A group already has
a swatch. What it lacks is everything around it: setting several groups at once,
reusing the colours already in the job, taking a colour from the artwork or the
screen, and saying in words what a hex is. Underprint layers (spec 0025) and
outlines (spec 0026) added two more swatches per group, each with its own colour
rule, so the number of colour edits per job has roughly tripled.

**With spec 0009:** swatches, names, palette, picks and replacements show and
set print colours. Each band also has a print slot selector. The source chip
uses the project's selected source slot. A colour edit moves the band to a slot
of that colour (0009, "Choosing a colour chooses a slot"). It never rewrites the
original SVG or another group's print colour.

> **Amendment (spec [0045](0045-sidebar-legend-polish.md), 2026-12-25):** the shared-colour notices
> compare print slots, not artwork colours, because the export assigns filaments by slot (spec 0009).
> The rules and AC8 below are updated.

> **Amendment (2026-12-31):** colour edits used to change only the stored artwork colour, so a chosen
> colour did not print. They now choose the print slot, and a group with several artwork colours says
> that it prints in one. Feature 5, feature 7, AC1, AC9 and AC11 below are updated.

## Before this change

Baseline on `staging`:

| Fact | Where |
|---|---|
| **The app assigns one colour per group.** `Group.color` is one hex, and every body the group exports at its own depth carries it | `Group`, `createGroup`, `src/core/groups.ts`; `bandsOf` gives band 0 `group.color` |
| A group's underprint layers each carry their own hex, and its outline carries one more; each is its own body | `UnderLayer.color`, `Outline.color`, `bandsOf`, `planOutlines` |
| Every artwork object has its own colour — its fill, or its stroke when it is stroke-only — read from the SVG | `Artwork.color`, `colorOf`, `src/core/svg-artwork.ts` |
| Object colours are used **only to seed groups**: `By fill colour` groups by them, `One per object` gives each group its object's colour, and a new group, a move or a merge takes the most common one (`dominantColor`; by area shown since [0056](0056-colours-as-drawn.md)). They are never exported and never drawn once a group exists | `groupsByColor`, `createGroup(object.name, [object], object.color)`, `moveObjects`, `mergeGroups` |
| So the group colour **already overrides** the artwork's fills, for preview and export alike, and the SVG text is never rewritten: the project stores the original artwork and `group.color` beside it | `serialize`, `src/core/project.ts` |
| **A move or merge discards a chosen colour.** `moveObjects` sets the destination's colour to `dominantColor` of its new objects, and `mergeGroups` does the same for the merged group, whatever the user picked | `src/core/groups.ts` |
| Regrouping by fill colour or by object rebuilds every group from the artwork, so it also discards chosen colours (it is a regroup, and undoable) | `#byColor`, `#byObject`, `src/app/main.ts` |
| Text groups start black | `TEXT_COLOR = '#000000'`, `src/core/text.ts` |
| A group's swatch is a native `<input type="color">` titled "Dominant fill colour". Each `input` event is one coalesced undo entry per group (`checkpoint('color:<id>')`) and re-queues the preview | `src/app/group-rows.ts` |
| Layer and outline swatches are the same native control, coalesced the same way | `.layerColor`, `.outlineColor` |
| The only colour warning is an outline in its group's own colour ("will not show"); it warns and never refuses. A layer in its group's colour, or two groups in one colour, get no message | `sameColourWarning`, `src/app/group-rows.ts` |
| The groups in one outline cluster must agree on outline colour (and width, edges, material), or the band is refused by name and the cluster exports without it | `outlineConflict`, `src/core/geometry.ts`, ADR-0027 |
| Groups are selectable per face — click, ⇧-click range — and the selection drives merge and the handles; nothing else acts on it | `face.selectedGroupIds` |
| Group names come from a 19-entry table of CSS-style names at creation (`Red`, `Navy`), else `Color #abcdef`. The name never changes when the colour does | `colorName`, `COLOR_NAMES` |
| `write3mf` writes one `<base>` per distinct hex, so two groups of one hex are one material in the file and one filament in a colour-matching slicer | `src/core/threemf.ts`; spec 0009 tier B |
| The browsers spec 0020 recommends are current Chrome, Edge, Firefox and Safari; the `EyeDropper` web API exists only in Chromium (Chrome, Edge) | `docs/specs/0020-browser-support.md`; the API's availability is from MDN, not tested here |

So the honest answer to the owner's question is: **extend the existing swatch,
do not add a second picker.** The group colour is already the override; what is
missing is reach (many groups, the right colour quickly) and feedback (what a
colour choice does to the print).

## Story

As the maker, I want to set one colour on several groups at once, pick from the
colours already in my job or in my artwork, and see each colour's name, so that
setting up a four-filament job is four decisions rather than twenty swatch
drags, and a colour I chose is not lost when I move objects between groups.

## One colour or many, and the colour rules

A colour edit lands on one of three targets on a group, and each already has a
rule. This spec keeps every rule and makes the edits reach more groups.

| Target | Bodies it colours | Existing rule a bulk edit must respect |
|---|---|---|
| **Fill** — `group.color` | The insert (band 0) | None today; AC8 adds a shared-slot notice |
| **Base layer N** — `group.underprint[N-1].color` | That underprint band (spec 0025) | None today. A base on its own group's slot is a wasted band: the print looks like a thicker insert. This spec adds a warning, never a refusal |
| **Outline** — `group.outline.color` | The cluster's band (spec 0026) | Every group in one cluster must carry the same outline colour, or the band is refused (ADR-0027) |

**One colour on many groups.** Applying one fill to several groups puts them on
one print slot, so they print as one material. Two consequences the UI must
state, not hide:

- **Touching groups on one slot print as one shape.** The seam between them is
  invisible in print, whatever their artwork colours are. That is often the
  intent (they were split only for depth or placement); the status line names it.
- **An outline on its group's slot** does not show in print. A bulk edit must
  check this for every group it touched, not only the card in view.

**One outline colour across a cluster** is the main reason bulk apply exists for
outlines: a cluster refused for disagreeing colours is fixed today by editing
each card in turn. Applying an outline colour to a selection must offer to
extend it to the rest of each selected group's cluster — `Apply to B and C as
well? They are one shape with A.` — because applying it to part of a cluster
produces exactly the refusal the user is trying to clear. The default is to
extend; the user can decline, and the refusal then stands with its usual name.

**Many colours on many groups** (a palette applied across a selection, one
colour each) is not proposed: it is a mapping, and spec 0009's slot table is the
place a mapping lives. Open question 6.

## Features

Each feature stands alone. The build order is decided (ADR-0030, question 1
below): bulk apply (1), the palette (2) and keeping a chosen colour through move
and merge (6) first — none needs a stored field; colour names (4), the two
eyedroppers (3), replace everywhere (5) and the artwork-colour notice (7) follow.

### 1. Bulk apply over the selection

- When more than one group is selected on the face, the selection toolbar (beside
  **From selection**) shows a **Colour** control: a swatch, a target `<select>`
  (`Fill`, `Base layer 1`, `Base layer 2`, `Outline`) and **Apply**.
  The control also appears for a single selected group with an outline, so the
  maker can reach its whole shape without selecting its neighbours first.
- A target a selected group does not have (no second layer, outline off) skips
  that group and the status line names it: `Applied to A, B; C has no base
  layer 2.` Bulk apply never *creates* a layer or an outline; that stays an
  explicit per-card action, because both change the pocket depth or footprint.
- One Apply is **one undo entry** across every group it touched.
- Scope is the active face's selection. "Every group on every face in this
  colour" is find-and-replace (feature 5), not bulk apply.

### 2. Palette of colours in use

- Every swatch (fill, layer, outline, bulk) opens beside a **palette row**: the
  distinct colours currently used by any exported body in the project — groups,
  layers, outlines and the source colour of spec 0028 — then, separated, the
  distinct fills of the active face's artwork that no group uses.
- The palette is **derived, not stored**: no project field, no version hop. It
  is always the truth of the job, and spec 0009's slot table replaces it when
  that lands (a slot list is a stored palette).
- The name beside a swatch opens the palette. Clicking a chip sets the colour in
  one undo entry; on the selection toolbar it stages the colour until **Apply**.
  The native picker stays available for a new colour.
- Each chip's tooltip is its name (feature 4) and the bodies that use it.

### 3. Eyedropper

Two different pickers, kept apart because they behave differently:

- **From the artwork (all browsers).** A **Pick from artwork** button arms a
  one-shot mode: the next click on a placed artwork object takes that object's
  own SVG colour (`Artwork.color`) into the active target. It uses the existing
  hit test (spec 0011), so it works in every browser spec 0020 recommends, and it
  answers the commonest case — "make this group the colour it was drawn in" —
  exactly, with no screen sampling.
- **From the screen (Chromium only).** Where `window.EyeDropper` exists, a second
  button samples any pixel on screen. Where it does not, the button is absent,
  not disabled (feature detection per spec 0020). A screen sample is a lit,
  shaded pixel, so it is approximate; the help text says to prefer the artwork
  picker for exact colours. Some native colour dialogs carry their own
  eyedropper; inlayr neither relies on nor documents that.
- Escape cancels an armed pick and changes nothing.

### 4. Colour names

- Beside each swatch, the **nearest name** of its hex in a fixed list (the 19
  names `colorName` already has, extended to a small fixed set of common filament
  colours), with `≈` when it is not exact: `≈ Navy`. Distance is RGB Euclidean,
  the measure spec 0009 already proposes.
- The name is **display only**: it is not stored and not written to the 3MF. The
  stored, user-meaningful name of a colour is spec 0009's slot name
  (`PLA Black`), and two naming fields for one colour would disagree.
- A group whose name is still its auto-generated colour name (`Red`,
  `Color #abcdef`) is **renamed** when its fill changes — the name is compared
  against `colorName` of the colour it is leaving, so no flag is stored; a name
  the user typed is never touched. ADR-0032.

### 5. Find and replace a colour

- In the palette, a chip's menu offers **Replace everywhere…**: pick a new colour
  and every fill, layer and outline in the project that prints in the old hex
  changes to it, on every face, as one undo entry. The status line counts the
  bodies changed.
  A cluster outline counts as one body, not one per card. Matching hidden groups
  are updated too. The source is available for picking but its colour stays in
  Settings, outside the project and its undo history.
- This is the "per-face defaults" ask in its useful form: changing what a colour
  *is* across the job. A stored default colour per face is declined (ADR-0033).

### 6. Keep a chosen colour through move and merge

- A move keeps the destination's colour; a merge keeps the first selected
  group's colour (the group whose name it keeps). `dominantColor` then seeds a
  colour only for a group that did not exist before: a regroup, a split, a new
  text group. ADR-0031 — this changes shipped behaviour, and feature 7 is the
  way back.

### 7. Show when a group's colour differs from its artwork

- The card states `Artwork: 3 colours` (chips) when a group's objects carry more
  than one colour or a colour other than the group's, and offers **Use artwork
  colour** (the one that shows the most area, [0056](0056-colours-as-drawn.md)) to undo an override. This is what makes the
  one-colour-per-group rule visible instead of surprising.
- When the objects carry more than one colour, the card, folded or open, also says
  that they print in one and that **By fill colour** splits them, for the whole face.

## The SVG colour override question

**No separate SVG override is needed.** The group colour already *is* the
override: artwork fills only seed it, the exported and previewed colour is
the group's print slot, and the project keeps the SVG text unchanged so the
original fills are recoverable (feature 7). Writing a recoloured SVG back into
the project would add a second place a colour lives, and every regroup would
have to choose between them.

What the app cannot do, and this spec does not propose, is **more than one
colour inside one group**. A group is one section, one depth and one body per
band (ADR-0026, ADR-0027), and one 3MF object carries one `pindex`. A multi-fill
artwork object, or a group whose objects should print in different colours, is
handled by splitting: `By fill colour` or `One per object`, then grouping again.
Per-object colour inside a group is a non-goal, recorded in ADR-0030.

## Persistence

- **Project file: unchanged.** Every colour this spec edits is already stored
  (`group.color`, `underprint[].color`, `outline.color`, version 7). The palette
  and names are derived. No version hop.
- **Preferences: unchanged.** No recent-colours list, and no device default fill
  in place of `TEXT_COLOR` for new text groups (ADR-0033).

## Acceptance criteria

- **AC1** — Bulk fill: three groups selected, Apply `#ff0000` to Fill puts all
  three on the slot that prints `#ff0000`, changes no other group's print colour,
  and one undo restores the groups and the slot table.
- **AC2** — Bulk skip: Apply to `Base layer 2` with one selected group that has
  two layers and one that has none changes only the first, creates no layer, and
  the status names the skipped group.
- **AC3** — Cluster outline: A and B are one cluster, only A is selected; Apply
  an outline colour offers to extend to B; accepting sets both and the next
  generate builds the band; declining leaves the existing refusal message.
- **AC4** — Palette: lists each distinct exported colour once (groups, layers,
  outlines, source), then unused artwork colours of the active face; a colour no
  longer used disappears from it after the edit that removed it.
- **AC5** — Pick from artwork: armed, a click on an object whose `Artwork.color`
  is `#123456` sets the active target to `#123456`; Escape cancels with no
  change and no undo entry.
- **AC6** — Screen eyedropper: present when `'EyeDropper' in window`, absent
  otherwise; never throws when the user cancels the native sampler.
- **AC7** — Names: `#000080` shows `Navy`, `#000081` shows `≈ Navy`; a group
  named `Navy` while `#000080` becomes `Green` on a change to `#008000`, and a
  group renamed by hand keeps that name through any colour change.
- **AC8** — Shared filament notices, all warnings, never refusals: a base layer
  and its group's fill; an outline and its group's fill (re-run for every group a
  bulk edit touched); two touching groups. Each pair is named when it shares a
  print slot, or uses two slots whose colours are closer than RGB distance 32
  (ADR-0035). Wording: spec 0045.
- **AC9** — Replace everywhere: every body printing the old hex on every face takes the
  new hex, in one undo entry, and the status line counts them.
- **AC10** — Move and merge keep colour: moving an object into a group leaves
  that group's colour whatever the object was filled with, merging keeps the
  first selected group's colour, and **Use artwork colour** then restores the
  colour of the merged objects that shows the most area.
- **AC11** — Colour editing adds no fields. Saving retains the original SVG.
- **AC12** — **By fill colour** on six colours exports six filaments, as a layered
  import does. A colour then chosen on one card is the only colour that changes in
  the preview and the 3MF, even when another group shares its slot. With no slot
  free, the edit is refused and the swatch goes back.
- **AC13** — A group whose artwork has several colours says that it prints in one
  and how to split it, on a folded or open card.

## Test mapping

AC1, AC2, AC9 and AC10 are pure state over `Group[]` and history in
`test/workspace.test.ts` and `test/svg-groups.test.ts` (move, merge). AC3 extends
`test/outline.test.ts` for the cluster lookup and an e2e check for the prompt.
AC4 and AC7 are pure helpers (`paletteOf`, `nearestColorName`) with unit tests.
AC5, AC6 and AC8 are e2e (`test/e2e/`), driving clicks through `window.inlayr`.
AC11 extends `test/project.test.ts`.

## Non-goals

- More than one colour inside a group, per-object or per-triangle colour.
- Rewriting the SVG's own fills.
- A stored project palette or slot table — spec 0009.
- Gradients, opacity, or reading SVG `opacity` / `fill-opacity` as anything but
  ignored. A translucent print is the slicer's (spec 0025's risk).
- Colour management (ICC, sRGB versus display P3). Hex in, hex out.

## Seams touched

`src/core/groups.ts` (`moveObjects`, `mergeGroups` colour rule; an
`isAutoName` beside `colorName` and a `nearestColorName` for the display name; a
`paletteOf` over faces),
`src/app/group-rows.ts` (palette row, names, artwork chips, Use artwork colour,
re-run of `sameColourWarning`), `src/app/main.ts` (selection toolbar Colour
control, pick-from-artwork mode, screen eyedropper detection, Replace
everywhere), `src/app/group-picker.ts` / hit test (armed pick),
`src/app/feature-detect.ts` (EyeDropper presence, not a requirement).

## Risks

- **Feature 6 changes shipped behaviour.** Today a move recolours the
  destination; a user who relies on that (drag a red object into a group to make
  it red) loses it. Feature 7's **Use artwork colour** is the replacement.
- **Bulk edits and clusters.** Extending an outline edit across a cluster edits
  groups the user did not select. The prompt is the defence; doing it silently
  would repeat the error ADR-0027 refuses.
- **Names imply precision.** `≈ Navy` next to a filament that is not navy can
  mislead; the name is a hint and spec 0009's slot name is the real one.
- **A typed name that reads like an auto name follows the colour.** "Is this name
  auto?" is derived by comparing it with `colorName` of the colour it is leaving
  (ADR-0032), so a group the user deliberately called `Red` while it was red
  follows the colour. Storing a flag would remove that, at the cost of a project
  version hop.
- **The screen eyedropper samples shading.** A pick from the lit 3D preview is
  not the colour of the group; that is why the artwork picker is the primary one.

## Open questions

1. ~~**Which of the seven features, in which order?**~~ **Answered:** a first cut
   of bulk apply (1), the palette (2) and keep-through-move (6); colour names (4),
   the two eyedroppers (3), replace everywhere (5) and the artwork-colour notice
   (7) follow. The three that come first are the ones that remove the most
   repeated work and none needs a stored field. Applying a palette across a
   selection stays deferred to spec 0009. ADR-0030,
   `docs/open-questions.md` item 16.
2. ~~**Should a move or merge keep the chosen colour?**~~ **Answered:** keep it —
   a move keeps the destination's colour, a merge keeps the first selected
   group's, and feature 7's **Use artwork colour** gives the artwork's colour back
   on demand. The hand-set-flag variant is declined because it costs a project
   version hop to record what the user can see. ADR-0031,
   `docs/open-questions.md` item 17.
3. ~~**Should an auto-named group's name follow its colour?**~~ **Answered:**
   rename only auto-named groups — the name is compared with `colorName` of the
   colour it is leaving, so a typed name is never touched and no flag is stored.
   ADR-0032, `docs/open-questions.md` item 18.
4. ~~**Per-face default colours?**~~ **Answered:** none — find and replace plus
   the palette cover it, so no project field and no version hop. ADR-0033,
   `docs/open-questions.md` item 19.
5. ~~**A remembered recent-colours list in preferences?**~~ **Answered:** no. The
   derived palette is the project's own history, and a list would write
   `localStorage` on every pick, against spec 0021's write-on-deliberate-action
   rule. ADR-0033, `docs/open-questions.md` item 19.
6. **Apply a palette across a selection** (one colour per group, in order)? This
   is a colour-to-slot mapping. **Recommendation: no, defer to spec 0009.**
   Folded into item 16.
