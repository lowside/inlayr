/**
 * Orientation cube drawn into the top-right corner of the main canvas.
 *
 * The cube is its own small scene with an orthographic camera that copies the
 * main camera's orientation every frame, so the face turned toward the user is
 * the face of the model they are looking at. It is rendered in a second
 * `renderer.setViewport` pass rather than as DOM buttons, because the faces have
 * to rotate with the camera.
 *
 * Labels are canvas textures, one per face, so legibility never depends on text
 * rendering in WebGL. Hit-testing is a raycast into the inset: a face's centre
 * cell is that face, its edge cells the 45° view between two faces, its corner
 * cells the isometric view at that corner. Screen-fixed controls sit around the
 * cube: a home button, four arrows for 90° turns and an orbit ring that rolls
 * the view. The cube only reports what was hit; the viewport turns that into a
 * camera move through `setView`, so a cube click and a test hook cannot disagree.
 */

import * as THREE from 'three';

/** A view direction from the model's centre toward the camera, components in {-1, 0, 1}. */
export type CubeDirection = [number, number, number];
export type CubeArrow = 'up' | 'down' | 'left' | 'right';
export type CubeHit =
  | { kind: 'zone'; direction: CubeDirection }
  | { kind: 'home' }
  | { kind: 'arrow'; arrow: CubeArrow }
  | { kind: 'ring' };

interface CubeFace {
  label: string;
  /** Outward normal: the camera direction that looks at this face. */
  normal: CubeDirection;
  /** The face's text-up direction, matching the up vector `setView` uses for it. */
  up: CubeDirection;
}

/**
 * The six faces, in model axes: FRONT looks along +Y from −Y, TOP down from +Z.
 * Side faces read upright with +Z up; TOP and BOTTOM with +Y up, as `setView`
 * frames them.
 */
export const CUBE_FACES: readonly CubeFace[] = [
  { label: 'FRONT', normal: [0, -1, 0], up: [0, 0, 1] },
  { label: 'BACK', normal: [0, 1, 0], up: [0, 0, 1] },
  { label: 'LEFT', normal: [-1, 0, 0], up: [0, 0, 1] },
  { label: 'RIGHT', normal: [1, 0, 0], up: [0, 0, 1] },
  { label: 'TOP', normal: [0, 0, 1], up: [0, 1, 0] },
  { label: 'BOTTOM', normal: [0, 0, -1], up: [0, 1, 0] },
];

/** Beyond this fraction of the half-width, a face point is in an edge or corner zone. */
export const ZONE_EDGE = 0.6;

