# Open questions

Questions that block or shape a spec. Answered ones move into
`docs/decisions.md` and are struck here.

1. ~~**Pocket export shape.**~~ **Answered:** pocketed is the default, with a raw
   toggle for slicers that prefer negative parts. See ADR-0010.
2. ~~**Pocket depth vs insert depth.**~~ **Answered:** no seat allowance by
   default. A multicolour print wants the insert and pocket to share a surface
   exactly so the finished part is one solid. See ADR-0011.
3. **Multi-face: paired scales.** Should both sides of a knife pair be one
   project with shared artwork, or just two independent face entries?
4. **Colour to filament.** BambuStudio maps 3MF `basematerials` colours to
   filaments per plate. Is hex enough, or is a named-slot mapping needed?
5. **Where do projects live?** A single `.inlayr` file (JSON + embedded SVG +
   model path) is assumed in spec 0003. Does the model need to be embedded, or is
   a path reference acceptable (file could move)?
