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

import { selectFace } from './faces.js';
import type { FaceSelection } from './faces.js';
import { clipArtwork, planOutlines } from './geometry.js';
import type { Frame } from './geometry.js';
import {
  createGroup, defaultPlacement, directionOf, effectivePlacement, excludedObjects, exportsGroup, faceExtent, fitScale,
  flattenGroups, centerArtwork, groupsFromSvg, relativePlacement,
} from './groups.js';
import type { ExportGroup, Group, Placement } from './groups.js';
import type { MeshData } from './mesh.js';
import type { Project } from './project.js';
import { parseArtwork } from './svg-artwork.js';
import type { Artwork, ParseOptions, ParsedArtwork, StrokeMode } from './svg-artwork.js';
import { renderText, TEXT_COLOR, textName } from './text.js';
import type { TextFont, TextParams } from './text.js';
import type { ExportBody } from './threemf.js';
import type { Vec2 } from 'manifold-3d';

/** A typed text on a face: its parameters and the glyph objects they rendered to. */
export interface FaceText {
  params: TextParams;
  objects: Artwork[];
}

export interface FaceWork {
  /** Stable for the session; persisted so the active face survives a save. */
  id: string;
  /** User-editable; prefixes every body name this face exports. */
  label: string;
  triangles: number[];
  frame: Frame;
  contours: Vec2[][];
  objects: Artwork[];
  groups: Group[];
  /** Placement composed over every group on this face; fitting one face never moves another. */
  shared: Placement;
  svgText: string | null;
  svgName: string;
  strokeMode: StrokeMode;
  /** Stroke-only paths in the SVG, so the UI offers the stroke selector only when it matters. */
  strokeObjects: number;
  /**
   * Texts in the order they were added. Their objects follow the SVG's in
   * `objects`, so group object indexes survive a save and re-render.
   */
  texts: FaceText[];
  selectedGroupIds: string[];
}

export interface Workspace {
  faces: FaceWork[];
  activeFaceId: string | null;
}

let nextFace = 1;

