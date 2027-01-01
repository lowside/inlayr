/**
 * Project save/open.
 *
 * One JSON document holding the model and, per selected face, the SVG text, the
 * typed texts and the authoring state (groups, placements, stroke mode).
 * Geometry is never stored: a face's SVG text and text parameters are the single
 * source of truth for its artwork, and groups reference objects by index into
 * them (SVG objects first, then each text's glyphs), so a project re-renders to
 * exactly the state that was saved. Loaded font files are embedded; the bundled
 * font is referenced by id.
 *
 * Pure: no DOM, no filesystem. The app supplies the bytes to embed.
 */

import { WALL_PICKER } from './cylinder-pick.js';
import { FACE_PICKER } from './faces.js';
import { directionOf } from './groups.js';
import { assignSlots, sourcePalette, validateSlots, visitPaints } from './filaments.js';
import type { FilamentSlot, Group, Outline, OutlineEdges, Placement, UnderLayer } from './groups.js';
import type { DepthForm } from './depth-form.js';
import type { WallPick } from './round-wall.js';
import { ARTWORK_PARSER } from './svg-artwork.js';
import type { StrokeMode } from './svg-artwork.js';
import type { TextParams } from './text.js';

/**
 * 17: each face keeps the triangle its round wall is found from, and each group
 *     whether it follows that wall (spec 0047).
 * 16: each face names the rule its triangles are found with (spec 0004).
 * 15: STL and 3MF models read correctly, and every artwork records its SVG reading (spec 0048).
 * 14: the current SVG reading skips shapes the file does not show (spec 0039 Part 2).
 * 13: each artwork can pin the SVG reading it was saved with (spec 0039 Part 1).
 * 12: preserve the active depth form and the exact ruler at exclusion.
 * 11: additive exclusion restoration: restoredDepth and restoredForm per group (spec 0042 §3, AC8).
 * 10: project filament slots and one-based print assignments (spec 0009).
 * 9: ordered artworks, each with its own stroke mode (spec 0034 C2).
 * 8: each face chooses owning-body or whole-source clipping (spec 0032).
 * 7: groups carry `underprint` base layers (spec 0025) and an optional cluster
 *    outline band (spec 0026).
 * 6: placement scale is per axis (`scaleX`/`scaleY`), so artwork can stretch.
 * 5: group depth is signed (negative carves inward), so the sign is the direction.
 * 4: per-group clearance offset.
 * 3: faces carry typed texts and the project embeds loaded fonts.
 * 2: several faces, each with its own artwork. Older versions migrate on open.
 */
export const PROJECT_VERSION = 17;

export type ClipScope = 'owning-body' | 'whole-source';

export interface ProjectModel {
  name: string;
  /** Base64 of the model file, so a project does not depend on a path. */
  data: string;
  /** SHA-256 of the decoded model bytes, to detect a corrupt or edited file. */
  sha256: string;
  /** Set when the faces stand on v0.2.0's reading of an odd text STL (spec 0048). */
  reading?: ModelReading;
}

export type ModelReading = 'v0.2.0';

/** Pre-v9 single artwork; kept for migration only. */
interface ProjectArtwork {
  name: string;
  text: string;
}

/** One artwork entry in the ordered per-face list (v9+, spec 0034 C2). */
export interface ProjectArtworkEntry {
  name: string;
  /** The SVG source text, unchanged. */
  text: string;
  strokeMode: StrokeMode;
  /** `ARTWORK_PARSER` its object indexes were made with. */
  parser: number;
}

/** A typed text: the parameters it renders from, never its outlines. */
export type ProjectText = TextParams;

/** A font file the user loaded, embedded so the project opens on any machine. */
export interface ProjectFont {
  id: string;
  name: string;
  /** Base64 of the font file. */
  data: string;
}

