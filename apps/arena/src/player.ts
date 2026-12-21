// One player in the room: simulation state, the input queue with its token
// bucket and jitter buffer (plan section 3.8, INPUT), idle and ping.

import {
  Buttons,
  DEPLOY_IDLE,
  fullBombs,
  GAUSS_IDLE,
  SHOTGUN_IDLE,
  LIMITS,
  MATCH,
  seqNewer,
  VITALS,
  type Aabb,
  type BombHand,
  type BombKind,
  type DeployState,
  type GaussState,
  type ShotgunState,
  type InputMsg,
  type PlayerState,
  type WeaponSlot,
} from '@portfolio/arena-core';
import type { Conn } from './conn.ts';

const RATE_DROPS_PER_S = 30;
/** Jitter buffer limits (ticks): most inputs held back, most repeats of the last command. */
const MAX_DEPTH = 2;
const MAX_REPEATS = 2;
/** A dry spell this short (ticks) is jitter and deepens the hold-back. */
const SHORT_GAP = 3;
/** Past this many dry ticks the client had stopped: inputs a repeat stood in for are kept. */
const COVER_GAP = 6;
/** Ticks without a dry queue before the hold-back shrinks by one. */
const CALM_TICKS = 150;
/** Ticks the queue may stay deeper than the hold-back before one input is caught up. */
const DEEP_TICKS = 90;
/** Press-edge buttons: never repeated, carried over from a dropped input. */
const EDGE = Buttons.Fire | Buttons.Alt;

export type OfferResult = 'queued' | 'dropped' | 'rate';