/** Face-local right axis, up × normal, so right × up = normal and the label reads left to right. */
export function faceRight({ up: a, normal: b }: CubeFace): CubeDirection {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Zone cell (−1, 0, 1) of a face-local coordinate. */
const cell = (local: number): -1 | 0 | 1 => (local < -ZONE_EDGE ? -1 : local > ZONE_EDGE ? 1 : 0);
/** Face-local coordinate at the middle of a zone cell. */
const cellCentre = (s: number): number => (s === 0 ? 0 : (s * (ZONE_EDGE + 1)) / 2);

/**
 * View direction for a point on a face, in face-local coordinates (−1…1 along the
 * face's right and up axes). The centre is the face itself; an edge band adds the
 * neighbouring face; a corner adds both neighbours.
 */
export function zoneDirection(faceIndex: number, x: number, y: number): CubeDirection {
  const face = CUBE_FACES[faceIndex];
  const right = faceRight(face);
  const sx = cell(x), sy = cell(y);
  return [0, 1, 2].map((axis) => face.normal[axis] + sx * right[axis] + sy * face.up[axis]) as CubeDirection;
}

const sameDirection = (a: CubeDirection, b: CubeDirection) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** Inset size in CSS pixels, and its gap from the canvas's top-right corner. */
const MARGIN = 10;
/** Half the inset's width in cube units: the cube spans −1…1, the ring and arrows sit outside it. */
const HALF = 2.25;
/** Orbit ring radius and its hit band, cube units and CSS pixels. */
const RING_RADIUS = 1.9;
const RING_HIT_PIXELS = 9;
const ARROW_RADIUS = 2.02;
const ARROW_HIT_PIXELS = 11;
const HOME_AT: [number, number] = [-1.83, 1.83];
const HOME_HIT_PIXELS = 13;
const TEXTURE = 256;

const ARROW_ANGLES: Record<CubeArrow, number> = { right: 0, up: Math.PI / 2, left: Math.PI, down: (3 * Math.PI) / 2 };

const IDLE = new THREE.Color(0x8fa0b6);
const HOVER = new THREE.Color(0xB8F200);

export class ViewCube {
  private size = 180;
  private top = MARGIN;

  /** Keep the same inset for drawing, projection and picking, even beside a narrow chip. */
  resize(width: number, height: number, topInset: number): void {
    this.top = MARGIN + topInset;
    this.size = Math.max(88, Math.min(180, width - 136, Math.floor(height * 0.6) - this.top - 12));
  }
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 0.1, 20);
  private readonly faces: THREE.Mesh[] = [];
  private readonly canvases: HTMLCanvasElement[] = [];
  private readonly textures: THREE.CanvasTexture[] = [];
  private readonly ring: THREE.Mesh;
  private readonly arrows = new Map<CubeArrow, THREE.Mesh>();
  private readonly home: THREE.Mesh;
  private readonly raycaster = new THREE.Raycaster();
  private hover: CubeHit | null = null;
  private fontSize = 0;

  constructor() {
    for (let i = 0; i < CUBE_FACES.length; i++) {
      const face = CUBE_FACES[i];
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = TEXTURE;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshLambertMaterial({ map: texture }));
      const basis = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(...faceRight(face)), new THREE.Vector3(...face.up), new THREE.Vector3(...face.normal),
      );
      mesh.quaternion.setFromRotationMatrix(basis);
      mesh.position.set(...face.normal);
      mesh.userData.face = i;
      this.scene.add(mesh);
      this.faces.push(mesh);
      this.canvases.push(canvas);
      this.textures.push(texture);
    }
    this.drawFaces();

    // Light rides with the camera so the three visible faces always shade apart.
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.9));
    const light = new THREE.DirectionalLight(0xffffff, 1.1);
    light.position.set(-1, 2, 3);
    this.camera.add(light);
    this.scene.add(this.camera);

    // Screen-fixed controls are children of the camera, in front of the cube.
    const overlay = (geometry: THREE.BufferGeometry, x: number, y: number) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        color: IDLE, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide,
      }));
      mesh.position.set(x, y, -5);
      mesh.renderOrder = 10;
      this.camera.add(mesh);
      return mesh;
    };
    this.ring = overlay(new THREE.RingGeometry(RING_RADIUS - 0.05, RING_RADIUS + 0.05, 96), 0, 0);
    const triangle = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0.16, 0, 0), new THREE.Vector3(-0.08, 0.15, 0), new THREE.Vector3(-0.08, -0.15, 0),
    ]);
    for (const [arrow, angle] of Object.entries(ARROW_ANGLES) as [CubeArrow, number][]) {
      const mesh = overlay(triangle, Math.cos(angle) * ARROW_RADIUS, Math.sin(angle) * ARROW_RADIUS);
      mesh.rotation.z = angle;
      this.arrows.set(arrow, mesh);
    }
    this.home = overlay(houseGeometry(), HOME_AT[0], HOME_AT[1]);
  }

  /** The inset square in canvas CSS pixels. */
  rect(canvasWidth: number): { x: number; y: number; size: number } {
    return { x: canvasWidth - this.size - MARGIN, y: this.top, size: this.size };
  }

  /** Turns the cube with the main camera: same orientation, so the same face faces the user. */
  sync(camera: THREE.Camera): void {
    this.camera.quaternion.copy(camera.quaternion);
    this.camera.position.set(0, 0, 10).applyQuaternion(camera.quaternion);
    // Picking may precede the first rendered frame after loading a model.
    this.scene.updateMatrixWorld(true);
  }

  render(renderer: THREE.WebGLRenderer, width: number, height: number): void {
    const { x, y, size } = this.rect(width);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setScissorTest(true);
    renderer.setViewport(x, height - y - size, size, size);
    renderer.setScissor(x, height - y - size, size, size);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    renderer.autoClear = autoClear;
  }

  /** Inset position in cube units of a canvas point, or null outside the inset. */
  private local(x: number, y: number, canvasWidth: number): { ndc: THREE.Vector2; at: THREE.Vector2 } | null {
    const rect = this.rect(canvasWidth);
    const nx = ((x - rect.x) / rect.size) * 2 - 1;
    const ny = 1 - ((y - rect.y) / rect.size) * 2;
    if (Math.abs(nx) > 1 || Math.abs(ny) > 1) return null;
    return { ndc: new THREE.Vector2(nx, ny), at: new THREE.Vector2(nx * HALF, ny * HALF) };
  }

  /** What the canvas point (CSS pixels) is over, or null when it misses every control. */
  hit(x: number, y: number, canvasWidth: number): CubeHit | null {
    const point = this.local(x, y, canvasWidth);
    if (!point) return null;
    const perPixel = (2 * HALF) / this.size;
    const { at } = point;
    if (at.distanceTo(new THREE.Vector2(...HOME_AT)) <= HOME_HIT_PIXELS * perPixel) return { kind: 'home' };
    for (const [arrow, angle] of Object.entries(ARROW_ANGLES) as [CubeArrow, number][]) {
      const centre = new THREE.Vector2(Math.cos(angle) * ARROW_RADIUS, Math.sin(angle) * ARROW_RADIUS);
      if (at.distanceTo(centre) <= ARROW_HIT_PIXELS * perPixel) return { kind: 'arrow', arrow };
    }
    if (Math.abs(at.length() - RING_RADIUS) <= RING_HIT_PIXELS * perPixel) return { kind: 'ring' };
    this.raycaster.setFromCamera(point.ndc, this.camera);
    const face = this.raycaster.intersectObjects(this.faces, false)[0];
    if (!face?.uv) return null;
    const index = face.object.userData.face as number;
    return { kind: 'zone', direction: zoneDirection(index, face.uv.x * 2 - 1, face.uv.y * 2 - 1) };
  }

  /** Screen angle (radians, counter-clockwise) of a canvas point about the inset centre. */
  angleAt(x: number, y: number, canvasWidth: number): number {
    const rect = this.rect(canvasWidth);
    return Math.atan2(-(y - rect.y - rect.size / 2), x - rect.x - rect.size / 2);
  }

  /** Highlights the hovered control; returns true when the picture changed. */
  setHover(hit: CubeHit | null): boolean {
    if (JSON.stringify(hit) === JSON.stringify(this.hover)) return false;
    const zoneChanged = hit?.kind === 'zone' || this.hover?.kind === 'zone';
    this.hover = hit;
    (this.ring.material as THREE.MeshBasicMaterial).color.copy(hit?.kind === 'ring' ? HOVER : IDLE);
    (this.home.material as THREE.MeshBasicMaterial).color.copy(hit?.kind === 'home' ? HOVER : IDLE);
    for (const [arrow, mesh] of this.arrows) {
      (mesh.material as THREE.MeshBasicMaterial).color.copy(hit?.kind === 'arrow' && hit.arrow === arrow ? HOVER : IDLE);
    }
    if (zoneChanged) this.drawFaces();
    return true;
  }

  /** Redraws every face texture, shading the cells that belong to the hovered zone. */
  private drawFaces(): void {
    const hovered = this.hover?.kind === 'zone' ? this.hover.direction : null;
    const edge = ((1 - ZONE_EDGE) / 2) * TEXTURE;
    const spans: [number, number][] = [[0, edge], [edge, TEXTURE - edge], [TEXTURE - edge, TEXTURE]];
    for (let i = 0; i < CUBE_FACES.length; i++) {
      const face = CUBE_FACES[i];
      const context = this.canvases[i].getContext('2d')!;
      context.fillStyle = '#dde3ea';
      context.fillRect(0, 0, TEXTURE, TEXTURE);
      if (hovered) {
        context.fillStyle = 'rgba(0, 221, 255, 0.55)';
        for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) {
          if (!sameDirection(zoneDirection(i, cellCentre(sx), cellCentre(sy)), hovered)) continue;
          const [x0, x1] = spans[sx + 1];
          // Canvas y runs down; face-local y runs up.
          const [y0, y1] = spans[1 - sy];
          context.fillRect(x0, y0, x1 - x0, y1 - y0);
        }
      }
      context.strokeStyle = '#5d6b7d';
      context.lineWidth = 10;
      context.strokeRect(5, 5, TEXTURE - 10, TEXTURE - 10);
      if (!this.fontSize) this.fontSize = labelFontSize(context);
      context.fillStyle = '#18202b';
      context.font = `700 ${this.fontSize}px system-ui, sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(face.label, TEXTURE / 2, TEXTURE / 2 + this.fontSize * 0.04);
      this.textures[i].needsUpdate = true;
    }
  }

  /**
   * Canvas point (CSS pixels) of a control, for tests that click the real widget.
   *
   * A zone resolves to the centre of its cell on the visible face that is turned
   * most toward the viewer, so the click lands where a user would aim.
   */
  pointOf(target: CubeDirection | 'home' | 'ring' | CubeArrow, canvasWidth: number, ringAngle = Math.PI / 4): { x: number; y: number } | null {
    const rect = this.rect(canvasWidth);
    const toCanvas = (ux: number, uy: number) => ({
      x: rect.x + ((ux / HALF + 1) / 2) * rect.size,
      y: rect.y + ((1 - uy / HALF) / 2) * rect.size,
    });
    if (target === 'home') return toCanvas(...HOME_AT);
    if (target === 'ring') return toCanvas(Math.cos(ringAngle) * RING_RADIUS, Math.sin(ringAngle) * RING_RADIUS);
    if (typeof target === 'string') {
      const angle = ARROW_ANGLES[target];
      return toCanvas(Math.cos(angle) * ARROW_RADIUS, Math.sin(angle) * ARROW_RADIUS);
    }
    const view = new THREE.Vector3(0, 0, 1).applyQuaternion(this.camera.quaternion);
    let best: { facing: number; world: THREE.Vector3 } | null = null;
    for (let i = 0; i < CUBE_FACES.length; i++) {
      const face = CUBE_FACES[i];
      const facing = view.dot(new THREE.Vector3(...face.normal));
      if (facing < 0.2 || (best && facing <= best.facing)) continue;
      for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) {
        if (!sameDirection(zoneDirection(i, cellCentre(sx), cellCentre(sy)), target)) continue;
        const world = new THREE.Vector3(...face.normal)
          .addScaledVector(new THREE.Vector3(...faceRight(face)), cellCentre(sx))
          .addScaledVector(new THREE.Vector3(...face.up), cellCentre(sy));
        best = { facing, world };
      }
    }
    if (!best) return null;
    const projected = best.world.project(this.camera);
    return toCanvas(projected.x * HALF, projected.y * HALF);
  }

  /** Label of the face under the inset's centre, i.e. the face turned toward the viewer. */
  centreFace(): string | null {
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hit = this.raycaster.intersectObjects(this.faces, false)[0];
    return hit ? CUBE_FACES[hit.object.userData.face as number].label : null;
  }

  /** Ring radius in CSS pixels, for tests that drag it. */
  get ringPixels(): number {
    return (RING_RADIUS / HALF) * (this.size / 2);
  }

  dispose(): void {
    for (const texture of this.textures) texture.dispose();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    });
  }
}

/** One font size for every label: the largest at which the longest label fits the face. */
function labelFontSize(context: CanvasRenderingContext2D): number {
  const probe = 100;
  context.font = `700 ${probe}px system-ui, sans-serif`;
  const widest = Math.max(...CUBE_FACES.map((face) => context.measureText(face.label).width));
  return Math.floor(Math.min(84, (probe * TEXTURE * 0.84) / widest));
}

/** A small house outline as a filled shape, for the home control. */
function houseGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const s = 0.22;
  shape.moveTo(0, s);
  shape.lineTo(s, 0);
  shape.lineTo(s * 0.7, 0);
  shape.lineTo(s * 0.7, -s);
  shape.lineTo(s * 0.2, -s);
  shape.lineTo(s * 0.2, -s * 0.45);
  shape.lineTo(-s * 0.2, -s * 0.45);
  shape.lineTo(-s * 0.2, -s);
  shape.lineTo(-s * 0.7, -s);
  shape.lineTo(-s * 0.7, 0);
  shape.lineTo(-s, 0);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}
