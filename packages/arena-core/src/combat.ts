// Damage, armour, pickups, aiming and spawn choice (plan section 3.4).

import type { Aabb, CollisionWorld } from './collision.ts';
import type { Vec3 } from './math.ts';
import { todo } from './stub.ts';

export type DamageKind = 'crowbar' | 'prop' | 'fall' | 'world';

export interface Vitals {
  health: number;
  armour: number;
}

/** The split: with armour (and not a fall), 20 % to health, 80 % absorbed at 0.5 armour per point; integers. */
export function applyDamage(
  v: Vitals,
  amount: number,
  kind: DamageKind,
): { vitals: Vitals; healthLost: number; armourLost: number } {
  return todo('applyDamage', v, amount, kind);
}

/** 0 below 14.7 m/s, linear 8.87 per m/s, 100 at 26.0. */
export function fallDamage(landingSpeed: number): number {
  return todo('fallDamage', landingSpeed);
}

/** v_eq = v·sqrt(m/80); clamp(round(5(v_eq−3)), 0, 80); 0 under 2 kg; at most 5 under 5 kg. */
export function impactDamage(mass: number, relSpeed: number): number {
  return todo('impactDamage', mass, relSpeed);
}

/** min(0.5·m·v/80, 6) m/s. */
export function knockback(mass: number, relSpeed: number): number {
  return todo('knockback', mass, relSpeed);
}

/** clamp(16·sqrt(15/m), 7, 20) m/s, × 1.25 if held. */
export function launchSpeed(mass: number, held: boolean): number {
  return todo('launchSpeed', mass, held);
}

export function inCone(
  eye: Vec3,
  dir: Vec3,
  target: Vec3,
  range: number,
  coneDeg: number,
): boolean {
  return todo('inCone', eye, dir, target, range, coneDeg);
}

export interface Target {
  id: number;
  box: Aabb;
}

/** Crowbar: a ray of CROWBAR.reach from the eye, as a sphere of CROWBAR.radius, against rewound player boxes, props and the world; nearest wins. */
export function crowbarTrace(
  eye: Vec3,
  dir: Vec3,
  players: readonly Target[],
  props: readonly Target[],
  world: CollisionWorld,
): { kind: 'player' | 'prop' | 'world'; id: number; dist: number } | null {
  return todo('crowbarTrace', eye, dir, players, props, world);
}

/** 0 when it would add nothing. */
export function pickupGain(kind: 'health' | 'armour', v: Vitals): number {
  return todo('pickupGain', kind, v);
}

/** Unit view direction; yaw 0 looks along -Z (north), positive yaw turns left (counter-clockwise seen from above), positive pitch looks up. */
export function viewDir(yaw: number, pitch: number): Vec3 {
  return todo('viewDir', yaw, pitch);
}

/** Farthest spawn from every living player among those with no one within MATCH.spawnClear; if none is clear, the farthest spawn anyway (spawn protection covers the overlap). */
export function pickSpawn(
  spawns: readonly { x: number; z: number }[],
  living: readonly Vec3[],
): number {
  return todo('pickSpawn', spawns, living);
}
