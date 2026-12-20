// The shotgun, after HL1: a pump cycle timed in consumed inputs, a seeded
// pellet spread (the server and every client draw the same pellets from the
// shot's seed, as HL's shared_rand does), and the pellet traces with HL's
// multi-damage sum, so each victim takes one hit per shot. Pure, so the server
// and the client run the same code.

import type { CollisionWorld } from './collision.ts';
import { Buttons, SHOTGUN, type WeaponSlot } from './constants.ts';
import type { Vec3 } from './math.ts';
import { hitscan, type Target, type TraceHit } from './combat.ts';

export interface ShotgunState {
  /** Inputs before the gun may fire again. */
  readyIn: number;
}

export const SHOTGUN_IDLE: ShotgunState = { readyIn: 0 };

export type ShotgunFire = 'single' | 'double';

/** One consumed input of a living player: Alt fires the double blast (HL checks it first), Fire the single. A neutral input freezes the gun. */
export function shotgunInput(
  g: ShotgunState,
  buttons: number,
  weapon: WeaponSlot,
  neutral = false,
): { next: ShotgunState; fire: ShotgunFire | null } {
  if (neutral) return { next: g, fire: null };
  const readyIn = Math.max(0, g.readyIn - 1);
  if (weapon !== 3 || buttons & Buttons.Paused || readyIn > 0)
    return { next: readyIn === g.readyIn ? g : { readyIn }, fire: null };
  if (buttons & Buttons.Alt) return { next: { readyIn: SHOTGUN.doubleCycle }, fire: 'double' };
  if (buttons & Buttons.Fire) return { next: { readyIn: SHOTGUN.cycle }, fire: 'single' };
  return { next: readyIn === g.readyIn ? g : { readyIn }, fire: null };
}

/** A small deterministic generator (mulberry32) over a shot's seed. */
function rng(seed: number): () => number {
  let a = (seed * 0x9e3779b1 + 0x6d2b79f5) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The unit pellet directions of one shot: HL's FireBullets spread, forward plus (u1 + u2) × spread along the view's right and up, with u1, u2 uniform in [-0.5, 0.5]. */
export function shotgunPellets(
  yaw: number,
  pitch: number,
  fire: ShotgunFire,
  seed: number,
): Vec3[] {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const f = { x: -Math.sin(yaw) * cp, y: sp, z: -Math.cos(yaw) * cp };
  const r = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
  // up = right × forward
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const double = fire === 'double';
  const n = double ? SHOTGUN.doublePellets : SHOTGUN.pellets;
  const spread = double ? SHOTGUN.doubleSpread : SHOTGUN.spread;
  const next = rng(seed & 0xff);
  const out: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const x = (next() - 0.5 + (next() - 0.5)) * spread.x;
    const y = (next() - 0.5 + (next() - 0.5)) * spread.y;
    const d = {
      x: f.x + r.x * x + u.x * y,
      y: f.y + r.y * x + u.y * y,
      z: f.z + r.z * x + u.z * y,
    };
    const len = Math.hypot(d.x, d.y, d.z);
    out.push({ x: d.x / len, y: d.y / len, z: d.z / len });
  }
  return out;
}

export interface ShotgunTrace {
  pellets: { dir: Vec3; end: Vec3; hit: TraceHit | null }[];
  /** Summed per player, one entry each. */
  hits: { id: number; damage: number }[];
  /** Summed per prop, along the mean direction of the pellets that struck it. */
  propHits: { id: number; damage: number; dir: Vec3 }[];
}

/** Every pellet as a thin ray of SHOTGUN.range against player boxes (rewound on the server), props and the world. */
export function traceShotgun(t: {
  eye: Vec3;
  yaw: number;
  pitch: number;
  fire: ShotgunFire;
  seed: number;
  players: readonly Target[];
  props: readonly Target[];
  world: CollisionWorld;
}): ShotgunTrace {
  const out: ShotgunTrace = { pellets: [], hits: [], propHits: [] };
  const people = new Map<number, number>();
  const props = new Map<number, { damage: number; dir: Vec3 }>();
  for (const dir of shotgunPellets(t.yaw, t.pitch, t.fire, t.seed)) {
    const hit = hitscan(t.eye, dir, SHOTGUN.range, 0, t.players, t.props, t.world);
    const dist = hit ? hit.dist : SHOTGUN.range;
    out.pellets.push({
      dir,
      end: { x: t.eye.x + dir.x * dist, y: t.eye.y + dir.y * dist, z: t.eye.z + dir.z * dist },
      hit,
    });
    if (hit?.kind === 'player')
      people.set(hit.id, (people.get(hit.id) ?? 0) + SHOTGUN.pelletDamage);
    else if (hit?.kind === 'prop') {
      const p = props.get(hit.id) ?? { damage: 0, dir: { x: 0, y: 0, z: 0 } };
      p.damage += SHOTGUN.pelletDamage;
      p.dir = { x: p.dir.x + dir.x, y: p.dir.y + dir.y, z: p.dir.z + dir.z };
      props.set(hit.id, p);
    }
  }
  for (const [id, damage] of people) out.hits.push({ id, damage });
  for (const [id, p] of props) {
    const len = Math.hypot(p.dir.x, p.dir.y, p.dir.z) || 1;
    out.propHits.push({
      id,
      damage: p.damage,
      dir: { x: p.dir.x / len, y: p.dir.y / len, z: p.dir.z / len },
    });
  }
  return out;
}
