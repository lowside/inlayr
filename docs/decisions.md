# Architecture decisions

One entry per decision that would otherwise be re-litigated. Newest last.
Format: decision, reason, cost of reversing.

## ADR-0001 — One planar face at a time (for now) · superseded by ADR-0012

`selectFace` returns a single `FaceSelection`; every downstream function assumes
one frame. Multi-face would change the state shape, body naming and export
payload together.

*Reason:* the owner's surfaces are single-sided panels; multi-face is P1 and
better designed once the single-face export is right.
*Reversing:* moderate — see spec 0004 for the migration shape.

## ADR-0002 — "Inward" means *inside the material*, not a negative part

`geometry.ts`: outward does `prism.subtract(solid)`, inward does
`prism.intersect(solid)`. Inward therefore yields a positive body that sits in the
material and follows the surface's true curve at a constant depth from the
surface plane.

*Reason:* this is exactly the owner's requirement — extrude in the flat plane,
then intersect with the STL, so the insert conforms to a chamfer while its depth
stays constant.
*Cost of a slicer-side negative part instead:* the file is no longer portable
across slicers, and every consumer has to re-do the boolean.

## ADR-0003 — Export includes the source body

The 3MF includes the source before the artwork. A single body or raw export
uses `Model`; pocketed multi-body export writes `Model 1`, `Model 2`, … in
component order (ADR-0039). The source carries the part's identity; inserts
alone are not a file you can slice.

*Amended 2026-12-25 (owner, spec 0045):* the body was named `Source` before. It
is now `Model` on screen and in the file, so the app and the slicer use one word.

*Reason:* the 3MF must be openable and printable as-is. Pocket export (spec 0002)
changes the source's geometry, not this decision.

## ADR-0004 — Draft preview skips clipping entirely

Drag frames render the raw extrusion moved by one matrix; no booleans.
*Reason:* initial sizing/positioning of a 400-object SVG is the slow part
(44 ms/frame → 60 fps). Exact clipping runs on release only when draft preview is
off, and always on generate.
*Cost of reversing:* responsiveness only.

## ADR-0005 — Stroke-only artwork fills its silhouette by default

Paths with `fill="none"` are treated as a region, ignoring the stroke, because an
inlay needs area. A selector switches to stroke-outline extrusion for fidelity.
Stroke colour is preserved. An open path always becomes an outline. Since spec 0039 an outline is the
area the stroke covers, straight lines included, and older projects keep the outlines they were saved
with; the import note under the SVG says when an outline was filled and names the selector.
*Reason:* a line drawing otherwise becomes 212 hairline slivers that look
"scattered" and cannot be printed.
*Cost of reversing:* per-file user choice via the selector.

## ADR-0006 — New artwork is auto-fitted to the face

Import sets the shared placement scale to 90% of the face extent; the first drag
or typed value takes over. *Reason:* SVG user units are hundreds of millimetres,
which dwarfs the part and hides whether the artwork is correct.

## ADR-0007 — Placement is layered: per-group under a shared transform

Each group has its own `placement`; a `shared` placement is composed on top
(`effectivePlacement`). "All groups" scope edits the shared layer; "Selected groups"
edits the groups' own layer.

*Reason:* lets the whole artwork move as a unit without destroying per-group
adjustments. *Cost of reversing:* low, but it is the basis of multi-face.

## ADR-0008 — No clearance by default

The owner's prints need no gap, so geometry is generated at nominal size.
`docs/specs/0005-clearance.md` adds an optional offset rather than changing the
default.

## ADR-0009 — Groups are contiguous bodies; disjoint parts become multi-solid

A group whose objects do not touch produces several solids. 3MF carries them as
one object per group, with all disjoint shells in one mesh.

*Reason:* grouping by colour naturally yields scattered parts; refusing to export
them was a bug, not a policy.

## ADR-0010 — Pocketed export is the default

Export cuts each inward insert's volume out of the source, so the 3MF is printable
without a CAD boolean. A raw toggle remains for slicers that prefer negative
parts (BambuStudio supports them).

*Reason:* the owner's stated pain is the per-object intersection boolean; leaving
the pocket to CAD keeps half of it.
*Cost of reversing:* none; the raw path is unchanged and switchable.

## ADR-0011 — No seat allowance in pockets

The pocket is exactly the insert's volume. No clearance film, no deeper floor.

*Reason:* a multicolour print fuses insert and pocket; any gap becomes a void or
an unsupported overhang. The goal is one solid part.
*Cost of reversing:* a per-project `seatAllowance` field, already sketched in
open questions; additive only.

## ADR-0012 — Several faces, each owning its artwork; one pocket cut per source body

`state.faces: FaceWork[]` replaces the single selection (spec 0004). Each face
owns its SVG, objects, groups, shared placement and stroke mode; the geometry
functions are unchanged and run once per face. Export names bodies
`Face label: group` and suffixes repeats, and every face's inward inserts union
into one cut per affected source body (ADR-0039). Artwork can only be loaded onto a face, so a
version 1 project saved before a face was picked is refused, not half-opened.

*Reason:* a knife pair is one job with art on both sides; per-face ownership
keeps fitting or regrouping one side from touching the other.
*Cost of reversing:* high; project files are version 2.

## ADR-0013 — Undo is snapshots of authoring state

Undo restores copies of the face list (groups, placements, labels, active face),
not inverse commands. Snapshots share artwork objects and face geometry, which
nothing mutates after import, so a snapshot is cheap enough to take at the start
of a drag. Continuous edits coalesce by key (one drag, one field edit, one held
arrow key). Generated bodies are not part of it (see "Won't do"). Nor is the
camera, except that undo and redo of adding or removing the active face put back
the view from before or after that step, unless the step removed the last face,
which does not move the view (spec 0004 AC10).

*Reason:* every edit already mutates plain data, so one restore path covers all
of them and cannot drift as edits are added.
*Cost of reversing:* low; the history is self-contained in `src/core/history.ts`.