export interface ProjectGroup {
  id: string;
  name: string;
  color: string;
  /** Signed: negative carves into the part, positive stands proud of it. */
  depth: number;
  depthForm?: DepthForm;
  /** Optional printer-layer ruler; absent uses the device default. */
  layerHeight?: number;
  /** Written for older readers; always agrees with the sign of `depth`. */
  direction: Group['direction'];
  visible: boolean;
  fillRule: Group['fillRule'];
  placement: Placement;
  /** Indexes into the parsed artwork's object list. */
  objectIndexes: number[];
  /** Clearance offset in mm; absent in v3 files, default 0. */
  clearance?: number;
  /**
   * Base layers stacked past `depth`, nearest the insert first; absent or empty
   * means none (v7, spec 0025). Each is a colour volume with its own body, so the
   * stack has to travel with the project rather than with a device preference.
   */
  underprint?: UnderLayer[];
  /**
   * Cluster outline band (v7, spec 0026); absent or null means none. The
   * cluster itself is never stored: it is derived from the sections on every generate.
   */
  outline?: Outline | null;
  /** Follow the surface of a round wall (v17, spec 0047). The wall itself is found again on open. */
  wrap: boolean;
  /** Absent until default assignment during serialization or v9 migration. */
  slot?: number;
  /**
   * Signed depth from before the group was excluded (spec 0042 §3, AC8).
   * Absent means no restoration data; Include on shows an explicit entry field.
   */
  restoredDepth?: number;
  /** Depth-entry form active when the group was excluded. */
  restoredForm?: DepthForm;
  restoredLayerHeight?: number;
}

export interface ProjectFace {
  id: string;
  label: string;
  /**
   * The face's first triangle. The model is hash-checked, so the flat region and
   * its frame re-derive exactly from this one index and `picker`; storing every
   * triangle would only bloat the file.
   */
  triangle: number;
  /** `FACE_PICKER` its triangles are found with (v16). Always written, so its meaning cannot shift. */
  picker: number;
  /** The triangle the face was picked by, and the `WALL_PICKER` that finds its round wall (v17). */
  wall: WallPick;
  scope: ClipScope;
  /**
   * Ordered artwork list (v9+). Objects concatenate in artwork order, then text
   * glyphs; `groups[].objectIndexes` are indices into that concatenated list.
   */
  artworks: ProjectArtworkEntry[];
  shared: Placement;
  groups: ProjectGroup[];
  /** Texts in the order they were added; their glyphs follow the SVG's objects. */
  texts: ProjectText[];
}

export interface Project {
  version: number;
  model: ProjectModel;
  faces: ProjectFace[];
  activeFaceId: string | null;
  /** Loaded fonts some text uses; the bundled font is never embedded. */
  fonts: ProjectFont[];
  slots: FilamentSlot[];
  sourceSlot: number;
}

/** The per-face state the app holds; `FaceWork` satisfies it. */
export interface SerializeFace {
  id: string;
  label: string;
  triangles: number[];
  picker: number;
  wall: WallPick;
  scope: ClipScope;
  /** Ordered artwork entries; each carries its SVG text and stroke mode. */
  artworks: ProjectArtworkEntry[];
  /** Measured from the middle of the face, as the app shows it. */
  shared: Placement;
  /** The point the file measures `shared` from (ADR-0045). */
  balance: [number, number];
  objects: Group['objects'];
  groups: Group[];
  texts: { params: TextParams }[];
}

export interface SerializeInput {
  model: { name: string; bytes: Uint8Array; reading?: ModelReading };
  faces: SerializeFace[];
  activeFaceId: string | null;
  /** Loaded font files available to embed; only those a text uses are written. */
  fonts?: { id: string; name: string; bytes: Uint8Array }[];
  /** Filament slot table (spec 0009). */
  slots?: FilamentSlot[];
  /** 1-based slot for the source body (spec 0009). */
  sourceSlot?: number;
}

/**
 * Serializes state to a canonical JSON string.
 *
 * Fields are written in a fixed order and numbers are rounded, so saving the same
 * state twice produces byte-identical output and project files diff cleanly.
 */
