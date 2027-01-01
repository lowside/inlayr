import { flatFace, meshScale } from './flat-faces';
import { contoursBounds } from './groups';
import type { MeshData } from './mesh';
import type { Frame, Vec3 } from './geometry';
import type { Vec2 } from 'manifold-3d';

const sub = (a: Vec3,b: Vec3): Vec3 => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross = (a: Vec3,b: Vec3): Vec3 => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot = (a: Vec3,b: Vec3) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a); if (!l) throw new Error('Degenerate face'); return [a[0]/l,a[1]/l,a[2]/l]; };

/**
 * How a face's triangles follow from the one a project stores.
 * 1 grew them from the clicked triangle, which selected a patch when that was a
 * sliver; projects saved with it keep it, so their artwork does not move.
 * 2 is the whole flat face, wherever it was clicked.
 */
export const FACE_PICKER = 2;

export interface FaceSelection {
  triangles: number[];
  frame: Frame;
  contours: Vec2[][];
  picker: number;
  /** The face's centre of area, from the frame's origin. Project files measure positions from it (ADR-0045). */
  balance: Vec2;
}

const corners = ({ vertProperties: p, triVerts: t }: MeshData, i: number): [Vec3,Vec3,Vec3] => {
  const point = (vertex: number): Vec3 => [p[vertex*3], p[vertex*3+1], p[vertex*3+2]];
  return [point(t[i*3]),point(t[i*3+1]),point(t[i*3+2])];
};

/** Picker 1. Its triangles and their order must not change: saved faces are rebuilt with it. */
function growFromClick(mesh: MeshData, picked: number): number[] {
  const t = mesh.triVerts;
  const [a,b,c] = corners(mesh,picked);
  const normal = unit(cross(sub(b,a),sub(c,a)));
  const adjacency = new Map<string, number[]>();
  for (let i=0;i<t.length/3;i++) for (let j=0;j<3;j++) {
    const x=t[i*3+j], y=t[i*3+(j+1)%3], key=x<y?`${x}:${y}`:`${y}:${x}`;
    const list=adjacency.get(key) ?? []; list.push(i); adjacency.set(key,list);
  }
  const tolerance = meshScale(mesh) * 1e-5;
  const seen = new Set<number>([picked]); const queue = [picked]; const selected: number[] = [];
  while (queue.length) {
    const i=queue.pop()!; const [x,y,z]=corners(mesh,i);
    const raw = cross(sub(y,x),sub(z,x)); const length=Math.hypot(...raw);
    if (!length || dot([raw[0]/length,raw[1]/length,raw[2]/length],normal) < 1-1e-6 || [x,y,z].some(q => Math.abs(dot(sub(q,a),normal)) > tolerance)) continue;
    selected.push(i);
    for (let j=0;j<3;j++) {
      const x=t[i*3+j], y=t[i*3+(j+1)%3], key=x<y?`${x}:${y}`:`${y}:${x}`;
      for (const next of adjacency.get(key) ?? []) if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return selected;
}

/** A face's own X and Y on its plane. */
export function faceAxes(normal: Vec3): { u: Vec3; v: Vec3 } {
  const u = unit(cross(Math.abs(normal[2]) < 0.9 ? [0,0,1] : [0,1,0], normal));
  return { u, v: cross(normal,u) };
}

/**
 * The flat face at a triangle. Its frame faces the way of the first triangle and
 * sits at the middle of the face's width and height (spec 0053).
 */
export function selectFace(mesh: MeshData, picked: number, picker = FACE_PICKER): FaceSelection {
  if (picked < 0 || picked * 3 >= mesh.triVerts.length) throw new Error('Invalid face index');
  const selected = picker === 1 ? growFromClick(mesh,picked) : [...flatFace(mesh,picked) ?? []];
  if (!selected.length) throw new Error('Degenerate face');
  const [a,b,c] = corners(mesh,selected[0]);
  const normal = unit(cross(sub(b,a),sub(c,a)));
  const { u, v } = faceAxes(normal);
  const centroid: Vec3 = [0,0,0];
  let area = 0;
  for (const i of selected) { const [x,y,z]=corners(mesh,i); const w=Math.hypot(...cross(sub(y,x),sub(z,x))); area+=w; for (let k=0;k<3;k++) centroid[k]+=(x[k]+y[k]+z[k])*w/3; }
  for (let k=0;k<3;k++) centroid[k]/=area;
  const contours: Vec2[][] = selected.map(i => corners(mesh,i).map(q => { const d=sub(q,centroid); return [dot(d,u),dot(d,v)]; }));
  const { min, max } = contoursBounds(contours);
  // Six decimals, as a project stores: a drawing saved in the middle reopens at exactly 0.
  const [mu,mv] = [0,1].map(k => Math.round((min[k]+max[k])/2*1e6)/1e6);
  for (const ring of contours) for (const point of ring) { point[0]-=mu; point[1]-=mv; }
  const origin: Vec3 = [0,0,0];
  for (let k=0;k<3;k++) origin[k] = centroid[k]+mu*u[k]+mv*v[k];
  return {triangles:selected,frame:{origin,u,v,normal},contours,picker,balance:[0-mu,0-mv]};
}