## ADR-0014 — Orientation nav in the viewport

A top-right button strip (ISO/T/B/F/BK/L/R) jumps the camera to an axis view.

*Reason:* adding a face re-frames the camera perpendicular to it, which makes every
other face unreachable by mouse until the user orbits by hand. Two real face picks
were impossible to perform deterministically until this existed.
*Cost of reversing:* none.

**Superseded by ADR-0021.** The button strip is gone; the cube carries the same
jump-to-axis behaviour plus orientation feedback.

## ADR-0015 — A test-only projection hook for e2e

`window.inlayr` exposes the screen point of a face-plane coordinate, the face list,
and the canvas rectangle.

*Reason:* guessing pixel coordinates cannot distinguish a broken face pick from a
mis-aimed click. It made the multi-face flow untestable and hid the stale-status bug.
*Cost of reversing:* e2e specs would have to hard-code pixels again.

## ADR-0016 — Text via opentype.js and one bundled OFL font

Typed text is laid out and outlined by **opentype.js** (MIT, no dependencies of
its own, ~245 kB minified), the one dependency spec 0006 adds. It reads TrueType
and CFF outlines, applies kerning and standard ligatures, and runs in node, so
`src/core/text.ts` stays UI-free and tested without a browser. It ships no types;
`src/opentype.d.ts` declares the slice inlayr uses, and the ESM build is imported
by path because the package's `main` is a UMD bundle without named exports.

The bundled font is **Atkinson Hyperlegible Bold** (Braille Institute, SIL Open
Font License 1.1, no Reserved Font Name), unmodified, 55 kB, at
`src/assets/fonts/` with its licence text beside it. The OFL allows bundling and
redistribution with software, including commercial software, as long as the font
is not sold on its own and the licence travels with it; that fits a public open
source release. Bold, open counters and distinct letterforms survive extrusion at
small sizes better than a regular weight.

*Reason:* rasterise-and-trace loses quality, and "convert in Inkscape" is the
papercut the spec removes. *Cost of reversing:* low; only `text.ts` imports it.

## ADR-0017 — Text is stored as parameters and re-rendered; glyphs are objects

A face's `texts` hold the string, font id, size (cap height, mm), spacing (mm) and
alignment; project files (version 3) store exactly that, never outlines, and
re-render on open. Each glyph is one `Artwork` with its own region, so glyphs
union and counters stay holes; the group defaults to the non-zero fill rule,
which is how fonts define their fill. Text objects follow the SVG's objects in
`face.objects`, so group indexes stay valid. A loaded font file is embedded in
the project, keyed by a hash of its bytes; the bundled font is referenced by id.
A new text is placed at true size under the face's shared layer, and replacing a
face's SVG keeps text-only groups where they were on the face.

*Reason:* a baked path dump cannot be edited and would silently drift from the
font. *Cost of reversing:* moderate; project files are version 3, and version 2
files open with no texts.

## ADR-0018 — Filament slots travel as standard 3MF materials; inlayr never poses as a slicer · standard export implemented (spec 0009)

