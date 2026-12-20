// Cosmetic ragdolls for dead players, simulated on each client and never sent
// over the wire. A body is 15 particles moved by Verlet integration (the
// velocity is the step from the previous position) under gravity and damping,
// then pulled back into shape by distance constraints, a few joint limits and
// collisions against the same static boxes prediction uses, at a fixed
// 120 Hz. The trunk (belly, hips, chest, shoulders) is fully cross-braced into
// one rigid block; head, arms and legs hang from it on rods. Bodies never
// block players or bullets: nothing outside this file reads them except the
// avatar drawing.

import { Matrix4, Vector3 } from 'three';
import {
  BOMBS,
  type Aabb,
  type CollisionWorld,
  type GameEvent,
  type KillWeapon,
  type Vec3,
} from '@portfolio/arena-core';
import { RIG, type Posed } from './models/researcher';

/** Particle indices. */
export const P = {
  Belly: 0,
  Chest: 1,
  Head: 2,
  ShoulderL: 3,
  ElbowL: 4,
  HandL: 5,
  ShoulderR: 6,
  ElbowR: 7,
  HandR: 8,
  HipL: 9,
  KneeL: 10,
  FootL: 11,
  HipR: 12,
  KneeR: 13,
  FootR: 14,
} as const;
export const PARTICLES = 15;

/** Collision radius of each particle (m), roughly the half thickness of the part around it. */
const RADIUS = [
  0.11, 0.13, 0.14, 0.09, 0.06, 0.06, 0.09, 0.06, 0.06, 0.09, 0.07, 0.07, 0.09, 0.07, 0.07,
];

export const RAGDOLL = {
  /** Fixed sub-step (s). */
  step: 1 / 120,
  /** Constraint passes per sub-step. */
  iterations: 4,
  /** Most sub-steps one frame may run (a stalled tab does not spiral). */
  maxSteps: 12,
  gravity: 9.8,
  /** Velocity kept per sub-step in the air. */
  damping: 0.998,
  /** Share of the tangential motion a touching particle loses per sub-step. */
  friction: 0.35,
  /** Bodies lie this long (s), then sink for `sinkS` and are gone. */
  lifeS: 10,
  sinkS: 1.2,
  sinkM: 0.6,
  /** Live bodies at once; the oldest goes first. */
  cap: 16,
  /** A body that moves less than this per sub-step (m) for `sleepSteps` stops simulating until pushed. */
  sleepMove: 0.0015,
  sleepSteps: 45,
  /** Fastest a particle may move (m/s), so a huge push cannot tunnel through a wall. */
  maxSpeed: 30,
} as const;

/** Where each particle sits in its part's frame. Index into Posed by key. */
const ANCHORS: { part: keyof Posed; x: number; y: number; z: number }[] = [
  { part: 'pelvis', x: 0, y: 0.02, z: -0.09 },
  { part: 'torso', x: 0, y: RIG.neckY, z: 0 },
  { part: 'head', x: 0, y: RIG.headY, z: 0 },
  { part: 'upperArmL', x: 0, y: 0, z: 0 },
  { part: 'forearmL', x: 0, y: 0, z: 0 },
  { part: 'forearmL', x: 0, y: -0.3, z: 0 },
  { part: 'upperArmR', x: 0, y: 0, z: 0 },
  { part: 'forearmR', x: 0, y: 0, z: 0 },
  { part: 'forearmR', x: 0, y: -0.3, z: 0 },
  { part: 'thighL', x: 0, y: 0, z: 0 },
  { part: 'shinL', x: 0, y: 0, z: 0 },
  { part: 'shinL', x: 0, y: -0.42, z: 0 },
  { part: 'thighR', x: 0, y: 0, z: 0 },
  { part: 'shinR', x: 0, y: 0, z: 0 },
  { part: 'shinR', x: 0, y: -0.42, z: 0 },
];

/** The trunk in the pelvis frame at rest (pelvis and torso unrotated): belly, chest, shoulders, hips. */
const TRUNK_REST: Record<number, [number, number, number]> = {
  [P.Belly]: [0, 0.02, -0.09],
  [P.Chest]: [0, RIG.waistY + RIG.neckY, 0],
  [P.ShoulderL]: [-RIG.shoulderX, RIG.waistY + RIG.shoulderY, 0],
  [P.ShoulderR]: [RIG.shoulderX, RIG.waistY + RIG.shoulderY, 0],
  [P.HipL]: [-RIG.hipX, -RIG.hipDrop, 0],
  [P.HipR]: [RIG.hipX, -RIG.hipDrop, 0],
};
const TRUNK = [P.Belly, P.Chest, P.ShoulderL, P.ShoulderR, P.HipL, P.HipR];

