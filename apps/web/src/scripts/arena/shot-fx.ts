// What a shotgun blast leaves in the world, after HL1's EV_FireShotGun*:
// a tracer streak per pellet racing from the muzzle to where it stopped, a
// dust puff and a bullet hole where it struck the world (a puff alone on a
// prop, which moves), a muzzle flash for other players' shots (our own is in
// the view model), and spent shells that fall, bounce off the town's boxes
// and lie a few seconds. Each kind is one instanced mesh, so one draw call.
// The pure helpers below (the face normal, the muzzle spot, a tracer's span)
// are what the tests pin.

import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  Color,
  InstancedMesh,
  type Material,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  type Camera,
  type Scene,
  SRGBColorSpace,
  Vector3,
} from 'three';
import type { Aabb, CollisionWorld, Vec3 } from '@portfolio/arena-core';
import type { Disposer } from '../explorer/scene/disposer';
import { softDisc } from './effects';
import { shotgunShell } from './models/shotgun';

/** HL's V_PunchAxis on a blast, degrees of upward view kick. */
export const SHOT_PUNCH_DEG = { single: 5, double: 10 } as const;
/** Tracer head speed (m/s) and streak length (m): fast enough to read as a shot, slow enough to see. */
export const TRACER = { speed: 220, length: 3.5, width: 0.014 } as const;
export const TRACER_POOL = 48;
export const HOLE_POOL = 96;
export const PUFF_POOL = 48;
export const PUFF_LIFE_S = 0.45;
export const FLASH_POOL = 8;
export const FLASH_LIFE_S = 0.06;
export const SHELL_POOL = 24;
export const SHELL_LIFE_S = 4;
const HOLE_SIZE = 0.07;
const SHELL_RADIUS = 0.012;
const GRAVITY = 9.8;

/** The outward normal of the face of `box` nearest to `p` (a point on or just inside it). */
export function boxNormal(box: Aabb, p: Vec3): Vec3 {
  const faces: [number, Vec3][] = [
    [Math.abs(p.x - box.minX), { x: -1, y: 0, z: 0 }],
    [Math.abs(box.maxX - p.x), { x: 1, y: 0, z: 0 }],
    [Math.abs(p.y - box.minY), { x: 0, y: -1, z: 0 }],
    [Math.abs(box.maxY - p.y), { x: 0, y: 1, z: 0 }],
    [Math.abs(p.z - box.minZ), { x: 0, y: 0, z: -1 }],
    [Math.abs(box.maxZ - p.z), { x: 0, y: 0, z: 1 }],
  ];
  let best = faces[0];
  for (const f of faces) if (f[0] < best[0]) best = f;
  return best[1];
}

/**
 * Where a shot's muzzle is in the world, from the eye: ours 0.5 m ahead, 0.12 m right and
 * 0.1 m down in the view (the view model's barrel end), another player's 0.7 m ahead and
 * 0.25 m down (the gun their avatar holds).
 */
export function muzzleWorld(eye: Vec3, yaw: number, pitch: number, own: boolean): Vec3 {
  const cp = Math.cos(pitch);
  const dir = { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const side = own ? 0.12 : 0;
  const drop = own ? 0.1 : 0.25;
  const reach = own ? 0.5 : 0.7;
  return {
    x: eye.x + dir.x * reach + rx * side,
    y: eye.y + dir.y * reach - drop,
    z: eye.z + dir.z * reach + rz * side,
  };
}

/** A tracer's streak `age` seconds after the shot, as distances from its start; null once it has gone. */
export function tracerSpan(age: number, length: number): { tail: number; head: number } | null {
  const run = age * TRACER.speed;
  const tail = Math.max(0, run - TRACER.length);
  if (tail >= length) return null;
  return { tail, head: Math.min(length, run) };
}

/** One pellet to draw: where it stopped, and what it struck there with that face's normal. */
export interface PelletFx {
  end: Vec3;
  hit: { kind: 'world' | 'prop' | 'player'; normal: Vec3 | null } | null;
}

/** A four-pointed star over a hot core, white to amber, for the muzzle flash. */
export function flashTexture(size = 128): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const c = size / 2;
  const core = g.createRadialGradient(c, c, 0, c, c, c);
  core.addColorStop(0, '#ffffffff');
  core.addColorStop(0.18, '#fff3c4ff');
  core.addColorStop(0.45, '#fbbf2499');
  core.addColorStop(1, '#f9731600');
  g.fillStyle = core;
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    g.save();
    g.translate(c, c);
    g.rotate((i / 6) * Math.PI * 2 + (i % 2) * 0.2);
    const len = c * (i % 2 ? 0.75 : 1);
    const spike = g.createLinearGradient(0, 0, len, 0);
    spike.addColorStop(0, '#fff7d6dd');
    spike.addColorStop(1, '#fb923c00');
    g.fillStyle = spike;
    g.beginPath();
    g.moveTo(0, -size * 0.06);
    g.lineTo(len, 0);
    g.lineTo(0, size * 0.06);
    g.closePath();
    g.fill();
    g.restore();
  }
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  return t;
}