export async function serialize(input: SerializeInput): Promise<string> {
  const used = new Set(input.faces.flatMap((face) => face.texts.map((text) => text.params.fontId)));
  const project: Project = {
    version: PROJECT_VERSION,
    model: {
      name: input.model.name,
      data: base64(input.model.bytes),
      sha256: await sha256(input.model.bytes),
      reading: input.model.reading,
    },
    faces: input.faces.map((face) => ({
      id: face.id,
      label: face.label,
      triangle: face.triangles[0],
      picker: face.picker,
      wall: { triangle: face.wall.triangle, picker: face.wall.picker },
      scope: face.scope,
      artworks: face.artworks.map(({ name, text, strokeMode, parser }) => ({ name, text, strokeMode, parser })),
      shared: roundPlacement({ ...face.shared, x: face.shared.x - face.balance[0], y: face.shared.y - face.balance[1] }),
      groups: face.groups.map((group) => ({
        id: group.id,
        name: group.name,
        color: group.color,
        // The count is derived. Keep both operands exact, even for sub-micron
        // fractions and products like 3 × 0.1.
        depth: group.depth,
        depthForm: group.depthForm,
        layerHeight: group.layerHeight,
        // Derived on write, so a file can never record a direction its depth denies.
        direction: directionOf(group.depth),
        visible: group.visible,
        fillRule: group.fillRule,
        placement: roundPlacement(group.placement),
        objectIndexes: group.objects.map((object) => face.objects.indexOf(object)),
        clearance: round(group.clearance),
        underprint: (group.underprint ?? []).map(roundLayer),
        outline: writeOutline(group.outline),
        wrap: group.wrap,
        slot: group.slot,
        restoredDepth: group.restoredDepth,
        restoredForm: group.restoredForm,
        restoredLayerHeight: group.restoredLayerHeight,
      })),
      texts: face.texts.map(({ params }) => ({
        text: params.text,
        fontId: params.fontId,
        size: round(params.size),
        spacing: round(params.spacing),
        align: params.align,
      })),
    })),
    activeFaceId: input.activeFaceId,
    fonts: (input.fonts ?? []).filter((font) => used.has(font.id)).map((font) => ({ id: font.id, name: font.name, data: base64(font.bytes) })),
    slots: input.slots?.length ? input.slots.map(({ color, name }) => ({ color, name })) : sourcePalette().slots,
    sourceSlot: input.sourceSlot ?? 1,
  };
  assignSlots(project);
  validateSlots(project);
  return `${JSON.stringify(project, null, 2)}\n`;
}

export interface ParsedProject {
  /** The version it was saved with; `project` is migrated. */
  version: number;
  project: Project;
  modelBytes: Uint8Array;
  /** Embedded font files, decoded, for the caller to parse before restoring texts. */
  fonts: { id: string; name: string; bytes: Uint8Array }[];
}

type GroupV16 = Omit<ProjectGroup, 'wrap'>;
type FaceV16 = Omit<ProjectFace, 'wall' | 'groups'> & { groups: GroupV16[] };
type ProjectV16 = Omit<Project, 'faces'> & { faces: FaceV16[] };
type FaceV15 = Omit<FaceV16, 'picker'>;
type ProjectV15 = Omit<Project, 'faces'> & { faces: FaceV15[] };
/** Until version 15 an artwork could leave its reading out. */
type FaceV14 = Omit<FaceV15, 'artworks'> & { artworks: (Omit<ProjectArtworkEntry, 'parser'> & { parser?: number })[] };
type ProjectV14 = Omit<Project, 'faces'> & { faces: FaceV14[] };
type ProjectV9 = Omit<ProjectV14, 'slots' | 'sourceSlot'>;
type FaceV8 = Omit<FaceV15, 'artworks'> & { artwork: ProjectArtwork | null; strokeMode: StrokeMode };
type ProjectV8 = Omit<ProjectV9, 'faces'> & { faces: FaceV8[] };

/** Version 1 layout: one artwork and its groups, on at most one face. */
interface ProjectV1 {
  version: 1;
  model: ProjectModel;
  artwork: ProjectArtwork;
  strokeMode: StrokeMode;
  shared: Placement;
  groups: GroupV16[];
  /** Triangle index of the selected face, or null when none was selected. */
  face: number | null;
}

/**
 * Lifts a version 1 project into one face labelled "Face 1".
 *
 * Artwork now belongs to a face, so a version 1 file saved before any face was
 * picked has nowhere to put its artwork; refusing it says so instead of
 * silently opening an empty project.
 */
function migrateV1(project: ProjectV1): ProjectV8 {
  if (project.face === null) {
    throw new Error('This version 1 project was saved before a face was selected; open its model and SVG directly');
  }
  return {
    version: 2,
    model: project.model,
    faces: [{
      id: 'face-1',
      label: 'Face 1',
      triangle: project.face,
      scope: 'whole-source',
      artwork: project.artwork,
      strokeMode: project.strokeMode,
      shared: project.shared,
      groups: project.groups,
      texts: [],
    }],
    activeFaceId: 'face-1',
    fonts: [],
  };
}

