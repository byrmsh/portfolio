// The arena.v1 wire format (plan sections 3.7 to 3.9). Every message is one
// binary WebSocket frame; integers are little-endian.

import type { WeaponSlot } from './constants.ts';
import type { PlayerState } from './movement.ts';
import type { GaussState } from './gauss.ts';
import { BOMB_NAMES, type BombAmmo, type BombKind, type BombName } from './bombs.ts';
import { BUTTONS_MASK } from './constants.ts';
import { clamp } from './math.ts';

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
  /** The bomb kind slot 4 throws (0 when absent); on the wire in bits 4 and 5 of the weapon byte. */
  bomb?: BombKind;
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
  /** The gauss gun's charge state, so the predictor replays it exactly. */
  gauss: GaussState;
  /** The server changed this player's velocity from outside their own inputs (a beam, a blast, a prop) since the last snapshot. */
  pushed: boolean;
  /** Low 16 bits of the tick at which the next attack is allowed. */
  attackReadyTick: number;
  /** Bombs carried, and the pin: hold is inputs it has been out (0 none, capped at 63 on the wire). */
  bombs: { ammo: BombAmmo; hold: number; pinned: BombKind };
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
  /** Charging the gauss gun. */
  charging: boolean;
}

export interface PropView {
  id: number;
  x: number;
  y: number;
  z: number;
  /** [x, y, z, w] */
  q: [number, number, number, number];
}

/** A bomb in the room: live (flying or at rest) or, for smoke, a cloud `age` ticks after it popped. */
export interface BombView {
  id: number;
  kind: BombKind;
  smoking: boolean;
  x: number;
  y: number;
  z: number;
  /** Ticks since the pop, in steps of 4 (0 while live). */
  age: number;
}

export type KillWeapon = 'crowbar' | 'prop' | 'fall' | 'world' | 'gauss' | 'shotgun' | 'grenade';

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
  | {
      kind: 'beam';
      tick: number;
      player: number;
      charged: boolean;
      /** Rounded, 0 to 200. */
      damage: number;
      /** The eye the beam left from, and its aim. */
      x: number;
      y: number;
      z: number;
      yaw: number;
      pitch: number;
    }
  | { kind: 'overcharge'; tick: number; player: number }
  | {
      kind: 'shotgun';
      tick: number;
      player: number;
      double: boolean;
      /** The pellet seed (the firing input's seq, low 8 bits): shotgunPellets redraws the spread from it. */
      seed: number;
      /** The eye the pellets left from, and its aim. */
      x: number;
      y: number;
      z: number;
      yaw: number;
      pitch: number;
    }
  | {
      kind: 'impact';
      tick: number;
      prop: number;
      surface: 'metal' | 'wood' | 'stone' | 'flesh';
      speed: number;
    }
  | { kind: 'land'; tick: number; player: number; damage: number }
  | { kind: 'throw'; tick: number; player: number; bomb: BombName; lob: boolean }
  | { kind: 'bounce'; tick: number; id: number; speed: number }
  | {
      kind: 'detonate';
      tick: number;
      /** The thrower. */
      player: number;
      id: number;
      bomb: BombName;
      x: number;
      y: number;
      z: number;
    }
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
  /** Every live bomb and smoke cloud. */
  bombs: BombView[];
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

/** A growable little-endian byte writer. finish() returns a view that is valid until the next reset. */
export class Writer {
  private buf: Uint8Array;
  private view: DataView;
  private n = 0;
  constructor(capacity: number) {
    this.buf = new Uint8Array(Math.max(16, capacity));
    this.view = new DataView(this.buf.buffer);
  }
  private room(k: number): void {
    if (this.n + k <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.n + k));
    next.set(this.buf.subarray(0, this.n));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }
  get length(): number {
    return this.n;
  }
  u8(v: number): void {
    this.room(1);
    this.view.setUint8(this.n, v);
    this.n += 1;
  }
  i8(v: number): void {
    this.room(1);
    this.view.setInt8(this.n, v);
    this.n += 1;
  }
  u16(v: number): void {
    this.room(2);
    this.view.setUint16(this.n, v, true);
    this.n += 2;
  }
  i16(v: number): void {
    this.room(2);
    this.view.setInt16(this.n, v, true);
    this.n += 2;
  }
  u32(v: number): void {
    this.room(4);
    this.view.setUint32(this.n, v >>> 0, true);
    this.n += 4;
  }
  f32(v: number): void {
    this.room(4);
    this.view.setFloat32(this.n, v, true);
    this.n += 4;
  }
  bytes(b: Uint8Array): void {
    this.room(b.length);
    this.buf.set(b, this.n);
    this.n += b.length;
  }
  finish(): Uint8Array {
    return this.buf.subarray(0, this.n);
  }
  reset(): void {
    this.n = 0;
  }
}