Each used filament slot exports as one `<base>` in `<basematerials>`, named
`Filament N · …` with the slot's colour, plus a legend in the standard
`Description` metadata. Each object points at a standard `<m:colorgroup>` with its
slot's one colour, because OrcaSlicer ignores base materials and put every part on
filament 1 (issue #158). Each triangle points at its slot's `<base>`, because a
reader without the extension, such as Blender's 3MF add-on, otherwise finds no
material. inlayr does not write BambuStudio's private
`Metadata/model_settings.config` by default, and never sets `Application` to a
slicer's name to get its project metadata read.

*Reason:* the 3MF standard has no slot, extruder or plate. BambuStudio's
documented import path for standard files maps materials to filaments by colour.
Its per-object `extruder` lives in a private format that it reportedly skips for
files it did not write. Faking the application name would tie every export to
one slicer's undocumented loader.
*Cost of reversing:* low. The private metadata is an extra archive part behind a
developer probe (spec 0009 AC11), not an app export option.

**Owner observation:** `01-objects.3mf` in Bambu Studio v2.9.2.65:
“mapping dialog shows up, objects appear to be correct.” Keep standard
materials and a reviewable legend. AC10 remains partial: neither
the number of colours nor automatic three-colour matching without edits was
confirmed. On the same version `03-extruders.3mf` showed three black objects,
all the same colour. That colour result failed; it establishes neither why
colour was lost nor whether slot numbers were honoured (AC11). Keep private
metadata out of app exports.

## ADR-0019 — A V profile is defined by distance to the edge and built from erosion slabs · proposed (spec 0010)

A V group is cut to `min(depth, dist(p, edge) / tan(angle/2))` from the face
plane, the surface a real V-bit leaves (conical at inside corners, not a mitred
roof). It is built as stacked extrusions of `CrossSection.offset` erosions at a
sub-layer step, and the pocket is the clipped insert subtracted from the source,
as for flat inserts.

*Reason:* manifold's tapered `extrude` scales about the origin, which is wrong
for lettering. Erosion slabs stay within the existing 2D-then-extrude pipeline
and approximate the V below print resolution. A flat pocket under a V insert
would leave a void (ADR-0011).
*Cost of reversing:* low. The builder is one function, and an exact Minkowski
construction can replace it without changing the model.

## ADR-0020 — Hover and press share one 2D hit test in the face plane

Which group is under the pointer is decided by point-in-region on the placed
contours in face-plane millimetres, topmost by group order. Hover feedback, click
selection and the picker's row order all use it, so they cannot disagree about
which group is under the pointer. The old 3D raycast against preview meshes is
retired.

**Deliberate divergence from the drag grab area (ADR-0022).** Whether a press
*starts* a drag is still decided by ADR-0022's projected bounding quadrilateral:
gaps between a group's objects remain grabbable, as in drawing tools, while
hover, click and the picker answer "which group" with the tighter point-in-region
test. The two answer different questions and are allowed to differ on that gap —
hovering there shows one group while the drag still grabs the bounding box. In
Selected-groups scope a press on a group that is not selected makes it the only
selected one when the press becomes a drag (spec 0011 AC6, AC18), so the drag moves
the group `groupsAt` named. With several selected, a press where any of them lies,
even under an unselected group, drags the whole selection (spec 0051): `groupsAt`
still names every group there, and the selection decides which of them counts.

Choosing among overlapping groups is a **click-and-hold picker at the pointer**, not
a modal and not a modifier cycle: one press becomes drag (moved >4 px), picker
(350 ms, >1 group) or click (released first). Owner's suggestion, 2026-12-12,
following Fusion's Select Other. A modal was rejected because it hides the model the
choice is about; a modifier cycle because it gives no list and no names.

*Reason:* if hover and press used different tests they could disagree, and the
highlight would show one group while the drag moved another. The 2D test needs
no manifold work, behaves the same in draft and exact preview, and is unit
testable in node.
*Cost of reversing:* low; one function in `src/core/groups.ts`.

## ADR-0021 — A camera-synchronised cube replaces the text nav

A small cube drawn in a second viewport, top-right, mirrors the main camera's
orientation and takes the click: a face for that axis, a corner for the nearest
isometric, an edge for the 45 degrees between, plus a home button and an orbit ring.
It supersedes the seven text buttons of ADR-0014.

*Reason:* the buttons answered "jump to an axis" but never showed where the camera
already was, so the user read the model to find out. The owner asked for a Fusion-style
cube by name.
*Cost of reversing:* low; `Viewport.setView` remains the single entry point, so the
keyboard, the cube and any future widget agree.

## ADR-0022 — Artwork is grabbed by its projected bounding box

A drag moves artwork when it starts inside the projected bounding quadrilateral of
what the handles surround (the artwork, one group, or the box round several selected
groups, spec 0051), otherwise the same drag orbits the camera. The grab does not
raycast the preview meshes.

*Reason:* the preview is re-clipped asynchronously, so its mesh matrices lag the
placement and a raycast against them was unreliable (a body drag silently did
nothing). A projected quad is cheap, needs no matrix upkeep, and is directly
assertable in e2e. The trade is that the gaps between a group's objects, and between
selected groups, are part of the grab area, which matches how selection bounds behave
in drawing tools; the sidebar hint says so.
*Cost of reversing:* low.

## ADR-0023 — A group's depth is signed, and its sign is the direction

`Group.depth` is millimetres along the face normal: negative carves inward as a
pocket, positive extrudes outward, zero excludes the group from export. There is
no independent direction that can contradict it. `direction` survives on the
group as a **derived** field (`directionOf(depth)`) so rows, pickers and status
lines can name it without re-deriving, and `flattenGroups` translates the sign
into geometry's positive-distance-plus-direction contract in exactly one place.
Signed distance or insert count sets the direction; there is no separate selector (0042).

*Reason:* with an unsigned depth and a separate direction there were two truths,
and the default shipped as `depth: 1, direction: 'outward'` while a pocket is what
the owner almost always wants. One signed number makes "which way, how far" a
single edit, and makes a negative an error the geometry cannot silently ignore —
the old code accepted `-1.5` in the box and dropped it.
*Cost of reversing:* project files are version 5; `migrateV4` signs an earlier
file's inward groups so they stay pockets. Reverting means reintroducing the
second field and un-signing every depth.

## ADR-0024 — Preferences are one versioned document, read lazily and written only on a user action · proposed (spec 0022)

Every remembered setting lives as a field of one JSON object under one
`localStorage` key, `inlayr.preferences`, behind one read/write API with change
events. The object carries a schema `version` that gates the whole document:
absent, unreadable or newer than known means defaults, not a partially applied
merge. Parsing is field-by-field against typed defaults, so one mistyped field
costs that field only, and unknown keys from a later build are dropped without
marking the document repaired. Reads never write; the legacy `welcomeDismissed`
key is folded in on the first user write and removed only after that write
succeeds.

*Reason:* the unit setting (spec 0023) would otherwise be a second key with its
own read path, its own `try`/`catch` and its own sentence in the privacy dialog,
and the privacy dialog's copy plus three e2e assertions already have to name the
first key exactly. Reads never writing is what keeps spec 0021 AC4 true (a
visitor who never opts in ends with empty `localStorage`), and version gating
over per-field salvage is the same stance project files take on a newer
`version` (spec 0003 AC3).

*Cost of reversing:* low. One module reads and writes the key; reverting means
splitting fields back into keys and teaching the privacy copy the new names. The
real cost is the accepted ones: a corrupt document loses every setting at once,
and a downgrade resets the document.

## ADR-0025 — Units are a display setting; millimetres remain the only stored and exported unit

`UnitSystem` (`metric` | `imperial`) selects how dimensions are formatted and
parsed. Stored authoring state, geometry, thresholds, project files and the 3MF's
`unit` attribute stay millimetres. Two pure functions, `toDisplay` and
`toMillimetres`, with `1 in = 25.4 mm` exactly, are the only conversions in the
app; imperial formats to 3 decimals with half-away-from-zero rounding and never
renders a non-zero value as zero. The setting is device-level, in the preferences
object (ADR-0024), not a project field, and **decimal inches are the whole of the
imperial display**: no fraction parser, no denominator setting, no fraction
rendering. The unit also never travels in a project file — a shared `.inlayr`
opens in the reader's unit, because the file records the part rather than who
drew it.

*Reason:* a unit that reached the model would have to reach every contour, the
pocket boolean, the wall raycast, the `depth >= wall` comparison and the project
format, and it would make a saved file's meaning depend on the reader's setting.
Keeping it presentational makes the change verifiable without touching the
clipper, keeps a project portable between a metric and an inch user, and leaves
`unit="millimeter"` in an export that carries millimetre coordinates — writing
`inch` there would rescale the part by 25.4 in every slicer.

*Cost of reversing:* low for the conversion layer, higher for the decision. A
project-level unit is a project-file field and version bump; a fractional-inch
display changes the formatter only. Both are additive and both are declined by
the owner (2026-12-14, `docs/open-questions.md` items 6 and 7).

## ADR-0026 — Underprint layers are bodies stacked past the group's depth, and the pocket follows the stack

A group may carry an ordered list of base layers (`Group.underprint`), each a
thickness, a colour and an optional material, occupying consecutive bands past
the group's own extrusion depth **in the group's own direction**. Each band is
built exactly as an insert is (`prism ∩ solid` inward, `prism − solid` outward),
is its own exported body, and joins the pocket union, so the pocket is as deep as
the whole stack. The wall-thickness test runs on the total, `|depth| + Σ
thickness`, never on the insert alone. `pocketDepth = insertDepth` (ADR-0011) is
preserved, not reopened: the stack's deepest band is the insert for that
comparison.

Every band keeps its **group's exact footprint** — the section after `clearance`,
plus any outline band over it (ADR-0027). There is no inset and no outset: the
base is not a hidden stack and not a deliberate keyline, because either would be
a second footprint rule and a second section modifier wearing the same field. An
inset or outset base is a non-goal (owner, 2026-12-14, `docs/open-questions.md`
item 8).

The app-level default is a **preset**, `underprintPreset` in the preferences
object (ADR-0024), applied only by an explicit action — never automatically to
existing groups, never on project open.

*Reason:* a translucent insert shows whatever is behind it, and with one body per
group there is nothing behind it but the part. Stacking volumes is the only
construction that keeps the print a single solid with no boolean in CAD, which is
the whole product thesis (ADR-0002, ADR-0010). Per-group truth rather than an
app-wide switch keeps the depth budget visible where the depth is: a device
preference that silently added 0.8 mm to every group's cut would change geometry
the user never opened. A preset is the useful half of a default with none of
that.

*Cost of reversing:* project files are version 7 and a group field; reverting
means dropping the field and the extra bodies, and every file then opens with the
insert only — the pockets it recorded are deeper than the inserts, which a slicer
prints as a void. That asymmetry is why the stack is written to the project
rather than derived from the device preset.

## ADR-0027 — An outline follows the union silhouette of a connected cluster of groups, at the cluster's own depth

The owner's goal (2026-12-14) is **an outline of the overall shape**, not a border
per group. So the unit of an outline is a *cluster*: the set of groups on one face
whose sections touch or intersect, found by geometric intersection of their
sections — `grow(S_a, ε) ∩ S_b` non-empty for a sub-micron epsilon is a touch;
anything weaker (a bounding-box overlap, a shared colour, a row order) does not
join a cluster. Isolated groups are clusters of one. `Group.outline` is
`{ width, color, edges, material? }`; the *setting* stays on the group, and groups
in one cluster are expected to carry the same values — the cluster's band is
computed once from the union.

Given the cluster section `U = ⋃ S_i` (each `S_i` after `clearance`, and any
underprint footprint, so the band wraps what the print actually covers), `outer`
adds the band `grow(U,w) − U` and leaves every `S_i` alone; `inner` adds
`U − shrink(U,w)` and narrows each body to its share of `shrink(U,w)`; `both`
straddles with `w` on each side and narrows by `w`. `grow` is
`CrossSection.offset(w, 'Round', 2.0, 16)`, the same call, join type and segment
count as clearance. The band is its own exported body, at the cluster depth and
clipped by the same direction rule as any insert, and it joins the pocket union.

Two consequences the per-group framing got wrong, and this ADR records:

- **The interior seam gets no band.** Where two clustered groups abut, `U` has no
  edge there, so no band is built and no two bands can overlap. A two-colour mark
  whose regions are one drawn shape now prints its line only where the shape ends.
  This is what the owner asked for and it removes the per-group overlap warning
  entirely rather than reporting it.
- **A hole is still an edge.** `U` carries the holes the fill rule leaves empty
  (a ring's centre, a counter), so `outer` draws each hole's rim too. A ring's
  inner and outer edges both come from `outer` alone; the interior of the union
  is never outlined.

Depth is the cluster's: the groups in it must agree on direction and depth for a
body to have one answer, and a cluster whose groups disagree is refused with a
named error rather than split into per-group bands. `outer` is the default (owner:
the most common use case) and leaves each group's own body untouched.

*Reason:* one 3MF object carries one `pindex`, so a second colour is a second
body — a border that is not a body would be a texture inlayr cannot write (spec
0009 tier A). The union is also the only formulation that answers the original
complaint (two abutting colour regions need a border without a seam) rather than
warning about it, which is why the per-group framing it supersedes is recorded
here as replaced, not kept as a mode. Reusing clearance's offset keeps one
definition of "a constant width along a curved edge" in the app.

*Cost of reversing:* low. Bodies, a cluster walk over sections and a JSON field;
dropping them restores today's export exactly, since `null` and `width: 0` are the
pre-spec path. The accepted costs are that the band's footprint depends on
neighbours (moving one group changes another's border, and the band body is not
per-group, so its name and colour must be decided by the cluster), and that groups
which disagree on width, colour, depth or edges need a rule — a refusal here,
since silently picking one group's numbers would be a wrong print.

## ADR-0028 — A depth is stored in millimetres and may be *entered* as printer layers

`Group.depth` stays one signed millimetre double. A `DepthForm`
(`'distance'` | `'printer-layers'`) decides how that depth is typed and shown, per
group with a device default, and a layer height (device default 0.2 mm, per-group
override on the group) is the ruler a count is expressed against. Only a typed
count moves the stored value: it becomes `±count × height`. A value already off
the grid is shown as a fractional count with its millimetres beside it and an
explicit **Snap** action, and is never moved by a display switch. The count is
never stored; it is derived from the millimetres and the height.

*Reason:* this is ADR-0025's rule for a second axis. A slicer deposits whole
layers, so the useful unit of a pocket floor is a layer, but the useful unit of a
wall comparison, a pocket boolean, an export coordinate and a project file is a
millimetre. Converting on entry and formatting on display keeps one stored truth,
keeps every existing rule (`depth >= wall`, `pocketDepth = insertDepth`, the depth
cap, byte-identical geometry when untouched) literally unchanged, and makes the
feature verifiable without touching the clipper. Storing both a count and a
height would reintroduce exactly the two-truths defect ADR-0023 removed from depth
and direction. The layer height is a **user setting defaulting to 0.2 mm**
(device-level, with a per-group override) rather than a read of slicer metadata:
the only place a file carries one is BambuStudio's private
`Metadata/model_settings.config`, the same format ADR-0018 refuses to write, and
inlayr never reads it either — authoring stays independent of one slicer's
undocumented format (owner, 2026-12-14, `docs/open-questions.md` item 11).

*Cost of reversing:* low. Two pure functions and two preference fields; the stored
geometry never depended on them. **Amended by 0042:** the default is device-level,
but a chosen group form and its ruler travel with the project. An excluded group
retains its previous signed depth, form and effective ruler independently of any
later display edits. The count is still derived, never a second geometry value.

## ADR-0029 — The device model colour seeds the source slot · accepted (spec 0028)

The `sourceColor` device preference (ADR-0024) is a lowercase `#rrggbb`,
defaulting to `#aab5c4`. It seeds slot 1 only for new models and pre-slot
projects. All raw and pocketed source objects use the project's `sourceSlot`,
not necessarily slot 1. Distinct slots keep distinct standard materials, even
when their colours match. Warn rather than block (ADR-0018).

*Reason:* model colour is a useful starting preference, but changing the device
or reopening a shared file must not silently change assigned materials.

*Cost of reversing:* low for the seed, which is independent of stored projects.

**Device only, and settled as such.** The owner declined a `project.sourceColor`
field (2026-12-16, `docs/open-questions.md` item 12). Version 10 stores the
project's palette and assignments, never the device preference.

## ADR-0030 — A group stays one colour; its colour is the artwork override, and colour editing widens reach rather than adding colour sources · accepted (spec 0029)

`Group.color` remains the group's single artwork fill, with underprint layers
and outlines keeping their own single colours (ADR-0026, ADR-0027). Print
colours come from separate project slot assignments (ADR-0018). The
artwork's own SVG fills only **seed** a group's colour — regroup, split, a new
group — and are never exported, never rewritten in the stored SVG, and never a
second colour inside a group. There is therefore no separate "SVG colour
override": the group colour is it. Colour-editing improvements (bulk apply over
the selection, a palette derived from colours in use, pick-from-artwork, names,
replace everywhere) edit these existing fields and add no stored field and no
project version. A bulk outline-colour edit on part of an outline cluster offers
to extend to the rest of the cluster rather than silently creating or silently
resolving ADR-0027's disagreement refusal.

*Reason:* one 3MF object carries one `pindex`, and a group is one section and one
depth, so a second colour inside a group is a second body and therefore a second
group — the existing split commands already produce it. Keeping the SVG text
untouched keeps the original fills recoverable and avoids two places a colour
lives. A derived palette cannot go stale, and spec 0009's slot table is the
stored print palette, so storing another would be a third truth.

*Cost of reversing:* moderate for per-object colour (a body per object colour
inside a group, a new body-naming rule and a pocket-union change); low for every
editing feature, since none is stored.

**Amendment (2026-12-31).** With spec 0009's slots, `group.color` stopped being the
printed colour, so these edits changed a stored value and nothing else. A colour
edit now also chooses the print slot, and every swatch shows the slot's colour. The
stored colour still seeds a slot and an automatic name. No field was added, and
opening an older project changes neither its slots nor its colours.

**Build order (owner, 2026-12-16, `docs/open-questions.md` item 16).** Bulk apply
over the selection, the palette of colours in use, and keeping a chosen colour
through move and merge come first — the three that remove the most repeated work
and none of which needs a stored field: bulk apply and the palette edit
`group.color` / `underprint[].color` / `outline.color` where they already are, and
keep-through-move is ADR-0031's two assignments. Colour names, the artwork and
screen eyedroppers, replace everywhere and the artwork-colour notice follow. A
palette applied across a selection (one colour per group, in order) stays
deferred to spec 0009, because that is a colour-to-slot mapping and belongs with
the slot table.

## ADR-0031 — A move keeps the destination's colour and a merge keeps the first selected group's · accepted (spec 0029)

`moveObjects` no longer assigns `dominantColor` to the destination: the objects
move and the destination's `Group.color` is untouched. `mergeGroups` keeps
`chosen[0].color` — the first selected group, the group whose name the merge
keeps — instead of recomputing from the merged objects. `dominantColor` stays, and
seeds a colour only where a group did not exist before: `groupsFromSvg`,
`groupsByColor`, `One per object`, a new text group (`createGroup(textName(…),
objects, TEXT_COLOR)` in `src/core/workspace.ts`). The artwork colour of a group
stays reachable through **Use artwork colour** on the card, which takes the
dominant colour of the group's own objects: the one that shows the most area
(spec 0056; it was the one with the most shapes).

*Reason:* a colour is a decision the user made, and both commands were throwing
it away to re-derive something the artwork already said. Keeping it needs no
stored field: the alternative — keeping only hand-set colours — needs a
`userSetColor` flag on every group, a project version hop, a migration and a rule
for what a regroup does to the flag, to distinguish two colours that are already
distinguishable by the user. The owner's answer (2026-12-16,
`docs/open-questions.md` item 17) is the simple form.

