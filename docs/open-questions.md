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
