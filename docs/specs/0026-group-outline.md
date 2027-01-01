# 0026 — Outline (solid border) around the overall shape

**Status:** implemented (`src/core/groups.ts` `Outline` / `hasOutline`,
`src/core/geometry.ts` `outlineClusters` / `planOutlines` / `outlineErases`,
`src/core/workspace.ts` `generateBodies` / `bandName`, `src/app/group-rows.ts` Outline
block, `src/app/main.ts` Settings › Default outline, `src/core/preferences.ts`
`outlinePreset`, project version 7) · **Horizon:** P1.7 · **Owner need:** 2026-12-14 — an inlay
reads better with a solid line around it: a white keyline around a coloured
inset, a contrasting rim on a name plate, and a border that separates two
adjacent colour regions without a gap in the part. **The owner's clarification
(2026-12-14, answer to `docs/open-questions.md` item 10) is what defines the
shape: the border is the outline of the overall shape, not one border per
group.** Where several groups touch or intersect they are one shape, and the band
runs around their combined silhouette; an isolated group is a shape of one. The
setting still lives on a group, because a group is what owns a colour and a
depth, but the geometry it produces is the cluster's.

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
| Two groups' sections are `manifold` `CrossSection`s in one face plane, so their union is one call away | `sectionOf`, `CrossSection.union` |

Nothing produces a border today. `clearance` grows the whole region, so it widens
the fill as well; there is no inside/outside distinction and no second colour.
Nothing today notices that two groups touch: sections are built one group at a
time and the export never compares them.

## Story

As the maker, I want a solid-colour border of a width I choose around the outline
of my overall shape — one closed line where the shape ends, inside its edges,
outside its edges or both — so the inlay reads as a finished mark and neighbouring
colours stay separated by a line rather than a seam.

## Model

An outline is a colour, a width, and which edges it covers, set on a group. The
geometry is built for the **cluster** that group belongs to.

```ts
export type OutlineEdges = 'outer' | 'inner' | 'both';

export interface Outline {
  /** Millimetres measured from the shape's edge into the band (see "How width is measured"). */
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
  /**
   * Absent or `null` means no outline; geometry is then byte-identical to today.
   * The values are the cluster's, so every group in one cluster carries the same
   * ones (see "Which groups are one shape").
   */
  outline: Outline | null;
}
```

### Which groups are one shape (the cluster)

The outline follows the **overall shape**, so the first step is deciding what the
shape is. On each face, groups are grouped into clusters by geometry alone:

- **Two groups are in the same cluster when their sections touch or intersect**
  in the face plane: `grow(S_a, ε) ∩ S_b ≠ ∅`, with `ε` a sub-micron tolerance
  (`1e-4` mm) so that two regions sharing a drawn edge — the common case for a
  two-colour mark — count as touching, while a hairline gap does not.
- **Clusters are the transitive closure** of that relation: A touching B and B
  touching C makes one cluster of three, and the union's silhouette is what gets
  the band.
- **A group that touches nobody is a cluster of one**, and gets its own outer
  edge — today's group outline exactly.
- **Sections are the ones the print uses**: each group's section after
  `clearance` (spec 0005). Underprint layers (spec 0025) add nothing, because
  ADR-0026 fixes their footprint to the group's own.
- **A hole is not a neighbour.** A group sitting entirely inside another group's
  hole does not touch it; the ring's hole rim is an edge of the union and is
  outlined (below), and the inner group is its own cluster.
- **Nothing else joins a cluster**: not a shared colour, not a bounding-box
  overlap, not row order, not a manual grouping. Those would outline shapes the
  user cannot see.

### One band per cluster, from one union section

With `U = ⋃ S_i` over the cluster's sections:

| `edges` | Outline region | Each group body becomes | Reads as |
|---|---|---|---|
| `outer` (default) | `grow(U, w) − U` | `S_i` | a rim around the whole shape, on the part's surface |
| `inner` | `U − shrink(U, w)` | `S_i − band` | the shape drawn in its colours, with a border of the outline colour inside its rim |
| `both` | `grow(U, w) − shrink(U, w)` | `S_i − band` | one band straddling the shape's edge, `w` on each side |

