// A pointer-lock mouse simulator for testing LookFilter against Firefox on X11
// and Chrome, pure so vitest runs it in node.
//
// Firefox on X11 (EventStateManager.cpp) keeps the locked cursor's real
// position: each mousemove's movementX/Y is its position minus the previous
// one, converted from device to CSS px. Once a move leaves the middle half of
// the window (ResetPointerToWindowCenterWhilePointerLocked) it warps the
// cursor to the window centre and swallows the warp's own event, so content
// normally sees nothing of it. Sometimes a move from before the warp is
// reported after the previous position was set to the centre: its movement is
// the cursor's whole offset from the centre, about a quarter of the window, in
// the direction the hand is going. That is the junk this simulates.

/** A seeded random number generator (mulberry32), so a run is repeatable. */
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

/** Hand velocity at time t (ms), in device px per ms. */
export type Hand = (t: number) => [number, number];

export interface SimMove {
  dx: number;
  dy: number;
  at: number;
  /** Whether this move is warp junk rather than hand motion. */
  junk: boolean;
}

export interface FirefoxSim {
  moves: SimMove[];
  /** The hand's motion in movementX/Y units (CSS px), summed per ms, to compare a filter against. */
  truth: Float64Array;
  /** How many warps the window took, and how many leaked junk. */
  warps: number;
  junk: number;
}

export interface FirefoxOpts {
  /** The window's client size in device px, and the page's devicePixelRatio. */
  w: number;
  h: number;
  dpr: number;
  ms: number;
  /** Chance that a warp leaks a stale move. */
  junkP: number;
  /**
   * How the junk looks: `stale` a move from before the warp reported against
   * the centre (CSS px); `device` the same in device px, as Firefox reports a
   * coalesced warp's movement unconverted; `pair` that move and then the warp
   * itself reported as a move back.
   */
  kind?: 'stale' | 'device' | 'pair';
  seed: number;
}

/** Serhan's window: outer 1411x1626 CSS px at 80% zoom (dpr 0.8) is 1129x1301 device px. */
export const SERHAN = { w: 1129, h: 1301, dpr: 0.8 };

/** Polls the hand at 1 kHz as Firefox on X11 reports it, with warp junk. */
export function simFirefox(hand: Hand, o: FirefoxOpts): FirefoxSim {
  const r = rng(o.seed);
  const cx = Math.floor(o.w / 2);
  const cy = Math.floor(o.h / 2);
  const css = (p: number) => Math.round(p / o.dpr);
  let x = cx;
  let y = cy;
  let lastX = cx;
  let lastY = cy;
  let fx = 0;
  let fy = 0;
  let warpPending = false;
  let warps = 0;
  let junk = 0;
  const moves: SimMove[] = [];
  const truth = new Float64Array(o.ms + 1);
  for (let t = 1; t <= o.ms; t++) {
    const [vx, vy] = hand(t);
    fx += vx;
    fy += vy;
    const dx = Math.trunc(fx);
    const dy = Math.trunc(fy);
    fx -= dx;
    fy -= dy;
    if (!dx && !dy) continue;
    // The tests compare yaw, so the truth is the x motion; y still moves the cursor.
    truth[t] = dx / o.dpr;
    x += dx;
    y += dy;
    if (warpPending) {
      warpPending = false;
      if (r() < o.junkP) {
        // A move from before the warp, reported against the centre.
        junk++;
        const kind = o.kind ?? 'stale';
        if (kind === 'device') moves.push({ dx: x - cx, dy: y - cy, at: t, junk: true });
        else moves.push({ dx: css(x) - css(cx), dy: css(y) - css(cy), at: t, junk: true });
        if (kind === 'pair') {
          // The warp's own event, after the stale one: a move back to the centre.
          moves.push({ dx: css(cx) - css(x), dy: css(cy) - css(y), at: t + 0.5, junk: true });
        }
        // The warp lands: the cursor is at the centre again.
        x = lastX = cx;
        y = lastY = cy;
        continue;
      }
      // The warp landed before this move: the cursor moved on from the centre.
      x = cx + dx;
      y = cy + dy;
      lastX = cx;
      lastY = cy;
    }
    moves.push({ dx: css(x) - css(lastX), dy: css(y) - css(lastY), at: t, junk: false });
    lastX = x;
    lastY = y;
    const outside = x < o.w / 4 || x >= o.w / 4 + o.w / 2 || y < o.h / 4 || y >= o.h / 4 + o.h / 2;
    if (outside) {
      warps++;
      warpPending = true;
    }
  }
  return { moves, truth, warps, junk };
}

