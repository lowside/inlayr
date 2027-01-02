# Play Profile — inlayr

Skill: `play-review`. Repo-specific facts only. No line numbers.

## Start and seed

Walk a **build of the branch under review**, never a preview domain: the preview
for a batch branch has been stale before, and findings about old code are wasted
work. Build the commit you were given and serve it locally.

| Purpose | Command |
|---|---|
| build what you were given | `npm ci && npm run build` on the commit in the brief |
| start the app | `npx vite preview --port <given in brief>` (a production build), or `npm run dev` for :5173 while developing |
| write the seed files | `node --experimental-strip-types scripts/play-seeds.mjs .tmp/play-seeds` |
| stop it | stop the preview or dev server you started |

Seeds land in `.tmp/play-seeds/`: `box.stl` (20x20x10, offset by (40, 25, 7)),
`two-groups.svg` (groups `red` and `green`), `one-group.svg` (group `wolf`).
`box.stl`, `two-groups.svg` and `one-group.svg` come from `test/e2e/fixtures.ts`, so
the same file is byte-identical every time. `round-wall.stl` is a 24-sided prism,
30 mm across and 30 mm tall, written by the same script: its side is a round wall
and is the seed the `round-wall` scenario needs. `box.stl` has no round wall, so a
walk that needs one uses `round-wall.stl`. Verified in the app: clicking its side
reads "Added Face 1 on a round wall, 94 x 30 mm". The winding matters — a prism
written inside out is rejected and Follow the surface never appears — so if you
change that script, check the signed volume is positive.

Seeding only sets files on `#model` and `#svg`. Everything else must be done
through visible controls as a person would, or the walk proves nothing about
whether a user can load a file.

## Scenarios

One row per walk. `phase` is where the walk begins. Step limit is a bound on the
walk, not a target; stopping at the limit is a finding, not a failure.

| Id | Kind | Persona | Phase | Viewport | Step limit | What it is testing |
|---|---|---|---|---|---|---|
| `first-run` | scripted | A maker who has never seen inlayr, with a knife-scale STL and a two-colour SVG | empty app | 1280x900 | 18 | Can a new user get from nothing to a generated 3MF without being told the order of operations? |
| `first-run-phone` | scripted | The same maker, on a phone | empty app | 390x844 | 18 | Same question at the narrow viewport, where heuristic 8 applies. |
| `edit-and-export` | scripted | The same maker, returning to a saved project | project opened | 1280x900 | 14 | Can they change one group's depth and re-export without breaking anything or re-reading the UI? |
| `round-wall` | scripted | The same maker with a part that has a round wall | model loaded | 1280x900 | 12 | Is **Follow the surface** discoverable, and does turning it on produce a result they can tell apart from the straight cut? |
| `warning-truth` | scripted | The same maker, making the mistakes the warnings exist for | model loaded | 1280x900 | 12 | Do the overlap warning and the trim report name the right thing, in words a maker understands? Charter principle 5 says a false warning is a defect. |
| `explore-<n>` | free | A maker with a real job in mind, described in the brief, who has NOT read the profile's scenarios | given in brief | given in brief | 20 | **What did nobody think to test?** The walker pursues its own plausible goal and reports where the app surprised it. |

`explore-<n>` is the scenario that finds the unexpected. A walker given it must:
- write down its goal in its own words **before** touching the app, and say who would want that outcome;
- pursue it the way a person would, without reading the source or the other scenarios;
- when the app does something it did not expect, stop and record it as an
  **anomaly**: what it was trying to do, what the app did, what it expected instead;
- record whether it found any control that would have got it there.

An anomaly is not automatically a bug. It goes to the planner with a required
judgement (see below); the planner may route it to bug, roadmap, docs, or
`not-a-real-use` with the reason. A walker that never meets an anomaly says so —
that is a valid result and worth knowing.

## Recorded measurements

Some charter promises are counts, not impressions, and the loop has skipped them.
A walker reports these; it does not judge them.

| Measurement | How | Charter promise |
|---|---|---|
| steps for the simple job | count every click or keypress from empty app to an exported 3MF for one drawing on one face, including dismissals; report the number and the list | principle 1: "the click count for this job ... may not rise" |
| decisions for the simple job | count the choices where the user had to pick between options; report the number | principle 1: "no more steps or decisions than before" |
| waits over a second | report each wait, what the app showed during it, and whether it could be cancelled | principle 10: "anything longer shows progress and can be cancelled" |
| warnings seen | quote each warning that appeared and the step that caused it | principle 5: "a warning must be true and worth acting on" |