`grow(U, w)` is `U.offset(w, 'Round', 2.0, 16)` — the same call, join type and
segment count clearance uses (spec 0005), so a 0.2 mm border has the same rounded
corner as a 0.2 mm clearance, and curved edges keep a constant width. Writing
`inner`/`both` as "subtract the band from each section" rather than "shrink each
section" is what makes the cluster work: the band lies only on the union's
boundary, so a group's *interior* edge — the seam against its neighbour — is
never narrowed, and a single-group cluster reduces to the per-group rule exactly
(`S − (S − shrink(S,w)) = shrink(S,w)`).

- **`inner` and `both` narrow the group bodies**, which is what makes a border sit
  *in* the shape: the groups keep their own depth and the border is a separate
  body with the same depth.
- **`outer` does not change any group body at all.** The band is purely additive,
  so existing geometry is untouched, and the pocket gains the band's footprint.
- **The interior seam never gets a band.** Two clustered groups that abut have no
  edge in `U` between them, so no band is built there and no two bands can
  overlap. A border separates two colours at the *outside* of the shape; inside
  it, the two colours meet as they always did.
- **Holes are edges too.** A ring, a letter's counter, or any contour the fill
  rule leaves empty has its own perimeter, and the band follows it: `outer`
  wraps the outer perimeter *and* closes onto each hole's rim (the band is the
  region between `grow(U)` and `U`, so a hole's band is inside the hole),
  `inner` narrows into each hole's rim, `both` straddles. That is exactly what
  `offset` on a section with holes already does; no separate path. A ring
  therefore gets both its inner and outer edge from `outer` alone.
- **Depth and height are the cluster's**, and this is the one place the setting's
  per-group home meets the cluster geometry: groups in one cluster must agree on
  depth sign and magnitude, because one band body has one depth. They must also
  agree on width, colour, edges and material, since the band is one body with one
  colour. Disagreement is reported by name (`Face 1: A has a 0.4 mm outline but B
  has 0.6 mm; both are one shape, so the outlines must match`) and the cluster's
  band is skipped — the group bodies still export exactly as without an outline,
  so a generate never half-favours one group's numbers.
- **The border is a body, not a colour on the group's body.** One object cannot
  carry two `pindex`es per region in the core 3MF (spec 0009 tier A), so a second
  body is the only way to get a second colour. Name: `<Face label>: <earliest
  group in the cluster> outline`, so a single-group cluster reads `Face 1: A
  outline` and `unique()` still suffixes a repeat.

**Defaults.** `outline: null` — no outline, no new body, no new pocket volume, and
every existing test's geometry unchanged. The first enable uses
`{ width: 0.4, color: '#ffffff', edges: 'outer', material: undefined }`. `outer`
is the default because it is probably the most common use case and it leaves the
group's own body untouched (owner, answer to `docs/open-questions.md` item 9).
Width is in millimetres, like every other dimension, so the units setting (spec
0023) formats it and stores it in mm.

## How width is measured

- **Along the surface, perpendicular to the edge**, in face-plane millimetres:
  the same metric clearance is measured in, and the same one the artwork's
  outlines are drawn in. It is *not* a stroke width in the artwork's units, so
  the shared placement's scale cannot change it (ADR-0007): a 0.4 mm border is
  0.4 mm after any fit, drag or stretch. The artwork's own stroke still reaches
  geometry only through ADR-0005.
- **`both` is `w` on each side, so the band is `2w` wide.** The number in the box
  is the width of each side, not of the band, because that is the number the user
  measures on the part.
- **Measured after `clearance`**, and every group's body keeps its clearance. A
  positive clearance therefore pushes the border out with the inserts (it follows
  the looser sections, and can itself change which groups touch — clearance is
  measured before the cluster is found), so the border never overlaps a pocket cut
  for the same group.
- **Round joins** everywhere, at `2.0` tolerance and 16 segments, matching
  clearance. A sharp convex corner becomes a `w` radius arc. Straight edges gain
  exactly `w`.
- **Constant on curves**: the band's Hausdorff distance from the offset edge is
  `w` within 0.02 mm, the tolerance spec 0005 AC5 already holds itself to.

## Neighbouring groups, gaps and clipping

- **Adjacent groups sharing an edge are one shape, so no overlap is possible.**
  The seam between two clustered groups is interior to `U`; the band lies on the
  union's boundary only. Two bands cannot meet and no slicer has to arbitrate a
  double-covered point, which is why this spec no longer reports a neighbour
  overlap warning: the condition it warned about cannot be built. What a maker
  wanted — one line between two regions rather than two bands fighting — is now
  the ordinary result.
