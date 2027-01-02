/**
 * Three.js viewport: model display, face picking, and the placement preview.
 *
 * Preview geometry comes from the caller (already clipped by manifold); this
 * module owns rendering plus the pointer math that turns a mouse position into
 * movement along the face's u/v axes or rotation about its normal.
 *
 * Transform handles are laid out and hit-tested in screen pixels, so their grab
 * areas stay a constant size whatever the zoom, and their resize cursors follow
 * the face plane's orientation on screen. The orientation cube is drawn into the
 * same canvas in a second viewport pass (see `view-cube.ts`).
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import type { FaceSelection } from '../core/faces.js';
import { flatFace } from '../core/flat-faces.js';
import type { Group, Placement } from '../core/groups.js';
import { effectivePlacement, placeContour } from '../core/groups.js';
import type { MeshData } from '../core/mesh.js';
import { ViewCube, type CubeArrow, type CubeDirection, type CubeHit } from './view-cube.js';
import type { Obstacle } from './status-centre';
import { DEFAULT_SOURCE_COLOR } from '../core/preferences';
import { formatSummary, unitSuffix } from '../core/units';
import { getPreferences } from './preferences-store';

export interface PreviewShape {
  /** Unique per body: a group's insert and each of its underprint layers. */
  id: string;
  /**
   * The group this body belongs to (spec 0025). Bands of one group share it, so a
   * hover tints and a ghost shows the whole stack rather than only the insert.
   */
  owner?: string;
  color: string;
  /** Lights each triangle by its own direction instead of blending across its corners. */
  flatShading: boolean;
  /** Clipped part: drawn opaque. */
  mesh: MeshData;
  /** The part outside the face: drawn translucent so drags show what is lost. */
  outside: MeshData;
}

/** Handle quad in face-plane millimetres, after the group's placement. */
export interface TransformHandles {
  id: string;
  color: string;
  center: [number, number];
  /** Four corners, clockwise from the local (min, min) corner. */
  corners: [number, number][];
}

export type HandleKind = 'move' | 'rotate' | 'scale';

export interface DragDelta {
  /** Face-plane millimetres since the last pointer event. */
  du: number;
  dv: number;
  /** Radians since the last pointer event; only rotation drags set it. */
  drot: number;
  /** Current distance from the centre over the distance when the drag began. */
  scaleFactor: number;
  /**
   * The one axis an Alt-held edge-handle drag stretches (spec 0008); absent when
   * the drag scales both axes uniformly.
   */
  axis?: 'x' | 'y';
  /** Which control produced this drag, or null for a plain artwork drag. */
  handle: HandleKind | null;
}

export interface ViewPose { position: THREE.Vector3; target: THREE.Vector3; up: THREE.Vector3 }

export interface ViewportCallbacks {
  onObstacles(boxes: readonly Obstacle[]): void;
  /** `claimed` is true when the press started on artwork or a handle but never moved. */
  onFacePicked(faceIndex: number, claimed: boolean): void;
  onDrag(delta: DragDelta): void;
  onDragEnd(): void;
  /** Ctrl/⌘ + wheel, in multiples of the current scale. */
  onScale(factor: number): void;
  /**
   * The placement the handles currently edit, read after each drag step so the
   * readout shows the value the fields show, and so Shift snaps the rotation to
   * whole 15° steps rather than 15° from wherever it started.
   */
  placement?(): { rotation: number; scaleX: number; scaleY: number } | null;
  /**
   * The size of several groups resized together, for the readout; null for one
   * placement, whose percentage is shown instead. Several groups cannot stretch
   * one way, so Alt on an edge then resizes evenly (spec 0051).
   */
  selectionSize?(): { width: number; height: number } | null;
  /**
   * Ids of the groups under a face-plane point, topmost first (spec 0011).
   *
   * Supplied by the app because the viewport holds no group state. Hover, press and
   * the picker all read it, so they share one answer (ADR-0020) and hover stops
   * depending on preview meshes, which lag the placement while a clip is in flight.
   */
  groupsAt?(u: number, v: number): string[];
  /**
   * Ask the app to open the group picker for a click-and-hold on overlapping
   * artwork (spec 0011). The press that triggered it is consumed: the artwork must
   * not move while a menu is open, so no drag was started.
   */
  onHold?(groups: string[], anchor: { x: number; y: number }): void;
  /**
   * First press that finds more than one group under the pointer (spec 0041 D).
   * Fires immediately on pointerdown — before the hold timer — so the hold-hint
   * can appear without delaying the press. `anchor` is page coordinates.
   */
  onMultiHit?(groups: string[], anchor: { x: number; y: number }): void;
  /** A click (not a drag) landed on artwork; `additive` carries the modifier keys. */
  onSelectGroup?(id: string, additive: boolean): void;
  /**
   * A move-kind press landed on artwork with no handle; `ids` are the groups under
   * it, topmost first. In Selected-groups scope the app makes the topmost active
   * before the drag is built, so the drag moves what was pressed (spec 0011 AC6),
   * unless the press is on several groups already selected (spec 0051). All-groups
   * does nothing, and no undo step is recorded.
   */
  onPressGroup?(ids: string[]): void;
  /**
   * A click (not a drag) landed on the active face plane but not on any artwork,
   * or on empty 3D space while a face is active. Used to clear the group selection
   * (Escape or click-empty-canvas pattern, owner request Dec 2026).
   */
  onClickEmptyFace?(): void;
}

/** A named axis view, or a direction from the model's centre toward the camera. */
export type ViewName = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso';
export type ViewDirection = ViewName | [number, number, number];

const VIEWS: Record<ViewName, [number, number, number]> = {
  front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0],
  top: [0, 0, 1], bottom: [0, 0, -1], iso: [1, -1, 1],
};

const SURFACE = DEFAULT_SOURCE_COLOR;
const EMPTY_MESH: MeshData = { vertProperties: new Float32Array(0), triVerts: new Uint32Array(0) };
/** Corner and edge squares, CSS pixels across, and their grab radius. */
const HANDLE_PIXELS = 12;
const HANDLE_HIT_PIXELS = 14;
/** Centre dot diameter and its grab radius. */
const CENTRE_PIXELS = 10;
const CENTRE_HIT_PIXELS = 12;
/** Half-width of the rotation ring's grab band. */
const RING_HIT_PIXELS = 10;
/** How long a still press must last before it offers the group picker (spec 0011). */
const HOLD_MS = 350;
/**
 * Pixels between the corner reach and the rotation ring: a corner's grab radius
 * plus the ring's band, so the two zones meet but never overlap. A percentage of
 * the artwork (the old `radius * 1.15`) collapses onto the corners for small
 * artwork, which is how dragging the ring started a scale.
 */
const RING_GAP_PIXELS = HANDLE_HIT_PIXELS + RING_HIT_PIXELS;
/** Nearest a corner may sit to the centre on screen, so corner and centre grabs never overlap. */
const CORNER_MIN_PIXELS = HANDLE_HIT_PIXELS + CENTRE_HIT_PIXELS;
const ROTATE_SNAP_DEGREES = 15;
const DEG = 180 / Math.PI;
/** Pointer travel, CSS pixels, below which a press is a click rather than a drag. */
const CLICK_PIXELS = 4;
const FLIGHT_MS = 320;

const ROTATE_GLYPH = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">'
  + '<g fill="none" stroke-linecap="round"><path d="M18.5 12a6.5 6.5 0 1 1-1.9-4.6" stroke="#000" stroke-width="4"/>'
  + '<path d="M18.5 12a6.5 6.5 0 1 1-1.9-4.6" stroke="#fff" stroke-width="2"/></g>'
  + '<path d="M20 3.5v6h-6z" fill="#fff" stroke="#000" stroke-width="1"/></svg>';
/** A custom rotate glyph, falling back to a crosshair where data-URL cursors are refused. */
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(ROTATE_GLYPH)}") 12 12, crosshair`;

/** One grab target on screen: where it is in the face plane, what it does, its cursor. */
interface HandleTarget {
  id: string;
  kind: HandleKind;
  at: [number, number];
  cursor: string;
}

/** Handles as laid out for the current camera, in face-plane millimetres. */
interface HandleLayout {
  centre: HandleTarget;
  corners: HandleTarget[];
  /** Edge squares that clear the corners and the centre; dropped ones are absent. */
  edges: HandleTarget[];
  /** Ring radius, or null when the group is too small on screen for the ring to clear the corners. */
  ring: number | null;
}

/** The resize cursor along a screen direction (y down), so a rotated face still gets the right arrows. */
function resizeCursor(dx: number, dy: number): string {
  const angle = ((Math.atan2(dy, dx) * DEG) % 180 + 180) % 180;
  if (angle < 22.5 || angle >= 157.5) return 'ew-resize';
  if (angle < 67.5) return 'nwse-resize';
  if (angle < 112.5) return 'ns-resize';
  return 'nesw-resize';
}

function geometryOf(mesh: MeshData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.vertProperties, 3));
  geometry.setIndex(new THREE.BufferAttribute(mesh.triVerts, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** One mesh with two groups: [0] the clipped body, [1] the translucent remainder. */
function mergeGeometry(solidMesh: MeshData, ghostMesh: MeshData): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  const solidCount = solidMesh.vertProperties.length / 3;
  const positions = new Float32Array(solidMesh.vertProperties.length + ghostMesh.vertProperties.length);
  positions.set(solidMesh.vertProperties, 0);
  positions.set(ghostMesh.vertProperties, solidMesh.vertProperties.length);
  const indices = new Uint32Array(solidMesh.triVerts.length + ghostMesh.triVerts.length);
  indices.set(solidMesh.triVerts, 0);
  for (let i = 0; i < ghostMesh.triVerts.length; i++) indices[solidMesh.triVerts.length + i] = ghostMesh.triVerts[i] + solidCount;
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  if (solidMesh.triVerts.length) merged.addGroup(0, solidMesh.triVerts.length, 0);
  if (ghostMesh.triVerts.length) merged.addGroup(solidMesh.triVerts.length, ghostMesh.triVerts.length, 1);
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

/** A unit circle as line points, scaled into place per frame. */
function unitCircle(segments: number): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    points.push(new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0));
  }
  return new THREE.BufferGeometry().setFromPoints(points);
}

const overlayMaterial = (color: THREE.ColorRepresentation, opacity = 0.95) =>
  new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity });
const overlayLine = (color: THREE.ColorRepresentation, opacity: number) =>
  new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity });

/**
 * Brand accent: the active group, its handles and the selected face all share it,
 * so "the thing the fields and handles edit" reads as one idea across the app.
 */
const ACCENT_COLOR = 0xB8F200;
const HOVER_COLOR = ACCENT_COLOR;

/**
 * The three overlay outlines state their rank by line pattern and weight, never by
 * colour alone: active is solid and heaviest, a multi-selection is dashed, and the
 * hover/pick candidate is a fine dotted line that sits under both. Dashes are sized
 * in screen pixels each frame (`GroupOutline.setDash`), so the patterns stay legible
 * at any zoom and still separate in a greyscale screenshot.
 */