The walker reports the raw number. Comparing it with the previous batch is the
planner's job; the number is kept in the wave output so the next wave has a
baseline.

## Doctrine

Rules the app claims to follow. A violation is a finding; preference is not.

| Rule | Stated in | Probe |
|---|---|---|
| Inward = inside the material, flush; outward sits on the surface | `docs/decisions.md` ADR-0002 | `grep -q "intersect" src/core/geometry.ts` |
| No seat allowance: pocket and insert share a surface exactly | `docs/decisions.md` ADR-0011 | `grep -q "no seat allowance\|pocketDepth = insertDepth" docs/specs/0002-pocket-export.md` |
| Group depth and direction override per-object values | `README.md` | `grep -q "one body per visible, non-zero-depth group" README.md` |
| Draft preview skips clipping by default; exact on generate | `docs/decisions.md` ADR-0004 | `grep -q "Draft preview" README.md` |
| Undo covers authoring state, not derived meshes | `docs/decisions.md` | `grep -q "Undo for boolean results" docs/roadmap.md` |
| Placement scope defaults to all groups | `README.md` | `grep -q "Scope defaults to \*\*All groups\*\*" README.md` |

## Do not report

Deliberate behaviour. Out of scope for a play review.

- A click on a curved wall adds one flat strip. On the outside of a round wall, Placement then
  offers **Follow the surface**, which starts off (ADR-0046, spec 0047). Other curves offer
  nothing and give no message. The handles and the tint stay on the strip.
- No mesh editing; groups are SVG-level only.
- No hosted/multi-user service.
- An older project that opens differently or not at all is not by itself a finding:
  support is best effort (`docs/charter.md`). Doing so without a notice is.
- Text is limited to left/centre/right horizontal; no RTL or text-on-path (spec 0006).
- No clearance by default — zero is the owner's workflow (ADR-0011).
- The view cube and bigger handles are already specified (`docs/specs/0007`, `0008`);
  do not re-report "the nav buttons are crude" as new — it is planned.

## Element ids and routes a walker may rely on

| Element | Id | Probe |
|---|---|---|
| model file picker | `#model` | `grep -q 'id="model"' src/app/template.ts` |
| artwork file picker | `#svg` | `grep -q 'id="svg"' src/app/template.ts` |
| visible Load model / Replace button | `#replaceModelBtn` | `grep -q 'id="replaceModelBtn"' src/app/template.ts` |
| visible Add SVG button (disabled until a face exists) | `#addSvgBtn` | `grep -q 'id="addSvgBtn"' src/app/template.ts` |
| what an SVG import left out, changed or added (only when it did) | `#artworkList .artwork-notes` | `grep -q "className = 'artwork-notes'" src/app/import-notes.ts` |
| 3D canvas host | `#view` | `grep -q 'id="view"' src/app/template.ts` |
| face list | `#faces` | `grep -q 'id="faces"' src/app/template.ts` |
| group list | `#groups` | `grep -q 'id="groups"' src/app/template.ts` |
| placement X / Y / rotation / scale X / scale Y / depth | `#x` `#y` `#rotation` `#scaleX` `#scaleY` `#placementDepth` | `grep -q 'id="scaleX"' src/app/template.ts && grep -q 'id="scaleY"' src/app/template.ts` |
| undo / redo | `#undo` `#redo` | `grep -q 'id="undo"' src/app/template.ts` |
| draft toggle | `#draft` | `grep -q 'id="draft"' src/app/template.ts` |
| **Follow the surface** toggle (shown only when the active face is a round wall) | `#wrap` | `grep -q 'id="wrap"' src/app/template.ts` |
| size readout in Placement (Width/Height mm, when a preset or group has a size) | `#presetWidth` | `grep -q 'id="presetWidth"' src/app/template.ts` |
| group actions | `#byColor` `#merge` `#byObject` | `grep -q 'id="byColor"' src/app/template.ts` |
| text controls | `#textValue` `#textFont` `#textSize` `#textSpacing` `#textAlign` `#addText` | `grep -q 'id="addText"' src/app/template.ts` |
| export | `#generate` `#export3mf` | `grep -q 'id="export3mf"' src/app/template.ts` |
| project | `#save` `#open` | `grep -q 'id="save"' src/app/template.ts` |
| canvas feedback | `#statusCentre` | `grep -q "centre.id = 'statusCentre'" src/app/status-centre.ts` |
| expand notices, Escape to collapse | `#statusToggle` | `grep -q 'id="statusToggle"' src/app/status-centre.ts` |
| scroll notices including wall actions, stale and Latest export | `#statusList` | `grep -q 'id="statusList"' src/app/status-centre.ts` |
| hold hint | `#holdHint` | `grep -q 'id="holdHint"' src/app/template.ts` |
| load example button (Help) | `#helpExample` | `grep -q 'id="helpExample"' src/app/template.ts` |
| load example button (Welcome) | `#welcomeExample` | `grep -q 'id="welcomeExample"' src/app/template.ts` |
| welcome → Help hand-off | `#welcomeHelp` | `grep -q 'id="welcomeHelp"' src/app/template.ts` |
| welcome opt-out checkbox | `#welcomeDismiss` | `grep -q 'id="welcomeDismiss"' src/app/template.ts` |
| privacy open button (desktop) | `#morePrivacy` (open `#moreBtn` first) | `grep -q 'id="morePrivacy"' src/app/template.ts` |
| privacy open button (phone) | `#openPrivacyCompact` | `grep -q 'id="openPrivacyCompact"' src/app/template.ts` |
| result chip / view-result toggle | `#viewResult` | `grep -q 'id="viewResult"' src/app/template.ts` |
| help dialog | `#help` | `grep -q 'id="help"' src/app/template.ts` |
| help button (sidebar header, all sizes) | `#sidebarHelp` | `grep -q 'id="sidebarHelp"' src/app/template.ts` |
| help open button (desktop More drawer) | `#moreHelp` (open `#moreBtn` first) | `grep -q 'id="moreHelp"' src/app/template.ts` |
| help open button (phone compact links) | `#openHelpCompact` | `grep -q 'id="openHelpCompact"' src/app/template.ts` |
| privacy dialog | `#privacy` | `grep -q 'id="privacy"' src/app/template.ts` |
| feedback dialog | `#feedback` | `grep -q 'id="feedback"' src/app/template.ts` |
| feedback open button (desktop) | `#moreFeedback` (open `#moreBtn` first) | `grep -q 'id="moreFeedback"' src/app/template.ts` |
| feedback open button (phone) | `#openFeedbackCompact` | `grep -q 'id="openFeedbackCompact"' src/app/template.ts` |

