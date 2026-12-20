// Thrown bombs on slot 4: a frag grenade, a smoke canister and a flash
// grenade. The hand state machine (pin, hold, throw, lob), the throw itself,
// the projectile's bounce and settle against the world boxes, the flash's
// strength for one viewer, and slot 4's kind cycling. Pure, so the server
// simulates with it and the client tests and draws with the same numbers.

import { rayBox, sweepAabb, SKIN, type Aabb, type CollisionWorld } from './collision.ts';
import { BOMBS, Buttons, type WeaponSlot } from './constants.ts';
import { clamp, type Vec3 } from './math.ts';

/** 0 grenade (frag), 1 smoke, 2 flash; the order pressing 4 cycles through. */
export type BombKind = 0 | 1 | 2;
export const BombKinds = { Grenade: 0, Smoke: 1, Flash: 2 } as const;
export const BOMB_NAMES = ['grenade', 'smoke', 'flash'] as const;
export type BombName = (typeof BOMB_NAMES)[number];

/** Bombs carried, by kind. */
export type BombAmmo = readonly [number, number, number];

export interface BombHand {
  ammo: BombAmmo;
  /** 0 with no pin pulled, else inputs the pin has been out (1 on the press). */
  hold: number;
  /** The kind in the hand while a pin is out. */
  pinned: BombKind;
  /** Inputs before the hand may pull another pin. */
  readyIn: number;
}

export const fullBombs = (): BombHand => ({
  ammo: [BOMBS.ammo[0], BOMBS.ammo[1], BOMBS.ammo[2]],
  hold: 0,
  pinned: 0,
  readyIn: 0,
});

export interface BombThrow {
  kind: BombKind;
  /** 0 a tap to 1 a full hold; a lob is 0. */
  power: number;
  lob: boolean;
}

export interface BombStep {
  next: BombHand;
  throw: BombThrow | null;
  /** A pin came out on this input. */
  pinned: boolean;
}

/**
 * One consumed input of a living player. Fire pulls the pin and a release throws,
 * farther the longer it was held (BOMBS.holdFull inputs for the full arc); an Alt
 * press lobs underhand at once. A neutral input freezes the hand; switching away
 * or pausing puts the pin back.
 */
export function bombInput(
  h: BombHand,
  buttons: number,
  prevButtons: number,
  weapon: WeaponSlot,
  kind: BombKind,
  neutral = false,
): BombStep {
  const out: BombStep = { next: h, throw: null, pinned: false };
  if (neutral) return out;
  let { hold, pinned, readyIn } = h;
  const ammo: [number, number, number] = [h.ammo[0], h.ammo[1], h.ammo[2]];
  if (readyIn > 0) readyIn--;
  const done = () => {
    out.next = { ammo, hold, pinned, readyIn };
    return out;
  };
  if (weapon !== 4 || buttons & Buttons.Paused) {
    hold = 0;
    return done();
  }
  const fire = (buttons & Buttons.Fire) !== 0;
  const altPress = (buttons & Buttons.Alt) !== 0 && !(prevButtons & Buttons.Alt);
  const release = (k: BombKind, power: number, lob: boolean) => {
    ammo[k]--;
    out.throw = { kind: k, power, lob };
    hold = 0;
    readyIn = BOMBS.refire;
  };
  if (hold > 0) {
    if (fire) hold = Math.min(hold + 1, 255);
    else release(pinned, clamp((hold - 1) / BOMBS.holdFull, 0, 1), false);
    return done();
  }
  if (readyIn > 0 || ammo[kind] <= 0) return done();
  if (altPress) release(kind, 0, true);
  else if (fire) {
    hold = 1;
    pinned = kind;
    out.pinned = true;
  }
  return done();
}

/** Slot 4 again while it is selected cycles the kind; from another slot it selects 4 and keeps the kind, unless that kind is spent and another is not. Spent kinds are skipped while any kind is left. */
export function selectSlot(
  cur: { weapon: WeaponSlot; kind: BombKind },
  slot: WeaponSlot,
  ammo: BombAmmo,
): { weapon: WeaponSlot; kind: BombKind } {
  if (slot !== 4) return { weapon: slot, kind: cur.kind };
  if (cur.weapon !== 4)
    return { weapon: 4, kind: ammo[cur.kind] > 0 ? cur.kind : nextKind(cur.kind, ammo) };
  return { weapon: 4, kind: nextKind(cur.kind, ammo) };
}

