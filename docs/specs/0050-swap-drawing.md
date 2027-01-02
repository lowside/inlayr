# 0050 — Swap a drawing and keep its settings

**Status:** implemented · **Issue:** [#132](https://github.com/lowside/inlayr/issues/132) ·
**Amends:** spec [0034](0034-multi-svg-workflow.md) (the artwork list gains **Replace**) ·
**No project format change.**

## Problem

A new version of a drawing could only be brought in by removing the old one and
adding the new one, which loses every group's colour, depth and placement.

## UI

Each drawing in **Files** has a **Replace** button beside **Remove**. It opens a
file picker for one SVG. The new drawing takes the old one's place in the list,
and keeps the old stroke mode. The swap is one undo step. A file that cannot be
read, or has no shapes to inlay, changes nothing and says so.

A message stays on the canvas until dismissed, undone or replaced by the next
swap. **Add SVG** and the several-files dialog are unchanged.

## Placement

The old drawing is read again with the stroke mode and SVG reader version saved
with it, so its position on the page is known.

1. **Same page** — the same `viewBox`, or without one the same width and height.
   The pages are lined up: an unchanged shape stays where it was, and each
   matched group keeps its own position, rotation and scale.
2. **Past the edge** — if lining up would put part of the drawing off the face,
   and the old drawing was not, rule 3 applies instead and the message says so.
3. **Different page** — the drawing is fitted inside the old drawing's box and
   centred on it, keeping its own proportions. The box is measured along the old
   drawing's axes, so its rotation and mirroring are kept.

Under rules 2 and 3 the drawing is placed as one piece. If a colour had been
moved, turned or sized on its own, the message says that was not kept.

Nothing else on the face moves, whether the drawing is first, middle or only.

## Groups

Groups are matched by name, only inside the replaced drawing. If the old groups
are the **By fill colour** groups, the new drawing is grouped by colour first, with
more than one group of a colour where [0056](0056-colours-as-drawn.md) needs it, up to
the same limits. A
group still named after its colour matches by the file's colour even after it
was repainted.

- A matched group keeps its name, colour, filament slot, depth and how it was
  entered, layer height, clearance, visibility, base layers, outline, and the
  saved depth of an excluded group.
- A new group gets default settings and the placement of the drawing's first
  group.
- If the groups had been merged, split or mixed by hand, only the drawing's
  place and size are kept, and the message says group settings were not. Text in
  a mixed group stays.

A group that was deleted comes back as a new one if the file still has it.

## Message

Which of the three rules placed the drawing; the new and old size in the chosen unit; the groups whose settings were kept, the new ones and the gone ones; that
a matched group kept its colour when the file changed it; other faces still using the
old file. If the swap is past a limit of [0056](0056-colours-as-drawn.md), the
message starts by saying that some shapes will or may be hidden, and whether **By fill
colour** may still split the new drawing.

## Reset placement

On a group, **Reset placement** returns it to the size the swap gave the
drawing, also after save and reopen. On **All groups** it means what it does for
any drawing ([0034](0034-multi-svg-workflow.md#size-of-each-svg)): the new file
goes back to the size **Add SVG** would give it, not the size the swap gave it.

## Known limits

- A drawing app that crops the page to the artwork gives a new page when detail
  is added outside the old bounds. That is rule 3, and the shapes shift.
- Layers parked outside the page are moved onto the artwork by matching shapes,
  so editing them can change where they land.

## Acceptance

Unit tests are in `test/replace-artwork.test.ts`; browser tests in
`test/e2e/replace-artwork.test.ts`. Positions are within 0.01 mm.

| Criterion | Test |
|---|---|
| Same page, one shape added: unchanged shapes stay, in a turned layout | unit `keeps every unchanged shape in place in a turned layout` |
| Same, mirrored layout | unit `… in a mirrored layout` |
| Same, one colour moved, turned and sized on its own | unit `… with one colour moved on its own` |
| Same `viewBox` written in mm and in px | unit `lines up the same viewBox written in mm and in px` |
| Different page, taller or wider: inside the old box, centred | unit `fits a taller drawing inside the old box, centred` and `fits a wider …` |
| Turned, mirrored layout: box measured along the drawing's axes, mirroring kept | unit `measures the old box along the drawing's own axes` |
| Lining up would pass the edge: fallback, and the message says so | unit `fits in the old box when lining up would pass the face edge` |
| Old drawing already past the edge: still lined up | unit `lines up a drawing that was already past the edge` |
| Placed as one piece: a separately moved colour is reported | unit `says a separately moved colour was not kept` |
| Replacing the first, middle or only drawing moves nothing else | unit `moves nothing else on the face` |
| Matched groups keep every setting; new ones get the first group's placement | unit `keeps every setting of a matched group` |
| By fill colour groups still match | unit `matches By fill colour groups after a repaint` |
| Same-named group in another drawing untouched | unit `moves nothing else on the face` |
| Merged or split by hand: place and size only, text stays | unit `keeps place and size only after a hand merge` and `… after a hand split` |
| Old stroke mode kept and used to find the old position | unit `keeps the old stroke mode` |
| Unreadable or shapeless file changes nothing | unit `changes nothing when the file cannot be used`; e2e `refuses a file with no shapes` |
| One undo restores everything | e2e `swaps a drawing, keeps its settings, and undoes in one step` |
| Save and reopen keeps positions; Reset placement returns the swapped size | unit `keeps positions and Reset placement size through save and reopen` |
| Message: rule, old and new size, new and gone groups | e2e `swaps a drawing …` |
| Message names other faces using the old file | e2e `names the other faces still using the old file` |
| Reachable on a 390 px phone | e2e `works on a phone` |
| Several-files dialog as before | existing `test/e2e/multi-face.test.ts` |
