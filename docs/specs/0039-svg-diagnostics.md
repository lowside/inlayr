# 0039 — Actionable SVG import diagnostics

**Status:** proposed; product decisions and implementation deferred · **Horizon:** follow-on, not a launch gate

## Story and baseline

A maker needs to understand why an SVG imports differently from its source, and what to change in the source file. Staging at `77368a135cf619a6959a29c2249c3852a271fd0b` imports SVG artwork; `src/core/svg-artwork.ts` uses `SVGLoader`, accepts drawable tags and supports fill or stroke treatment (ADR-0005). This proposal does not assert that every SVG feature can be detected accurately. The separate protected source `3aa6bcbaf9` implements body scope, copied artwork, multiple SVGs, colours and slots; it is not staging, and its vendor mapping is not guaranteed. Integrate against the actual landed baseline, not by silently importing protected work.

## Proposal

Return structured diagnostics alongside a successful parse, or alongside an import failure when available: stable category/code, severity, SVG filename/artwork identity, element id or a useful fallback, observed issue and a concrete next action. Group repeated occurrences with a count while retaining enough identity to find affected elements. For example, an unsupported feature identified reliably could say which element was affected and suggest converting it to paths in an SVG editor; never prescribe a fix for a condition not actually detected. A malformed file identifies the file and failure and suggests validating it; do not expose raw markup or arbitrary external content as HTML.

Differentiate **ignored**, **approximated** and **fatal** only when the parser has evidence; do not call a successful import complete merely because no diagnostics were produced. A partial import remains visibly partial. The user can inspect diagnostics after the transient import status, dismiss the display without editing the artwork, and retry after fixing the source. No diagnostic changes geometry, grouping, paint order, source SVG, colours or stroke mode. A fatal import does not replace existing artwork. Advice is not a printability guarantee.

At staging's one-artwork-per-face baseline, identify the face and filename. On an integrated 0034 multi-SVG baseline, diagnostics belong to the specific artwork entry: adding or removing another SVG must not move, duplicate or erase its messages; failed multi-file assignment remains atomic under the landed contract. On an integrated 0033 copy baseline, copied artwork diagnostics are associated with the destination independently; editing or removing a copy must not affect the source. Body scope (0032) is not an SVG import diagnostic and is reported separately. Never infer slicer or vendor slot behaviour from SVG colours.

## Failing cases first and acceptance

1. A locally supplied malformed SVG fails with a named file, a useful error and a next action; the existing face, groups, undo history and generated state are unchanged.
2. A synthetic SVG containing a reliably detectable unsupported construct alongside a supported rectangle imports the rectangle, reports the construct as ignored or approximated with element identity and next action, and explicitly indicates partial import. The precise constructs and expected parser behaviour must be established by tests before wording them as supported diagnostics.
3. A clean supported SVG has no false warning, while the UI does not claim that the SVG is fully supported. Duplicate issues aggregate deterministically; malicious element names are rendered as text, not executable markup.
4. A retry with corrected source removes the obsolete diagnostic for that artwork; cancel leaves it and the existing artwork unchanged. Dismissing a message changes no model state.
5. On a multi-SVG baseline, a failed file in an atomic multi-file operation changes no face; successful separate imports identify their own messages, and removal or copying affects only the appropriate artwork. Paint order, body scope and exported object geometry remain unchanged by diagnostics.

## Test and evidence plan

Before implementing, write deterministic parser tests with synthetic supported, malformed, mixed-supported/unsupported, duplicate and hostile-label SVGs; assert diagnostic code, severity, element identity, count, suggested action and actual imported contours, not just message presence. Test atomic failure and unchanged workspace/history separately. Add Playwright e2e with local fixtures: import a mixed SVG, observe actionable partial-import diagnostics, retry a corrected SVG, verify old messages disappear and export still works; separately assert malformed import preserves existing artwork. Exercise multiple SVGs and independent copies only on an integrated baseline that supports them. Capture the partial and corrected states in the running app. No network or external SVG assets.

## Owner decisions before implementation

- Which concrete SVG features warrant detection, what is the minimum reliable evidence for each, and which are ignored versus approximated? Establish these against actual parser behaviour, not a generic SVG feature list.
- Where should durable diagnostics live, how much detail is shown, and should a copy re-evaluate or copy diagnostic records? Resolve lifecycle and accessibility before implementation.
- Do diagnostics need persistence across project save/open, or are they recomputed from stored source? A new stored field needs a separate version hop, migration and round-trip test; none is selected here.

## Exclusions

No automatic SVG rewriting, external resource fetching, new SVG rendering engine, printer-profile inference, printability certification, geometry or paint-order changes, vendor-specific export, templates, batch work, exploded views or full wrap. None is a launch gate.
