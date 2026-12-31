/**
 * The model a job stands on (spec 0048): a file loaded now, or the one a project
 * or draft holds. A project from before version 15 may have been read wrongly;
 * it opens corrected, with notices that say what to check.
 */

import { bounds, hasInsideOutBody, triangleNormal } from './mesh.js';
import type { MeshData } from './mesh.js';
import type { ParsedProject, ProjectFace } from './project.js';
import { parseStl, readSavedStl } from './stl.js';
import type { SavedStl } from './stl.js';
import { textName } from './text.js';
import { mergeMeshes, read3mf } from './threemf.js';
import type { LeftOutPart, TurnedObject } from './threemf.js';
import { restoreWorkspace } from './workspace.js';
import type { RestoreOptions, Workspace } from './workspace.js';

/** Turn one off to refuse new files of that kind again. Saved projects open the same either way. */
export const newFiles = { stlExponents: true, mirrored3mf: true };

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

/** Reads a parsed project's model and rebuilds its faces on it. */
export function openProject({ project, version, modelBytes }: ParsedProject, options: RestoreOptions = {}): OpenedProject {
  const { name } = project.model;
  const buffer = modelBytes.buffer as ArrayBuffer;
  const older = version < 15;
  const notices: ModelNotice[] = [];
  let mesh: MeshData;
  let leftOut: LeftOutPart[] = [];
  let faces = project.faces;
  if (isStl(name)) {
    const read = readSavedStl(buffer, older);
    mesh = read.mesh;
    if (read.old) {
      const { kept } = read.old;
      // A corrected number can also flatten a triangle, which leaves no face to pick.
      const fits = ({ triangle }: ProjectFace): boolean =>
        triangle < kept && triangleNormal(mesh.vertProperties, mesh.triVerts, triangle).some((part) => part !== 0);
      faces = project.faces.filter(fits);
      notices.push(...stlNotices(name, mesh, read.old, faces, project.faces.filter((face) => !fits(face))));
    }
    if (read.damagedLine !== undefined) {
      notices.push({ text: `${name} has a damaged number on line ${read.damagedLine}, so its size or shape may be wrong. Export it again as a binary STL and load it with Replace. That starts a new job.` });
    }
  } else {
    const read = read3mf(buffer);
    mesh = mergeMeshes(read.bodies.map((body) => body.mesh));
    leftOut = read.leftOut;
    if (older && read.turned.length) notices.push(turnedNotice(name, read.turned, faces));
  }
  if (!mesh.triVerts.length) throw new Error('Project model has no triangles');
  notices.push(...insideOut(name, mesh));
  return {
    mesh, leftOut, notices,
    workspace: restoreWorkspace({ ...project, faces }, mesh, options),
    corrected: faces.length < project.faces.length,
  };
}
