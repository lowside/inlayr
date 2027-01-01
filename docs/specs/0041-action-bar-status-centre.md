# 0041 — Viewport feedback, result inspection and responsive actions/sources

**Status:** **owner-approved (v5, 2026-12-25)**, with four owner amendments recorded on 2026-12-25
(§ Owner amendments). Increments 1 and 2 and the amendments are implemented ·
**Baseline:** staging `c07ac9d` (v5 was drafted against `a14df285`; the merged increments 1–2 and
spec 0042 account for the difference) · **Horizon:** Beta polish ·
**Depends on / amends:** [0011](0011-hover-and-selection.md), [0012](0012-sidebar-layout.md),
[0013](0013-result-view.md), [0016](0016-wall-thickness-warnings.md),
[0019](0019-help-footer-feedback.md), [0024](0024-welcome-dialog.md),
[0034](0034-multi-svg-workflow.md), [0040](0040-local-recovery.md).

> Design only. **Measured** values come from the reconciliation probes. **Mockup** values are
> demonstrated by the packet's HTML/CSS illustrations, not a running product. **Target** values
> require implementation verification. The owner's 15-group file remains untested.

## Owner amendments (2026-12-25)

The owner approved v5 with these four changes. Each overrides the v5 text it touches; the acceptance
criteria below are amended where they conflict, and AC19 is new.

1. **Generate is unaccented until artwork exists.** v5 accents Generate whenever the result is
   stale or not generated, which accents it on an empty page where the next step is loading a model
   and then an SVG. The accent goes to the source action that is the next step instead
   (`.source-action.empty`: Load model today, then Add SVG once a model is loaded and the face has
   no artwork), as the sidebar already does for Load model. Generate
   takes the accent once the active face has at least one group; Export takes it only with a fresh
   result. Before any artwork exists neither Generate nor Export is accented.
2. **The state line names the actual state.** Instead of one neutral "Project ready", it reads
   **No model loaded** before a model, and **No unsaved changes** once a job is clean. `Unsaved`,
   `Recovery off` and `Draft available` keep their v5 meanings and order.
3. **The state line carries the stale cue.** A stale result adds the segment
   **Changed — generate again to export** to the same line, so the reason Export is disabled and what
   to do about it are readable beside the disabled button and not only in the canvas centre. The
   centre keeps its existing stale notice unchanged.
4. **The desktop sidebar footer is removed.** Help, Feedback, Privacy, Licenses and the Source link
   live in the More drawer's **Support** group and are cross-linked from the Help dialog. The
   **Beta** badge and the version string sit in that group and in Help. Nothing is pinned to the
   bottom of the sidebar, which is the scroll space the owner wants back: the baseline measured the
   footer at about 36 px, so the sidebar's usable viewport grows by roughly that much (AC9's product
   gate is unchanged and easier to meet). **The phone keeps its own links**
   (`.compact-footer-links`), which scroll with the sidebar and are not pinned. This amends
   [0019](0019-help-footer-feedback.md) AC1 and [0012](0012-sidebar-layout.md) AC6 (its
   "footer hidden on phone" clause has nothing left to hide).

## Story

As the maker, I want result inspection, progress, warnings and stale output visible where I am
looking; Generate and Export reachable at every supported size; and model/artwork sources
compact but explicit — without losing the existing edit-invalidates-result safety rule.

## Measured baseline, corrected

At 1280×720 and 1280×900 the pinned Export section is 297.4 px before Generate and 337.4 px
after, plus an approximately 36 px footer. With four groups, sidebar content is 2142 px before
Generate and **2124 px after**; visible content height is 387/347 px at 720 and 567/527 px at
900. Thus the correct generated pairs are **347 visible / 2124 scroll at 720** and **527 /
2124 at 900**. After a nudge while scrolled, stale text is at relTop −1364 px. Generate takes
47 Tab presses. At 390×844 the old export controls are inside the whole-aside scroll at document
offset 2163 px. Sources: `layout-measurements.json`, `keyboard.json`, `phone-layout.json`.

## A. Result chip and edit invalidation

