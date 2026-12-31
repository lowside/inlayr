# 0045 — Sidebar and legend polish

**Status:** implemented · **Horizon:** P2.1 ·
**Amends:** spec [0009](0009-material-mapping.md) (legend sentence), specs
[0028](0028-source-colour.md) and [0032](0032-object-scoped-inlay.md) (body name), spec [0029](0029-group-colour-editing.md)
(colour notices), spec [0040](0040-local-recovery.md) (Discard button) ·
**Source:** play-review batch 7, findings 21, 22, 24, 25, 27 ·
**Owner decision (2026-12-25):** the source body is `Model` in the exported 3MF as well as on screen.

## Problem

Five small usability gaps found in batch 7 and routed to spec 0045:

**F21 — Opening a card does not scroll its depth into view.**
When a card is opened via the ▸ fold button, the depth input can remain above
the viewport's visible area in the sidebar. The user has to scroll manually.

**F22 — Section headings do not look openable.**
The Faces and Groups `<details>` section headings have no disclosure marker, so a
first-time user cannot tell they are interactive.

**F24 — Legend line repeats the slot name when it is the default.**
The 3MF legend (and status line) writes `Filament 1 (Filament 1): …` when the
slot name has not been changed from the default. The source model body is called
"Source" in the 3MF object list; that term appeared in the legend and confused
walkers who had already read "Model" everywhere else in the app.

**F25 — Discard draft looks like Restore draft.**
Both buttons in the recovery callout share the same neutral border. Discard
deletes the draft irreversibly on one click with no confirmation; it should read
as a destructive action like the Delete button on group cards.

**F27 — Face list row says "tri" and "groups"; body row is redundant when there is only one body.**
"tri" is a mesh internal (triangle count), not a user concept. The count that
matters to a user is SVG objects. "Body 1 of 1" in the owning-body row is
meaningless when every face belongs to the same body.

Additionally, the colour-match notices in `colorWarnings()` compare artwork colours,
but the export assigns filaments by print slot (spec 0009). They could claim that
two bodies print on one filament when they do not, and said nothing when bodies
with different artwork colours shared a slot.

## Changes

### F21 — Scroll depth into view on card open (`src/app/group-rows.ts`)

After `expanded.add(group.id)` and `context.renderGroups()`, find the
newly mounted depth input in the rebuilt card and call
`scrollIntoView({ block: 'nearest', inline: 'nearest' })`.
Collapsing (removing from `expanded`) does not scroll.

### F22 — Disclosure marker on sidebar section headings (`src/app/style.css`)

Add `▸` as a `::before` pseudo-element to `.sidebar-section > summary`.
Change the content to `▾` when the section is `[open]`.
This matches the existing fold-button pattern on group cards.

### F24 — Legend line (`src/core/threemf.ts`, `src/app/export.ts`)

**Body name:** rename the source mesh body from `Source` to `Model` in
`export.ts`. Applies to raw mode (`{ name: 'Model' }`) and pocketed mode
(`'Model'` / `'Model N'` for a split source). The 3MF object is now named
`Model` in the slicer.

**Legend sentence:** omit `(name)` when the slot's name equals the default
`Filament N`. `Filament 1 (Filament 1): …` becomes `Filament 1: …`.
A custom name like `Filament 2 (Red & gold): …` is unchanged.

The Description stored in the 3MF (spec 0009) carries the same sentence as the
screen, so a slicer shows the new body name and the shorter slot name. Files
exported earlier are not affected. The colour palette also lists the body as
`Model`.

### F25 — Discard draft red outline (`src/app/style.css`)

Add `border-color: #a05050` to `#recoveryDiscard`, matching the red outline
the Delete button carries on group cards and face rows.

### F27 — Face list row and colorWarnings (`src/app/main.ts`, `src/core/group-colors.ts`)

**Face span:** replace `${face.triangles.length} tri · ${face.groups.length} group…`
with `${faceObjs} object…` where `faceObjs` is the total SVG objects across all
groups on the face.

**Body row:** hide the "Clip to owning body" label when the loaded model has only
one body (`sourceBodies(source).meshes.length === 1`).

**Colour-match notices:** `slotWarnings()` replaces `colorWarnings()` and compares
print slots. It covers touching fills, and each base layer and outline against its
own fill:

| Slots | Notice |
|---|---|
| Same slot | `red and green share slot 2 and will print on the same filament.` |
| Different slots, near-identical slot colours | `red and green use slots with similar colours; a slicer may print them on the same filament.` |
| Different slots and colours | none, even if the artwork colours match |

Base layers and outlines read `red: the fill and base layer 1 …` and `red: the fill
and the outline …`. The notices follow colour, layer and outline edits as before, and
now a slot change too. Groups that are not exported are ignored.

### Owner amendment — section controls and inline notices

Sidebar section headings, including Placement, have a full-row 44 px disclosure
target, a same-colour chevron of at least 12 px, hover and visible keyboard
focus. The expanded state is exposed to assistive technology. Section defaults
and manual overrides follow the step table in spec 0012. The Placement scope radios
precede its no-selection hint and field wrapper; both live inside the disclosure content.
Clearing selection leaves All-groups editing available and Active-group fields hidden,
without creating an edit or changing the disclosure.

Inline sidebar notices use a shared rounded one-pixel border and tinted fill:
neutral for information, amber for warnings, and red for errors. Notice text
meets WCAG AA against its background. Status-centre cards are unchanged.

## Acceptance criteria

- **AC1:** Clicking the fold button on a closed card opens it and scrolls the
  depth input into view without moving focus.
- **AC2:** Every `.sidebar-section > summary` shows a `▸` glyph when closed
  and `▾` when open.
- **AC3:** The 3MF object list names the source body `Model` (or `Model N`).
- **AC4:** The 3MF legend omits `(Filament N)` when the slot name is the
  default; custom names are still shown in parens.
- **AC5:** `#recoveryDiscard` has `border-color: #a05050`.
- **AC6:** The face list count span shows SVG objects, not triangle count.
- **AC7:** The "Clip to owning body" row is hidden when the model has one body.
- **AC8:** The colour-match notices follow the table above for fills, base layers and
  outlines. Artwork colours that differ from the print slot never cause one.
