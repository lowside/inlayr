/**
 * Artwork grouping and placement state.
 *
 * Deliberately UI-free: the app renders this state, tests drive it directly,
 * and export reads the same flattened result so preview and 3MF cannot drift.
 */

import type { Vec2 } from 'manifold-3d';
import type { Artwork, Bounds2 } from './svg-artwork.js';
import type { DepthForm } from './depth-form.js';
import { colorDistance } from './color.js';
import { visibleAreas } from './visible-area.js';

/**
 * One base-colour band stacked past a group's own extrusion depth (spec 0025).
 *
 * A layer is a colour volume with its own footprint, not a tint of the group's
 * colour: it exports as its own body with its own hex.
 */
export interface UnderLayer {
  slot?: number;
  /** Millimetres of material this layer occupies, past everything above it. */
  thickness: number;
  /** Hex, as `Group.color` is. */
  color: string;
  /** Free-text material name for the body and the future filament slot (spec 0009). */
  material?: string;
}

/** Base layers a group may carry: one or two, the owner's use case and the AMS budget. */
export const MAX_UNDERPRINT_LAYERS = 2;

/** The layer `+ Add layer` writes: two 0.2 mm passes of a 0.4 mm nozzle, in white. */
export const defaultUnderLayer = (): UnderLayer => ({ thickness: 0.4, color: '#ffffff', material: 'White base' });

/**
 * Which edges a cluster's outline band follows (spec 0026).
 *
 * `outer` grows the cluster's union outward, `inner` cuts the band out of its
 * rim, `both` does one of each and narrows the bodies by `width`.
 */
export type OutlineEdges = 'outer' | 'inner' | 'both';

/**
 * The outline band of the cluster a group belongs to (spec 0026).
 *
 * The band is one solid around the *cluster's* silhouette — the union of every
 * group section that touches or intersects this one — not around the group
 * alone. Members of a cluster whose card has an outline draw exactly one band,
 * owned by the first such member in group order.
 */
export interface Outline {
  slot?: number;
  /** Millimetres from the cluster's edge into the band, measured after clearance. */
  width: number;
  /** Hex, as `Group.color`; a band is a colour volume, so it is its own body. */
  color: string;
  /** Which edges the band follows. Default `outer`. */
  edges: OutlineEdges;
  /** Optional material name for the body and the future filament slot (spec 0009). */
  material?: string;
}

/** True when the outline asks for a band: absent, null or a zero width means off. */
export function hasOutline(outline: Outline | null | undefined): outline is Outline {
  return !!outline && Number.isFinite(outline.width) && outline.width > 0;
}

/** The outline a fresh toggle starts from: a 0.4 mm white rim, outside the edge. */
export const defaultOutline = (): Outline => ({ width: 0.4, color: '#ffffff', edges: 'outer' });

/**
 * One filament slot entry in the workspace slot table (spec 0009).
 * Index 0 is filament 1; `color` is what the slicer sees as the material colour.
 */
export interface FilamentSlot {
  color: string;  // '#rrggbb'
  name: string;   // e.g. 'PLA Black'; default `Filament N`
  /** The maker added or coloured it, so a colour change never takes it away. Not saved. */
  byMaker?: true;
}

export interface Group {
  id: string;
  name: string;
  color: string;
  /** Replaced, never mutated, once the group is drawn: the viewport's outline cache keys on the array. */
  objects: Artwork[];
  /**
   * Millimetres along the face normal, signed: positive extrudes outward from the
   * surface, negative carves inward as a pocket, zero excludes the group. The sign
   * is the direction, so the two can never disagree.
   */
  depth: number;
  /** Unset groups follow the device until the user chooses or edits a depth. */
  depthForm?: DepthForm;
  /** Optional printer-layer ruler in millimetres; absent uses device preferences. */
  layerHeight?: number;
  /** Derived from the sign of `depth`; kept in step so rows and geometry agree. */
  direction: 'inward' | 'outward';
  visible: boolean;
  /** Per-group override of the artwork's contour fill rule. */
  fillRule: 'evenodd' | 'nonzero';
  /** Where this group sits on the face plane; each group transforms on its own. */
  placement: Placement;
  /**
   * Clearance offset in millimetres applied to the 2D cross-section before
   * extrusion. Positive = loose (insert grows); negative = tight. Default 0.
   * Zero never calls offset(), so the mesh is byte-identical to pre-clearance.
   */
  clearance: number;
  /**
   * Base layers stacked past this group's own depth, nearest the insert first
   * (spec 0025). Empty means today's single body, and the geometry is
   * byte-identical to a group built before the field existed.
   */
  underprint: UnderLayer[];
  /**
   * Outline band settings for this group's cluster (spec 0026). `null` means no
   * band: geometry is then byte-identical to a build with no outline at all.
   */
  outline: Outline | null;
  /**
   * Follow the surface (spec 0047): on a face that is part of a round wall, inward
   * artwork goes around the wall instead of straight in. Off means the straight cut.
   */
  wrap: boolean;
  /** Assigned when attached to a project's one-based filament table. */
  slot?: number;
  /**
   * The signed depth from before this group was excluded (depth 0). Absent when
   * Include has never been turned off or no prior depth was known. Used by Include
   * restoration without substituting a default (spec 0042 §3, AC8).
   */
  restoredDepth?: number;
  /** The depth-entry form that was active when the group was excluded. */
  restoredForm?: DepthForm;
  /** Frozen separately so editing the ruler while excluded cannot change Include. */
  restoredLayerHeight?: number;
}

