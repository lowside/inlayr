# 0044 — Apply-artwork disclosure and multi-file assignment guard

**Status:** implemented · **Horizon:** P2.1 ·
**Amends:** spec [0033](0033-apply-artwork-to-face.md) AC7; spec [0034](0034-multi-svg-workflow.md) C1 ·
**Source:** play-review batch 6, findings 12, 13, 14 ·
**Owner decisions:** supersede packet 0041 E and spec 0036 where they conflict (see task).

## Problem

Three related gaps in disclosure around the multi-SVG workflow:

**F12 — Apply replaces artwork silently.** One click on "Apply + Mirror X" deletes
the target face's SVG without naming what is lost. The only warning is small grey
text; the success notice says "Applied", not "replaced". Undo is enabled but
nothing points to it.

**F13 — Recoloured groups are not disclosed.** When a source group's name does not
match any target group, the resulting group inherits the target face's leftover
colour. The hint says "Keeps its colours" without saying whose, and the success
notice does not mention the colour change. The wrong colour would print.

**F14 — Multi-file dialog warns too late.** When two files are uploaded with one
face, the assignment dialog opens normally, "Import artwork" looks available, and
only after clicking it does the app say "Add more faces first if needed". The user
must cancel, add a face, and re-select both files, with no guidance on how to do
that.

## Changes

### Apply-artwork panel (F12, F13)

**Before a target is chosen** the hint remains "Replaces the other face's SVGs and
groups. Keeps its colours and typed text."

**Once a target is chosen** replace the hint with a line scoped to that target:
- If the target has at least one artwork:
  `Replaces {artworkName} on {faceLabel}. Keeps {faceLabel} colours.`
- If the target has no artwork (groups only, e.g. from a paste):
  `Replaces {faceLabel}'s groups. Keeps {faceLabel} colours.`

**Success notice (amending AC7).** After applying:

```
Replaced {replacedArtwork} on {targetLabel} with {sourceArtwork}{mirrorNote}.{recolourNote} Undo to restore.
```

Where:
- `{replacedArtwork}` is the target's first artwork name before the apply, or omitted
  if the target had no artwork (fall back to the original grammar `Applied artwork to…`).
- `{sourceArtwork}` is the active face's first artwork name, or the artwork count
  when the active face has more than one artwork (`2 SVGs`).
- `{mirrorNote}` is `, layout mirrored on X` / `, layout mirrored on Y` (unchanged).
- `{recolourNote}` is ` "{groupName}" keeps {faceLabel}'s colour.` for each group
  whose name exists in the source but whose resulting colour differs from the
  source group's colour (i.e. it inherited the target's colour).

The recolour note is repeated for each recoloured group. If no group was
recoloured, the note is omitted.

### Multi-file assignment dialog (F14)

When the number of selected files exceeds the number of faces:
- Open the dialog with a **status message** at the top of the form:
  `{N} files need {N} faces; you have {M}. Cancel, add {need} face(s), then
  select the files again.`
- Disable the **Import artwork** button for the duration of the dialog.
- The body of the dialog still lists the file-to-face selects (so the user can
  see the assignments before cancelling), but Import is unreachable.

The hint sentence "Only the first SVG on each assigned face will be replaced."
shows only when at least one face in the dialog already carries an artwork, and
only in the normal (not too-few-faces) path.

## Acceptance criteria

- **AC1** — When a target face is selected in the Apply artwork dropdown and
  that face has at least one artwork, the hint reads `Replaces {artwork} on
  {face}. Keeps {face} colours.`
- **AC2** — When a target is selected and that face has no artwork, the hint
  reads `Replaces {face}'s groups. Keeps {face} colours.`
- **AC3** — After applying artwork where the target had an artwork, the
  transient notice begins `Replaced {replacedArtwork} on {targetLabel}` and
  ends `Undo to restore.`
- **AC4** — After applying, the notice names every group whose resulting colour
  differs from the same-named source group's colour, using the pattern `"{name}"
  keeps {faceLabel}'s colour.`
- **AC5** — After applying where no group was recoloured, the recolour clause is
  absent.
- **AC6** — When more files are selected than faces exist, the assignment dialog
  opens with a status message containing `files need` and the Import button is
  disabled.
- **AC7** — When files ≤ faces, the Import button is enabled and no too-few
  status message appears.
- **AC8** — The hint "Only the first SVG on each assigned face will be replaced."
  is shown only when at least one face in the list has an existing artwork.

## Non-goals

- Changing colour assignment logic (spec 0033 AC1 — keeping target colours is
  intentional).
- Naming the specific hex colour in the notice (colour is visible in the UI).
- Linking "add a face" in the dialog to any action (the face list is in the
  sidebar behind the dialog).
- Any change to the apply behaviour, undo model, or mirror logic.

## Test mapping

`test/e2e/copy-paste.test.ts`: AC1–AC5 (apply disclosure and success notice).
`test/e2e/multi-face.test.ts`: AC6–AC8 (too-few-faces dialog guard).
Existing AC7 assertion in `copy-paste.test.ts` updated to new grammar.
