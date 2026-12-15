# 0026 — Outline (solid border) around a group

**Status:** proposed · **Horizon:** P1.7 · **Owner need:** 2026-12-14 — an inlay
reads better with a solid line around it: a white keyline around a coloured
inset, a contrasting rim on a name plate, and, in the owner's knife-scale job, a
border that separates two adjacent colour regions without a gap in the part. The
group is the unit that owns a colour, so the border is a group property.

## Current state

Verified on `staging`:

| Fact | Where |
|---|---|
| A group is one colour, one section, one depth | `Group`, `flattenGroups` |
| The section is the union of its objects' regions under the group's fill rule | `sectionOf` (`CrossSection.evenOdd` / `nonZero`), `src/core/geometry.ts` |
| A hole in a group is a contour that is not filled by the rule — a counter of a letter, the inside of a ring | fill rules; spec 0018's wordmark "a" |
| The only section modifier today is `clearance`, one signed offset applied before extrusion | `Group.clearance`, `.offset(delta, 'Round', 2.0, 16)` (spec 0005) |
| Outward groups are pre-clipped in the face plane; inward groups are bounded only by `prism ∩ solid` | ADR-0002, `clipArtwork` |
| Groups never interact on export: pockets union, bodies are separate objects | `cutPockets`, `output()` |
| A disjoint group exports as one object with several shells | ADR-0009 |

Nothing produces a border today. `clearance` grows the whole region, so it widens
the fill as well; there is no inside/outside distinction and no second colour.

## Story

As the maker, I want a solid-colour border of a width I choose around a group's
body, inside its edges, outside its edges or both, so the inlay reads as a
finished mark and neighbouring colours stay separated.

## Model

Per group, an outline is a colour, a width, and which edges it covers.

```ts
export type OutlineEdges = 'outer' | 'inner' | 'both';

export interface Outline {
  /** Millimetres measured from the group's edge into the band (see "How width is measured"). */
  width: number;
  /** Hex, as `Group.color`; an outline is a colour volume. */
  color: string;
  /**
   * Which edges the band follows. `outer` grows the region outward, `inner` cuts
   * the band out of its rim, `both` does one of each. Default `outer`.
   */
  edges: OutlineEdges;
  /** Optional material name for the body and the future filament slot (spec 0009). */
  material?: string;
}

export interface Group {
  // …unchanged…
  /** Absent or `null` means no outline; geometry is then byte-identical to today. */
  outline: Outline | null;
}
```

**Meaning of the three modes, on a section `S` (the group's filled region after
`clearance`):**

| `edges` | Outline region | Group body becomes | Reads as |
|---|---|---|---|
| `outer` (default) | `grow(S, w) − S` | `S` | a rim around the mark, on the part's surface |
| `inner` | `S − grow(S, −w)` | `shrink(S, w)` | the mark drawn in the group colour with a border of the outline colour at its rim |
| `both` | `grow(S, w) − shrink(S, w)` | `shrink(S, w)` | one band straddling the edge, `w` on each side |

`grow(S, w)` is `S.offset(w, 'Round', 2.0, 16)` — the same call, join type and
segment count clearance uses (spec 0005), so a 0.2 mm border has the same rounded
corner as a 0.2 mm clearance, and curved edges keep a constant width.

- **`inner` and `both` narrow the group body**, which is what makes a border sit
  *in* the mark: the group keeps its own depth and the border is a separate body
  with the same depth.
- **`outer` does not change the group body at all.** The band is purely additive,
  so a group's existing geometry is untouched, and the pocket gains the band's
  footprint.
- **Holes are edges too.** A ring, a letter's counter, or any contour the fill
  rule leaves empty has its own perimeter, and the band follows it: `outer`
  wraps the outer perimeter *and* closes onto each hole's rim (the band is the
  region between `grow(S)` and `S`, so a hole's band is inside the hole),
  `inner` narrows into each hole's rim, `both` straddles. That is exactly what
  `offset` on a section with holes already does; no separate path.
- **Depth and height are the group's own**, unchanged: the border body is
  `prism(band) ∩ solid` inward or `prism(band) − solid` outward, at
  `directionOf(depth)` and `|depth|`, with the insert. It is not a decal, not a
  chamfer and not a second depth: it has no field of its own, by design.
- **The border is a body, not a colour on the group's body.** One object cannot
  carry two `pindex`es per region in the core 3MF (spec 0009 tier A), so a second
  body is the only way to get a second colour. Name: `<Face label>: <group>
  outline`.