*Cost of reversing:* low. Two assignments in `src/core/groups.ts` and their tests;
restoring `dominantColor` in both places restores today's behaviour exactly. The
accepted cost is the behaviour change ADR-0030 already named as a risk: dragging a
red object into a group no longer makes the group red, so the card must offer the
one-click way back.

## ADR-0032 — Renaming follows the colour for auto-named groups only · accepted (spec 0029)

When a group's fill changes, its name is rewritten to `colorName(newColor)`
**only if** the current name equals `colorName(oldColor)` — that is, the name is
still the one the app generated: a CSS-style name (`Red`, `Navy`) or
`Color #abcdef`. Any other name is the user's and is never touched. No flag is
stored; the test is a comparison against the derived auto name of the colour
being replaced, which `colorName` already produces at the creation sites that
name a group after a colour: `groupsByColor` and `groupsFromSvg`'s colour-named
groups. The other creation paths name a group from something else — the SVG's own
group name, the object's name, `Ungrouped`, `textName(params.text)` — so their
names never match a `colorName` and are never rewritten.

*Reason:* a name like `Red` that survives a change to `#00ff00` is a lie, and the
lie is the app's to fix, not the user's. A typed name (`Sign panel`, `Border`) is
the user's and must not be overwritten by a colour edit. Deriving "is this name
auto?" from the name itself costs no project field, no version hop and no
migration; a `nameIsAuto` flag would be a second truth for the same fact and would
have to be maintained by every rename path (owner, 2026-12-16,
`docs/open-questions.md` item 18).