/** A bounds-checked little-endian reader; every overrun throws ProtocolError. */
export class Reader {
  private readonly view: DataView;
  private readonly bytesView: Uint8Array;
  private n = 0;
  constructor(buf: ArrayBuffer | Uint8Array) {
    this.bytesView = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    this.view = new DataView(
      this.bytesView.buffer,
      this.bytesView.byteOffset,
      this.bytesView.byteLength,
    );
  }
  get remaining(): number {
    return this.bytesView.length - this.n;
  }
  private take(k: number): number {
    if (this.n + k > this.bytesView.length) throw new ProtocolError('truncated message');
    const at = this.n;
    this.n += k;
    return at;
  }
  u8(): number {
    return this.view.getUint8(this.take(1));
  }
  i8(): number {
    return this.view.getInt8(this.take(1));
  }
  u16(): number {
    return this.view.getUint16(this.take(2), true);
  }
  i16(): number {
    return this.view.getInt16(this.take(2), true);
  }
  u32(): number {
    return this.view.getUint32(this.take(4), true);
  }
  f32(): number {
    return this.view.getFloat32(this.take(4), true);
  }
  bytes(n: number): Uint8Array {
    const at = this.take(n);
    return this.bytesView.subarray(at, at + n);
  }
  /** Throws if bytes remain. */
  end(): void {
    if (this.n !== this.bytesView.length) throw new ProtocolError('trailing bytes');
  }
}

const TAU = 2 * Math.PI;

/** Metres to i16 in 1/64 m (±512 m). */
export const quantPos = (m: number): number => clamp(Math.round(m * 64), -32768, 32767);
export const dequantPos = (q: number): number => q / 64;
/** Radians to u16 over a full turn. */
export const quantYaw = (rad: number): number => {
  const turns = rad / TAU - Math.floor(rad / TAU);
  return Math.round(turns * 65536) & 0xffff;
};
/** Radians in [0, 2π). */
export const dequantYaw = (q: number): number => (q * TAU) / 65536;
/** Radians to i16 over ±π/2. */
export const quantPitch = (rad: number): number =>
  clamp(Math.round((rad / (Math.PI / 2)) * 32767), -32767, 32767);
export const dequantPitch = (q: number): number =>
  (clamp(q, -32767, 32767) / 32767) * (Math.PI / 2);

const QSCALE = Math.SQRT1_2;

/** Smallest-three quaternion in 32 bits: 2 bits for the largest component's index, then three 10-bit values over ±1/√2. */
export function packQuat(q: readonly [number, number, number, number]): number {
  let big = 0;
  for (let i = 1; i < 4; i++) if (Math.abs(q[i]) > Math.abs(q[big])) big = i;
  const sign = q[big] < 0 ? -1 : 1;
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  let v = big;
  for (let i = 0; i < 4; i++) {
    if (i === big) continue;
    const c = clamp((sign * q[i]) / len / QSCALE, -1, 1);
    v = v * 1024 + Math.round(((c + 1) / 2) * 1023);
  }
  return v >>> 0;
}

export function unpackQuat(v: number, out: [number, number, number, number]): void {
  const big = v >>> 30;
  let shift = 20;
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    if (i === big) continue;
    const c = (((v >>> shift) & 1023) / 1023) * 2 - 1;
    out[i] = c * QSCALE;
    sum += out[i] * out[i];
    shift -= 10;
  }
  out[big] = Math.sqrt(Math.max(0, 1 - sum));
}

const RESULTS = ['miss', 'player', 'prop', 'world'] as const;
const WEAPONS = ['crowbar', 'prop', 'fall', 'world', 'gauss', 'shotgun', 'grenade'] as const;
const SURFACES = ['metal', 'wood', 'stone', 'flesh'] as const;
/** Event kind codes on the wire. */
export const EventCode = {
  swing: 1,
  hit: 2,
  kill: 3,
  spawn: 4,
  pickup: 5,
  beam: 6,
  overcharge: 7,
  impact: 10,
  land: 11,
  quick: 12,
  shotgun: 13,
  throw: 20,
  bounce: 21,
  detonate: 22,
} as const;
/** Player byte meaning "nobody" (a world or fall kill). */
export const NO_PLAYER = 255;

