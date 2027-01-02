/**
 * Multi-face authoring state.
 *
 * A project holds several planar faces, each with its own artwork, groups and
 * shared placement. The geometry functions already take an explicit frame,
 * contours and groups, so N faces is N calls; this module only owns the list.
 *
 * UI-free like `groups.ts`: the app renders the active face, tests drive these
 * functions directly, and export walks every face.
 */

import { WALL_PICKER } from './cylinder-pick.js';
import { wrapInlay } from './cylinder-wrap.js';
import { selectFace } from './faces.js';
import type { FaceSelection } from './faces.js';
import { clipBand, kernelReady, manifoldKernel, planOutlines, runsOffFace, solidFromMesh } from './geometry.js';
import type { ClippedBand, Frame, PocketResult } from './geometry.js';
import {
  artworkBounds, createGroup, defaultPlacement, directionOf, effectivePlacement, excludedObjects, exportsGroup, faceExtent, fitScale,
  flattenGroups, centerArtwork, copyFaceLayout, groupsFromSvg, inDrawingOrder, mirrorPlacement, pasteFaceLayout, placeContour,
  placementUnderMirror, regroupKeepingScale, relativePlacement, scaleKey, toLayerUnits, wraps,
} from './groups.js';
import type { ExportGroup, FaceLayout, FilamentSlot, Group, Placement, Scale } from './groups.js';
import { sourceBodies } from './mesh.js';
import { markMakerSlots, paintColor, printSlot } from './filaments.js';
import type { MeshData } from './mesh.js';
import type { ClipScope, Project } from './project.js';
import type { ImportNote } from './import-notes.js';
import type { CylinderWall } from './cylinder-wall.js';
import { knownWall, measureWall, onWall, shareWalls } from './round-wall.js';
import type { WallPick } from './round-wall.js';
import { newReading, parseArtwork } from './svg-artwork.js';
import type { Artwork, ParseOptions, ParsedArtwork, StrokeMode } from './svg-artwork.js';
import { runsOffWall } from './wall-risk.js';
import { renderText, TEXT_COLOR, textName } from './text.js';
import type { TextFont, TextParams } from './text.js';
import type { ExportBody } from './threemf.js';
import type { Vec2 } from 'manifold-3d';

/**
 * The group scale an SVG or typed text was added at, under the current shared
 * placement (spec 0034): what Reset placement, regrouping a deleted object and
 * Paste layout measure from. A face's first SVG is always 1. Never saved;
 * `readOwnScales` recovers it and marks it `guessed` when the file cannot tell.
 */
export interface OwnScale extends Scale {
  guessed?: true;
}

/** A typed text on a face: its parameters and the glyph objects they rendered to. */
export interface FaceText {
  params: TextParams;
  objects: Artwork[];
  ownScale: OwnScale;
}

/**
 * One artwork entry in the face's ordered list (spec 0034 C2).
 * Objects from each artwork occupy a contiguous slice of `face.objects` before
 * the text glyphs; `objectCount` records how many objects this entry contributes.
 */
export interface FaceArtwork {
  name: string;
  /** SVG source text, for re-parsing on project open and stroke-mode reload. */
  text: string;
  strokeMode: StrokeMode;
  /** Number of SVG objects contributed to `face.objects` by this artwork. */
  objectCount: number;
  /** Count of stroke-only paths; drives the stroke-mode selector visibility. */
  strokeObjects: number;
  /** The SVG reading its objects came from; a project saves it. */
  parser: number;
  ownScale: OwnScale;
  /** Millimetres per drawing unit Add SVG gives it on this face; recomputed on every parse, never saved. */
  fit: number;
  /** How the import differs from the drawing; recomputed on every parse, never saved. */
  notes: ImportNote[];
  /** Distinct elements `notes` covers. */
  affected: number;
}

/** An SVG that parsed but has nothing to inlay; its notes say why. */
export class NoShapesError extends Error {
  constructor(readonly notes: ImportNote[], readonly allHidden: boolean) { super('SVG contains no supported shapes'); }
}

export interface FaceWork {
  /** Stable for the session; persisted so the active face survives a save. */
  id: string;
  /** User-editable; prefixes every body name this face exports. */
  label: string;
  scope: ClipScope;
  triangles: number[];
  /** `FACE_PICKER` its triangles were found with. */
  picker: number;
  /** What a wrapped group's round wall is found from. Replaced, never mutated. */
  wall: WallPick;
  frame: Frame;
  contours: Vec2[][];
  /** Where a project file measures positions from, in this frame; see `FaceSelection`. */
  balance: Vec2;
  objects: Artwork[];
  groups: Group[];
  /** Placement composed over every group on this face; fitting one face never moves another. */
  shared: Placement;
  /**
   * Ordered artwork entries. SVG objects concatenate in artwork order, then text
   * glyphs, into `face.objects`; `groups[].objectIndexes` index that concatenated list.
   */
  artworks: FaceArtwork[];
  /**
   * Texts in the order they were added. Their objects follow all artwork objects in
   * `objects`, so group object indexes survive a save and re-render.
   */
  texts: FaceText[];
  selectedGroupIds: string[];
}

export interface Workspace {
  faces: FaceWork[];
  activeFaceId: string | null;
  /** Filament slot table (spec 0009). slots[0] is filament 1. Empty = no slots defined. */
  slots: FilamentSlot[];
  /** 1-based slot for the source body (spec 0009). */
  sourceSlot: number;
}

let nextFace = 1;

export function createFace(selection: FaceSelection, label: string, savedId?: string): FaceWork {
  const number = savedId && /^face-\d{1,10}$/.test(savedId) ? Number(savedId.slice(5)) : nextFace;
  nextFace = Math.max(nextFace, number + 1);
  return {
    id: `face-${number}`, label, scope: 'owning-body',
    triangles: selection.triangles, picker: selection.picker, frame: selection.frame, contours: selection.contours,
    balance: selection.balance, wall: { triangle: selection.triangles[0], picker: WALL_PICKER },
    objects: [], groups: [], shared: defaultPlacement(),
    artworks: [], texts: [], selectedGroupIds: [],
  };
}