- **A gap between neighbouring groups.** Groups separated by more than `ε` are
  separate clusters and each gets its own band, so an `outer` band grows into the
  gap by `w` from both sides. A gap narrower than `2w` closes and the two bands
  touch; the pocket union merges the cavities (spec 0002's note about merged
  pockets) and the shape reads as one outline with no colour inside it at the
  pinch. Stated, not prevented: the user drew two shapes, and inlayr does not
  weld them. Closing the gap in the artwork makes them one cluster and one band.
- **An `inner` band on a cluster leaves the seam's colours untouched**, so the
  two colours still meet along a shared edge inside the shape — the border runs
  only where the shape ends. That is the clarification's whole point: the border
  is a rim on the overall shape, not a fence between colours.
- **Clipping follows the body's own direction rule.** An inward border is bounded
  by `prism ∩ solid` only, like an inward insert, so it follows a chamfer or a
  curved edge and thins out with the shape. An outward border is pre-clipped in
  the face plane, like an outward insert, so it cannot float off the edge. Where
  the shape thins to nothing on a curve, so does the border.
- **The `outer` band on a shape at the part's edge** is bounded by the material
  and then by the face plane for outward groups: at a chamfer the band's outward
  part is cut away rather than hanging in air, which is what the group bodies
  already do.
- **Pockets include the border.** `cutPockets` is handed the border body with the
  insert, so an inward border has a cavity and abuts the group exactly. No seat
  allowance (ADR-0011) anywhere.
- **Wall warnings** run on the cluster's depth, unchanged: a border is not deeper
  than the bodies it rims. The message names the border when it is the part that
  disconnects the source: `Pockets split the model into …` keeps counting pieces,
  as today (spec 0002 AC5).

## Edge cases

| Case | Behaviour |
|---|---|
| `width` at or above the shape's half-width | `inner` gives an empty group body; `both` gives an empty band. Refused at input with a named error (`A is 0.3 mm wide; a 0.4 mm inner outline would erase it`) rather than an empty body; `outer` always works. The half-width is the **cluster's thinnest limb**, so a cluster whose thin neck is `0.3 mm` is refused even when each group is wider |
| Groups in one cluster disagree on outline width, colour, edges or material | Refused by name, and that cluster exports no band; the group bodies are untouched. See *One band per cluster* |
| Groups in one cluster disagree on depth sign or magnitude | Same refusal: a band has one depth. The bodies still export |
| An outline set on one group of a cluster only | Legal and common in mid-edit; the set group's values are the cluster's once the others match. Until they do, the disagreement refusal above applies, so the user sees a named message rather than a border that changes with selection |
| Where the refusal is shown | In its own `Outline: …` notice (spec 0041), not inside the Generate success. It is shown whole; where a small screen has no room for that it is shortened or named on the button, and **Show all** opens it. It reads `Previous generate: …` once the artwork changes and clears on the next Generate that has nothing to refuse |
| Degenerate geometry (a zero-area sliver, a self-touching contour) | `offset` can return empty or self-intersecting: the band is empty, and the app reports it like clearance's degenerate case (spec 0005 AC3) instead of throwing during export |
| Disjoint objects in one group (ADR-0009) | The union `U` gains each shell as a separate component, so every shell gets its own band, in one object with several shells, exactly as the group's body already works. A group whose second shell touches another group makes the clusters join — geometry decides, as everywhere |
| Two groups touching at one point only (a shared corner) | One cluster: their sections intersect at that point, so `U` is one shape and the band runs around both. The band pinches to the corner but does not split |
| A group inside another group's hole, touching nothing | Two clusters. The hole's rim is an edge of the outer cluster's union and gets outlined; the inner group gets its own band, `w` inside the rim. If the inner group *does* touch the hole's rim, the touch test puts both in one cluster and the hole's band disappears there |
| A group that exports nothing (`depth: 0`, hidden) | No body, no border, no pocket — `exportsGroup` stays the gate |
| Outline on a group with underprint layers (spec 0025) | Nothing changes: a base layer has the group's exact footprint (ADR-0026), so it adds no outline to `U` and cannot join or split clusters. `inner`/`both` cut the band out of the group's section, and the base narrows with the group |
| Outline colour equals the group colour | Legal; the band is invisible in colour but still a separate body. Offered as a warning in the status line, not refused (a maker may want it as an extra shell in one colour) |
| `width: 0` | Same as `null`: no body, byte-identical geometry. Enforced by treating `0` as off, so the geometry path skips the offset |
| Very small group (below one nozzle) | Nothing special from the border; the small-text warning's territory, not this spec's |