export interface Placement {
  /** Millimetres on the face plane. */
  x: number;
  y: number;
  /** Degrees, counter-clockwise around the face normal. */
  rotation: number;
  /** Millimetres per SVG unit along the artwork's own x axis. */
  scaleX: number;
  /** Millimetres per SVG unit along the artwork's own y axis. */
  scaleY: number;
}

export const defaultPlacement = (): Placement => ({ x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 });

export type Scale = Pick<Placement, 'scaleX' | 'scaleY'>;

/** Equal for scales a project file cannot tell apart: it stores six decimals. */
export const scaleKey = ({ scaleX, scaleY }: Scale): string => `${Math.round(scaleX * 1e6)} ${Math.round(scaleY * 1e6)}`;

let nextGroup = 1;

/** The direction a signed depth means: negative carves in, positive builds out. */
export function directionOf(depth: number): 'inward' | 'outward' {
  return depth < 0 ? 'inward' : 'outward';
}

export function createGroup(name: string, objects: Artwork[], color: string, savedId?: string): Group {
  // Reserve restored ids so a save/open/save is stable even after earlier groups were deleted.
  const number = savedId && /^group-\d{1,10}$/.test(savedId) ? Number(savedId.slice(6)) : nextGroup;
  nextGroup = Math.max(nextGroup, number + 1);
  return {
    id: `group-${number}`, name, color, objects, depth: -0.5, direction: 'inward',
    visible: true, fillRule: 'evenodd', placement: defaultPlacement(), clearance: 0, underprint: [],
    outline: null, wrap: false,
  };
}

/** The colour that shows the most area when the objects are drawn in order; the first drawn on a tie. */
export function dominantColor(objects: Artwork[]): string {
  let best = objects[0]?.color ?? '#ffffff', bestArea = 0;
  if (objects.every((object) => object.color === best)) return best;
  const shown = new Map<string, number>();
  visibleAreas(objects).forEach((area, i) => shown.set(objects[i].color, (shown.get(objects[i].color) ?? 0) + area));
  // The margin keeps rounding from deciding between equal areas.
  for (const [color, area] of shown) if (area > bestArea * (1 + 1e-6)) { best = color; bestArea = area; }
  return best;
}

/**
 * One group per `<g>` from the SVG, named groups first in document order, with
 * objects no group claims collected under "Ungrouped".
 */

/**
 * Even-odd fill spans of every ring along `axis`, sampled on rows across the
 * other axis at `v0 + (r + 0.5) * step`. Returns one flat [start, end, ...]
 * list per row; rings are filled one at a time, so overlapping rings union.
 */
function scanSpans(objects: Artwork[], axis: 0 | 1, v0: number, step: number, rows: number): number[][] {
  const spans: number[][] = Array.from({ length: rows }, () => []);
  const other = axis === 0 ? 1 : 0;
  const crossings: number[] = [];
  for (const object of objects) for (const ring of object.contours) {
    if (ring.length < 3) continue;
    let lo = Infinity, hi = -Infinity;
    for (const point of ring) { lo = Math.min(lo, point[other]); hi = Math.max(hi, point[other]); }
    const first = Math.max(0, Math.ceil((lo - v0) / step - 0.5));
    const last = Math.min(rows - 1, Math.floor((hi - v0) / step - 0.5));
    for (let r = first; r <= last; r++) {
      const v = v0 + (r + 0.5) * step;
      crossings.length = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j], b = ring[i];
        if ((a[other] <= v) !== (b[other] <= v)) {
          crossings.push(a[axis] + ((v - a[other]) * (b[axis] - a[axis])) / (b[other] - a[other]));
        }
      }
      crossings.sort((x, y) => x - y);
      for (let k = 0; k + 1 < crossings.length; k += 2) spans[r].push(crossings[k], crossings[k + 1]);
    }
  }
  return spans;
}

/**
 * Translation along one axis that best lines a layer up with the artwork.
 *
 * Bounding boxes cannot do this: a layer holds only its own colour, so its box is
 * narrower and off-centre by a different amount than the others. Nor can matching
 * points, because each layer is traced separately and shares no path data with
 * the artwork. What the layers do share is filled area, so the right shift is the
 * one that puts the most of the layer's fill on the artwork's fill.
 *
 * Both are scanned on rows `step` units apart across the other axis. Along the
 * shift axis the artwork is kept at one-unit columns as per-row prefix counts, so
 * each candidate shift scores exactly in one pass over the layer's spans, and
 * every integer shift that makes the two overlap is tried.
 */