/** A face connects over shared edges, so its first triangle is on the body that was clicked. */
export function faceTarget(source: MeshData, face: FaceWork): { mesh: MeshData; contours: Vec2[][]; body?: number } {
  if (face.scope === 'whole-source') return { mesh: source, contours: face.contours };
  const { byTriangle, meshes } = sourceBodies(source);
  const body = byTriangle[face.triangles[0]];
  const contours = meshes.length === 1 || face.triangles.every((triangle) => byTriangle[triangle] === body)
    ? face.contours
    : face.contours.filter((_, index) => byTriangle[face.triangles[index]] === body);
  return { mesh: meshes[body], contours, body };
}

/** The mesh the active face's previews and cuts work on; a job opens only if it is a solid. */
export function jobTarget(source: MeshData, workspace: Workspace): MeshData {
  const face = activeFace(workspace);
  return face ? faceTarget(source, face).mesh : source;
}

/** "Face N" with the lowest N not already taken, so default labels stay short and distinct. */
export function nextLabel(faces: FaceWork[]): string {
  const taken = new Set(faces.map((face) => face.label));
  let n = 1;
  while (taken.has(`Face ${n}`)) n++;
  return `Face ${n}`;
}

export function activeFace(workspace: Workspace): FaceWork | null {
  return workspace.faces.find((face) => face.id === workspace.activeFaceId) ?? null;
}

/**
 * The listed face containing a picked triangle. Picking any triangle of a face's
 * coplanar region yields that same region, so this is the duplicate check.
 */
export function faceAt(workspace: Workspace, triangle: number): FaceWork | undefined {
  return workspace.faces.find((face) => face.triangles.includes(triangle));
}

/** Appends a face for the selection and makes it active. `clicked` is the triangle it was picked by. */
export function addFace(workspace: Workspace, selection: FaceSelection, clicked = selection.triangles[0]): FaceWork {
  const face = createFace(selection, nextLabel(workspace.faces));
  face.wall = { triangle: clicked, picker: WALL_PICKER };
  workspace.faces.push(face);
  workspace.activeFaceId = face.id;
  return face;
}

/** Removes a face and its artwork; an active face hands over to its neighbour. */
export function removeFace(workspace: Workspace, id: string): void {
  const index = workspace.faces.findIndex((face) => face.id === id);
  if (index < 0) return;
  workspace.faces.splice(index, 1);
  if (workspace.activeFaceId !== id) return;
  workspace.activeFaceId = (workspace.faces[index] ?? workspace.faces[index - 1])?.id ?? null;
}

/**
 * Each SVG is sized to the face on its own (spec 0034). A face's sole SVG sets the
 * shared placement; any other keeps the difference in its groups' placements, so
 * artwork already on the face does not move.
 */
export function importArtwork(face: FaceWork, text: string, name: string, strokeMode: StrokeMode, options: ParseOptions = {}, artworkIndex = 0): ParsedArtwork {
  const { parsed, groups: svgGroups, shown: fittedRef } = readDrawing(text, strokeMode, options);

  const start = face.artworks.slice(0, artworkIndex).reduce((sum, a) => sum + a.objectCount, 0);
  const old = face.artworks[artworkIndex];
  const end = start + (old?.objectCount ?? 0);
  const { notes, affected, strokeObjects } = parsed;
  const scale = fitScale(fittedRef, faceExtent(face.contours));
  const entry: FaceArtwork = {
    name, text, strokeMode, objectCount: parsed.objects.length, strokeObjects, parser: options.parser ?? newReading(),
    notes, affected, ownScale: { scaleX: 1, scaleY: 1 }, fit: scale,
  };
  const objects = [...face.objects.slice(0, start), ...parsed.objects, ...face.objects.slice(end)];

  if (old && old.text === text && old.name === name && old.strokeMode !== strokeMode) {
    // A mode switch changes geometry, not membership. Refuse an ambiguous
    // rebind rather than attaching edits to a different path or glyph.
    if (old.objectCount !== parsed.objects.length) throw new Error('Stroke mode changed the number of usable objects.');
    const replacements = new Map(parsed.objects.map((object, i) => [face.objects[start + i], object]));
    face.groups = face.groups.map((group) => ({
      ...group, objects: group.objects.map((object) => replacements.get(object) ?? object),
    }));
    entry.ownScale = old.ownScale;
  } else {
    const previous = new Set(face.objects.slice(start, end));
    const before = new Set(face.objects.slice(0, start));
    const retained = previous.size ? withoutObjects(face.groups, previous) : [...face.groups];
    // Replacing an assigned SVG keeps the printer mapping of matching groups.
    if (previous.size) {
      const replaced = face.groups.filter((group) => group.objects.some((object) => previous.has(object)));
      for (const group of svgGroups) {
        const match = replaced.findIndex((candidate) => candidate.name === group.name);
        if (match >= 0) group.slot = replaced.splice(match, 1)[0].slot;
      }
    }
    if (artworkIndex === 0) {
      restateShared(face, retained, {
        ...(face.artworks.length <= 1 ? defaultPlacement() : face.shared), scaleX: scale, scaleY: scale,
      });
    }
    entry.ownScale = { scaleX: scale / face.shared.scaleX, scaleY: scale / face.shared.scaleY };
    for (const group of svgGroups) Object.assign(group.placement, entry.ownScale);
    const index = retained.findIndex((group) => group.objects.some((object) => !before.has(object)));
    retained.splice(index < 0 ? retained.length : index, 0, ...svgGroups);
    face.groups = inDrawingOrder(retained, objects);
    face.selectedGroupIds = svgGroups.length ? [svgGroups[0].id] : [];
  }
  face.objects = objects;
  face.artworks = [...face.artworks];
  face.artworks[artworkIndex] = entry;
  return parsed;
}

export interface ReadDrawing {
  parsed: ParsedArtwork;
  groups: Group[];
  /** What the drawing shows: what it is fitted and centred by. */
  shown: Artwork[];
  /** Where that centre was in the file's mapped space. */
  centre: Vec2;
}