const isWeaponSlot = (w: number): w is WeaponSlot => w >= 1 && w <= 4;
const u8c = (v: number) => clamp(Math.round(v), 0, 255);
const pick = <T>(list: readonly T[], i: number, what: string): T => {
  if (i < 0 || i >= list.length) throw new ProtocolError(`bad ${what}`);
  return list[i];
};

export function encodeClient(msg: ClientMsg): Uint8Array {
  const w = new Writer(17);
  switch (msg.type) {
    case 'hello':
      w.u8(Msg.Hello);
      w.u8(msg.minor);
      w.u32(msg.mapHash);
      w.u8(msg.flags);
      break;
    case 'input':
      w.u8(Msg.Input);
      w.u16(msg.seq & 0xffff);
      w.u32(msg.viewTick);
      w.u8(u8c(msg.viewFrac));
      w.u16(msg.buttons);
      w.u16(quantYaw(msg.yaw));
      w.i16(quantPitch(msg.pitch));
      w.i8(clamp(Math.round(msg.forward), -127, 127));
      w.i8(clamp(Math.round(msg.side), -127, 127));
      w.u8(msg.weapon | ((msg.bomb ?? 0) << 4));
      break;
    case 'respawn':
      w.u8(Msg.Respawn);
      break;
    case 'quick':
      w.u8(Msg.Quick);
      w.u8(msg.index);
      break;
    case 'pong':
      w.u8(Msg.Pong);
      w.u16(msg.nonce);
      break;
  }
  return w.finish().slice();
}

const CLIENT_SIZE: Record<number, number> = {
  [Msg.Hello]: 7,
  [Msg.Input]: 17,
  [Msg.Respawn]: 1,
  [Msg.Quick]: 2,
  [Msg.Pong]: 3,
};

/** Strict: exact length per type, enums and ranges checked, no trailing bytes; throws ProtocolError. */
export function decodeClient(buf: ArrayBuffer | Uint8Array): ClientMsg {
  const r = new Reader(buf);
  if (r.remaining === 0) throw new ProtocolError('empty message');
  const type = r.u8();
  const size = CLIENT_SIZE[type];
  if (size === undefined) throw new ProtocolError(`unknown type ${type}`);
  if (r.remaining !== size - 1) throw new ProtocolError(`bad length for type ${type}`);
  let msg: ClientMsg;
  switch (type) {
    case Msg.Hello: {
      const minor = r.u8();
      const mapHash = r.u32();
      const flags = r.u8();
      if (flags & ~1) throw new ProtocolError('unknown hello flags');
      msg = { type: 'hello', minor, mapHash, flags };
      break;
    }
    case Msg.Input: {
      const seq = r.u16();
      const viewTick = r.u32();
      const viewFrac = r.u8();
      const buttons = r.u16();
      if (buttons & ~BUTTONS_MASK) throw new ProtocolError('unknown buttons');
      const yaw = dequantYaw(r.u16());
      const pitch = dequantPitch(r.i16());
      const forward = Math.max(-127, r.i8());
      const side = Math.max(-127, r.i8());
      const wb = r.u8();
      const weapon = wb & 15;
      const bomb = wb >> 4;
      if (!isWeaponSlot(weapon)) throw new ProtocolError('bad weapon');
      if (bomb > 2) throw new ProtocolError('bad bomb kind');
      msg = {
        type: 'input',
        seq,
        viewTick,
        viewFrac,
        buttons,
        yaw,
        pitch,
        forward,
        side,
        weapon,
        bomb: bomb as BombKind,
      };
      break;
    }
    case Msg.Respawn:
      msg = { type: 'respawn' };
      break;
    case Msg.Quick: {
      const index = r.u8();
      if (index > 4) throw new ProtocolError('bad quick index');
      msg = { type: 'quick', index };
      break;
    }
    default:
      msg = { type: 'pong', nonce: r.u16() };
  }
  r.end();
  return msg;
}

