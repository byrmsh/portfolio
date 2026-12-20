// Shared helpers for the arena-core tests (not exported from the package).
import { buildCollisionWorld, type Aabb, type CollisionWorld } from './collision.ts';
import { stepPlayer, type MoveCmd, type PlayerState, type StepResult } from './movement.ts';

export const box = (
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): Aabb => ({
  minX,
  minY,
  minZ,
  maxX,
  maxY,
  maxZ,
});

export const BIG: Aabb = box(-200, 0, -200, 200, 40, 200);

export function openWorld(statics: Aabb[] = []): CollisionWorld {
  return buildCollisionWorld({ statics, bounds: BIG });
}

export const cmd = (o: Partial<MoveCmd> = {}): MoveCmd => ({
  forward: 0,
  side: 0,
  yaw: 0,
  buttons: 0,
  speedFactor: 1,
  ...o,
});

export const standing = (o: Partial<PlayerState> = {}): PlayerState => ({
  x: 0,
  y: 0.001,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  onGround: true,
  ducked: false,
  duckTicks: 0,
  crouchTicks: 0,
  jumpHeld: false,
  ...o,
});

export function run(
  s: PlayerState,
  c: MoveCmd | ((i: number, s: PlayerState) => MoveCmd),
  n: number,
  world: CollisionWorld,
  dynamic: readonly Aabb[] = [],
  each?: (r: StepResult, i: number) => void,
): PlayerState {
  let st = s;
  for (let i = 0; i < n; i++) {
    const r = stepPlayer(st, typeof c === 'function' ? c(i, st) : c, world, dynamic);
    each?.(r, i);
    st = r.state;
  }
  return st;
}

export const hspeed = (s: PlayerState) => Math.hypot(s.vx, s.vz);

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
