// The arena.v1 wire format (plan sections 3.7 to 3.9). Every message is one
// binary WebSocket frame; integers are little-endian.

import type { WeaponSlot } from './constants.ts';
import type { PlayerState } from './movement.ts';
import { todo } from './stub.ts';

export const Msg = {
  Hello: 0x01,
  Input: 0x02,
  Respawn: 0x03,
  Quick: 0x04,
  Pong: 0x05,
  Welcome: 0x81,
  Snapshot: 0x82,
  Presence: 0x83,
  Scoreboard: 0x84,
  Notice: 0x85,
  Ping: 0x86,
} as const;

/** WebSocket close codes the arena uses (plan section 3.10). */
export const Close = {
  Restart: 1012,
  Protocol: 4000,
  NoSession: 4001,
  Replaced: 4002,
  Mismatch: 4003,
  Idle: 4004,
  Rate: 4005,
  Banned: 4006,
  TooNew: 4007,
  Full: 4008,
  AdminOnly: 4009,
} as const;

export type ClientMsg =
  | { type: 'hello'; minor: number; mapHash: number; flags: number }
  | InputMsg
  | { type: 'respawn' }
  | { type: 'quick'; index: number }
  | { type: 'pong'; nonce: number };

export interface InputMsg {
  type: 'input';
  seq: number;
  viewTick: number;
  /** 0 to 255, in 1/256 tick. */
  viewFrac: number;
  buttons: number;
  yaw: number;
  pitch: number;
  /** -127 to 127 on the wire; MoveCmd.forward is this / 127. */
  forward: number;
  side: number;
  weapon: WeaponSlot;
}

export type ServerMsg =
  | WelcomeMsg
  | SnapshotMsg
  | PresenceMsg
  | ScoreboardMsg
  | NoticeMsg
  | { type: 'ping'; nonce: number };

export interface WelcomeMsg {
  type: 'welcome';
  you: number;
  tickRate: number;
  snapshotEvery: number;
  tick: number;
  maxPlayers: number;
  mapHash: number;
}

export interface SelfState {
  state: PlayerState;
  alive: boolean;
  protected: boolean;
  synth: boolean;
  health: number;
  armour: number;
  weapon: WeaponSlot;
  held: number | null;
  /** Low 16 bits of the tick at which the next attack is allowed. */
  attackReadyTick: number;
}

export interface PlayerView {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** 0 to 1. */
  duck: number;
  alive: boolean;
  protected: boolean;
  onGround: boolean;
  weapon: WeaponSlot;
  holding: boolean;
}

export interface PropView {
  id: number;
  x: number;
  y: number;
  z: number;
  /** [x, y, z, w] */
  q: [number, number, number, number];
}

export type KillWeapon = 'crowbar' | 'prop' | 'fall' | 'world';

export type GameEvent =
  | { kind: 'swing'; tick: number; player: number; result: 'miss' | 'player' | 'prop' | 'world' }
  | {
      kind: 'hit';
      tick: number;
      attacker: number;
      victim: number;
      amount: number;
      fromYaw: number;
      weapon: KillWeapon;
    }
  | {
      kind: 'kill';
      tick: number;
      killer: number | null;
      victim: number;
      weapon: KillWeapon;
      suicide: boolean;
      fragDelta: number;
    }
  | { kind: 'spawn'; tick: number; player: number; yaw: number }
  | { kind: 'pickup'; tick: number; player: number; pickup: number; amount: number }
  | { kind: 'grab' | 'drop'; tick: number; player: number; prop: number }
  | { kind: 'punt'; tick: number; player: number; prop: number; launched: boolean; speed: number }
  | { kind: 'dry'; tick: number; player: number }
  | {
      kind: 'impact';
      tick: number;
      prop: number;
      surface: 'metal' | 'wood' | 'stone' | 'flesh';
      speed: number;
    }
  | { kind: 'land'; tick: number; player: number; damage: number }
  | { kind: 'quick'; tick: number; player: number; index: number };

export interface SnapshotMsg {
  type: 'snapshot';
  tick: number;
  ackSeq: number;
  full: boolean;
  self: SelfState;
  /** Bit i = pickup i available. */
  pickups: number;
  players: PlayerView[];
  props: PropView[];
  events: GameEvent[];
}

