# 0010 — V-bit / chamfer profile for engraved lettering

**Status:** deferred — out of scope, owner decision 2026-12-12 · **Horizon:** P2 · **Owner need:** engraving is a
secondary job. A V floor prints and reads better than a flat one: the walls catch
light, and fine strokes come to a clean line instead of a ragged slot.

## Story

As the maker, I want an inward group to have a V cross-section, full width at
the surface and narrowing at a set angle, so engraved lettering looks
hand-cut and thin strokes do not become one-nozzle-wide trenches.

## Model

Per group, alongside `depth`, `direction` and `clearance`:

```ts
type Profile =
  | { kind: 'flat' }                    // today: a prism
  | { kind: 'v'; angle: number };       // included angle in degrees, 20..160

interface Group {
  // …existing fields
  profile: Profile;                     // default { kind: 'flat' }
}
```

**Definition, the one a real V-bit cuts.** Let `R` be the group's 2D region
after clipping to the face and applying clearance, `α = angle / 2`, and `D =
group.depth`. A point `p` of `R` is cut to depth

```
depth(p) = min(D, dist(p, ∂R) / tan α)
```

measured from the face plane, as flat depth is (spec 0001 AC2). Consequences:

- At the surface the cut is exactly `R`: **full width**.
- A stroke narrower than `2·D·tan α` comes to a **line** at depth
  `width / (2·tan α)`. At 90° and `D = 1 mm`, strokes under 2 mm wide meet in a
  line before reaching full depth.
- A wider area gets a **flat floor** at `D` with walls at `α` from vertical: a
  chamfered pocket. "V-bit" and "chamfer" are the same profile; only the region's
  width decides which one a given stroke gets.
- `depth` keeps its current meaning: the maximum depth.
- At reflex corners (inside corners of a letter, edges of a counter) the surface
  is **conical**, as a rotating bit leaves it. This is the distance-field roof,
  not a straight-skeleton roof with sharp mitred hips. The two agree on convex
  regions, and on those the volume ACs below are exact.

**Scope of the first pass: inward groups only.** An outward V (raised bevelled
lettering) is the same solid placed the other way up, but it is not the stated
need. The profile control is disabled for outward groups, and a project that sets
it on one is refused on open.

## What the exporter must produce

The insert body is the V solid clipped to the part, exactly as the flat prism is
today: `vSolid ∩ solid` in `clipArtwork`, same placement matrix, same watertight
check. Nothing else in export changes.

**The pocket needs no new work.** `cutPockets` subtracts the clipped insert
*meshes* from the source; it never re-extrudes a footprint. A V insert therefore
leaves an exactly matching V pocket, with no seat gap (ADR-0011), through code
that already exists.

## Where the real difficulty is