*Cost of reversing:* low. One pure predicate beside `colorName` in
`src/core/groups.ts`, used by the fill-edit path. The one accepted loss is a group
the user deliberately renamed to `Red` while it was red: it is then
indistinguishable from an auto name and follows the colour. That is the price of
deriving the fact instead of storing it, and it is the smaller error than a dead
`Red`.

## ADR-0033 — No default group colour and no recent-colours list · accepted (spec 0029)

Neither is built. There is no stored default fill per face, no device-level default
in place of `TEXT_COLOR = '#000000'` for new text groups, and no recent-colours
list in the preferences document (ADR-0024). Spec 0029's palette of colours in use
— derived on every render from the colours the project already carries — and
replace-everywhere are the answer to "show me the colours I use" and "reuse that
one".

*Reason:* each option buys a convenience the app already provides a better version
of. A per-face default is a project-file field and a version hop for a value the
palette derives for free. A recent-colours list writes `localStorage` on every
pick, which spec 0021's write-on-deliberate-action rule refuses, and it is a
second list of colours beside the one the project already stores. A device default
for text groups replaces a black that is a deliberate choice — an unset group is
visibly unset — with a preference the user never asked to set. The owner's answer
(2026-12-16, `docs/open-questions.md` item 19) is to wait for a real job.