/** Version 2 had no texts and no fonts. */
function migrateV2(project: ProjectV8): ProjectV8 {
  return { ...project, version: 3, faces: project.faces.map((face) => ({ ...face, texts: face.texts ?? [] })), fonts: project.fonts ?? [] };
}

/** Version 3 had no per-group clearance. */
function migrateV3(project: ProjectV8): ProjectV8 {
  return {
    ...project,
    version: 4,
    faces: project.faces.map((face) => ({
      ...face,
      groups: face.groups.map((group) => ({ ...group, clearance: group.clearance ?? 0 })),
    })),
  };
}

/**
 * Version 4 kept direction in its own field beside an unsigned depth. The sign now
 * carries the direction, so an old inward group has to become a negative depth or
 * it would silently flip to an outward block on open.
 */
function migrateV4(project: ProjectV8): ProjectV8 {
  return {
    ...project,
    version: 5,
    faces: project.faces.map((face) => ({
      ...face,
      groups: face.groups.map((group) => ({
        ...group,
        depth: group.direction === 'inward' ? -Math.abs(group.depth) : Math.abs(group.depth),
        clearance: group.clearance ?? 0,
      })),
    })),
  };
}

/**
 * Version 6 had no underprint layers and no outline. Absent means none, and the
 * geometry of such a group is byte-identical to what version 6 built for it
 * (specs 0025, 0026).
 */
function migrateV6(project: ProjectV8): ProjectV8 {
  return {
    ...project,
    version: 7,
    faces: project.faces.map((face) => ({
      ...face,
      groups: face.groups.map((group) => ({ ...group, underprint: group.underprint ?? [], outline: group.outline ?? null })),
    })),
  };
}

/** Preserve existing prints: only newly picked faces default to owning-body. */
function migrateV7(project: ProjectV8): ProjectV8 {
  return {
    ...project,
    version: 8,
    faces: project.faces.map((face) => ({ ...face, scope: 'whole-source' })),
  };
}

function migrateV8(project: ProjectV8): ProjectV9 {
  return {
    ...project,
    version: 9,
    faces: project.faces.map(({ artwork, strokeMode, ...face }) => ({
      ...face, artworks: artwork ? [{ ...artwork, strokeMode }] : [],
    })),
  };
}

function migrateV9(project: ProjectV9, sourceColor?: string): ProjectV14 {
  const mapped = { ...project, version: 10, ...sourcePalette(sourceColor) };
  visitPaints(mapped.faces, (paint) => { delete paint.slot; });
  assignSlots(mapped);
  return mapped;
}

/**
 * Version 10 → 11: additive restoration fields. No data moves; absent
 * `restoredDepth`/`restoredForm` means "no saved depth" (spec 0042 §3, AC8).
 */
function migrateV10(project: ProjectV14): ProjectV14 {
  for (const face of project.faces) {
    for (const group of face.groups) {
      delete group.restoredDepth;
      delete group.restoredForm;
    }
  }
  return { ...project, version: 11 };
}

/** v11 knew the excluded form, but only saved explicit rulers. A missing
 * layer ruler cannot be inferred from this device's current preferences. */
function migrateV11(project: ProjectV14): ProjectV14 {
  for (const face of project.faces) {
    for (const group of face.groups) {
      delete group.depthForm;
      if (group.depth !== 0 || group.restoredDepth === undefined) continue;
      group.depthForm = group.restoredForm;
      group.restoredLayerHeight = group.layerHeight;
    }
  }
  return { ...project, version: 12 };
}

/** Groups hold object indexes, so an older SVG keeps the reading that made them. */
function migrateV12(project: ProjectV14): ProjectV14 {
  return {
    ...project,
    version: 13,
    faces: project.faces.map((face) => ({ ...face, artworks: face.artworks.map((artwork) => ({ ...artwork, parser: 1 })) })),
  };
}

/** Version 13 left the reading out when it was the current one, which was 2. */
function migrateV13(project: ProjectV14): ProjectV14 {
  return {
    ...project,
    version: 14,
    faces: project.faces.map((face) => ({ ...face, artworks: face.artworks.map((artwork) => ({ ...artwork, parser: artwork.parser ?? 2 })) })),
  };
}