function bestShift(reference: Artwork[], layer: Artwork[], axis: 0 | 1): number {
  const step = 4;
  const other = axis === 0 ? 1 : 0;
  const target = artworkBounds(reference), source = artworkBounds(layer);
  const u0 = Math.floor(target.min[axis]);
  const width = Math.ceil(target.max[axis]) - u0 + 1;
  const v0 = target.min[other];
  const rows = Math.max(1, Math.ceil((target.max[other] - v0) / step));
  // Columns are unit cells whose centres sit at u0 + c + 0.5.
  const column = (u: number) => Math.min(width, Math.max(0, Math.ceil(u - u0 - 0.5)));
  const stride = width + 1;
  const prefix = new Int32Array(rows * stride);
  const filled = new Uint8Array(width);
  const referenceSpans = scanSpans(reference, axis, v0, step, rows);
  for (let r = 0; r < rows; r++) {
    filled.fill(0);
    const spans = referenceSpans[r];
    for (let k = 0; k < spans.length; k += 2) filled.fill(1, column(spans[k]), column(spans[k + 1]));
    const base = r * stride;
    for (let c = 0; c < width; c++) prefix[base + c + 1] = prefix[base + c] + filled[c];
  }
  const layerSpans = scanSpans(layer, axis, v0, step, rows);
  const low = Math.floor(target.min[axis] - source.max[axis]);
  const high = Math.ceil(target.max[axis] - source.min[axis]);
  let best = 0, bestScore = 0;
  for (let shift = low; shift <= high; shift++) {
    let score = 0;
    for (let r = 0; r < rows; r++) {
      const spans = layerSpans[r];
      const base = r * stride;
      for (let k = 0; k < spans.length; k += 2) {
        score += prefix[base + column(spans[k + 1] + shift)] - prefix[base + column(spans[k] + shift)];
      }
    }
    if (score > bestScore) { bestScore = score; best = shift; }
  }
  return best;
}

/**
 * Axis along which off-canvas copies are laid out.
 *
 * Compares how far the copies spread against the artwork's own size on each axis;
 * a row of duplicates spreads many artwork-widths sideways but stays within one
 * artwork-height vertically.
 */
function layoutAxis(artwork: Artwork[], copies: Group[]): 0 | 1 {
  if (!copies.length) return 0;
  const reference = artworkBounds(artwork);
  const sizes = [reference.max[0] - reference.min[0], reference.max[1] - reference.min[1]];
  let bestAxis: 0 | 1 = 0, bestRatio = -Infinity;
  for (const axis of [0, 1] as const) {
    const centres = copies.map((group) => { const b = artworkBounds(group.objects); return (b.min[axis] + b.max[axis]) / 2; });
    const spread = Math.max(...centres) - Math.min(...centres);
    const ratio = sizes[axis] > 0 ? spread / sizes[axis] : spread;
    if (ratio > bestRatio) { bestRatio = ratio; bestAxis = axis; }
  }
  return bestAxis;
}

/** Moves an object's contours and bounds in place. */
function translateObjects(objects: Artwork[], dx: number, dy: number): void {
  for (const object of objects) {
    for (const ring of object.contours) for (const point of ring) { point[0] += dx; point[1] += dy; }
    object.bounds.min[0] += dx; object.bounds.min[1] += dy;
    object.bounds.max[0] += dx; object.bounds.max[1] += dy;
  }
}

/**
 * Puts a group drawn entirely before another ahead of it. Groups that interleave in the
 * drawing keep their list order. Bodies export in this order, and a slicer prints the
 * later of two that overlap (spec 0009). `objects` is the face's artwork as drawn.
 */
export function inDrawingOrder(groups: Group[], objects: Artwork[]): Group[] {
  const drawn = new Map(objects.map((object, i) => [object, i]));
  const waiting = groups.map((group) => {
    const at = group.objects.map((object) => drawn.get(object)!).sort((a, b) => a - b);
    return { group, first: at[0] ?? 0, last: at.at(-1) ?? Infinity };
  });
  const ordered: Group[] = [];
  while (waiting.length) {
    const end = waiting.reduce((least, { last }) => Math.min(least, last), Infinity);
    ordered.push(waiting.splice(waiting.findIndex(({ first }) => first <= end), 1)[0].group);
  }
  return ordered;
}

export function groupsFromSvg(objects: Artwork[], order: string[], offCanvas: string[] = [], canvas?: Bounds2 | null): Group[] {
  const byName = new Map<string, Artwork[]>();
  for (const object of objects) {
    if (!object.group) continue;
    const list = byName.get(object.group);
    if (list) list.push(object); else byName.set(object.group, [object]);
  }
  const groups: Group[] = [];
  const claimed = new Set<Artwork>();
  for (const name of order) {
    const members = byName.get(name);
    if (!members?.length) continue;
    for (const object of members) claimed.add(object);
    groups.push(createGroup(name, members, dominantColor(members)));
  }
  for (const [name, members] of byName) {
    if (order.includes(name)) continue;
    for (const object of members) claimed.add(object);
    groups.push(createGroup(name, members, dominantColor(members)));
  }
  const loose = objects.filter((object) => !claimed.has(object));
  if (loose.length) groups.push(createGroup('Ungrouped', loose, dominantColor(loose)));
  // Files from drawing apps often keep per-colour copies parked beside the
  // artboard. Those copies are the pieces that compose the artwork, so align each
  // one back onto the artwork it belongs to.
  const reference = groups.filter((group) => !offCanvas.includes(group.name) && group.objects.length);
  if (canvas && reference.length) {
    const artwork = reference.flatMap((entry) => entry.objects);
    const laidOut = groups.filter((group) => offCanvas.includes(group.name) && group.objects.length);
    const axis = layoutAxis(artwork, laidOut);
    for (const group of laidOut) {
      // Only the axis along which the copies are spread may move; the other one
      // already matches the artwork and shifting it would offset the layer.
      const shift = bestShift(artwork, group.objects, axis);
      translateObjects(group.objects, axis === 0 ? shift : 0, axis === 1 ? shift : 0);
    }
  }
  for (const group of groups) {
    if (offCanvas.includes(group.name) && !(canvas && reference.length)) group.visible = false;
  }
  return inDrawingOrder(groups, objects);
}

