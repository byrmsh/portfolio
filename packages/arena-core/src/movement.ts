// GoldSrc-feel player movement in metres (plan section 3.3, client research 2.2).

import type { Aabb, CollisionWorld } from './collision.ts';
import { todo } from './stub.ts';

/** Position is the centre of the feet. */
export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
  ducked: boolean;
  duckTicks: number;
  jumpHeld: boolean;
}

export interface MoveCmd {
  /** -1 to 1 (i8 / 127). */
  forward: number;
  /** -1 to 1, + is right. */
  side: number;
  /** Radians, already quantised with dequantYaw(quantYaw(v)). */
  yaw: number;
  /** Buttons bits. */
  buttons: number;
  /** 1, or MOVE.heavyPropSpeedFactor. */
  speedFactor: number;
}

export interface StepResult {
  state: PlayerState;
  /** Downward m/s on the tick it landed, else 0. */
  landingSpeed: number;
  /** The sweep hit a prop box this step (prediction metrics skip these ticks). */
  touchedDynamic: boolean;
}

/** One 1/30 s step: duck, friction, accelerate or air-accelerate, half gravity, slide-move with step-up, half gravity, ground probe. Pure. */
export function stepPlayer(
  s: PlayerState,
  cmd: MoveCmd,
  world: CollisionWorld,
  dynamic: readonly Aabb[],
): StepResult {
  return todo('stepPlayer', s, cmd, world, dynamic);
}

export function playerBox(s: PlayerState): Aabb {
  return todo('playerBox', s);
}

/** Eye height above the feet, eased from duckTicks. */
export function eyeHeight(s: PlayerState): number {
  return todo('eyeHeight', s);
}

/** Rounds every number field with Math.fround; the server stores state this way so a client replay from float32 snapshot data starts from the same bits. */
export function roundState(s: PlayerState): PlayerState {
  return todo('roundState', s);
}

export function spawnState(x: number, z: number, groundY: number): PlayerState {
  return todo('spawnState', x, z, groundY);
}