Inspect **visible** feedback, expanding and scrolling as needed. Use Edit placement then
View result before editing; Export should survive inspection, not a nudge. On a fresh
session a short click on overlapping groups leaves the hint visible. Holding still
for 350 ms opens the picker; a handle press or one group does not.

A walker may also call `window.inlayr` in the page for coordinates and state:
`faces()`, `activeFaceId()`, `handles()`, `pointOnFace`-style projections via
`faceScreenPoint`, `canvasRect()`.

## Where findings go

| Destination | Artifact | Test it must pass |
|---|---|---|
| bug | `test/e2e/` (a failing spec first, then a fix) | the app did not do what it claims, reproducibly |
| roadmap | `docs/roadmap.md`, next free number | real friction a real person would hit, and a design exists |
| docs | `README.md`, `#help`, or the spec that describes it | the app is right and the words are missing, wrong or hidden |
| doctrine | `docs/decisions.md` (ADR) plus the file that stated it | the stated rule is wrong, not its implementation |
| not-a-real-use | nothing, reason recorded in the wave output | the walker was doing something a maker would not, or wanted an outcome outside the charter's non-goals |
| rejected | nothing, reason recorded | taste, or already on the do-not-report list |

### Judging an anomaly from an `explore` walk

An anomaly is a surprise, not a verdict. Before routing it, the planner answers
these in order and records the answer:

1. **Would a real person do this?** Name who and why, in one sentence. If it needs
   a contrived goal, route `not-a-real-use` and say what the walker was doing.
2. **Does the charter already promise it?** Find the principle. If one does, it is a
   bug or a docs gap, not a feature.
3. **Is it one of the charter's non-goals?** Mesh editing, accounts, cloud sync,
   uploading models or artwork, undo of generated bodies, private slicer metadata in
   normal exports. If it IS a non-goal, route `not-a-real-use` and say which non-goal;
   if it is not, continue to the next question.
4. **Is the app right and the words missing?** Then `docs`, with the sentence the
   screen should have said.
5. **Would the fix add a step to the simple job?** Principle 1 outranks
   convenience. Route to the idea panel, not to `ready`.
6. **Only then** bug or roadmap.

Every question above leads to one of the six destinations in the table at the top of
this section. If none fits — the planner cannot say who would want it, and cannot find
a charter principle either way — it becomes a question in the owner's digest, not a
silent rejection and not an issue filed on a guess. That question is the only outcome
outside the table.