/** Groups objects by fill colour, leaving objects of single-colour groups alone. */
export function groupsByColor(objects: Artwork[], hidden: Artwork[] = []): Group[] {
  const byColor = new Map<string, Artwork[]>();
  for (const object of objects) {
    const list = byColor.get(object.color);
    if (list) list.push(object); else byColor.set(object.color, [object]);
  }
  return [...byColor].map(([color, members]) => {
    const group = createGroup(colorName(color), members, color);
    group.visible = !members.every((member) => hidden.includes(member));
    return group;
  });
}

const COLOR_NAMES: Record<string, string> = {
  '#000000': 'Black', '#ffffff': 'White', '#ff0000': 'Red', '#00ff00': 'Lime',
  '#0000ff': 'Blue', '#ffff00': 'Yellow', '#00ffff': 'Cyan', '#ff00ff': 'Magenta',
  '#808080': 'Gray', '#c0c0c0': 'Silver', '#800000': 'Maroon', '#808000': 'Olive',
  '#008000': 'Green', '#000080': 'Navy', '#800080': 'Purple', '#008080': 'Teal',
  '#ffa500': 'Orange', '#ffc0cb': 'Pink', '#a52a2a': 'Brown',
};

/**
 * Regroups without resizing (spec 0034): a group holds one scale, so `build` runs
 * once per distinct previous scale and its groups keep it.
 */
export function regroupKeepingScale(
  objects: Artwork[], previous: { objects: Artwork[]; placement: Scale }[], build: (objects: Artwork[]) => Group[],
): Group[] {
  const placements = new Map<Artwork, Scale>();
  for (const group of previous) for (const object of group.objects) placements.set(object, group.placement);
  const buckets = new Map<string, Scale & { objects: Artwork[] }>();
  for (const object of objects) {
    const { scaleX, scaleY } = placements.get(object) ?? defaultPlacement();
    const key = scaleKey({ scaleX, scaleY });
    const bucket = buckets.get(key);
    if (bucket) bucket.objects.push(object);
    else buckets.set(key, { scaleX, scaleY, objects: [object] });
  }
  return [...buckets.values()].flatMap(({ scaleX, scaleY, objects: members }) =>
    build(members).map((group) => ({ ...group, placement: { ...group.placement, scaleX, scaleY } })));
}

/** Human-readable name for a hex fill; unknown colours become `Color #abcdef`. */
export function colorName(color: string): string {
  return COLOR_NAMES[color.toLowerCase()] ?? `Color ${color.toLowerCase()}`;
}

// Display hints only. Keep the original auto names stable for saved projects.
const FILAMENT_NAMES = Object.entries({
  ...COLOR_NAMES, '#ffd700': 'Gold', '#b87333': 'Copper', '#cd7f32': 'Bronze',
  '#f5f5dc': 'Beige', '#fffff0': 'Ivory', '#36454f': 'Charcoal', '#ff7f50': 'Coral',
  '#40e0d0': 'Turquoise', '#663399': 'Violet', '#228b22': 'Forest green',
});

export function nearestColorName(color: string): string {
  let nearest = '', best = Infinity;
  for (const [hex, name] of FILAMENT_NAMES) {
    const distance = colorDistance(color, hex);
    if (!distance) return name;
    if (distance < best) { best = distance; nearest = name; }
  }
  return `≈ ${nearest}`;
}

/** Moves objects from their current groups into `target`, dropping emptied groups. */
export function moveObjects(groups: Group[], target: Group, moving: Artwork[]): Group[] {
  const movingSet = new Set(moving);
  const next = groups.map((group) => ({ ...group, objects: group.objects.filter((object) => !movingSet.has(object)) }));
  const destination = next.find((group) => group.id === target.id)!;
  destination.objects = [...destination.objects, ...moving];
  return next.filter((group) => group.objects.length > 0);
}

/** Merges the selected groups into one, in first-selected order. */
export function mergeGroups(groups: Group[], selected: string[], name: string): Group[] {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const chosen: Group[] = [];
  for (const id of selected) {
    const group = byId.get(id);
    if (group) { chosen.push(group); byId.delete(id); }
  }
  if (chosen.length < 2) return groups;
  // One group per scale, so no SVG is resized (spec 0034). Layers are edited in
  // place, so every part after the first needs its own.
  const parts = regroupKeepingScale(chosen.flatMap((group) => group.objects), chosen,
    (objects) => [{ ...chosen[0], name, objects }]);
  return [...parts.map((part, i) => i === 0 ? part : {
    ...part, id: `group-${nextGroup++}`, underprint: part.underprint.map((layer) => ({ ...layer })),
    outline: part.outline && { ...part.outline },
  }), ...byId.values()];
}

