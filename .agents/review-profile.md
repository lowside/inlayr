# Review Profile

Skill: `adversarial-review`. Repo-specific facts only. No line numbers.

## Gates

| Gate | Command |
|---|---|
| probes | `bash .agents/play-probes.sh` |
| build/typecheck | `npm run typecheck` |
| unit | `npm test` |
| end-to-end | `npx vitest run --config vitest.e2e.config.ts` |
| all | `make check` |

## Sources of truth

| Domain | Source | How to query it |
|---|---|---|
| export contract | `docs/specs/0002-pocket-export.md`, `ADR-0002`, `ADR-0010`, `ADR-0011` | `grep -n "AC" docs/specs/0002-pocket-export.md` |
| project format | `docs/specs/0003-project-file.md`, `src/core/project.ts` | `grep -n "PROJECT_VERSION\|migrateV" src/core/project.ts` |
| local recovery | `docs/specs/0040-local-recovery.md` | `grep -n "AC" docs/specs/0040-local-recovery.md` |
| placement size | `docs/specs/0036-physical-placement.md` | `grep -n "AC\|exports" docs/specs/0036-physical-placement.md` |
| 3MF writer | `src/core/threemf.ts`, `ADR-0003` | `grep -n "export function write3mf\|export function parse3mf" src/core/threemf.ts` |
| manifest | `src/core/geometry.ts` | `grep -n "export function \(clip\|cutPockets\|solidFromMesh\)" src/core/geometry.ts` |

## Surfaces

| Surface | Symbol or predicate | Probe |
|---|---|---|
| export pipeline | `output`, `wireExportButtons` | `grep -rn "export async function output\|export function wireExportButtons" src/app/export.ts` |
| geometry intersection | `cutPockets`, `clipArtwork` | `grep -rn "export function cutPockets" src/core/geometry.ts` |
| overlap diagnostic | `artworkOverlaps` | `grep -rn "export function artworkOverlaps" src/core/overlap.ts` |
| project lifecycle | `replaceJob`, `syncDirtyState`, `saveProject` | `grep -rn "async function replaceJob\|function syncDirtyState" src/app/main.ts` |
| recovery | `jobKey`, `createDraftStore`, `inspectDraft` | `grep -n "export function jobKey\\|export function createDraftStore" src/app/recovery.ts` |
| dimensions | `artworkDimensions`, `widthToScale`, `fitAndCenter` | `grep -rn "export function artworkDimensions\|export function fitAndCenter" src/core/dimensions.ts` |
| size control | `createPlacementSizeControl` | `grep -rn "export function createPlacementSizeControl" src/app/placement-size.ts` |

## Seams

| Seam | End A | End B | Probe |
|---|---|---|---|
| placement→clipper | `widthToScale` / `effectivePlacement` | `clipArtwork` | `grep -rn "effectivePlacement" src/core/workspace.ts` |
| dirty state→replacement | `hasUnsavedChanges` | `replaceJob` | `grep -rn "hasUnsavedChanges(state, savedState)" src/app/main.ts` |
| draft→project parser | `inspectDraft` | `parse` (project) | `grep -n "export function inspectDraft" src/app/recovery.ts` |
| export bodies→overlap check | `output` | `overlapSearch` | `grep -rn "overlapSearch" src/app/export.ts` |
| slot/colour→3MF materials | group colour | `write3mf` basematerials | `grep -rn "basematerials" src/core/threemf.ts` |

## Class instances

| Class | Surface | Invariant | Counterexample to demand |
|---|---|---|---|
| In-flight reply applied to a new context | `replaceJob` | For all prepares, only the newest request may commit, even when an older read finishes last | Two rapid model loads where the first resolves last |
| Body read before size guard | project/recovery import | A size or version check runs before bytes are parsed | A draft record larger than the cap |
| Vacuous assertion | e2e placement/export | Every new assertion fails when its fix is reverted | Revert the fix and watch the check go red |
| Rule value from memory | thresholds/tolerances | Each numeric constant is traceable to a spec line | Change 1e-6 to 1e-3 and confirm the test notices |
| Cache keyed by server-assigned ids | recovery `jobKey` | A draft read never crosses its job identity | Two projects with the same stem but different model hashes |

## Ledger

| Pattern | Why unmechanizable | Probe |
|---|---|---|
| Slicer recognition of materials | Requires vendor software and a human | `grep -rn "untested" docs/slicer-compatibility.md` |
| Physical print fidelity | Requires hardware | `grep -n "0037\|0038\|0039" docs/roadmap.md` |

## Evidence

| Commit | Symbol | What was wrong | Verified against |
|---|---|---|---|
| `7222faf` | `artworkOverlaps` (then `firstArtworkOverlap`) | Watertightness alone was read as no overlap | spec 0002 AC7 |
| `abe854f` | `jobKey` | A reload destroyed unsaved work | spec 0040 |
| `48d7db7` | `widthToScale` | Scale percentage was the only size control | spec 0036 |

## Unverified

| Area | Marker | What would settle it |
|---|---|---|
| Vendor filament mapping | spec 0009 AC10/AC11 | A GUI import in each slicer on the same hash |
| Phone precision editing | spec 0012 | Real maker feedback on a phone |
