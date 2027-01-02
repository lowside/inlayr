# 0038 — Merge one filament slot into another

**Status:** decided by the owner on 2026-12-25 as **"Merge slot into…" only**; implemented ·
**Amends:** [0009](0009-material-mapping.md) slot removal ·
**Touches:** [0016](0016-wall-thickness-warnings.md) feedback list, [0029](0029-group-colour-editing.md)

The owner narrowed this spec on 2026-12-25: the only new control is merging one filament slot into
another. Every other colour-consolidation idea in the first draft is dropped, because the shipped
controls below already cover it. No open question remains for this spec.

## Story

As a maker with four spools, I want to put the bodies from one filament slot onto another, so a
seven-colour logo fits my printer without editing every group card.

## What already ships

The first draft predated project version 10. Most of what it asked for now exists:

| Need | Shipped control |
|---|---|
| Put one body on a chosen spool | Print slot on each group, base layer and outline (0009) |
| Recolour every body on a spool | Slot colour, in Settings (0009 AC8) |
| Change one artwork colour everywhere | Replace everywhere (0029) |
| Set one artwork colour on several groups | Bulk Apply (0029) |
| Warn about similar spools or too many | Slot warning in Settings; Latest export |

**What is missing** is moving a whole slot to a slot the maker chooses. The bundled Logo inlay
uses seven slots, and its Generate message says "7 slots exceed a four-spool AMS." The only
whole-slot action is ✕, which moves the bodies to the **source** slot without asking. On the logo,
removing slot 7 assigns that group to slot 1, the model's own filament.

## Proposal

One operation, `mergeSlot(from, to)`, replaces the ✕ behaviour in the slot table.

- Each slot row except the source has **Merge…**. It opens one inline form under the row, with a
  **Merge into** list of the other slots, no slot preselected, and **Merge** and **Cancel**. Merge
  stays disabled until a slot is chosen. The list labels each slot as Print slot does, number, name
  and colour ("2 · Filament 2 · #ff0000"), and the chosen one shows its colour on its edge.
- The open form keeps its two slots, not their numbers: it follows them when another removal
  renumbers the list, and closes if either goes. Undo, Redo and opening another project close it.
- Once a slot is chosen, the form names what moves: "Moves Face 1: Yellow, Face 1: Yellow base 1
  and Face 2: Star (hidden) to slot 2 · Filament 2. Slots 6–7 become 5–6."
- If the target is the source slot, it adds "This is the model's colour, so these will not show."
- Merging moves every fill, base layer and outline on that slot, on every face, including hidden
  and excluded groups. It then removes the slot and renumbers later ones, as ✕ does today.
- An unused slot keeps ✕, which removes it at once. A slot becomes unused the moment its last body
  leaves it, including by turning an outline off. A colour change removes the slot it empties
  instead, unless it is the maker's (0009).
- A slot is renumbered only if, when its number changes, its name is the default for the old number
  (`Filament 3` on slot 3 becomes `Filament 2`). Anything else was typed and never changes, such as
  `Filament 3` on slot 2. Opening a project changes no name.
- After a merge or ✕, focus goes to the target's (or next row's) **Merge…**, or to the source row's
  colour, never a text box, so Ctrl/⌘+Z undoes it at once. Undo and Redo dismiss the confirmation.
- Slot scope is the only scope. For part of a slot, use the existing Print slot selectors.

Group names, geometry, depth, visibility and the SVG do not change. The card swatch, the preview and
the 3MF all show the target slot's colour (0009).

**Outlines cannot start to disagree.** Bands in one shape must share a slot. A merge moves every
band on the slot together, so bands that matched before still match. The first draft's partial
selection conflict cannot occur. Bands of one shape that were on different slots, and so refused,
agree once their slots are merged: each outline takes the target slot's colour, as it does when a
slot is chosen (0009).

**Export order follows 0009:** source bodies first, then inserts in drawing order, whatever their
slots. A merge therefore never moves a body in the file, so it cannot change which of two overlapping
bodies prints.

## Where it appears

