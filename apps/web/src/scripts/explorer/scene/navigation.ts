// Moving around the street, Street View style (plan R2.6).
//
// - Chevrons: one arrow per street leaving the current checkpoint. They live
//   in a small overlay scene whose camera shares the view's heading but keeps
//   a fixed downward tilt, so they stay at the bottom of the screen however
//   far up or down the viewer looks. The arrow nearest the heading is
//   highlighted.
// - Tap or click: a chevron walks one checkpoint that way; a building walks
//   to the checkpoint in front of it and turns to it; the ground walks
//   towards that point along the street. The cursor turns into a pointer
//   over anything that acts.
// - goTo (the minimap): glides to a checkpoint when it is near by street,
//   otherwise cuts there.
// - Drag looks around (with inertia); wheel and pinch zoom the field of view.
// - Keys: arrows turn and walk, + and - zoom, N faces north.
//
// One move can be queued while a glide is running; it starts on arrival.

import {
  CircleGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
  Shape,
  ShapeGeometry,
  Path,
  Vector2,
  Vector3,
} from 'three';
import { arrivalYaw } from '../../../lib/explorer/city';
import { eyePose } from '../../../lib/explorer/camera';
import {
  exitsOf,
  exitToward,
  angleDelta,
  frontNodeOf,
  routeLength,
  shortestPath,
  walkToward,
  type Exit,
} from '../../../lib/explorer/streets';
import type { CityPlan } from '../../../lib/explorer/types';
import type { CameraRig } from './camera-rig';
import { buildingIdOf, signLinkOf, type CityMesh, type SignLink } from './city-mesh';
import type { Disposer } from './disposer';
import type { Stage } from './stage';

// The chevron ring floats a little ahead of and below the viewer, so arrows
// for side streets show at the lower left and right like Street View's.
const RING_AHEAD = 2.6;
const RING_RADIUS = 0.8;
const RING_DROP = 1.1;
const OVERLAY_FOV = 50;
const DEG = Math.PI / 180;
const TAP_SLOP_PX = 7;
const TAP_MS = 450;
/** Where the ring's centre sits, as a share of the way from the screen middle to the bottom edge. */
const RING_SCREEN_Y = 0.84;
/** On a portrait phone, higher, so the arrows clear the minimap in the bottom corner. */
const RING_SCREEN_Y_PORTRAIT = 0.6;
/** goTo glides along streets up to this route length and cuts beyond it (m). */
const GLIDE_MAX_M = 40;

type Action =
  | { kind: 'exit'; exit: Exit }
  | { kind: 'node'; id: number }
  | { kind: 'building'; id: number }
  | { kind: 'link'; link: SignLink }
  | { kind: 'ground'; x: number; z: number };

interface Chevron {
  exit: Exit;
  group: Group;
  face: MeshBasicMaterial;
  hit: Mesh;
}

interface PointerTrack {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  startT: number;
  samples: { x: number; y: number; t: number }[];
}

export interface NavigationOptions {
  stage: Stage;
  rig: CameraRig;
  plan: CityPlan;
  city: CityMesh;
  disposer: Disposer;
  startNode: number;
  /** Called after every arrival at a checkpoint. */
  onArrive(nodeId: number): void;
  /** Called just before a cut to a far checkpoint, to soften the jump. */
  onCut(): void;
  /** A sign that links to a page was clicked or tapped. */
  onLink?(link: SignLink): void;
  /** The pointer moved onto (link) or off (null) a link sign, at client (x, y). */
  onHoverLink?(link: SignLink | null, x: number, y: number): void;
}

/** Frame drawn round a link sign under the pointer, this far past its edges (m). */
const OUTLINE_OUT = 0.09;
const OUTLINE_IN = 0.03;

function chevronShape(): Shape {
  // A rounded "^" pointing along +y; laid flat it points north (-Z).
  const s = new Shape();
  s.moveTo(-0.22, -0.06);
  s.lineTo(0, 0.15);
  s.lineTo(0.22, -0.06);
  s.lineTo(0.22, -0.165);
  s.lineTo(0, 0.045);
  s.lineTo(-0.22, -0.165);
  s.closePath();
  return s;
}

