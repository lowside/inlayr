# 0038 — Consolidate colours without merging bodies

**Status:** proposed; product decisions and implementation deferred · **Horizon:** follow-on, not a launch gate

## Story and baseline

A maker with more colours than available spools wants to assign selected existing bodies a common colour while retaining independently editable geometry. Staging at `77368a135cf619a6959a29c2249c3852a271fd0b` uses group colours, with separate underprint and outline colours (0025, 0029); 0009's slots remain proposed there. The separate protected source `3aa6bcbaf9` implements body scope, copied artwork, multiple SVGs, colours and slots, but does not guarantee vendor mapping. Do not recreate or silently import it into staging.

## Proposal

A user explicitly previews a mapping from selected existing colours or print assignments to an existing chosen colour/slot, sees every affected face, artwork, group and band, then applies or cancels. No automatic nearest-colour substitutions; no change on opening the preview. The exact selection scope, eligible targets and conflict resolution are owner decisions, not implementation approval. Source, insert, underprint and outline are distinct targets; never silently include source or an unselected band. Outline clusters retain 0026's agreement rule: identify affected cluster members and any conflict before applying; do not silently expand selection or suppress an existing refusal.

A colour/slot assignment is not a group merge or geometry union. Keep every body's identity, name, geometry, depth, visibility, placement, grouping, order and pocket contribution. Keep independent copies independent and preserve artwork identities and paint order. Preview and export use the chosen assignment under the actual landed baseline. One confirmed operation is one undoable edit; cancel is no edit. If the implementation adds stored state, specify a version hop, migration and deterministic round-trip before shipping.

## Reconciliation with 0009 and 0032–0034

0009's proposed slot table is a project-level assignment, not a guarantee that a slicer chooses an extruder: standard 3MF materials and colours cannot encode a standard filament slot. Distinct slots with identical colours may be indistinguishable to colour-matching slicers. 0009 proposes RGB Euclidean distance **less than 32 on 0–255 channels** (maximum distance ≈441.67) for near-colour ambiguity warnings; this is a warning threshold, not a consolidation rule, not a perceptual guarantee, and equality at 32 is not near. Reuse the shared ADR-0035 comparison if the relevant warning ships. 0009's proposed sort by slot conflicts with this proposal's order-preservation requirement and with existing face/group ordering: retain paint and body order unless the owner separately approves an export-order change. Never claim that grouping material entries merges or preserves geometry by itself; test each exported object.

0032's owning-body scope must remain unchanged for each affected face; 0033's copied artwork is independently editable, never linked by consolidation; 0034's separate SVG identities and object indexes stay intact. Their staging specs are proposals, not already implemented there. Protected-source behaviour is a separate integration baseline, not a dependency to cherry-pick implicitly.

## Failing cases first and acceptance

1. Two separate coloured groups on a synthetic box are explicitly assigned one colour: after Generate, both exported objects remain separately named, ordered and geometrically identical to their pre-edit counterparts, and their standard material colours match. Pocket/source volume and per-object geometry are unchanged.
2. The preview names precisely what will change, including a base band when selected; cancel leaves state and undo untouched. Apply is one undo step; undo/redo restore assignments without changing groups or body identity.
3. A partial outline-cluster selection produces a named conflict or explicit choice, not a silent expansion. Hidden or zero-depth groups are distinguished from bodies actually exported.
4. On a slot-enabled baseline, changing one selected assignment does not change the colour or assignment of unselected slots or bodies; same-colour distinct slots are not falsely advertised as distinct automatic slicer assignments. Near-colour threshold boundary is tested at distances 31, 32 and 33 RGB units.
5. With two bodies, copied faces and multiple SVGs, selection affects only the explicitly chosen scope; source body, other face and unrelated artwork remain unchanged. Round-trip preserves assignments, body order and scope on a baseline with persistent slots.

## Test and evidence plan

After decisions, write deterministic state/history tests and export tests comparing names, order, per-body mesh/volume, source pocket and 3MF object/material references before and after; include disjoint, touching and outline-conflict fixtures. Add Playwright e2e on a synthetic local model and artwork: preview the mapping, cancel, apply, undo and export, asserting the visible targets and distinct resulting objects. Test persistence and migration only if a new stored field is approved. Capture preview and applied states. A vendor slicer check, if separately authorised, is manual evidence only and must record its exact version and outcome; it is not a claim or launch gate.

## Owner decisions before implementation

- Is the target a colour, a slot, or both on each supported baseline? Choose the selection scope, source/band inclusion, conflict UX and whether hidden groups can be selected.
- Should a same-colour slot remain distinct, and how should its ambiguity be communicated? Never infer physical spool identity from RGB.
- Does the 0009 slot-sort proposal change? Until explicitly decided, this proposal preserves existing body and paint order.

## Exclusions

No body union, regrouping, geometry repair, automatic colour reduction, palette quantisation, printer discovery, guaranteed vendor mapping, private vendor export, templates, batch work, exploded views or full wrap. None is a launch gate.