/** An SVG read the way a face holds it: grouped, then centred on what it shows. */
export function readDrawing(text: string, strokeMode: StrokeMode, options: ParseOptions = {}): ReadDrawing {
  const parsed = parseArtwork(text, { ...options, strokeMode });
  if (!parsed.objects.length) throw new NoShapesError(parsed.notes, parsed.allHidden);
  // Group first: that aligns layers parked outside the artboard, so centring
  // measures the artwork that actually composes the image.
  const groups = groupsFromSvg(parsed.objects, parsed.groups.map((g) => g.name), parsed.offCanvasGroups, parsed.viewport);
  const visible = groups.filter(exportsGroup).flatMap((g) => g.objects);
  const shown = visible.length ? visible : parsed.objects;
  const centre = centerArtwork(parsed.objects, shown);
  return { parsed, groups, shown, centre };
}

export function withoutObjects(groups: Group[], removed: Set<Artwork>): Group[] {
  return groups.flatMap((group) => {
    const objects = group.objects.filter((object) => !removed.has(object));
    return objects.length ? [{ ...group, objects }] : [];
  });
}

/**
 * Prepare an independent replacement before the caller takes an undo step.
 * SVG objects precede typed glyphs in project order. Rebind by that index, not
 * by the imported group names: groups can be renamed, merged or split.
 */
export function prepareArtworkCopy(
  workspace: Workspace, targetId: string, mirror?: 'x' | 'y', options: ParseOptions = {},
): { target: FaceWork; replacement: FaceWork; count: number; recoloured: string[] } {
  const source = activeFace(workspace);
  const target = workspace.faces.find((face) => face.id === targetId);
  if (!target || target === source) throw new Error('Choose another face to apply artwork to.');
  if (!target.groups.length) throw new Error(`${target.label} has no groups to apply artwork to.`);
  if (!source?.artworks.length) throw new Error('Load SVG artwork on the active face first.');

  // Import first, without the target glyphs: rebase those only once, against
  // the final shared transform, not the intermediate import fit.
  const replacement: FaceWork = { ...target, objects: [], artworks: [], groups: [], texts: [] };
  for (const entry of source.artworks) addArtwork(replacement, entry.text, entry.name, entry.strokeMode, { ...options, parser: entry.parser });
  // The copied groups and shared placement come with the source's own scales.
  replacement.artworks.forEach((entry, i) => { entry.ownScale = source.artworks[i].ownScale; });
  const copies = new Map<Artwork, Artwork>();
  replacement.objects.forEach((object, i) => copies.set(source.objects[i], object));
  const glyphs = new Set(target.texts.flatMap((text) => text.objects));
  const palette = new Set(target.groups.filter((group) => group.objects.some((object) => !glyphs.has(object))));
  // Reserve exact matches first, including repeated names. A renamed group
  // must not take a colour that belongs to a later, still-matching group.
  const byName = new Map<string, Group[]>();
  for (const group of palette) {
    const matches = byName.get(group.name);
    if (matches) matches.push(group);
    else byName.set(group.name, [group]);
  }
  const layout = copyFaceLayout(source);
  replacement.shared = mirror ? mirrorPlacement(layout.shared, mirror) : layout.shared;
  const groups: Group[] = [];
  /** The source group each copy was made from. */
  const origins = new Map<Group, Group>();
  for (const [i, group] of source.groups.entries()) {
    const members = group.objects.flatMap((object) => copies.get(object) ?? []);
    if (!members.length) continue;
    const entry = layout.groups[i];
    const match = byName.get(entry.name)?.shift();
    if (match) palette.delete(match);
    const placement = mirror ? placementUnderMirror(entry.placement) : entry.placement;
    groups.push({ ...createGroup(entry.name, members, match?.color ?? ''), ...entry, placement, slot: match?.slot, direction: directionOf(entry.depth) });
    origins.set(groups.at(-1)!, group);
  }
  if (!groups.length) throw new Error('The active face has no SVG groups to apply.');
  const remaining = palette.values();
  for (const group of groups) {
    if (group.color) continue;
    // With no target group left to take a colour from, the copy keeps the source's.
    const from = remaining.next().value ?? origins.get(group)!;
    group.color = from.color;
    group.slot = from.slot;
  }
  const count = groups.length;
  const recoloured = groups.filter((group) => paintColor(workspace.slots, origins.get(group)!) !== paintColor(workspace.slots, group)).map((group) => group.name);
  replacement.selectedGroupIds = [groups[0].id];
  // A mixed target group keeps its glyphs but not the SVG objects being replaced.
  for (const group of target.groups) {
    const objects = group.objects.filter((object) => glyphs.has(object));
    if (!objects.length) continue;
    const absolute = effectivePlacement(group.placement, target.shared);
    groups.push({ ...group, objects, placement: relativePlacement(absolute, replacement.shared) });
  }
  replacement.texts = target.texts.map((text) => ({ ...text, ownScale: restateScale(text.ownScale, target.shared, replacement.shared) }));
  for (const text of target.texts) replacement.objects.push(...text.objects);
  replacement.groups = inDrawingOrder(groups, replacement.objects);
  return { target, replacement, count, recoloured };
}

/**
 * Add after the last artwork and before any glyphs, preserving prior placement.
 */
export function addArtwork(face: FaceWork, text: string, name: string, strokeMode: StrokeMode, options: ParseOptions = {}): ParsedArtwork {
  return importArtwork(face, text, name, strokeMode, options, face.artworks.length);
}

/** The own scale under `shared` that leaves artwork the size it had under `before`. */
function restateScale(own: OwnScale, before: Scale, shared: Scale): OwnScale {
  return { ...own, scaleX: own.scaleX * before.scaleX / shared.scaleX, scaleY: own.scaleY * before.scaleY / shared.scaleY };
}

/** Replaces the shared placement without moving `groups` or changing any own size. */
function restateShared(face: FaceWork, groups: Group[], shared: Placement): void {
  const before = face.shared;
  for (const group of groups) group.placement = relativePlacement(effectivePlacement(group.placement, before), shared);
  setOwnScales(face, drawingsOf(face).map(({ ownScale }) => restateScale(ownScale, before, shared)));
  face.shared = shared;
}

