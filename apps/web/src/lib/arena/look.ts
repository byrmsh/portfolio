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
 * A move is measured as a speed: its counts over the time it was gathered in.
 * That is the time since the mousemove before it, but no longer than the
 * browser's dispatch interval (see cadence below): Firefox dispatches each
 * 1 ms mouse report, so a move after a 10 ms pause was still gathered in 1 ms,
 * while Chrome coalesces to the frame. The gap is clamped to
 * GAP_MIN_MS..GAP_MAX_MS: the low clamp keeps two events with one timestamp
 * finite; the high one stands for one dispatch interval before any is known.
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
/**
 * The dispatch interval is this quantile of the last CADENCE_N gaps (each
 * clamped as above), once CADENCE_MIN of them are known. Only gaps before a
 * move of CADENCE_MOVE counts or more count: a hand moving that much reports
 * on every poll, while slow motion leaves polls empty and spreads the moves
 * out, which says nothing of how long each one was gathered in.
 */
export const CADENCE_N = 32;
export const CADENCE_MOVE = 3;
const CADENCE_MIN = 8;
const CADENCE_Q = 0.25;
/**
 * A move this large against the warp distance (see LookFilter) is warp-sized:
 * past SPIKE_SPEED and WARP_RATIO times the recent speed it is dropped at once.
 */
export const WARP_FRAC = 0.4;
export const WARP_RATIO = 2;
/**
 * The warp rule applies only while the dispatch interval is this short (ms):
 * a browser that sends every 1 ms mouse report, as Firefox on X11 does. One
 * that coalesces to the frame (Chrome) gathers warp-sized real moves.
 */
export const WARP_CADENCE_MS = 3;
/**
 * A spike that is the virtual cursor's offset at a warp in the last WARP_MS
 * (see LookFilter) plus a residual like the last kept move (each axis within
 * RESID_TOL of it, or RESID_MIN counts) turns the view by that residual: the
 * hand's motion folded into the junk.
 */
export const WARP_MS = 40;
const RESID_TOL = 0.5;
const RESID_MIN = 8;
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
 * then dropped, s dropped as a spike, w dropped as warp junk, r dropped as
 * warp junk with the hand's residual kept (see LookFilter), l dropped in the
 * lock-settle window, n dropped as non-finite.
 */