**Defaults.** `outline: null` — no outline, no new body, no new pocket volume, and
every existing test's geometry unchanged. The first enable uses
`{ width: 0.4, color: '#ffffff', edges: 'outer', material: undefined }`. Width is
in millimetres, like every other dimension, so the units setting (spec 0023)
formats it and stores it in mm.

## How width is measured

- **Along the surface, perpendicular to the edge**, in face-plane millimetres:
  the same metric clearance is measured in, and the same one the group's
  outlines are drawn in. It is *not* a stroke width in the artwork's units, so
  the shared placement's scale cannot change it (ADR-0007): a 0.4 mm border is
  0.4 mm after any fit, drag or stretch. The artwork's own stroke still reaches
  geometry only through ADR-0005.
- **`both` is `w` on each side, so the band is `2w` wide.** The number in the box
  is the width of each side, not of the band, because that is the number the user
  measures on the part.
- **Measured after `clearance`**, and the group's body keeps its clearance. A
  positive clearance therefore pushes the border out with the insert (it follows
  the looser section), so the border never overlaps a pocket cut for the same
  group.
- **Round joins** everywhere, at `2.0` tolerance and 16 segments, matching
  clearance. A sharp convex corner becomes a `w` radius arc. Straight edges gain
  exactly `w`.
- **Constant on curves**: the band's Hausdorff distance from the offset edge is
  `w` within 0.02 mm, the tolerance spec 0005 AC5 already holds itself to.

## Neighbouring groups, gaps and clipping