const ACTIVE_STROKE = { color: ACCENT_COLOR, width: 3.2, opacity: 1, dash: null };
const SELECTED_STROKE = { color: ACCENT_COLOR, width: 2.4, opacity: 1, dash: { line: 7, gap: 5 } };
const HOVER_STROKE = { color: 0xffffff, width: 2, opacity: 1, dash: { line: 2, gap: 4 } };
/** How much wider the dark halo is than its line. Enough to separate it from a
 * group colour, small enough that the coloured line — not the halo — carries the
 * pattern. */
const HALO_PIXELS = 1.4;
/**
 * Draw order of the overlay ranks, lowest first. Each rank puts its dark halo at
 * the stated order and its own line half a step above, and the handles draw at 10
 * over all of them: an active edge outranks a dashed one, which outranks the fine
 * hover dots, whatever order they were added to the scene.
 */
const OVERLAY_ORDER = { hover: 6, selected: 7, active: 8 };
/**
 * How hard each rank lights its own preview mesh, as a multiple of the group's own
 * colour rather than a wash of another hue: the colour is the filament and must not
 * shift, so the active group reads as "lit" in its own colour and the weaker ranks
 * as progressively dimmer. The outline pattern carries which rank it is.
 */
const ACTIVE_GLOW = 0.3;
const SELECTED_GLOW = 0.12;
const HOVER_GLOW = 0.2;

/**
 * One overlay outline layer: thick, optionally dashed lines over the face plane.
 *
 * `THREE.Line` is always one pixel wide on the platforms this app runs on, so the
 * solid/dashed/dotted distinction that carries the state would collapse; Line2
 * draws in screen pixels and dashes against the geometry's own line distances.
 * Geometry is rebuilt only when the group or its placement changes, so a hover that
 * stays put allocates nothing (spec 0011's cost budget).
 */
class GroupOutline {
  readonly object: LineSegments2;
  /**
   * A wider near-black copy of the same geometry, drawn under the visible line, so
   * every pattern keeps its edge on a saturated group colour: white dots over bright
   * blue and accent dashes over lime both need the dark border to read as lines
   * rather than as noise in the fill. It shares the geometry, so it costs one draw
   * call and no memory.
   */
  readonly halo: LineSegments2;
  private readonly material: LineMaterial;
  private readonly haloMaterial: LineMaterial;
  private readonly dashPixels: { line: number; gap: number } | null;
  private signature = '';

  constructor(style: { color: number; width: number; opacity: number; dash: { line: number; gap: number } | null }, renderOrder: number) {
    this.material = new LineMaterial({
      color: style.color,
      linewidth: style.width,
      transparent: true,
      opacity: style.opacity,
      depthTest: false,
      depthWrite: false,
      dashed: style.dash !== null,
    });
    this.dashPixels = style.dash;
    this.haloMaterial = new LineMaterial({
      color: 0x0b0c0e,
      linewidth: style.width + HALO_PIXELS,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
      dashed: style.dash !== null,
    });
    this.object = new LineSegments2(new LineSegmentsGeometry(), this.material);
    this.halo = new LineSegments2(this.object.geometry, this.haloMaterial);
    for (const line of [this.object, this.halo]) {
      line.matrixAutoUpdate = false;
      // The outline sits on the face plane and is redrawn from data, so a bounding
      // sphere computed from stale vertex data must not cull it.
      line.frustumCulled = false;
      line.visible = false;
    }
    // The halo goes a fraction under its own line, and both under the next rank up,
    // so the rank order survives any order the layers happen to be added in.
    this.halo.renderOrder = renderOrder;
    this.object.renderOrder = renderOrder + 0.5;
  }

  /**
   * Draws one group's footprint, on one matrix, for as long as `signature` holds.
   *
   * `build` runs only when the signature changed, so a frame that redraws the same
   * selection allocates nothing — the hover path runs once per frame.
   */
  show(signature: string, build: () => Float32Array | null, matrix: THREE.Matrix4): void {
    if (this.signature !== signature) {
      const points = build();
      if (!points) { this.hide(); return; }
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(points);
      // The halo shares the geometry, so it is disposed once and swapped in both.
      this.object.geometry.dispose();
      this.object.geometry = geometry;
      this.halo.geometry = geometry;
      if (this.material.dashed) {
        this.object.computeLineDistances();
        this.halo.computeLineDistances();
      }
      this.signature = signature;
    }
    for (const line of [this.object, this.halo]) {
      line.matrix.copy(matrix);
      line.matrixWorldNeedsUpdate = true;
      line.visible = true;
    }
  }

  hide(): void {
    this.object.visible = false;
    this.halo.visible = false;
  }

  /** Adds this layer to a scene, halo under the visible line. */
  addTo(scene: THREE.Scene): void {
    scene.add(this.halo, this.object);
  }

  /** Removes this layer and frees its geometry. */
  disposeFrom(scene: THREE.Scene): void {
    scene.remove(this.halo, this.object);
    this.object.geometry.dispose();
  }

  /**
   * Keeps the dash pattern a constant number of pixels: the geometry's line
   * distances are face-plane millimetres, so the dash length has to be converted
   * at the current zoom or the pattern would breathe with the camera.
   */
  setDash(perPixel: number): void {
    if (!this.dashPixels) return;
    const dash = perPixel * this.dashPixels.line, gap = perPixel * this.dashPixels.gap;
    if (this.material.dashSize === dash && this.material.gapSize === gap) return;
    this.material.dashSize = dash;
    this.material.gapSize = gap;
    this.haloMaterial.dashSize = dash;
    this.haloMaterial.gapSize = gap;
  }
}