export type Verdict = 'k' | 'h' | 'c' | 'x' | 's' | 'w' | 'r' | 'l' | 'n';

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
 *
 * Firefox's warp junk is a stale move reported against the centre: the
 * cursor's whole offset from it, a quarter of the window on the axis that left
 * the middle half, in the direction the hand is going. It slipped past the
 * rules above two ways: after a pause of 9 ms or more it measured under
 * SPIKE_SPEED, and while the hand moved fast it was under SPIKE_RATIO times
 * the recent speed (and a held one was confirmed by the next real move). So
 * speed is measured over the dispatch interval, and once setWindow gives the
 * window and the dispatch interval is WARP_CADENCE_MS or less, a fast move of
 * WARP_FRAC of the warp distance or more on either axis (a size no 1 ms report
 * reaches) is dropped at WARP_RATIO times the recent speed, without a hold.
 *
 * Dropping junk would lose the hand's motion folded into it, so the filter
 * keeps a virtual cursor: the moves summed since the last modelled warp, which
 * it resets when that sum leaves the middle half of the window (the warp
 * Firefox makes and hides). A spike within WARP_MS of a modelled warp that
 * equals the offset at that warp plus a small residual turns the view by the
 * residual only. When the model is off, the residual is large and the spike is
 * simply dropped, so a wrong model costs a lag, never a jump.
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
  private readonly gaps = new Float64Array(CADENCE_N);
  private gapCount = 0;
  private warpX = Infinity;
  private warpY = Infinity;
  /** The virtual cursor's offset from the window centre (counts), and the warp distance it is reset at. */
  private curX = 0;
  private curY = 0;
  private quarterX = Infinity;
  private quarterY = Infinity;
  /** The virtual cursor's offset at the last modelled warp, and when. */
  private warp: { x: number; y: number; at: number } | null = null;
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

  /**
   * The browser window's outer size (CSS px, window.outerWidth and
   * outerHeight) and devicePixelRatio. Firefox warps a locked cursor back to
   * the centre of the window once it is a quarter of the window from it; the
   * warp distance is that quarter, in movementX/Y units: CSS px, or device px
   * where Firefox reports a coalesced warp's movement unconverted.
   */
  setWindow(w: number, h: number, dpr: number): void {
    const k = Math.min(1, dpr > 0 ? dpr : 1) / 4;
    this.warpX = w > 0 ? w * k : Infinity;
    this.warpY = h > 0 ? h * k : Infinity;
    this.quarterX = w > 0 ? w / 4 : Infinity;
    this.quarterY = h > 0 ? h / 4 : Infinity;
  }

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
    // Firefox centres the cursor as it takes the lock.
    this.curX = this.curY = 0;
    this.warp = null;
  }

  /**
   * A move of (dx, dy) counts at `now`: the movement to turn the view by now
   * (this move, a confirmed held one, both, or none), or null for none.
   */
  take(dx: number, dy: number, now: number): [number, number] | null {
    const gap = now - this.lastAt;
    this.lastAt = now;
    const m = Math.max(Math.abs(dx), Math.abs(dy));
    const g = clampGap(gap);
    const cadence = this.cadence();
    const v = m / Math.max(GAP_MIN_MS, Math.min(g, cadence));
    if (m >= CADENCE_MOVE && Number.isFinite(m)) this.noteGap(g);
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
        this.cursor(held.dx, held.dy, held.at);
      } else this.dropSpike(held);
    }
    if (now < this.settleUntil) {
      this.dropped.settle++;
      log.v = 'l';
      this.cursor(dx, dy, now);
    } else if (!Number.isFinite(m)) {
      this.dropped.spikes++;
      log.v = 'n';
    } else {
      const base = Math.max(this.decayed(now), SPEED_FLOOR);
      const warpSized =
        cadence <= WARP_CADENCE_MS &&
        (Math.abs(dx) >= WARP_FRAC * this.warpX || Math.abs(dy) >= WARP_FRAC * this.warpY);
      let junk = false;
      if (v > SPIKE_SPEED && warpSized && v > WARP_RATIO * base) {
        log.v = 'w';
        junk = true;
      } else if (v > SPIKE_SPEED && v > SPIKE_RATIO * base) {
        const h = { dx, dy, m, v, at: now, gap, log };
        if (v <= HOLD_RATIO * base) {
          this.held = h;
          log.v = 'h';
        } else junk = true;
      } else {
        this.learn(v, now);
        this.lastDx = dx;
        this.lastDy = dy;
        ox += dx;
        oy += dy;
        this.cursor(dx, dy, now);
      }
      if (junk) {
        const r = this.residual(dx, dy, now);
        this.dropSpike({ dx, dy, m, v, at: now, gap, log });
        if (r) {
          log.v = 'r';
          this.lastDx = r[0];
          this.lastDy = r[1];
          ox += r[0];
          oy += r[1];
        }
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

  /** Moves the virtual cursor, modelling Firefox's warp once it leaves the middle half. */
  private cursor(dx: number, dy: number, now: number): void {
    this.curX += dx;
    this.curY += dy;
    if (Math.abs(this.curX) >= this.quarterX || Math.abs(this.curY) >= this.quarterY) {
      this.warp = { x: this.curX, y: this.curY, at: now };
      this.curX = this.curY = 0;
    }
  }

  /**
   * For a spike: when it is the offset at a recent modelled warp plus a
   * residual like the last kept move, that residual, else null. The cursor
   * then sits at the centre, as Firefox warps it back again.
   */
  private residual(dx: number, dy: number, now: number): [number, number] | null {
    const w = this.warp;
    if (!w || now - w.at > WARP_MS) return null;
    const rx = dx - w.x;
    const ry = dy - w.y;
    const near = (r: number, last: number) =>
      Math.abs(r - last) <= Math.max(RESID_MIN, RESID_TOL * Math.abs(last));
    if (!near(rx, this.lastDx) || !near(ry, this.lastDy)) return null;
    this.warp = null;
    this.curX = this.curY = 0;
    return [rx, ry];
  }

  /** The browser's dispatch interval (ms): a low quantile of recent gaps, or GAP_MAX_MS while too few are known. */
  private cadence(): number {
    const n = Math.min(this.gapCount, CADENCE_N);
    if (n < CADENCE_MIN) return GAP_MAX_MS;
    const g = Array.from(this.gaps.subarray(0, n)).sort((a, b) => a - b);
    return g[Math.floor(CADENCE_Q * n)];
  }

  private noteGap(g: number): void {
    this.gaps[this.gapCount % CADENCE_N] = g;
    this.gapCount++;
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
    h.log.v = h.log.v === 'h' ? 'x' : h.log.v === 'w' ? 'w' : 's';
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