const TRACER_COLOR = new Color('#ffe7a3');
const PUFF_DUST = new Color('#6b6259');
const PUFF_METAL = new Color('#7c5a3c');
const FLASH_COLOR = new Color('#ffe2a0');
const BLACK = new Color(0, 0, 0);

interface Tracer {
  from: Vector3;
  dir: Vector3;
  length: number;
  age: number;
}
interface Billboard {
  at: Vector3;
  age: number;
  life: number;
  size0: number;
  size1: number;
  color: Color;
  roll: number;
}
interface Shell {
  p: Vector3;
  v: Vector3;
  q: Quaternion;
  spin: Vector3;
  age: number;
  resting: boolean;
}

export class ShotFx {
  private readonly tracers: InstancedMesh;
  private readonly tracerList: (Tracer | null)[] = Array(TRACER_POOL).fill(null);
  private nextTracer = 0;
  private readonly holes: InstancedMesh;
  private nextHole = 0;
  private holeCount = 0;
  private readonly puffs: InstancedMesh;
  private readonly puffList: (Billboard | null)[] = Array(PUFF_POOL).fill(null);
  private nextPuff = 0;
  private readonly flashes: InstancedMesh;
  private readonly flashList: (Billboard | null)[] = Array(FLASH_POOL).fill(null);
  private nextFlash = 0;
  private readonly shells: InstancedMesh;
  private readonly shellList: (Shell | null)[] = Array(SHELL_POOL).fill(null);
  private nextShell = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly w = new Vector3();
  private readonly s = new Vector3();
  private readonly c = new Color();
  private readonly zAxis = new Vector3(0, 0, 1);
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly scratch: number[] = [];

