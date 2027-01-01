/**
 * The model a job stands on (spec 0048): a file loaded now, or the one a project
 * or draft holds. A project from before version 15 may have been read wrongly;
 * it opens corrected, with notices that say what to check. A text STL that the
 * correction would make worse stays as v0.2.0 read it.
 */

import { manifoldKernel, solidFromMesh } from './geometry.js';
import { wraps } from './groups.js';
import { bounds, hasInsideOutBody, triangleNormal } from './mesh.js';
import type { MeshData } from './mesh.js';
import { newFiles } from './new-files.js';
import type { ModelReading, ParsedProject, Project, ProjectFace } from './project.js';
import { measureWall } from './round-wall.js';
import { parseStl, readSavedStl, readStlAsV020 } from './stl.js';
import type { SavedStl } from './stl.js';
import { textName } from './text.js';
import { mergeMeshes, read3mf } from './threemf.js';
import type { LeftOutPart, TurnedObject } from './threemf.js';
import { jobTarget, restoreWorkspace } from './workspace.js';
import type { RestoreOptions, Workspace } from './workspace.js';

export interface ModelNotice {
  text: string;
  /** The first face to check. */
  face?: { id: string; label: string };
}

export interface NewModel {
  mesh: MeshData;
  leftOut: LeftOutPart[];
  notices: ModelNotice[];
}

export interface OpenedProject extends NewModel {
  workspace: Workspace;
  /** True when a face was left out: the job no longer holds all its file does. */
  corrected: boolean;
  /** Set when the model was not corrected; a save has to record it. */
  reading?: ModelReading;
}

const isStl = (name: string): boolean => name.toLowerCase().endsWith('.stl');

function insideOut(name: string, mesh: MeshData): ModelNotice[] {
  if (!hasInsideOutBody(mesh)) return [];
  return [{ text: `A body in ${name} is inside out, so inlays in it come out empty. Repair it in your slicer or CAD program and load it with Replace. That starts a new job.` }];
}

export function readNewModel(name: string, buffer: ArrayBuffer): NewModel {
  let mesh: MeshData;
  let leftOut: LeftOutPart[] = [];
  if (isStl(name)) mesh = parseStl(buffer, newFiles.stlExponents);
  else {
    const read = read3mf(buffer);
    if (read.mirrored && !newFiles.mirrored3mf) {
      throw new Error('This 3MF was not loaded: it has a mirrored object, which inlayr could read inside out. Apply the mirror in the program that made it, then save it again.');
    }
    mesh = mergeMeshes(read.bodies.map((body) => body.mesh));
    leftOut = read.leftOut;
  }
  if (!mesh.triVerts.length) throw new Error('No model triangles found');
  return { mesh, leftOut, notices: insideOut(name, mesh) };
}