*Cost of reversing:* low and additive in every direction: a `defaultFill` on
`FaceWork` is a version hop with a seed from the current colour; a device default
is one preference field (ADR-0024 already accepts new fields); a recent list is
one array with a cap. Nothing built now blocks any of them.

## ADR-0034 — The 3D preview draws the model in its export colour, with no contrast floor yet · accepted (spec 0028)

The viewport's model surface is `getPreferences().sourceColor` — `setSourceColor`
recolours it in place and `setModel` reads the preference at build time — so
preview, result view and the exported `Model` body are one colour, and there is
no second swatch showing a colour the part is not drawn in. `SURFACE` survives
only as the fallback when the preference is missing. No contrast floor, no
luminance clamp, no automatic lightening: the face-pick highlight (`0xB8F200`) and
the white handles are drawn against whatever the user chose.

*Reason:* the app's standing rule is that preview and 3MF cannot drift
(`src/core/groups.ts`), and a grey preview of a black part is the same surprise
the owner reported from the slicer, one step earlier. A contrast floor is a real
cost — one more rule deciding a colour the file does not carry, so the preview
would show a shade the export does not — and it is only worth paying against a
real part that is hard to work with. The owner's answer (2026-12-16,
`docs/open-questions.md` item 13) is to follow now and add the floor if such a
part appears.

*Cost of reversing:* low, and additive. Adding the floor later is one function
over `sourceColor` feeding `setSourceColor`, with the export colour untouched; the
accepted interim cost is that a near-white or near-black part makes the highlight
and handles hard to see (spec 0028 risk, unconfirmed on a real part).

## ADR-0035 — Near colours warn through one shared RGB-distance helper · accepted (specs 0028, 0029, 0009)

One function — an RGB Euclidean distance over normalised hex, compared against
spec 0009's threshold of **32 of 441** — decides whether two body colours are "the
same" for every warning inlayr gives: spec 0028's source-versus-body notice at
export, spec 0029's shared-fill notices, and spec 0009's slot ambiguity warning.
Each caller decides its own wording and what it compares (source against every
body; slot against used slot); none of them re-implements the measure or the
constant. Equality alone is not a separate case: it is distance 0, so it is
covered by the same test and reports through the same string.

*Amended 2026-12-25 (spec 0045):* spec 0029's notices now compare the colours of
print slots, not of artwork. Sharing one slot is certain rather than likely, so it
has its own sentence; the distance applies to two different slots.

*Reason:* a colour-matching slicer clusters by nearness, not equality, so an exact
match test under-reports the failure the user actually hits — a dark-grey part and
a black inlay land on one spool without being equal. Two specs and three call
sites wanting that fact is exactly the case for one helper: a threshold written
twice drifts, and the drift is invisible until a print comes out single-coloured.
The owner's answer (2026-12-16, `docs/open-questions.md` item 14) is the shared
threshold rather than either spec owning a copy.

*Cost of reversing:* low. One pure function and one constant; returning to
exact-match is deleting the comparison at each call site. The accepted cost is the
noise: a user who deliberately prints black text on a black part sees the warning
on every export. It warns and never refuses, and the threshold is the same one
spec 0009 needs anyway.

