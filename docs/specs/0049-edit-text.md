# 0049: Edit text after placing it

Issue: [#131](https://github.com/lowside/inlayr/issues/131). Builds on [0006](0006-text.md).

## Behaviour

- A group card whose group holds letters has **Edit text**. It opens the Add text
  form filled with the text's words, font, size, spacing and alignment. The add
  button reads **Save text** and **Cancel** appears beside it. There is no second form.
- Editing works when the group holds exactly the letters of one text and nothing
  else. Otherwise the button is off and the card says whether the letters are
  merged with something else, or some are in another group or deleted.
- **Size** is the cap height as it measures on the face, after any resize.
  **Spacing** is likewise measured on the face. A text stretched unevenly keeps
  its stretch, and the form says so.
- **What stays fixed** when the words or size change, in the text's own frame (so
  it follows rotation): the left edge of left-aligned text, the right edge of
  right-aligned text, the middle of centred text, and the baseline of the first
  line. The alignment chosen in the saved form decides the edge.
- The group keeps its position, rotation, resize, colour, print slot, depth,
  clearance, outline, underprint, visibility and place in the list. Its name
  follows the words only if it is still the automatic name.
- Saving is one undo step. Saving without a change records nothing.
- A save that fails (no visible letters, bad size) says why and leaves the text
  as it was. A text whose font is not loaded cannot be opened, and says so.
- A saved text that reaches past the edge of the face, or into a hole in it, is
  reported in the save message. It is still saved.
- The Add and Save text messages are not cut to two lines like other success
  messages, so this warning and **Left out** are readable without scrolling.
- The view's outline traces the saved letters, also when the letter count and
  position are unchanged.
- The form leaves edit mode, without saving, on Cancel or Escape, and when the
  text being edited is no longer there: undo, redo, another face, its group
  deleted or its letters moved, or another model or project loaded. The Add text
  values from before the edit come back.
- Each face has its own text. Editing one leaves a matching text on another face
  alone. **Paste layout** matches by name and words, so an edited text may no
  longer match its twin.
- The project format does not change.

## Acceptance criteria

`unit` is `test/text-edit.test.ts`, `e2e` is `test/e2e/text.test.ts`.

| # | Criterion | Test |
|---|-----------|------|
| 1 | The words, font, size and spacing change in place; group settings and drawing order are kept | unit: `replaces the letters in place and keeps the group` |
| 2 | Left, centre and right alignment each keep their edge and the first baseline, also on a rotated, stretched group on a resized face | unit: `keeps the aligned edge and first baseline` |
| 3 | A renamed group keeps its name | unit: `keeps a name the user chose` |
| 4 | Merged, split and partly deleted letters are refused with the reason | unit: `refuses merged and split letters`; e2e: `says why split letters cannot be edited` |
| 5 | A failed save changes nothing; a missing font says so | unit: `leaves the text alone when the edit fails` |
| 6 | A snapshot taken before the edit still holds the old text | unit: `keeps the earlier snapshot for undo`; e2e: `edits text in place` |
| 7 | An edit with a loaded font file, and an edit of an older project, both save and reopen | unit: `saves and reopens an edit in a loaded font`, `edits a text from an older project` |
| 8 | Another face's matching text is unchanged | unit: `leaves a copy on another face alone` |
| 9 | Letters past the face edge or over a hole are detected | unit: `reports letters that leave the face` |
| 10 | Form prefills with the size on the face; save, cancel, undo and redo; Add values return; the preview draws the new letters; adding takes no new step | e2e: `edits text in place` |
| 11 | A recovery draft restores the edited text | e2e: `restores an edited text from a draft` |
| 12 | The outline is redrawn after a same-length edit and its undo | e2e: `redraws the outline after an edit of the same length` |
| 13 | The save warning is not clipped | e2e: `edits text in place` |