export class Viewport {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100000);
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  private readonly host: HTMLElement;
  private readonly callbacks: ViewportCallbacks;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly cube = new ViewCube();

  private model: THREE.Mesh | null = null;
  /** The mesh `model` draws. */
  private source: MeshData | null = null;
  private face: FaceSelection | null = null;
  private faceTriangles = new Set<number>();
  private highlight: THREE.Mesh | null = null;
  /** The planar face under the pointer that a click would add or activate. */
  private readonly hoverFace: THREE.Mesh;
  private hoverRegion: readonly number[] | null = null;
  /**
   * The face the keyboard list is on (spec 0055): the hover tint where it shows,
   * and a weaker one where the model hides it, so an inner floor does not look
   * like the face in front of it. The two meshes share one geometry.
   */
  private readonly listedFaces: readonly THREE.Mesh[];
  private listed: readonly number[] | null = null;
  private readonly previewGroup = new THREE.Group();
  private readonly gizmo = new THREE.Group();
  private readonly shapeMeshes = new Map<string, { mesh: THREE.Mesh; materials: THREE.MeshStandardMaterial[]; owner: string }>();

  /** Plane of the selected face, in world space, for pointer projection. */
  private plane = new THREE.Plane();
  private planeBasis = new THREE.Matrix4();
  private handles: TransformHandles | null = null;
  /** Handle visuals, built once and laid out in face-plane millimetres each frame. */
  private readonly handleGroup = new THREE.Group();
  private readonly cornerQuads: THREE.Mesh[] = [];
  private readonly edgeQuads: THREE.Mesh[] = [];
  private readonly centreDot: THREE.Mesh;
  private readonly pivotMarker: THREE.Group;
  private readonly ringLoop: THREE.LineLoop;
  private readonly outline: THREE.LineLoop;
  private readonly pivotLine: THREE.Line;
  private readonly accent = overlayMaterial(0xffffff);
  private readonly readout: HTMLDivElement;
  /** Id of the handle under the pointer, tinted so the user sees what a press will grab. */
  private hoverHandle: string | null = null;

  /**
   * A press that may become a picker: still, on artwork, more than one group under
   * it. It starts no drag, so the click/drag/hold split cannot leak into a move.
   */
  private hold: null | { groups: string[]; pointerId: number; clientX: number; clientY: number; timer: number } = null;
  /**
   * The press that opened or dismissed the picker is spent.
   *
   * Without this the release after Escape (or after choosing by keyboard) would run
   * the click path and re-select whatever is under the pointer, so cancelling a menu
   * would still change the selection.
   */
  private pressSpent = false;
  private drag: null | {
    kind: 'move' | 'rotate' | 'scale';
    handle: HandleKind | null;
    /**
     * A press on artwork edits nothing until it has left the click distance, so a
     * click with a small slip stays a click. A handle press edits at once.
     */
    started: boolean;
    /** The group a ⇧-press makes active if it becomes a drag; as a click it toggles instead. */
    pressed: string[];
    /** Pointer position (face mm) where the drag began, for Shift's dominant-axis move. */
    startU: number;
    startV: number;
    /** Movement already sent, so a constrained move can take back the other axis. */
    sentU: number;
    sentV: number;
    lastAngle: number;
    /** Rotation swept by the pointer and rotation already sent, in degrees. */
    swept: number;
    sentDegrees: number;
    /** The edited placement's rotation when the drag began, for absolute 15° snapping. */
    startRotation: number;
    startDistance: number;
    /** Start distance projected on the drag's stretch axis, for Alt edge drags. */
    startAxisDistance: number;
    /** Which local axis an Alt-held edge drag stretches, or null for uniform. */
    stretchAxis: 'x' | 'y' | null;
    scaleFactor: number;
    center: [number, number];
    pointerId: number;
    /** Latest pointer point on the face plane, the end of the pivot line while rotating. */
    at: [number, number];
    cursor: string;
  } = null;
  /** A press on the view cube: what it hit, and the ring angle while it is dragged. */
  private cubePress: null | { hit: CubeHit; pointerId: number; lastAngle: number; dragging: boolean } = null;
  /**
   * A left-drag orbit in progress: the pointer it follows. The camera turns in
   * screen space (see `orbitBy`), so the drag reaches the model's underside
   * without a pole to stick or flip at; OrbitControls still pans and dollies.
   */
  private orbit: null | { pointerId: number; lastX: number; lastY: number } = null;
  /** A camera move in progress: orientation, target and distance are interpolated. */
  private flight: null | {
    from: THREE.Quaternion; to: THREE.Quaternion;
    fromTarget: THREE.Vector3; toTarget: THREE.Vector3;
    fromDistance: number; toDistance: number;
    start: number;
  } = null;
  /** Latest pointer position over the canvas (CSS pixels, canvas-relative), for hover once per frame. */
  private hoverAt: { x: number; y: number } | null = null;
  private hoverPending = false;
  private downAt = new THREE.Vector2();
  private dirty = true;

  constructor(host: HTMLElement, callbacks: ViewportCallbacks) {
    this.host = host;
    this.callbacks = callbacks;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.domElement.tabIndex = 0;
    host.appendChild(this.renderer.domElement);
    this.readout = document.createElement('div');
    this.readout.className = 'readout';
    this.readout.hidden = true;
    host.appendChild(this.readout);
    this.scene.background = new THREE.Color('#111215');
    this.camera.position.set(40, 40, 40);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener('change', () => { this.dirty = true; });
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(1, 2, 3);
    this.scene.add(light);

    this.hoverFace = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    this.hoverFace.visible = false;
    this.hoverFace.renderOrder = 1;
    this.listedFaces = [{ opacity: 0.22, depthFunc: THREE.LessEqualDepth }, { opacity: 0.08, depthFunc: THREE.GreaterDepth }].map((tint) => {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, ...tint,
      }));
      mesh.visible = false;
      mesh.renderOrder = 1;
      return mesh;
    });

    this.handleGroup.matrixAutoUpdate = false;
    this.handleGroup.visible = false;
    const quad = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 4; i++) {
      const corner = new THREE.Mesh(quad, overlayMaterial(0xffffff));
      const edge = new THREE.Mesh(quad, overlayMaterial(0xffffff));
      this.cornerQuads.push(corner);
      this.edgeQuads.push(edge);
    }
    this.centreDot = new THREE.Mesh(new THREE.CircleGeometry(0.5, 24), this.accent);
    // The pivot: a ring with a crosshair around the centre dot, so the rotation
    // centre is visible rather than guessed.
    this.pivotMarker = new THREE.Group();
    this.pivotMarker.add(new THREE.LineLoop(unitCircle(32), overlayLine(0xffffff, 0.95)));
    this.pivotMarker.add(new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints([[-1.6, 0], [-1, 0], [1, 0], [1.6, 0], [0, -1.6], [0, -1], [0, 1], [0, 1.6]]
        .map(([x, y]) => new THREE.Vector3(x, y, 0))),
      overlayLine(0xffffff, 0.95),
    ));
    this.ringLoop = new THREE.LineLoop(unitCircle(96), overlayLine(0xffffff, 0.75));
    this.outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 4 }, () => new THREE.Vector3())), overlayLine(0xffffff, 0.9));
    this.pivotLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.9, dashSize: 1, gapSize: 1 }),
    );
    for (const object of [...this.cornerQuads, ...this.edgeQuads, this.centreDot, this.pivotMarker, this.ringLoop, this.outline, this.pivotLine]) {
      object.traverse((child) => { child.renderOrder = 10; });
      this.handleGroup.add(object);
    }
    // Outline layers, weakest under strongest, and all of them under the handles
    // (renderOrder 10): within one renderOrder the later add draws on top, so the
    // solid active edge wins wherever it shares an edge with a dash while the grab
    // squares stay on top of every overlay.
    this.hoverOutline.addTo(this.scene);
    this.activeOutline.addTo(this.scene);
    this.scene.add(this.previewGroup, this.gizmo, this.handleGroup, this.hoverFace, ...this.listedFaces);

    const resize = new ResizeObserver(() => this.resize());
    resize.observe(host);
    const notice = document.getElementById('viewport-notice');
    if (notice) resize.observe(notice);
    this.renderer.domElement.tabIndex = -1;
    this.resize();
    const canvas = this.renderer.domElement;
    // Capture on the ancestor: OrbitControls registers on the canvas itself first,
    // so target-phase listeners there cannot prevent its pointerdown.
    host.addEventListener('pointerdown', this.onPointerDown, { capture: true });
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', () => { this.orbit = null; });
    canvas.addEventListener('pointerleave', () => { this.hoverAt = null; this.hoverPending = true; });
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (event) => { if (this.face) event.preventDefault(); });
    this.render();
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!width || !height) return;
    const bar = document.getElementById('viewport-notice');
    const inset = bar ? Math.max(0, bar.offsetHeight - this.host.getBoundingClientRect().top) : 0;
    this.cube.resize(width, height, inset);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  private render = (): void => {
    requestAnimationFrame(this.render);
    if (this.flight) this.stepFlight();
    const moved = this.controls.update();
    if (this.hoverPending) this.updateHover();
    this.drawOverlays();
    // updateHover/drawHover set `dirty` when what they draw changed; a hover
    // that resolved to "nothing changed" costs no redraw.
    if (!this.dirty && !moved) return;
    this.dirty = false;
    const layout = this.layoutHandles();
    this.sizeHandles(layout);
    this.updateObstacles(layout);
    this.renderer.render(this.scene, this.camera);
    if (this.model) {
      this.cube.sync(this.camera);
      const canvas = this.renderer.domElement;
      this.cube.render(this.renderer, canvas.clientWidth, canvas.clientHeight);
    }
  };

  /** Millimetres per screen pixel at the face plane, for the gap and the dash length. */
  private planePerPixel(): number {
    return this.worldPerPixel(Math.abs(this.plane.distanceToPoint(this.camera.position)));
  }

  /**
   * Face-plane direction of one of the placement's own axes, given its rotation:
   * `scaleX` stretches along where the artwork's local x points after rotation.
   */
  private stretchAxisUnit(axis: 'x' | 'y', rotation: number): [number, number] {
    const radians = (rotation * Math.PI) / 180;
    return axis === 'x' ? [Math.cos(radians), Math.sin(radians)] : [-Math.sin(radians), Math.cos(radians)];
  }

  /**
   * Handle targets for the current camera.
   *
   * Corners never come nearer the centre than `CORNER_MIN_PIXELS`, so a group a
   * few pixels wide still has separate corner and centre grabs. Edge squares are
   * dropped when they would overlap a corner or the centre, and the ring's band is
   * dropped once the corners had to be pushed out: the group is then too small on
   * screen to give every control room, and rotation stays on right-drag.
   */
  private layoutHandles(): HandleLayout | null {
    const handles = this.handles;
    if (!handles || !this.face) return null;
    const [cu, cv] = handles.center;
    const centre = this.facePointToScreen(cu, cv);
    if (!centre) return null;
    const screen = (at: [number, number]) => this.facePointToScreen(at[0], at[1]) ?? centre;
    const pixels = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
    const target = (id: string, kind: HandleKind, at: [number, number]): HandleTarget => {
      const point = screen(at);
      return { id, kind, at, cursor: kind === 'scale' ? resizeCursor(point.x - centre.x, point.y - centre.y) : 'grab' };
    };
    // Unit-square diagonals: the direction a corner is pushed when the group has no size at all.
    const diagonals: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    let pushed = false;
    const corners = handles.corners.map((corner, index) => {
      if (pixels(screen(corner), centre) >= CORNER_MIN_PIXELS) return target(`corner${index}`, 'scale', corner);
      pushed = true;
      let du = corner[0] - cu, dv = corner[1] - cv;
      if (Math.hypot(du, dv) < 1e-9) [du, dv] = diagonals[index];
      const length = Math.hypot(du, dv);
      const unit = pixels(screen([cu + du / length, cv + dv / length]), centre) || 1;
      const reach = CORNER_MIN_PIXELS / unit;
      return target(`corner${index}`, 'scale', [cu + (du / length) * reach, cv + (dv / length) * reach]);
    });
    // Very thin artwork can have adjacent corners close together even when each
    // clears the centre. Separate their screen-space hit discs as well.
    const points = corners.map((corner) => screen(corner.at));
    for (let pass = 0; pass < 40; pass++) {
      let changed = false;
      for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
        let dx = points[j].x - points[i].x, dy = points[j].y - points[i].y;
        let distance = Math.hypot(dx, dy);
        if (distance >= 2 * HANDLE_HIT_PIXELS) continue;
        if (distance < 1e-6) { dx = diagonals[j][0] - diagonals[i][0]; dy = diagonals[j][1] - diagonals[i][1]; distance = Math.hypot(dx, dy); }
        const shift = (2 * HANDLE_HIT_PIXELS - distance + 0.01) / (2 * distance);
        points[i].x -= dx * shift; points[i].y -= dy * shift;
        points[j].x += dx * shift; points[j].y += dy * shift;
        pushed = changed = true;
      }
      for (const point of points) {
        const dx = point.x - centre.x, dy = point.y - centre.y, distance = Math.hypot(dx, dy);
        if (distance >= CORNER_MIN_PIXELS || distance < 1e-6) continue;
        const factor = CORNER_MIN_PIXELS / distance;
        point.x = centre.x + dx * factor; point.y = centre.y + dy * factor;
        pushed = changed = true;
      }
      if (!changed) break;
    }
    if (pushed) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      points.forEach((point, index) => {
        const plane = this.facePointAt(rect.left + point.x, rect.top + point.y);
        if (plane) corners[index] = target(`corner${index}`, 'scale', [plane.u, plane.v]);
      });
    }
    const edges: HandleTarget[] = [];
    corners.forEach((corner, index) => {
      const next = corners[(index + 1) % 4];
      const at: [number, number] = [(corner.at[0] + next.at[0]) / 2, (corner.at[1] + next.at[1]) / 2];
      const point = screen(at);
      if (pixels(point, screen(corner.at)) < 2 * HANDLE_HIT_PIXELS) return;
      if (pixels(point, centre) < HANDLE_HIT_PIXELS + CENTRE_HIT_PIXELS) return;
      edges.push(target(`edge${index}`, 'scale', at));
    });
    let reach = 0;
    for (const corner of corners) reach = Math.max(reach, Math.hypot(corner.at[0] - cu, corner.at[1] - cv));
    return {
      centre: target('centre', 'move', [cu, cv]),
      corners,
      edges,
      ring: pushed ? null : reach + this.planePerPixel() * RING_GAP_PIXELS,
    };
  }

  /** Use the pushed corners and retained edges from this draw, not the untransformed bounds. */
  private updateObstacles(layout: HandleLayout | null): void {
    const boxes: Obstacle[] = [];
    if (this.model) {
      const { x, y, size } = this.cube.rect(this.host.clientWidth);
      boxes.push({ left: x, right: x + size, top: y, bottom: y + size });
    }
    if (layout) {
      const protect = (target: HandleTarget, radius: number) => {
        const at = this.facePointToScreen(...target.at);
        if (!at) return;
        boxes.push({ left: at.x - radius, right: at.x + radius, top: at.y - radius, bottom: at.y + radius });
      };
      protect(layout.centre, CENTRE_HIT_PIXELS);
      for (const corner of layout.corners) protect(corner, HANDLE_HIT_PIXELS);
      for (const edge of layout.edges) protect(edge, HANDLE_HIT_PIXELS);
    }
    this.callbacks.onObstacles(boxes);
  }

  /** Places the handle graphics for the current camera, so they keep a constant pixel size. */
  private sizeHandles(layout: HandleLayout | null): void {
    if (!layout || !this.handles) return;
    this.handleGroup.matrix.copy(this.planeBasis);
    this.handleGroup.matrixWorldNeedsUpdate = true;
    const perPixel = this.planePerPixel();
    const color = new THREE.Color(this.handles.color);
    const tint = (mesh: THREE.Mesh, id: string, base: THREE.ColorRepresentation) =>
      (mesh.material as THREE.MeshBasicMaterial).color.set(this.hoverHandle === id ? HOVER_COLOR : base);
    const place = (mesh: THREE.Object3D, at: [number, number], size: number) => {
      mesh.position.set(at[0], at[1], 0);
      mesh.scale.set(size, size, 1);
    };
    layout.corners.forEach((corner, index) => {
      place(this.cornerQuads[index], corner.at, perPixel * HANDLE_PIXELS);
      tint(this.cornerQuads[index], corner.id, 0xffffff);
    });
    this.edgeQuads.forEach((mesh, index) => {
      const edge = layout.edges.find((entry) => entry.id === `edge${index}`);
      mesh.visible = edge !== undefined;
      if (!edge) return;
      place(mesh, edge.at, perPixel * HANDLE_PIXELS);
      tint(mesh, edge.id, color);
    });
    place(this.centreDot, layout.centre.at, perPixel * CENTRE_PIXELS);
    this.accent.color.set(this.hoverHandle === 'centre' ? HOVER_COLOR : color);
    place(this.pivotMarker, layout.centre.at, perPixel * (CENTRE_PIXELS / 2 + 3));
    this.ringLoop.visible = layout.ring !== null;
    if (layout.ring !== null) place(this.ringLoop, layout.centre.at, layout.ring);
    (this.ringLoop.material as THREE.LineBasicMaterial).color.set(this.hoverHandle === 'ring' ? HOVER_COLOR : 0xffffff);
    (this.ringLoop.material as THREE.LineBasicMaterial).opacity = this.hoverHandle === 'ring' ? 1 : 0.75;
    (this.outline.material as THREE.LineBasicMaterial).color.copy(color);

    const rotating = this.drag?.kind === 'rotate';
    this.pivotLine.visible = rotating;
    if (rotating && this.drag) {
      const positions = this.pivotLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      positions.setXYZ(0, this.drag.center[0], this.drag.center[1], 0);
      positions.setXYZ(1, this.drag.at[0], this.drag.at[1], 0);
      positions.needsUpdate = true;
      this.pivotLine.geometry.computeBoundingSphere();
      this.pivotLine.computeLineDistances();
      const material = this.pivotLine.material as THREE.LineDashedMaterial;
      material.dashSize = perPixel * 6;
      material.gapSize = perPixel * 4;
    }
  }

  setSourceColor(color: string): void {
    if (this.model) (this.model.material as THREE.MeshStandardMaterial).color.set(color);
    this.dirty = true;
  }

  /** Loads a new model, replacing any previous one, and frames the camera. */
  setModel(mesh: MeshData): void {
    this.source = mesh;
    if (this.model) {
      this.scene.remove(this.model);
      this.model.geometry.dispose();
      (this.model.material as THREE.Material).dispose();
    }
    this.model = new THREE.Mesh(geometryOf(mesh), new THREE.MeshStandardMaterial({ color: getPreferences().sourceColor || SURFACE, side: THREE.DoubleSide }));
    this.scene.add(this.model);
    this.setHoverRegion(null);
    this.hoverGroups = null;
    this.hoverOutlineId = null;
    this.hoverFromPointer = null;
    this.dirty = true;
    this.flight = null;
    this.face = null;
    this.faceTriangles.clear();
    this.highlight?.removeFromParent();
    this.highlight = null;
    this.clearPreview();
    this.setHandles(null);
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    const box = new THREE.Box3().setFromObject(this.model);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    this.controls.target.copy(center);
    this.camera.position.copy(center).add(new THREE.Vector3(size, size, size));
    this.camera.near = Math.max(size / 10000, 0.001);
    this.camera.far = Math.max(size * 100, 100);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.dirty = true;
  }

  /** Shows the selected face, then hands the pointer to artwork dragging. */
  setFace(face: FaceSelection | null, mesh?: MeshData): void {
    this.face = face;
    this.faceTriangles = new Set(face?.triangles ?? []);
    this.setHoverRegion(null);
    // A face switch (or the result view, which passes null) ends any hover: the
    // outlined group belonged to the previous context.
    if (!face) {
      // A face switch ends every overlay that belonged to the previous context:
      // the outlines are the model view of one face's selection.
      this.hoverOutlineId = null;
      this.hoverFromPointer = null;
      this.activeId = null;
      this.alsoIds = [];
      this.dirty = true;
    }
    this.highlight?.removeFromParent();
    this.highlight = null;
    this.gizmo.clear();
    this.drag = null;
    if (!face || !mesh) {
      this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      this.setHandles(null);
      return;
    }
    const indexes = face.triangles.flatMap((i) => [mesh.triVerts[i * 3], mesh.triVerts[i * 3 + 1], mesh.triVerts[i * 3 + 2]]);
    const geometry = geometryOf(mesh);
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(indexes), 1));
    // Depth-tested, so the part hides the tint from behind. The offset keeps it
    // from fighting with the surface it lies on, as for the hover highlight.
    this.highlight = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color: 0xB8F200, side: THREE.DoubleSide, transparent: true, opacity: 0.4, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    this.highlight.renderOrder = 1;
    this.scene.add(this.highlight);
    this.buildGizmo(face);

    // OrbitControls keeps left and right for orbiting and panning so the camera is
    // always reachable with any mouse or trackpad. The pointer handler below claims
    // the drag only when it starts on the artwork or a handle, and stops the orbit
    // from also seeing it.
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    const { origin, u, v, normal } = face.frame;
    this.plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(...normal), new THREE.Vector3(...origin));
    this.planeBasis.makeBasis(new THREE.Vector3(...u), new THREE.Vector3(...v), new THREE.Vector3(...normal));
    this.planeBasis.setPosition(new THREE.Vector3(...origin));
    this.dirty = true;
  }

  /** Origin cross and the u/v axes, so rotation and the face plane are legible. */
  private buildGizmo(face: FaceSelection): void {
    const { origin, u, v, normal } = face.frame;
    let extent = 0;
    for (const contour of face.contours) for (const [x, y] of contour) extent = Math.max(extent, Math.abs(x), Math.abs(y));
    const length = Math.max(extent * 0.35, 1);
    const at = new THREE.Vector3(...origin);
    for (const [direction, color] of [[u, 0xff5555], [v, 0x55ff55], [normal, 0x5599ff]] as [[number, number, number], number][]) {
      this.gizmo.add(new THREE.ArrowHelper(new THREE.Vector3(...direction), at, length, color, length * 0.18, length * 0.09));
    }
    const dot = new THREE.Mesh(new THREE.SphereGeometry(length * 0.04, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    dot.position.copy(at);
    this.gizmo.add(dot);
  }

  /** Where the camera is now, to come back to with `setViewPose`. */
  viewPose(): ViewPose {
    return { position: this.camera.position.clone(), target: this.controls.target.clone(), up: this.camera.up.clone() };
  }

  setViewPose({ position, target, up }: ViewPose): void {
    this.flight = null;
    // Spend any orbit inertia, which would otherwise move the camera off the pose.
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    this.camera.up.copy(up);
    this.camera.position.copy(position);
    this.controls.target.copy(target);
    this.controls.update();
    this.dirty = true;
  }

  /** Places the camera looking straight at the face, up along its v axis. */
  frameFace(face: FaceSelection): void {
    const { origin, normal, v } = face.frame;
    let extent = 0;
    for (const contour of face.contours) for (const [x, y] of contour) extent = Math.max(extent, Math.abs(x), Math.abs(y));
    const distance = Math.max(extent, 1) * 3 + 20;
    const center = new THREE.Vector3(...origin);
    this.flight = null;
    this.camera.up.set(...v);
    this.camera.position.copy(center).addScaledVector(new THREE.Vector3(...normal), distance);
    this.controls.target.copy(center);
    this.controls.update();
    this.planeBasis.setPosition(new THREE.Vector3(...origin));
    this.dirty = true;
  }

  private clearPreview(): void {
    for (const child of [...this.previewGroup.children]) {
      this.previewGroup.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
    }
    this.shapeMeshes.clear();
  }

  /**
   * Replaces the preview. Geometry is rebuilt because clipping changes vertices.
   *
   * `ghostId` limits the translucent off-face remainder to one group: many
   * overlapping translucent shells stack into milky slabs, so the remainder is
   * shown for the group being edited (and always when there are only a few).
   */
  /** Which group's mesh gets the ghost (off-face remainder) geometry. */
  private ghostId: string | null = null;
  /** Group currently outlined for hover; drawn from its preview mesh. */
  private hoverOutlineId: string | null = null;
  /**
   * The group the handles, numeric fields and Active-group scope edit. The app's
   * `activeGroup()` decides it, so the model and the list cannot disagree about
   * which one is active — including the fallback to the first group when nothing
   * has been selected yet.
   */
  private activeId: string | null = null;
  /**
   * The extra ids a ⇧/⌘-click added. They are what "From selection" merges, so they
   * are drawn as a second rank rather than being invisible on the model.
   */
  private alsoIds: string[] = [];
  /**
   * Face groups, in the app's own data, so the outlines can be drawn from one
   * group's placed footprint without rebuilding any geometry (spec 0011). Null
   * when the app has none to show; the ids are matched against `shapeMeshes` for
   * the tint.
   */
  private hoverGroups: Group[] | null = null;
  private hoverShared: Placement | null = null;
  /** In All-groups scope a drag moves everything, so hover tints every group. */
  private hoverTintAll = false;
  /**
   * The three outline layers. Each is a `LineSegments2` drawn on the face plane
   * with depthTest off, so an inward group below the surface still shows.
   *
   * They are ordered so the ranking is legible from the line pattern alone: solid
   * accent for the active group, dashed accent for a multi-selection, fine white
   * dots for the hover/pick candidate. The active layer is added last, so where all
   * three cover the same edge the heaviest, solid one wins.
   */
  private readonly activeOutline = new GroupOutline(ACTIVE_STROKE, OVERLAY_ORDER.active);
  private readonly hoverOutline = new GroupOutline(HOVER_STROKE, OVERLAY_ORDER.hover);
  /** Dashed outlines for the selected groups other than the active one, keyed by id. */
  private readonly selectionOutlines = new Map<string, GroupOutline>();
  /** Id of the last group the canvas pointer hover resolved to, or null. */
  private hoverFromPointer: string | null = null;
  /**
   * True while the canvas pointer is the hover's source. A group row or picker
   * hover clears it, so leaving the list does not hand a stale canvas hover back.
   */
  private hoverFromCanvas = false;

  /**
   * Moves the ghost and the hover outline without touching geometry.
   *
   * A selection change must not re-clip (spec 0011): the meshes stay as they are and
   * only what is drawn from them changes.
   */
  setGhost(id: string | null): void {
    this.ghostId = id;
    this.dirty = true;
  }

  /**
   * Records what the app has selected: one active id plus the extra ids.
   *
   * Drawn as a solid accent outline on the active group and a dashed one on each
   * extra, which is the same distinction the group list makes between its active
   * card and its other selected cards, so the two views cannot disagree.
   */
  setSelection(activeId: string | null, alsoIds: string[]): void {
    if (activeId === this.activeId && alsoIds.length === this.alsoIds.length
      && alsoIds.every((id, index) => id === this.alsoIds[index])) return;
    this.activeId = activeId;
    this.alsoIds = [...alsoIds];
    this.dirty = true;
  }

  /** True when `id` is selected in either rank. */
  private isSelected(id: string | null): boolean {
    return id !== null && (id === this.activeId || this.alsoIds.includes(id));
  }

  /**
   * Outlines one group as the hover/pick candidate, or clears it.
   *
   * Drawn as a fine dotted line with depthTest off, so an inward group below the
   * surface is still visible while it is being hovered, and so it reads as weaker
   * than the solid active outline if the pointer is over the active group. Canvas
   * hover reaches this through `updateHover`; rows and the picker call it directly,
   * which clears the canvas hover so a later pointer move re-resolves from scratch.
   */
  setHoverOutline(id: string | null): void {
    // The caller claims the hover: a row or the picker overrides what the canvas
    // pointer had outlined, and the canvas re-resolves on its next move.
    this.hoverFromCanvas = false;
    this.hoverFromPointer = null;
    if (this.hoverOutlineId === id) return;
    this.hoverOutlineId = id;
    this.dirty = true;
  }

  /**
   * Gives hover the face's groups and frame, so it can draw the outlined group's
   * placed footprint from the artwork data without any preview rebuild (spec 0011
   * AC3). Cheap enough to call on every state change; it stores references only.
   */
  setHoverGroups(groups: Group[], shared: Placement, tintAll = false): void {
    if (this.hoverGroups !== groups || this.hoverShared !== shared) this.dirty = true;
    this.hoverGroups = groups;
    this.hoverShared = shared;
    this.hoverTintAll = tintAll;
  }

  /** The group currently outlined for hover, from canvas pointer or a group row. */
  hoveredGroupId(): string | null {
    return this.hoverOutlineId;
  }

  /** True when the hover outline's line segments are drawn on the canvas. */
  hoverOutlineVisible(): boolean {
    return this.hoverOutline.object.visible;
  }

  /** True when the solid active-group outline is drawn on the canvas. */
  activeOutlineVisible(): boolean {
    return this.activeOutline.object.visible;
  }

  /** Line segments in the drawn active-group outline; 0 when it is hidden. */
  activeOutlineSegments(): number {
    const { object } = this.activeOutline;
    return object.visible ? object.geometry.getAttribute('instanceStart').count : 0;
  }

  /** Ids currently drawn with the dashed "also selected" outline, in selection order. */
  selectionOutlineIds(): string[] {
    return [...this.selectionOutlines].filter(([, outline]) => outline.object.visible).map(([id]) => id);
  }


  /** The face group with this id, or null when the app has not supplied one. */
  private groupById(id: string | null): Group | null {
    if (!id || !this.hoverGroups) return null;
    return this.hoverGroups.find((group) => group.id === id) ?? null;
  }

  /** Numbers each `Group.objects` array seen, so an outline is rebuilt when a group's shapes are swapped. */
  private readonly shapeSets = new WeakMap<Group['objects'], number>();
  private shapeSetCount = 0;

  /** Signature of everything a group's outline is built from, for the cache in `GroupOutline.show`. */
  private outlineSignature(group: Group): string {
    let shapes = this.shapeSets.get(group.objects);
    if (shapes === undefined) this.shapeSets.set(group.objects, shapes = ++this.shapeSetCount);
    const placement = effectivePlacement(group.placement, this.hoverShared ?? group.placement);
    return `${group.id}:${shapes}:${[placement.x, placement.y, placement.rotation, placement.scaleX, placement.scaleY].join(',')}`;
  }

  /**
   * Segment pairs tracing every placed contour of one group.
   *
   * One segment per contour point, so a multi-contour group (a ring's outer loop
   * and its hole) outlines every boundary it has.
   */
  private outlinePoints(group: Group): Float32Array | null {
    if (!this.hoverShared) return null;
    const placement = effectivePlacement(group.placement, this.hoverShared);
    const points: number[] = [];
    for (const object of group.objects) {
      for (const contour of object.contours) {
        const placed = placeContour(contour, placement);
        for (let i = 0; i < placed.length; i++) {
          const a = placed[i]!, b = placed[(i + 1) % placed.length]!;
          points.push(a[0], a[1], 0, b[0], b[1], 0);
        }
      }
    }
    // A group can own several bodies (its insert and each underprint layer, spec
    // 0025), so the tints below key on `entry.owner`, never on the mesh id.
    return points.length ? new Float32Array(points) : null;
  }

  /**
   * Draws the selection and hover overlays, and the mesh tints that go with them.
   *
   * Three states, three patterns, so "what is selected" and "what the pointer is
   * over" never depend on colour alone:
   *
   * - **Active** (the group the handles and fields edit): solid, heaviest accent
   *   outline and a dark accent tint on the mesh, so it is marked even with the
   *   pointer parked on bare model surface.
   * - **Also selected** (⇧/⌘-click extras, the ones "From selection" merges): the
   *   same accent, dashed and thinner, and tinted a step weaker.
   * - **Hover / pick candidate**: fine white dots and no tint, so it reads as a
   *   preview of a press rather than as a thing that is selected.
   *
   * Nothing is rebuilt here but the outline geometry, and only when that group or
   * its placement changed — the tints are material properties — so
   * `previewBuilds()` does not move (spec 0011 AC3). Outlines are hidden while a
   * drag runs: the dragged group is already obvious, and a hover under the pointer
   * would jitter across the artwork as it moves.
   */
  private drawOverlays(): void {
    const at = this.planeBasis;
    const active = this.activeId;
    const hovered = this.hoverOutlineId;
    const extraIds = this.alsoIds;
    const draw = (outline: GroupOutline, id: string | null, force = false): void => {
      const group = this.groupById(id);
      // The hover layer is suppressed while its group is already selected: the
      // solid or dashed selection outline says more, and two patterns over one edge
      // read as noise.
      if (!group || (!force && this.isSelected(id)) || this.drag) { outline.hide(); return; }
      outline.show(this.outlineSignature(group), () => this.outlinePoints(group), at);
    };

    // Hover first, extra selections next, active last: drawn in that order the
    // solid active edge is on top wherever the layers overlap.
    draw(this.hoverOutline, hovered);
    const live = new Set(extraIds);
    for (const [id, outline] of this.selectionOutlines) {
      if (live.has(id)) continue;
      outline.disposeFrom(this.scene);
      this.selectionOutlines.delete(id);
    }
    for (const id of extraIds) {
      let outline = this.selectionOutlines.get(id);
      if (!outline) {
        outline = new GroupOutline(SELECTED_STROKE, OVERLAY_ORDER.selected);
        this.selectionOutlines.set(id, outline);
        outline.addTo(this.scene);
      }
      draw(outline, id, true);
    }
    draw(this.activeOutline, active, true);

    // Dash length is a screen distance: recompute it for the current zoom.
    const perPixel = this.handles ? this.planePerPixel() : 1;
    this.hoverOutline.setDash(perPixel);
    for (const outline of this.selectionOutlines.values()) outline.setDash(perPixel);

    // Mesh glow mirrors the outlines, so a group too small for its outline to read
    // still shows its rank. Selection wins over hover: in All-groups scope a drag
    // moves everything and every group lights up, but the one the fields edit
    // glows hardest so it never disappears into the crowd.
    const extras = new Set(extraIds);
    const hovering = this.hoverTintAll && hovered !== null;
    for (const [, entry] of this.shapeMeshes) {
      const material = entry.materials[0];
      if (!material.emissive) continue;
      const owned = entry.owner;
      const glow = owned === active ? ACTIVE_GLOW
        : extras.has(owned) ? SELECTED_GLOW
          : hovering ? HOVER_GLOW : 0;
      if (material.emissive.getHex() !== material.color.getHex()) material.emissive.copy(material.color);
      if (material.emissiveIntensity !== glow) material.emissiveIntensity = glow;
    }
  }

  setPreview(shapes: PreviewShape[], ghostId?: string | null): void {
    if (ghostId !== undefined) this.ghostId = ghostId;
    const live = new Set(shapes.map((shape) => shape.id));
    for (const child of [...this.previewGroup.children]) {
      if (live.has(child.name)) continue;
      this.previewGroup.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
      this.shapeMeshes.delete(child.name);
    }
    for (const [index, shape] of shapes.entries()) {
      let entry = this.shapeMeshes.get(shape.id);
      if (!entry) {
        // polygonOffset pulls the preview toward the camera in depth only. A flush
        // inward insert shares its top face exactly with the model's surface, and
        // without this the two depth-fight and the group stripes (see roadmap).
        const solid = new THREE.MeshStandardMaterial({
          color: shape.color, side: THREE.DoubleSide, roughness: 0.6,
          polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        });
        const ghost = new THREE.MeshStandardMaterial({
          color: shape.color, side: THREE.DoubleSide, transparent: true, opacity: 0.22,
          depthWrite: false, roughness: 0.9,
        });
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), [solid, ghost]);
        mesh.name = shape.id;
        this.previewGroup.add(mesh);
        entry = { mesh, materials: [solid, ghost], owner: shape.owner ?? shape.id };
        this.shapeMeshes.set(shape.id, entry);
      }
      entry.owner = shape.owner ?? shape.id;
      // Coplanar tops tie in depth and the later draw wins, so draw in the order given, as
      // the result and the export do. At one renderOrder three sorts by material age.
      // The fraction keeps every preview mesh above the face tints (1) and under the outlines.
      entry.mesh.renderOrder = 2 + index / shapes.length;
      entry.materials[0].color.set(shape.color);
      entry.materials[1].color.set(shape.color);
      // Replacing a drawing keeps the group and so this material, and three builds
      // the shading into its program.
      if (entry.materials[0].flatShading !== shape.flatShading) {
        entry.materials[0].flatShading = shape.flatShading;
        entry.materials[0].needsUpdate = true;
      }
      // A previous draft frame may have left a placement matrix on this mesh;
      // freshly clipped geometry is already in world space.
      entry.mesh.matrixAutoUpdate = true;
      entry.mesh.matrix.identity();
      entry.mesh.matrixWorldNeedsUpdate = true;
      // No active group (or only a few groups): every remainder is legible.
      const showGhost = !this.ghostId || (shape.owner ?? shape.id) === this.ghostId || shapes.length <= 3;
      entry.mesh.geometry.dispose();
      entry.mesh.geometry = mergeGeometry(shape.mesh, showGhost ? shape.outside : EMPTY_MESH);
    }
    if (this.highlight) this.highlight.visible = shapes.length === 0;
    this.dirty = true;
  }

  /**
   * Shows corner/edge resize squares, a move dot with the rotation pivot and a
   * rotation ring for one group. The graphics are built once; this only swaps the
   * data they are laid out from, so a drag frame allocates nothing on the GPU.
   */
  setHandles(handles: TransformHandles | null): void {
    this.handles = handles;
    if (!handles || !this.face) {
      this.handleGroup.visible = false;
      this.hoverHandle = null;
      this.dirty = true;
      return;
    }
    this.handleGroup.visible = true;
    const positions = this.outline.geometry.getAttribute('position') as THREE.BufferAttribute;
    handles.corners.forEach(([x, y], index) => positions.setXYZ(index, x, y, 0));
    positions.needsUpdate = true;
    this.outline.geometry.computeBoundingSphere();
    this.dirty = true;
  }

  /**
   * Rigidly moves an already-clipped preview mesh, so a drag frame costs no
   * boolean work. `matrix` is in world space; null restores the mesh's own place.
   */
  setPreviewTransform(id: string, matrix: THREE.Matrix4 | null): void {
    const entry = this.shapeMeshes.get(id);
    if (!entry) return;
    if (matrix) {
      entry.mesh.matrixAutoUpdate = false;
      entry.mesh.matrix.copy(matrix);
      entry.mesh.matrixWorldNeedsUpdate = true;
    } else if (!entry.mesh.matrixAutoUpdate) {
      entry.mesh.matrixAutoUpdate = true;
      entry.mesh.matrix.identity();
      entry.mesh.matrixWorldNeedsUpdate = true;
    }
    this.dirty = true;
  }

  /**
   * Points the camera at the model's centre from a named axis view or a direction
   * toward the camera (a cube corner or edge). The single entry point for the
   * cube, the test hook and any future shortcut, so none of them can disagree.
   *
   * Up is +Z unless the view looks straight along Z; then it is +Y, so TOP and
   * BOTTOM read the way their cube faces are labelled.
   */
  setView(view: ViewDirection, { animate = false }: { animate?: boolean } = {}): void {
    if (!this.model) return;
    const box = new THREE.Box3().setFromObject(this.model);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    const direction = new THREE.Vector3(...(typeof view === 'string' ? VIEWS[view] : view)).normalize();
    const up = Math.abs(direction.z) > 0.999 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    this.moveCamera(direction, up, center, size * 1.6, animate);
  }

  /** Frames the whole model from a 3/4 angle, so several faces are visible. */
  frameModel({ animate = false }: { animate?: boolean } = {}): void {
    if (!this.model) return;
    const box = new THREE.Box3().setFromObject(this.model);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    this.moveCamera(new THREE.Vector3(1, 1, 1).normalize(), new THREE.Vector3(0, 0, 1), center, size * Math.sqrt(3), animate);
  }

  /** A 90° turn about the screen's horizontal or vertical axis, from a cube arrow. */
  private turn(arrow: CubeArrow): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const toward = offset.clone().normalize();
    const up = this.camera.up.clone().projectOnPlane(toward).normalize();
    const right = up.clone().cross(toward);
    const next: Record<CubeArrow, [THREE.Vector3, THREE.Vector3]> = {
      up: [up, toward.clone().negate()],
      down: [up.clone().negate(), toward],
      right: [right, up],
      left: [right.clone().negate(), up],
    };
    const [direction, nextUp] = next[arrow];
    this.moveCamera(direction, nextUp, this.controls.target.clone(), offset.length(), true);
  }

  /** Rolls the view about the line of sight; positive turns the picture counter-clockwise. */
  private roll(radians: number): void {
    const toward = this.camera.position.clone().sub(this.controls.target).normalize();
    this.camera.up.applyAxisAngle(toward, -radians).normalize();
    this.controls.update();
    this.dirty = true;
  }

  /**
   * Claims a plain left press for the screen-space orbit.
   *
   * Capture is taken and the event stopped, so OrbitControls cannot also start
   * its own turntable orbit — whose axis was baked from the default camera up at
   * construction and so points along world +Y, whose poles sit at the model's
   * front and back.
   */
  private startOrbit(event: PointerEvent): void {
    event.preventDefault();
    event.stopImmediatePropagation();
    this.renderer.domElement.setPointerCapture(event.pointerId);
    this.orbit = { pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY };
  }

  /**
   * Orbits the camera in screen space: a rightward or downward drag turns the
   * model the way OrbitControls does, but about the camera's own up and right
   * axes rather than a world axis.
   *
   * OrbitControls fixes its turntable axis at construction, from `camera.up`,
   * before any view re-points it — so in this Z-up app the poles (dead azimuth,
   * and views where the baked up lies along the line of sight, which flips) sit
   * at the model's front, back and along the bottom-view sweeps. Rotating the
   * offset and the up vector together about screen axes has no axis at all to
   * be stuck on: the view sweeps smoothly past every pole, upside down included.
   */
  private orbitBy(dx: number, dy: number): void {
    if (!dx && !dy) return;
    const element = this.renderer.domElement;
    // OrbitControls' own scale: a drag of the canvas height is a full turn.
    const scale = (2 * Math.PI) / Math.max(element.clientHeight, 1);
    const offset = this.camera.position.clone().sub(this.controls.target);
    const toward = offset.clone().normalize();
    const up = this.camera.up.clone().projectOnPlane(toward).normalize();
    const right = up.clone().cross(toward);
    const turn = new THREE.Quaternion()
      .setFromAxisAngle(up, -dx * scale)
      .multiply(new THREE.Quaternion().setFromAxisAngle(right, -dy * scale));
    this.camera.up.copy(up).applyQuaternion(turn).normalize();
    offset.applyQuaternion(turn);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this.dirty = true;
  }

  /**
   * Moves the camera to look at `target` from `direction` (toward the camera),
   * either at once or by interpolating the camera's orientation so the cube turns
   * visibly rather than jumping.
   */
  private moveCamera(direction: THREE.Vector3, up: THREE.Vector3, target: THREE.Vector3, distance: number, animate: boolean): void {
    // Spend any orbit inertia now; left in OrbitControls it would nudge the camera
    // off the requested view after it arrives.
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    const to = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().lookAt(target.clone().addScaledVector(direction, distance), target, up),
    );
    if (!animate) {
      this.flight = null;
      this.applyOrientation(to, target, distance);
      return;
    }
    this.flight = {
      from: this.camera.quaternion.clone(), to,
      fromTarget: this.controls.target.clone(), toTarget: target.clone(),
      fromDistance: this.camera.position.distanceTo(this.controls.target), toDistance: distance,
      start: performance.now(),
    };
    this.dirty = true;
  }

  private stepFlight(): void {
    const flight = this.flight!;
    const t = Math.min(1, (performance.now() - flight.start) / FLIGHT_MS);
    const eased = t * t * (3 - 2 * t);
    const orientation = flight.from.clone().slerp(flight.to, eased);
    const target = flight.fromTarget.clone().lerp(flight.toTarget, eased);
    this.applyOrientation(orientation, target, flight.fromDistance + (flight.toDistance - flight.fromDistance) * eased);
    if (t >= 1) this.flight = null;
  }

  private applyOrientation(orientation: THREE.Quaternion, target: THREE.Vector3, distance: number): void {
    this.camera.up.set(0, 1, 0).applyQuaternion(orientation);
    this.camera.position.copy(target).addScaledVector(new THREE.Vector3(0, 0, 1).applyQuaternion(orientation), distance);
    this.controls.target.copy(target);
    this.controls.update();
    this.dirty = true;
  }

  /** Where the camera looks and which way is up, normalised; for tests and diagnostics. */
  cameraState(): { direction: number[]; up: number[]; moving: boolean } {
    const direction = this.controls.target.clone().sub(this.camera.position).normalize();
    const up = this.camera.up.clone().projectOnPlane(direction).normalize();
    return { direction: direction.toArray(), up: up.toArray(), moving: this.flight !== null };
  }

  /** The view cube's place on screen and the face turned toward the user; null with no model. */
  viewCubeState(): { x: number; y: number; size: number; ringRadius: number; centreFace: string | null } | null {
    if (!this.model) return null;
    this.cube.sync(this.camera);
    const rect = this.cube.rect(this.renderer.domElement.clientWidth);
    return { ...rect, ringRadius: this.cube.ringPixels, centreFace: this.cube.centreFace() };
  }

  /**
   * Canvas point (CSS pixels) of a view-cube control: a zone direction, the home
   * button, an arrow, or the ring at an angle (radians, counter-clockwise from 3 o'clock).
   */
  viewCubePoint(target: CubeDirection | 'home' | 'ring' | CubeArrow, ringAngle?: number): { x: number; y: number } | null {
    if (!this.model) return null;
    this.cube.sync(this.camera);
    return this.cube.pointOf(target, this.renderer.domElement.clientWidth, ringAngle);
  }

  /** World-space bounds of every drawn preview mesh, for tests and diagnostics. */
  previewBounds(): { id: string; min: number[]; max: number[]; color: string }[] {
    return this.previewGroup.children.map((child) => {
      child.updateMatrixWorld(true);
      // Precise: by default a turned mesh gets the box round its turned box, which is too large.
      const box = new THREE.Box3().setFromObject(child, true);
      const color = `#${this.shapeMeshes.get(child.name)!.materials[0].color.getHexString()}`;
      return { id: child.name, min: box.min.toArray(), max: box.max.toArray(), color };
    });
  }

  /**
   * The handles as laid out for the current camera: corners after any push away
   * from the centre, the edge squares that were kept, and the ring radius (0 when
   * the ring was dropped). Null when no group is active.
   */
  get transformHandles(): TransformHandles & { edges: [number, number][]; rotationRadius: number; ring: boolean } | null {
    const layout = this.layoutHandles();
    if (!this.handles || !layout) return null;
    return {
      ...this.handles,
      corners: layout.corners.map((corner) => corner.at),
      edges: layout.edges.map((edge) => edge.at),
      rotationRadius: layout.ring ?? 0,
      ring: layout.ring !== null,
    };
  }

  /** Face-plane points to world space, for callers building preview matrices. */
  planeToWorld(): THREE.Matrix4 {
    return this.planeBasis.clone();
  }

  /** Normalised device coordinates of a client point, for raycasting. */
  private aim(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  /**
   * Face-plane millimetres of a screen position.
   *
   * Used to measure material depth under a screen point without duplicating the
   * raycast maths here.
   */
  facePointAt(x: number, y: number): { u: number; v: number } | null {
    if (!this.face) return null;
    this.aim(x, y);
    const point = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.plane, point)) return null;
    const local = point.applyMatrix4(this.planeBasis.clone().invert());
    return { u: local.x, v: local.y };
  }

  /** The active artwork's projected bounding quadrilateral, independent of preview mesh matrices. */
  /** Group ids under a face-plane point, topmost first; empty when none. */
  groupsUnderPoint(u: number, v: number): string[] {
    return this.callbacks.groupsAt?.(u, v) ?? [];
  }

  private pointIsOnArtwork(clientX: number, clientY: number): boolean {
    if (!this.handles) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    const points = this.handles.corners.map(([u, v]) => this.facePointToScreen(u, v));
    if (points.some((point) => !point)) return false;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i]!, b = points[j]!;
      if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  /** Screen position of a world point, in CSS pixels relative to the canvas. */
  projectWorld(x: number, y: number, z: number): { x: number; y: number } | null {
    const projected = new THREE.Vector3(x, y, z).project(this.camera);
    if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y)) return null;
    const width = this.renderer.domElement.clientWidth;
    const height = this.renderer.domElement.clientHeight;
    return { x: ((projected.x + 1) / 2) * width, y: ((1 - projected.y) / 2) * height };
  }

  /**
   * Screen position of a point on the selected face's plane, in CSS pixels
   * relative to the canvas.
   *
   * Exists so callers can name a spot on the model instead of guessing pixel
   * coordinates: the face picker and every e2e test hit what they mean to hit.
   */
  facePointToScreen(u: number, v: number): { x: number; y: number } | null {
    const world = new THREE.Vector3(u, v, 0).applyMatrix4(this.planeBasis);
    return this.projectWorld(world.x, world.y, world.z);
  }

  setHighlightVisible(visible: boolean): void {
    if (this.highlight) this.highlight.visible = visible;
    this.dirty = true;
  }

  /** Pointer position in face-plane millimetres, plus its distance from the camera. */
  private planePoint(event: PointerEvent): { u: number; v: number; distance: number } | null {
    if (!this.face) return null;
    this.aim(event.clientX, event.clientY);
    const point = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.plane, point)) return null;
    // planeBasis already translates by the face origin, so inverting it is the
    // whole mapping; subtracting the origin here too would offset the result.
    const local = point.applyMatrix4(this.planeBasis.clone().invert());
    const distance = this.raycaster.ray.origin.distanceTo(point);
    return { u: local.x, v: local.y, distance };
  }

  /** Millimetres per screen pixel at a distance from the camera, for pixel-sized grab areas. */
  private worldPerPixel(distance: number): number {
    const height = this.renderer.domElement.clientHeight || 1;
    return (2 * distance * Math.tan((this.camera.fov * Math.PI) / 360)) / height;
  }

  /**
   * Which control sits under a canvas point: the *nearest* one within its own
   * grab radius. Point targets are measured in screen pixels; the ring by how far
   * the pointer's face-plane radius is from the ring's, converted at the pointer.
   */
  private hitHandle(x: number, y: number, point: { u: number; v: number; distance: number }): HandleTarget | null {
    const layout = this.layoutHandles();
    if (!layout) return null;
    let best: HandleTarget | null = null;
    let bestDistance = Infinity;
    const consider = (target: HandleTarget, distance: number, limit: number) => {
      if (distance <= limit && distance < bestDistance) { best = target; bestDistance = distance; }
    };
    const pixelsTo = (at: [number, number]) => {
      const screen = this.facePointToScreen(at[0], at[1]);
      return screen ? Math.hypot(screen.x - x, screen.y - y) : Infinity;
    };
    consider(layout.centre, pixelsTo(layout.centre.at), CENTRE_HIT_PIXELS);
    for (const target of [...layout.corners, ...layout.edges]) consider(target, pixelsTo(target.at), HANDLE_HIT_PIXELS);
    if (layout.ring !== null) {
      const [cu, cv] = layout.centre.at;
      const off = Math.abs(Math.hypot(point.u - cu, point.v - cv) - layout.ring) / this.worldPerPixel(point.distance);
      consider({ id: 'ring', kind: 'rotate', at: layout.centre.at, cursor: ROTATE_CURSOR }, off, RING_HIT_PIXELS);
    }
    return best;
  }

  /** Canvas-relative CSS pixels of a pointer event. */
  private canvasPoint(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private cubeHit(x: number, y: number): CubeHit | null {
    return this.model ? this.cube.hit(x, y, this.renderer.domElement.clientWidth) : null;
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.target !== this.renderer.domElement) return;
    this.downAt.set(event.clientX, event.clientY);
    const at = this.canvasPoint(event);
    const cubeHit = event.button === 0 ? this.cubeHit(at.x, at.y) : null;
    if (cubeHit) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.renderer.domElement.setPointerCapture(event.pointerId);
      this.cubePress = {
        hit: cubeHit, pointerId: event.pointerId, dragging: false,
        lastAngle: this.cube.angleAt(at.x, at.y, this.renderer.domElement.clientWidth),
      };
      return;
    }
    // Any other press takes the camera back from a cube animation.
    this.flight = null;
    // A plain left press that no artwork claims orbits the camera directly in
    // screen space; other buttons and modifier drags still reach OrbitControls,
    // which pans and dollies.
    const plainLeft = event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey
      // Touch pointers keep OrbitControls, whose two-finger gestures need every
      // pointerdown it registers for; mouse and pen orbit in screen space.
      && event.pointerType !== 'touch';
    const point = this.face ? this.planePoint(event) : null;
    if (!point) {
      if (plainLeft) this.startOrbit(event);
      return;
    }
    const target = event.button === 0 ? this.hitHandle(at.x, at.y, point) : null;
    const handle = target?.kind ?? null;
    // In Selected-groups scope a move-press on artwork selects the pressed group
    // before the drag starts, so the drag moves what was pressed, not whatever was
    // active before (spec 0011 AC6). A press that reaches one of several selected
    // groups keeps them all (spec 0051). All-groups scope moves everything, so the
    // selection stays as it was. Handles win: a corner press keeps the selection,
    // and only a plain left press selects: a rotate gesture keeps it too. It runs
    // before the grab test, so the box of the new selection is what the drag is
    // built from.
    // A ⇧-press may be a click that adds to or removes from the selection, so it
    // selects only once it turns into a drag.
    const plainMove = handle === null && event.button === 0 && !event.ctrlKey && !event.metaKey;
    const pressed = plainMove ? this.groupsUnderPoint(point.u, point.v) : [];
    if (pressed.length && !event.shiftKey) this.callbacks.onPressGroup?.(pressed);
    // A drag only edits artwork when it starts on a handle, or on the artwork
    // itself. Anywhere else the pointer belongs to the camera, so orbiting works
    // on a trackpad and a stray drag cannot fling the artwork off the part.
    const onArtwork = handle !== null || pressed.length > 0 || this.pointIsOnArtwork(event.clientX, event.clientY);
    const kind: 'move' | 'rotate' | 'scale' | null = handle
      ?? (onArtwork ? (event.button === 2 || event.ctrlKey || event.metaKey ? 'rotate' : event.button === 0 ? 'move' : null) : null);
    if (!kind) {
      if (plainLeft) this.startOrbit(event);
      return;
    }
    // A still press on overlapping artwork may become the group picker. Handles and
    // a single-group press skip straight to the drag, so the common cases are
    // untouched and no timer runs.
    if (kind === 'move' && handle === null) {
      const under = this.groupsUnderPoint(point.u, point.v);
      if (under.length > 1) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        // Notify the app immediately (before the hold timer) so a hold-hint can
        // appear on the first multi-group press without delaying the interaction.
        this.callbacks.onMultiHit?.(under, { x: rect.left + this.canvasPoint(event).x, y: rect.top + this.canvasPoint(event).y });
        this.hold = {
          groups: under,
          pointerId: event.pointerId,
          clientX: event.clientX,
          clientY: event.clientY,
          timer: window.setTimeout(() => {
            const held = this.hold;
            this.hold = null;
            // The drag never started, so there is nothing to cancel: the press is
            // spent on the menu.
            this.drag = null;
            this.readout.hidden = true;
            this.renderer.domElement.style.cursor = '';
            this.pressSpent = true;
            this.callbacks.onHold?.(held?.groups ?? under, { x: rect.left + this.canvasPoint(event).x, y: rect.top + this.canvasPoint(event).y });
          }, HOLD_MS),
        };
      }
    }
    event.preventDefault();
    // Stops the same event reaching OrbitControls, which would otherwise orbit the
    // camera while the artwork moves.
    event.stopImmediatePropagation();
    this.renderer.domElement.setPointerCapture(event.pointerId);
    const center: [number, number] = this.handles ? [...this.handles.center] : [0, 0];
    const stretches = event.altKey && !this.callbacks.selectionSize?.();
    const cursor = target?.kind === 'move' ? 'grabbing' : target?.cursor ?? (kind === 'rotate' ? ROTATE_CURSOR : 'grabbing');
    this.drag = {
      kind,
      handle,
      started: handle !== null,
      pressed: event.shiftKey ? pressed : [],
      startU: point.u,
      startV: point.v,
      sentU: 0,
      sentV: 0,
      // Rotation is about the handle centre. Measuring from the face origin made
      // circling a moved ring sweep almost no angle.
      lastAngle: Math.atan2(point.v - center[1], point.u - center[0]),
      swept: 0,
      sentDegrees: 0,
      startRotation: this.callbacks.placement?.()?.rotation ?? 0,
      startDistance: Math.hypot(point.u - center[0], point.v - center[1]),
      // Alt on an edge handle stretches the axis it moves in (spec 0008): a
      // horizontal edge travels in y, a vertical one in x.
      stretchAxis: stretches && /^edge[02]$/.test(target?.id ?? '') ? 'y'
        : stretches && /^edge[13]$/.test(target?.id ?? '') ? 'x' : null,
      startAxisDistance: 1,
      scaleFactor: 1,
      center,
      pointerId: event.pointerId,
      at: [point.u, point.v],
      cursor,
    };
    if (this.drag.stretchAxis) {
      const [au, av] = this.stretchAxisUnit(this.drag.stretchAxis, this.drag.startRotation);
      this.drag.startAxisDistance = (point.u - center[0]) * au + (point.v - center[1]) * av;
      if (Math.abs(this.drag.startAxisDistance) < 1e-6) this.drag.stretchAxis = null;
    }
    this.hoverHandle = target?.id ?? null;
    this.setHoverRegion(null);
    this.renderer.domElement.style.cursor = cursor;
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.cubePress) {
      if (event.pointerId === this.cubePress.pointerId) this.dragCube(event);
      return;
    }
    if (this.orbit) {
      if (event.pointerId === this.orbit.pointerId) {
        this.orbitBy(event.clientX - this.orbit.lastX, event.clientY - this.orbit.lastY);
        this.orbit.lastX = event.clientX;
        this.orbit.lastY = event.clientY;
      }
      return;
    }
    if (!this.drag) {
      // Hover is resolved once per frame; a held button belongs to an orbit or pan.
      this.hoverAt = event.buttons ? null : this.canvasPoint(event);
      this.hoverFromCanvas = true;
      this.hoverPending = true;
      return;
    }
    const drag = this.drag;
    const left = this.downAt.distanceTo(new THREE.Vector2(event.clientX, event.clientY)) > CLICK_PIXELS;
    if (this.hold && left) {
      // It moved before the timer fired, so this press is a drag, not a menu.
      window.clearTimeout(this.hold.timer);
      this.hold = null;
    }
    if (event.pointerId !== drag.pointerId) return;
    if (!drag.started) {
      if (!left) return;
      // The first move sent is measured from the press, so the artwork catches up.
      drag.started = true;
      if (drag.pressed.length) this.callbacks.onPressGroup?.(drag.pressed);
    }
    const point = this.planePoint(event);
    if (!point) return;
    drag.at = [point.u, point.v];
    this.dirty = true;
    if (drag.kind === 'rotate') {
      const angle = Math.atan2(point.v - drag.center[1], point.u - drag.center[0]);
      let step = angle - drag.lastAngle;
      if (step > Math.PI) step -= Math.PI * 2;
      if (step < -Math.PI) step += Math.PI * 2;
      drag.lastAngle = angle;
      drag.swept += step * DEG;
      // Shift snaps the resulting rotation to whole 15° steps, not 15° from the start.
      const wanted = event.shiftKey
        ? Math.round((drag.startRotation + drag.swept) / ROTATE_SNAP_DEGREES) * ROTATE_SNAP_DEGREES - drag.startRotation
        : drag.swept;
      const degrees = wanted - drag.sentDegrees;
      if (degrees) {
        drag.sentDegrees = wanted;
        this.callbacks.onDrag({ du: 0, dv: 0, drot: degrees / DEG, scaleFactor: 1, handle: drag.handle });
      }
      this.showReadout(event);
      return;
    }
    if (drag.kind === 'scale') {
      if (drag.stretchAxis) {
        // Project the pointer onto the stretched axis's own direction: the other
        // axis does not move the artwork, so sweeping past the centre does not
        // collapse the group to zero and back.
        const [au, av] = this.stretchAxisUnit(drag.stretchAxis, drag.startRotation);
        const current = (point.u - drag.center[0]) * au + (point.v - drag.center[1]) * av;
        drag.scaleFactor = current / drag.startAxisDistance;
        this.callbacks.onDrag({ du: 0, dv: 0, drot: 0, scaleFactor: drag.scaleFactor, axis: drag.stretchAxis, handle: 'scale' });
      } else {
        const current = Math.hypot(point.u - drag.center[0], point.v - drag.center[1]);
        drag.scaleFactor = drag.startDistance > 1e-6 ? current / drag.startDistance : 1;
        this.callbacks.onDrag({ du: 0, dv: 0, drot: 0, scaleFactor: drag.scaleFactor, handle: 'scale' });
      }
      this.showReadout(event);
      return;
    }
    let wantedU = point.u - drag.startU, wantedV = point.v - drag.startV;
    // Shift keeps only the dominant face axis; the other is taken back if it was sent.
    if (event.shiftKey) {
      if (Math.abs(wantedU) >= Math.abs(wantedV)) wantedV = 0;
      else wantedU = 0;
    }
    const du = wantedU - drag.sentU, dv = wantedV - drag.sentV;
    if (du || dv) {
      drag.sentU = wantedU;
      drag.sentV = wantedV;
      this.callbacks.onDrag({ du, dv, drot: 0, scaleFactor: 1, handle: drag.handle });
    }
    this.showReadout(event);
  };

  /** The value being changed, beside the pointer: the field's value when the placement is known. */
  private showReadout(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    const placement = this.callbacks.placement?.() ?? null;
    const size = this.callbacks.selectionSize?.();
    const units = getPreferences().units;
    let text: string;
    if (drag.kind === 'rotate') {
      text = placement ? `${placement.rotation.toFixed(1)}°` : `${drag.sentDegrees >= 0 ? '+' : ''}${drag.sentDegrees.toFixed(1)}°`;
    } else if (drag.kind === 'scale') {
      if (size) {
        text = `${formatSummary(size.width, units)} × ${formatSummary(size.height, units)} ${unitSuffix(units)}`;
      } else if (drag.stretchAxis) {
        const value = placement ? placement[drag.stretchAxis === 'x' ? 'scaleX' : 'scaleY'] * 100 : drag.scaleFactor * 100;
        text = `${drag.stretchAxis === 'x' ? 'X' : 'Y'} ${(value).toFixed(1)}%`;
      } else if (placement) {
        const uniform = placement.scaleX === placement.scaleY;
        text = uniform ? `${(placement.scaleX * 100).toFixed(1)}%` : `X ${(placement.scaleX * 100).toFixed(1)}% · Y ${(placement.scaleY * 100).toFixed(1)}%`;
      } else {
        text = `×${drag.scaleFactor.toFixed(3)}`;
      }
    } else {
      text = `Δx ${formatSummary(drag.sentU, units)} ${unitSuffix(units)} · Δy ${formatSummary(drag.sentV, units)} ${unitSuffix(units)}`;
    }
    const host = this.host.getBoundingClientRect();
    this.readout.textContent = text;
    this.readout.dataset.kind = drag.kind;
    this.readout.style.left = `${event.clientX - host.left + 18}px`;
    this.readout.style.top = `${event.clientY - host.top + 18}px`;
    this.readout.hidden = false;
  }

  /** Ring drags roll the view; any other cube press only counts as a click on release. */
  private dragCube(event: PointerEvent): void {
    const press = this.cubePress!;
    const at = this.canvasPoint(event);
    const moved = this.downAt.distanceTo(new THREE.Vector2(event.clientX, event.clientY)) > CLICK_PIXELS;
    // An arrow sits on the ring, so dragging from an arrow is a ring drag too.
    if (!press.dragging && moved && (press.hit.kind === 'ring' || press.hit.kind === 'arrow')) {
      press.dragging = true;
      this.flight = null;
      this.renderer.domElement.style.cursor = 'grabbing';
    }
    if (!press.dragging) return;
    const angle = this.cube.angleAt(at.x, at.y, this.renderer.domElement.clientWidth);
    let step = angle - press.lastAngle;
    if (step > Math.PI) step -= Math.PI * 2;
    if (step < -Math.PI) step += Math.PI * 2;
    press.lastAngle = angle;
    this.roll(step);
  }

  private onPointerUp = (event: PointerEvent): void => {
    // Releasing before the timer fires is a click, never a menu.
    if (this.hold) { window.clearTimeout(this.hold.timer); this.hold = null; }
    this.orbit = null;
    const spent = this.pressSpent;
    this.pressSpent = false;
    if (this.renderer.domElement.hasPointerCapture(event.pointerId)) this.renderer.domElement.releasePointerCapture(event.pointerId);
    const moved = this.downAt.distanceTo(new THREE.Vector2(event.clientX, event.clientY)) > CLICK_PIXELS;
    if (this.cubePress) {
      const { hit, dragging } = this.cubePress;
      this.cubePress = null;
      // A drag never selects anything: releasing over a face after rolling the ring
      // must not also turn to that face.
      if (!dragging && !moved) {
        if (hit.kind === 'zone') this.setView(hit.direction, { animate: true });
        else if (hit.kind === 'home') this.frameModel({ animate: true });
        else if (hit.kind === 'arrow') this.turn(hit.arrow);
      }
      this.hoverAt = this.canvasPoint(event);
      this.hoverPending = true;
      return;
    }
    // A press on a handle or artwork that never moved still picks a face below,
    // but must not clear the selection.
    const claimed = this.drag !== null;
    if (this.drag) {
      // Artwork dragged away and back to where it was pressed is still a drag, not a click.
      const dragged = moved || (this.drag.handle === null && this.drag.started);
      this.drag = null;
      this.readout.hidden = true;
      this.hoverAt = this.canvasPoint(event);
      this.hoverPending = true;
      this.dirty = true;
      if (dragged) { this.callbacks.onDragEnd(); return; }
    }
    // A press that opened or dismissed the picker is not also a click.
    if (!this.model || moved || spent) return;
    if (this.face) {
      const point = this.planePoint(event);
      const under = point ? this.groupsUnderPoint(point.u, point.v) : [];
      if (under.length) {
        const additive = event.shiftKey || event.metaKey || event.ctrlKey;
        this.callbacks.onSelectGroup?.(under[0]!, additive);
        this.hoverPending = true;
        return;
      }
    }
    this.aim(event.clientX, event.clientY);
    const hit = this.raycaster.intersectObject(this.model, false)[0];
    if (hit?.faceIndex == null) {
      if (this.face && !claimed) this.callbacks.onClickEmptyFace?.();
      return;
    }
    this.callbacks.onFacePicked(hit.faceIndex, claimed);
  };

  /**
   * Resolves what the pointer is over, once per frame: the cube, a handle, the
   * artwork, or a planar face a click would add. Sets the cursor and the hover
   * highlights to match, so every control says what a press will do.
   */
  private updateHover(): void {
    this.hoverPending = false;
    if (this.drag || this.cubePress) return;
    const at = this.hoverAt;
    const canvas = this.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    const cubeHit = at ? this.cubeHit(at.x, at.y) : null;
    if (this.cube.setHover(cubeHit)) this.dirty = true;
    let cursor = '';
    let handle: string | null = null;
    let region: readonly number[] | null = null;
    if (cubeHit) {
      cursor = cubeHit.kind === 'ring' ? 'grab' : 'pointer';
    } else if (at && this.model && !this.listed) {
      const clientX = rect.left + at.x, clientY = rect.top + at.y;
      const point = this.face ? this.planePoint({ clientX, clientY } as PointerEvent) : null;
      const target = point ? this.hitHandle(at.x, at.y, point) : null;
      if (target) {
        cursor = target.cursor;
        handle = target.id;
      } else if (this.face && this.pointIsOnArtwork(clientX, clientY)) {
        cursor = 'move';
      } else {
        this.aim(clientX, clientY);
        const hit = this.raycaster.intersectObject(this.model, false)[0];
        // The active face is already highlighted; a click there adds nothing.
        if (hit?.faceIndex != null && !this.faceTriangles.has(hit.faceIndex)) {
          region = this.source && flatFace(this.source, hit.faceIndex);
          if (region) cursor = 'pointer';
        }
      }
    }
    if (handle !== this.hoverHandle) { this.hoverHandle = handle; this.dirty = true; }
    this.setHoverRegion(region);
    // Group hover, the plan for the pointer press: when the pointer is on the
    // canvas and no handle or cube wins, the topmost group under it is outlined
    // (spec 0011 AC2). A row or picker hover claims the outline instead until
    // the pointer moves on the canvas again.
    const point = at && this.face && this.callbacks.groupsAt && !handle && !cubeHit
      ? this.planePoint({ clientX: rect.left + at.x, clientY: rect.top + at.y } as PointerEvent)
      : null;
    const under = point ? this.groupsUnderPoint(point.u, point.v) : [];
    const id = under.length ? under[0]! : null;
    if (this.hoverFromCanvas && id !== this.hoverFromPointer) {
      this.hoverFromPointer = id;
      this.hoverOutlineId = id;
      this.dirty = true;
    }
    if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  }

  /** Shows the hover highlight over one planar region of the model, or hides it. */
  private setHoverRegion(region: readonly number[] | null): void {
    if (region === this.hoverRegion) return;
    this.hoverRegion = region;
    this.hoverFace.visible = region !== null && this.model !== null;
    if (region && this.model) {
      this.hoverFace.geometry.dispose();
      this.hoverFace.geometry = this.regionGeometry(region);
    }
    this.dirty = true;
  }

  /** Some of the model's triangles, on its own vertices. */
  private regionGeometry(region: readonly number[]): THREE.BufferGeometry {
    const source = this.model!.geometry;
    const index = source.getIndex()!;
    const triangles = new Uint32Array(region.length * 3);
    region.forEach((triangle, i) => {
      triangles[i * 3] = index.getX(triangle * 3);
      triangles[i * 3 + 1] = index.getX(triangle * 3 + 1);
      triangles[i * 3 + 2] = index.getX(triangle * 3 + 2);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', source.getAttribute('position'));
    geometry.setIndex(new THREE.BufferAttribute(triangles, 1));
    return geometry;
  }

  /** Tints the face the keyboard list is on, or none; pointer hover waits meanwhile. */
  setListedFace(region: readonly number[] | null): void {
    this.listed = region;
    this.setHoverRegion(null);
    if (region && this.model) {
      this.listedFaces[0]!.geometry.dispose();
      const geometry = this.regionGeometry(region);
      for (const mesh of this.listedFaces) mesh.geometry = geometry;
    }
    for (const mesh of this.listedFaces) mesh.visible = region !== null && this.model !== null;
    this.hoverPending = true;
    this.dirty = true;
  }

  /** The triangles the keyboard list has tinted. */
  listedRegion(): readonly number[] | null {
    return this.listed;
  }

  private onWheel = (event: WheelEvent): void => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    this.callbacks.onScale(Math.exp(-event.deltaY * 0.002));
  };

  dispose(): void {
    this.controls.dispose();
    this.cube.dispose();
    this.renderer.dispose();
  }
}