## ADR-0036 — A loaded 3MF's own colour is offered after load and never written silently · proposed (spec 0028)

`parse3mf` already recovers each body's colour and the load path drops it. The
load path keeps recovering it and, when the file carried a colour, the status line
after a load offers **Use the model's colour** naming the hex; pressing it calls
the same preference write the Settings control does, one deliberate action. Doing
nothing loads the model as today: no preference write, no recolour. A file with no
colour at all (or the reader's white fallback, which is not evidence of a choice)
offers nothing.

*Reason:* the model's colour is a better guess at the spool than a fixed grey, but
it is the file's claim about a previous print, not this user's spool — writing it
silently would let an imported file change a device setting behind the user, and
spec 0021's invariant is a write only on a deliberate action. Offering it is one
click, is visible in the status line where the user is already looking after a
load, and costs no project field. The owner's answer (2026-12-16,
`docs/open-questions.md` item 15) is the offer.

*Cost of reversing:* low. One status-line action and the colour `parse3mf` already
returns; removing the action restores today's drop. The accepted cost is one more
thing to read after every 3MF load, which is why it appears only when the file
carried a real colour.

display (`docs/open-questions.md` item 6) changes the formatter only.

## ADR-0037 — Selection state is ranked, and each rank has its own line pattern

`selectedGroupIds` is not a set with one meaning. `[0]` is the **active** group,
whose X, Y, Rotation and Depth the Placement fields show, and the rest are **also
selected**: the extras ⇧-click adds and "From selection" merges. In Selected-groups
scope the handles surround all of them and move, turn and resize them together
(spec 0051); the active group is the one the numbers are read from.
Hover is a third, weaker state that never enters the array. The model draws all
three at once and states the rank by **line pattern and weight** (solid / dashed /
fine dotted), with the same three ranks restated on the group cards (filled disc /
hollow ring / plain) and in the picker (an "active" badge on the primary row and a
quieter "selected" badge on the other chosen ones). Colour is decorative: it stays
the brand accent for the two selection ranks and white for hover, and every layer
draws a dark halo so the pattern reads over a saturated group colour.

*Reason:* the owner could not tell what was selected. The cause was structural,
not cosmetic — only one outline was ever drawn, so hovering a second group erased
the mark on the active one, and a multi-selection had no representation on the
model at all. Pattern-first differentiation also survives greyscale, the commonest
colour-vision deficiencies, and a bright filament colour that happens to sit near
the accent. Adding `setSelection`/`activeOutlineDrawn`/`selectionOutlineIds` keeps
the ranks one piece of state read from `activeGroup()`, so the model, the cards and
the fields cannot disagree.

One rank is **primary**. The picker badges `activeGroup()`'s row "active" and every
other selected row "selected", because a menu that labelled all of them "active"
answered "what am I replacing?" with three different groups at once. The question
of whether the picker should split the labels (item 65) was put to the owner, who
answered that it should: one primary, the rest merely selected.

*Cost of reversing:* low. The ranks are two fields on `Viewport` and three
`GroupOutline` instances; a different visual language replaces the styles and the
CSS rules and leaves the state untouched. The picker's split is a single derived
set in `open()`, so collapsing it back to one label is one line.

## ADR-0038 — Markdown-for-agents is app-owned negotiation over the document's metadata plus pinned site text · accepted (spec 0031)

`wrangler.jsonc` routes `"/"` to the Worker (`assets.run_worker_first`), and
the Worker negotiates by Accept header: requests naming `text/markdown` get
a Markdown rendering built from the document's own head metadata (og title,
description, canonical, og image) via `@mixmark-io/domino`, followed by the
curated site text in `src/worker/site-text.ts` — the app's product/help copy
(About, Quick start, Key concepts, Supported inputs, Limitations, Saving your
work, Privacy), taken from the Welcome, Help and Privacy dialogs in
`src/app/template.ts` and pinned to them by a sync test. Every other request gets
the HTML asset response unchanged. Both variants carry `Vary: Accept`; the
Markdown carries `text/markdown; charset=utf-8` and `no-store`. No
Cloudflare paid Markdown for Agents / `content_converter` setting is involved
anywhere.

*Reason:* the paid Cloudflare service is off the table, and the document is a
single-page client whose body is an empty mount point — a DOM→Markdown
conversion of the served body yields an empty page, and metadata alone does
not give an agent the site's real content. The product copy exists in the app
(`src/app/template.ts`), so the Markdown re-renders exactly that, anchored by
tests so the two cannot drift; copy is never invented and developer docs are
never served. Scoping conversion to the one document route and to `text/html`
asset responses keeps assets, the JSON API and every other path on the free
asset router, so the feature's whole cost is the Worker invocation on `/`.

*Cost of reversing:* low-moderate. Deleting `"/"` from `run_worker_first`
restores pure asset serving; the two modules (`negotiate.ts`, `markdown.ts`)
and their tests come out clean. The accepted costs: one Worker invocation
per `/` request (billed, unlike asset-router requests which are free and
unlimited — on the free plan, exhausted Workers quota turns into 429s on
`/` instead of asset fallback), and the Markdown say what the metadata
says, no more — a richer rendering would need server-side content the app
does not have.

## ADR-0039 — Derive body identity from connected components for initial object-scoped inlay · accepted (spec 0032)

For initial object-scoped inlay, derive connected components from the imported
merged mesh and order them deterministically by minimum triangle index. The
picked triangle identifies its component; the scope is the face region
intersected with that component. Body identity itself adds no project field:
the same hash-checked model re-derives the same component order.

A closed, inward-facing shell is the wall of a sealed cavity, not a component of
its own: it belongs to the innermost outward-facing shell enclosing it. Treated
as a body, it would export as a solid plug and fill the cavity. Enclosing means
holding the material behind the whole wall. One sample point or a bounding box
is not enough: a separate part that touches or crosses the wall can pass both.

