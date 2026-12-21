# 0037 — Advisory printability hints: width and printer layers

**Status:** proposed; product decisions and implementation deferred · **Horizon:** follow-on, not a launch gate

## Story and baseline

A maker needs to find fine features and depths that may not print as intended before exporting. Staging at `77368a135cf619a6959a29c2249c3852a271fd0b` has sampled wall-thickness warnings (0016), underprint stacks (0025), and layer-based depth entry (0027); none proves a feature printable. The separate protected source `3aa6bcbaf9` implements body scope, copied artwork, multiple SVGs, colours and slots; it is not staging, and its vendor slot mapping is not guaranteed. Integration must respect whichever baseline is actually landed, rather than importing that work here.

## Two independent checks

### Minimum width

Propose an opt-in advisory for printable insert, base and outline cross-sections after placement, clearance and outline operations, measured in the face plane in **mm**. A user explicitly enters a positive minimum width in mm; no nozzle, line width, printer profile or material is inferred. A feature narrower than the entered threshold is reported with face, artwork/group and band where identifiable, measured width and threshold, and a suggested action to widen it or lower the threshold. Equality does not warn. The algorithm, treatment of taper and holes, resolution and uncertainty are owner decisions: until approved, never claim complete detection or that an unflagged feature is safe. Unsupported or unmeasurable sections report **not checked**, not a pass. With body-scoped clipping, measure the actual scoped output, not a neighbouring body or an untrimmed preview; label unavailable exact geometry accordingly.

### Layer alignment

Separately propose checking each exported insert depth and underprint band thickness against an **explicitly confirmed** positive layer height in mm. An existing 0027 height (including its 0.2 mm default) is an authoring ruler, not evidence of a printer setting; ask for confirmation before presenting it as a print check. Compare distance to the nearest integer multiple of height, in mm, with `1e-6 mm` tolerance (0027); values further away are advisory, with actual mm, fractional layer count and the chosen height. Check band boundaries relative to the stated reference, not merely whether total stack depth is aligned. First-layer height, variable layers and slicer placement can invalidate this simple grid; state these limits, and report unknown rather than pass if the reference plane is not established. No automatic snapping, geometry changes, export blocking or printer configuration inference.

Both warnings are distinct from 0016's sampled wall warning, which checks inward **total** stack depth against material behind the artwork. Hide/zero-depth exclusions follow actual export. Warnings update on relevant edits, never modify authoring state, undo, colour, paint order, pockets or output; Generate and export remain available. Existing warnings must not be replaced or called a guarantee.

## Failing cases first and acceptance

1. With a confirmed threshold of 0.4 mm, a synthetic 0.3 mm bar is named as narrow; a 0.4 mm bar is not. An unsupported shape is explicitly not checked. A 2× scaled bar uses its placed width; holes and clipped-away sections are not treated as printable material.
2. At confirmed 0.2 mm height, a 0.5 mm insert reports 2.5 layers; a 0.4 mm band reports two, while an off-grid intermediate band is named even if total depth is on-grid. Floating noise within `1e-6 mm` is on-grid.
3. Without explicit confirmation, or with an unknown reference, no printer-alignment pass is asserted. Changing the ruler or geometry refreshes hints without snapping; hidden and zero-depth groups are not reported as exported.
4. The existing wall warning still reports a 1.3 mm inward stack against a 1 mm wall; dismissing or resolving one hint does not erase the other. Generate/export remain possible and unchanged.
5. With scoped multi-body output, an off-body feature is not reported as though printed; copies and separate SVGs identify the correct face and artwork without modifying either.

## Test and evidence plan

Implement only after decisions below. Write deterministic unit tests for width boundaries, transformations, clipping, holes, uncheckable input and threshold units; layer-grid tolerance, intermediate boundaries, unknown reference, invalid height and independent wall warnings. Add Playwright e2e with a local box and synthetic SVG: explicitly enter/confirm thresholds, observe named hints, change dimensions to resolve each, generate and export, and assert unchanged geometry/state and a separately visible wall warning. Exercise scoped bodies, copies and multiple SVGs only on a baseline that implements them. Capture the warning state and resolved state in the running app. No hardware or vendor slicer is needed for these tests.

## Owner decisions before implementation

- Which width definition, approximation/error bound, feasible cost and unsupported-geometry policy give a useful honest signal? A fixed nozzle-derived threshold is not approved.
- Is a confirmed user-entered height and a declared planar reference sufficient, and which insert/band boundaries should be checked? Variable-layer and first-layer profiles remain outside this proposal.
- Where do thresholds live and how are they shared or persisted? A new project field requires its own format version, migration and round-trip tests; none is chosen here.

## Exclusions

Not slicer simulation, structural certification, exact wall analysis, automatic repairs, geometry or paint-order changes, device discovery, vendor-specific export, templates, batch work, exploded views or full wrap. None is a launch gate.