The viewport's fresh-result control is a real two-way `<button>`. In result view it reads
**Generated result · Edit placement** and enters placement; in placement view with the same fresh
result it reads **View result** and returns to result view. It remains available for repeated
round trips. Click, Enter and Space all use these same paths. Inspection itself makes no
authoring edit: Export stays enabled, the unsaved/saved state does not change, and no generate is
repeated.

Any authoring edit — X/Y nudge, drag, depth, scale, undo/redo, regroup or face deletion — exits
result view, hides the two-way result control, disables Export, and creates a persistent stale
notice: **“Artwork changed since the last generate — regenerate to export.”** The notice is
subdued and appears after actionable wall/geometry risks in the same feedback scroll region. The
notice persists through subsequent edits, preview renders, dismissed toasts and a **failed
regeneration**. Only
a successful Generate or a job replacement/open clears it. Face selection alone follows the
existing 0013 rule; it must not leave apparently fresh export enabled.

## B. Feedback model: five distinct states

The sidebar `#status` and `#warnings` move to a compact **status centre at the bottom-right of
the canvas**, inside `#view`, not inside the sidebar or action bar.

| State | Trigger and content | Lifetime / resolution | Semantics |
|---|---|---|---|
| **Progress** | “Generating bodies…”, “Building the 3MF…”, “Loading example…” with determinate count if already known | Replaced by that operation's success or error; no timer; only one operation owns the progress card | `role="status"`, polite; busy control labelled |
| **Transient success / neutral info** | Generate result, loaded face/artwork, depth edit, draft/exact preview, ordinary cancellation | One at a time; replaced by the next transient message or auto-dismissed 6 s after it is drawn; pause timeout while hovered/focused | Polite status; preview suffix remains only on preview messages (C3) |
| **Dismissible error** | Exact actionable `statusError` text from model/SVG/font/project/generate/export failures | Stays until dismissed, successful retry of the same operation, or job change; failure never becomes success tone (B3) | `role="alert"` once on arrival, named ✕, retry text preserved verbatim |
| **Persistent stale** | The notice in Part A | Survives edits and failed Generate; clears only on success or job change | Polite once on transition, not on each edit |
| **Model notice** | What an earlier version misread in this project's model, a face left out for it, a damaged number or an inside-out body ([0048](0048-correct-readers.md)), with a button to the first face named | Stays until another job loads; Generate does not clear it; repeated in the export message; counted, and named in the compact label | Polite; in the persistent list |
| **Drawing notice** | A drawing in this project that an earlier version misread, with its faces and up to three wrong shapes ([0048](0048-correct-readers.md)), and a **Correct drawing** button | Stays until that drawing is corrected, replaced or removed; returns on Undo; Generate does not clear it; repeated in the export message; counted | Polite; in the persistent list |
| **Live risk** | Wall-depth, artwork overlap at Generate, outline refusals at Generate (spec 0026) and thin-floor (spec 0037), listed in that order (overlap and outline are folded last, see below), non-watertight, trimmed-to-body, overlap/export-split notices and slot-count/legend information with current actionable text | Recomputed from current state after every relevant edit/generate/export; each key updates or resolves independently | Persistent list; severity/order never inferred from colour alone |

**Risk is not cleared wholesale on artwork change.** Wall risks are recomputed against current
geometry and face scope. Generate-derived overlap/outline/non-watertight/trimmed results are labelled
**“Previous generate: …”** once stale and are replaced on success; an export overlap, pocket
split and filament-slot legend remains available in a **Latest export** disclosure **inside the
status centre** until the next export or job change. The legend keeps body names, slot
names/colours and any near-colour warning; the app does not promise slicer auto-matching
(0009/ADR-0018).

### Concurrent presentation and overflow

Progress replaces transient success. The centre is a **risk list**, a scroll container capped as in
C, and below it the **results**: Latest export, progress and transient success. Results are never
folded, counted or hidden behind the toggle, and they add their height to the list's cap instead of
taking from it, so a success is visible without a click whatever risks are showing.