export interface PresenceMsg {
  type: 'presence';
  id: number;
  joined: boolean;
  githubId?: number;
  login?: string;
  /** 0 to 5, from a hash of the login. */
  hair?: number;
}

export interface ScoreRow {
  id: number;
  frags: number;
  deaths: number;
  ping: number;
}

export interface ScoreboardMsg {
  type: 'scoreboard';
  rows: ScoreRow[];
}

export interface NoticeMsg {
  type: 'notice';
  code: 'restarting';
  seconds: number;
}

export class ProtocolError extends Error {}

export class Writer {
  constructor(capacity: number) {
    todo('Writer', capacity);
  }
  u8(v: number): void {
    todo('Writer.u8', v);
  }
  i8(v: number): void {
    todo('Writer.i8', v);
  }
  u16(v: number): void {
    todo('Writer.u16', v);
  }
  i16(v: number): void {
    todo('Writer.i16', v);
  }
  u32(v: number): void {
    todo('Writer.u32', v);
  }
  f32(v: number): void {
    todo('Writer.f32', v);
  }
  bytes(b: Uint8Array): void {
    todo('Writer.bytes', b);
  }
  finish(): Uint8Array {
    return todo('Writer.finish');
  }
  reset(): void {
    todo('Writer.reset');
  }
}

export class Reader {
  constructor(buf: ArrayBuffer | Uint8Array) {
    todo('Reader', buf);
  }
  u8(): number {
    return todo('Reader.u8');
  }
  i8(): number {
    return todo('Reader.i8');
  }
  u16(): number {
    return todo('Reader.u16');
  }
  i16(): number {
    return todo('Reader.i16');
  }
  u32(): number {
    return todo('Reader.u32');
  }
  f32(): number {
    return todo('Reader.f32');
  }
  bytes(n: number): Uint8Array {
    return todo('Reader.bytes', n);
  }
  /** Throws if bytes remain. */
  end(): void {
    todo('Reader.end');
  }
}

export function encodeClient(msg: ClientMsg): Uint8Array {
  return todo('encodeClient', msg);
}

/** Strict: exact length per type, enums and ranges checked, no trailing bytes; throws ProtocolError. */
export function decodeClient(buf: ArrayBuffer | Uint8Array): ClientMsg {
  return todo('decodeClient', buf);
}

export function encodeServer(msg: ServerMsg, w?: Writer): Uint8Array {
  return todo('encodeServer', msg, w);
}

export function decodeServer(buf: ArrayBuffer | Uint8Array): ServerMsg {
  return todo('decodeServer', buf);
}

/** The snapshot body shared by the room, and the per-client patch (self block, ackSeq). */
export function encodeSnapshotShared(
  msg: Omit<SnapshotMsg, 'self' | 'ackSeq'>,
  w: Writer,
): Uint8Array {
  return todo('encodeSnapshotShared', msg, w);
}

export function patchSnapshot(
  shared: Uint8Array,
  ackSeq: number,
  self: SelfState,
  out: Uint8Array,
): Uint8Array {
  return todo('patchSnapshot', shared, ackSeq, self, out);
}

/** Metres to i16 in 1/64 m (±512 m). */
export const quantPos = (m: number): number => todo('quantPos', m);
export const dequantPos = (q: number): number => todo('dequantPos', q);
/** Radians to u16 over a full turn. */
export const quantYaw = (rad: number): number => todo('quantYaw', rad);
export const dequantYaw = (q: number): number => todo('dequantYaw', q);
/** Radians to i16 over ±π/2. */
export const quantPitch = (rad: number): number => todo('quantPitch', rad);
export const dequantPitch = (q: number): number => todo('dequantPitch', q);

/** Smallest-three quaternion in 32 bits: 2 bits for the largest component's index, then three 10-bit values over ±1/√2. */
export function packQuat(q: readonly [number, number, number, number]): number {
  return todo('packQuat', q);
}

export function unpackQuat(v: number, out: [number, number, number, number]): void {
  todo('unpackQuat', v, out);
}