export function deleteGroup(groups: Group[], id: string): Group[] {
  return groups.filter((group) => group.id !== id);
}

/** True when a group is asked to follow a round wall; raised artwork cannot. */
export function wraps(group: Group): boolean {
  return group.wrap && directionOf(group.depth) === 'inward';
}

/** True when a group contributes a body: visible and a depth that is not zero. */
export function exportsGroup(group: Group): boolean {
  return group.visible && Number.isFinite(group.depth) && group.depth !== 0;
}

/** Objects whose group is hidden or zero-depth, which export will skip. */
export function excludedObjects(groups: Group[]): { group: Group; objects: Artwork[] }[] {
  return groups.filter((group) => !exportsGroup(group)).map((group) => ({ group, objects: group.objects }));
}

/** Applies placement (SVG y-down space) to one contour. */
export function placeContour(contour: Vec2[], placement: Placement): Vec2[] {
  const angle = (placement.rotation * Math.PI) / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const { x, y, scaleX, scaleY } = placement;
  return contour.map(([px, py]) => [x + scaleX * px * cos - scaleY * py * sin, y + scaleX * px * sin + scaleY * py * cos]);
}

/** One colour volume a group exports: the insert, then each underprint layer. */
export interface Band {
  /** 0 for the insert, then 1.. for underprint layers, nearest the insert first. */
  layer: number;
  /** Distance from the face plane to this band's near end, in millimetres. */
  offset: number;
  /** Band length along the group's direction, in millimetres. */
  length: number;
  color: string;
}

/**
 * The bands a group is made of, nearest the face first: the insert at its own
 * depth, then each underprint layer stacked past it in the same direction.
 *
 * `offset` is what makes the stack a stack: every band's start sits where the
 * band above it ends, so adjacent bands share a face exactly and never overlap.
 */
export function bandsOf(group: Group): Band[] {
  const depth = Math.abs(group.depth);
  const bands: Band[] = [{ layer: 0, offset: 0, length: depth, color: group.color }];
  let offset = depth;
  for (const [index, layer] of (group.underprint ?? []).entries()) {
    bands.push({ layer: index + 1, offset, length: layer.thickness, color: layer.color });
    offset += layer.thickness;
  }
  return bands;
}

/** Stable id for one band's geometry: unique per group, and stable across frames. */
export const bandShapeId = (groupId: string, layer: number): string =>
  layer === 0 ? groupId : `${groupId}:base-${layer}`;

/** `|depth| + Σ thickness`: how far a group reaches past the face, in millimetres. */
export function stackDepth(group: Group): number {
  return (group.underprint ?? []).reduce((total, layer) => total + layer.thickness, Math.abs(group.depth));
}

export interface ExportGroup {
  /** Unique per body within a face: the insert, then one per underprint layer. */
  id: string;
  name: string;
  color: string;
  contours: Vec2[][];
  regions: Vec2[][][];
  fillRule: 'evenodd' | 'nonzero';
  direction: 'inward' | 'outward';
  /** This band's length, always positive; the sign lives on `direction`. */
  depth: number;
  clearance: number;
  /** Distance from the face plane to this band's near end, in millimetres. */
  offset: number;
  /** 0 for the insert, then 1.. for underprint layers. */
  layer: number;
  group: Group;
  /**
   * True for a cluster outline band (spec 0026), which is its own body and colour;
   * its id is `<group id>:outline`, after the cluster's earliest group.
   */
  outlineBand: boolean;
  /** Final section from the outline planner; skips the fill rule and clearance. */
  prepared?: Vec2[][];
}

export function flattenGroups(groups: Group[], shared: Placement = defaultPlacement()): ExportGroup[] {
  const flat: ExportGroup[] = [];
  for (const group of groups) {
    if (!exportsGroup(group)) continue;
    const placement = effectivePlacement(group.placement, shared);
    const contours: Vec2[][] = [];
    const regions: Vec2[][][] = [];
    for (const object of group.objects) {
      for (const region of object.regions) {
        const placed = region.map((contour) => placeContour(contour, placement));
        contours.push(...placed);
        regions.push(placed);
      }
    }
    // Geometry takes a positive distance plus a direction; the sign is translated
    // here, once, so every caller cannot interpret a negative depth differently.
    const direction = directionOf(group.depth);
    // Bands share the group's section and placement; only their offset and length
    // differ, so a layer can never drift from the insert it sits under.
    for (const band of bandsOf(group)) {
      flat.push({
        id: bandShapeId(group.id, band.layer), name: group.name, color: band.color, contours, regions,
        fillRule: group.fillRule, direction, depth: band.length, clearance: group.clearance,
        offset: band.offset, layer: band.layer, group, outlineBand: false,
      });
    }
  }
  return flat;
}

/**
 * Layers the shared placement over a group's own placement.
 *
 * Every drag with scope "all groups" edits the shared placement, so groups keep
 * their relative layout and a single group can still be nudged on its own.
 */