/** Puts the shared scale back in the first SVG's units after another SVG set it. */
export function restateForFirst(face: FaceWork): void {
  const own = face.artworks[0]?.ownScale;
  if (!own || (own.scaleX === 1 && own.scaleY === 1)) return;
  restateShared(face, face.groups, { ...face.shared, scaleX: face.shared.scaleX * own.scaleX, scaleY: face.shared.scaleY * own.scaleY });
}

/** Artwork with drawing units and an own scale of its own: one SVG or one typed text. */
interface Drawing {
  /** Equal for the same SVG or text on two faces. */
  key: string;
  ownScale: OwnScale;
  objects: Artwork[];
  /** Millimetres per unit when it was added: an SVG's `fit`; typed text is in millimetres. */
  fit: number;
}

/** Every SVG on the face in list order, then every text. */
function drawingsOf(face: FaceWork): Drawing[] {
  let end = 0;
  return [
    ...face.artworks.map(({ text, ownScale, objectCount, fit }) => ({ key: text, ownScale, fit, objects: face.objects.slice(end, end += objectCount) })),
    ...face.texts.map(({ params, ownScale, objects }) => ({ key: JSON.stringify(params), ownScale, fit: 1, objects })),
  ];
}

/**
 * Groups made only of SVG shapes from reading 4 or later, which the 3D view shades flat.
 * Their curves have points only where needed, and light blended between uneven points
 * looks embossed. Older readings and typed text keep the blending they always had.
 */
export function sharpGroups(face: FaceWork): Group[] {
  const sharp = new Set<Artwork>();
  let end = 0;
  for (const { parser, objectCount } of face.artworks) {
    const objects = face.objects.slice(end, end += objectCount);
    if (parser >= 4) for (const object of objects) sharp.add(object);
  }
  return face.groups.filter(({ objects }) => objects.length > 0 && objects.every((object) => sharp.has(object)));
}

/** Stores one own scale per drawing, in `drawingsOf` order. */
function setOwnScales(face: FaceWork, scales: OwnScale[]): void {
  face.artworks = face.artworks.map((entry, i) => ({ ...entry, ownScale: scales[i] }));
  face.texts = face.texts.map((entry, i) => ({ ...entry, ownScale: scales[face.artworks.length + i] }));
}

/** The distinct scales of the groups holding objects of one drawing. */
function groupScales(face: FaceWork, drawing: Drawing): Scale[] {
  const members = new Set(drawing.objects);
  const scales = new Map<string, Scale>();
  for (const { objects, placement } of face.groups) {
    const key = scaleKey(placement);
    if (!scales.has(key) && objects.some((object) => members.has(object))) {
      scales.set(key, { scaleX: placement.scaleX, scaleY: placement.scaleY });
    }
  }
  return [...scales.values()];
}

/**
 * Reads each own scale back from the placements of a reopened project. The file
 * does not record it, so it is the scale the drawing's groups share. Where they
 * differ, one still at the scale it would be added at settles it; otherwise that
 * scale is only a guess, and Reset keeps scales. With no group left, nothing
 * contradicts it.
 */
function readOwnScales(face: FaceWork): void {
  setOwnScales(face, drawingsOf(face).map((drawing, i) => {
    if (i === 0 && face.artworks.length) return { scaleX: 1, scaleY: 1 };
    const scales = groupScales(face, drawing);
    if (scales.length === 1) return scales[0];
    const added = scaleKey(drawing.ownScale);
    if (!scales.length || scales.some((scale) => scaleKey(scale) === added)) return drawing.ownScale;
    return { ...drawing.ownScale, guessed: true };
  }));
}

/**
 * Reset placement for one group (spec 0034): the shared position and rotation at
 * its artwork's own scale. Without one own scale (artwork of different sizes, or
 * unknown after a reopen) the group keeps the scale it has.
 */
export function resetGroupPlacement(face: FaceWork, group: Group): Placement {
  return resetGroupPlacements(face, [group])[0];
}

/**
 * Reset placement for several groups, given in list order (spec 0051). Each gets
 * what it gets alone, except that the groups of a drawing whose own scale is
 * unknown all take the scale of the first of them, so the drawing comes back whole.
 */
export function resetGroupPlacements(face: FaceWork, groups: Group[]): Placement[] {
  const drawings = drawingsOf(face);
  const unknownScales = new Map<Drawing, Scale>();
  return groups.map((group) => {
    const members = new Set(group.objects);
    const own = drawings.filter(({ objects }) => objects.some((object) => members.has(object)));
    const unknown = own.filter(({ ownScale }) => ownScale.guessed);
    let scale: Scale = group.placement;
    if (unknown.length) {
      const first = unknown.find((drawing) => unknownScales.has(drawing));
      if (first) scale = unknownScales.get(first)!;
      for (const drawing of unknown) if (!unknownScales.has(drawing)) unknownScales.set(drawing, scale);
    } else if (own.length && own.every(({ ownScale }) => scaleKey(ownScale) === scaleKey(own[0].ownScale))) {
      scale = own[0].ownScale;
    }
    return { ...defaultPlacement(), scaleX: scale.scaleX, scaleY: scale.scaleY };
  });
}

/**
 * Reset placement for All groups (spec 0034): the shared placement and every group go
 * back to the centre, unturned and unmirrored, each drawing at the size it is added
 * at, whatever moved or resized it since. Nothing is fitted to the face or to the
 * groups' box. A group merged from drawings added at different sizes has no such size
 * and keeps the one it has.
 */
export function resetAllPlacement(face: FaceWork): void {
  const drawings = drawingsOf(face);
  // The shared scale is in the first SVG's units.
  const base = face.artworks[0]?.fit ?? 1;
  const sizes = new Map(drawings.flatMap(({ objects, fit }) => objects.map((object) => [object, { scaleX: fit / base, scaleY: fit / base }])));
  for (const group of face.groups) {
    const own = sizes.get(group.objects[0])!;
    const size = group.objects.every((object) => scaleKey(sizes.get(object)!) === scaleKey(own)) ? own : {
      scaleX: Math.abs(group.placement.scaleX * face.shared.scaleX) / base,
      scaleY: Math.abs(group.placement.scaleY * face.shared.scaleY) / base,
    };
    Object.assign(group.placement, defaultPlacement(), size);
  }
  setOwnScales(face, drawings.map(({ fit }) => ({ scaleX: fit / base, scaleY: fit / base })));
  face.shared = { ...defaultPlacement(), scaleX: base, scaleY: base };
}