/** Version 14 left the reading out when it was the current one, which was 3. */
function migrateV14(project: ProjectV14): ProjectV15 {
  return {
    ...project,
    version: 15,
    faces: project.faces.map((face) => ({ ...face, artworks: face.artworks.map((artwork) => ({ ...artwork, parser: artwork.parser ?? 3 })) })),
  };
}

/** Until version 16 a face grew from the clicked triangle; its artwork was placed on that area. */
function migrateV15(project: ProjectV15): ProjectV16 {
  return { ...project, version: 16, faces: project.faces.map((face) => ({ ...face, picker: 1 })) };
}

/** Until version 17 all artwork was cut straight in, and it still is. */
function migrateV16(project: ProjectV16): Project {
  return {
    ...project,
    version: 17,
    faces: project.faces.map((face) => ({
      ...face, wall: { triangle: face.triangle, picker: 1 }, groups: face.groups.map((group) => ({ ...group, wrap: false })),
    })),
  };
}

function validateDepthEntry(group: ProjectGroup): void {
  if (group.depthForm !== 'distance' && group.depthForm !== 'printer-layers') delete group.depthForm;
  const height = group.restoredLayerHeight;
  if (group.depth === 0 && group.restoredDepth !== undefined && Number.isFinite(group.restoredDepth)
    && group.restoredDepth !== 0 && Math.abs(group.restoredDepth) <= 100
    && (group.restoredForm === 'distance' || group.restoredForm === 'printer-layers')
    && (height === undefined ? group.restoredForm === 'distance' : Number.isFinite(height) && height > 0)) return;
  delete group.restoredDepth;
  delete group.restoredForm;
  delete group.restoredLayerHeight;
}

/** Version 5 placements carried one `scale`. Version 6 scales each axis on its
 * own, so an old placement becomes `scaleX = scaleY = scale`.
 */
function migrateV5(project: ProjectV5): ProjectV8 {
  return {
    ...project,
    version: 6,
    faces: project.faces.map((face) => ({
      ...face,
      shared: splitScale(face.shared),
      groups: face.groups.map((group) => ({ ...group, placement: splitScale(group.placement) })),
    })),
  };
}

/** Old layout: one `scale` beside x/y/rotation. */
interface PlacementV5 extends Omit<Placement, 'scaleX' | 'scaleY'> {
  scale: number;
}

/** Old layout: a group placement carrying the single `scale`. */
interface ProjectGroupV5 extends Omit<GroupV16, 'placement'> {
  placement: PlacementV5;
}

/** A version 5 file: every placement still carries the single `scale`. */
interface ProjectV5 {
  version: number;
  model: ProjectModel;
  faces: (Omit<FaceV8, 'shared' | 'groups'> & { shared: PlacementV5; groups: ProjectGroupV5[] })[];
  activeFaceId: string | null;
  fonts: ProjectFont[];
}

function splitScale(placement: PlacementV5): Placement {
  const { scale, ...rest } = placement;
  return { ...rest, scaleX: scale, scaleY: scale };
}

/**
 * Parses and validates a project, migrating older versions to the current one.
 *
 * Refuses a newer version outright rather than loading part of it, and rejects a
 * model whose bytes do not match the recorded hash.
 */
