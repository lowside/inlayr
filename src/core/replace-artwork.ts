/**
 * Swap one SVG on a face for a new version of it and keep what was set up
 * (spec 0050). The new drawing takes the old one's slot in the artwork list;
 * nothing else on the face moves.
 */

import {
  artworkBounds, colorName, contoursBounds, createGroup, defaultPlacement, dominantColor, effectivePlacement, exportsGroup,
  faceExtent, fitScale,
  fitScaleInBox, groupsByColor, inDrawingOrder, insideEvenOdd, placeContour, relativePlacement,
} from './groups.js';
import type { FilamentSlot, Group, Placement } from './groups.js';
import { assignSlots, heldSlots, paintColor, printEach } from './filaments.js';
import { splitCovered } from './fill-groups.js';
import type { Unsplit } from './fill-groups.js';
import { newReading } from './svg-artwork.js';
import type { Artwork, ParseOptions, ParsedArtwork } from './svg-artwork.js';
import { readDrawing, restateForFirst, withoutObjects } from './workspace.js';
import type { FaceArtwork, FaceWork, ReadDrawing, Workspace } from './workspace.js';
import type { Vec2 } from 'manifold-3d';

/** How the new drawing was placed: lined up page on page, or fitted in the old one's box and why. */
export type ReplaceRule = 'lined-up' | 'page-differs' | 'past-edge';

export interface Replacement {
  rule: ReplaceRule;
  /** Width and height in mm, measured along the drawing's own axes. */
  size: Vec2;
  was: Vec2;
  /** Names of the groups whose settings carried over, the new ones and the old ones with no match. */
  kept: string[];
  added: string[];
  gone: string[];
  /** Groups had been merged or split by hand, so only place and size carried over. */
  byHand: boolean;
  /** The file gave a matched group a colour it neither had nor prints in. */
  recoloured: boolean;
  /** Why By fill colour kept one group per colour, so that shapes can be hidden (spec 0056). */
  unsplit: Unsplit | null;
  /** Telling how the old drawing was grouped used up part of the limit, so By fill colour may still split the new one. */
  retry: boolean;
  /** A colour moved, turned or sized on its own is back with the rest. */
  separateLost: boolean;
  parsed: ParsedArtwork;
}

/** Millimetres a point may sit outside the face and still count as on it. */
const EDGE = 0.01;

type ReplaceOptions = ParseOptions & { slots: readonly FilamentSlot[] };

/** One corrected drawing and the face it is on. */
export interface Correction { face: FaceWork; report: Replacement }

export interface PlacedGroup { face: FaceWork; group: Group }

/** What Correct drawing did. A group is in at most one of the four lists, and in none when its colour was right. */
export interface Corrected {
  drawings: Correction[];
  /** Groups now in the corrected colour. */
  took: PlacedGroup[];
  /** Groups printing in another colour than the misread one, which stays. */
  kept: PlacedGroup[];
  /** Groups still in the misread colour, because no filament slot can take the corrected one. */
  full: PlacedGroup[];
  /** New groups in the closest slot colour, because no slot can take their own. */
  closest: PlacedGroup[];
}

/** A group whose artwork colour the new reading changed from `was` to `now`. */
interface ColorFix { id: string; was: string; now: string; follows: boolean }

export function replaceArtwork(
  face: FaceWork, index: number, text: string, name: string, options: ReplaceOptions,
): Replacement {
  return swap(face, index, { text, name }, options).report;
}

/**
 * Swaps a drawing on an older reading for itself, read as new files are (spec 0048), on
 * every face that holds it, and gives each group its filament slot. Nothing changes when one
 * of them fails.
 */