/**
 * Regroups every object on the face without resizing (spec 0034). An object whose
 * group was deleted has no scale to keep and comes back at its own scale.
 */
export function regroupObjects(face: FaceWork, build: (objects: Artwork[]) => Group[]): Group[] {
  const own = drawingsOf(face).map(({ objects, ownScale }) => ({ objects, placement: ownScale }));
  // Built one scale at a time, so put the groups back in order of their first object.
  const drawn = new Map(face.objects.map((object, i) => [object, i]));
  return regroupKeepingScale(face.objects, [...own, ...face.groups], build)
    .sort((a, b) => drawn.get(a.objects[0])! - drawn.get(b.objects[0])!);
}

/** A copied layout, with what its scales are measured in (specs 0014 and 0034). */
export interface CopiedLayout extends FaceLayout {
  drawings: Pick<Drawing, 'key' | 'ownScale'>[];
  /** Per copied group, the index in `drawings` its scale belongs to. */
  sources: number[];
}

/** The drawing a group's scale is measured in: that of its first object. */
function sourceOf(drawings: Drawing[], group: Group): number {
  return drawings.findIndex(({ objects }) => objects.includes(group.objects[0]));
}

export function captureLayout(face: FaceWork): CopiedLayout {
  const drawings = drawingsOf(face);
  return {
    ...copyFaceLayout(face),
    drawings: drawings.map(({ key, ownScale }) => ({ key, ownScale })),
    sources: face.groups.map((group) => sourceOf(drawings, group)),
  };
}

/**
 * Pastes a copied layout (spec 0014) without carrying a scale from one SVG to
 * another (spec 0034). A scale only means something in its own drawing's units, so
 * among entries with a group's name the one from the same drawing wins, and one
 * from another drawing transfers how far it was resized from its own scale.
 *
 * Returns how many groups on the face were matched.
 */
export function pasteLayout(face: FaceWork, layout: CopiedLayout, mirror?: 'x' | 'y'): number {
  // Pair equal drawings one to one: the same SVG can be on a face twice.
  const free = new Set(layout.drawings.keys());
  const pairs = drawingsOf(face).map(({ key }) => {
    const index = [...free].find((i) => layout.drawings[i].key === key);
    if (index !== undefined) free.delete(index);
    return index;
  });
  // The pasted shared scale is in the copied face's units; an SVG on both faces converts.
  const common = pairs.findIndex((index, i) => index !== undefined && i < face.artworks.length);
  if (common >= 0) {
    const mine = face.artworks[common].ownScale, copied = layout.drawings[pairs[common]!].ownScale;
    if (scaleKey(mine) !== scaleKey(copied)) {
      restateShared(face, face.groups, {
        ...face.shared,
        scaleX: face.shared.scaleX * mine.scaleX / copied.scaleX, scaleY: face.shared.scaleY * mine.scaleY / copied.scaleY,
      });
    }
  }

  const drawings = drawingsOf(face);
  const own = drawings.map(({ ownScale }, i) => pairs[i] === undefined ? ownScale : layout.drawings[pairs[i]].ownScale);
  const rescale = (placement: Placement, from: Scale, to: Scale): Placement => scaleKey(from) === scaleKey(to) ? placement : {
    ...placement, scaleX: placement.scaleX * to.scaleX / from.scaleX, scaleY: placement.scaleY * to.scaleY / from.scaleY,
  };
  // Groups without a match stay as far from their own scale as they were.
  const sources = new Map(face.groups.map((group) => [group, sourceOf(drawings, group)]));
  for (const [group, i] of sources) if (i >= 0) group.placement = rescale(group.placement, drawings[i].ownScale, own[i]);

  const used = new Set<number>();
  const matched = pasteFaceLayout(face, layout, mirror, (group) => {
    const source = sources.get(group)!;
    const named = [...layout.groups.keys()].filter((i) => layout.groups[i].name === group.name);
    const same = named.filter((i) => layout.sources[i] === pairs[source]);
    const candidates = same.length ? same : named;
    const index = candidates.find((i) => !used.has(i)) ?? candidates[0];
    if (index === undefined) return undefined;
    used.add(index);
    const entry = layout.groups[index], from = layout.drawings[layout.sources[index]];
    return from && source >= 0 ? { ...entry, placement: rescale(entry.placement, from.ownScale, own[source]) } : entry;
  });
  setOwnScales(face, own);
  restateForFirst(face);
  return matched;
}

/**
 * Removes the artwork at `artworkIndex`: deletes its groups and splices its
 * objects out of `face.objects`. Groups from other artworks and texts keep their
 * object references and remain valid. Does nothing when the index is out of range.
 */
export function removeArtwork(face: FaceWork, artworkIndex: number): void {
  if (artworkIndex < 0 || artworkIndex >= face.artworks.length) return;
  const start = face.artworks.slice(0, artworkIndex).reduce((sum, a) => sum + a.objectCount, 0);
  const count = face.artworks[artworkIndex].objectCount;
  const artObjects = new Set(face.objects.slice(start, start + count));

  face.objects = [...face.objects.slice(0, start), ...face.objects.slice(start + count)];
  face.groups = inDrawingOrder(withoutObjects(face.groups, artObjects), face.objects);
  face.artworks = face.artworks.filter((_, i) => i !== artworkIndex);
  restateForFirst(face);

  // Removing the selected artwork moves the selection on; a cleared one stays cleared.
  if (!face.selectedGroupIds.length) return;
  const groupIds = new Set(face.groups.map((g) => g.id));
  face.selectedGroupIds = face.selectedGroupIds.filter((id) => groupIds.has(id));
  if (!face.selectedGroupIds.length && face.groups.length) face.selectedGroupIds = [face.groups[0].id];
}