1. **Live risks have visual priority**, with wall-depth risks first within the risk list. The
   subdued stale notice follows the risks and remains in the same scrollable list; it is
   reachable but never placed above or over an actionable wall card. Each wall-depth risk includes
   **Go to group**: close More, reveal the sidebar if collapsed, scroll the affected group's card,
   and focus that group's actual editable depth input in view without changing depth, visibility,
   inclusion or scope selection.
2. A **summary toggle** appears whenever any item in the list is hidden or the list is expanded. Its
   text counts every notice in the list by class, accurately — e.g. **“4 notices: 1 error · 1 stale ·
   2 risks · 1 hidden — Show all”**. A single risk is counted as one risk.
3. Below it, errors then **risks (wall-depth first)**, in severity order, then the results.
   Collapsed shows the **two** highest-severity non-stale items — or one, beside the model, overlap
   or outline notices — and expanded shows **all** of them. A collapsed list that would pass its
   cap folds another item rather than scroll, down to the first, and ends on a whole notice where
   one fits. Beside those three the first folds and is counted too, unless it is an error.
   Items that exceed the cap remain reachable by scrolling the container, with stale after them.

   **The overlap warning and the outline reason keep their words on screen.** While either shows
   and the list is still too tall, for its cap or for the space clear of the view cube and the
   artwork handles, other risks fold first. Then notices give way in this order, each only if needed:
   1. the stale notice, which the action bar repeats;
   2. the model notice, which the sidebar repeats: the button names it, as in "Check model · 4
      notices — Show all";
   3. the outline reason shortens to the lines that fit, at least its first;
   4. the overlap warning does the same;
   5. the outline reason folds and the button names it, so the overlap warning gets its line;
   6. the overlap warning folds as well, which only an error on a short screen brings about.

   **Show all** brings the highest-priority notice that was out of view (folded, behind the button or
   below the list's edge) into view under the button, scrolling the list and never the page. Priority
   is the list's own order, not age: errors, model, drawing, wall, overlap, outline, trimming, floor,
   taper, shallow, other (which includes trim reports), slots, then stale; of two alike, the first.
   With nothing out of view it opens at the first shortened notice, and with both it scrolls no
   further from there than showing that notice needs. Where not even this fits beside the
   handles, or a list without these two is too crowded, the list collapses to its button, which
   names an error and the pinned notices, as in "Check error, overlap and outline". Artwork that
   reaches past its round wall ([0047](0047-wrap-onto-cylinder.md)) folds like other risks, but
   the button names it whenever it is out of view: "Check trimming · 2 notices — Show all". The button
   always sits above the results and is never covered by them. From there every risk is out of view,
   so **Show all** opens the list at the top, where an error is.

The toggle is a `<button aria-expanded aria-controls>`; click, tap, Enter or Space toggles it and
**focus stays on the toggle**. Escape while expanded collapses and returns focus to the toggle.
Expansion and collapse do not change item text, severity or order. New risks/errors announce once;
unrelated renders and expansion do not re-announce persistent content. Expanded layout runs the
handle/control intersection check below. Empty container areas have no pointer events.

## C. Occlusion, keyboard and lifecycle

- Status centre width is `min(320px, calc(100% - 16px))`; collapsed height is at most **min(192px,
  40% of canvas height)**, except that it may pass 192 px (never 40%) to hold the model,
  overlap and outline notices whole. At ≤599 px wide:
  - a risk list taller than a quarter of the canvas collapses to the summary button, unless an
    error is showing. With an overlap or outline notice it folds the other risks instead and keeps
    those two;
  - those two are fitted between the view cube and the results, and an error beside them raises
    the cap to 50%. At 390×844 and 599×844 two three-line notices fit whole, also with the
    desktop-screen bar (spec 0020) open, Latest export and the success message showing.

  Expanded height has the same cap and scrolls internally, with the toggle held at its top. At a
  240 px-high canvas this is 96 px, not an uncapped stack.
- The bottom-right centre never overlaps the top-left toggle/chip or top-right view cube. Before
  placement and after every camera/handle update, its rectangle is checked against transformed
  handles. On intersection — including while expanded — it reduces to a one-line summary;
  explicit user expansion moves it to the least-intersecting bottom edge, never over a handle.
  Handles, orbit, hold picker and cube remain operable.
- **Skip to actions** is the first Tab stop of the page. Two existing priority rules still apply
  first: on a clean first visit with no draft, 0024's modal Welcome opens and traps focus until
  closed; when a draft exists, Welcome does **not** open (0040) and the More drawer opens with
  its recovery callout, focus on **Restore draft** (or Discard for an unusable newer draft). The
  recovery offer is that non-modal callout in the More drawer, not a separate modal. After either
  is resolved, one Tab reaches Skip to actions and Enter focuses Generate.
- After closing Welcome, Help, Privacy, Feedback, assignment, naming or Project dialogs, focus
  returns to the actual opener. After a native file picker resolves or cancels, focus returns to
  its Model/Add SVG/Replace/Open button. Arriving feedback never steals focus.
- From an ordinary page with no modal open, Generate is reachable in **at most three** key
  presses (Tab to Skip, Enter). The sidebar's remaining controls retain strictly increasing
  document order.
- ⌘/Ctrl+S and ⌘/Ctrl+O keep their existing behaviour (Save project… / Open project…) without
  opening the More drawer, and remain ignored while a modal dialog is open (existing guard).

## D. Hold-to-pick discoverability

On the **first placement-mode press with more than one group under the point**, show a
nonblocking hint near the pointer. Desktop may explain **“Hold still for 350 ms to choose an
overlapping group.”** Phone uses the shorter **“Press and hold to choose a group.”** near the
touch point, without timing jargon. The hint's container never intercepts pointer input.
It does not delay the press or open the picker early. It **stays readable after a short click**:
release does not dismiss it. It disappears after 6 s, on its ✕, on Escape, when the picker opens,
or when a drag starts, and is shown at most once per browser session.

A single hit shows no hint and retains the normal click. A handle press never shows the hint or
picker. Repeated multi-hit presses show no further hint. A stationary 350 ms multi-hit press
still opens the existing picker; >4 px movement before that remains a drag, release before it
remains click. Export-time overlap notices never trigger this hint.

## E. Quick actions, slide-out More drawer and project state

Structure: a **pane** holds the editing sidebar (`#sidebar`, the only part that becomes inert) and
the **action bar** as siblings, so actions never inherit the sidebar's inert state.

- **Desktop:** the pane is the 360 px column; the sidebar scrolls above the bar.
- **Collapsed desktop:** the sidebar is hidden and inert, the toggle reads **Show sidebar**, the
  canvas takes the full width, and the action bar is anchored bottom-left over the canvas (clear
  of the bottom-right status centre and the view cube). Collapse records sidebar `scrollTop`;
  Show restores the same value. On very short canvases, feedback starts below the cube. If More is
  open, it uses the left lane, hides only the underlying quick-action row, and keeps Save visible
  and clickable while feedback stays in the right lane.
- **Phone (≤599 px):** the pane is exactly **42 vh** and contains the sidebar (scrolling) plus the
  bar; the canvas keeps the remainder (0012 AC6 retained: ≈58 vh, ≥300 px wide). Sidebar toggle
  hidden, as today.
- **Narrow canvas (<420 px wide, e.g. 600 px window):** the result chip sits under the sidebar
  toggle with the short visible label **← Edit placement** (accessible name unchanged) so it
  cannot meet the view cube.

One compact quick-action row keeps **Generate bodies** and **Export 3MF** in fixed positions at
every width. Their visual priority changes, not their location: Generate is accented while the
result is stale, and **only once the active face has artwork**; Export is accented only with a
fresh result; before any artwork neither is accented and the source action carries it (owner,
2026-12-25). **Edit placement**
exists only on the canvas result control, never in this row. A compact **More** button follows the
two actions; its accessible name is “More actions” and it exposes `aria-expanded` /
`aria-controls`. The small **Uncut on** mode label sits beside Export only while that setting is
enabled. It is passive text, not a button or competing action; the drawer exposes the Settings
control.

A thin state line under the row keeps **Unsaved**, **Recovery off**, **Draft available** and
**Changed — generate again to export** visible while the drawer is closed. The mockup action region measures
**89 px**, including the 44 px controls, gaps and state line; dirty/uncut adds no second toolbar.
The line never disappears and never moves the fixed actions: with nothing to report it reads
**No model loaded** before a model, and **No unsaved changes** once a job is clean (owner,
2026-12-25).

**More opens a slide-out, non-modal drawer above the actions.** It does not resize or move the
canvas. It groups **Project** (Save project…, Open project…, filename and recovery/autosave
state), **Export** (the Settings uncut toggle), and **Support** (existing Help, Feedback, Privacy
dialogs, `/licenses/` and the Source link). The **Beta** badge and the version string sit in that
group and in Help. The desktop sidebar footer is gone (owner amendment 4), so on desktop the drawer's
Support group and Help are the routes to Privacy, Licenses and the Source link. The phone also keeps
its Help, Feedback, Privacy and Licenses links at the end of the scrolling sidebar.
The drawer has a visible Close button, a heading that does not cover controls, internal scrolling
and a bounded height that fits inside the 42 vh phone pane. It opens with focus on Close (or Restore draft for a
recovery offer); Escape/Close returns focus to More. Focus is not trapped because it is not a
modal, and Generate/Export remain directly operable without opening it.

The drawer and bottom-right feedback occupy nonintersecting regions. When both are open, the
drawer uses the left lane and feedback retains its right alignment. On a narrow desktop canvas
the drawer is 240 px wide with single-column action groups; the canvas does not move. If no
nonintersecting lane exists, feedback stacks above the actions/drawer rather than being covered.

A recovery offer opens this drawer with the 0040 callout at its top and focus on Restore draft;
Welcome does not open in that case. There is no separate recovery modal.

## F. Collapsible model/artwork sources

After successful model load, the source becomes **“Model: box.stl” + Replace**. Artwork shows
**“Artwork on Face 1: 2 SVGs” + Add SVG** above the existing per-artwork list. Filenames use a
two-line wrap with full accessible text/title; they never widen the sidebar or truncate the
Replace/Add action. Face changes update the count/list to the newly active face without resetting
scroll or focus.

- Replace model follows existing unsaved-job protection. Failure retains the old model and its
  summary and creates an actionable error; success updates it.
- **Add SVG with one selected file is additive** on the active face (0034 C2).
- **Multi-file selection retains 0034 C1's assignment confirmation**: filenames, destinations and
  existing first entries to be replaced are identified before import. Cancel leaves every face
  unchanged. This replacement confirmation is distinct from Add SVG's single-file additive path.
- The existing picker's cancel/commit returns focus to Add SVG and causes no artwork change on
  cancel.

## Tradeoff resolved: old action bar vs More drawer

**A — previous two-row bar:** primary row with Generate/Export/View; second row with Project,
Help and Uncut. It makes routes visible but duplicates viewport view-switching and reads as two
toolbars. **B — revised quick actions + More drawer:** Generate/Export keep fixed positions and
state-driven priority; view switching lives on the canvas; Project/Help/support and uncut
settings live in the grouped drawer. **B is recommended** because it reduces persistent chrome
without hiding critical state. Tradeoff: secondary actions take one more click and the drawer
needs explicit focus/nonintersection behavior. Auto-collapsing sources are retained in both; no
file commands enter the quick-action row.

Archived v3 at 1280×720 renders an **86 px** action region and **632 px** usable sidebar
viewport. The v5 drawer design trims 49 px of header/spacing waste versus v4: **89 px** actions
and **601 px usable editing viewport at 720**, **781 px at 900**. Its quick row is less cluttered
but uses 31 px more height than archived v3 at 720. The scroll extent is reported separately in
`mockup-results.json` as `sidebarScrollHeight`. The superseded v4 552/766 claim is withdrawn:
766 came from a non-matching old case. Baseline remains 347/527 px.

## Acceptance criteria

### Result and hold discovery
- **AC1** — Fresh result: mouse click, Enter and Space on the canvas result control each go
  Result → Placement → Result. The label changes between **Edit placement** and **View result**,
  Export stays enabled, and dirty state is unchanged. An authoring edit then hides the control
  and disables Export.
- **AC2** — After Generate, each of X nudge, Y nudge, depth edit, drag and undo hides chip/View,
  disables Export and shows stale. Further edits and a failed Generate retain it; successful
  Generate or job replacement clears it.
- **AC3** — First multi-hit placement press shows one passive hint; single-hit, handle, later
  multi-hit and export overlap show none. A short click (release <350 ms) selects the topmost group
  and the hint remains readable for 6 s unless dismissed (✕/Escape), the picker opens or a drag
  starts. At 350 ms the picker opens; >4 px movement drags; the hint never blocks input.

### Feedback and concurrency
- **AC4** — Progress survives until its operation resolves; success auto-dismisses after 6 s but
  not while focused/hovered; error survives dismissal/retry correctly; stale follows AC2; live
  risk follows current state.
- **AC5** — Simultaneous progress, success, stale, error and three risk items obey their distinct
  rules. Resolving one risk removes only that item; an unrelated edit recomputes rather than
  clears the others.
- **AC6** — With stale + one error + two risks: collapsed shows stale (sticky) plus the error and
  the first risk, and the toggle reads “4 notices: 1 error · 1 stale · 2 risks · 1 hidden”.
  Toggling by tap/click/Enter/Space shows all three non-stale items with identical text, keeps
  stale visible, and keeps focus on the toggle; scrolling the container reaches the last item
  fully visible below stale; Escape collapses and focus is on the toggle. Only new items announce.
- **AC7** — Export split, overlap and complete slot legend remain available after transient
  success disappears; the next export/job change replaces/clears them appropriately.
- **AC8** — At a 240 px-high canvas the collapsed and expanded centres are ≤40% of canvas height
  and scroll internally; AC6 holds there; no critical control or handle is occluded.

### Responsive actions and project state
- **AC9** — At 390×844, 599×844, 600×800 and 1280×720/900, Generate and Export keep fixed
  positions in one row with no wrapped/clipped label; only their visual priority changes. More,
  uncut mode and project state do not displace them. Generate/Export are fully in the viewport
  without scrolling, with no horizontal overflow. On a fresh page neither Generate nor Export has
  `action-primary` and the Load model source action does; after a model loads but before any
  artwork, Add SVG carries it and still neither action does; Generate takes it once a face has a
  group. Product gate: `#sidebar` visible height after
  Generate with the 4-group fixture is **≥540 px at 1280×720 and ≥740 px at 1280×900**
  (staging 347/527; v5 revised mockup 601/781 usable editing viewport). Report usable viewport
  separately from total scroll extent. Re-measure with the owner's 15-group file.
- **AC10** — Phone (≤599 px): the pane holding sidebar and action bar is 42 vh; the canvas is the
  remainder — at 390×844 and 599×844 that is 354.47 px pane + 487.53 px canvas + 2 px border, so
  the canvas is ≈57.8 vh (0012 AC6's ≈58 vh retained) and ≥300 px wide; status centre stays
  bottom-right within the canvas. At exactly 600 px the two-column/sidebar-toggle contract holds
  and the narrow-canvas chip rule prevents chip/cube intersection.
- **AC11** — Collapsed desktop: sidebar hidden and inert, toggle reads “Show sidebar”, canvas is
  full width, and Generate, Export, More and the status centre remain keyboard/pointer operable.
  At 600×800 and nearby 601/768 px widths, toggling Hide/Show with expanded notices preserves the
  notices, expansion and sidebar scrollTop; actions, drawer and feedback never intersect. If the left/right
  lanes do not fit, feedback stacks above the measured action region, still bottom-right aligned.
  Opening/closing More never resizes/moves the canvas or covers feedback.
- **AC12** — Unsaved/Recovery off/Draft available remain visible with More closed; passive Uncut
  on text sits beside Export only when enabled. More opens the grouped non-modal drawer with focus on
  Close; Escape/Close returns focus to More; the drawer heading remains reachable while scrolling.
  With a draft, More opens with recovery callout and focus on Restore; Welcome does not open.
  With no draft on a first visit, Welcome opens and Skip follows after it closes. There is no
  `.sidebar-footer` anywhere, at any width, and Privacy, Licenses and the Source link are reachable
  from the drawer's Support group and from Help. Below 600 px `.compact-footer-links` stays at the
  end of the scrolling sidebar.
- **AC13** — Help routes open existing Help/Feedback/Privacy dialogs and `/licenses/`; every
  dialog/picker close or cancel returns focus to its opener. Help shows the **Beta** badge and
  the full version string, as the drawer's Support group does.

### Sources and regression
- **AC14** — Compact source summaries show a recognizable model filename and **Face 1 · N SVGs**
  with Add SVG visible; full names remain available via accessible names/titles and the artwork
  list. Counts update across face changes. Replace failure retains the old model; single-file Add
  SVG is additive; multi-file first-entry replacement requires 0034's confirmation; cancel is
  atomic. No file command enters the quick-action row.
- **AC15** — Existing 0011 picker, 0013 result, 0016 warnings, 0024 welcome, 0034 multi-SVG and
  0040 recovery contracts pass except the explicitly amended layout/feedback locations.

### Keyboard
- **AC16** — On an ordinary page with no modal open: Tab once focuses Skip to actions; Enter
  focuses Generate (≤3 key presses). With Welcome or a recovery offer, that UI is resolved first,
  then the same sequence holds.
- **AC17** — With the More drawer closed, ⌘/Ctrl+S triggers Save project… and ⌘/Ctrl+O triggers
  Open project… without opening it; both are ignored while a modal dialog is open.
- **AC18** — The depth field reports a non-double-counted breakdown such as **2 of 5 groups ·
  2 excluded, 1 hidden**. Folded rows show colour swatch and saved signed depth. Intentional
  exclusions are muted; risks are amber. Wall-depth Go to group reveals/focuses that group's
  signed-depth editor, closing More and revealing a collapsed sidebar, without changing depth,
  visibility, inclusion or selection. Representative artwork remains visible enough
  to judge drawer/notice occlusion in desktop, phone and collapsed states.

### Owner amendments (acceptance criteria)

One increment: `syncExportButtons` decides the Generate accent from the active face's group count
and the source action carries it otherwise; `syncStateLine` gains `No model loaded` and
`No unsaved changes` and the stale segment, shown exactly while the status centre shows stale; the
`<footer class="sidebar-footer">` markup and its CSS are deleted, with the drawer's Support group and
Help keeping every route. The phone's `.compact-footer-links` nav stays. No project field and no
geometry change.

Implementing these changes three existing checks, which this spec supersedes:
`test/e2e/drawer.test.ts` pins `Project ready` on a fresh page and the initial Generate accent;
`test/e2e/support.test.ts` and `test/e2e/placement-size.test.ts` pin `.sidebar-footer`. Each is
rewritten to the amended layout rather than kept alongside it: the footer assertions become
assertions that Privacy, Licenses and the Source link are reachable from the drawer and Help at every
width. The checks on `.compact-footer-links` stay. README's "What's new" footer line and
`docs/deploy.md`'s two footer references move to the drawer in the same change.

- **AC19** — On a fresh page `#stateLine` reads **No model loaded**, and `#generate` and
  `#export3mf` have no `action-primary`. Saving a clean project changes the line to **No unsaved
  changes**. After a nudge it reads `Unsaved`, and after Generate plus a further nudge it contains
  both `Unsaved` and `Changed — generate again to export`; a successful Generate removes the latter
  and leaves the rest. The centre's stale notice keeps its existing sentence at the same time.
  The cue follows `Unsaved` directly and is never cut. The line keeps one row at every width, so the
  segments after the cue may be cut; the title holds the whole line.

## Non-goals

No deferred 0037–0039 work, new export formats, vendor slot promises, command-bar loading,
hamburger primary actions or phone precision editing. No product geometry changes.
