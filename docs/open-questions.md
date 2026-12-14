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
8. **May an underprint layer be wider or narrower than its group?** Spec 0025
   gives the base the group's footprint exactly, so the rim of a translucent
   insert has only the part's material behind it. An inset base hides the stack; an
   outset base is a white keyline. Both are one rule about the shared footprint, so
   it wants answering before the geometry is written. See spec
   [0025](specs/0025-underprint-layers.md) open question 1.
9. **Which edge does an outline default to?** Spec 0026 defaults to `outer`
   because it leaves the group's own body untouched; `both` would never grow a mark
   past its drawn edge but changes what an existing group exports the moment the
   box is ticked. See spec [0026](specs/0026-group-outline.md) open question 1.
10. **One border between two neighbouring groups, or one per group?** Per-group
    borders overlap where groups abut, and a slicer decides which colour wins.
    A single shared band is a boolean between sections plus a rule for its colour.
    See spec [0026](specs/0026-group-outline.md) open question 2.
11. **Should inlayr read a layer height from the loaded 3MF?** Spec 0027 takes
    the height from a user setting (device default, per-group override), because
    the only layer height a file carries is BambuStudio's private
    `Metadata/model_settings.config`, which ADR-0018 already refuses to write.
    Reading it would tie authoring to one slicer's undocumented format. See spec
    [0027](specs/0027-extrusion-layer-form.md) open question 1.