function writeEvent(w: Writer, e: GameEvent): void {
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  switch (e.kind) {
    case 'swing':
      a = e.player;
      b = RESULTS.indexOf(e.result);
      break;
    case 'hit':
      a = e.attacker;
      b = e.victim;
      c = u8c(e.amount);
      d = (WEAPONS.indexOf(e.weapon) << 13) | (quantYaw(e.fromYaw) >>> 3);
      break;
    case 'kill':
      a = e.killer ?? NO_PLAYER;
      b = e.victim;
      c = WEAPONS.indexOf(e.weapon);
      d = (clamp(e.fragDelta, -128, 127) & 0xff) | (e.suicide ? 0x100 : 0);
      break;
    case 'spawn':
      a = e.player;
      d = quantYaw(e.yaw);
      break;
    case 'pickup':
      a = e.player;
      b = e.pickup;
      c = u8c(e.amount);
      break;
    case 'beam':
      a = e.player;
      b = e.charged ? 1 : 0;
      c = u8c(e.damage);
      d = quantYaw(e.yaw);
      break;
    case 'overcharge':
      a = e.player;
      break;
    case 'shotgun':
      a = e.player;
      b = e.double ? 1 : 0;
      c = e.seed & 0xff;
      d = quantYaw(e.yaw);
      break;
    case 'impact':
      a = e.prop;
      b = SURFACES.indexOf(e.surface);
      c = u8c(e.speed * 10);
      break;
    case 'land':
      a = e.player;
      c = u8c(e.damage);
      break;
    case 'quick':
      a = e.player;
      b = e.index;
      break;
    case 'throw':
      a = e.player;
      b = BOMB_NAMES.indexOf(e.bomb);
      c = e.lob ? 1 : 0;
      break;
    case 'bounce':
      a = e.id;
      c = u8c(e.speed * 10);
      break;
    case 'detonate':
      a = e.player;
      b = BOMB_NAMES.indexOf(e.bomb);
      c = e.id;
      break;
  }
  w.u8(EventCode[e.kind]);
  w.u32(e.tick);
  w.u8(a);
  w.u8(b);
  w.u8(c);
  w.u16(d);
  if (e.kind === 'beam' || e.kind === 'shotgun') {
    w.i16(quantPos(e.x));
    w.i16(quantPos(e.y));
    w.i16(quantPos(e.z));
    w.i16(quantPitch(e.pitch));
  }
  if (e.kind === 'detonate') {
    w.i16(quantPos(e.x));
    w.i16(quantPos(e.y));
    w.i16(quantPos(e.z));
  }
}

function readEvent(r: Reader): GameEvent {
  const code = r.u8();
  const tick = r.u32();
  const a = r.u8();
  const b = r.u8();
  const c = r.u8();
  const d = r.u16();
  switch (code) {
    case EventCode.swing:
      return { kind: 'swing', tick, player: a, result: pick(RESULTS, b, 'swing result') };
    case EventCode.hit:
      return {
        kind: 'hit',
        tick,
        attacker: a,
        victim: b,
        amount: c,
        fromYaw: dequantYaw((d & 0x1fff) << 3),
        weapon: pick(WEAPONS, d >>> 13, 'hit weapon'),
      };
    case EventCode.kill:
      return {
        kind: 'kill',
        tick,
        killer: a === NO_PLAYER ? null : a,
        victim: b,
        weapon: pick(WEAPONS, c, 'kill weapon'),
        suicide: (d & 0x100) !== 0,
        fragDelta: ((d & 0xff) << 24) >> 24,
      };
    case EventCode.spawn:
      return { kind: 'spawn', tick, player: a, yaw: dequantYaw(d) };
    case EventCode.pickup:
      return { kind: 'pickup', tick, player: a, pickup: b, amount: c };
    case EventCode.beam: {
      const x = dequantPos(r.i16());
      const y = dequantPos(r.i16());
      const z = dequantPos(r.i16());
      const pitch = dequantPitch(r.i16());
      return {
        kind: 'beam',
        tick,
        player: a,
        charged: (b & 1) !== 0,
        damage: c,
        x,
        y,
        z,
        yaw: dequantYaw(d),
        pitch,
      };
    }
    case EventCode.overcharge:
      return { kind: 'overcharge', tick, player: a };
    case EventCode.shotgun: {
      const x = dequantPos(r.i16());
      const y = dequantPos(r.i16());
      const z = dequantPos(r.i16());
      const pitch = dequantPitch(r.i16());
      return {
        kind: 'shotgun',
        tick,
        player: a,
        double: (b & 1) !== 0,
        seed: c,
        x,
        y,
        z,
        yaw: dequantYaw(d),
        pitch,
      };
    }
    case EventCode.impact:
      return {
        kind: 'impact',
        tick,
        prop: a,
        surface: pick(SURFACES, b, 'surface'),
        speed: c / 10,
      };
    case EventCode.land:
      return { kind: 'land', tick, player: a, damage: c };
    case EventCode.quick:
      return { kind: 'quick', tick, player: a, index: b };
    case EventCode.throw:
      return { kind: 'throw', tick, player: a, bomb: pick(BOMB_NAMES, b, 'bomb'), lob: c !== 0 };
    case EventCode.bounce:
      return { kind: 'bounce', tick, id: a, speed: c / 10 };
    case EventCode.detonate: {
      const bomb = pick(BOMB_NAMES, b, 'bomb');
      const x = dequantPos(r.i16());
      const y = dequantPos(r.i16());
      const z = dequantPos(r.i16());
      return { kind: 'detonate', tick, player: a, id: c, bomb, x, y, z };
    }
    default:
      throw new ProtocolError(`unknown event ${code}`);
  }
}