export class Navigation {
  node: number;
  private enabled = false;
  private readonly overlayScene = new Scene();
  private readonly overlayCamera = new PerspectiveCamera(OVERLAY_FOV, 1, 0.1, 20);
  private readonly chevronRoot = new Group();
  private chevrons: Chevron[] = [];
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly ground = new Plane(new Vector3(0, 1, 0), 0);
  private readonly pointers = new Map<number, PointerTrack>();
  private pinch: { distance: number } | null = null;
  private dragged = false;
  private queued: Action | null = null;
  private moving = false;
  private hover: { x: number; y: number } | null = null;
  /** Counts travels, so a glide cut short by goTo does not arrive afterwards. */
  private travels = 0;
  private readonly geometries: { chevron: ShapeGeometry; hit: CircleGeometry };
  private readonly materials: { shadow: MeshBasicMaterial; hit: MeshBasicMaterial };
  /** The outline round the link sign under the pointer. */
  private readonly outline: Mesh<ShapeGeometry, MeshBasicMaterial>;
  private outlined: SignLink['face'] | null = null;
  private overlayOpacity = 0;

  constructor(private readonly o: NavigationOptions) {
    this.node = o.startNode;
    const { disposer, stage } = o;

    this.geometries = {
      chevron: disposer.track(new ShapeGeometry(chevronShape(), 6).rotateX(-Math.PI / 2)),
      hit: disposer.track(new CircleGeometry(0.34, 20).rotateX(-Math.PI / 2)),
    };
    this.materials = {
      shadow: disposer.track(
        new MeshBasicMaterial({
          color: 0x000000,
          transparent: true,
          opacity: 0.28,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
      hit: disposer.track(
        new MeshBasicMaterial({
          transparent: true,
          opacity: 0,
          depthWrite: false,
          colorWrite: false,
        }),
      ),
    };
    this.outline = new Mesh(
      new ShapeGeometry(new Shape()),
      disposer.track(
        new MeshBasicMaterial({
          color: 0xfacc15,
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
          toneMapped: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      ),
    );
    this.outline.matrixAutoUpdate = false;
    this.outline.visible = false;
    this.outline.renderOrder = 2;
    stage.scene.add(this.outline);
    disposer.add(() => {
      this.outline.removeFromParent();
      this.outline.geometry.dispose();
    });
    this.overlayScene.add(this.chevronRoot);
    this.overlayScene.visible = false;
    stage.overlay = { scene: this.overlayScene, camera: this.overlayCamera };

    const canvas = stage.canvas;
    const { signal } = disposer;
    canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e), { signal });
    canvas.addEventListener('pointermove', (e) => this.onPointerMove(e), { signal });
    canvas.addEventListener('pointerup', (e) => this.onPointerUp(e), { signal });
    canvas.addEventListener('pointercancel', (e) => this.onPointerCancel(e), { signal });
    canvas.addEventListener('pointerleave', () => this.clearHover(), { signal });
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { signal, passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    window.addEventListener('keydown', (e) => this.onKey(e), { signal });

    this.buildChevrons();
    disposer.add(() => {
      stage.overlay = null;
      this.clearChevrons();
    });
  }

  /** Turns input on once the camera has landed at eye level. */
  enable() {
    this.enabled = true;
    this.overlayScene.visible = true;
    this.o.stage.invalidate();
  }

  disable() {
    this.enabled = false;
    this.queued = null;
    this.pointers.clear();
    this.pinch = null;
    this.clearHover();
    this.o.stage.canvas.classList.remove('is-dragging', 'is-actionable');
  }

  /** Per frame: keeps the overlay camera and chevrons in step with the view. Returns true while fading. */
  update(dt: number): boolean {
    const { rig, stage } = this.o;
    const cam = this.overlayCamera;
    const yaw = rig.pose.yaw;
    cam.aspect = stage.camera.aspect;
    // Wide enough that the side arrows fit across a portrait screen, and tilted
    // so the ring's centre sits low on the screen (RING_SCREEN_Y).
    cam.fov = Math.min(
      100,
      Math.max(OVERLAY_FOV, (2 * Math.atan(Math.tan(22 * DEG) / cam.aspect)) / DEG),
    );
    const ringBelow = Math.atan2(RING_DROP, RING_AHEAD);
    cam.rotation.order = 'YXZ';
    const ringY = cam.aspect < 0.75 ? RING_SCREEN_Y_PORTRAIT : RING_SCREEN_Y;
    cam.rotation.set(Math.atan(ringY * Math.tan((cam.fov * DEG) / 2)) - ringBelow, yaw, 0);
    cam.updateProjectionMatrix();
    this.chevronRoot.position.set(
      -Math.sin(yaw) * RING_AHEAD,
      -RING_DROP,
      -Math.cos(yaw) * RING_AHEAD,
    );

    const target = this.enabled && !this.moving ? 1 : 0;
    const step = dt / 0.18;
    this.overlayOpacity =
      target > this.overlayOpacity
        ? Math.min(target, this.overlayOpacity + step)
        : Math.max(target, this.overlayOpacity - step);
    let best: Chevron | null = null;
    let bestDelta = Infinity;
    for (const c of this.chevrons) {
      const d = Math.abs(angleDelta(c.exit.yaw, rig.pose.yaw));
      if (d < bestDelta) {
        bestDelta = d;
        best = c;
      }
    }
    for (const c of this.chevrons) {
      const lead = c === best && bestDelta < Math.PI / 3;
      c.face.opacity = this.overlayOpacity * (lead ? 1 : 0.72);
      (c.group.children[0] as Mesh<ShapeGeometry, MeshBasicMaterial>).material.opacity =
        this.overlayOpacity * 0.28;
      c.group.scale.setScalar(lead ? 1.12 : 1);
    }
    this.overlayScene.visible = this.overlayOpacity > 0.01;
    return this.overlayOpacity !== target;
  }

  // -- Chevrons ------------------------------------------------------------

  private clearChevrons() {
    for (const c of this.chevrons) {
      c.face.dispose();
      (c.group.children[0] as Mesh<ShapeGeometry, MeshBasicMaterial>).material.dispose();
    }
    this.chevronRoot.clear();
    this.chevrons = [];
  }

  private buildChevrons() {
    this.clearChevrons();
    for (const exit of exitsOf(this.o.plan.graph, this.node)) {
      const group = new Group();
      const shadow = new Mesh(this.geometries.chevron, this.materials.shadow.clone());
      shadow.position.set(0.025, -0.02, 0.04);
      shadow.scale.setScalar(1.08);
      const face = new MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false,
      });
      const arrow = new Mesh(this.geometries.chevron, face);
      const hit = new Mesh(this.geometries.hit, this.materials.hit);
      hit.userData.exit = exit;
      group.add(shadow, arrow, hit);
      group.position.set(-Math.sin(exit.yaw) * RING_RADIUS, 0, -Math.cos(exit.yaw) * RING_RADIUS);
      group.rotation.y = exit.yaw;
      this.chevronRoot.add(group);
      this.chevrons.push({ exit, group, face, hit });
    }
  }

  // -- Moving --------------------------------------------------------------

  private act(action: Action) {
    if (!this.enabled) return;
    if (this.moving) {
      this.queued = action;
      return;
    }
    const { plan } = this.o;
    const g = plan.graph;
    let path: number[] | null = null;
    let look: { yaw: number; pitch: number } | undefined;
    if (action.kind === 'node') {
      this.goTo(action.id);
      return;
    }
    if (action.kind === 'link') {
      this.o.onLink?.(action.link);
      return;
    }
    if (action.kind === 'exit') {
      path = [this.node, action.exit.to];
    } else if (action.kind === 'building') {
      const front = frontNodeOf(g, action.id);
      if (front === null) return;
      path = front === this.node ? [this.node] : shortestPath(g, this.node, front);
      const pose = eyePose(g.nodes[front], arrivalYaw(plan, front), this.o.rig.pose.fov);
      look = { yaw: pose.yaw, pitch: pose.pitch };
      if (path && path.length === 1) {
        this.o.rig.turnTo(look.yaw, look.pitch);
        this.o.stage.invalidate();
        return;
      }
    } else {
      path = walkToward(g, this.node, action.x, action.z);
    }
    if (!path || path.length < 2) return;
    this.travel(path, look);
  }

  /** Moves to a checkpoint picked on the minimap: a glide when it is near by street, else a cut. */
  goTo(nodeId: number) {
    if (!this.enabled || nodeId === this.node) return;
    const g = this.o.plan.graph;
    const path = shortestPath(g, this.node, nodeId);
    const pose = eyePose(g.nodes[nodeId], arrivalYaw(this.o.plan, nodeId), this.o.rig.pose.fov);
    if (routeLength(g, path) <= GLIDE_MAX_M && path) {
      if (this.moving) this.queued = { kind: 'node', id: nodeId };
      else this.travel(path, { yaw: pose.yaw, pitch: pose.pitch });
      return;
    }
    this.queued = null;
    this.travels++;
    this.o.rig.halt();
    this.moving = false;
    this.o.onCut();
    this.o.rig.pose = { ...pose };
    this.arrive(nodeId);
  }

  private arrive(nodeId: number) {
    this.node = nodeId;
    this.buildChevrons();
    this.o.onArrive(this.node);
    this.o.stage.invalidate();
  }

  private travel(path: number[], look?: { yaw: number; pitch: number }) {
    const g = this.o.plan.graph;
    this.moving = true;
    this.clearHover();
    const points = path.slice(1).map((id) => g.nodes[id]);
    const token = ++this.travels;
    void this.o.rig.glideThrough(points, look).then(() => {
      this.moving = false;
      if (!this.enabled) return; // halted by an exit or a cut
      if (token !== this.travels) return; // superseded by a cut
      this.arrive(path[path.length - 1]);
      const next = this.queued;
      this.queued = null;
      if (next) this.act(next);
    });
    this.o.stage.invalidate();
  }

  // -- Picking -------------------------------------------------------------

  private setRay(clientX: number, clientY: number, camera: PerspectiveCamera) {
    const rect = this.o.stage.canvas.getBoundingClientRect();
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, camera);
  }

  private pick(clientX: number, clientY: number): Action | null {
    if (this.overlayScene.visible) {
      this.overlayCamera.updateMatrixWorld();
      this.setRay(clientX, clientY, this.overlayCamera);
      const hits = this.raycaster.intersectObjects(
        this.chevrons.map((c) => c.hit),
        false,
      );
      if (hits.length) return { kind: 'exit', exit: hits[0].object.userData.exit as Exit };
    }
    const { stage, city } = this.o;
    stage.camera.updateMatrixWorld();
    this.setRay(clientX, clientY, stage.camera);
    const first = this.raycaster.intersectObjects(city.pickables, true)[0];
    const point = this.raycaster.ray.intersectPlane(this.ground, new Vector3());
    const id = first ? buildingIdOf(first.object) : null;
    if (
      first &&
      id !== null &&
      (!point || first.distance < this.raycaster.ray.origin.distanceTo(point))
    ) {
      const link = this.o.onLink ? signLinkOf(first) : null;
      return link ? { kind: 'link', link } : { kind: 'building', id };
    }
    if (point && point.distanceTo(this.raycaster.ray.origin) < 160)
      return { kind: 'ground', x: point.x, z: point.z };
    return null;
  }

  private clearHover() {
    this.hover = null;
    this.o.stage.canvas.classList.remove('is-actionable', 'is-link');
    this.showLink(null, 0, 0);
  }

  private updateHover() {
    if (!this.hover || !this.enabled || this.moving || this.pointers.size) return;
    const action = this.pick(this.hover.x, this.hover.y);
    const link = action?.kind === 'link' ? action.link : null;
    this.o.stage.canvas.classList.toggle('is-actionable', !!action);
    this.o.stage.canvas.classList.toggle('is-link', !!link);
    this.showLink(link, this.hover.x, this.hover.y);
  }

  /** Outlines the link sign under the pointer (or none) and tells the HUD. */
  private showLink(link: SignLink | null, x: number, y: number) {
    this.o.onHoverLink?.(link, x, y);
    const face = link?.face ?? null;
    if (face === this.outlined) return;
    this.outlined = face;
    this.outline.visible = !!link;
    if (link && face) {
      const ow = face.w / 2 + OUTLINE_OUT;
      const oh = face.h / 2 + OUTLINE_OUT;
      const iw = face.w / 2 + OUTLINE_IN;
      const ih = face.h / 2 + OUTLINE_IN;
      const frame = new Shape().moveTo(-ow, -oh).lineTo(ow, -oh).lineTo(ow, oh).lineTo(-ow, oh);
      frame.holes.push(new Path().moveTo(-iw, -ih).lineTo(-iw, ih).lineTo(iw, ih).lineTo(iw, -ih));
      this.outline.geometry.dispose();
      this.outline.geometry = new ShapeGeometry(frame);
      link.mesh.updateWorldMatrix(true, false);
      const m = new Matrix4().multiplyMatrices(link.mesh.matrixWorld, face.matrix);
      m.multiply(new Matrix4().makeTranslation(0, 0, face.offset + Math.sign(face.offset) * 0.01));
      if (face.offset < 0) m.multiply(new Matrix4().makeRotationY(Math.PI));
      this.outline.matrix.copy(m);
      this.outline.matrixWorldNeedsUpdate = true;
    }
    this.o.stage.invalidate();
  }

  // -- Input ---------------------------------------------------------------

  private onPointerDown(e: PointerEvent) {
    if (!this.enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    this.o.stage.canvas.setPointerCapture(e.pointerId);
    this.o.rig.stop();
    const now = performance.now();
    this.pointers.set(e.pointerId, {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      startT: now,
      samples: [{ x: e.clientX, y: e.clientY, t: now }],
    });
    if (this.pointers.size === 1) this.dragged = false;
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y) };
      this.dragged = true;
    }
    this.clearHover();
  }

  private onPointerMove(e: PointerEvent) {
    if (!this.enabled) return;
    const p = this.pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') {
        this.hover = { x: e.clientX, y: e.clientY };
        this.updateHover();
      }
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    const now = performance.now();
    p.samples.push({ x: p.x, y: p.y, t: now });
    while (p.samples.length > 2 && now - p.samples[0].t > 100) p.samples.shift();

    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance > 0 && this.pinch.distance > 0) this.o.rig.zoom(this.pinch.distance / distance);
      this.pinch.distance = distance;
      this.o.stage.invalidate();
      return;
    }
    if (!this.dragged && Math.hypot(p.x - p.startX, p.y - p.startY) > TAP_SLOP_PX) {
      this.dragged = true;
      this.o.stage.canvas.classList.add('is-dragging');
    }
    if (this.dragged) {
      this.o.rig.look(dx, dy, window.innerHeight);
      this.o.stage.invalidate();
    }
  }

  private onPointerUp(e: PointerEvent) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    const canvas = this.o.stage.canvas;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      return;
    }
    canvas.classList.remove('is-dragging');
    if (!this.enabled) return;
    const now = performance.now();
    if (this.dragged) {
      const first = p.samples[0];
      const span = (now - first.t) / 1000;
      if (span > 0 && now - p.samples[p.samples.length - 1].t < 60) {
        this.o.rig.release((p.x - first.x) / span, (p.y - first.y) / span, window.innerHeight);
        this.o.stage.invalidate();
      }
      return;
    }
    if (now - p.startT > TAP_MS) return;
    const action = this.pick(e.clientX, e.clientY);
    if (action) {
      this.act(action);
    }
    if (e.pointerType === 'mouse') {
      this.hover = { x: e.clientX, y: e.clientY };
      this.updateHover();
    }
  }

  private onPointerCancel(e: PointerEvent) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    this.o.stage.canvas.classList.remove('is-dragging');
  }

  private onWheel(e: WheelEvent) {
    if (!this.enabled) return;
    e.preventDefault();
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.o.rig.zoom(Math.exp(delta * 0.0012));
    this.o.stage.invalidate();
  }

  private onKey(e: KeyboardEvent) {
    if (!this.enabled || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    // Keys typed into a field, or into a panel slotted into the HUD (the guess
    // panel), belong to it; so does any key a control already claimed.
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable], [data-explorer-slot]')) return;
    const { rig, plan } = this.o;
    const yaw = rig.pose.yaw;
    const step = Math.PI / 8;
    let handled = true;
    switch (e.key) {
      case 'ArrowLeft':
        rig.turnTo(yaw + step, rig.pose.pitch, 0.28);
        break;
      case 'ArrowRight':
        rig.turnTo(yaw - step, rig.pose.pitch, 0.28);
        break;
      case 'ArrowUp':
      case 'ArrowDown': {
        const exit = exitToward(
          plan.graph,
          this.node,
          e.key === 'ArrowUp' ? yaw : yaw + Math.PI,
          Math.PI / 3,
        );
        if (exit) this.act({ kind: 'exit', exit });
        break;
      }
      case '+':
      case '=':
        rig.zoom(0.85);
        break;
      case '-':
      case '_':
        rig.zoom(1 / 0.85);
        break;
      case 'n':
      case 'N':
        this.faceNorth();
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      this.o.stage.invalidate();
    }
  }

  faceNorth() {
    this.o.rig.turnTo(0, 0);
    this.o.stage.invalidate();
  }
}