/** Appends a rendered text after every existing object, so earlier indexes never move. */
function appendText(face: FaceWork, params: TextParams, objects: Artwork[]): void {
  face.objects = [...face.objects, ...objects];
  // Glyphs are in millimetres, so a text's own scale cancels the shared one.
  const trueSize = { scaleX: 1, scaleY: 1 };
  face.texts = [...face.texts, { params: { ...params }, objects, ownScale: restateScale(trueSize, trueSize, face.shared) }];
}

export interface AddedText {
  group: Group;
  /** Glyphs or contours left out, with the reason. */
  dropped: string[];
}

/**
 * Adds a typed text to a face as one new group named after the text, at true
 * size (millimetres, whatever the face's shared scale) centred on the shared
 * origin, and makes it the selected group. Throws before touching the face when
 * the parameters are unusable or no glyph survives.
 */
export function addText(face: FaceWork, font: TextFont, params: TextParams): AddedText {
  const { objects, dropped } = renderText(font, params);
  if (!objects.length) {
    throw new Error(`Nothing to add${dropped.length ? `: ${dropped.join('; ')}` : ': the text has no visible glyphs'}`);
  }
  appendText(face, params, objects);
  const group = createGroup(textName(params.text), objects, TEXT_COLOR);
  // Fonts fill by the non-zero rule; even-odd would cancel overlapping contours.
  group.fillRule = 'nonzero';
  group.placement = relativePlacement({ x: face.shared.x, y: face.shared.y, rotation: face.shared.rotation, scaleX: 1, scaleY: 1 }, face.shared);
  face.groups = [...face.groups, group];
  face.selectedGroupIds = [group.id];
  return { group, dropped };
}

/**
 * The text whose letters are exactly what `group` holds; why it cannot be edited
 * when the group holds letters but not exactly one text's; null when it holds none.
 */
export function textOfGroup(face: FaceWork, group: Group): FaceText | string | null {
  const members = new Set(group.objects);
  const texts = face.texts.filter((entry) => entry.objects.some((object) => members.has(object)));
  if (!texts.length) return null;
  const [text] = texts;
  const own = new Set(text.objects);
  if (texts.length > 1 || group.objects.some((object) => !own.has(object))) {
    return 'Cannot edit: letters are merged with other text or artwork here. Move the rest to another group.';
  }
  if (text.objects.some((object) => !members.has(object))) {
    return 'Cannot edit: some letters of this text are in another group or deleted. Move them all back here.';
  }
  return text;
}

/**
 * Re-renders a group's text in place (spec 0049). The group keeps its settings,
 * and the edge the alignment names and the first baseline stay where they were.
 * Replaces objects and lists rather than mutating them, so a snapshot keeps the
 * old text; a failure leaves the face untouched.
 */
export function editText(
  face: FaceWork, groupId: string, fonts: (id: string) => TextFont | undefined, params: TextParams,
): AddedText {
  const group = face.groups.find((entry) => entry.id === groupId);
  const text = group && textOfGroup(face, group);
  if (typeof text === 'string') throw new Error(text);
  if (!group || !text) throw new Error('This text is no longer on the face.');
  const oldFont = fonts(text.params.fontId), font = fonts(params.fontId);
  if (!oldFont || !font) throw new Error('The font for this text is not loaded, so nothing changed.');
  const { objects, dropped, baseline } = renderText(font, params);
  if (!objects.length) {
    throw new Error(`Nothing to save${dropped.length ? `: ${dropped.join('; ')}` : ': the text has no visible glyphs'}`);
  }

  const anchor = (glyphs: Artwork[], y: number): Vec2 => {
    const { min, max } = artworkBounds(glyphs);
    return [params.align === 'left' ? min[0] : params.align === 'right' ? max[0] : (min[0] + max[0]) / 2, y];
  };
  const before = anchor(text.objects, renderText(oldFont, text.params).baseline);
  const after = anchor(objects, baseline);
  // The shift in the text's own frame, carried through rotation and scale into the group's units.
  const [[du, dv]] = placeContour(
    [[before[0] - after[0], before[1] - after[1]]], { ...effectivePlacement(group.placement, face.shared), x: 0, y: 0 },
  );
  const [dx, dy] = toLayerUnits(face.shared, 'group', du, dv);

  const next: Group = {
    ...group,
    objects,
    name: group.name === textName(text.params.text) ? textName(params.text) : group.name,
    placement: { ...group.placement, x: group.placement.x + dx, y: group.placement.y + dy },
  };
  // Same position among the face's objects, which decides overlaps and saved indexes.
  const start = face.objects.indexOf(text.objects[0]);
  face.objects = [...face.objects.slice(0, start), ...objects, ...face.objects.slice(start + text.objects.length)];
  face.texts = face.texts.map((entry) => (entry === text ? { ...entry, params, objects } : entry));
  face.groups = face.groups.map((entry) => (entry === group ? next : entry));
  return { group: next, dropped };
}

/** True when any letter of the group reaches past the face it exports to. */
export function textRunsOffFace(source: MeshData, face: FaceWork, group: Group): boolean {
  const placement = effectivePlacement(group.placement, face.shared);
  const regions = group.objects.flatMap((object) => (object.regions ?? [object.contours])
    .map((region) => region.map((contour) => placeContour(contour, placement))));
  const wall = wraps(group) && knownWall(source, face.wall.triangle);
  if (wall) return runsOffWall(manifoldKernel(), wall, face.frame, regions);
  return runsOffFace(faceTarget(source, face).contours, regions);
}

/**
 * Copy of the authoring state for undo.
 *
 * Groups, placements and lists are copied. Artwork objects and face geometry are
 * shared: nothing mutates them after import, sharing keeps the object identity
 * that groups rely on, and it makes a snapshot cheap enough to take at the start
 * of every drag without hurting frame rate.
 */