/** Chrome: mousemove coalesced to the frame, no junk. */
export function simChrome(hand: Hand, ms: number, frameMs: number): FirefoxSim {
  const moves: SimMove[] = [];
  const truth = new Float64Array(ms + 1);
  let fx = 0;
  let acc = 0;
  for (let t = 1; t <= ms; t++) {
    fx += hand(t)[0];
    const dx = Math.trunc(fx);
    fx -= dx;
    truth[t] = dx;
    acc += dx;
    if (t % frameMs === 0 && acc) {
      moves.push({ dx: acc, dy: 0, at: t, junk: false });
      acc = 0;
    }
  }
  return { moves, truth, warps: 0, junk: 0 };
}

export interface FrameError {
  /**
   * Frames (at frameMs) where the view turned more than `deg` degrees past
   * the hand, or against it: a teleport.
   */
  teleports: number;
  /** The largest such error in one frame (degrees). */
  maxDeg: number;
  /** Frames where the view turned more than `deg` degrees less than the hand (a dropped real move). */
  lags: number;
  maxLagDeg: number;
  /** The largest frame turn the hand itself made (degrees). */
  handMaxDeg: number;
  /** The whole run's turn error (degrees): what dropping real moves loses. */
  driftDeg: number;
  /** Real moves the filter dropped or held, and junk it let through. */
  realLost: number;
  junkKept: number;
}

/**
 * Runs `take` over the moves and compares its yaw per frame with the hand's.
 * `take` returns the counts to turn by now (LookFilter.take's contract).
 */
export function frameError(
  sim: FirefoxSim,
  take: (dx: number, dy: number, at: number) => [number, number] | null,
  frameMs: number,
  degPerCount: number,
  deg = 10,
): FrameError {
  let i = 0;
  let got = 0;
  let want = 0;
  let teleports = 0;
  let maxDeg = 0;
  let lags = 0;
  let maxLagDeg = 0;
  let handMaxDeg = 0;
  let realLost = 0;
  let junkKept = 0;
  let gotAll = 0;
  let wantAll = 0;
  const end = sim.truth.length - 1;
  for (let f = frameMs; f <= end; f += frameMs) {
    for (let t = f - frameMs + 1; t <= f; t++) want += sim.truth[t];
    while (i < sim.moves.length && sim.moves[i].at <= f) {
      const m = sim.moves[i++];
      const d = take(m.dx, m.dy, m.at);
      const x = d ? d[0] : 0;
      got += x;
      if (m.junk && x !== 0) junkKept++;
      if (!m.junk && x !== m.dx) realLost++;
    }
    // A teleport: the view went more than `deg` past the hand, or against it.
    // A lag: it fell more than `deg` short, the same way.
    const e = Math.abs(got - want) * degPerCount;
    const jump = Math.abs(got) > Math.abs(want) || Math.sign(got) * Math.sign(want) < 0;
    const over = jump ? e : 0;
    const short = jump ? 0 : e;
    if (over > deg) teleports++;
    maxDeg = Math.max(maxDeg, over);
    if (short > deg) lags++;
    maxLagDeg = Math.max(maxLagDeg, short);
    handMaxDeg = Math.max(handMaxDeg, Math.abs(want) * degPerCount);
    gotAll += got;
    wantAll += want;
    got = want = 0;
  }
  return {
    teleports,
    maxDeg,
    lags,
    maxLagDeg,
    handMaxDeg,
    driftDeg: Math.abs(gotAll - wantAll) * degPerCount,
    realLost,
    junkKept,
  };
}

/**
 * A hand that sweeps back and forth on x (with some y) in eased strokes of
 * 50 to 450 ms peaking up to `peak` device px per ms, resting between them
 * with chance `restP`. The first `warmMs` sweep at 10 px per ms, as play
 * before the stretch under test would.
 */
export function sweeps(seed: number, peak: number, restP: number, ms: number, warmMs = 500): Hand {
  const r = rng(seed);
  const segs: { end: number; len: number; vx: number; vy: number }[] = [];
  let t = 0;
  while (t < ms + 500) {
    const len = 50 + r() * 400;
    const warm = t < warmMs;
    const rest = !warm && r() < restP;
    const v = rest ? 0 : (r() < 0.5 ? -1 : 1) * (warm ? 10 : peak * (0.2 + 0.8 * r()));
    segs.push({ end: (t += len), len, vx: v, vy: v * (r() - 0.5) * 0.6 });
  }
  let k = 0;
  return (tt) => {
    while (segs[k].end < tt) k++;
    const s = segs[k];
    const ph = Math.sin((Math.PI * (tt - (s.end - s.len))) / s.len) ** 2;
    return [s.vx * ph, s.vy * ph];
  };
}