/** The kind after `k` that has ammo (wrapping), or simply the next one when every kind is spent. */
export function nextKind(k: BombKind, ammo: BombAmmo): BombKind {
  for (let i = 1; i <= 3; i++) {
    const n = ((k + i) % 3) as BombKind;
    if (ammo[n] > 0) return n;
  }
  return ((k + 1) % 3) as BombKind;
}

/** A bomb in flight or at rest: its box centre and velocity. */
export interface BombBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  resting: boolean;
}

/** The bomb's box. */
export function bombBox(b: { x: number; y: number; z: number }): Aabb {
  const r = BOMBS.half;
  return {
    minX: b.x - r,
    minY: b.y - r,
    minZ: b.z - r,
    maxX: b.x + r,
    maxY: b.y + r,
    maxZ: b.z + r,
  };
}

/**
 * The throw, after HL's hand grenade: from the eye, aimed 10 degrees above the
 * view (less as the view nears straight up or down), at BOMBS.throwMin to
 * throwMax m/s by power, or BOMBS.lobSpeed for a lob, plus the thrower's velocity.
 */
export function throwBomb(
  eye: Vec3,
  yaw: number,
  pitch: number,
  t: BombThrow,
  vel: Vec3,
): BombBody {
  const up = (BOMBS.throwUpDeg * Math.PI) / 180;
  const half = Math.PI / 2;
  // HL scales the view pitch so the added lift fades out at the poles.
  const p = pitch >= 0 ? up + pitch * ((half - up) / half) : up + pitch * ((half + up) / half);
  const speed = t.lob
    ? BOMBS.lobSpeed
    : BOMBS.throwMin + (BOMBS.throwMax - BOMBS.throwMin) * t.power;
  const cp = Math.cos(p);
  return {
    x: eye.x,
    y: eye.y,
    z: eye.z,
    vx: -Math.sin(yaw) * cp * speed + vel.x,
    vy: Math.sin(p) * speed + vel.y,
    vz: -Math.cos(yaw) * cp * speed + vel.z,
    resting: false,
  };
}

export interface BombMove {
  body: BombBody;
  /** The fastest speed into a surface this step (m/s), 0 when it touched nothing. */
  impact: number;
}

/**
 * One tick of a bomb: half gravity (HL grenades fly at 0.5 gravity), a swept box
 * against the statics and `dynamic`, bounces that keep BOMBS.restitution of the
 * speed into the surface and BOMBS.bounceFriction of the speed along it, rolling
 * friction while it lies on a floor, and rest once it is slow on one.
 */
export function stepBomb(
  b: BombBody,
  world: CollisionWorld,
  dynamic: readonly Aabb[],
  dt: number,
): BombMove {
  let { x, y, z, vx, vy, vz } = b;
  if (b.resting) {
    // Stays put while something still holds it up.
    if (sweepAabb(world, dynamic, bombBox(b), 0, -BOMBS.restProbe, 0))
      return { body: b, impact: 0 };
  }
  vy -= BOMBS.gravity * dt;
  let left = 1;
  let impact = 0;
  let floor = false;
  for (let i = 0; i < 4 && left > 1e-6; i++) {
    const dx = vx * dt * left;
    const dy = vy * dt * left;
    const dz = vz * dt * left;
    const hit = sweepAabb(world, dynamic, bombBox({ x, y, z }), dx, dy, dz);
    if (!hit) {
      x += dx;
      y += dy;
      z += dz;
      break;
    }
    x += dx * hit.t + hit.nx * SKIN;
    y += dy * hit.t + hit.ny * SKIN;
    z += dz * hit.t + hit.nz * SKIN;
    left *= 1 - hit.t;
    const vn = vx * hit.nx + vy * hit.ny + vz * hit.nz;
    if (vn < 0) {
      impact = Math.max(impact, -vn);
      // Split into the part into the surface and the part along it.
      const tx = vx - vn * hit.nx;
      const ty = vy - vn * hit.ny;
      const tz = vz - vn * hit.nz;
      const e = -vn > BOMBS.stickSpeed ? BOMBS.restitution : 0;
      const f = -vn > BOMBS.stickSpeed ? BOMBS.bounceFriction : 1;
      vx = tx * f - vn * e * hit.nx;
      vy = ty * f - vn * e * hit.ny;
      vz = tz * f - vn * e * hit.nz;
    }
    if (hit.ny > 0.7) floor = true;
  }
  if (floor) {
    if (Math.abs(vy) < BOMBS.stickSpeed) vy = 0;
    const h = Math.hypot(vx, vz);
    const slowed = Math.max(0, h - BOMBS.rollFriction * dt);
    if (vy === 0 && slowed < BOMBS.settleSpeed)
      return { body: { x, y, z, vx: 0, vy: 0, vz: 0, resting: true }, impact };
    if (h > 0) {
      vx *= slowed / h;
      vz *= slowed / h;
    }
  }
  return { body: { x, y, z, vx, vy, vz, resting: false }, impact };
}