New faces default to **Clip to owning body**. Version 8 stores only the face's
`scope` choice (`owning-body` or `whole-source`); earlier faces open as
`whole-source` to preserve their print. Pocketed 3MF exports use one object
per source component, while raw export keeps the original merged source.

*Reason:* the owner chose derived components for the initial work
(`docs/open-questions.md` item 21), the per-face opt-out with backwards-compatible
migration (23), and separate pocketed source objects (25). This uses the merged
mesh without requiring import to preserve a separate body model.

*Cost of reversing:* preserving first-class imported identities is a separate
future roadmap enhancement, not part of spec 0032's initial scope. STL import
welds vertices by quantised position, so touching STL bodies can become one
component and cannot then be distinguished by this derived identity.

## ADR-0040 — Applying artwork and layout copies rather than links faces · accepted (spec 0033)

Applying artwork and layout to another face creates a copy, not a linked
instance. Source and destination remain independently editable: subsequent
edits to either face do not change the other. For each application, the maker
explicitly chooses plain copy, Mirror X or Mirror Y (question 26). The app
does not infer symmetry from the faces.

*Reason:* the owner chose independent copies (`docs/open-questions.md` item
22), consistent with spec 0014's copy model and without introducing shared
edit ownership or a persisted link.

*Cost of reversing:* linked instances would require a separate design for
shared state, editing semantics and project persistence; this decision does
not implement them.

## ADR-0041 — A misread text STL is refused on load, not re-read in saved projects · superseded by ADR-0043 (spec 0017)

The text STL reader misreads negative exponents and damaged numbers. Projects
and drafts embed the model bytes and name faces by triangle index, so correcting
the reader would change saved work without saying so. The reader stays as it is,
without a project format change; a newly loaded file that it would misread is
refused with a message that suggests a binary STL.

*Reason:* the owner's call for this release: no wrong size on a new job, and no
silent change to a saved one.

*Cost of reversing:* reading these files correctly needs the project to record
which reading it was made with, so saved work keeps the old one.

## ADR-0042 — Depth on a cylinder follows the curved surface · accepted (spec 0047)

On a cylinder, inlay depth is measured from the wall inward, at a right angle to
each facet, so the pocket floor is curved like the wall. Flat faces keep their
flat floor.

*Reason:* a flat floor under a round wall is deep in the middle and runs out at
the sides, so wide artwork would need a deep cut to keep any colour at its edges.
Following the wall gives every part of the artwork the same thickness of colour.

*Cost of reversing:* a flat floor would need a separate cutting path. Projects
store only that artwork follows its wall (ADR-0046), so saved work would be cut
differently and would need a notice.

## ADR-0043 — Models have one reading, and a saved project that was misread opens corrected · accepted (spec 0048)

Text STLs and mirrored 3MF objects are read as they are written, in new files and
in saved projects alike. A project or draft from before version 15 is compared
with the old reading once, when it opens. If the model changed, a notice says what
was wrong and which faces to check, and a face whose triangle can no longer be
found is left out by name, in a job with a new name. SVGs keep their reading,
because groups name shapes by index.

There is one exception, so that no project stops opening. If the corrected model
of a text STL cannot be used, the project keeps the model v0.2.0 made of it. The
file then records `model.reading: "v0.2.0"`, because its faces are numbered by
that reading. A new file is never read this way.

This supersedes ADR-0041 and reverses its second half: saved work with a misread
model does change, but never without saying so. A text STL with a damaged number
is still refused when it is new, and still opens in a saved project.

*Reason:* the old reading gave a part the wrong size or an empty pocket. Keeping
it for saved projects keeps the fault. The old reader stays for the exception
only, a few lines: text STLs can be odd in more ways than anyone can list, and two
reviews each found one that had stopped a project from opening.

*Cost of reversing:* a corrected version 15 file has no record of the old reading,
so going back would need one for every file and a new format version.

## ADR-0044 — A saved face keeps the rule it was picked with · accepted (spec 0004)

Clicking a flat face selects all of it, wherever the click lands. Faces saved before project version 16 were
grown from the clicked triangle and keep that rule, even when it stops at a patch of the face.

*Reason:* a project stores one triangle per face, not the area. Finding an old face again with the new rule
could move its zero point and enlarge the area its artwork is clipped to, on a print the maker has checked.

*Cost of reversing:* moving old faces to the whole face would need a notice on open, because the artwork can move.

## ADR-0045 — X and Y are measured from the middle of the face, and files keep the balance point · accepted (spec 0053)

The zero of a face is the middle of its width and height. It was the balance point of the face's area. Fit,
Centre and new artwork use the same middle. Project files go on storing positions from the balance point, and
the app converts them when a project opens and when it saves, so the project version does not change.

*Reason:* nobody can find a balance point by eye, and centring on it made Fit hang over the edge of an L shape.
Storing the new numbers would need a new version and a one-time conversion of every old file, and earlier builds
of the same version would read them in the wrong place.

*Cost of reversing:* none for files. The X and Y numbers people see would change again on lopsided faces.

## ADR-0046 — Following a round wall is a switch that starts off, and files keep the click · accepted (spec 0047)

Artwork on a round wall is cut straight in until the maker turns on **Follow the surface**. The project stores
the clicked triangle, the number of the rule that finds the wall, and the switch. It does not store the wall:
opening a project measures it again, and falls back to the straight cut with a notice when it is not found.

*Reason:* the straight cut is what existing projects were checked with. Measuring ends at a different moment on
each computer, so a switch that turned itself on would change artwork already on screen. One triangle per face
is how flat faces are saved too (ADR-0044).

*Cost of reversing:* turning it on for new artwork changes no file. Storing the area instead, as spec 0052
proposed, needs a new version. A better search needs a new rule number, with the old rule kept for saved work.