/** Byte offsets inside an encoded snapshot. */
export const SNAPSHOT_ACK_AT = 5;
export const SNAPSHOT_SELF_AT = 8;
export const SNAPSHOT_SELF_BYTES = 44;

function writeSelf(view: DataView, at: number, s: SelfState): void {
  const st = s.state;
  const f = [st.x, st.y, st.z, st.vx, st.vy, st.vz];
  for (let i = 0; i < 6; i++) view.setFloat32(at + i * 4, f[i], true);
  const flags =
    (s.alive ? 1 : 0) |
    (st.onGround ? 2 : 0) |
    (st.ducked ? 4 : 0) |
    (st.jumpHeld ? 8 : 0) |
    (s.protected ? 16 : 0) |
    (s.pushed ? 32 : 0) |
    (s.synth ? 64 : 0);
  view.setUint8(at + 24, flags);
  view.setUint8(at + 25, u8c(st.duckTicks));
  view.setUint8(at + 26, u8c(s.health));
  view.setUint8(at + 27, u8c(s.armour));
  view.setUint8(at + 28, s.weapon);
  view.setUint8(at + 29, s.gauss.phase);
  view.setUint16(at + 30, s.attackReadyTick & 0xffff, true);
  view.setUint16(at + 32, clamp(s.gauss.charge, 0, 0xffff), true);
  view.setUint8(at + 34, u8c(s.gauss.readyIn));
  view.setUint8(at + 35, u8c(st.crouchTicks));
  const b = s.bombs;
  view.setUint8(at + 36, u8c(b.ammo[0]));
  view.setUint8(at + 37, u8c(b.ammo[1]));
  view.setUint8(at + 38, u8c(b.ammo[2]));
  view.setUint8(at + 39, (b.pinned & 3) | (Math.min(63, Math.max(0, b.hold)) << 2));
  view.setUint8(at + 40, u8c(s.gauss.ammo));
  view.setUint8(at + 41, u8c(s.gauss.regenIn));
  // Bytes 42 and 43 are spare, keeping the block a whole number of u32s.
}

function readSelf(r: Reader): SelfState {
  const x = r.f32();
  const y = r.f32();
  const z = r.f32();
  const vx = r.f32();
  const vy = r.f32();
  const vz = r.f32();
  const flags = r.u8();
  const duckTicks = r.u8();
  const health = r.u8();
  const armour = r.u8();
  const weapon = r.u8();
  if (!isWeaponSlot(weapon)) throw new ProtocolError('bad weapon');
  const phase = r.u8();
  if (phase > 2) throw new ProtocolError('bad gauss phase');
  const attackReadyTick = r.u16();
  const charge = r.u16();
  const readyIn = r.u8();
  const crouchTicks = r.u8();
  const ammo: BombAmmo = [r.u8(), r.u8(), r.u8()];
  const pin = r.u8();
  if ((pin & 3) > 2) throw new ProtocolError('bad bomb kind');
  const gaussAmmo = r.u8();
  const regenIn = r.u8();
  r.u16();
  return {
    state: {
      x,
      y,
      z,
      vx,
      vy,
      vz,
      onGround: (flags & 2) !== 0,
      ducked: (flags & 4) !== 0,
      duckTicks,
      crouchTicks,
      jumpHeld: (flags & 8) !== 0,
    },
    alive: (flags & 1) !== 0,
    protected: (flags & 16) !== 0,
    synth: (flags & 64) !== 0,
    health,
    armour,
    weapon: weapon as WeaponSlot,
    gauss: { phase: phase as 0 | 1 | 2, charge, readyIn, ammo: gaussAmmo, regenIn },
    pushed: (flags & 32) !== 0,
    attackReadyTick,
    bombs: { ammo, hold: pin >> 2, pinned: (pin & 3) as BombKind },
  };
}