## UI

| Where | Control | Behaviour |
|---|---|---|
| Group card (`src/app/group-rows.ts`), beside the Underprint block | **Outline** block: one checkbox `Outline`, folded content | Checkbox off is `null`. On reveals width (`mm`, step `0.05`, `min` at a positive floor), colour swatch, an edges `<select>` with `Outer only` / `Inner only` / `Both sides`, and a material text field |
| Group card summary | `transformSummary` gains ` · outline 0.4 mm` only when one is set | One line per card |
| Settings row (the row spec 0023 introduces) | **Default outline** — a preset editor with the same four fields, default off | A preset, applied by an explicit **Use default** in a card, never on open (spec 0025's rule) |
| Status on change | `A: outline 0.4 mm outward, both sides.` — and, when the shape is more than one group, `A + B: outline 0.4 mm outward, both sides (one shape).` | Says what the next generate will build, and that the setting reached the neighbour |
| Cluster indicator | When a group belongs to a cluster of more than one, the Outline block states it: `One shape with B, C — the outline runs around all three.` | The setting edits a neighbour's geometry, so the card says so before the band appears |
| Preview | Draft shows the band as a raw extrusion in its colour; exact shows the clipped band | Judged before Generate, like the layers |

The Placement panel does not edit the outline: it is a group setting (that builds
a cluster-wide band), not a transform.

## Layer formulation (spec 0027)

The border takes its cluster's depth, so it needs no formulation of its own: when
spec [0027](0027-extrusion-layer-form.md) puts a depth in layer form, the band's
card row shows each group's depth in that form and the band is built from the same
millimetre value. The border has no height of its own to express, and the cluster
agreement rule (equal depth and sign) is what keeps that one value well defined.

## Persistence

- **Project file: version 7.** `groups[].outline?: Outline | null`; absent means
  `null` (`migrateV6`, the same hop spec 0025 takes). Round trip is exact. The
  **cluster is never stored**: it is derived from the sections on every generate,
  so moving a group or editing its clearance can join or split shapes, and a saved
  file records what each group asks for, not what the geometry happened to be.
  That is deliberate — a stored cluster would go stale the moment a drag changed
  it, and the file would then describe a shape the parts no longer make.
- **Preferences: no version bump.** `outlinePreset: Outline | null`, default
  `null`, additive to the version-1 document for the reasons spec 0025 gives
  (spec 0022's field-by-field parse; a bump would reset every setting on a
  downgrade).
- **Nothing is written by a read**: opening a project with an outline writes no
  preference (spec 0021 AC4).

## Acceptance criteria

- **AC1** — `outline: null` and `width: 0` both produce byte-identical geometry
  and a byte-identical 3MF for a fixture project: the default is invisible.
- **AC2** — A 10×10 mm group with a 0.5 mm `outer` outline — a cluster of one —
  exports a second body whose footprint area is `11² − 10² = 21 mm²` within
  0.3 mm², and the group's own body is unchanged within 1e-6 (byte-identical mesh).
- **AC3** — A 10×10 mm group with a 0.5 mm `inner` outline exports a group body
  of `9² = 81 mm²` and a band of `10² − 9² = 19 mm²`, each within 0.3 mm², and
  the two abut with an intersection volume of 0 within 1e-6 mm³.
- **AC4** — `both` at 0.5 mm: band area `11² − 9² = 40 mm²` within 0.4 mm², group
  body `9²` (the inner rule), and the band's outer edge is 0.5 mm from the
  original edge within 0.02 mm.
- **AC5** — Holes: a 10×10 mm group with a 4×4 mm hollow centre, `outer` 0.5 mm,
  yields one body with two shells — the outer band `11² − 10²` and the hole band
  `4² − 3²` — and the total area is their sum within 0.5 mm².
- **AC6** — Depth: an `inner` outline on a cluster at `-1.0` produces a band
  whose lowest point is at −1.0 mm from the face plane within 0.01 mm, and one on
  a cluster at `+1.0` whose highest is `+1.0` mm; the border has no depth field of
  its own and reads the cluster's — which is the groups' one agreed value.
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
- **AC13** — **The union silhouette, which is the owner's requirement.** Two
  10×10 mm groups sharing an edge (one 10×20 mm shape split into two colours) with
  a matching 0.5 mm `outer` outline export **one** outline body, not two, whose
  area is `grow(10×20) − 10×20` within 0.3 mm²; its footprint contains no point on
  the shared seam, the two group bodies are unchanged within 1e-6, and the
  export's body list has exactly one `outline` body for the pair.
- **AC14** — **The interior seam is never narrowed.** The same pair with `inner`
  0.5 mm: `U` shrinks to a 9×19 mm rectangle, so the band is `200 − 171 = 29 mm²`
  within 0.5 mm². Each group body is its half of that rectangle, `9.5 × 9 = 85.5
  mm²` within 0.5 mm² — it loses band only along *its own* outer boundary and keeps
  its full 10 mm of seam — and the two bodies plus the band sum to `200 mm²` within
  1%, with the two bodies still meeting along the whole seam. No band vertex lies
  within 0.02 mm of the seam line.
- **AC15** — Clustering is geometric and transitive: a chain of three abutting
  groups is one cluster with one band around all three; separating the middle one
  by 0.5 mm `> ε` gives three bands; two groups overlapping by 2 mm are one
  cluster; two groups whose bounding boxes overlap but whose sections do not touch
  are two clusters; a group inside another's hole, touching nothing, is its own
  cluster and the hole's rim is banded once.
- **AC16** — Disagreement is refused, not arbitrated: two clustered groups with
  outlines of 0.4 mm and 0.6 mm (and, separately, depths of `-1.0` and `-0.6`)
  export no band, name both groups and both values in the generate report, and
  export both group bodies unchanged within 1e-6. Making the values match makes the
  band appear with no other edit.

## Test mapping

AC1–AC11 and AC13–AC16 are new cases in `test/outline.test.ts`, in the style of
`test/clearance.test.ts` (Manifold in node, areas, volumes and Hausdorff
distances measured from meshes and sections). AC13–AC15 build two and three
group sections and assert on the union, the band's components and the seams.
AC9 extends `test/pocket.test.ts`. AC12 extends `test/project.test.ts` and
`test/preferences.test.ts` (store half), with the card, cluster indicator, preset
and status half in `test/e2e/outline.test.ts`.

## Non-goals

- A dashed, tapered, chamfered or V-profile border, or one whose width varies
  along the edge.
- A border with its own depth, direction or clearance: it is the cluster's, and
  every group in the cluster must agree on the value (AC16).
- Per-object borders inside a group: sections are per group, so the band is too.
- **A band on an interior seam.** The owner's goal is the outline of the overall
  shape; where two clustered groups meet there is no edge and no band. A border
  *between* two colours inside one shape is not this feature — the answer to
  `docs/open-questions.md` item 10 replaces the per-group framing rather than
  adding a mode to it.
- Welding a gap: two shapes separated by any visible distance stay two shapes,
  each with its own band, even when the bands touch.
- Border as artwork stroke: ADR-0005's stroke mode still decides what the artwork
  fills; an outline is not a replacement for it, and the app does not read stroke
  width from the SVG.
- Text-specific borders. A text group is one group, so its glyphs union into one
  word mark and the band runs around the word; a border around each glyph would
  need a per-object outline.

## Seams touched

`src/core/groups.ts` (`Outline`, `OutlineEdges`, `Group.outline`,
`flattenGroups` emitting a second `ExportGroup` for the band, and the narrowed
section for `inner`/`both`), `src/core/geometry.ts` (`sectionOf` becomes
`sectionOf` + `outlineClusters` (the tolerance-based touch test and its transitive
closure over one face's sections) + `outlineSections` (the union, the band and the
narrowed sections); `clipArtwork` takes a prepared section or a band descriptor
rather than only contours), `src/core/workspace.ts` (`generateBodies` builds the
clusters per face, emits one band body per cluster and adds it to `inserts` for
the pocket union), `src/app/export.ts` (bodies include bands; the summary counts
them), `src/app/group-rows.ts` (the block, the cluster indicator, the summary, the
status), `src/app/main.ts` (Settings row, the cluster disagreement message, Help copy),
`src/core/project.ts` (version 7, `migrateV6`), `src/core/preferences.ts` +
`src/app/preferences-store.ts` (spec 0022's `outlinePreset`),
`docs/specs/0003-project-file.md`, `docs/specs/0005-clearance.md` (the shared
offset call), `docs/specs/0002-pocket-export.md` (pockets now include bands),
`docs/specs/0022-preferences-store.md`, `test/outline.test.ts` (new),
`test/pocket.test.ts`, `test/project.test.ts`, `test/preferences.test.ts`,
`test/e2e/outline.test.ts` (new).

## Risks

- **A group's geometry now depends on its neighbours.** Moving one group can
  change which shape it belongs to, and therefore another group's band; the band
  body's footprint and colour are no longer one group's business alone. This is
  inherent in the owner's requirement — the outline of the overall shape *is* a
  function of the shape — and the mitigation is that the card says which groups
  share a shape and the status line names them, so the dependency is visible
  before and after a drag rather than surprising.
- **Cluster disagreement is a new class of refusal.** Two groups that abut and
  disagree on width, colour, depth or edges produce no band at all. That is a
  visible regression for a user mid-edit (the border vanishes rather than
  changing width under them), and it is chosen because a band that silently took
  one group's numbers would be a wrong part. AC16 pins the message; the cluster
  indicator on the card is what stops the state from being a mystery.
- **`inner` changes the group bodies**, so enabling then clearing an outline is
  not a no-op if the width was too large: it can erase a thin group (AC11
  refuses at input, and the empty body is reported, not exported). A `null`
  outline is always the exact old geometry.
- **One band body per cluster** (plus a shell for each hole) rather than one per
  group: a fifteen-group file with two shapes exports two border bodies, so this
  is *cheaper* than the per-group reading. The cost is the cluster walk: one
  tolerance offset and one intersection test per candidate pair, per face, per
  generate — bounded by the pairs on one face, and cheap next to the clips.
- **The union is where a kernel quirk would show.** `U` requires
  `CrossSection.union` to be exact on coincident edges (two groups drawn to the
  same line), or the seam arrives as a sliver and `offset` produces a hairline band
  there. AC13's "no point on the seam" assertion is the guard: a sliver band fails
  it rather than printing a hairline.
- **`offset` on a section with holes is where manifold's behaviour decides the
  answer.** AC5 pins the shell structure once, so a kernel change that merges the
  hole band into the outer band fails a test rather than quietly printing the
  hole shut.
- **A width in millimetres and a fill in SVG units invite confusion.** Stated in
  the card's help text and in Help: the width is face millimetres and does not
  scale with the artwork, unlike the artwork's own stroke.

## Open questions

1. ~~**Should `both` be the default** so a border never silently grows a mark past
   its drawn edge?~~ **Answered:** no, `outer` stays the default — it is probably
   the most common use case, and it leaves the group's own body untouched (AC2).
   `docs/open-questions.md` item 9, ADR-0027.
2. ~~**A single border between two neighbouring groups** (one shared band, on the
   line where they meet)?~~ **Answered:** the question was replaced by the
   owner's clarification. The band is the outline of the overall shape, so groups
   that touch or intersect are one cluster with one band around their union, and
   an interior seam has no band at all. `docs/open-questions.md` item 10,
   ADR-0027.
3. **The touch tolerance** `ε` is a constant (`1e-4` mm) in this spec. Two shapes
   drawn to "kiss" but separated by 0.005 mm of artwork error are then two
   clusters and get two bands, which is visible at the pinch. Whether the
   tolerance should grow with the placement scale (so a hand-drawn seam always
   reads as a seam) or stay a fixed sub-micron number is undecided; a large
   tolerance would weld shapes the user can see apart, and a zero one would leave
   a floating-point coin toss on coincident edges.
4. **Should a cluster's band be visible per group in the card?** Today the card
   shows one indicator naming the cluster; a per-group preview of "this group's
   share of the band" is not drawn, and a maker editing one group's width sees a
   body whose geometry belongs to the shape. Whether that wants a per-cluster
   scope in the sidebar is undecided.
5. **Should a border be allowed on a group with no fill** (an artwork drawn only
   as a stroke)? ADR-0005 fills a stroke-only silhouette, so such a group does
   have a region and a border works; whether a *hollow* border with no body
   inside is useful is undecided.
