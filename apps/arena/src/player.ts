// One player in the room: simulation state, the input queue with its token
// bucket and simulation budget (plan section 3.8, INPUT), idle and ping.

import {
  LIMITS,
  MATCH,
  seqNewer,
  VITALS,
  type Aabb,
  type InputMsg,
  type PlayerState,
  type WeaponSlot,
} from '@portfolio/arena-core';
import type { Conn } from './conn.ts';

const RATE_DROPS_PER_S = 30;

export type OfferResult = 'queued' | 'dropped' | 'rate';

/** A neutral command keeps the last view angles and presses nothing. */
export const neutralInput = (
  seq: number,
  yaw: number,
  pitch: number,
  weapon: WeaponSlot,
): InputMsg => ({
  type: 'input',
  seq,
  viewTick: 0,
  viewFrac: 0,
  buttons: 0,
  yaw,
  pitch,
  forward: 0,
  side: 0,
  weapon,
});

/** Hair style 0 to 5 from an FNV-1a hash of the lowercased login, so every client draws the same one. */
export function hairOf(login: string): number {
  let h = 0x811c9dc5;
  const s = login.toLowerCase();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 6;
}

export class Player {
  state: PlayerState;
  yaw = 0;
  pitch = 0;
  weapon: WeaponSlot = 1;
  alive = true;
  health: number = VITALS.health;
  armour = 0;
  /** Spawn protection lasts until this tick. */
  protectUntil = 0;
  diedAt = 0;
  frags = 0;
  deaths = 0;
  /** The crowbar may swing again from this tick. */
  attackReadyTick = 0;
  /** The grabber's Alt may act again from this tick. */
  altReadyTick = 0;
  /** Buttons of the last consumed input (fresh presses). */
  prevButtons = 0;
  /** Index (into room.props) of the prop held with the grabber, or -1. */
  held = -1;
  /** The held prop's yaw relative to the view, kept while holding. */
  heldYaw = 0;
  /** Index of the prop under the feet after the last move, or -1. */
  support = -1;
  /** Consecutive ticks the held prop has carried this player. */
  standTicks = 0;
  /** Whether the held prop has reached the hold point since the grab (until then it is not dropped for lagging). */
  holdSettled = false;
  /** The tick of the last grab. */
  grabTick = 0;
  /** Who hit this player last and when, for kill credit on a fall. */
  lastHitBy: number | null = null;
  lastHitTick = 0;
  /** Lag compensation: this player's box at each of the last LIMITS.historyTicks ticks. */
  private readonly histTick = new Int32Array(LIMITS.historyTicks).fill(-1);
  private readonly histBox: (Aabb | null)[] = new Array(LIMITS.historyTicks).fill(null);
  private readonly histAlive: boolean[] = new Array(LIMITS.historyTicks).fill(false);

  // Input.
  readonly queue: InputMsg[] = [];
  private lastQueuedSeq = -1;
  /** Seq of the last consumed input, echoed in every snapshot. */
  ackSeq = 0;
  budget = 0;
  private tokens: number = LIMITS.inputBurst;
  private tokensAt: number;
  /** Messages refused by the bucket in the current one-second window. */
  private rateDrops = 0;
  private rateWindowAt: number;
  /** Consecutive ticks with no input to consume. */
  starved = 0;
  /** Neutral ticks were simulated since the last snapshot sent to this player. */
  synth = false;
  /** Inputs consumed in the last tick (the burst test reads it). */
  consumedLastTick = 0;
  /** Neutral ticks simulated in total (tests read it). */
  neutralTicks = 0;
  /** Epoch ms of the last input that pressed or turned anything. */
  lastActive: number;
  private lastSig = '';
  quickReadyTick = 0;

  // Ping.
  pingNonce = -1;
  pingAt = 0;
  readonly rtts: number[] = [];

  // Snapshots.
  needFull = true;
  /** Tick of the last snapshot sent to this player. */
  lastSentTick: number;

  constructor(
    readonly id: number,
    readonly gid: number,
    readonly login: string,
    readonly conn: Conn | null,
    state: PlayerState,
    now: number,
    tick: number,
  ) {
    this.state = state;
    this.tokensAt = now;
    this.rateWindowAt = now;
    this.lastActive = now;
    this.lastSentTick = tick;
  }

  get hair(): number {
    return hairOf(this.login);
  }

  /** Median of the last five round trips, in ms. */
  get pingMs(): number {
    if (!this.rtts.length) return 0;
    const s = [...this.rtts].sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  /** Token bucket (40/s, burst 60), seq ordering and the 4-slot queue. 'rate' means the bucket refused 30 messages within one second: a sender at 300/s gets a token back every few messages, so a run of 30 consecutive refusals never happens. */
  offer(input: InputMsg, now: number): OfferResult {
    this.tokens = Math.min(
      LIMITS.inputBurst,
      this.tokens + ((now - this.tokensAt) / 1000) * LIMITS.inputRate,
    );
    this.tokensAt = now;
    if (this.tokens < 1) {
      if (now - this.rateWindowAt >= 1000) {
        this.rateWindowAt = now;
        this.rateDrops = 0;
      }
      this.rateDrops++;
      return this.rateDrops >= RATE_DROPS_PER_S ? 'rate' : 'dropped';
    }
    this.tokens -= 1;
    if (this.lastQueuedSeq >= 0 && !seqNewer(input.seq, this.lastQueuedSeq)) return 'dropped';
    this.lastQueuedSeq = input.seq;
    this.queue.push(input);
    if (this.queue.length > LIMITS.inputQueue) this.queue.shift();
    if (!(input.buttons & 64)) {
      const sig = `${input.buttons}:${input.forward}:${input.side}:${input.yaw}:${input.pitch}`;
      if (input.buttons || input.forward || input.side || sig !== this.lastSig)
        this.lastActive = now;
      this.lastSig = sig;
    }
    return 'queued';
  }

  /** The inputs to simulate this tick: queued ones within the budget, or one neutral input after 15 starved ticks. */
  takeInputs(): { inputs: InputMsg[]; neutral: boolean } {
    this.budget = Math.min(LIMITS.simBudgetMax, this.budget + 1);
    const inputs: InputMsg[] = [];
    while (this.budget >= 1 && this.queue.length) {
      inputs.push(this.queue.shift()!);
      this.budget -= 1;
    }
    this.consumedLastTick = inputs.length;
    if (inputs.length) {
      this.starved = 0;
      return { inputs, neutral: false };
    }
    this.starved++;
    if (this.starved > LIMITS.neutralAfter) {
      this.budget -= 1;
      this.synth = true;
      this.neutralTicks++;
      return {
        inputs: [neutralInput(this.ackSeq, this.yaw, this.pitch, this.weapon)],
        neutral: true,
      };
    }
    return { inputs, neutral: false };
  }

  record(tick: number, box: Aabb, alive: boolean): void {
    const i = tick % LIMITS.historyTicks;
    this.histTick[i] = tick;
    this.histBox[i] = box;
    this.histAlive[i] = alive;
  }

  /** The recorded box at `tick`, or null when the ring no longer holds it. */
  boxAt(tick: number): { box: Aabb; alive: boolean } | null {
    const i = tick % LIMITS.historyTicks;
    if (tick < 0 || this.histTick[i] !== tick) return null;
    return { box: this.histBox[i]!, alive: this.histAlive[i] };
  }

  canQuick(tick: number): boolean {
    if (tick < this.quickReadyTick) return false;
    this.quickReadyTick = tick + MATCH.quickCooldown;
    return true;
  }
}