/** The snapshot body shared by the room: header with ackSeq 0 and a zeroed self block, then pickups, players (every player, the client skips its own id), props and events. Returns a view into w. */
export function encodeSnapshotShared(
  msg: Omit<SnapshotMsg, 'self' | 'ackSeq'>,
  w: Writer,
): Uint8Array {
  w.reset();
  w.u8(Msg.Snapshot);
  w.u32(msg.tick);
  w.u16(0);
  w.u8(msg.full ? 1 : 0);
  for (let i = 0; i < SNAPSHOT_SELF_BYTES / 4; i++) w.u32(0);
  w.u16(msg.pickups & 0xffff);
  w.u8(msg.players.length);
  for (const p of msg.players) {
    w.u8(p.id);
    w.i16(quantPos(p.x));
    w.i16(quantPos(p.y));
    w.i16(quantPos(p.z));
    w.u16(quantYaw(p.yaw));
    w.i16(quantPitch(p.pitch));
    w.u8(u8c(p.duck * 255));
    w.u8(
      (p.alive ? 1 : 0) |
        (p.protected ? 2 : 0) |
        (p.onGround ? 4 : 0) |
        (p.charging ? 16 : 0) |
        ((p.weapon - 1) << 5),
    );
  }
  w.u8(msg.props.length);
  for (const p of msg.props) {
    w.u8(p.id);
    w.i16(quantPos(p.x));
    w.i16(quantPos(p.y));
    w.i16(quantPos(p.z));
    w.u32(packQuat(p.q));
  }
  w.u8(msg.bombs.length);
  for (const b of msg.bombs) {
    w.u8(b.id);
    w.u8(b.kind | (b.smoking ? 4 : 0));
    w.i16(quantPos(b.x));
    w.i16(quantPos(b.y));
    w.i16(quantPos(b.z));
    w.u8(u8c(b.age / 4));
  }
  w.u8(msg.events.length);
  for (const e of msg.events) writeEvent(w, e);
  return w.finish();
}

/** Copies the shared body into out with this client's ackSeq and self block; returns the view of out that holds the message. */
export function patchSnapshot(
  shared: Uint8Array,
  ackSeq: number,
  self: SelfState,
  out: Uint8Array,
): Uint8Array {
  if (out.length < shared.length) throw new RangeError('patchSnapshot: out is too small');
  out.set(shared);
  const view = new DataView(out.buffer, out.byteOffset, shared.length);
  view.setUint16(SNAPSHOT_ACK_AT, ackSeq & 0xffff, true);
  writeSelf(view, SNAPSHOT_SELF_AT, self);
  return out.subarray(0, shared.length);
}

/** Encodes a server message; with w given, the result is a view into w, valid until w is reset. */
export function encodeServer(msg: ServerMsg, w: Writer = new Writer(64)): Uint8Array {
  if (msg.type === 'snapshot') {
    const shared = encodeSnapshotShared(msg, w);
    return patchSnapshot(shared, msg.ackSeq, msg.self, shared);
  }
  w.reset();
  switch (msg.type) {
    case 'welcome':
      w.u8(Msg.Welcome);
      w.u8(msg.you);
      w.u8(msg.tickRate);
      w.u8(msg.snapshotEvery);
      w.u32(msg.tick);
      w.u8(msg.maxPlayers);
      w.u32(msg.mapHash);
      break;
    case 'presence':
      w.u8(Msg.Presence);
      w.u8(msg.id);
      w.u8(msg.joined ? 1 : 0);
      if (msg.joined) {
        const login = msg.login ?? '';
        if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) throw new ProtocolError('bad login');
        w.u32(msg.githubId ?? 0);
        w.u8(msg.hair ?? 0);
        w.u8(login.length);
        for (let i = 0; i < login.length; i++) w.u8(login.charCodeAt(i));
      }
      break;
    case 'scoreboard':
      w.u8(Msg.Scoreboard);
      w.u8(msg.rows.length);
      for (const row of msg.rows) {
        w.u8(row.id);
        w.i16(clamp(row.frags, -32768, 32767));
        w.u16(clamp(row.deaths, 0, 65535));
        w.u16(clamp(Math.round(row.ping), 0, 65535));
      }
      break;
    case 'notice':
      w.u8(Msg.Notice);
      w.u8(1);
      w.u16(clamp(Math.round(msg.seconds), 0, 65535));
      break;
    case 'ping':
      w.u8(Msg.Ping);
      w.u16(msg.nonce);
      break;
  }
  return w.finish();
}