interface Link {
  a: number;
  b: number;
  min: number;
  max: number;
}

const dist3 = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function buildLinks(): Link[] {
  const out: Link[] = [];
  const rod = (a: number, b: number, len: number) => out.push({ a, b, min: len, max: len });
  // The trunk: every pair, so it holds its shape as one block.
  for (let i = 0; i < TRUNK.length; i++)
    for (let j = i + 1; j < TRUNK.length; j++) {
      const a = TRUNK[i];
      const b = TRUNK[j];
      rod(a, b, dist3(TRUNK_REST[a], TRUNK_REST[b]));
    }
  const headLen = RIG.headY;
  rod(P.Chest, P.Head, headLen);
  // The neck bends about 40 degrees each way: a range on the head's distance to each shoulder.
  const sh = Math.hypot(RIG.shoulderX, RIG.neckY - RIG.shoulderY + headLen);
  for (const s of [P.ShoulderL, P.ShoulderR])
    out.push({ a: s, b: P.Head, min: sh * 0.8, max: sh * 1.12 });
  // The head cannot fold onto the belly or snap back past the shoulders.
  const belly = dist3(TRUNK_REST[P.Belly], [0, RIG.waistY + RIG.neckY + headLen, 0]);
  out.push({ a: P.Belly, b: P.Head, min: belly * 0.9, max: belly * 1.04 });
  const limb = (root: number, mid: number, end: number, l1: number, l2: number, fold: number) => {
    rod(root, mid, l1);
    rod(mid, end, l2);
    // Elbows and knees bend to at most about 140 degrees.
    out.push({ a: root, b: end, min: (l1 + l2) * fold, max: l1 + l2 });
  };
  limb(P.ShoulderL, P.ElbowL, P.HandL, RIG.upperArm, 0.3, 0.3);
  limb(P.ShoulderR, P.ElbowR, P.HandR, RIG.upperArm, 0.3, 0.3);
  limb(P.HipL, P.KneeL, P.FootL, RIG.thigh, 0.42, 0.35);
  limb(P.HipR, P.KneeR, P.FootR, RIG.thigh, 0.42, 0.35);
  // Thighs keep off the chest (no folding in half) and off each other's sockets.
  for (const k of [P.KneeL, P.KneeR]) out.push({ a: P.Chest, b: k, min: 0.35, max: 2 });
  return out;
}
const LINKS = buildLinks();

/** A push on a dying body: velocity added to its particles. */
export interface DeathPush {
  /** Unit direction (may be zero). */
  dir: Vec3;
  /** m/s along dir. */
  speed: number;
  /** Extra m/s straight up. */
  up: number;
  /** How the push spreads: 'blast' moves the whole body, 'shot' the upper body most, 'fall' crumples it. */
  kind: 'blast' | 'shot' | 'fall' | 'none';
}

export const NO_PUSH: DeathPush = { dir: { x: 0, y: 0, z: 0 }, speed: 0, up: 0, kind: 'none' };

/** How much of a 'shot' push each particle takes: the head and chest most, so the body tips over. */
const SHOT_SHARE = [0.75, 1.15, 1.25, 1, 0.8, 0.7, 1, 0.8, 0.7, 0.55, 0.4, 0.3, 0.55, 0.4, 0.3];
/** How much of a 'blast' push's sideways part each particle takes: the legs most, so the body tumbles rather than flying upright. */
const BLAST_SHARE = [1, 0.8, 0.7, 0.85, 0.9, 0.95, 0.85, 0.9, 0.95, 1.1, 1.3, 1.45, 1.1, 1.3, 1.45];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function unit(x: number, y: number, z: number): Vec3 {
  const l = Math.hypot(x, y, z);
  return l > 1e-9 ? { x: x / l, y: y / l, z: z / l } : { x: 0, y: 0, z: 0 };
}

/**
 * The push a kill gives its victim's body, read from one snapshot's events: the kill's weapon,
 * the victim's last hit (attacker, amount, and fromYaw, the yaw from the victim towards the
 * attacker), and the shot or blast behind it. `at` is the victim's feet.
 */
