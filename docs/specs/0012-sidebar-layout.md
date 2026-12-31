# 0012 — Sidebar layout: text behind its own row, foldable group cards, labelled sections

**Status:** implemented (`src/app/main.ts`, `src/app/group-rows.ts`, `style.css`) · **Horizon:** P1.5b · **Owner need:** the
sidebar is one long scroll where the Text form sits in the main flow, every
group card shows its full form at once, and the group and export blocks have no
headings at all — the export block sits below the fold at 1280×900 on the
first 15-group file and the eye has no anchors.

## Current state

- The Text section renders as a full form between the artwork picker and the
  Placement panel, before any group exists and before it is wanted.
- Every group card renders colour, visibility, depth, clearance, direction,
  move-to and delete at once. In All groups scope the Placement panel already
  edits the shared transform, so the per-card form is a second copy of the
  state — and `n` cards of form push Generate/Export below the fold.
- The grouping buttons, the export toolbar and the project toolbar are three
  stacked `.toolbar` divs with no headings; Faces has a heading, nothing below
  does.

## Story

As the maker, I want the sidebar to show what I need next — artwork, placement,
the list of groups, export — not every control there is, so I stop scrolling to
reach Generate.

## Design

**The Text block is a collapsed row, not a section.** A `<details class="text">`
whose summary is a toolbar row ("▸ Add text · onto Face 1") holding the same
controls that were there. Collapsed by default; opening it shows the form;
placing a text folds it again. The summary ends with the same "what is loaded"
line the artwork picker has, so a returning user can still see what a project
carries without opening it.

**Group cards fold in All groups scope.** In `groupScope === 'all'` with more
than one group, each card renders as its legend (name, number, count) plus the
one-line transform summary and a ▸ fold button. The fold opens one card at a
time and folds the previous one; switching to Active group scope renders every
card unfolded, because there the Placement panel edits that one group and the
card's depth/clearance are the fields being mirrored. A single group is never
folded: with one card there is nothing to compress.

**Sections, not toolbars.** GROUPS (heading, three grouping buttons, the hint,
the list) and EXPORT (heading, raw toggle, generate/export buttons, project
save/open). Labels are shortened — "By fill colour", "One per object", "From
selection" — the hint and titles still carry the full meaning.

The viewport's Hide sidebar control collapses the entire sidebar and exposes a
Show sidebar control to restore it. The sidebar also shrinks on narrow windows;
collapsed controls are inert and cannot receive keyboard focus.

Choosing "New group…" in a group's move selector opens an in-app modal. Create
moves the objects into a named group; Cancel or Escape moves nothing.

### Guided sections (owner amendment, 2026-12-25)

| Workflow step | Files | Faces | Text | Placement | Groups |
|---|---|---|---|---|---|
| No model | Open | Closed: load a model | Closed: pick a face | Closed: add artwork | Closed: add artwork |
| Model, no face | Open | Open | Closed: pick a face | Closed: add artwork | Closed: add artwork |
| Face, no artwork | Open | Open | Closed | Closed: add artwork | Closed: add artwork |
| Artwork, opened project or restored draft with artwork | Compact | Closed | Closed | Open | Open |

Files stays open while artwork on the active face carries import notes (spec
0039), so the warning is never folded away.

Until the active face lists an artwork, Files holds a one-line hint saying that
added SVGs appear there.

The model and Add SVG controls remain reachable when Files is compact. A user
toggle wins over later automatic step changes for that section for the session.
Automatic changes never close a section containing focus or change sidebar scroll,
and do not modify project data, undo history, or unsaved state. Placement itself
is a keyboard-operable disclosure, including after artwork is added. Its scope controls
stay visible with no selected group. The no-selection hint and `#placementControls` sit
inside `.transform-content`, and `#placementControls` retains the grid gap and full-width
fields required by spec 0011 AC15. In Active-group scope with no selected group, the
numeric and size fields are hidden while Draft preview and Reset placement stay visible,
Reset disabled. With no model, the Add SVG notice names that prerequisite;
the closed Faces section does not repeat it in a second notice box.

## Acceptance criteria

- **AC1** — Before any text is placed, `details.text` exists and is not `open`;
  opening the summary reveals the form; after Add text succeeds it is collapsed
  again.
- **AC2** — In All groups scope with ≥ 2 groups, every card has the `folded`
  class and no visible Clearance label; clicking one card's fold button leaves
  exactly one unfolded card with its full form; folding it again restores the
  overview.
- **AC3** — ~~In Active group scope no card is folded.~~ **Amended by spec 0042 §1:** Fold
  buttons appear for both scope modes when there are multiple groups. Switching scope in
  either direction preserves every card's fold state; Active-group scope does not force
  cards open. The sidebar's `scrollTop` is preserved across scope switches.