export function decodeServer(buf: ArrayBuffer | Uint8Array): ServerMsg {
  const r = new Reader(buf);
  const type = r.u8();
  let msg: ServerMsg;
  switch (type) {
    case Msg.Welcome:
      msg = {
        type: 'welcome',
        you: r.u8(),
        tickRate: r.u8(),
        snapshotEvery: r.u8(),
        tick: r.u32(),
        maxPlayers: r.u8(),
        mapHash: r.u32(),
      };
      break;
    case Msg.Snapshot: {
      const tick = r.u32();
      const ackSeq = r.u16();
      const full = (r.u8() & 1) !== 0;
      const self = readSelf(r);
      const pickups = r.u16();
      const players: PlayerView[] = [];
      for (let n = r.u8(); n > 0; n--) {
        const id = r.u8();
        const x = dequantPos(r.i16());
        const y = dequantPos(r.i16());
        const z = dequantPos(r.i16());
        const yaw = dequantYaw(r.u16());
        const pitch = dequantPitch(r.i16());
        const duck = r.u8() / 255;
        const f = r.u8();
        players.push({
          id,
          x,
          y,
          z,
          yaw,
          pitch,
          duck,
          alive: (f & 1) !== 0,
          protected: (f & 2) !== 0,
          onGround: (f & 4) !== 0,
          weapon: (((f >>> 5) & 3) + 1) as WeaponSlot,
          charging: (f & 16) !== 0,
        });
      }
      const props: PropView[] = [];
      for (let n = r.u8(); n > 0; n--) {
        const id = r.u8();
        const x = dequantPos(r.i16());
        const y = dequantPos(r.i16());
        const z = dequantPos(r.i16());
        const q: [number, number, number, number] = [0, 0, 0, 1];
        unpackQuat(r.u32(), q);
        props.push({ id, x, y, z, q });
      }
      const bombs: BombView[] = [];
      for (let n = r.u8(); n > 0; n--) {
        const id = r.u8();
        const k = r.u8();
        if ((k & 3) > 2 || k & ~7) throw new ProtocolError('bad bomb');
        const x = dequantPos(r.i16());
        const y = dequantPos(r.i16());
        const z = dequantPos(r.i16());
        bombs.push({
          id,
          kind: (k & 3) as BombKind,
          smoking: (k & 4) !== 0,
          x,
          y,
          z,
          age: r.u8() * 4,
        });
      }
      const events: GameEvent[] = [];
      for (let n = r.u8(); n > 0; n--) events.push(readEvent(r));
      msg = { type: 'snapshot', tick, ackSeq, full, self, pickups, players, props, bombs, events };
      break;
    }
    case Msg.Presence: {
      const id = r.u8();
      const joined = r.u8() !== 0;
      if (!joined) {
        msg = { type: 'presence', id, joined };
        break;
      }
      const githubId = r.u32();
      const hair = r.u8();
      const len = r.u8();
      if (len < 1 || len > 39) throw new ProtocolError('bad login length');
      const login = String.fromCharCode(...r.bytes(len));
      if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) throw new ProtocolError('bad login');
      msg = { type: 'presence', id, joined, githubId, hair, login };
      break;
    }
    case Msg.Scoreboard: {
      const rows: ScoreRow[] = [];
      for (let n = r.u8(); n > 0; n--)
        rows.push({ id: r.u8(), frags: r.i16(), deaths: r.u16(), ping: r.u16() });
      msg = { type: 'scoreboard', rows };
      break;
    }
    case Msg.Notice: {
      const code = r.u8();
      if (code !== 1) throw new ProtocolError('unknown notice');
      msg = { type: 'notice', code: 'restarting', seconds: r.u16() };
      break;
    }
    case Msg.Ping:
      msg = { type: 'ping', nonce: r.u16() };
      break;
    default:
      throw new ProtocolError(`unknown type ${type}`);
  }
  r.end();
  return msg;
}