export function correctDrawing(
  workspace: Workspace, { name, text }: Pick<FaceArtwork, 'name' | 'text'>, options: ParseOptions = {},
): Corrected {
  const { slots } = workspace;
  const done: { face: FaceWork; corrected: FaceWork; report: Replacement; fixes: ColorFix[] }[] = [];
  for (const face of workspace.faces) {
    for (const [index, entry] of face.artworks.entries()) {
      if (entry.name !== name || entry.text !== text || entry.parser >= newReading()) continue;
      const earlier = done.at(-1);
      const corrected = earlier?.face === face ? earlier.corrected : { ...face, groups: face.groups.map((group) => ({ ...group })) };
      done.push({ face, corrected, ...swap(corrected, index, null, { ...options, slots }) });
    }
  }
  const held = heldSlots(workspace);
  for (const { face, corrected } of done) Object.assign(face, corrected);

  const fixed = done.flatMap(({ face, fixes }) => fixes.map((fix) => ({ face, fix, group: face.groups.find(({ id }) => id === fix.id)! })));
  const edits = new Map<string, Group[]>();
  for (const { fix, group } of fixed) {
    if (!fix.follows) continue;
    const groups = edits.get(fix.now);
    if (groups) groups.push(group); else edits.set(fix.now, [group]);
  }
  const refused = printEach(workspace, edits, held);
  const result: Corrected = { drawings: done.map(({ face, report }) => ({ face, report })), took: [], kept: [], full: [], closest: [] };
  for (const { face, fix, group } of fixed) {
    const took = fix.follows && !refused.has(fix.now);
    if (took && group.name === colorName(fix.was)) group.name = colorName(fix.now);
    result[took ? 'took' : fix.follows ? 'full' : 'kept'].push({ face, group });
  }
  // Only now, so new groups can use what the corrected ones left.
  const added = [...new Set(done.map(({ face }) => face))].flatMap((face) => face.groups.filter(({ slot }) => !slot).map((group) => ({ face, group })));
  assignSlots(workspace);
  result.closest = added.filter(({ group }) => paintColor(slots, group) !== group.color.toLowerCase());
  return result;
}

/** `file` is null to read the drawing's own text again. */
function swap(
  face: FaceWork, index: number, file: { text: string; name: string } | null, options: ReplaceOptions,
): { report: Replacement; fixes: ColorFix[] } {
  const old = face.artworks[index];
  const { text, name } = file ?? old;
  const start = face.artworks.slice(0, index).reduce((sum, a) => sum + a.objectCount, 0);
  const end = start + old.objectCount;
  // Both reads happen before the face changes, so a file that cannot be read changes nothing.
  const next = readDrawing(text, old.strokeMode, { ...options, parser: undefined });
  const before = readDrawing(old.text, old.strokeMode, { ...options, parser: old.parser });

  const oldSet = new Set(face.objects.slice(start, end));
  const oldGroups = face.groups.filter((group) => group.objects.some((object) => oldSet.has(object)));
  // The drawing alone, without what a hand merge added to its groups.
  const own = oldGroups.map((group) => ({ ...group, objects: group.objects.filter((object) => oldSet.has(object)) }));
  const reference = oldGroups[0]?.placement ?? { ...defaultPlacement(), ...old.ownScale };
  const measured = own.length ? own : [{ ...createGroup('', [...oldSet], ''), placement: reference }];

  const match = file ? matchGroups(oldGroups, oldSet, next) : matchShapes(oldGroups, oldSet, next, options.slots);
  const shared = face.shared;

  // Lining up: the placement under which every unchanged shape lands where it was.
  const from = before.parsed.page, to = next.parsed.page;
  const kx = to.sx / from.sx, ky = to.sy / from.sy;
  const offset: Vec2 = [
    (next.centre[0] - (to.x - kx * from.x)) / kx - before.centre[0],
    (next.centre[1] - (ky * from.y - to.y)) / ky - before.centre[1],
  ];
  const lineUp = (placement: Placement): Placement => {
    const at = effectivePlacement(placement, shared);
    const [[x, y]] = placeContour([offset], at);
    return relativePlacement({ x, y, rotation: at.rotation, scaleX: at.scaleX / kx, scaleY: at.scaleY / ky }, shared);
  };
  // Each new group takes its match's settings, or the drawing's first placement.
  const groups = match.groups.map(([group, kept]) => Object.assign(group, { placement: lineUp(kept?.placement ?? reference) }));

  let rule: ReplaceRule = !file || (from.key !== null && from.key === to.key) ? 'lined-up' : 'page-differs';
  if (rule === 'lined-up' && pastEdge(groups, shared, face.contours) && !pastEdge(measured, shared, face.contours)) rule = 'past-edge';
  const turn = effectivePlacement(reference, shared);
  const was = box(measured, shared, turn.rotation);
  if (rule !== 'lined-up') {
    const fitted = relativePlacement(fitInto(was, turn, groups), shared);
    for (const group of groups) group.placement = { ...fitted };
  }
  const now = box(groups, shared, turn.rotation);

  const entry: FaceArtwork = {
    name, text, strokeMode: old.strokeMode, parser: newReading(), objectCount: next.parsed.objects.length,
    strokeObjects: next.parsed.strokeObjects, notes: next.parsed.notes, affected: next.parsed.affected,
    fit: fitScale(next.shown, faceExtent(face.contours)),
    ownScale: rule === 'lined-up'
      ? { ...old.ownScale, scaleX: old.ownScale.scaleX / kx, scaleY: old.ownScale.scaleY / ky }
      // Reset placement comes back to the size the drawing was just given.
      : {
        scaleX: Math.sign(old.ownScale.scaleX) * Math.abs(groups[0].placement.scaleX),
        scaleY: Math.sign(old.ownScale.scaleY) * Math.abs(groups[0].placement.scaleY),
      },
  };
  const objects = [...face.objects.slice(0, start), ...next.parsed.objects, ...face.objects.slice(end)];
  const earlier = new Set(face.objects.slice(0, start));
  const retained = withoutObjects(face.groups, oldSet);
  const at = retained.findIndex((group) => group.objects.some((object) => !earlier.has(object)));
  retained.splice(at < 0 ? retained.length : at, 0, ...groups);
  face.groups = inDrawingOrder(retained, objects);
  const present = new Set(face.groups.map((group) => group.id));
  const selected = face.selectedGroupIds.filter((id) => present.has(id));
  face.selectedGroupIds = selected.length || !face.selectedGroupIds.length ? selected : groups.slice(0, 1).map((group) => group.id);
  face.objects = objects;
  face.artworks = face.artworks.map((artwork, i) => (i === index ? entry : artwork));
  restateForFirst(face);

  const matched = new Set(match.groups.flatMap(([, kept]) => kept ?? []));
  const report: Replacement = {
    rule,
    size: [now.max[0] - now.min[0], now.max[1] - now.min[1]],
    was: [was.max[0] - was.min[0], was.max[1] - was.min[1]],
    kept: [...matched].map((group) => group.name),
    added: match.groups.flatMap(([group, kept]) => (kept ? [] : group.name)),
    gone: oldGroups.filter((group) => !matched.has(group)).map((group) => group.name),
    byHand: match.byHand,
    unsplit: match.unsplit,
    retry: match.retry,
    recoloured: match.groups.some(([group, kept]) => {
      if (!kept) return false;
      const had = new Set([paintColor(options.slots, group), ...kept.objects.map((object) => object.color)]);
      return group.objects.some((object) => !had.has(object.color));
    }),
    separateLost: (match.byHand || rule !== 'lined-up') && own.some((group) => !samePlacement(group.placement, own[0].placement)),
    parsed: next.parsed,
  };
  return { report, fixes: match.fixes ?? [] };
}

