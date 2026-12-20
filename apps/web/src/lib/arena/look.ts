// Mouse and keyboard look for the arena, pure so vitest runs it in node.
// Yaw follows three.js: positive turns left, so moving the mouse right lowers it.

import { clamp, wrapAngle } from '@portfolio/arena-core';

/** Pitch stops 1 degree short of straight up or down. */
export const PITCH_LIMIT = (89 * Math.PI) / 180;
/** Radians per mouse count at sensitivity 1 (0.022 degrees per count times 3, the old default). */
export const RAD_PER_COUNT = (0.022 * 3 * Math.PI) / 180;
/** Keyboard look turns this fast at sensitivity 1 (radians per second). */
export const KEY_TURN_RATE = 2.4;

export interface LookSettings {
  sensitivity: number;
  invertY: boolean;
}

export interface View {
  yaw: number;
  pitch: number;
}

/** Applies a mouse movement (pixels, + right and + down) to the view. */
export function applyLook(view: View, dx: number, dy: number, s: LookSettings): View {
  const k = RAD_PER_COUNT * s.sensitivity;
  return {
    yaw: wrapAngle(view.yaw - dx * k),
    pitch: clamp(view.pitch - dy * k * (s.invertY ? -1 : 1), -PITCH_LIMIT, PITCH_LIMIT),
  };
}

/** Pointer-lock moves are dropped for this long (ms) after the lock is taken or lost. */
export const LOCK_SETTLE_MS = 80;
/** A move this large (counts on either axis) or smaller is never a spike. Real flicks reach about 400 in the field; the junk Firefox leaks is about 3000. */
export const SPIKE_MIN = 1000;
/** A larger move is a spike when it is this many times the recent ones. */
export const SPIKE_RATIO = 8;
/**
 * A spike up to this many times the recent moves may still be a real flick
 * that started abruptly, so it is held for the next move to confirm; a larger
 * one is dropped at once.
 */
export const HOLD_RATIO = 32;
/** A held move needs its confirming move within this long (ms). */
export const HOLD_MS = 40;
/** The recent size a spike is measured against never drops below this (counts). */
const SPIKE_FLOOR = 20;
/** How fast the recent size fades while the mouse rests (ms). */
const RECENT_TAU_MS = 120;

/** What LookFilter dropped and kept, for telemetry. The `max*` fields are per window: telemetry zeroes them. */
export interface LookDrops {
  /** Moves dropped in the settle window after a lock change. */
  settle: number;
  /** Moves dropped as spikes (outright, or held and not confirmed). */
  spikes: number;
  /** The largest spike dropped (counts). */
  max: number;
  /** Held moves the next move confirmed, so they turned the view after all. */
  kept: number;
  /** Dropped spikes pointing against the last accepted move (a cursor recentre leaking through looks like this). */
  opp: number;
  /** For the largest spike: ms since the mousemove before it. */
  maxGap: number;
  /** For the largest spike: ms since the last lock change, or -1 with none yet. */
  maxLock: number;
}

interface Held {
  dx: number;
  dy: number;
  m: number;
  at: number;
  gap: number;
}

/**
 * Drops pointer-lock mouse moves no hand made. Browsers now and then report
 * one mousemove with a movementX or movementY of hundreds or thousands of
 * counts between small ones (Chrome on Windows; Firefox, whose pointer lock
 * recentres the hidden cursor and has open reports of such jumps, Mozilla bug
 * 1505115), which would turn the view by tens of degrees in one event: a flick
 * nobody made. A move over SPIKE_MIN and over SPIKE_RATIO times the recent
 * moves (a size that fades while the mouse rests) is a spike. A real flick can
 * still start with one such move, and then every move after it is a spike too
 * against the same calm baseline, so a spike up to HOLD_RATIO times the recent
 * moves is held instead: when the next move, within HOLD_MS, goes the same way
 * and is at least a quarter its size, both turn the view (the held one one
 * event late); otherwise it is dropped. Every move in the first LOCK_SETTLE_MS
 * after the lock changes is dropped too.
 */