export function createFace(selection: FaceSelection, label: string): FaceWork {
  return {
    id: `face-${nextFace++}`, label,
    triangles: selection.triangles, frame: selection.frame, contours: selection.contours,
    objects: [], groups: [], shared: defaultPlacement(),
    svgText: null, svgName: 'artwork.svg', strokeMode: 'fill', strokeObjects: 0, texts: [], selectedGroupIds: [],
  };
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

/** Appends a face for the selection and makes it active. */
export function addFace(workspace: Workspace, selection: FaceSelection): FaceWork {
  const face = createFace(selection, nextLabel(workspace.faces));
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
 * Replaces a face's SVG artwork with a freshly parsed SVG, grouped, centred and
 * fitted to that face. Throws before touching the face when the SVG is unusable.
 *
 * Text groups survive and stay where they were on the face, since the shared
 * layer they sit under is re-fitted. A group mixing SVG and text objects is
 * rebuilt from the SVG like any other, and a text left in no group is dropped.
 */
export function importArtwork(face: FaceWork, text: string, name: string, strokeMode: StrokeMode, options: ParseOptions = {}): ParsedArtwork {
  const parsed = parseArtwork(text, { ...options, strokeMode });
  if (!parsed.objects.length) throw new Error('SVG contains no supported shapes');
  // Group first: that aligns layers parked outside the artboard, so the
  // centring below measures the artwork that actually composes the image.
  const groups = groupsFromSvg(parsed.objects, parsed.groups.map((group) => group.name), parsed.offCanvasGroups, parsed.viewport);
  const visible = groups.filter(exportsGroup).flatMap((group) => group.objects);
  const fitted = visible.length ? visible : parsed.objects;
  centerArtwork(parsed.objects, fitted);
  const textObjects = new Set(face.texts.flatMap((text) => text.objects));
  const textGroups = face.groups.filter((group) => group.objects.length && group.objects.every((object) => textObjects.has(object)));
  const grouped = new Set(textGroups.flatMap((group) => group.objects));
  const texts = face.texts.filter((text) => text.objects.some((object) => grouped.has(object)));
  // SVG user units are usually hundreds of millimetres; start at a size that fits.
  const fittedScale = fitScale(fitted, faceExtent(face.contours));
  const shared = { ...defaultPlacement(), scaleX: fittedScale, scaleY: fittedScale };
  face.groups = [
    ...groups,
    ...textGroups.map((group) => ({ ...group, placement: relativePlacement(effectivePlacement(group.placement, face.shared), shared) })),
  ];
  face.objects = [...parsed.objects, ...texts.flatMap((text) => text.objects)];
  face.texts = texts;
  face.shared = shared;
  face.svgText = text;
  face.svgName = name;
  face.strokeMode = strokeMode;
  face.strokeObjects = parsed.strokeObjects;
  face.selectedGroupIds = groups.length ? [groups[0].id] : [];
  return parsed;
}

/** Appends a rendered text after every existing object, so earlier indexes never move. */
function appendText(face: FaceWork, params: TextParams, objects: Artwork[]): void {
  face.objects = [...face.objects, ...objects];
  face.texts = [...face.texts, { params: { ...params }, objects }];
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
    faces: workspace.faces.map((face) => ({
      ...face,
      shared: { ...face.shared },
      groups: face.groups.map((group) => ({
        ...group, placement: { ...group.placement }, objects: [...group.objects],
        // Layers are edited in place, so a snapshot has to copy each one or undo
        // would restore the array it just changed.
        underprint: (group.underprint ?? []).map((layer) => ({ ...layer })),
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
 * Restored groups and faces get fresh ids, so new groups created this session
 * cannot collide with ids that came from the file.
 */
export function restoreWorkspace(project: Project, mesh: MeshData, options: RestoreOptions = {}): Workspace {
  const ids = new Map<string, string>();
  const faces = project.faces.map((saved) => {
    const face = createFace(selectFace(mesh, saved.triangle), saved.label);
    ids.set(saved.id, face.id);
    if (saved.artwork) importArtwork(face, saved.artwork.text, saved.artwork.name, saved.strokeMode, options);
    for (const text of saved.texts) {
      const font = options.fonts?.(text.fontId);
      if (!font) throw new Error(`${saved.label}: the font needed for text "${textName(text.text)}" is unavailable. Load the font and reopen the project.`);
      appendText(face, text, renderText(font, text).objects);
    }
    face.strokeMode = saved.strokeMode;
    face.groups = saved.groups.map((stored) => {
      const members = stored.objectIndexes.map((index) => face.objects[index]).filter((object): object is Artwork => object !== undefined);
      if (members.length !== stored.objectIndexes.length) {
        throw new Error(`${saved.label}: group "${stored.name}" references missing artwork; the SVG or a font may have changed`);
      }
      return {
        ...createGroup(stored.name, members, stored.color),
        // The sign of the stored depth is the authority; `direction` is derived, so
        // a file where the two disagree cannot make the row a liar.
        depth: stored.depth, direction: directionOf(stored.depth), visible: stored.visible,
        ...(typeof stored.layerHeight === 'number' && Number.isFinite(stored.layerHeight) && stored.layerHeight > 0
          ? { layerHeight: stored.layerHeight } : {}),
        fillRule: stored.fillRule, placement: { ...stored.placement },
        clearance: stored.clearance ?? 0,
        // A v6 file has no layers and gets none; a stack never comes from a device
        // preference, only from the project (spec 0025).
        underprint: (stored.underprint ?? []).map((layer) => ({ ...layer })),
        outline: stored.outline ? { ...stored.outline } : null,
      };
    });
    face.shared = { ...saved.shared };
    face.selectedGroupIds = face.groups.length ? [face.groups[0].id] : [];
    return face;
  });
  const active = project.activeFaceId === null ? undefined : ids.get(project.activeFaceId);
  return { faces, activeFaceId: active ?? faces[0]?.id ?? null };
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
  inserts: { art: ExportGroup; mesh: MeshData }[];
  /** Bands that produced no geometry on their face, by body name. */
  missing: string[];
  /** Hidden or zero-depth groups, by body name, which export skips. */
  excluded: { name: string; group: Group; objects: Artwork[] }[];
  /** Outline bands that could not be built, naming the group (spec 0026). */
  notes: string[];
}

/**
 * Clips every face's groups against the one source, face by face.
 *
 * A group is one or more bodies (spec 0025): its insert, then one per underprint
 * layer, nearest the insert first, each at its own band past the group's depth.
 * The layers join `inserts` so the pocket is cut to the whole stack.
 */
export async function generateBodies(source: MeshData, faces: FaceWork[]): Promise<Generated> {
  const result: Generated = { bodies: [], inserts: [], missing: [], excluded: [], notes: [] };
  const used = new Set<string>();
  for (const face of faces) {
    for (const entry of excludedObjects(face.groups)) result.excluded.push({ name: bodyName(face, entry.group), ...entry });
    // Clusters and their bands are planned in the face plane, before any clip, so
    // a band and the bodies it wraps share one edge (spec 0026).
    const { bodies: planned, notes } = planOutlines(flattenGroups(face.groups, face.shared));
    result.notes.push(...notes.map((note) => `${face.label}: ${note}`));
    for (const art of planned) {
      const mesh = await clipArtwork(source, face.frame, face.contours, art);
      const name = bandName(face, art);
      // A layer whose material is gone on a chamfer vanishes exactly where the
      // insert does; name it like any other empty body rather than dropping it.
      if (!mesh) { result.missing.push(name); continue; }
      result.bodies.push({ name: unique(name, used), color: art.color, mesh });
      result.inserts.push({ art, mesh });
    }
  }
  return result;
}