/** A new group with the settings of the old one it came from, if it came from one. */
interface Match extends Pick<Replacement, 'byHand' | 'unsplit' | 'retry'> { groups: [Group, Group | undefined][]; fixes?: ColorFix[] }

/** A group still named after its colour is matched by the file's colour, not a repaint. */
function identity(group: Group): string {
  return group.name === colorName(group.color) ? colorName(dominantColor(group.objects)) : group.name;
}

/**
 * How a drawing's groups were made: by the file's own groups or By fill colour, each
 * old group holding one of them. Anything else was merged or split by hand. `compared`
 * counts the points it had to compare.
 */
function madeBy(oldGroups: Group[], drawing: Set<Artwork>, compared: { points: number }): 'file' | 'colour' | 'hand' {
  const alone = oldGroups.every((group) => group.objects.every((object) => drawing.has(object)));
  /** Old groups whose name the partition would give them, or -1 when they are not that partition. */
  const score = (key: (object: Artwork) => unknown, label: (object: Artwork) => string): number => {
    const seen = new Set<unknown>();
    let named = 0;
    for (const group of oldGroups) {
      const of = key(group.objects[0]);
      if (!alone || seen.has(of) || !group.objects.every((object) => key(object) === of)) return -1;
      seen.add(of);
      if (identity(group) === label(group.objects[0])) named++;
    }
    return named;
  };
  const byFile = score((object) => object.group, (object) => object.group ?? 'Ungrouped');
  let byColour = score((object) => object.color, (object) => colorName(object.color));
  if (byColour < 0 && alone && oldGroups.every(({ objects }) => objects.every((object) => object.color === objects[0].color))) {
    // Some colour has several groups: By fill colour made them if they are the split of spec 0056.
    const drawn = [...drawing];
    // Too detailed to tell means that By fill colour could not have split it either.
    const split = splitCovered(groupsByColor(drawn), drawn, compared);
    if (Array.isArray(split)) {
      const parts = new Map(split.flatMap((part) => part.objects.map((object) => [object, part] as const)));
      byColour = score((object) => parts.get(object), (object) => colorName(object.color));
    }
  }
  if (byColour > 0 && byColour > byFile) return 'colour';
  return byFile < 0 ? 'hand' : 'file';
}