export function snapshot(workspace: Workspace): Workspace {
  return {
    activeFaceId: workspace.activeFaceId,
    slots: workspace.slots.map((slot) => ({ ...slot })),
    sourceSlot: workspace.sourceSlot,
    faces: workspace.faces.map((face) => ({
      ...face,
      shared: { ...face.shared },
      artworks: face.artworks.map((a) => ({ ...a })),
      groups: face.groups.map((group) => ({
        ...group, placement: { ...group.placement }, objects: [...group.objects],
        // Layers are edited in place, so a snapshot has to copy each one or undo
        // would restore the array it just changed.
        underprint: (group.underprint ?? []).map((layer) => ({ ...layer })),
        outline: group.outline ? { ...group.outline } : null,
      })),
      selectedGroupIds: [...face.selectedGroupIds],
    })),
  };
}

/**
 * Rebuilds the workspace from a parsed project: each face is re-derived from its
 * triangle, its SVG re-parsed exactly as on import and its texts re-rendered from
 * their parameters, then groups re-link to the fresh objects by index.
 *
 * `fonts` resolves a text's font id; a text whose font is unavailable refuses
 * the project rather than opening it without that text.
 *
 * Reserve saved ids for a byte-stable second save without collisions on the next edit.
 */
export function restoreWorkspace(project: Project, mesh: MeshData, options: RestoreOptions = {}): Workspace {
  const ids = new Map<string, string>();
  const faces = project.faces.map((saved) => {
    const face = createFace(selectFace(mesh, saved.triangle, saved.picker), saved.label, saved.id);
    face.scope = saved.scope;
    face.wall = { ...saved.wall };
    ids.set(saved.id, face.id);
    for (const artwork of saved.artworks) addArtwork(face, artwork.text, artwork.name, artwork.strokeMode, { ...options, parser: artwork.parser });
    face.shared = { ...saved.shared, x: saved.shared.x + face.balance[0], y: saved.shared.y + face.balance[1] };
    for (const text of saved.texts) {
      const font = options.fonts?.(text.fontId);
      if (!font) throw new Error(`${saved.label}: the font needed for text "${textName(text.text)}" is unavailable. Load the font and reopen the project.`);
      appendText(face, text, renderText(font, text).objects);
    }
    face.groups = saved.groups.map((stored) => {
      const members = stored.objectIndexes.map((index) => face.objects[index]).filter((object): object is Artwork => object !== undefined);
      if (members.length !== stored.objectIndexes.length) {
        throw new Error(`${saved.label}: group "${stored.name}" references missing artwork; the SVG or a font may have changed`);
      }
      return {
        ...createGroup(stored.name, members, stored.color, stored.id),
        // The sign of the stored depth is the authority; `direction` is derived, so
        // a file where the two disagree cannot make the row a liar.
        depth: stored.depth, direction: directionOf(stored.depth), visible: stored.visible,
        depthForm: stored.depthForm,
        ...(typeof stored.layerHeight === 'number' && Number.isFinite(stored.layerHeight) && stored.layerHeight > 0
          ? { layerHeight: stored.layerHeight } : {}),
        fillRule: stored.fillRule, placement: { ...stored.placement },
        clearance: stored.clearance ?? 0,
        // A v6 file has no layers and gets none; a stack never comes from a device
        // preference, only from the project (spec 0025).
        underprint: (stored.underprint ?? []).map((layer) => ({ ...layer })),
        outline: stored.outline ? { ...stored.outline } : null,
        wrap: stored.wrap,
        slot: stored.slot,
        restoredDepth: stored.restoredDepth, restoredForm: stored.restoredForm, restoredLayerHeight: stored.restoredLayerHeight,
      };
    });
    readOwnScales(face);
    face.selectedGroupIds = face.groups.length ? [face.groups[0].id] : [];
    return face;
  });
  const active = project.activeFaceId === null ? undefined : ids.get(project.activeFaceId);
  const slots = project.slots.map((slot) => ({ ...slot }));
  const workspace = { faces, activeFaceId: active ?? faces[0]?.id ?? null, slots, sourceSlot: project.sourceSlot };
  markMakerSlots(workspace);
  return workspace;
}

export interface RestoreOptions extends ParseOptions {
  /** Font for a stored text's font id: the bundled font, or one embedded in the project. */
  fonts?: (id: string) => TextFont | undefined;
}

/** `Label: group`, so slicer object lists say which face a body belongs to. */
export function bodyName(face: FaceWork, group: Group): string {
  return `${face.label}: ${group.name}`;
}

/** `<body name> base <n>`: the name an underprint layer's own body carries. */
export function bandName(face: FaceWork, art: ExportGroup): string {
  // A cluster's outline is named after its earliest group (spec 0026).
  if (art.outlineBand) return `${bodyName(face, art.group)} outline`;
  return art.layer === 0 ? bodyName(face, art.group) : `${bodyName(face, art.group)} base ${art.layer}`;
}

/** Appends ` (2)`, ` (3)`, … to repeats, since 3MF consumers key objects by name. */
function unique(name: string, used: Set<string>): string {
  let candidate = name;
  for (let n = 2; used.has(candidate); n++) candidate = `${name} (${n})`;
  used.add(candidate);
  return candidate;
}

export interface Generated {
  /**
   * One body per exported band across every face, uniquely named: a group's
   * insert, then each of its underprint layers (spec 0025), plus one outline
   * band per outlined cluster (spec 0026).
   */
  bodies: ExportBody[];
  /**
   * Clipped bodies with their artwork, from every face, for one pocket cut. Every
   * band of every group is here, insert and layers alike: the pocket is the union
   * of every body the group exports, so the base has a cavity to sit in.
   */
  inserts: { art: ExportGroup; mesh: MeshData; body?: number; wrapped?: true }[];
  /**
   * Source bodies with the pockets of wrapped artwork cut, by body. Those pockets
   * are cut here, together with their inserts, so that the two fit exactly.
   */
  wrapped: Map<number, PocketResult>;
  /**
   * Wrapped artwork that met other artwork on its wall, by body name: the first lost
   * the shared material to the second. Their bodies no longer share any, so the
   * overlap check cannot find them.
   */
  overlaps: [string, string][];
  /** Wrapped artwork that lost everything that way, by body name. */
  covered: string[];
  /** Faces with artwork set to follow the surface that is no longer round, so it was cut straight. */
  straightened: string[];
  /** Bands with surviving geometry but some volume outside their owning body. */
  trimmed: string[];
  /** The same for bands that follow a round wall and reach past the wall that was found. */
  offWall: string[];
  /** Bands that produced no geometry on their face, by body name. */
  missing: string[];
  /** Hidden or zero-depth groups, by body name, which export skips. */
  excluded: { name: string; group: Group; objects: Artwork[] }[];
  /** Outline bands that could not be built, naming the group (spec 0026). */
  notes: string[];
}

