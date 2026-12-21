// Client-side prediction of the local player (plan sections 2.2, 3.9 and 3.11).
// Every 30 Hz tick runs the same stepPlayer the server runs, on the same
// quantised command; on each snapshot the predictor resets to the server's
// state at ackSeq and replays the inputs the server has not consumed yet.
// Because the server stores state with roundState and the snapshot carries it
// as float32, a clean replay lands on the same bits and the error is zero.
// The gauss gun's timers replay too, so a charged shot's recoil (the gauss
// jump) is predicted on the tick it fires, as the server applies it.

import {
  applyRecoil,
  dequantPos,
  GAUSS_IDLE,
  gaussInput,
  hullBox,
  roundState,
  seqNewer,
  stepPlayer,
  type Aabb,
  type CollisionWorld,
  type GaussState,
  type GaussStep,
  type MoveCmd,
  type PlayerState,
  type PlayerView,
  type SelfState,
  type WeaponSlot,
} from '@portfolio/arena-core';

/** Corrections under this are smoothed out over SMOOTH_MS; larger ones snap. */
export const SNAP_M = 0.25;
export const SMOOTH_MS = 100;
/**
 * The snap threshold for a correction from a tick that touched, or came within NEAR_M of, a prop
 * or another player. The server carries a player standing on a rising prop (prop flying) by up to
 * 0.16 m a tick, and another player keeps moving after the snapshot prediction saw them in (over
 * 1 m at a 120 ms round trip beside one strafing), neither of which prediction models; corrections
 * of that size are smoothed rather than snapped every snapshot.
 */
export const PROP_SNAP_M = 2;
const MAX_PENDING = 64;
/**
 * A tick that ends within this distance (m) of a prop or another player counts as touching it.
 * Prediction collides with the hulls of the newest snapshot, but the server steps the same input
 * a few ticks later, against where the other player is by then: a player running at 8 m/s moves
 * about 1 m in that time. A correction from beside a moving player is that misprediction, not a
 * desync, so it is smoothed under PROP_SNAP_M like a touch rather than snapped at SNAP_M.
 */
export const NEAR_M = 1;
/**
 * Snapshots carry other players' positions in steps of 1/64 m, off by up to half a step. Their
 * hulls are shrunk by half a step and a millimetre, so a predicted box resting on a head or
 * pressed against a side touches the remote hull instead of starting inside it (which would
 * let it pass through); the cost is a correction of under 2 cm on contact, smoothed.
 */
const REMOTE_SHRINK = dequantPos(1) / 2 + 0.001;

/** The hulls prediction collides with besides props: every other living player in the newest snapshot, standing or ducked. */
export function remoteHulls(players: readonly PlayerView[], you: number): Aabb[] {
  const out: Aabb[] = [];
  for (const p of players) {
    if (p.id === you || !p.alive) continue;
    const b = hullBox(p.x, p.y, p.z, p.duck >= 1);
    out.push({
      minX: b.minX + REMOTE_SHRINK,
      minY: b.minY + REMOTE_SHRINK,
      minZ: b.minZ + REMOTE_SHRINK,
      maxX: b.maxX - REMOTE_SHRINK,
      maxY: b.maxY - REMOTE_SHRINK,
      maxZ: b.maxZ - REMOTE_SHRINK,
    });
  }
  return out;
}

/** Whether the hull of `s` comes within NEAR_M of any of `boxes`. */
function near(s: PlayerState, boxes: readonly Aabb[]): boolean {
  if (!boxes.length) return false;
  const b = hullBox(s.x, s.y, s.z, s.ducked);
  for (const o of boxes)
    if (
      o.minX - NEAR_M < b.maxX &&
      o.maxX + NEAR_M > b.minX &&
      o.minY - NEAR_M < b.maxY &&
      o.maxY + NEAR_M > b.minY &&
      o.minZ - NEAR_M < b.maxZ &&
      o.maxZ + NEAR_M > b.minZ
    )
      return true;
  return false;
}

export interface PredictStats {
  /** Reconciles that moved the state (prop-contact, player-contact and synth ones excluded). */
  corrections: number;
  /** Corrections of SNAP_M or more (excluded ones not counted). */
  snaps: number;
  maxErr: number;
  /** Reconciles left out of the stats: a prop or another player was touched, or the server simulated neutral ticks. */
  skippedPropTicks: number;
  /** Every counted correction, for the 99th percentile in the stats hook (last 2000). */
  errors: number[];
}

/** What the gun reads from an input: the raw buttons, the slot and the aim. */
export interface GunInput {
  buttons: number;
  weapon: WeaponSlot;
  yaw: number;
  pitch: number;
}

interface Pending {
  seq: number;
  cmd: MoveCmd;
  gun: GunInput | null;
  touched: boolean;
}

export class Predictor {
  private state: PlayerState | null = null;
  private prev: PlayerState | null = null;
  private pending: Pending[] = [];
  private gun: GaussState = GAUSS_IDLE;
  private offX = 0;
  private offY = 0;
  private offZ = 0;
  private offAt = 0;
  /** The newest applied input took off with a long jump (replays leave it alone). */
  longJumped = false;
  /** The newest applied input's landing speed (m/s down), 0 when it did not land (replays leave it alone). */
  landingSpeed = 0;
  readonly stats: PredictStats = {
    corrections: 0,
    snaps: 0,
    maxErr: 0,
    skippedPropTicks: 0,
    errors: [],
  };

