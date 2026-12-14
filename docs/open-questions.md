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
6. **Fractional inches.** Spec 0023 shows decimal inches (0.500 in). Makers also
   read `3/8"` off a rule: does the display need fractions (with a denominator set
   and a tolerance), or is decimal enough? It decides the formatter's shape, so it
   wants answering before that code is written.
7. **Should a project remember its authoring unit?** Spec 0023 stores the unit on
   the device, so a shared `.inlayr` opens in the reader's unit. The alternative is
   a project-file field and a version bump, which makes the file state how it was
   drawn. See ADR-0025.