export class LookFilter {
  private recent = 0;
  private at = -Infinity;
  private settleUntil = -Infinity;
  private lockAt = -Infinity;
  private lastAt = -Infinity;
  private lastDx = 0;
  private lastDy = 0;
  private held: Held | null = null;
  readonly dropped: LookDrops = {
    settle: 0,
    spikes: 0,
    max: 0,
    kept: 0,
    opp: 0,
    maxGap: 0,
    maxLock: 0,
  };

  /** The pointer lock was taken or lost at `now` (ms, the events' clock). */
  lockChanged(now: number): void {
    if (this.held) this.dropSpike(this.held);
    this.held = null;
    this.settleUntil = now + LOCK_SETTLE_MS;
    this.lockAt = now;
    this.recent = 0;
    this.at = now;
    this.lastDx = this.lastDy = 0;
  }

  /**
   * A move of (dx, dy) counts at `now`: the movement to turn the view by now
   * (this move, a confirmed held one, both, or none), or null for none.
   */
  take(dx: number, dy: number, now: number): [number, number] | null {
    const gap = now - this.lastAt;
    this.lastAt = now;
    const m = Math.max(Math.abs(dx), Math.abs(dy));
    let ox = 0;
    let oy = 0;
    const held = this.held;
    this.held = null;
    if (held) {
      if (now >= this.settleUntil && now - held.at <= HOLD_MS && confirms(held, dx, dy)) {
        this.learn(held.m, held.at);
        this.dropped.kept++;
        this.lastDx = held.dx;
        this.lastDy = held.dy;
        ox += held.dx;
        oy += held.dy;
      } else this.dropSpike(held);
    }
    if (now < this.settleUntil) {
      this.dropped.settle++;
    } else if (!Number.isFinite(m)) {
      this.dropped.spikes++;
    } else {
      const base = Math.max(this.decayed(now), SPIKE_FLOOR);
      if (m > SPIKE_MIN && m > SPIKE_RATIO * base) {
        const h = { dx, dy, m, at: now, gap };
        if (m <= HOLD_RATIO * base) this.held = h;
        else this.dropSpike(h);
      } else {
        this.learn(m, now);
        this.lastDx = dx;
        this.lastDy = dy;
        ox += dx;
        oy += dy;
      }
    }
    return ox || oy ? [ox, oy] : null;
  }

  private decayed(now: number): number {
    return this.recent * Math.exp(-Math.max(0, now - this.at) / RECENT_TAU_MS);
  }

  private learn(m: number, now: number): void {
    const r = this.decayed(now);
    this.recent = r + (m - r) * 0.5;
    this.at = now;
  }

  private dropSpike(h: Held): void {
    const d = this.dropped;
    d.spikes++;
    if (h.dx * this.lastDx + h.dy * this.lastDy < 0) d.opp++;
    if (h.m > d.max) {
      d.max = h.m;
      d.maxGap = Number.isFinite(h.gap) ? h.gap : -1;
      d.maxLock = Number.isFinite(this.lockAt) ? h.at - this.lockAt : -1;
    }
  }
}

/** Whether (dx, dy) carries on a held move: the same way on its main axis, at least a quarter its size. */
function confirms(h: Held, dx: number, dy: number): boolean {
  const [hv, v] = Math.abs(h.dx) >= Math.abs(h.dy) ? [h.dx, dx] : [h.dy, dy];
  return Math.sign(v) === Math.sign(hv) && Math.abs(v) * 4 >= Math.abs(hv);
}

/** Applies held look keys (-1 to 1 per axis, + right and + down) over dt seconds. */
export function applyKeyLook(view: View, x: number, y: number, dt: number, s: LookSettings): View {
  const turn = KEY_TURN_RATE * s.sensitivity * dt;
  return {
    yaw: wrapAngle(view.yaw - x * turn),
    pitch: clamp(view.pitch - y * turn * (s.invertY ? -1 : 1), -PITCH_LIMIT, PITCH_LIMIT),
  };
}