export function effectivePlacement(placement: Placement, shared: Placement): Placement {
  const radians = (shared.rotation * Math.PI) / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  return {
    x: shared.x + shared.scaleX * placement.x * cos - shared.scaleY * placement.y * sin,
    y: shared.y + shared.scaleX * placement.x * sin + shared.scaleY * placement.y * cos,
    rotation: placement.rotation + shared.rotation,
    scaleX: placement.scaleX * shared.scaleX,
    scaleY: placement.scaleY * shared.scaleY,
  };
}

/**
 * Face-plane millimetres expressed in the units of one placement layer.
 *
 * The two layers do not share units: the shared placement's x/y are face
 * millimetres, while a group's own x/y are shared-local units (the shared layer
 * scales and rotates them). Every conversion between the two goes through here,
 * so a drag cannot move the artwork 1/scale times as far as the pointer.
 *
 * Undo rotation first, then divide each local axis by its signed scale. Averaging
 * the scales would lose the reflection and collapse to zero for a mirrored fit.
 */
export function toLayerUnits(shared: Placement, layer: 'shared' | 'group', du: number, dv: number): [number, number] {
  if (layer === 'shared') return [du, dv];
  const radians = (-shared.rotation * Math.PI) / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  return [(du * cos - dv * sin) / shared.scaleX, (du * sin + dv * cos) / shared.scaleY];
}

/**
 * The group placement that lands at `absolute` once `shared` is layered over it,
 * so a group keeps its spot on the face while the shared layer changes.
 *
 * A placement is a point plus its own rotation and scale, so all three carry
 * through the conversion; `toLayerUnits` is the translation part on its own.
 */
export function relativePlacement(absolute: Placement, shared: Placement): Placement {
  const [x, y] = toLayerUnits(shared, 'group', absolute.x - shared.x, absolute.y - shared.y);
  return {
    x,
    y,
    rotation: absolute.rotation - shared.rotation,
    scaleX: absolute.scaleX / shared.scaleX,
    scaleY: absolute.scaleY / shared.scaleY,
  };
}

/** Untransformed bounds of a group's objects, used to place its transform handles. */
export function localBounds(group: Group): { min: Vec2; max: Vec2 } {
  const min: Vec2 = [Infinity, Infinity], max: Vec2 = [-Infinity, -Infinity];
  for (const object of group.objects) {
    if (object.bounds.min[0] < min[0]) min[0] = object.bounds.min[0];
    if (object.bounds.min[1] < min[1]) min[1] = object.bounds.min[1];
    if (object.bounds.max[0] > max[0]) max[0] = object.bounds.max[0];
    if (object.bounds.max[1] > max[1]) max[1] = object.bounds.max[1];
  }
  return { min, max };
}

/**
 * Scale that fits the given objects inside a face extent (millimetres).
 *
 * Keeps the artwork centred and a little inside the face, so a new SVG lands at
 * a workable size instead of at SVG user units (often hundreds of millimetres).
 * Pass only the visible objects: hidden, off-canvas duplicates would otherwise
 * shrink the artwork that does render.
 */
export function fitScale(objects: Artwork[], faceExtent: number): number {
  const { min, max } = artworkBounds(objects);
  const width = max[0] - min[0], height = max[1] - min[1];
  const widest = Math.max(width, height);
  if (!(widest > 0) || !Number.isFinite(widest) || !(faceExtent > 0)) return 1;
  return (faceExtent * 0.9) / widest;
}

/**
 * Scale that fits the given objects inside a rectangle, keeping a margin.
 *
 * `fitScale` measures the face as a radius, which suits artwork whose aspect
 * ratio is close to the face's own; a wide drawing on a wide face is instead
 * limited by the short side and lands at a fraction of its width. Passing the
 * face's real extents fits each axis on its own terms.
 */