  constructor(
    private readonly world: CollisionWorld,
    private readonly now: () => number = () => performance.now(),
  ) {}

  get current(): PlayerState | null {
    return this.state;
  }

  /** The predicted gauss gun: phase, charge and lockout after the newest input. */
  get gauss(): GaussState {
    return this.gun;
  }

  /** The server's order for one input: the move, then the gun's timers and a charged shot's recoil. */
  private step(s: PlayerState, cmd: MoveCmd, gun: GunInput | null, dynamic: readonly Aabb[]) {
    const r = stepPlayer(s, cmd, this.world, dynamic);
    let state = roundState(r.state);
    let shot: GaussStep | null = null;
    if (gun) {
      shot = gaussInput(this.gun, gun.buttons, gun.weapon);
      this.gun = shot.next;
      if (shot.fire?.charged) state = applyRecoil(state, gun.yaw, gun.pitch, shot.fire.damage);
    }
    return {
      state,
      touched: r.touchedDynamic || near(state, dynamic),
      shot,
      longJump: r.longJump,
      landingSpeed: r.landingSpeed,
    };
  }

  /** Starts over from a server state (join, respawn, death). */
  reset(s: PlayerState): void {
    this.state = this.prev = roundState(s);
    this.pending = [];
    this.gun = GAUSS_IDLE;
    this.offX = this.offY = this.offZ = 0;
  }

  /** One predicted tick for the input with this seq; returns the gun's step when `gun` is given. */
  apply(
    seq: number,
    cmd: MoveCmd,
    dynamic: readonly Aabb[],
    gun: GunInput | null = null,
  ): GaussStep | null {
    if (!this.state) return null;
    const r = this.step(this.state, cmd, gun, dynamic);
    this.longJumped = r.longJump;
    this.landingSpeed = r.landingSpeed;
    this.prev = this.state;
    this.state = r.state;
    this.pending.push({ seq, cmd, gun, touched: r.touched });
    if (this.pending.length > MAX_PENDING) this.pending.shift();
    return r.shot;
  }

  /** Resets to self.state at ackSeq and replays the rest; errors under 0.25 m are smoothed over 100 ms, larger ones snap. Ticks that touched or came within NEAR_M of a prop or another player, and synth snapshots, are left out of the stats (a synth correction snaps). */
  reconcile(self: SelfState, ackSeq: number, dynamic: readonly Aabb[]): void {
    this.pending = this.pending.filter((p) => seqNewer(p.seq, ackSeq));
    let s = roundState(self.state);
    this.gun = self.gauss;
    // A beam, a blast or a prop the server applied is not predicted: left out of the stats.
    let touched = self.pushed || near(s, dynamic);
    for (const p of this.pending) {
      const r = this.step(s, p.cmd, p.gun, dynamic);
      s = r.state;
      touched ||= r.touched || p.touched;
    }
    const was = this.state;
    // Where prediction had us counts too: the replay may run clear of a hull we were beside.
    if (was && !touched) touched = near(was, dynamic);
    if (!was) {
      this.state = this.prev = s;
      return;
    }
    const dx = was.x - s.x;
    const dy = was.y - s.y;
    const dz = was.z - s.z;
    const err = Math.hypot(dx, dy, dz);
    // prev follows the correction so the render blend between ticks does not jump.
    const p = this.prev ?? was;
    this.prev = { ...p, x: p.x - dx, y: p.y - dy, z: p.z - dz };
    this.state = s;
    if (err === 0) return;
    const counted = !touched && !self.synth;
    if (!counted) this.stats.skippedPropTicks++;
    if (err >= (touched ? PROP_SNAP_M : SNAP_M) || self.synth) {
      this.offX = this.offY = this.offZ = 0;
      if (counted) this.stats.snaps++;
    } else {
      const k = this.decay();
      this.offX = this.offX * k + dx;
      this.offY = this.offY * k + dy;
      this.offZ = this.offZ * k + dz;
      this.offAt = this.now();
    }
    if (counted) {
      this.stats.corrections++;
      this.stats.maxErr = Math.max(this.stats.maxErr, err);
      this.stats.errors.push(err);
      if (this.stats.errors.length > 2000) this.stats.errors.shift();
    }
  }

  private decay(): number {
    return Math.max(0, 1 - (this.now() - this.offAt) / SMOOTH_MS);
  }

  /** The state to draw: blended between the last two ticks by alpha, plus what is left of a smoothed correction. */
  render(alpha: number): PlayerState {
    const s = this.state!;
    const p = this.prev ?? s;
    const k = this.decay();
    return {
      ...s,
      x: p.x + (s.x - p.x) * alpha + this.offX * k,
      y: p.y + (s.y - p.y) * alpha + this.offY * k,
      z: p.z + (s.z - p.z) * alpha + this.offZ * k,
    };
  }
}