export interface WrappedFace {
  face: FaceWork;
  /** What it exports that follows the surface, in drawing order. */
  bodies: ExportGroup[];
}

/** Artwork as it lies on its wall, with the body it stands for. */
interface PlacedOnWall { face: FaceWork; art: ExportGroup; placed: ExportGroup }

/**
 * The walls that wrapped artwork goes into, each once however many faces were
 * picked on it, with all of its artwork in print order. The walls have to be
 * measured. A cut per face would take the second from a part that the first
 * already hollowed out, and lose what they share without a word.
 */
export function artworkOnWalls(source: MeshData, wrapped: WrappedFace[]): { wall: CylinderWall; artwork: PlacedOnWall[] }[] {
  return shareWalls(source, [...new Set(wrapped.map(({ face }) => face.wall.triangle))]).map(({ wall, picks }) => ({
    wall,
    artwork: wrapped.flatMap(({ face, bodies }) => {
      const pick = picks.find(({ triangle }) => triangle === face.wall.triangle);
      return pick ? bodies.map((art) => ({ face, art, placed: onWall(art, face.frame, knownWall(source, pick.triangle)!.wall, pick.at) })) : [];
    }),
  }));
}

/**
 * Clips each face's groups against its chosen source material.
 *
 * A group is one or more bodies (spec 0025): its insert, then one per underprint
 * layer, nearest the face first, each at its own band past the group's depth.
 * The layers join `inserts` so the pocket is cut to the whole stack.
 *
 * Groups that follow a round wall come after the straight ones on their face, and
 * are cut with everything else on that wall.
 * Measure a large model's walls first (`rememberWall`): it takes seconds here.
 */
export async function generateBodies(source: MeshData, faces: FaceWork[], slots?: readonly FilamentSlot[]): Promise<Generated> {
  await kernelReady;
  const m = manifoldKernel();
  const result: Generated = { bodies: [], inserts: [], missing: [], trimmed: [], offWall: [], excluded: [], notes: [], wrapped: new Map(), overlaps: [], covered: [], straightened: [] };
  const used = new Set<string>();
  /** Answers the name the body got, or would have had: nothing left of it puts that on the `lost` list. */
  const add = (face: FaceWork, art: ExportGroup, clipped: ClippedBand | null, rest: { body?: number; wrapped?: true }, lost = result.missing): string => {
    const label = bandName(face, art);
    if (!clipped) { lost.push(label); return label; }
    const name = unique(label, used);
    if (clipped.trimmed) (rest.wrapped ? result.offWall : result.trimmed).push(name);
    const color = slots ? slots[printSlot(art) - 1].color : art.color;
    result.bodies.push({ name, color, mesh: clipped.mesh });
    result.inserts.push({ art, mesh: clipped.mesh, ...rest });
    return name;
  };
  const plans = faces.map((face) => {
    for (const entry of excludedObjects(face.groups)) result.excluded.push({ name: bodyName(face, entry.group), ...entry });
    // Clusters and their bands are planned in the face plane, before any clip, so
    // a band and the bodies it wraps share one edge (spec 0026).
    const asked = face.groups.some((group) => wraps(group) && exportsGroup(group));
    const round = asked ? measureWall(source, face.wall.triangle) : null;
    if (asked && !round) result.straightened.push(face.label);
    const { bodies, notes } = planOutlines(flattenGroups(face.groups, face.shared));
    result.notes.push(...notes.map((note) => `${face.label}: ${note}`));
    const bent = round ? bodies.filter((art) => wraps(art.group)) : [];
    return { face, bodies: bent, planned: bent.length ? bodies.filter((art) => !wraps(art.group)) : bodies };
  });

  const wrapped = plans.filter(({ bodies }) => bodies.length);
  const cuts = new Map<ExportGroup, { clipped: ClippedBand | null; body: number }>();
  const overlapping: [PlacedOnWall, PlacedOnWall][] = [];
  const { meshes, byTriangle } = wrapped.length ? sourceBodies(source) : { meshes: [], byTriangle: [] };
  for (const { wall, artwork } of wrapped.length ? artworkOnWalls(source, wrapped) : []) {
    const body = byTriangle[artwork[0].face.wall.triangle], before = result.wrapped.get(body);
    const solid = solidFromMesh(m, meshes[body]), pocketed = before && solidFromMesh(m, before.mesh);
    try {
      const cut = wrapInlay(m, solid, wall, artwork.map(({ placed }) => placed), pocketed);
      cut.inserts.forEach((clipped, i) => cuts.set(artwork[i].art, { clipped, body }));
      result.wrapped.set(body, cut.body);
      overlapping.push(...cut.overlaps.map(([under, over]): [PlacedOnWall, PlacedOnWall] => [artwork[under], artwork[over]]));
    } finally {
      solid.delete();
      pocketed?.delete();
    }
  }

  const names = new Map<ExportGroup, string>();
  for (const { face, bodies, planned } of plans) {
    if (planned.length) {
      const target = faceTarget(source, face);
      const solid = solidFromMesh(m, target.mesh);
      try {
        for (const art of planned) add(face, art, clipBand(m, solid, face.frame, target.contours, art, target.body !== undefined), { body: target.body });
      } finally {
        solid.delete();
      }
    }
    for (const art of bodies) {
      const { clipped, body } = cuts.get(art)!, covered = overlapping.some(([under]) => under.art === art);
      names.set(art, add(face, art, clipped, { body, wrapped: true }, covered ? result.covered : result.missing));
    }
  }
  result.overlaps = overlapping.map(([under, over]) => [names.get(under.art)!, names.get(over.art)!]);
  return result;
}