- **AC4** — The sidebar has GROUPS and EXPORT section headings, and the export
  block (Generate bodies) appears without scrolling the full card forms.
- **AC5** — Existing behaviour is unchanged: depth typed into a folded row's
  input (tests drive it programmatically) still updates the group, the summary
  line and the Placement panel; row click, drag-to-move and delete work through
  the same handlers.
- **AC6** — At viewports **narrower than 600 px** (`max-width: 599px`) the app
  switches to a single-column vertical layout: `aside` stacks above `main#view`,
  with `max-height: 42vh` on `aside` so the 3D view receives at least 300 px of
  width and roughly 58 vh of height. The sidebar toggle (`#sidebarToggle`) is
  hidden in this layout. The pinned footer this clause used to hide is removed by
  [0041](0041-action-bar-status-centre.md) owner amendment 4 (2026-12-25). The support
  links sit in the More drawer (spec 0019), and the phone also keeps them at the end of
  the scrolling sidebar (`.compact-footer-links`). No precision-editing is required
  because scrolling the sidebar and tapping large controls remains viable.
- **AC7** — Exactly 600 px wide is still the two-column layout: the media
  query's threshold is 599 px, so `#sidebarToggle` stays visible and operable at
  600 px and the narrow-viewport collapse/restore path keeps working. The
  keyboard order the sidebar exposes is its document order — a single flex
  column, so DOM order is visual order — and Tab moves strictly forward through
  it.
- **AC8** — The model and artwork rows lead the sidebar, so their buttons are on
  screen without scrolling at every supported size, before and after anything is
  loaded; the sidebar scrolls rather than shrinking a row.
  With no model the first row reads "None loaded" and **Load model**; once one is
  loaded it reads the filename and **Replace**. Both open the file chooser by
  click, Enter or Space. **Add SVG** is always shown: disabled, with the reason
  beside it, until a face exists, then enabled next to the active face's SVG
  count. No chooser opens while it is disabled.
- **AC9** — Files dropped anywhere on the page stay in the app; the browser never
  opens or downloads them. One STL or 3MF loads as **Load model** does, including
  the unsaved-work question. SVGs add as **Add SVG** does: one goes on the active
  face, several open the assignment dialog (spec 0034). With no face yet, a notice
  gives the reason **Add SVG** is disabled. Any other file or mix, a project file
  or a dragged link shows an error naming what can be dropped, and changes nothing.
  Welcome closes for a drop; any other open dialog refuses it with a notice. Text
  fields, the font picker and group-card reordering keep their own drops.

## Test mapping

AC1 is in `test/e2e/text.test.ts`, AC2–AC3 in the card-layout spec in
`test/e2e/open-state.test.ts` (which already measures the card against the
sidebar edge — it now expands a card before measuring). AC5 is covered by the
depth/generate/persistence specs, which type into `.depth` inputs
programmatically and pass unchanged. AC6–AC7 are in `test/e2e/usability.test.ts`
(the mobile stack at 390×844, and the Tab walk asserting strictly increasing
document-order indexes with every stop inside the sidebar); AC7's 600 px
two-column behaviour is pinned by the existing collapse/restore case in
`test/e2e/group-cards.test.ts`. AC8 is in `test/e2e/load-controls.test.ts`, which
clicks the visible buttons and waits for the real file chooser; setting files on
the hidden inputs would pass with the buttons missing. AC9 is in
`test/e2e/file-drop.test.ts`, which drops real files through the browser's own drag
input, so the browser's default would run if the app missed one.

## Non-goals

- Persisting fold state across sessions or in the project file; the fold is a
  view, and a fresh page starts from the overview.
- A modal or side panel for text; the block must stay in the same column the
  other artwork source uses.

## Seams touched

`src/app/main.ts` (markup, `textLoaded`, fold after Add text,
`GroupRowContext.summaryOnly`, compact footer nav added for AC6 phone reach;
**sidebar header**: the `<details id="howToUse">` block removed — the "How to use"
collapsible row is replaced by a `#sidebarHelp` "?" icon button in the
`.sidebar-header` flex row that sits on the same line as the inlayr logo and opens
the Help dialog directly — Undo/Redo move up into its vacated position),
`src/app/group-rows.ts` (folded cards, the `expanded` set),
`style.css` (details summary, folded rules, section headings, `.compact-footer-links`
phone-only nav for Help/Privacy/Feedback reachability at ≤599 px;
`.sidebar-header` flex row and `.sidebar-help-btn` button styles; nested Placement grid).
Integration with clear-selection (spec 0011 AC15) is covered in
`test/e2e/clear-selection.test.ts`; the guided/header-Help integration is in
`test/e2e/sidebar-guided.test.ts`.