The pipeline today is *2D region → one `extrude` → boolean with the solid*. A V
solid is **not one extrusion**. Manifold's `extrude(height, nDivisions, twist,
scaleTop)` can taper, but `scaleTop` scales about the origin. That is right for
a centred convex shape and wrong for lettering: a scaled "L" slides sideways and
does not shrink toward its own centreline. So the subtraction is not the
obstacle. Building the V solid is.

Options, in the order proposed:

1. **Terraced erosion (proposed).** Stack slabs. With step `Δz`, the top slab
   spans `[0, Δz/2]` with section `R`. Slab `k ≥ 1` spans
   `[(k−½)Δz, (k+½)Δz]` (the last one clamped at `D`) with section
   `R.offset(−k·Δz·tan α, 'Round')`. Stop when the offset is empty. Union the
   slabs and place them with the existing `placeMatrix`. It uses only
   `CrossSection.offset`, `extrude` and `union`, all in manifold-3d 4.0.0 and
   already used for clearance, so it stays inside the 2D-then-extrude design,
   just with N extrusions instead of one. Rounded joins make the offset an exact
   erosion by a disc, which is the definition above. With `Δz = 0.05 mm`,
   computed offline for the ACs' shapes, the volume error is under 0.01 %. The
   terrace's horizontal step is `Δz·tan α`, 0.05 mm at 90°, which is far below
   the nozzle width and below any layer height, so the slicer cannot see it.
2. **Exact Minkowski construction.** `prism(R, D)` minus
   `minkowskiSum(outsideOf(R) × thin slab, downward cone)`. manifold-3d 4.0.0
   has `minkowskiSum` (checked in its type declarations). Its speed on a
   non-convex region with thousands of vertices, such as lettering, is unmeasured.
   Worth a timed spike if the terraces' triangle count turns out to matter.
3. **Restriction: V on inserts only, flat pocket.** Rejected. Under pocketed
   export the pocket would be flat at `D` while the insert tapers, leaving a void
   under every V. That is exactly what ADR-0011 forbids for a fused multicolour
   print. (It was the obvious fallback when the pocket looked like the hard
   part; it isn't.)

**What can't be done in the current pipeline:** a mathematically smooth V
surface. Option 1 approximates it to below print resolution; option 2 is exact
up to the cone's facet count. See ADR-0019.

## Preview

The draft preview caches one extrusion per group and moves it by a matrix
(ADR-0004). A V group caches its terraced solid the same way. `shapeKey` in
`main.ts` must include the profile, so changing it rebuilds the cache.
Otherwise the preview shows a stale flat block, the same class of bug as the
depth/direction cache fixed earlier. The V solid is built once per shape change,
never per drag frame.

## Acceptance criteria

Volumes are for the unclipped V solid on a flat face (flat-face fixture in
`test/fixtures.ts`, artwork well inside the face, `Δz = 0.05 mm`). Expected
values are analytic.

- **AC1** — 10×10 mm square, 90°, `D = 6`: the V meets at a point 5 mm deep (a
  square pyramid). Volume `166.667 mm³` within 0.5 %; minimum depth `5 ± Δz`.
- **AC2** — 10×10 mm square, 90°, `D = 2`: a frustum with a 6×6 mm floor.
  Volume `130.667 mm³` within 0.5 %; the floor lies at exactly `D` (1e-3 mm).
- **AC3** — 10×10 mm square, 60°, `D = 6`: a frustum with a 3.072 mm floor.
  Volume `280.308 mm³` within 0.5 %. This catches a half-angle vs
  included-angle mix-up.
- **AC4** — 2×20 mm rectangle, 90°, `D = 3`: a hip roof with a 1 mm-deep ridge.
  Volume `19.333 mm³` within 0.5 %; minimum depth `1 ± Δz`.
- **AC5** — Full width at the surface: the V solid's cross-section within `Δz/2`
  of the face plane has the artwork's area within 0.05 mm². (A midpoint-only
  terrace would fail this.)
- **AC6** — Holes and reflex corners: a 10×10 mm square with a centred 6×6 mm
  hole (a 2 mm band), 90°, `D = 3`. No vertex lies inside the hole's footprint.
  Midway along each side the ridge is `1 ± Δz` mm deep. At the band's four
  corners the cut reaches `4 − 2√2 ≈ 1.172 ± Δz` mm, because the hole's corner
  is a point the bit circles. A mitred straight-skeleton roof would stay at 1 mm,
  so this case tells the two definitions apart.
- **AC7** — `profile: { kind: 'flat' }` produces byte-identical geometry to
  today's export (the clearance spec's AC2 pattern).
- **AC8** — Pocketed export of a V group: the source stays watertight, and its
  volume drops by the V insert's volume within 1 % (spec 0002 AC1 shape). The
  insert and the pocket share their surface: the insert's union with the pocketed
  source has the raw source's volume within 1 %.
- **AC9** — On a curved/chamfered edge (spec 0001's box-plus-cylinder fixture), a
  V insert is watertight and its deepest point is still measured from the face
  plane.
- **AC10** — Angles outside 20–160°, and a V profile on an outward group, are
  refused with a message, not built.
- **AC11** — `profile` survives save and open. An older project opens with
  `flat` everywhere.
- **AC12** — Changing a group's profile in draft preview rebuilds that group's
  cached mesh (the preview's bounds change depth) and is one undo step.

## Test mapping

AC1–AC7 are new cases in a `test/vbit.test.ts`, in the style of
`test/clearance.test.ts`, measuring with `signedVolume` from `src/core/mesh.ts`. AC8 extends
`test/pocket.test.ts`. AC9 extends the curved-wall case from spec 0001. AC10
covers `geometry.ts` refusal and `project.ts` validation. AC11 extends
`test/project.test.ts`. AC12 is an e2e check using `window.inlayr.previewBounds()`
(min depth changes after switching to V on a narrow stroke).

## Non-goals

- Outward V / bevelled raised lettering (first pass).
- Ball-nose or other profiles; a variable angle along a stroke.
- Measuring V depth from the curved surface rather than the face plane.
- An "engrave only" output that keeps the pocket and drops the insert body.
  Today an empty engraving is a pocketed export with the insert deleted in the
  slicer. If that click becomes a burden it is a separate, small spec.

## Seams touched

`src/core/groups.ts` (`Group.profile`, `flattenGroups` passes it through),
`src/core/geometry.ts` (`Artwork.profile`; a `vSolid` builder used by
`clipArtwork`, `previewArtwork` and `draftArtwork` in place of the single
`extrude`), `src/core/project.ts` (version bump), `src/app/group-rows.ts`
(profile control), `src/app/main.ts` (`shapeKey`).

## Risks

- **Lettering narrows where it crosses a chamfer.** Depth is from the face
  plane, so where the real surface dips `s` mm below the plane, the cut's width
  at the surface shrinks by `s·tan α` per side. Flat inserts do not have this:
  their walls are vertical. It is correct under the definition, but the owner may
  see it as a defect. The preview shows it, since it is the same clip.
- **Triangle count.** About `D/Δz` slabs, each carrying the region's full
  outline. Lettering with 3,000 outline vertices at `D = 1 mm` is roughly 20
  slabs and on the order of 10⁵ triangles, before the clip against the part.
  `Δz = 0.1 mm` halves that for a still sub-layer step. Measure on real text
  before choosing; consider option 2 if it is slow.
- **Very fine tips.** The bottom of a V is narrower than a nozzle, so the slicer
  drops the last fraction of a millimetre. That is harmless for an engraving and
  expected for an inlay. Not a geometry problem.
- Project version: 0008 landed and took **6**. Each later format change takes the
  next number after `PROJECT_VERSION` in `src/core/project.ts`.