/** Pairs the new drawing's groups with the old ones by name. */
function matchGroups(oldGroups: Group[], drawing: Set<Artwork>, next: ReadDrawing): Match {
  const compared = { points: 0 };
  const made = madeBy(oldGroups, drawing, compared);
  const spent = compared.points > 0;
  const byHand = made === 'hand';
  let groups = next.groups;
  let unsplit: Unsplit | null = null;
  if (made === 'colour') {
    const hidden = next.groups.filter((group) => !group.visible).flatMap((group) => group.objects);
    const whole = inDrawingOrder(groupsByColor(next.parsed.objects, hidden), next.parsed.objects);
    const split = splitCovered(whole, next.parsed.objects, compared);
    if (Array.isArray(split)) groups = split;
    else { groups = whole; unsplit = split; }
  }
  const waiting = byHand ? [] : [...oldGroups];
  const first = new Map<string, Group>();
  const pairs = groups.map((group): [Group, Group | undefined] => {
    const found = waiting.findIndex((candidate) => identity(candidate) === group.name);
    if (found >= 0) {
      const [kept] = waiting.splice(found, 1);
      if (!first.has(group.name)) first.set(group.name, kept);
      return [{ ...kept, objects: group.objects }, kept];
    }
    // A colour can need more groups than it had (spec 0056): the extra ones copy its settings.
    const kept = made === 'colour' ? first.get(group.name) : undefined;
    if (!kept) return [group, undefined];
    return [{ ...structuredClone({ ...kept, objects: [] }), id: group.id, objects: group.objects }, kept];
  });
  return { byHand, unsplit, retry: spent && unsplit === 'too-detailed', groups: pairs };
}

/**
 * Keeps every shape of the same file in the group that holds it, whatever that group is
 * now called. A shape whose group was deleted stays out of every group.
 */
function matchShapes(oldGroups: Group[], drawing: Set<Artwork>, next: ReadDrawing, slots: readonly FilamentSlot[]): Match {
  const holders = new Map<number, Group>();
  for (const group of oldGroups) for (const object of group.objects) if (drawing.has(object)) holders.set(object.shape!, group);
  const known = new Set([...drawing].map((object) => object.shape!));
  const split = oldGroups.length > 0 && oldGroups.every((group) => group.objects.length === 1 && group.name === group.objects[0].name);
  const colour = madeBy(oldGroups, drawing, { points: 0 }) === 'colour';
  const kin = (object: Artwork) => (colour ? object.color : object.group);

  const members = new Map<Group, Artwork[]>();
  const added = new Map<string, Group>();
  for (const object of next.parsed.objects) {
    let holder = holders.get(object.shape!);
    if (!holder) {
      if (known.has(object.shape!)) continue;
      // Missing until now: it goes with the shapes it belongs to where one group holds them all.
      const relatives = split ? [] : next.parsed.objects.filter((other) => known.has(other.shape!) && kin(other) === kin(object));
      const homes = new Set(relatives.map((other) => holders.get(other.shape!)));
      if (homes.size === 1) [holder] = homes;
      if (!holder) {
        const name = split || relatives.length ? object.name : colour ? colorName(object.color) : object.group ?? 'Ungrouped';
        const group = added.get(name);
        if (group) group.objects.push(object);
        else {
          const { visible } = next.groups.find(({ objects }) => objects.includes(object))!;
          added.set(name, Object.assign(createGroup(name, [object], object.color), { visible }));
        }
        continue;
      }
    }
    const list = members.get(holder);
    if (list) list.push(object); else members.set(holder, [object]);
  }

  const fixes: ColorFix[] = [];
  const groups = [...members].map(([kept, objects]): [Group, Group] => {
    const own = kept.objects.filter((object) => drawing.has(object));
    const group = { ...kept, objects };
    // The rest of a group shared with other artwork stays as it is, so this part needs its own.
    if (own.length < kept.objects.length) {
      group.id = createGroup('', [], '').id;
      group.underprint = kept.underprint.map((layer) => ({ ...layer }));
      group.outline = kept.outline && { ...kept.outline };
    }
    // A group still in the colour its shapes were misread in gets the right one, once its slot is known.
    const was = dominantColor(own), now = dominantColor(objects), printed = paintColor(slots, kept);
    if (was !== now && printed !== now) fixes.push({ id: group.id, was, now, follows: printed === was });
    return [group, kept];
  });
  return { byHand: false, unsplit: null, retry: false, groups: [...groups, ...[...added.values()].map((group): [Group, undefined] => [group, undefined])], fixes };
}

