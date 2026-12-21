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
/**
 * A move is measured as a speed: its counts over the time since the mousemove
 * before it, that time clamped to GAP_MIN_MS..GAP_MAX_MS. The low clamp keeps
 * two events with one timestamp finite; the high one stands for one dispatch
 * interval, since the first move after the mouse rests carries only the motion
 * since it started again, not the whole rest.
 */
export const GAP_MIN_MS = 1;
export const GAP_MAX_MS = 25;
/**
 * A move at this speed (counts per ms) or slower is never a spike. Chrome
 * coalesces mousemove to the frame, so a 400-count flick in one 60 Hz frame is
 * 25 per ms; Firefox on Linux dispatches every 1 ms, where a 390-count move is
 * 390 per ms, faster than any hand.
 */
export const SPIKE_SPEED = 40;
/** A faster move is a spike when it is this many times the recent speed. */
export const SPIKE_RATIO = 8;
/**
 * A spike up to this many times the recent speed may still be a real flick
 * that started abruptly, so it is held for the next move to confirm; a faster
 * one is dropped at once.
 */
export const HOLD_RATIO = 32;
/** A held move needs its confirming move within this long (ms). */
export const HOLD_MS = 40;
/** The recent speed a spike is measured against never drops below this (counts per ms). */
const SPEED_FLOOR = 5;
/** How fast the recent speed fades while the mouse rests (ms). */
const RECENT_TAU_MS = 120;

/** What LookFilter dropped and kept, for telemetry. The `max*` fields are per window: telemetry zeroes them. */
export interface LookDrops {
  /** Moves dropped in the settle window after a lock change. */
  settle: number;
  /** Moves dropped as spikes (outright, or held and not confirmed). */
  spikes: number;
  /** The largest spike dropped (counts, its larger axis). */
  max: number;
  /** The largest spike's movementX and movementY (counts, signed). */
  maxDx: number;
  maxDy: number;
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
  /** Speed, counts per ms. */
  v: number;
  at: number;
  gap: number;
  /** Its entry in the move log. */
  log: LoggedMove;
}

/** How many raw moves the filter remembers, for the teleport capture in telemetry. */
export const MOVE_LOG = 24;

/**
 * What the filter did with a move: k kept, h held (waiting on the next move),
 * c held and then confirmed (it turned the view one move late), x held and
 * then dropped, s dropped as a spike, l dropped in the lock-settle window, n
 * dropped as non-finite.
 */
export type Verdict = 'k' | 'h' | 'c' | 'x' | 's' | 'l' | 'n';

export interface LoggedMove {
  dx: number;
  dy: number;
  /** ms since the mousemove before it (Infinity for the first). */
  gap: number;
  /** Its timestamp (ms, the events' clock). */
  at: number;
  v: Verdict;
}