/** A neutral command keeps the last view angles and presses nothing. */
export const neutralInput = (
  seq: number,
  yaw: number,
  pitch: number,
  weapon: WeaponSlot,
  bomb: BombKind = 0,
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
  bomb,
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
  /** The bomb kind slot 4 throws, from the last input. */
  bombKind: BombKind = 0;
  /** Bombs carried and the pin (timed in consumed inputs); refilled on respawn. */
  bombs: BombHand = fullBombs();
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
  /** Buttons of the last consumed input (fresh presses). */
  prevButtons = 0;
  /** The gauss gun's charge state (timed in consumed inputs). */
  gauss: GaussState = GAUSS_IDLE;
  /** The shotgun's pump cycle (timed in consumed inputs). */
  shotgun: ShotgunState = SHOTGUN_IDLE;
  /** The weapon draw: the lockout after a switch (timed in consumed inputs). */
  deploy: DeployState = DEPLOY_IDLE;
  /** Velocity changed from outside this player's inputs since the last snapshot. */
  pushed = false;
  /** Index of the prop under the feet after the last move, or -1. */
  support = -1;
  /** A damaging landing waiting out FALL.graceTicks inputs for a gauss brake: its speed so far, the seq of the input that landed and the ticks it has waited. */
  fall: { speed: number; seq: number; ticks: number } | null = null;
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
  /** Jitter buffer (takeInputs): inputs held back, whether consumption runs, and its counters. */
  depth = 0;
  private primed = true;
  private repeats = 0;
  private lastInput: InputMsg | null = null;
  /** Repeats stood in for seqs up to this one; their real inputs are dropped. */
  private coveredSeq = -1;
  /** Fire and Alt pressed in dropped inputs, pressed with the next consumed one. */
  private carry = 0;
  /** The aim of the dropped input that first pressed `carry`: the carried press fires with it. */
  private carryAim: Pick<InputMsg, 'yaw' | 'pitch' | 'viewTick' | 'viewFrac'> | null = null;
  /** Buttons of the last input taken off the queue, consumed or dropped (what a press is new against). */
  private takenButtons = 0;
  /**
   * Inputs dropped unsimulated, in order, whose gauss steps still run before the next
   * command: the client stepped its gun on every one of them, so a release or a charge
   * tick in them must not vanish.
   */
  private gunSteps: InputMsg[] = [];
  /**
   * The gauss buttons each repeat stepped the gun with, by the seq it stood in for (the
   * last input's, Fire cleared, so a charge held through a dry tick keeps charging as the
   * client's did and the acked gun state matches its prediction), the gun before that
   * step, and whether the step fired.
   */
  private standIns = new Map<number, { buttons: number; before: GaussState; fired: boolean }>();
  /** A late input's trigger differed from its stand-in: the gun went back, so the rest of the covered inputs step it again. */
  private rewound = false;
  private calmTicks = 0;
  private deepTicks = 0;
  /** Consecutive ticks the queue was empty. */
  private dry = 0;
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
    if (this.queue.length > LIMITS.inputQueue) this.drop(this.queue.shift()!);
    if (!(input.buttons & 64)) {
      const sig = `${input.buttons}:${input.forward}:${input.side}:${input.yaw}:${input.pitch}`;
      if (input.buttons || input.forward || input.side || sig !== this.lastSig)
        this.lastActive = now;
      this.lastSig = sig;
    }
    return 'queued';
  }

  /**
   * The inputs to simulate this tick, through a small jitter buffer. Inputs
   * that arrive unevenly (a websocket over Cloudflare) would otherwise leave a
   * player still for a tick and moving twice the next, which every other
   * client draws as a stutter. The buffer holds back `depth` inputs (0 to
   * MAX_DEPTH), grown by one when inputs resume after a short dry spell (at
   * most SHORT_GAP ticks: jitter, not a client that stopped sending) and shrunk
   * by one after CALM_TICKS without one, and consumes one input per tick.
   * On a dry tick a moving player's last command repeats for at most
   * MAX_REPEATS ticks, Fire and Alt cleared, standing in for the next seqs: it
   * is acked as them, so the client's reconciliation lines up, and the real
   * inputs for those seqs are dropped when they come (Fire and Alt they newly press
   * carried to the next input). A gap past COVER_GAP means the client had
   * stopped, so later inputs are no longer dropped. Each tick simulates at most
   * one input or one repeat, so nothing outruns 30 inputs a second; a burst
   * past depth + 2 drops its oldest inputs, and a queue deeper than depth for
   * DEEP_TICKS catches one input up. After LIMITS.neutralAfter ticks with
   * nothing to simulate, one neutral input runs per tick. `gun` lists the inputs
   * dropped since the last call, whose gauss steps run before `inputs` (see drop).
   */
  takeInputs(): {
    inputs: InputMsg[];
    neutral: boolean;
    repeat: boolean;
    gun: InputMsg[];
    /** On a repeat: the input whose gauss step stands in for the late one (see standIns). */
    gunRepeat?: InputMsg;
  } {
    const q = this.queue;
    if (q.length && this.dry > 0) {
      if (this.lastInput && this.dry <= SHORT_GAP && this.depth < MAX_DEPTH) {
        this.depth++;
        this.primed = false;
      }
      if (this.dry > COVER_GAP) {
        this.coveredSeq = -1;
        this.standIns.clear();
        this.rewound = false;
      }
      this.calmTicks = 0;
      this.dry = 0;
    }
    while (q.length && this.coveredSeq >= 0 && !seqNewer(q[0].seq, this.coveredSeq))
      this.drop(q.shift()!);
    while (q.length > this.depth + 2) this.drop(q.shift()!);
    if (!this.primed && q.length > this.depth) this.primed = true;
    const gun = this.gunSteps;
    if (gun.length) this.gunSteps = [];
    const inputs: InputMsg[] = [];
    if (this.primed && q.length) {
      const first = q.shift()!;
      this.takenButtons = first.buttons;
      inputs.push(
        this.carry ? { ...first, ...this.carryAim, buttons: first.buttons | this.carry } : first,
      );
      this.carry = 0;
      this.carryAim = null;
      if (q.length > this.depth) {
        if (++this.deepTicks >= DEEP_TICKS) {
          const extra = q.shift()!;
          this.takenButtons = extra.buttons;
          inputs.push(extra);
          this.deepTicks = 0;
        }
      } else this.deepTicks = 0;
      if (++this.calmTicks >= CALM_TICKS && this.depth > 0) {
        this.depth--;
        this.calmTicks = 0;
      }
    }
    this.consumedLastTick = inputs.length;
    if (inputs.length) {
      this.starved = 0;
      this.repeats = 0;
      this.coveredSeq = -1;
      this.standIns.clear();
      this.rewound = false;
      this.lastInput = inputs[inputs.length - 1];
      return { inputs, neutral: false, repeat: false, gun };
    }
    if (!q.length) this.dry++;
    this.starved++;
    const last = this.lastInput;
    if (
      last &&
      this.repeats < MAX_REPEATS &&
      (last.forward || last.side) &&
      !(last.buttons & Buttons.Paused)
    ) {
      this.repeats++;
      const seq = (this.ackSeq + 1) & 0xffff;
      this.coveredSeq = seq;
      const buttons = last.buttons & ~EDGE;
      const gunButtons = last.buttons & ~Buttons.Fire;
      this.standIns.set(seq, { buttons: gunButtons, before: this.gauss, fired: false });
      return {
        inputs: [{ ...last, seq, buttons }],
        neutral: false,
        repeat: true,
        gun,
        gunRepeat: { ...last, seq, buttons: gunButtons },
      };
    }
    if (this.starved > LIMITS.neutralAfter) {
      this.synth = true;
      this.neutralTicks++;
      return {
        inputs: [neutralInput(this.ackSeq, this.yaw, this.pitch, this.weapon, this.bombKind)],
        neutral: true,
        repeat: false,
        gun,
      };
    }
    return { inputs, neutral: false, repeat: false, gun };
  }

  /**
   * Drops an input unsimulated: one a repeat stood in for, one trimmed from a burst, or
   * one pushed out of a full queue. Its gauss step still runs before the next command
   * (gunSteps), with its own buttons and aim, as the client's predictor stepped it: a
   * release in it fires, its Alt held counts toward the charge, and a release then a
   * fresh press keeps both shots. With the gauss gun out it carries nothing more, since
   * that step is its press. With another weapon only Fire and Alt it newly pressed are
   * carried: a button already held before it stays as the next input has it. The carried
   * press keeps the dropped input's view angles and view tick, so it fires where the click
   * aimed and rewinds to what the player saw then, not one input later in a flick.
   */
  private drop(input: InputMsg): void {
    const standIn = this.standIns.get(input.seq);
    this.standIns.delete(input.seq);
    const GUN = Buttons.Alt | Buttons.Fire | Buttons.Paused;
    if (!standIn || this.rewound) this.gunSteps.push(input);
    else if ((standIn.buttons & GUN) !== (input.buttons & GUN)) {
      // The trigger changed in the late input (a release, mostly): unless the stand-in's step
      // already fired, put the gun back to before it and step the real inputs instead.
      if (!standIn.fired) {
        this.gauss = standIn.before;
        this.rewound = true;
      }
      this.gunSteps.push(input);
    }
    if (this.gunSteps.length > LIMITS.inputQueue * 4) this.gunSteps.shift();
    if (input.weapon === 2) {
      this.takenButtons = input.buttons;
      return;
    }
    const fresh = input.buttons & ~this.takenButtons & EDGE;
    if (fresh && !this.carry) {
      const { yaw, pitch, viewTick, viewFrac } = input;
      this.carryAim = { yaw, pitch, viewTick, viewFrac };
    }
    this.carry |= fresh;
    this.takenButtons = input.buttons;
  }

  /** The gauss step of the repeat standing in for `seq` fired. */
  standInFired(seq: number): void {
    const s = this.standIns.get(seq);
    if (s) s.fired = true;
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