/** What a set of groups shows: its exporting groups, or all of them when none export. */
function shownGroups(groups: Group[]): Group[] {
  const shown = groups.filter(exportsGroup);
  return shown.length ? shown : groups;
}

/** The rings of each shown group, on the face. */
function* placed(groups: Group[], shared: Placement): Generator<Vec2[]> {
  for (const group of shownGroups(groups)) {
    const at = effectivePlacement(group.placement, shared);
    for (const object of group.objects) for (const ring of object.contours) yield placeContour(ring, at);
  }
}

/** Bounds on the face measured along axes turned by `rotation` degrees. */
function box(groups: Group[], shared: Placement, rotation: number): { min: Vec2; max: Vec2 } {
  const radians = (-rotation * Math.PI) / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const min: Vec2 = [Infinity, Infinity], max: Vec2 = [-Infinity, -Infinity];
  for (const ring of placed(groups, shared)) {
    for (const [x, y] of ring) {
      const u = x * cos - y * sin, v = x * sin + y * cos;
      min[0] = Math.min(min[0], u); min[1] = Math.min(min[1], v);
      max[0] = Math.max(max[0], u); max[1] = Math.max(max[1], v);
    }
  }
  return { min, max };
}

/**
 * Face placement that fits `groups` in the old drawing's box, centred, keeping
 * the proportions of the new file and the rotation and mirroring of the old.
 */
function fitInto(was: { min: Vec2; max: Vec2 }, old: Placement, groups: Group[]): Placement {
  const objects = shownGroups(groups).flatMap((group) => group.objects);
  const size = { width: was.max[0] - was.min[0], height: was.max[1] - was.min[1] };
  // A box with no extent (a single line's) gives nothing to fit: keep the old scale.
  const scale = size.width > 0 || size.height > 0 ? fitScaleInBox(objects, size, 1) : Math.abs(old.scaleX);
  const scaleX = scale * (Math.sign(old.scaleX) || 1), scaleY = scale * (Math.sign(old.scaleY) || 1);
  const bounds = artworkBounds(objects);
  const radians = (old.rotation * Math.PI) / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const u = (was.min[0] + was.max[0]) / 2, v = (was.min[1] + was.max[1]) / 2;
  const x = (scaleX * (bounds.min[0] + bounds.max[0])) / 2, y = (scaleY * (bounds.min[1] + bounds.max[1])) / 2;
  return { x: (u - x) * cos - (v - y) * sin, y: (u - x) * sin + (v - y) * cos, rotation: old.rotation, scaleX, scaleY };
}

/** Whether any shown point lies outside the face; `contours` are its triangles. */
function pastEdge(groups: Group[], shared: Placement, contours: Vec2[][]): boolean {
  const triangles = contours.map((ring) => ({ ring, ...contoursBounds([ring]) }));
  for (const ring of placed(groups, shared)) {
    for (const [u, v] of ring) {
      if (!triangles.some((triangle) =>
        u >= triangle.min[0] - EDGE && u <= triangle.max[0] + EDGE && v >= triangle.min[1] - EDGE && v <= triangle.max[1] + EDGE
        && (insideEvenOdd([triangle.ring], u, v) || distanceToRing(triangle.ring, u, v) <= EDGE))) return true;
    }
  }
  return false;
}

/** Shortest distance from a point to a closed ring's edges. */
function distanceToRing(ring: Vec2[], u: number, v: number): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j], dx = ring[i][0] - ax, dy = ring[i][1] - ay;
    const along = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(u - ax - dx * along, v - ay - dy * along));
  }
  return best;
}

function samePlacement(a: Placement, b: Placement): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x), Math.abs(y));
  return near(a.x, b.x) && near(a.y, b.y) && near(a.rotation, b.rotation) && near(a.scaleX, b.scaleX) && near(a.scaleY, b.scaleY);
}
