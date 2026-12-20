// Damage, armour, pickups, aiming and spawn choice (plan section 3.4).

import { rayBox, type Aabb, type CollisionWorld } from './collision.ts';
import { CROWBAR, FALL, IMPACT, MATCH, PICKUPS, VITALS } from './constants.ts';
import { clamp, type Vec3 } from './math.ts';
import type { PickupKind } from './map.ts';

export type DamageKind =
  | 'crowbar'
  | 'prop'
  | 'fall'
  | 'world'
  | 'gauss'
  | 'shock'
  | 'shotgun'
  | 'grenade';

export interface Vitals {
  health: number;
  armour: number;
}

/** The split: with armour (and not a fall), 20 % to health, 80 % absorbed at 0.5 armour per point; integers. */
export function applyDamage(
  v: Vitals,
  amount: number,
  kind: DamageKind,
): { vitals: Vitals; healthLost: number; armourLost: number; toHealth: number } {
  let toHealth = amount;
  let armourLost = 0;
  if (v.armour > 0 && kind !== 'fall') {
    toHealth = amount * VITALS.armourRatio;
    let armourCost = (amount - toHealth) * VITALS.armourBonus;
    if (armourCost > v.armour) {
      armourCost = v.armour;
      toHealth = amount - armourCost / VITALS.armourBonus;
    }
    armourLost = Math.min(v.armour, Math.round(armourCost));
  }
  const healthLost = Math.min(v.health, Math.max(0, Math.round(toHealth)));
  return {
    vitals: { health: v.health - healthLost, armour: v.armour - armourLost },
    healthLost,
    armourLost,
    /** The post-armour amount before the health clamp (the gauss push uses it). */
    toHealth: Math.max(0, Math.round(toHealth)),
  };
}

/** 0 below 14.7 m/s, linear 8.87 per m/s, 100 at 26.0. */
export function fallDamage(landingSpeed: number): number {
  if (landingSpeed <= FALL.safe) return 0;
  if (landingSpeed >= FALL.fatal) return 100;
  return Math.round(((landingSpeed - FALL.safe) * 100) / (FALL.fatal - FALL.safe));
}

/** v_eq = v·sqrt(m/80); clamp(round(5(v_eq−3)), 0, 80); 0 under 2 kg; at most 5 under 5 kg. */
export function impactDamage(mass: number, relSpeed: number): number {
  if (mass < 2 || relSpeed <= 0) return 0;
  const veq = relSpeed * Math.sqrt(mass / IMPACT.playerMass);
  const d = clamp(Math.round(IMPACT.perMs * (veq - IMPACT.minSpeedEq)), 0, IMPACT.max);
  return mass < 5 ? Math.min(d, 5) : d;
}

/** min(0.5·m·v/80, 6) m/s. */
export function knockback(mass: number, relSpeed: number): number {
  return Math.min((0.5 * mass * Math.max(0, relSpeed)) / IMPACT.playerMass, IMPACT.knockbackMax);
}

export function inCone(
  eye: Vec3,
  dir: Vec3,
  target: Vec3,
  range: number,
  coneDeg: number,
): boolean {
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const dz = target.z - eye.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist > range) return false;
  if (dist < 1e-6) return true;
  return (dx * dir.x + dy * dir.y + dz * dir.z) / dist >= Math.cos((coneDeg * Math.PI) / 180);
}

export interface Target {
  id: number;
  box: Aabb;
}

const traceScratch: number[] = [];

export interface TraceHit {
  kind: 'player' | 'prop' | 'world';
  id: number;
  dist: number;
}

/** A ray of `reach` from the eye, swept as a sphere of `radius` against player boxes and props, and as a thin line against the world; nearest wins. */
export function hitscan(
  eye: Vec3,
  dir: Vec3,
  reach: number,
  radius: number,
  players: readonly Target[],
  props: readonly Target[],
  world: CollisionWorld,
): TraceHit | null {
  let best: TraceHit | null = null;
  // Players and props take the forgiving swept sphere; the world takes a thin ray, so a
  // ledge above the head or a wall beside the swing does not stop it.
  const consider = (kind: TraceHit['kind'], id: number, box: Aabb) => {
    const t = rayBox(eye, dir, reach, box, kind === 'world' ? 0 : radius);
    if (t >= 0 && (!best || t < best.dist)) best = { kind, id, dist: t };
  };
  for (const p of players) consider('player', p.id, p.box);
  for (const p of props) consider('prop', p.id, p.box);
  const end = {
    x: eye.x + dir.x * reach,
    y: eye.y + dir.y * reach,
    z: eye.z + dir.z * reach,
  };
  const region: Aabb = {
    minX: Math.min(eye.x, end.x),
    minY: Math.min(eye.y, end.y),
    minZ: Math.min(eye.z, end.z),
    maxX: Math.max(eye.x, end.x),
    maxY: Math.max(eye.y, end.y),
    maxZ: Math.max(eye.z, end.z),
  };
  for (const i of world.query(region, traceScratch)) consider('world', i, world.statics[i]);
  return best;
}

/** Crowbar: a ray of CROWBAR.reach from the eye, swept as a sphere of CROWBAR.radius against rewound player boxes and props, and as a thin line against the world; nearest wins. */
export function crowbarTrace(
  eye: Vec3,
  dir: Vec3,
  players: readonly Target[],
  props: readonly Target[],
  world: CollisionWorld,
): TraceHit | null {
  return hitscan(eye, dir, CROWBAR.reach, CROWBAR.radius, players, props, world);
}

/** 0 when it would add nothing. A normal battery never lowers armour the power battery took past its cap. */
export function pickupGain(kind: PickupKind, v: Vitals): number {
  if (kind === 'health')
    return Math.max(0, Math.min(PICKUPS.health.amount, VITALS.health - v.health));
  if (kind === 'power')
    return Math.max(0, Math.min(PICKUPS.power.amount, VITALS.powerMax - v.armour));
  return Math.max(0, Math.min(PICKUPS.armour.amount, VITALS.armourMax - v.armour));
}

/** Unit view direction; yaw 0 looks along -Z (north), positive yaw turns left (counter-clockwise seen from above), positive pitch looks up. */
export function viewDir(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
}

/** Farthest spawn from every living player among those with no one within MATCH.spawnClear; if none is clear, the farthest spawn anyway (spawn protection covers the overlap). */
export function pickSpawn(
  spawns: readonly { x: number; z: number }[],
  living: readonly Vec3[],
): number {
  let bestClear = -1;
  let bestClearD = -1;
  let bestAny = 0;
  let bestAnyD = -1;
  spawns.forEach((s, i) => {
    let near = Infinity;
    for (const p of living) near = Math.min(near, Math.hypot(p.x - s.x, p.z - s.z));
    if (near > bestAnyD) {
      bestAnyD = near;
      bestAny = i;
    }
    if (near > MATCH.spawnClear && near > bestClearD) {
      bestClearD = near;
      bestClear = i;
    }
  });
  return bestClear >= 0 ? bestClear : bestAny;
}