  constructor(scene: Scene, disposer: Disposer) {
    const additive = () =>
      disposer.track(
        new MeshBasicMaterial({
          blending: AdditiveBlending,
          depthWrite: false,
          transparent: true,
          toneMapped: false,
        }),
      );
    const pool = (geometry: BufferGeometry, material: Material, n: number, colored: boolean) => {
      const mesh = disposer.track(new InstancedMesh(disposer.track(geometry), material, n));
      mesh.frustumCulled = false;
      for (let i = 0; i < n; i++) {
        mesh.setMatrixAt(i, this.zero);
        if (colored) mesh.setColorAt(i, BLACK);
      }
      scene.add(mesh);
      disposer.add(() => scene.remove(mesh));
      return mesh;
    };

    this.tracers = pool(new BoxGeometry(1, 1, 1), additive(), TRACER_POOL, true);

    const hole = disposer.track(
      new MeshBasicMaterial({
        map: disposer.track(softDisc('#000000', 32)),
        color: '#1c1917',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -8,
      }),
    );
    this.holes = pool(new PlaneGeometry(HOLE_SIZE, HOLE_SIZE), hole, HOLE_POOL, false);
    this.holes.count = 0;
    this.holes.renderOrder = 1;

    const puff = additive();
    puff.map = disposer.track(softDisc('#ffffff', 32));
    this.puffs = pool(new PlaneGeometry(1, 1), puff, PUFF_POOL, true);

    const flash = additive();
    flash.map = disposer.track(flashTexture());
    this.flashes = pool(new PlaneGeometry(1, 1), flash, FLASH_POOL, true);

    const shell = disposer.track(
      new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.6 }),
    );
    this.shells = pool(shotgunShell(), shell, SHELL_POOL, false);
  }

  /** A blast's pellets from the muzzle `from`: a tracer each, and a puff (and a hole on the world) where each struck. */
  pellets(from: Vec3, pellets: readonly PelletFx[]): void {
    for (const p of pellets) {
      const dir = new Vector3(p.end.x - from.x, p.end.y - from.y, p.end.z - from.z);
      const length = dir.length();
      if (length > 0.3) {
        dir.divideScalar(length);
        // Staggered a few milliseconds so the streaks do not move as one sheet.
        this.tracerList[this.nextTracer] = {
          from: new Vector3(from.x, from.y, from.z),
          dir,
          length,
          age: -Math.random() * 0.012,
        };
        this.nextTracer = (this.nextTracer + 1) % TRACER_POOL;
      }
      if (!p.hit || p.hit.kind === 'player') continue;
      const n = p.hit.normal;
      const at = n
        ? new Vector3(p.end.x + n.x * 0.04, p.end.y + n.y * 0.04, p.end.z + n.z * 0.04)
        : new Vector3(p.end.x, p.end.y, p.end.z);
      this.billboard(this.puffList, 'puff', {
        at,
        age: 0,
        life: PUFF_LIFE_S * (0.8 + Math.random() * 0.4),
        size0: 0.12,
        size1: 0.5,
        color: p.hit.kind === 'world' ? PUFF_DUST : PUFF_METAL,
        roll: Math.random() * Math.PI * 2,
      });
      if (p.hit.kind === 'world' && n) this.hole(p.end, n);
    }
  }

  /** Another player's muzzle flash at `at`. */
  flash(at: Vec3, double: boolean): void {
    this.billboard(this.flashList, 'flash', {
      at: new Vector3(at.x, at.y, at.z),
      age: 0,
      life: FLASH_LIFE_S * (double ? 1.4 : 1),
      size0: double ? 0.9 : 0.65,
      size1: double ? 0.5 : 0.35,
      color: FLASH_COLOR,
      roll: Math.random() * Math.PI * 2,
    });
  }

  /** A spent shell thrown out at `at` with velocity `v` (m/s). */
  shell(at: Vec3, v: Vec3): void {
    const q = new Quaternion().setFromAxisAngle(
      new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
      Math.random() * Math.PI,
    );
    this.shellList[this.nextShell] = {
      p: new Vector3(at.x, at.y, at.z),
      v: new Vector3(v.x, v.y, v.z),
      q,
      spin: new Vector3(Math.random() * 30 - 15, Math.random() * 20 - 10, Math.random() * 30 - 15),
      age: 0,
      resting: false,
    };
    this.nextShell = (this.nextShell + 1) % SHELL_POOL;
  }

  /** Advances everything; billboards turn to `camera`, shells bounce off `world`. Returns true while anything moves. */
  frame(dt: number, camera: Camera, world: CollisionWorld | null): boolean {
    let busy = false;
    busy = this.frameTracers(dt) || busy;
    busy = this.frameBillboards(this.puffs, this.puffList, dt, camera, true) || busy;
    busy = this.frameBillboards(this.flashes, this.flashList, dt, camera, false) || busy;
    busy = this.frameShells(dt, world) || busy;
    return busy;
  }

  private hole(at: Vec3, n: Vec3) {
    this.v.set(n.x, n.y, n.z);
    this.q.setFromUnitVectors(this.zAxis, this.v);
    // Each hole a little different in size and turned at random about its normal.
    this.q.multiply(new Quaternion().setFromAxisAngle(this.zAxis, Math.random() * Math.PI * 2));
    const k = 0.75 + Math.random() * 0.5;
    this.m.compose(
      this.w.set(at.x + n.x * 0.004, at.y + n.y * 0.004, at.z + n.z * 0.004),
      this.q,
      this.s.set(k, k, 1),
    );
    this.holes.setMatrixAt(this.nextHole, this.m);
    this.nextHole = (this.nextHole + 1) % HOLE_POOL;
    this.holeCount = Math.min(HOLE_POOL, this.holeCount + 1);
    this.holes.count = this.holeCount;
    this.holes.instanceMatrix.needsUpdate = true;
  }

  private billboard(list: (Billboard | null)[], kind: 'puff' | 'flash', b: Billboard) {
    const i = kind === 'puff' ? this.nextPuff++ : this.nextFlash++;
    list[i % list.length] = b;
  }

  private frameTracers(dt: number): boolean {
    let busy = false;
    let dirty = false;
    for (let i = 0; i < TRACER_POOL; i++) {
      const t = this.tracerList[i];
      if (!t) continue;
      dirty = true;
      t.age += dt;
      const span = t.age < 0 ? { tail: 0, head: 0 } : tracerSpan(t.age, t.length);
      if (!span || span.head - span.tail < 1e-3) {
        if (!span) this.tracerList[i] = null;
        this.tracers.setMatrixAt(i, this.zero);
        this.tracers.setColorAt(i, BLACK);
        busy ||= span !== null;
        continue;
      }
      busy = true;
      const mid = (span.tail + span.head) / 2;
      this.v.copy(t.dir).multiplyScalar(mid).add(t.from);
      this.q.setFromUnitVectors(this.zAxis, t.dir);
      this.m.compose(this.v, this.q, this.s.set(TRACER.width, TRACER.width, span.head - span.tail));
      this.tracers.setMatrixAt(i, this.m);
      // Brightest leaving the muzzle, dimmer as it runs out.
      this.c.copy(TRACER_COLOR).multiplyScalar(1.4 - 0.9 * (span.head / t.length));
      this.tracers.setColorAt(i, this.c);
    }
    if (dirty) {
      this.tracers.instanceMatrix.needsUpdate = true;
      if (this.tracers.instanceColor) this.tracers.instanceColor.needsUpdate = true;
    }
    return busy;
  }

  private frameBillboards(
    mesh: InstancedMesh,
    list: (Billboard | null)[],
    dt: number,
    camera: Camera,
    rise: boolean,
  ): boolean {
    let busy = false;
    let dirty = false;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b) continue;
      dirty = true;
      b.age += dt;
      if (b.age >= b.life) {
        list[i] = null;
        mesh.setMatrixAt(i, this.zero);
        mesh.setColorAt(i, BLACK);
        continue;
      }
      busy = true;
      const k = b.age / b.life;
      // Puffs swell fast and settle, drifting up; a flash shrinks as it dies.
      const grow = rise ? 1 - (1 - k) * (1 - k) : k;
      const size = b.size0 + (b.size1 - b.size0) * grow;
      this.v.copy(b.at);
      if (rise) this.v.y += 0.25 * k;
      this.q.copy(camera.quaternion).multiply(this.rollQ(b.roll));
      this.m.compose(this.v, this.q, this.s.set(size, size, 1));
      mesh.setMatrixAt(i, this.m);
      this.c.copy(b.color).multiplyScalar(rise ? (1 - k) * (1 - k) : 1.6 * (1 - k));
      mesh.setColorAt(i, this.c);
    }
    if (dirty) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    return busy;
  }

  private readonly roll = new Quaternion();
  private rollQ(a: number): Quaternion {
    return this.roll.setFromAxisAngle(this.zAxis, a);
  }

  private frameShells(dt: number, world: CollisionWorld | null): boolean {
    let busy = false;
    let dirty = false;
    for (let i = 0; i < SHELL_POOL; i++) {
      const s = this.shellList[i];
      if (!s) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= SHELL_LIFE_S) {
        this.shellList[i] = null;
        this.shells.setMatrixAt(i, this.zero);
        continue;
      }
      if (!s.resting) {
        busy = true;
        s.v.y -= GRAVITY * dt;
        s.p.addScaledVector(s.v, dt);
        if (s.spin.lengthSq() > 1e-4) {
          const a = s.spin.length() * dt;
          s.q.premultiply(this.q.setFromAxisAngle(this.w.copy(s.spin).normalize(), a));
        }
        if (world) this.bounce(s, world);
        else if (s.p.y < SHELL_RADIUS) {
          s.p.y = SHELL_RADIUS;
          this.reflect(s, { x: 0, y: 1, z: 0 });
        }
      }
      // The last 0.3 s it shrinks away.
      const k = Math.min(1, (SHELL_LIFE_S - s.age) / 0.3);
      this.m.compose(s.p, s.q, this.s.set(k, k, k));
      this.shells.setMatrixAt(i, this.m);
    }
    if (dirty) this.shells.instanceMatrix.needsUpdate = true;
    return busy;
  }

  /** Pushes a shell out of any static box it has entered, and bounces it off that face. */
  private bounce(s: Shell, world: CollisionWorld) {
    const r = SHELL_RADIUS;
    const region: Aabb = {
      minX: s.p.x - r,
      minY: s.p.y - r,
      minZ: s.p.z - r,
      maxX: s.p.x + r,
      maxY: s.p.y + r,
      maxZ: s.p.z + r,
    };
    for (const i of world.query(region, this.scratch)) {
      const b = world.statics[i];
      if (
        s.p.x < b.minX - r ||
        s.p.x > b.maxX + r ||
        s.p.y < b.minY - r ||
        s.p.y > b.maxY + r ||
        s.p.z < b.minZ - r ||
        s.p.z > b.maxZ + r
      )
        continue;
      const n = boxNormal(b, s.p);
      if (n.x) s.p.x = n.x > 0 ? b.maxX + r : b.minX - r;
      if (n.y) s.p.y = n.y > 0 ? b.maxY + r : b.minY - r;
      if (n.z) s.p.z = n.z > 0 ? b.maxZ + r : b.minZ - r;
      this.reflect(s, n);
    }
  }

  private reflect(s: Shell, n: Vec3) {
    const into = s.v.x * n.x + s.v.y * n.y + s.v.z * n.z;
    if (into >= 0) return;
    // A dull bounce: 35 % back off the face, half the slide kept, the spin damped.
    s.v.x -= 1.35 * into * n.x;
    s.v.y -= 1.35 * into * n.y;
    s.v.z -= 1.35 * into * n.z;
    s.v.multiplyScalar(0.5);
    s.spin.multiplyScalar(0.5);
    if (n.y > 0.5 && s.v.lengthSq() < 0.25) {
      s.resting = true;
      s.v.set(0, 0, 0);
      // Lie on its side: keep the turn about the vertical only.
      const yaw = Math.atan2(
        2 * (s.q.w * s.q.y + s.q.x * s.q.z),
        1 - 2 * (s.q.y ** 2 + s.q.x ** 2),
      );
      s.q.setFromAxisAngle(this.w.set(0, 1, 0), yaw);
    }
  }
}