/**
 * Drops pointer-lock mouse moves no hand made. Browsers now and then report
 * one mousemove with a movementX or movementY of hundreds or thousands of
 * counts between small ones: Chrome on Windows, and Firefox, which on X11 has
 * no raw deltas, derives movement from the cursor position, and warps the
 * hidden cursor back to the window centre once it leaves the middle half of
 * the window (EventStateManager::ResetPointerToWindowCenterWhilePointerLocked;
 * open jump reports in Mozilla bug 1505115). One such move would turn the view
 * by tens of degrees in a single event: a flick nobody made.
 *
 * A hand cannot change speed abruptly, so moves are compared as speeds (see
 * GAP_MIN_MS): a move faster than SPIKE_SPEED and SPIKE_RATIO times the recent
 * speed (which fades while the mouse rests) is a spike. That catches a
 * 390-count move 1 ms after a 20-count one, yet keeps a 400-count move that
 * Chrome coalesced over a 16 ms frame. A real flick can still start abruptly,
 * so a spike up to HOLD_RATIO times the recent speed is held instead: when the
 * next move, within HOLD_MS, goes the same way at a quarter of its speed or
 * more, both turn the view (the held one one event late); otherwise it is
 * dropped. Every move in the first LOCK_SETTLE_MS after the lock changes is
 * dropped too.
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
  private readonly log: LoggedMove[] = [];
  private logNext = 0;
  /** Lock changes seen, so a frame can tell one happened since the last. */
  lockChanges = 0;
  readonly dropped: LookDrops = {
    settle: 0,
    spikes: 0,
    max: 0,
    maxDx: 0,
    maxDy: 0,
    kept: 0,
    opp: 0,
    maxGap: 0,
    maxLock: 0,
  };

  /** The pointer lock was taken or lost at `now` (ms, the events' clock). */
  lockChanged(now: number): void {
    this.lockChanges++;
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
    const v = m / clampGap(gap);
    const log = this.record(dx, dy, gap, now);
    let ox = 0;
    let oy = 0;
    const held = this.held;
    this.held = null;
    if (held) {
      if (now >= this.settleUntil && now - held.at <= HOLD_MS && confirms(held, dx, dy, v)) {
        this.learn(held.v, held.at);
        this.dropped.kept++;
        held.log.v = 'c';
        this.lastDx = held.dx;
        this.lastDy = held.dy;
        ox += held.dx;
        oy += held.dy;
      } else this.dropSpike(held);
    }
    if (now < this.settleUntil) {
      this.dropped.settle++;
      log.v = 'l';
    } else if (!Number.isFinite(m)) {
      this.dropped.spikes++;
      log.v = 'n';
    } else {
      const base = Math.max(this.decayed(now), SPEED_FLOOR);
      if (v > SPIKE_SPEED && v > SPIKE_RATIO * base) {
        const h = { dx, dy, m, v, at: now, gap, log };
        if (v <= HOLD_RATIO * base) {
          this.held = h;
          log.v = 'h';
        } else this.dropSpike(h);
      } else {
        this.learn(v, now);
        this.lastDx = dx;
        this.lastDy = dy;
        ox += dx;
        oy += dy;
      }
    }
    return ox || oy ? [ox, oy] : null;
  }

  /** The last MOVE_LOG moves, oldest first, each with what the filter did with it. */
  moves(): LoggedMove[] {
    const n = this.log.length;
    const out: LoggedMove[] = [];
    for (let i = 0; i < n; i++) out.push({ ...this.log[(this.logNext + i) % n] });
    return out;
  }

  private record(dx: number, dy: number, gap: number, at: number): LoggedMove {
    const e: LoggedMove = { dx, dy, gap, at, v: 'k' };
    if (this.log.length < MOVE_LOG) this.log.push(e);
    else this.log[this.logNext] = e;
    this.logNext = (this.logNext + 1) % MOVE_LOG;
    return e;
  }

  private decayed(now: number): number {
    return this.recent * Math.exp(-Math.max(0, now - this.at) / RECENT_TAU_MS);
  }

  private learn(v: number, now: number): void {
    const r = this.decayed(now);
    this.recent = r + (v - r) * 0.5;
    this.at = now;
  }

  private dropSpike(h: Held): void {
    const d = this.dropped;
    d.spikes++;
    h.log.v = h.log.v === 'h' ? 'x' : 's';
    if (h.dx * this.lastDx + h.dy * this.lastDy < 0) d.opp++;
    if (h.m > d.max) {
      d.max = h.m;
      d.maxDx = h.dx;
      d.maxDy = h.dy;
      d.maxGap = Number.isFinite(h.gap) ? h.gap : -1;
      d.maxLock = Number.isFinite(this.lockAt) ? h.at - this.lockAt : -1;
    }
  }
}

function clampGap(gap: number): number {
  return Math.min(GAP_MAX_MS, Math.max(GAP_MIN_MS, Number.isFinite(gap) ? gap : GAP_MAX_MS));
}

/** Whether (dx, dy) at speed v carries on a held move: the same way on its main axis, at a quarter its speed or more. */
function confirms(h: Held, dx: number, dy: number, v: number): boolean {
  const [hv, d] = Math.abs(h.dx) >= Math.abs(h.dy) ? [h.dx, dx] : [h.dy, dy];
  return Math.sign(d) === Math.sign(hv) && v * 4 >= h.v;
}

/** Applies held look keys (-1 to 1 per axis, + right and + down) over dt seconds. */
export function applyKeyLook(view: View, x: number, y: number, dt: number, s: LookSettings): View {
  const turn = KEY_TURN_RATE * s.sensitivity * dt;
  return {
    yaw: wrapAngle(view.yaw - x * turn),
    pitch: clamp(view.pitch - y * turn * (s.invertY ? -1 : 1), -PITCH_LIMIT, PITCH_LIMIT),
  };
}