/** `Top`, `Top and Left`, `Top, Left and Side`. */
function listed(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * Sends artwork whose face is no longer on a round wall back to the straight cut,
 * and says so. Everything else about it stays. Measure a large model's walls
 * before this, because it needs them.
 */
export function settleWraps({ workspace, mesh, notices }: OpenedProject): void {
  for (const face of workspace.faces) {
    const asked = face.groups.filter(wraps);
    if (!asked.length || measureWall(mesh, face.wall.triangle)) continue;
    for (const group of asked) group.wrap = false;
    notices.push({
      text: `${face.label} is no longer recognised as a round wall, so ${listed(asked.map((group) => group.name))} ${asked.length > 1 ? 'are' : 'is'} cut straight in. Check placement and depth before you export.`,
      face: { id: face.id, label: face.label },
    });
  }
}

const sizeText = (size: readonly number[]): string => `${size.map((value) => Number(value.toFixed(3))).join(' × ')} mm`;
const artworkOf = (face: ProjectFace): string[] => [
  ...face.artworks.map((artwork) => artwork.name), ...face.texts.map((text) => `“${textName(text.text)}”`),
];

/** What a text STL's old reading got wrong, and the faces that have to be checked for it. */
function stlNotices(name: string, mesh: MeshData, { size }: NonNullable<SavedStl['old']>, faces: ProjectFace[], lost: ProjectFace[]): ModelNotice[] {
  const { min, max } = bounds(mesh);
  const before = sizeText(size), now = sizeText([max[0] - min[0], max[1] - min[1], max[2] - min[2]]);
  const placed = faces.filter((face) => artworkOf(face).length);
  return [
    {
      text: (before === now
        ? `${name} was read with the wrong shape before. It is now read correctly.`
        : `${name} was read as ${before} before. It is now read correctly, as ${now}.`)
        + (placed.length ? ` Check placement and depth on ${listed(placed.map((face) => face.label))} before you export.` : ''),
      face: placed[0],
    },
    ...lost.map((face) => {
      const artwork = artworkOf(face);
      return {
        text: `${face.label} was left out${artwork.length ? ` with ${listed(artwork)}` : ''}, because that part of ${name} was misread before. ${artwork.length
          ? 'Click the face on the model and add the artwork again.' : 'Click the face on the model to pick it again.'} The project you opened is unchanged.`,
      };
    }),
  ];
}

function turnedNotice(name: string, turned: TurnedObject[], faces: ProjectFace[]): ModelNotice {
  const objects = [...new Set(turned.map((object) => object.name))];
  const placed = faces.filter((face) => artworkOf(face).length
    && turned.some(({ from, to }) => face.triangle >= from && face.triangle < to));
  const many = objects.length > 1;
  return {
    text: `${listed(objects)} in ${name} ${many ? 'are' : 'is'} mirrored, and ${many ? 'were' : 'was'} read inside out before. ${many ? 'They are' : 'It is'} now read correctly`
      + (placed.length
        ? `, so artwork on ${listed(placed.map((face) => face.label))} has moved to the other side of ${placed.length > 1 ? 'those faces' : 'that face'}. Check its placement and depth before you export.`
        : '.'),
    face: placed[0],
  };
}

function damagedNotice(name: string, line: number | undefined): ModelNotice[] {
  if (line === undefined) return [];
  return [{ text: `${name} has a damaged number on line ${line}, so its size or shape may be wrong. Export it again as a binary STL and load it with Replace. That starts a new job.` }];
}

function rebuild(project: Project, faces: ProjectFace[], { mesh, leftOut, notices }: NewModel, options: RestoreOptions): OpenedProject {
  if (!mesh.triVerts.length) throw new Error('Project model has no triangles');
  return {
    mesh, leftOut, notices: [...notices, ...insideOut(project.model.name, mesh)],
    workspace: restoreWorkspace({ ...project, faces }, mesh, options),
    corrected: faces.length < project.faces.length,
  };
}

/** Opens a project's text or binary STL as the file is written. */
function openStlAsWritten(project: Project, { mesh, old, damagedLine }: SavedStl, options: RestoreOptions): OpenedProject {
  const { name } = project.model;
  // A corrected number can also flatten a triangle, which leaves no face to pick.
  const fits = ({ triangle }: ProjectFace): boolean => !old
    || triangle < old.kept && triangleNormal(mesh.vertProperties, mesh.triVerts, triangle).some((part) => part !== 0);
  const faces = project.faces.filter(fits);
  const notices = old ? stlNotices(name, mesh, old, faces, project.faces.filter((face) => !fits(face))) : [];
  return rebuild(project, faces, { mesh, leftOut: [], notices: [...notices, ...damagedNotice(name, damagedLine)] }, options);
}

/** Counts edges with an odd number of triangles. Closed bodies that touch can share edges, but only in pairs. */
function openEdges({ triVerts }: MeshData): number {
  const open = new Set<string>();
  for (let i = 0; i < triVerts.length; i++) {
    const a = triVerts[i], b = triVerts[i % 3 === 2 ? i - 2 : i + 1];
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (!open.delete(key)) open.add(key);
  }
  return open.size;
}

/** True when a mesh is less of a closed solid than `other`, or as closed but with triangles missing. */
function isWorse(mesh: MeshData, other: MeshData): boolean {
  const open = openEdges(mesh) - openEdges(other);
  return open > 0 || open === 0 && mesh.triVerts.length < other.triVerts.length;
}

/**
 * The corrected project from before version 15, or null when the correction fails,
 * makes the model worse or leaves one the job cannot open on.
 */
function openCorrected(project: Project, buffer: ArrayBuffer, options: RestoreOptions): OpenedProject | null {
  const kernel = manifoldKernel();
  try {
    const read = readSavedStl(buffer, true);
    const opened = openStlAsWritten(project, read, options);
    if (read.old) {
      if (isWorse(read.mesh, readStlAsV020(buffer).mesh)) return null;
      solidFromMesh(kernel, jobTarget(opened.mesh, opened.workspace)).delete();
    }
    return opened;
  } catch {
    return null;
  }
}

/**
 * Reads a parsed project's model and rebuilds its faces on it. The kernel has to be
 * ready. What v0.2.0 opened, this opens: if correcting a text STL does not work out,
 * the project keeps that release's reading, for good, because its faces are numbered
 * by it.
 */
export function openProject({ project, version, modelBytes }: ParsedProject, options: RestoreOptions = {}): OpenedProject {
  const { name, reading } = project.model;
  const buffer = modelBytes.buffer as ArrayBuffer;
  const older = version < 15;
  if (!isStl(name)) {
    const { bodies, leftOut, turned } = read3mf(buffer);
    return rebuild(project, project.faces, {
      mesh: mergeMeshes(bodies.map((body) => body.mesh)), leftOut,
      notices: older && turned.length ? [turnedNotice(name, turned, project.faces)] : [],
    }, options);
  }
  if (!older && !reading) return openStlAsWritten(project, readSavedStl(buffer, false), options);
  const corrected = older ? openCorrected(project, buffer, options) : null;
  if (corrected) return corrected;
  const { mesh, damagedLine } = readStlAsV020(buffer);
  return { ...rebuild(project, project.faces, { mesh, leftOut: [], notices: damagedNotice(name, damagedLine) }, options), reading: 'v0.2.0' };
}