/** True when nothing in the statics or `blockers` cuts the segment from a to b. */
export function clearLine(
  world: CollisionWorld,
  blockers: readonly Aabb[],
  a: Vec3,
  b: Vec3,
): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-9) return true;
  const d = { x: dx / len, y: dy / len, z: dz / len };
  const region: Aabb = {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    minZ: Math.min(a.z, b.z),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
    maxZ: Math.max(a.z, b.z),
  };
  for (const i of world.query(region, lineScratch)) {
    const t = rayBox(a, d, len, world.statics[i], 0);
    if (t >= 0 && t < len) return false;
  }
  for (const s of blockers) {
    const t = rayBox(a, d, len, s, 0);
    if (t >= 0 && t < len) return false;
  }
  return true;
}
const lineScratch: number[] = [];

/**
 * How hard a flash at `at` blinds a viewer at `eye` looking along unit `dir`: 0 to 1.
 * Nothing past BOMBS.flash.range or behind a wall or prop taller than the light (BOMBS.flash.lightHeights); full within
 * BOMBS.flash.near, falling linearly to 0 at the range; looking straight at it
 * counts fully, side-on BOMBS.flash.sideOn of that, and looking away nothing.
 */
export function flashStrength(
  world: CollisionWorld,
  blockers: readonly Aabb[],
  eye: Vec3,
  dir: Vec3,
  at: Vec3,
): number {
  const F = BOMBS.flash;
  const dx = at.x - eye.x;
  const dy = at.y - eye.y;
  const dz = at.z - eye.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist > F.range) return 0;
  const facing = dist < 1e-6 ? 1 : (dx * dir.x + dy * dir.y + dz * dir.z) / dist;
  // -1 behind to 1 straight at it: 0 behind, sideOn at 90 degrees, 1 dead ahead.
  const angle =
    facing >= 0
      ? F.sideOn + (1 - F.sideOn) * facing
      : Math.max(0, F.sideOn * (1 + facing / F.behind));
  if (angle <= 0) return 0;
  const near = clamp(1 - (dist - F.near) / (F.range - F.near), 0, 1);
  if (near <= 0) return 0;
  // The burst lights the air above it, so a bomb behind a hedge, a low wall or a curb still
  // blinds over it: seen if any of these points above the bomb's top has a clear line.
  for (const h of F.lightHeights) {
    const from = { x: at.x, y: at.y + BOMBS.half + h, z: at.z };
    if (clearLine(world, blockers, from, eye)) return angle * near;
  }
  return 0;
}

/** The whiteout's opacity `t` s after a flash of `strength`: held fully white for strength × holdS, then faded linearly over fadeMinS to fadeS by strength. */
export function flashOpacity(strength: number, t: number): number {
  const F = BOMBS.flash;
  if (strength <= 0 || t < 0) return 0;
  const hold = strength * F.holdS;
  const fade = F.fadeMinS + (F.fadeS - F.fadeMinS) * strength;
  const peak = Math.min(1, strength * 1.5);
  if (t <= hold) return peak;
  return Math.max(0, peak * (1 - (t - hold) / fade));
}
