# Open questions

Questions that block or shape a spec. Answered ones move into
`docs/decisions.md` and are struck here. Product-scope decisions that change no
architecture are recorded in the spec's Status line and in `docs/roadmap.md`
instead; the owner's decisions of 2026-12-25 on specs [0037](specs/0037-printability-hints.md),
[0038](specs/0038-colour-consolidation.md), [0039](specs/0039-svg-diagnostics.md) and
[0041](specs/0041-action-bar-status-centre.md) are recorded that way, and none of them
leaves an open question.

1. ~~**Pocket export shape.**~~ **Answered:** pocketed is the default, with a raw
   toggle for slicers that prefer negative parts. See ADR-0010.
2. ~~**Pocket depth vs insert depth.**~~ **Answered:** no seat allowance by
   default. A multicolour print wants the insert and pocket to share a surface
   exactly so the finished part is one solid. See ADR-0011.
3. ~~**Multi-face: paired scales.**~~ **Answered:** one project holds several
   faces, each with its own artwork; they are independent face entries, not a
   shared-artwork pair. See spec [0004](specs/0004-multi-face.md) and ADR-0012.
4. **Colour to filament.** Standard materials and legend implemented. The owner
   saw the mapping dialog for `01-objects.3mf` in Bambu Studio v2.9.2.65;
   `03-extruders.3mf` showed three black objects. The cause is unknown.
   **Open:** automatic matching without edits and private extruder behaviour
   remain unconfirmed. See [0009](specs/0009-material-mapping.md) and ADR-0018.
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
12. ~~**Should the model colour also be settable per project?**~~ **Answered:**
   device preference only, not `project.sourceColor`. It seeds slot 1 for new
   models and migration. Version 10 projects use their own source slot.
   See ADR-0029 and spec [0028](specs/0028-source-colour.md).
13. ~~**Should the 3D preview draw the model in its export colour?**~~ **Answered:**
   yes, it follows the export colour — one colour for preview, result view and
   file. No contrast floor yet; it is added only if a real part shows the face
   highlight or the white handles disappearing. See ADR-0034.
14. ~~**Warn when the model and an inlay share a colour exactly, or when they are
   merely close?**~~ **Answered:** near colours warn, not just equal ones — one
   RGB-Euclidean threshold, spec 0009's distance of 32 of 441, reached through a
   single shared helper both specs call, so neither can drift from the other. See
   ADR-0035.
15. ~~**Should a 3MF model's own colour seed the model colour?**~~ **Answered:**
   offered, never applied. After a load whose file carried a colour, the status
   line offers **Use the model's colour**; pressing it writes the preference,
   ignoring it writes nothing. See ADR-0036.
16. ~~**Which group colour-editing features, in what order?**~~ **Answered:** bulk
   apply, the palette of colours in use, and keeping a chosen colour through move
   and merge are built first — none needs a stored field; colour names, the two
   eyedroppers, replace everywhere and the artwork-colour notice follow. Applying
   a palette across a selection stays deferred to spec 0009. See ADR-0030.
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
20. ~~**Should AI crawlers get their own robots.txt rules and Content-Signal
   values, and which?**~~ **Answered 2026-12-16:** search may crawl; AI input
   and AI training may not. Per-agent groups: `OAI-SearchBot` and
   `Claude-SearchBot` follow the site policy (`Allow: /`, `Disallow: /api/`);
   `GPTBot`, `ClaudeBot` and `Google-Extended` are `Disallow: /`. Content-Signal:
   every crawling group broadcasts `ai-train=no, search=yes, ai-input=no` (the
   contentsignals.org "Allow Search Only" preset), so the signals and the
   agent rules agree. See spec
   [0030](specs/0030-robots-sitemap.md).
21. ~~**Where does body identity live — derived, or first-class preserved from
   import?**~~ **Answered:** derive connected components, ordered by minimum
   triangle index, for initial object-scoped inlay. STL position welding can
   join touching bodies into one component; preserving imported body identities
   is a separate future enhancement. See ADR-0039 and spec
   [0032](specs/0032-object-scoped-inlay.md).
22. ~~**Is applying artwork to another face a copy or a link?**~~ **Answered:**
   copy the artwork and layout; source and destination remain independently
   editable. See ADR-0040 and spec
   [0033](specs/0033-apply-artwork-to-face.md).
23. ~~**Is owning-body scoping the default for every face, with a per-face
   opt-out?**~~ **Answered:** yes for new faces. Older projects keep whole-source
   clipping on their existing faces to preserve their print. See ADR-0039 and spec
   [0032](specs/0032-object-scoped-inlay.md).
24. ~~**Should multi-SVG ship as C1 (one file per face) only for now?**~~
   **Answered:** support multiple SVGs on the same face as well. C1 needs no
   format change; C2 uses version 9 after version 8's scope migration. See
   spec [0034](specs/0034-multi-svg-workflow.md).
25. ~~**Should the pocketed export write one 3MF object per source body, instead
   of the single model object containing every shell?**~~ **Answered:** yes.
   Raw export keeps one untouched `Model`. See ADR-0003, ADR-0039 and spec
   [0032](specs/0032-object-scoped-inlay.md).
26. ~~**Which mirror axis does apply-artwork offer, and is it chosen per pair?**~~
   **Answered:** explicitly choose plain copy, Mirror X or Mirror Y on each
   application. No auto-detection. See ADR-0040 and spec
   [0033](specs/0033-apply-artwork-to-face.md).
27. ~~**Does the pocket piece-count warning change to per-body wording?**~~
   **Answered:** keep the shipped wording "The pockets split Body 2 into 3
   pieces." (a single-body model reads "The pockets split the model into N
   pieces."). Spec [0032](specs/0032-object-scoped-inlay.md) AC6 counts pieces
   per original body and reports only actual splits, so a multi-body source with
   one pocket no longer triggers a false split warning. See `src/app/export.ts`.