- **Adjacent groups sharing an edge.** Two groups whose regions abut (a
  two-colour mark, a border drawn to a neighbour's line) each get their own
  border, and the two bands overlap in the middle. Bodies may overlap in the
  export: the 3MF is still valid, and the slicer resolves intersecting volumes by
  its own rule (typically the later object, or a per-object setting). That is
  honest but not controllable, so the app warns: `Face 1: A and B outlines
  overlap by up to 0.8 mm`. The fix a maker wants — one border between them, not
  two — is a boolean between neighbours, which is an open question.
- **A gap between neighbouring groups.** `outer` grows into the gap by `w` and
  narrows it. A gap narrower than `2w` closes and the two bands touch; the pocket
  union merges the cavities (spec 0002's note about merged pockets) and the two
  colours print as one continuous region. Stated, not prevented.
- **Clipping follows the body's own direction rule.** An inward border is bounded
  by `prism ∩ solid` only, like an inward insert, so it follows a chamfer or a
  curved edge and thins out with the group. An outward border is pre-clipped in
  the face plane, like an outward insert, so it cannot float off the edge. Where
  the group thins to nothing on a curve, so does the border.
- **The `outer` band on a group at the part's edge** is bounded by the material
  and then by the face plane for outward groups: at a chamfer the band's outward
  part is cut away rather than hanging in air, which is what the group body
  already does.
- **Pockets include the border.** `cutPockets` is handed the border body with the
  insert, so an inward border has a cavity and abuts the group exactly. No seat
  allowance (ADR-0011) anywhere.
- **Wall warnings** run on the group's depth, unchanged: a border is not deeper
  than its group. The message names the border when it is the part that
  disconnects the source: `Pockets split the model into …` keeps counting pieces,
  as today (spec 0002 AC5).

## Edge cases

| Case | Behaviour |
|---|---|
| `width` at or above the feature's half-width | `inner` gives an empty group body; `both` gives an empty band. Refused at input with a named error (`A is 0.3 mm wide; a 0.4 mm inner outline would erase it`) rather than an empty body; `outer` always works |
| Degenerate geometry (a zero-area sliver, a self-touching contour) | `offset` can return empty or self-intersecting: the band is empty, and the app reports it like clearance's degenerate case (spec 0005 AC3) instead of throwing during export |
| Disjoint objects in one group (ADR-0009) | Every shell gets its own band, in one object with several shells, exactly as the group's body already works |
| A group that exports nothing (`depth: 0`, hidden) | No body, no border, no pocket — `exportsGroup` stays the gate |
| Outline on a group with underprint layers (spec 0025) | The border joins the insert's footprint, so the base layers sit under the border as well. `inner`/`both` narrow the band's footprint, so the layers narrow with it |
| Outline colour equals the group colour | Legal; the band is invisible in colour but still a separate body. Offered as a warning in the status line, not refused (a maker may want it as an extra shell in one colour) |
| `width: 0` | Same as `null`: no body, byte-identical geometry. Enforced by treating `0` as off, so the geometry path skips the offset |
| Very small group (below one nozzle) | Nothing special from the border; the small-text warning's territory, not this spec's |

## UI

| Where | Control | Behaviour |
|---|---|---|
| Group card (`src/app/group-rows.ts`), beside the Underprint block | **Outline** block: one checkbox `Outline`, folded content | Checkbox off is `null`. On reveals width (`mm`, step `0.05`, `min` at a positive floor), colour swatch, an edges `<select>` with `Outer only` / `Inner only` / `Both sides`, and a material text field |
| Group card summary | `transformSummary` gains ` · outline 0.4 mm` only when one is set | One line per card |
| Settings row (the row spec 0023 introduces) | **Default outline** — a preset editor with the same four fields, default off | A preset, applied by an explicit **Use default** in a card, never on open (spec 0025's rule) |
| Status on change | `A: outline 0.4 mm outward, both sides.` | Says what the next generate will build |
| Preview | Draft shows the band as a raw extrusion in its colour; exact shows the clipped band | Judged before Generate, like the layers |

The Placement panel does not edit the outline: it is a group property, not a
transform.

## Layer formulation (spec 0027)

The border takes its group's depth, so it needs no formulation of its own: when
spec [0027](0027-extrusion-layer-form.md) puts a depth in layer form, the border's
card row shows the group's depth in that form and the band is built from the same
millimetre value. The border has no height of its own to express.

## Persistence

- **Project file: version 7.** `groups[].outline?: Outline | null`; absent means
  `null` (`migrateV6`, the same hop spec 0025 takes). Round trip is exact.
- **Preferences: no version bump.** `outlinePreset: Outline | null`, default
  `null`, additive to the version-1 document for the reasons spec 0025 gives
  (spec 0022's field-by-field parse; a bump would reset every setting on a
  downgrade).
- **Nothing is written by a read**: opening a project with an outline writes no
  preference (spec 0021 AC4).

## Acceptance criteria

- **AC1** — `outline: null` and `width: 0` both produce byte-identical geometry
  and a byte-identical 3MF for a fixture project: the default is invisible.
- **AC2** — A 10×10 mm group with a 0.5 mm `outer` outline exports a second body
  whose footprint area is `11² − 10² = 21 mm²` within 0.3 mm², and the group's own
  body is unchanged within 1e-6 (byte-identical mesh).
- **AC3** — A 10×10 mm group with a 0.5 mm `inner` outline exports a group body
  of `9² = 81 mm²` and a band of `10² − 9² = 19 mm²`, each within 0.3 mm², and
  the two abut with an intersection volume of 0 within 1e-6 mm³.
- **AC4** — `both` at 0.5 mm: band area `11² − 9² = 40 mm²` within 0.4 mm², group
  body `9²` (the inner rule), and the band's outer edge is 0.5 mm from the
  original edge within 0.02 mm.
- **AC5** — Holes: a 10×10 mm group with a 4×4 mm hollow centre, `outer` 0.5 mm,
  yields one body with two shells — the outer band `11² − 10²` and the hole band
  `4² − 3²` — and the total area is their sum within 0.5 mm².
- **AC6** — Depth: an `inner` outline on a `-1.0` group produces a band whose
  lowest point is at −1.0 mm from the face plane within 0.01 mm, and one on a
  `+1.0` group whose highest is `+1.0` mm; the border has no depth field of its
  own and reads the group's.
- **AC7** — Curves keep constant width: on a circular group of radius 5 mm, the
  band's width is 0.5 mm ± 0.02 mm at every sampled angle (the Hausdorff test
  spec 0005 AC5 uses).
- **AC8** — Clipping: on the tapered fixture, an inward `outer` outline's band
  thins where the insert does and its boundary is within 0.05 mm of the insert's;
  on a chamfer, an inward band's volume is less than `area × depth`.
- **AC9** — Pockets: the pocketed source's volume falls by the sum of the group
  body's and the band's volumes, within 1%, and the two cavities are one continuous
  cavity where they abut (no wall between them).
- **AC10** — Edge choice is respected: for the same width, `outer` leaves the
  group body unchanged, `inner` shrinks it, `both` shrinks it by the outer rule's
  inset — one group, three exports, three measured bodies.
- **AC11** — Degenerate cases are reported, not thrown: an `inner` width larger
  than half the feature's width, and a `width` that makes `offset` empty, each
  produce a named message and still complete the export of the rest.
- **AC12** — Persistence: save/open keeps width, colour, edges and material
  exactly; a version 6 file opens with `outline: null` and re-saves as version 7;
  saving twice is byte-identical. The preset defaults to `null`, `Use default`
  applies it to the focused group only, and opening a project applies it to
  nothing.
- **AC13** — Neighbour overlap is reported: two abutting groups with 0.5 mm
  `outer` outlines produce the `outlines overlap by up to` warning naming both.

## Test mapping

AC1–AC11 and AC13 are new cases in `test/outline.test.ts`, in the style of
`test/clearance.test.ts` (Manifold in node, areas, volumes and Hausdorff
distances measured from meshes and sections). AC9 extends `test/pocket.test.ts`.
AC12 extends `test/project.test.ts` and `test/preferences.test.ts` (store half),
with the card, preset and status half in `test/e2e/outline.test.ts`.

## Non-goals

- A dashed, tapered, chamfered or V-profile border, or one whose width varies
  along the edge.
- A border with its own depth, direction or clearance: it is the group's.
- Per-object borders inside a group; a border is per group.
- A one-border-between-two-neighbours boolean (open question 2).
- Border as artwork stroke: ADR-0005's stroke mode still decides what the artwork
  fills; an outline is not a replacement for it, and the app does not read stroke
  width from the SVG.
- Text-specific borders (a border around each glyph is what a per-group border on
  a text group already gives).

## Seams touched

`src/core/groups.ts` (`Outline`, `OutlineEdges`, `Group.outline`,
`flattenGroups` emitting a second `ExportGroup` for the band, and the narrowed
section for `inner`/`both`), `src/core/geometry.ts` (`sectionOf` becomes
`sectionOf` + `outlineSections`; `clipArtwork` takes a prepared section or a band
descriptor rather than only contours), `src/core/workspace.ts` (`generateBodies`
emits the band body and adds it to `inserts` for the pocket union),
`src/app/export.ts` (bodies include bands; the summary counts them),
`src/app/group-rows.ts` (the block, the summary, the status),
`src/app/main.ts` (Settings row, the overlap warning, Help copy),
`src/core/project.ts` (version 7, `migrateV6`), `src/core/preferences.ts` +
`src/app/preferences-store.ts` (spec 0022's `outlinePreset`),
`docs/specs/0003-project-file.md`, `docs/specs/0005-clearance.md` (the shared
offset call), `docs/specs/0002-pocket-export.md` (pockets now include bands),
`docs/specs/0022-preferences-store.md`, `test/outline.test.ts` (new),
`test/pocket.test.ts`, `test/project.test.ts`, `test/preferences.test.ts`,
`test/e2e/outline.test.ts` (new).

## Risks

- **Double borders at a shared edge are the common case, and the file cannot
  arbitrate.** A two-colour mark with a keyline on each group produces two
  overlapping bands and a slicer-dependent winner. The warning names it; the
  real fix is a neighbour boolean, which is out of scope here and asked as an
  open question. Shipping the feature without the warning would be a silent
  wrong print.
- **`inner` changes the group's body**, so enabling then clearing an outline is
  not a no-op if the width was too large: it can erase a thin group (AC11
  refuses at input, and the empty body is reported, not exported). A `null`
  outline is always the exact old geometry.
- **Two more bodies per group** (group + band, plus a shell for holes) on a
  fifteen-group file, and two more clips per generate. Same trade as spec 0025:
  accepted, because the alternative is a CAD boolean.
- **`offset` on a section with holes is where manifold's behaviour decides the
  answer.** AC5 pins the shell structure once, so a kernel change that merges the
  hole band into the outer band fails a test rather than quietly printing the
  hole shut.
- **A width in millimetres and a fill in SVG units invite confusion.** Stated in
  the card's help text and in Help: the width is face millimetres and does not
  scale with the artwork, unlike the artwork's own stroke.

## Open questions

1. **Should `both` be the default** so a border never silently grows a mark past
   its drawn edge? `outer` is chosen because it leaves the group's own body
   untouched (AC2), which is the smallest claim on the artwork's geometry; the
   alternative changes what an existing group exports the moment the box is
   ticked. See `docs/open-questions.md` item 9.
2. **A single border between two neighbouring groups** (one shared band, on the
   line where they meet) is what an engraver would do and what a two-colour mark
   wants. It is a boolean between group sections and a rule for which colour the
   shared band takes — a second feature, not a mode of this one.
3. **Should a border be allowed on a group with no fill** (an artwork drawn only
   as a stroke)? ADR-0005 fills a stroke-only silhouette, so such a group does
   have a region and a border works; whether a *hollow* border with no body
   inside is useful is undecided.