export function deathPush(events: readonly GameEvent[], victim: number, at: Vec3): DeathPush {
  let kill: Extract<GameEvent, { kind: 'kill' }> | null = null;
  let hit: Extract<GameEvent, { kind: 'hit' }> | null = null;
  for (const e of events) {
    if (e.kind === 'kill' && e.victim === victim) kill = e;
    else if (e.kind === 'hit' && e.victim === victim) hit = e;
  }
  const weapon: KillWeapon | null = kill?.weapon ?? hit?.weapon ?? null;
  if (weapon === null) return NO_PUSH;
  if (weapon === 'fall') return { dir: { x: 0, y: 0, z: 0 }, speed: 0, up: 0, kind: 'fall' };
  // Away from the attacker; a hit with no attacker of its own (fromYaw towards the victim) gives no direction.
  const selfHit = !hit || hit.attacker === victim;
  const away = selfHit
    ? { x: 0, y: 0, z: 0 }
    : { x: Math.sin(hit!.fromYaw), y: 0, z: Math.cos(hit!.fromYaw) };
  const amount = hit?.amount ?? 50;
  const scale = clamp(0.7 + amount / 120, 0.7, 1.5);
  const chest = { x: at.x, y: at.y + 1.1, z: at.z };

  if (weapon === 'grenade') {
    let best: Vec3 | null = null;
    let bestD = Infinity;
    for (const e of events) {
      if (e.kind !== 'detonate' || e.bomb !== 'grenade') continue;
      const d = Math.hypot(e.x - chest.x, e.y - chest.y, e.z - chest.z);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (!best) return { dir: away, speed: 8, up: 5, kind: 'blast' };
    const k = clamp(1 - bestD / BOMBS.grenade.radius, 0, 1);
    return {
      dir: unit(chest.x - best.x, Math.max(0, chest.y - best.y), chest.z - best.z),
      speed: 4 + 12 * Math.sqrt(k),
      up: 2 + 5 * k,
      kind: 'blast',
    };
  }
  const attacker = selfHit ? null : hit!.attacker;
  if (weapon === 'gauss') {
    const beam = events.find(
      (e): e is Extract<GameEvent, { kind: 'beam' }> => e.kind === 'beam' && e.player === attacker,
    );
    if (beam) {
      const cp = Math.cos(beam.pitch);
      const dir = unit(-Math.sin(beam.yaw) * cp, Math.sin(beam.pitch), -Math.cos(beam.yaw) * cp);
      return { dir, speed: 4 + beam.damage * 0.06, up: 1.5, kind: 'blast' };
    }
    return { dir: away, speed: 4 + amount * 0.06, up: 1.5, kind: 'blast' };
  }
  if (weapon === 'shotgun') {
    const shot = events.find(
      (e): e is Extract<GameEvent, { kind: 'shotgun' }> =>
        e.kind === 'shotgun' && e.player === attacker,
    );
    let dir = away;
    let k = 0.4;
    let mult = 1;
    if (shot) {
      const d = Math.hypot(chest.x - shot.x, chest.z - shot.z);
      dir = unit(chest.x - shot.x, 0, chest.z - shot.z);
      // Point blank (inside 1.5 m) sends the body flying; past 9.5 m it barely moves it.
      k = clamp(1 - (d - 1.5) / 8, 0, 1);
      if (shot.double) mult = 1.3;
    }
    return { dir, speed: (2.5 + 10 * k) * mult, up: (0.8 + 3 * k) * mult, kind: 'shot' };
  }
  if (weapon === 'crowbar') return { dir: away, speed: 2.2 * scale, up: 0.4, kind: 'shot' };
  if (weapon === 'prop') return { dir: away, speed: 4 * scale, up: 1, kind: 'blast' };
  return { dir: away, speed: 1.2 * scale, up: 0.3, kind: 'shot' };
}

/** One body. Positions are flat [x, y, z] triples. */
export class Ragdoll {
  readonly pos = new Float64Array(PARTICLES * 3);
  readonly prev = new Float64Array(PARTICLES * 3);
  /** Contact normal axis per particle this step (-1 none; 0 x, 1 y, 2 z). */
  private readonly contact = new Int8Array(PARTICLES);
  age = 0;
  asleep = false;
  private still = 0;
  private acc = 0;

  /** The player's id while they are dead, then a negative corpse key once they respawn (Ragdolls.detach). */
  constructor(public id: number) {}

  /** Places the particles on a posed researcher, moving at velocity v (m/s), then adds `push`. */
  fromPose(posed: Posed, v: Vec3, push: DeathPush = NO_PUSH): this {
    const tmp = new Vector3();
    for (let i = 0; i < PARTICLES; i++) {
      const a = ANCHORS[i];
      tmp.set(a.x, a.y, a.z).applyMatrix4(posed[a.part]);
      this.pos[i * 3] = tmp.x;
      this.pos[i * 3 + 1] = tmp.y;
      this.pos[i * 3 + 2] = tmp.z;
    }
    // Snap the trunk to its rest shape (a crouch or a swing twists pelvis against torso).
    this.relax(8);
    const h = RAGDOLL.step;
    for (let i = 0; i < PARTICLES * 3; i += 3) {
      this.prev[i] = this.pos[i] - v.x * h;
      this.prev[i + 1] = this.pos[i + 1] - v.y * h;
      this.prev[i + 2] = this.pos[i + 2] - v.z * h;
    }
    this.push(push);
    return this;
  }

  /** Adds a death push's velocity, spread by its kind. */
  push(p: DeathPush): void {
    if (p.kind === 'none') return;
    if (p.kind === 'fall') {
      // A crumple: the hips drop and the knees buckle forward, the trunk tips a little.
      const f = this.forward();
      for (let i = 0; i < PARTICLES; i++) {
        const knee = i === P.KneeL || i === P.KneeR;
        const hips = i === P.HipL || i === P.HipR || i === P.Belly;
        const vy = hips || i === P.Chest || i === P.Head ? -2.2 : knee ? -0.6 : 0;
        const vf = knee ? 2.2 : i === P.Chest || i === P.Head ? 0.5 : 0;
        this.addVelocity(i, f.x * vf, vy, f.z * vf);
      }
      return;
    }
    for (let i = 0; i < PARTICLES; i++) {
      if (p.kind === 'shot') {
        const s = SHOT_SHARE[i];
        this.addVelocity(
          i,
          p.dir.x * p.speed * s,
          (p.dir.y * p.speed + p.up) * s,
          p.dir.z * p.speed * s,
        );
      } else {
        const s = BLAST_SHARE[i];
        this.addVelocity(i, p.dir.x * p.speed * s, p.dir.y * p.speed + p.up, p.dir.z * p.speed * s);
      }
    }
    this.asleep = false;
  }

  /** Adds velocity (m/s) to particle i. */
  addVelocity(i: number, vx: number, vy: number, vz: number): void {
    const h = RAGDOLL.step;
    this.prev[i * 3] -= vx * h;
    this.prev[i * 3 + 1] -= vy * h;
    this.prev[i * 3 + 2] -= vz * h;
    this.asleep = false;
    this.still = 0;
  }

  /** Particle i's velocity (m/s) over the last sub-step. */
  velocity(i: number, out: Vec3): Vec3 {
    const h = RAGDOLL.step;
    out.x = (this.pos[i * 3] - this.prev[i * 3]) / h;
    out.y = (this.pos[i * 3 + 1] - this.prev[i * 3 + 1]) / h;
    out.z = (this.pos[i * 3 + 2] - this.prev[i * 3 + 2]) / h;
    return out;
  }

  /** The trunk's facing (horizontal unit vector), from the shoulder line and the spine. */
  forward(): Vec3 {
    const f = this.trunkForward(new Vector3());
    return unit(f.x, 0, f.z);
  }

  /** Runs whole sub-steps for `dt` seconds against `boxes` (statics near the body, and any extra solids). */
  advance(dt: number, boxes: readonly Aabb[]): void {
    this.age += dt;
    if (this.asleep) return;
    this.acc += dt;
    let n = 0;
    while (this.acc >= RAGDOLL.step && n < RAGDOLL.maxSteps) {
      this.stepOnce(boxes);
      this.acc -= RAGDOLL.step;
      n++;
      if (this.asleep) break;
    }
    if (this.acc >= RAGDOLL.step) this.acc = 0;
  }

  /** The mean of the particles: roughly the belly. */
  centre(out: Vec3): Vec3 {
    out.x = out.y = out.z = 0;
    for (let i = 0; i < PARTICLES * 3; i += 3) {
      out.x += this.pos[i];
      out.y += this.pos[i + 1];
      out.z += this.pos[i + 2];
    }
    out.x /= PARTICLES;
    out.y /= PARTICLES;
    out.z /= PARTICLES;
    return out;
  }

  /** The bounding box of every particle, grown by `margin`. */
  bounds(margin: number, out: Aabb): Aabb {
    out.minX = out.minY = out.minZ = Infinity;
    out.maxX = out.maxY = out.maxZ = -Infinity;
    for (let i = 0; i < PARTICLES * 3; i += 3) {
      const x = this.pos[i];
      const y = this.pos[i + 1];
      const z = this.pos[i + 2];
      if (x < out.minX) out.minX = x;
      if (y < out.minY) out.minY = y;
      if (z < out.minZ) out.minZ = z;
      if (x > out.maxX) out.maxX = x;
      if (y > out.maxY) out.maxY = y;
      if (z > out.maxZ) out.maxZ = z;
    }
    out.minX -= margin;
    out.minY -= margin;
    out.minZ -= margin;
    out.maxX += margin;
    out.maxY += margin;
    out.maxZ += margin;
    return out;
  }

  private stepOnce(boxes: readonly Aabb[]) {
    const { damping, gravity, step: h, maxSpeed } = RAGDOLL;
    const pos = this.pos;
    const prev = this.prev;
    const cap = maxSpeed * h;
    for (let i = 0; i < PARTICLES * 3; i += 3) {
      let vx = (pos[i] - prev[i]) * damping;
      let vy = (pos[i + 1] - prev[i + 1]) * damping - gravity * h * h;
      let vz = (pos[i + 2] - prev[i + 2]) * damping;
      const sp = Math.hypot(vx, vy, vz);
      if (sp > cap) {
        vx *= cap / sp;
        vy *= cap / sp;
        vz *= cap / sp;
      }
      prev[i] = pos[i];
      prev[i + 1] = pos[i + 1];
      prev[i + 2] = pos[i + 2];
      pos[i] += vx;
      pos[i + 1] += vy;
      pos[i + 2] += vz;
    }
    this.contact.fill(-1);
    for (let k = 0; k < RAGDOLL.iterations; k++) {
      this.solveLinks();
      this.solveJoints();
      this.collide(boxes);
    }
    // Friction on touching particles: the motion along the contact face loses a share.
    let moved = 0;
    for (let p = 0; p < PARTICLES; p++) {
      const i = p * 3;
      const axis = this.contact[p];
      if (axis >= 0) {
        for (let a = 0; a < 3; a++) {
          if (a === axis) continue;
          prev[i + a] += (pos[i + a] - prev[i + a]) * RAGDOLL.friction;
        }
      }
      moved = Math.max(
        moved,
        Math.abs(pos[i] - prev[i]),
        Math.abs(pos[i + 1] - prev[i + 1]),
        Math.abs(pos[i + 2] - prev[i + 2]),
      );
    }
    this.still = moved < RAGDOLL.sleepMove ? this.still + 1 : 0;
    if (this.still >= RAGDOLL.sleepSteps) {
      this.asleep = true;
      prev.set(pos);
    }
  }

  /** Distance constraints only, `n` passes (shapes a fresh body). */
  private relax(n: number) {
    for (let k = 0; k < n; k++) this.solveLinks();
  }

  private solveLinks() {
    const pos = this.pos;
    for (const l of LINKS) {
      const a = l.a * 3;
      const b = l.b * 3;
      const dx = pos[b] - pos[a];
      const dy = pos[b + 1] - pos[a + 1];
      const dz = pos[b + 2] - pos[a + 2];
      const d = Math.hypot(dx, dy, dz);
      if (d < 1e-9) continue;
      const target = d < l.min ? l.min : d > l.max ? l.max : d;
      if (target === d) continue;
      const k = (0.5 * (d - target)) / d;
      pos[a] += dx * k;
      pos[a + 1] += dy * k;
      pos[a + 2] += dz * k;
      pos[b] -= dx * k;
      pos[b + 1] -= dy * k;
      pos[b + 2] -= dz * k;
    }
  }

  private readonly f = new Vector3();
  private readonly u = new Vector3();
  private readonly r = new Vector3();

  /** Writes the trunk's forward (the chest's -Z) into out. */
  private trunkForward(out: Vector3): Vector3 {
    const p = this.pos;
    const up = this.u.set(
      p[P.Chest * 3] - (p[P.HipL * 3] + p[P.HipR * 3]) / 2,
      p[P.Chest * 3 + 1] - (p[P.HipL * 3 + 1] + p[P.HipR * 3 + 1]) / 2,
      p[P.Chest * 3 + 2] - (p[P.HipL * 3 + 2] + p[P.HipR * 3 + 2]) / 2,
    );
    const right = this.r.set(
      p[P.ShoulderR * 3] - p[P.ShoulderL * 3],
      p[P.ShoulderR * 3 + 1] - p[P.ShoulderL * 3 + 1],
      p[P.ShoulderR * 3 + 2] - p[P.ShoulderL * 3 + 2],
    );
    // Forward = up x right (with +X right and +Y up, forward is -Z).
    return out.crossVectors(up, right).normalize();
  }

  /**
   * Joint limits as pushes: a knee always points forward of its hip-to-foot line, a thigh
   * swings back at most about 30 degrees, and an elbow never points forward of its
   * shoulder-to-hand line.
   */
  private solveJoints() {
    const f = this.trunkForward(this.f);
    if (f.lengthSq() < 0.5) return;
    this.hinge(P.HipL, P.KneeL, P.FootL, f, 1);
    this.hinge(P.HipR, P.KneeR, P.FootR, f, 1);
    this.hinge(P.ShoulderL, P.ElbowL, P.HandL, f, -1);
    this.hinge(P.ShoulderR, P.ElbowR, P.HandR, f, -1);
    for (const [hip, knee] of [
      [P.HipL, P.KneeL],
      [P.HipR, P.KneeR],
    ]) {
      const p = this.pos;
      const dx = p[knee * 3] - p[hip * 3];
      const dy = p[knee * 3 + 1] - p[hip * 3 + 1];
      const dz = p[knee * 3 + 2] - p[hip * 3 + 2];
      const along = dx * f.x + dy * f.y + dz * f.z;
      const min = -0.5 * RIG.thigh;
      if (along < min) {
        const c = min - along;
        p[knee * 3] += f.x * c;
        p[knee * 3 + 1] += f.y * c;
        p[knee * 3 + 2] += f.z * c;
      }
    }
  }

  /** Keeps `mid` on the `side` side (+1 forward, -1 back) of the root-to-end line along f. */
  private hinge(root: number, mid: number, end: number, f: Vector3, side: 1 | -1) {
    const p = this.pos;
    const ax = p[end * 3] - p[root * 3];
    const ay = p[end * 3 + 1] - p[root * 3 + 1];
    const az = p[end * 3 + 2] - p[root * 3 + 2];
    const len2 = ax * ax + ay * ay + az * az;
    if (len2 < 1e-6) return;
    const mx = p[mid * 3] - p[root * 3];
    const my = p[mid * 3 + 1] - p[root * 3 + 1];
    const mz = p[mid * 3 + 2] - p[root * 3 + 2];
    const t = (mx * ax + my * ay + mz * az) / len2;
    // The mid joint's offset from the line, and that offset along f.
    const ox = mx - ax * t;
    const oy = my - ay * t;
    const oz = mz - az * t;
    // f with its part along the line removed, so the push does not stretch the limb.
    const fa = (f.x * ax + f.y * ay + f.z * az) / len2;
    let fx = f.x - ax * fa;
    let fy = f.y - ay * fa;
    let fz = f.z - az * fa;
    const fl = Math.hypot(fx, fy, fz);
    if (fl < 0.2) return; // the limb lies along f: no plane to keep
    fx /= fl;
    fy /= fl;
    fz /= fl;
    const off = (ox * fx + oy * fy + oz * fz) * side;
    if (off >= 0) return;
    // Mid moves two thirds of the way, the ends a sixth each the other way.
    const c = -off * side;
    p[mid * 3] += fx * c * (2 / 3);
    p[mid * 3 + 1] += fy * c * (2 / 3);
    p[mid * 3 + 2] += fz * c * (2 / 3);
    for (const e of [root, end]) {
      p[e * 3] -= fx * c * (1 / 6);
      p[e * 3 + 1] -= fy * c * (1 / 6);
      p[e * 3 + 2] -= fz * c * (1 / 6);
    }
  }

  /** Pushes every particle out of every box along the box face it is least deep through. */
  private collide(boxes: readonly Aabb[]) {
    const pos = this.pos;
    for (let p = 0; p < PARTICLES; p++) {
      const r = RADIUS[p];
      const i = p * 3;
      for (const b of boxes) {
        const x = pos[i];
        const y = pos[i + 1];
        const z = pos[i + 2];
        if (
          x <= b.minX - r ||
          x >= b.maxX + r ||
          y <= b.minY - r ||
          y >= b.maxY + r ||
          z <= b.minZ - r ||
          z >= b.maxZ + r
        )
          continue;
        // Depth through each face of the box grown by r; out through the shallowest.
        const dxl = x - (b.minX - r);
        const dxh = b.maxX + r - x;
        const dyl = y - (b.minY - r);
        const dyh = b.maxY + r - y;
        const dzl = z - (b.minZ - r);
        const dzh = b.maxZ + r - z;
        let best = dyh;
        let axis = 1;
        let delta = dyh;
        if (dyl < best) {
          best = dyl;
          axis = 1;
          delta = -dyl;
        }
        if (dxl < best) {
          best = dxl;
          axis = 0;
          delta = -dxl;
        }
        if (dxh < best) {
          best = dxh;
          axis = 0;
          delta = dxh;
        }
        if (dzl < best) {
          best = dzl;
          axis = 2;
          delta = -dzl;
        }
        if (dzh < best) {
          best = dzh;
          axis = 2;
          delta = dzh;
        }
        pos[i + axis] += delta;
        this.contact[p] = axis;
      }
    }
  }
}

const v1 = new Vector3();
const v2 = new Vector3();
const vx = new Vector3();
const vy = new Vector3();
const vz = new Vector3();
const vo = new Vector3();

function at(r: Ragdoll, i: number, out: Vector3): Vector3 {
  return out.set(r.pos[i * 3], r.pos[i * 3 + 1], r.pos[i * 3 + 2]);
}

/**
 * Sets every matrix of `out` from a body's particles, `sink` metres down: the trunk frame
 * from its spine and shoulder line, the head along the neck, and each limb part along its rod
 * with its hinge across the bend.
 */
export function poseRagdoll(r: Ragdoll, out: Posed, sink = 0): Posed {
  const hipL = at(r, P.HipL, new Vector3());
  const hipR = at(r, P.HipR, new Vector3());
  const mid = hipL.clone().add(hipR).multiplyScalar(0.5);
  const chest = at(r, P.Chest, new Vector3());
  const up = chest.clone().sub(mid).normalize();
  const right = at(r, P.ShoulderR, new Vector3())
    .sub(at(r, P.ShoulderL, v1))
    .normalize();
  right.addScaledVector(up, -right.dot(up)).normalize();
  const back = new Vector3().crossVectors(right, up);
  const fwd = back.clone().negate();
  const frame = (m: Matrix4, x: Vector3, y: Vector3, z: Vector3, o: Vector3) =>
    m.makeBasis(x, y, z).setPosition(o.x, o.y - sink, o.z);
  // Pelvis origin: hipDrop above the hips' midpoint, along the spine.
  const pelvisO = mid.clone().addScaledVector(up, RIG.hipDrop);
  frame(out.pelvis, right, up, back, pelvisO);
  frame(out.torso, right, up, back, vo.copy(pelvisO).addScaledVector(up, RIG.waistY));
  // Head: up the neck, the shoulder line for its side axis.
  const neck = at(r, P.Head, new Vector3()).sub(chest).normalize();
  vx.copy(right).addScaledVector(neck, -right.dot(neck)).normalize();
  vz.crossVectors(vx, neck);
  frame(out.head, vx, neck, vz, chest);
  const limb = (a: number, b: number, c: number, side: 1 | -1, upper: Matrix4, lower: Matrix4) => {
    const pa = at(r, a, new Vector3());
    const pb = at(r, b, new Vector3());
    const pc = at(r, c, new Vector3());
    const d1 = v1.copy(pb).sub(pa).normalize();
    const d2 = v2.copy(pc).sub(pb).normalize();
    // The hinge: across the bend when bent, else the side axis the body's forward gives.
    vx.crossVectors(d1, d2).multiplyScalar(side);
    vo.crossVectors(d1, fwd);
    if (vo.lengthSq() < 0.04) vo.copy(right);
    vx.addScaledVector(vo, 0.15);
    if (vx.lengthSq() < 1e-8) vx.copy(right);
    vx.addScaledVector(d1, -vx.dot(d1)).normalize();
    vy.copy(d1).negate();
    vz.crossVectors(vx, vy);
    frame(upper, vx, vy, vz, pa);
    vy.copy(d2).negate();
    vx.addScaledVector(vy, -vx.dot(vy)).normalize();
    vz.crossVectors(vx, vy);
    frame(lower, vx, vy, vz, pb);
  };
  limb(P.ShoulderL, P.ElbowL, P.HandL, 1, out.upperArmL, out.forearmL);
  limb(P.ShoulderR, P.ElbowR, P.HandR, 1, out.upperArmR, out.forearmR);
  limb(P.HipL, P.KneeL, P.FootL, -1, out.thighL, out.shinL);
  limb(P.HipR, P.KneeR, P.FootR, -1, out.thighR, out.shinR);
  out.gripR.copy(out.forearmR);
  return out;
}

/** Every live body: spawned on a death, stepped each frame against the world near it, capped and aged out. */
export class Ragdolls {
  private readonly bodies = new Map<number, Ragdoll>();
  /** The last corpse key handed out; corpse keys count down from -1 so they never meet a player id. */
  private corpseSeq = 0;
  private readonly near: number[] = [];
  private readonly boxes: Aabb[] = [];
  private readonly region: Aabb = { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
  private readonly floor: Aabb = {
    minX: -1e4,
    minY: -1,
    minZ: -1e4,
    maxX: 1e4,
    maxY: 0,
    maxZ: 1e4,
  };

  /** `world` null collides with the ground at y = 0 only; `solids` are extra boxes (props) read each frame. */
  constructor(
    private readonly world: CollisionWorld | null,
    private readonly solids: readonly Aabb[] = [],
  ) {}

  get size(): number {
    return this.bodies.size;
  }

  get(id: number): Ragdoll | undefined {
    return this.bodies.get(id);
  }

  /** A new body for player `id` (replacing theirs), evicting the oldest past the cap. */
  spawn(id: number): Ragdoll {
    this.bodies.delete(id);
    while (this.bodies.size >= RAGDOLL.cap) {
      let oldest: Ragdoll | null = null;
      for (const b of this.bodies.values()) if (!oldest || b.age > oldest.age) oldest = b;
      this.bodies.delete(oldest!.id);
    }
    const r = new Ragdoll(id);
    this.bodies.set(id, r);
    return r;
  }

  remove(id: number): void {
    this.bodies.delete(id);
  }

  /**
   * Player `id` respawned or left: their body stays where it lies as a corpse under a new
   * negative key (returned, or null when they had none) and lives out its time.
   */
  detach(id: number): number | null {
    const r = this.bodies.get(id);
    if (!r) return null;
    this.bodies.delete(id);
    r.id = --this.corpseSeq;
    this.bodies.set(r.id, r);
    return r.id;
  }

  /** Bodies no longer owned by a player (detached), by their corpse key. */
  *corpses(): IterableIterator<Ragdoll> {
    for (const [key, r] of this.bodies) if (key < 0) yield r;
  }

  /** How far a body has sunk (m): 0 while it lies, up to sinkM as it goes. */
  static sink(r: Ragdoll): number {
    const t = r.age - RAGDOLL.lifeS;
    return t > 0 ? RAGDOLL.sinkM * Math.min(1, t / RAGDOLL.sinkS) : 0;
  }

  /** Steps every body by dt seconds and drops the ones whose time is up. */
  advance(dt: number): void {
    for (const [id, r] of this.bodies) {
      if (r.age + dt > RAGDOLL.lifeS + RAGDOLL.sinkS) {
        this.bodies.delete(id);
        continue;
      }
      // Sinking bodies stop colliding and just slide down.
      if (r.age >= RAGDOLL.lifeS) {
        r.age += dt;
        continue;
      }
      r.advance(dt, r.asleep ? this.boxes : this.nearBoxes(r));
    }
  }

  /** Velocity (m/s) added to every particle within `radius` of `at`, falling off to nothing at the edge. */
  blast(at: Vec3, radius: number, speed: number): void {
    for (const r of this.bodies.values()) {
      if (r.age >= RAGDOLL.lifeS) continue;
      for (let i = 0; i < PARTICLES; i++) {
        const dx = r.pos[i * 3] - at.x;
        const dy = r.pos[i * 3 + 1] - at.y;
        const dz = r.pos[i * 3 + 2] - at.z;
        const d = Math.hypot(dx, dy, dz);
        if (d >= radius) continue;
        const k = (speed * (1 - d / radius)) / Math.max(d, 0.1);
        r.addVelocity(i, dx * k, dy * k + speed * 0.3 * (1 - d / radius), dz * k);
      }
    }
  }

  /** Velocity (m/s) along a beam segment added to every particle within `reach` of it. */
  beam(from: Vec3, to: Vec3, speed: number, reach = 0.35): void {
    const ax = to.x - from.x;
    const ay = to.y - from.y;
    const az = to.z - from.z;
    const len2 = ax * ax + ay * ay + az * az;
    if (len2 < 1e-6) return;
    const len = Math.sqrt(len2);
    for (const r of this.bodies.values()) {
      if (r.age >= RAGDOLL.lifeS) continue;
      for (let i = 0; i < PARTICLES; i++) {
        const px = r.pos[i * 3] - from.x;
        const py = r.pos[i * 3 + 1] - from.y;
        const pz = r.pos[i * 3 + 2] - from.z;
        const t = clamp((px * ax + py * ay + pz * az) / len2, 0, 1);
        const d = Math.hypot(px - ax * t, py - ay * t, pz - az * t);
        if (d > reach) continue;
        r.addVelocity(i, (ax / len) * speed, (ay / len) * speed + 0.5, (az / len) * speed);
      }
    }
  }

  private nearBoxes(r: Ragdoll): Aabb[] {
    // Grow the region by how far the fastest particle can go in a frame of 0.1 s.
    let fastest = 0;
    const v = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < PARTICLES; i++) {
      r.velocity(i, v);
      fastest = Math.max(fastest, Math.hypot(v.x, v.y, v.z));
    }
    const region = r.bounds(0.3 + Math.min(RAGDOLL.maxSpeed, fastest) * 0.1, this.region);
    const out = this.boxes;
    out.length = 0;
    if (this.world) {
      for (const i of this.world.query(region, this.near)) out.push(this.world.statics[i]);
    } else if (region.minY < 0) out.push(this.floor);
    for (const b of this.solids)
      if (
        b.minX < region.maxX &&
        b.maxX > region.minX &&
        b.minY < region.maxY &&
        b.maxY > region.minY &&
        b.minZ < region.maxZ &&
        b.maxZ > region.minZ
      )
        out.push(b);
    return out;
  }
}