export async function parse(text: string, sourceColor?: string): Promise<ParsedProject> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error('Not a project file. Choose an .inlayr file. Load an STL or 3MF from the Model row.');
  }
  const stored = raw as Partial<Project & ProjectV1>;
  if (typeof stored.version !== 'number') throw new Error('Project has no version');
  if (stored.version > PROJECT_VERSION) {
    throw new Error(`Project was saved by a newer version (${stored.version} > ${PROJECT_VERSION})`);
  }
  if (stored.version === 1) {
    if (!stored.model || !stored.artwork || !Array.isArray(stored.groups)) {
      throw new Error('Project is missing the model, artwork or groups');
    }
  } else if (!stored.model || !Array.isArray(stored.faces)) {
    throw new Error('Project is missing the model or faces');
  }
  const modelBytes = decodeBase64(stored.model.data ?? '');
  if (await sha256(modelBytes) !== stored.model.sha256) {
    throw new Error('Project model data does not match its recorded hash');
  }
  let data = raw;
  if (stored.version === 1) data = migrateV1(data as ProjectV1);
  if (stored.version < 3) data = migrateV2(data as ProjectV8);
  if (stored.version < 4) data = migrateV3(data as ProjectV8);
  if (stored.version < 5) data = migrateV4(data as ProjectV8);
  if (stored.version < 6) data = migrateV5(data as ProjectV5);
  if (stored.version < 7) data = migrateV6(data as ProjectV8);
  if (stored.version < 8) data = migrateV7(data as ProjectV8);
  if (stored.version < 9) data = migrateV8(data as ProjectV8);
  if (stored.version < 10) data = migrateV9(data as ProjectV9, sourceColor);
  if (stored.version < 11) data = migrateV10(data as ProjectV14);
  if (stored.version < 12) data = migrateV11(data as ProjectV14);
  if (stored.version < 13) data = migrateV12(data as ProjectV14);
  if (stored.version < 14) data = migrateV13(data as ProjectV14);
  if (stored.version < 15) data = migrateV14(data as ProjectV14);
  if (stored.version < 16) data = migrateV15(data as ProjectV15);
  const project = stored.version < 17 ? migrateV16(data as ProjectV16) : data as Project;
  validateSlots(project);
  if (project.model.reading !== undefined && project.model.reading !== 'v0.2.0') {
    throw new Error(`Project was saved by a newer inlayr (its model uses reading ${project.model.reading})`);
  }
  for (const face of project.faces) {
    for (const group of face.groups) validateDepthEntry(group);
    if (face.scope !== 'owning-body' && face.scope !== 'whole-source') {
      throw new Error(`${face.label}: invalid clipping scope`);
    }
    if (!Number.isInteger(face.picker) || face.picker < 1 || face.picker > FACE_PICKER) throw new Error(`${face.label}: unknown face selection rule`);
    if (!Number.isInteger(face.wall?.triangle) || !Number.isInteger(face.wall.picker) || face.wall.picker < 1 || face.wall.picker > WALL_PICKER) {
      throw new Error(`${face.label}: unknown round wall rule`);
    }
    for (const group of face.groups) if (typeof group.wrap !== 'boolean') throw new Error(`${face.label}: ${group.name} does not say whether it follows the surface`);
    for (const { name, parser } of face.artworks) {
      if (!Number.isInteger(parser) || parser < 1) throw new Error(`${face.label}: ${name} has an unknown SVG reading`);
      if (parser > ARTWORK_PARSER) throw new Error(`Project was saved by a newer inlayr (${face.label}: ${name} uses SVG reading ${parser})`);
    }
  }
  const fonts = project.fonts.map((font) => ({ id: font.id, name: font.name, bytes: decodeBase64(font.data) }));
  return { project, version: stored.version, modelBytes, fonts };
}

function round(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : 0;
}

/**
 * A stored base layer, rounded like every other number so a second save is
 * byte-identical. `material` is omitted when empty rather than written as "".
 */
function roundLayer(layer: UnderLayer): UnderLayer {
  const stored: UnderLayer = { thickness: round(layer.thickness), color: layer.color };
  if (layer.material) stored.material = layer.material;
  if (layer.slot !== undefined) stored.slot = layer.slot;
  return stored;
}

const EDGES: readonly OutlineEdges[] = ['outer', 'inner', 'both'];

/**
 * A group's outline as the file holds it, or null when it has none.
 *
 * A width that is not a positive finite number is written as `null`: an outline
 * file with `width: 0` and an absent outline mean the same thing, and one form is
 * enough.
 */
function writeOutline(outline: Outline | null): Outline | null {
  if (!outline || !(outline.width > 0) || !Number.isFinite(outline.width)) return null;
  const stored: Outline = {
    width: round(outline.width),
    color: outline.color,
    edges: EDGES.includes(outline.edges) ? outline.edges : 'outer',
  };
  if (outline.material) stored.material = outline.material;
  if (outline.slot !== undefined) stored.slot = outline.slot;
  return stored;
}

function roundPlacement(placement: Placement): Placement {
  return {
    x: round(placement.x),
    y: round(placement.y),
    rotation: round(placement.rotation),
    scaleX: round(placement.scaleX),
    scaleY: round(placement.scaleY),
  };
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
