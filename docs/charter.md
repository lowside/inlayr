# inlayr product charter

## Who it is for
Makers who want inlaid artwork or text in a 3D-printed part, from first-time users to people who make the same kind of part often.

## The job
Put SVG artwork or text onto a face of a 3D model (STL or 3MF) and get separate, coloured inlay bodies ready to slice, without doing booleans in CAD.

## Where it is going
Flat faces are the first and main use today. Curved faces are next, in this order: round walls end to end, then other curves. Each step ships something usable before the next starts. New work should not assume a face is flat where it can reasonably avoid it.

### What comes first
1. Lost work, wrong output or a dead end in something people do every time.
2. Making the main job quicker or clearer.
3. Everything else, by how often it will come up.

A rare case waits even when it is easy to prove. Each batch includes at least one improvement from line 2.

## What it should do well
An idea should help at least one of these and break none.

| # | Principle | Test |
|---|---|---|
| 1 | Simple jobs stay simple | One drawing on one face, through to a 3MF, takes no more steps or decisions than before. New power stays out of the way until it is needed. The click count for this job is recorded at every batch and may not rise. |
| 2 | Finish the job without CAD | The downloaded 3MF needs no boolean work before slicing. |
| 3 | Geometry is right | Size, depth and position match what was entered. Bodies are closed; pockets have no gap unless asked for; overlaps are named. Where a shape cannot be handled, say so and handle the rest; one unsupported shape does not hold back a feature that works for the others. |
| 4 | Older projects keep working, best effort | Try to open older project files with the same result. This does not block a better design. If a change alters or cannot open an older project, inlayr says so. If old work was read wrongly, correct it and say so. |
| 5 | Say what happened | Anything left out, changed, trimmed, stale or risky is shown in plain words. Warnings inform; they do not block export. A warning must be true and worth acting on; a false warning is a defect. |
| 6 | A first-time maker can finish | From an empty app to a 3MF with visible controls and no instructions on order. |
| 7 | Easy to redo and adjust | Authoring edits undo; a job reopens weeks later; either side of a pair can be edited alone. |
| 8 | Files stay private | Models and artwork never leave the browser. No account. Only feedback the user sends goes out. |
| 9 | Honest with slicers | Standard 3MF only. No posing as a slicer; no promise of automatic filament assignment. |
| 10 | No long waits | An aim, not a check: a click responds in about a second, anything longer shows progress and can be cancelled, and nothing takes more than about ten seconds. Judged by using the app. A slow reading on a busy computer is not a defect; act only when it is far too long every time or shows no progress. No change waits on a measured time. |

## What it will not do
- Mesh editing (moving vertices, sculpting).
- A hosted multi-user service, accounts or cloud sync.
- Upload models or artwork for processing.
- Undo of generated bodies (generate again).
- Write private slicer metadata into normal exports.
- **Not now:** V-bit engraving, templates, batch jobs, exploded views, vendor-specific export.

## How ideas are approved
Reviewers with different jobs approve, refine or decline. The skeptic and engineer always take part; the user reviewer joins when something on screen changes. A plausible need is enough to consider an idea; proof from real use is welcome but not required. Reviewers also say how often it will come up, roughly how big it is, and what it goes ahead of. They ask, in order: what problem does it solve, which principle does it serve, does it break one, is there a simpler way? An approved idea gets a spec with testable criteria before it is built.

Making the app do what its spec already says is a bug fix, not an idea. It needs a failing test and a code review, not a panel.

### Sensitive changes
These are allowed, and every reviewer taking part can approve them, with more scrutiny:
- the project file format, or what is exported
- a dependency added, replaced or upgraded
- existing behaviour removed or changed
- work larger than 2-3 PRs
- curved faces

For a sensitive change the spec comes first and must say what changes for the user, what happens to older projects, what simpler option was rejected and how to back it out. Every reviewer taking part must approve the spec, a stronger model reviews the code, and the change is named in the batch summary to the owner. New screens are designed and checked for usability before they are built.

### Still the owner's
- Promoting a batch and releasing to the live site.
- Anything under "What it will not do", or a change to this charter.
- An idea the reviewers still disagree on after one round of refinement.
