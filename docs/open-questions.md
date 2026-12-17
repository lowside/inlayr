# Open questions

Questions that block or shape a spec. Answered ones move into
`docs/decisions.md` and are struck here.

1. ~~**Pocket export shape.**~~ **Answered:** pocketed is the default, with a raw
   toggle for slicers that prefer negative parts. See ADR-0010.
2. ~~**Pocket depth vs insert depth.**~~ **Answered:** no seat allowance by
   default. A multicolour print wants the insert and pocket to share a surface
   exactly so the finished part is one solid. See ADR-0011.
3. ~~**Multi-face: paired scales.**~~ **Answered:** one project holds several
   faces, each with its own artwork; they are independent face entries, not a
   shared-artwork pair. See spec [0004](specs/0004-multi-face.md) and ADR-0012.
4. ~~**Colour to filament.**~~ **Answered for now:** shipped behaviour stays one
   hex colour per group; the filament-slot mapping is designed but not built.
   See spec [0009](specs/0009-material-mapping.md) and ADR-0018 (both proposed).
5. ~~**Where do projects live?**~~ **Answered:** one `.inlayr` file with the model
   base64-embedded and SHA-256-checked, no path reference — a project keeps
   working after the model file moves or is deleted. See spec
   [0003](specs/0003-project-file.md) and `src/core/project.ts`.
6. ~~**Fractional inches.**~~ **Answered:** decimal inches only — no fraction parser
   and no fraction display, so `0.500 in` stays the formatter's whole shape. See
   ADR-0025.
7. ~~**Should a project remember its authoring unit?**~~ **Answered:** no. The unit
   stays a device preference in the preferences store, so a shared `.inlayr` opens
   in the reader's unit; the file records the part, not who drew it. See ADR-0025.
8. ~~**May an underprint layer be wider or narrower than its group?**~~ **Answered:**
   no. The base keeps the group's exact footprint, so the stack shows nothing at the
   rim; an inset or outset base is on spec 0025's non-goals. See ADR-0026.
9. ~~**Which edge does an outline default to?**~~ **Answered:** `outer` — probably the
   most common use case, and it leaves the group's own body untouched. See ADR-0027.
10. ~~**One border between two neighbouring groups, or one per group?**~~ **Answered:**
   neither framing survived: the border follows the outline of the **overall
   shape**, so groups that touch or intersect are one cluster whose band runs
   around their union silhouette, while an isolated group keeps its own outer
   edge. See ADR-0027.
11. ~~**Should inlayr read a layer height from the loaded 3MF?**~~ **Answered:** no.
   The height is a user setting defaulting to 0.2 mm, and inlayr never reads
   BambuStudio's `Metadata/model_settings.config`. See ADR-0028.
12. **Should the model colour also be settable per project?** Spec
   [0028](specs/0028-source-colour.md) stores it as a device preference, as asked.
   Options: device only; device default plus an optional project override (a
   project version hop); project only. *Recommendation:* device only now — spec
   0009's slot table is the project-level answer, and a separate project field
   would be a second truth for one colour. See ADR-0029.
13. **Should the 3D preview draw the model in its export colour?** Options:
   follow the colour; keep the blue-grey and show the export colour as a swatch;
   follow with a contrast floor so the face highlight and white handles stay
   visible. *Recommendation:* follow, and add the contrast floor only if a real
   part shows the problem. Spec 0028.
14. **Warn when the model and an inlay share a colour exactly, or when they are
   merely close?** A colour-matching slicer clusters near colours onto one
   filament. Options: exact match; spec 0009's RGB-distance threshold; both,
   worded differently. *Recommendation:* the 0009 threshold, through one helper
   both specs use. Spec 0028.
15. **Should a 3MF model's own colour seed the model colour?** Today the loader
   drops it. Options: keep ignoring it; use it for the session only; offer "Use
   the model's colour" after load. *Recommendation:* offer it — one click, no
   silent preference write. Spec 0028.
16. **Which group colour-editing features, in what order?** Spec
   [0029](specs/0029-group-colour-editing.md) proposes bulk apply, a palette,
   two eyedroppers, colour names, replace everywhere, keeping a chosen colour
   through move and merge, and showing artwork colours on the card. Applying a
   palette across a selection is deferred to spec 0009. Options: all in order;
   bulk apply, palette and keep-through-move first; wait for 0009 and build on
   slots. *Recommendation:* bulk apply, palette and keep-through-move first. See
   ADR-0030.
17. ~~**Should moving objects into a group, or merging groups, keep the colour the
   user chose?**~~ **Answered:** keep it — a move keeps the destination group's
   colour and a merge keeps the first selected group's. The artwork's colour comes
   back on demand through **Use artwork colour** on the card, not through a stored
   "user-set" flag, so the project version does not move. See ADR-0031 and spec
   [0029](specs/0029-group-colour-editing.md).
18. ~~**Should a group named after its colour be renamed when its colour
   changes?**~~ **Answered:** rename only auto-named groups — a name still equal
   to the auto name of the colour it had (`Red`, `Color #abcdef`) follows a colour
   change; a name the user typed is never touched. No stored flag: the check is
   name against `colorName` of the old colour. See ADR-0032.
19. ~~**Default colours per face, or remembered recent colours?**~~ **Answered:**
   neither until a real job needs one. No per-face default fill, no device default
   in place of black for new text groups, and no recent-colours list in
   preferences; the palette of colours in use and replace-everywhere cover the
   need. See ADR-0033.