export function fitScaleInBox(
  objects: Pick<Artwork, 'bounds'>[],
  box: { width: number; height: number },
  margin = 0.9,
): number {
  const { min, max } = artworkBounds(objects);
  const width = max[0] - min[0], height = max[1] - min[1];
  const scale = Math.min(
    width > 0 ? (box.width * margin) / width : Infinity,
    height > 0 ? (box.height * margin) / height : Infinity,
  );
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/** Bounds of a set of contours, which is how a face's extents are measured. */
export function contoursBounds(contours: Vec2[][]): { min: Vec2; max: Vec2 } {
  const min: Vec2 = [Infinity, Infinity], max: Vec2 = [-Infinity, -Infinity];
  for (const ring of contours) {
    for (const [x, y] of ring) {
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
    }
  }
  return { min, max };
}

/** Radius of the selected face's contour extremes, in face-plane millimetres. */
export function faceExtent(contours: Vec2[][]): number {
  let extent = 0;
  for (const ring of contours) {
    for (const [x, y] of ring) extent = Math.max(extent, Math.abs(x), Math.abs(y));
  }
  return extent;
}

/** Bounds of every placed group, for one set of handles around the whole artwork. */
export function placedBounds(groups: Group[], shared: Placement = defaultPlacement()): { min: Vec2; max: Vec2 } {
  const min: Vec2 = [Infinity, Infinity], max: Vec2 = [-Infinity, -Infinity];
  for (const group of groups) {
    const placement = effectivePlacement(group.placement, shared);
    for (const object of group.objects) {
      for (const [x, y] of [object.bounds.min, object.bounds.max, [object.bounds.min[0], object.bounds.max[1]], [object.bounds.max[0], object.bounds.min[1]]]) {
        const [px, py] = placeContour([[x, y]], placement)[0];
        if (px < min[0]) min[0] = px;
        if (py < min[1]) min[1] = py;
        if (px > max[0]) max[0] = px;
        if (py > max[1]) max[1] = py;
      }
    }
  }
  return { min, max };
}

/** Union bounds of all objects, for framing the camera and the preview grid. */
export function artworkBounds(objects: Pick<Artwork, 'bounds'>[]): { min: Vec2; max: Vec2 } {
  const min: Vec2 = [Infinity, Infinity], max: Vec2 = [-Infinity, -Infinity];
  for (const object of objects) {
    if (object.bounds.min[0] < min[0]) min[0] = object.bounds.min[0];
    if (object.bounds.min[1] < min[1]) min[1] = object.bounds.min[1];
    if (object.bounds.max[0] > max[0]) max[0] = object.bounds.max[0];
    if (object.bounds.max[1] > max[1]) max[1] = object.bounds.max[1];
  }
  return { min, max };
}

/**
 * Centres object coordinates on the artwork box, so placements start centred.
 *
 * `reference` bounds decide the centre and default to all of `objects`. Pass the
 * visible subset so hidden, off-canvas duplicates do not pull the artwork aside.
 */
export function centerArtwork(objects: Artwork[], reference: Artwork[] = objects): Vec2 {
  const { min, max } = artworkBounds(reference);
  if (!Number.isFinite(min[0])) return [0, 0];
  const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2;
  for (const object of objects) {
    for (const ring of object.contours) for (const point of ring) { point[0] -= cx; point[1] -= cy; }
    object.bounds.min[0] -= cx; object.bounds.min[1] -= cy;
    object.bounds.max[0] -= cx; object.bounds.max[1] -= cy;
  }
  return [cx, cy];
}

/**
 * Nonzero winding number of `contours` at `(u, v)`.
 *
 * Crossing direction matters here, which is what makes `nonzero` usable with the
 * opposite-wound holes SVG can produce.
 */
function windingNumber(contours: Vec2[][], u: number, v: number): number {
  let winding = 0;
  for (const contour of contours) {
    for (let i = 0, j = contour.length - 1; i < contour.length; j = i++) {
      const [xi, yi] = contour[i]!;
      const [xj, yj] = contour[j]!;
      if (yi <= v) {
        if (yj > v && (xj - xi) * (v - yi) - (u - xi) * (yj - yi) > 0) winding++;
      } else if (yj <= v && (xj - xi) * (v - yi) - (u - xi) * (yj - yi) < 0) winding--;
    }
  }
  return winding;
}

/** Even-odd crossing parity of `contours` at `(u, v)`. */
export function insideEvenOdd(contours: Vec2[][], u: number, v: number): boolean {
  let inside = false;
  for (const contour of contours) {
    for (let i = 0, j = contour.length - 1; i < contour.length; j = i++) {
      const [xi, yi] = contour[i]!;
      const [xj, yj] = contour[j]!;
      if ((yi > v) !== (yj > v) && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/**
 * Whether a point is inside one region under its fill rule.
 *
 * Strok-ed artwork needs no special case: `strokeOutlines` emits the closed band of
 * the stroke, so a stroke is an ordinary polygon region whether it is extruded as a
 * silhouette or as its outline.
 */
function regionContains(
  region: Vec2[][], fillRule: 'evenodd' | 'nonzero', u: number, v: number,
): boolean {
  return fillRule === 'nonzero' ? windingNumber(region, u, v) !== 0 : insideEvenOdd(region, u, v);
}

interface Box2 { min: Vec2; max: Vec2 }

function contourBox(contours: Vec2[][]): Box2 | null {
  if (!contours.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const contour of contours) for (const [x, y] of contour) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return Number.isFinite(minX) ? { min: [minX, minY], max: [maxX, maxY] } : null;
}

const insideBox = (box: Box2, u: number, v: number): boolean =>
  u >= box.min[0] && u <= box.max[0] && v >= box.min[1] && v <= box.max[1];

/**
 * Snapshot of a face's authoring layout: the shared placement and per-group
 * configuration that determines where artwork sits and how it exports. Object
 * identity and colour are not included; those are the face's own business.
 *
 * Used as the clipboard payload for copy / paste / paste+mirror (spec 0014).
 */
export interface FaceLayoutGroup extends Pick<Group, 'depthForm' | 'layerHeight' | 'restoredDepth' | 'restoredForm' | 'restoredLayerHeight'> {
  name: string;
  placement: Placement;
  /** Signed mm; the sign is the direction. */
  depth: number;
  clearance: number;
  visible: boolean;
  fillRule: 'evenodd' | 'nonzero';
}

export interface FaceLayout {
  shared: Placement;
  groups: FaceLayoutGroup[];
}

/**
 * Reflects a placement about one face-plane axis (spec 0014).
 *
 * Mirror-X (reflect about the Y axis, flipping left↔right):
 *   x → −x, rotation → −rotation, scaleX → −scaleX; y and scaleY unchanged.
 * Mirror-Y (reflect about the X axis, flipping top↔bottom):
 *   y → −y, rotation → −rotation, scaleY → −scaleY; x and scaleX unchanged.
 *
 * The derivation is in spec 0014. Negative scaleX/Y are intentional: `placeContour`
 * multiplies by scaleX directly, so a negative value flips the artwork on that axis.
 */
export function mirrorPlacement(p: Placement, axis: 'x' | 'y'): Placement {
  if (axis === 'x') {
    return { x: -p.x, y: p.y, rotation: -p.rotation, scaleX: -p.scaleX, scaleY: p.scaleY };
  }
  return { x: p.x, y: -p.y, rotation: -p.rotation, scaleX: p.scaleX, scaleY: -p.scaleY };
}

/**
 * A group's own placement for a face whose shared placement is mirrored.
 *
 * The shared layer flips the group's position and scales, but the two layers'
 * angles add up, so the group's own angle has to be reversed here (spec 0014).
 */
export function placementUnderMirror(p: Placement): Placement {
  return p.rotation ? { ...p, rotation: -p.rotation } : { ...p };
}

/**
 * Captures the authoring layout of a face as a clipboard-ready snapshot.
 *
 * Pure: no side-effects.
 */
export function copyFaceLayout(face: { groups: Group[]; shared: Placement }): FaceLayout {
  return {
    shared: { ...face.shared },
    groups: face.groups.map((group) => ({
      name: group.name,
      placement: { ...group.placement },
      depth: group.depth, depthForm: group.depthForm, layerHeight: group.layerHeight,
      restoredDepth: group.restoredDepth, restoredForm: group.restoredForm, restoredLayerHeight: group.restoredLayerHeight,
      clearance: group.clearance,
      visible: group.visible,
      fillRule: group.fillRule,
    })),
  };
}

/**
 * Applies a captured layout onto a target face, matching groups by name unless
 * `match` picks the entry; the app pastes through `pasteLayout`, which does.
 *
 * - `target.shared` receives `layout.shared`, then mirrored when `mirror` is set.
 * - Each group in `target.groups` whose name appears in `layout.groups` receives
 *   that group's placement, depth, clearance, visible and fillRule. Its own angle
 *   is reversed when `mirror` is set.
 * - Groups on the target with no name match keep their current placement unchanged.
 * - Groups in the layout not found on the target are silently ignored.
 *
 * Returns how many target groups were matched.
 */
export function pasteFaceLayout(
  target: { groups: Group[]; shared: Placement },
  layout: FaceLayout,
  mirror?: 'x' | 'y',
  match = (group: Group): FaceLayoutGroup | undefined => layout.groups.find((entry) => entry.name === group.name),
): number {
  target.shared = mirror ? mirrorPlacement(layout.shared, mirror) : { ...layout.shared };
  let matched = 0;
  for (const group of target.groups) {
    const source = match(group);
    if (!source) continue;
    group.placement = mirror ? placementUnderMirror(source.placement) : { ...source.placement };
    group.depth = source.depth;
    group.depthForm = source.depthForm;
    group.layerHeight = source.layerHeight;
    group.restoredDepth = source.restoredDepth;
    group.restoredForm = source.restoredForm;
    group.restoredLayerHeight = source.restoredLayerHeight;
    group.direction = directionOf(source.depth);
    group.clearance = source.clearance;
    group.visible = source.visible;
    group.fillRule = source.fillRule;
    matched++;
  }
  return matched;
}

/**
 * Ids of the groups whose artwork contains a face-plane point, topmost first.
 *
 * This is the single answer to "what is under the pointer": hover, click selection,
 * the picker's row order and the press-to-drag test all call it, so they cannot
 * disagree (ADR-0020). Topmost is last in the array, the SVG paint order, so the
 * group drawn over the others comes first.
 *
 * Costs one point-in-polygon per object that passes its bounding box, and no
 * manifold call, so it is safe on every pointer move.
 */
export function groupsAt(
  groups: Group[], shared: Placement, u: number, v: number,
): string[] {
  const hits: string[] = [];
  for (let index = groups.length - 1; index >= 0; index--) {
    const group = groups[index]!;
    if (objectAt(group, shared, u, v)) hits.push(group.id);
  }
  return hits;
}

/** Same hit as group selection, stopping at the first painted object under the pointer. */
export function artworkAt(groups: Group[], shared: Placement, u: number, v: number): Artwork | null {
  for (let index = groups.length - 1; index >= 0; index--) {
    const object = objectAt(groups[index], shared, u, v);
    if (object) return object;
  }
  return null;
}

function objectAt(group: Group, shared: Placement, u: number, v: number): Artwork | null {
  if (!exportsGroup(group)) return null;
  const placement = effectivePlacement(group.placement, shared);
  for (let i = group.objects.length - 1; i >= 0; i--) {
    const object = group.objects[i];
    for (const region of object.regions ?? [object.contours]) {
      const placed = region.map((contour) => placeContour(contour, placement));
      const box = contourBox(placed);
      if (box && insideBox(box, u, v) && regionContains(placed, group.fillRule, u, v)) return object;
    }
  }
  return null;
}