| Place | Content |
|---|---|
| Sidebar, Settings, Filament slots | The control and its form |
| Canvas feedback | "7 slots exceed a four-spool AMS." with **Open filament slots**, which shows the sidebar, opens Settings and focuses the first Merge… button. It changes no value and no selection. |
| Canvas feedback, six-second message | "Merged slot 5 into slot 2. 6 slots left." When the target's number moves: "Merged slot 2 into slot 5, now slot 4. 6 slots left." |
| More drawer | Nothing. Slots are project editing, not a file or export option. |

**The slot-count notice must be live.** The play review asks for a lasting amber notice instead of a
line in the green Generate message (finding 11). If it is stored as a Generate result, a merge makes
it stale, and it would read "Previous generate: 7 slots exceed…" with four slots left. It needs its
own key, recomputed when the slot table changes. It appears once more than four slots print (0009), so
the Logo inlay shows it on loading. The Simple intro does not.

**Replace everywhere** is not a merge: it moves bodies to the slot with the new colour, or to a new
one, and removes a slot only if that empties it and it is not the maker's (0009). Its form says: "To
use fewer filaments, merge slots in Settings."

## Acceptance criteria

- **AC1** — On the Logo inlay, whose groups use slots 2–7, merging 7 into 6 leaves six slots and
  assignments `2,3,4,5,6,6`. Merging 3 into 2 from the original state gives `2,2,3,4,5,6`, and
  slots 3–6 keep the colours and any typed names of the former 4–7; default names follow the new
  numbers.
- **AC2** — Generate and export before and after merging 7 into 6. The set of object names and each
  object's vertices and triangles are identical, there is one fewer `<base>`, and both merged
  bodies share a colour group. Order follows 0009 AC5.
- **AC3** — With a fill, a base layer, an outline, a hidden group and an excluded group on slot 3
  across two faces, the form names all five, marking the last two "(hidden)" and "(excluded)". All
  five move. Bodies on other slots keep the same slot name and colour.
- **AC4** — Merge is disabled until a slot is chosen. Choosing one and then Cancel leaves the slots,
  the undo depth and the enabled Export button unchanged, and focus returns to Merge….
- **AC5** — One Undo restores every assignment, slot name, slot colour and the source slot number.
  Redo repeats the merge.
- **AC6** — Choosing the source slot shows "This is the model's colour". The source row has no
  Merge… or ✕. Merging a slot below the source slot leaves the source on the same filament.
- **AC7** — Two touching outlined groups whose outlines share slot 4 still export one band after 4
  is merged into 2, with no outline refusal.
- **AC8** — The slot-count notice appears with five slots that print (0009), before any Generate. Merging to four
  removes it without another Generate. At no point does a notice contain "Previous generate" and
  "slots exceed".
- **AC9** — With the sidebar hidden and another face active, **Open filament slots** shows the
  sidebar and focuses the first Merge… button. The active face, selection, values and undo depth
  are unchanged.
- **AC10** — After a merge, `group.color` and `underprint[].color` are unchanged, outlines on the
  target slot store its colour, and the swatches, preview and export use the target slot's colour.
  Save and reopen keep the assignments at an unchanged `PROJECT_VERSION`.

## Test mapping

The state change is a pure function beside `assignSlots` in `src/core/filaments.ts`. AC1, AC3, AC5
and AC10 go in `test/workspace.test.ts` and `test/project.test.ts`, AC2 in
`test/group-export.test.ts`, and AC7 in `test/outline.test.ts`. AC4, AC6, AC8 and AC9 are e2e in
`test/e2e/units-colour.test.ts`, whose existing `.slotDelete` case removes a used slot and must be
updated. Update 0009's "Removing a slot moves its bodies to the source slot" in the same change.

## Non-goals

Merging groups or geometry, automatic or nearest-colour reduction, choosing a scope smaller than a
slot, a second consolidation surface of any kind (the first draft's multi-colour preview is dropped
by the owner's 2026-12-25 decision), and any promise about which spool a slicer assigns. A standard
3MF cannot carry a slot number (0009, ADR-0018).
