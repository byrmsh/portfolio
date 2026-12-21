// Client telemetry for the arena: the record shapes the page sends to
// POST /api/arena/telemetry, their limits, and the per-frame sampler. Pure, so
// vitest runs it in node and the server validates against the same field lists.
// Nothing here carries a keystroke, a chat line or a position: only counts,
// timings and aggregate sizes. The teleport capture carries raw mouse deltas
// (movementX/Y), which are hand motion, not a place in the world.

import type { LoggedMove } from './look';

/** Wire version of a batch. */
export const TELEMETRY_V = 1;
/** Largest body the endpoint reads (bytes). The client keeps under CLIENT_BODY_MAX. */
export const BODY_MAX = 16 * 1024;
export const CLIENT_BODY_MAX = 15 * 1024;
/** Most records in one batch. */
export const RECORDS_MAX = 40;
/** How often the page samples stats and sends a batch (ms). */
export const FLUSH_MS = 10_000;
/** A frame longer than this counts as a long frame (ms). */
export const LONG_FRAME_MS = 50;
/** A per-frame view change larger than this counts as a big turn (degrees). */
export const BIG_TURN_DEG = 20;
export const STACK_MAX = 2048;
/** A frame turning the view more than this (degrees) with no respawn, death or lock change is captured as a `turn` record. */
export const TELEPORT_DEG = 10;
/** At most one `turn` record per this long (ms), and TELEPORT_PER_WINDOW per FLUSH_MS window. */
export const TELEPORT_GAP_MS = 1000;
export const TELEPORT_PER_WINDOW = 4;
/** Longest encoded move list in a `turn` record (characters). */
export const MOVES_MAX = 480;

type FieldKind = 'n' | 'b' | `s${number}`;

/**
 * Every record kind and its fields: `n` a finite number, `b` a boolean, `sN` a
 * string cut to N characters. Every record also has `t` (the kind) and `at`
 * (ms since the arena opened). The server keeps only these fields.
 */
export const RECORD_FIELDS = {
  /** Once per arena open: the machine. */
  env: {
    ua: 's300',
    platform: 's60',
    dpr: 'n',
    vw: 'n',
    vh: 'n',
    /** The browser window's outer size (CSS px): Firefox recentres a locked cursor against its window, not the page. */
    ow: 'n',
    oh: 'n',
    sw: 'n',
    sh: 'n',
    gpu: 's200',
    gpuVendor: 's120',
    webgl2: 'b',
    cores: 'n',
    mem: 'n',
    touch: 'b',
    quality: 's20',
  },
  /** Every FLUSH_MS while playing: frame, look, prediction and network stats for that window. */
  stats: {
    win: 'n',
    frames: 'n',
    fps: 'n',
    p50: 'n',
    p95: 'n',
    p99: 'n',
    max: 'n',
    long: 'n',
    viewMaxDeg: 'n',
    bigTurns: 'n',
    lookSettle: 'n',
    lookSpikes: 'n',
    lookMax: 'n',
    /** Spikes held for one move and confirmed by it, so they turned the view. */
    lookKept: 'n',
    /** Dropped spikes pointing against the last accepted move. */
    lookOpp: 'n',
    /** For the largest dropped spike: ms since the mousemove before it, and since the last lock change (-1: none). */
    lookMaxGap: 'n',
    lookMaxLock: 'n',
    /** The largest dropped spike's movementX and movementY (signed counts), to set against the window size. */
    lookMaxDx: 'n',
    lookMaxDy: 'n',
    /** The look sensitivity setting. */
    sens: 'n',
    /** The largest turn between a click and the 30 Hz input that carried it (degrees): what aiming at the click saves. */
    clickTurnDeg: 'n',
    corrections: 'n',
    corrMaxM: 'n',
    snaps: 'n',
    rtt: 'n',
    jitter: 'n',
    gapMax: 'n',
    interp: 'n',
    extrap: 'n',
    hold: 'n',
    inView: 'n',
    locks: 'n',
    unlocks: 'n',
    lockErrors: 'n',
    unadj: 'b',
    /** Whether requestPointerLock returned a Promise (Firefox returns none, so `unadj` is then absent). */
    lockP: 'b',
    hidden: 'n',
  },
  /** An uncaught error or unhandled rejection; `n` counts repeats of the same message. */
  err: {
    kind: 's12',
    msg: 's500',
    stack: `s${STACK_MAX}`,
    src: 's300',
    line: 'n',
    col: 'n',
    n: 'n',
  },
  /** webglcontextlost or webglcontextrestored. */
  gl: { ev: 's12' },
  /** The game socket closed. */
  ws: { code: 'n', reason: 's123', clean: 'b' },
  /** A pointerlockerror. */
  lock: { ev: 's12' },
  /**
   * A frame that turned the view more than TELEPORT_DEG with no respawn, death
   * or lock change in it (see TeleportCapture), with the raw moves before it.
   */
  turn: {
    /** The frame's view change (degrees) and its length (ms). */
    deg: 'n',
    dt: 'n',
    /**
     * The last MOVE_LOG mousemoves, oldest first, as `dx,dy,gap,verdict`
     * separated by spaces: movementX and movementY (counts), ms since the move
     * before it (-1 for none), and what LookFilter did with it (Verdict in look.ts).
     */
    moves: `s${MOVES_MAX}`,
    /** ms from the newest move to the frame. */
    mvAge: 'n',
    /** Moves in the log that landed in this frame (newer than the previous frame). */
    inFrame: 'n',
    /** A prediction snap in this frame. */
    snap: 'b',
    /** ms since the last lock change and since the last respawn view reset (-1: none yet). */
    lockMs: 'n',
    resetMs: 'n',
    sens: 'n',
    dpr: 'n',
    vw: 'n',
    vh: 'n',
    ow: 'n',
    oh: 'n',
  },
} as const satisfies Record<string, Record<string, FieldKind>>;

export type RecordKind = keyof typeof RECORD_FIELDS;

type FieldType<K> = K extends 'n' ? number : K extends 'b' ? boolean : string;
export type TelemetryRecord<T extends RecordKind = RecordKind> = T extends RecordKind
  ? { t: T; at: number } & {
      -readonly [F in keyof (typeof RECORD_FIELDS)[T]]?: FieldType<(typeof RECORD_FIELDS)[T][F]>;
    }
  : never;

export interface TelemetryBatch {
  v: typeof TELEMETRY_V;
  /** A random id per arena open, to tell two tabs or two visits apart. */
  cs: string;
  recs: TelemetryRecord[];
}

/** Rounds to `d` decimals so a record stays small. */
export const round = (x: number, d = 1) => {
  const k = 10 ** d;
  return Math.round(x * k) / k;
};

/** The view change between two (yaw, pitch) pairs in degrees, yaw wrapped. */
export function viewDeltaDeg(yaw0: number, pitch0: number, yaw1: number, pitch1: number): number {
  let dy = (yaw1 - yaw0) % (2 * Math.PI);
  if (dy > Math.PI) dy -= 2 * Math.PI;
  else if (dy < -Math.PI) dy += 2 * Math.PI;
  return (Math.hypot(dy, pitch1 - pitch0) * 180) / Math.PI;
}

export interface FrameWindow {
  frames: number;
  fps: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  long: number;
  viewMaxDeg: number;
  bigTurns: number;
}

const RING = 4096;

/**
 * Frame times and view changes between `take()` calls. Only frames while
 * playing count; a gap in playing (paused, a hidden tab whose animation frames
 * stopped) starts over, so the first frame back is not a long frame.
 */
export class FrameSampler {
  private readonly dts = new Float32Array(RING);
  private n = 0;
  private sum = 0;
  private max = 0;
  private long = 0;
  private viewMax = 0;
  private bigTurns = 0;
  private last = -1;
  private yaw = 0;
  private pitch = 0;

  /**
   * One animation frame at `now` (ms) with the view after it. A `reset` frame
   * (the view set by a respawn) still counts its time but not its turn.
   */
  frame(now: number, yaw: number, pitch: number, playing: boolean, reset = false): void {
    if (!playing) {
      this.last = -1;
      return;
    }
    if (this.last >= 0) {
      const dt = now - this.last;
      if (this.n < RING) this.dts[this.n] = dt;
      this.n++;
      this.sum += dt;
      if (dt > this.max) this.max = dt;
      if (dt > LONG_FRAME_MS) this.long++;
      const d = reset ? 0 : viewDeltaDeg(this.yaw, this.pitch, yaw, pitch);
      if (d > this.viewMax) this.viewMax = d;
      if (d > BIG_TURN_DEG) this.bigTurns++;
    }
    this.last = now;
    this.yaw = yaw;
    this.pitch = pitch;
  }

  /** Forgets the previous frame, so the next one starts a new run (a hidden tab). */
  gap(): void {
    this.last = -1;
  }

  /** The window since the last take, or null when no frame was played; resets. */
  take(): FrameWindow | null {
    const n = this.n;
    if (n === 0) return null;
    const k = Math.min(n, RING);
    const d = Array.from(this.dts.subarray(0, k)).sort((a, b) => a - b);
    const q = (p: number) => d[Math.min(k - 1, Math.floor(p * k))];
    const out: FrameWindow = {
      frames: n,
      fps: round(this.sum > 0 ? (n * 1000) / this.sum : 0),
      p50: round(q(0.5)),
      p95: round(q(0.95)),
      p99: round(q(0.99)),
      max: round(this.max),
      long: this.long,
      viewMaxDeg: round(this.viewMax),
      bigTurns: this.bigTurns,
    };
    this.n = 0;
    this.sum = 0;
    this.max = 0;
    this.long = 0;
    this.viewMax = 0;
    this.bigTurns = 0;
    return out;
  }
}

/** What one frame tells TeleportCapture. */
export interface TurnFrame {
  now: number;
  yaw: number;
  pitch: number;
  /** Alive and playing with the pointer locked (not paused, not dead). */
  playing: boolean;
  /** The view was set by a respawn since the last frame. */
  reset: boolean;
  /** The pointer lock was taken or lost since the last frame. */
  lockChanged: boolean;
}

/**
 * Picks the frames worth a `turn` record: the view moved more than
 * TELEPORT_DEG since the frame before, while playing, with no respawn reset or
 * lock change in between, rate-limited to one per TELEPORT_GAP_MS and
 * TELEPORT_PER_WINDOW per window.
 */
export class TeleportCapture {
  private last = -1;
  private yaw = 0;
  private pitch = 0;
  private lastAt = -Infinity;
  private inWindow = 0;

  /** The frame's turn in degrees when it should be captured, else null. */
  frame(f: TurnFrame): { deg: number; dt: number } | null {
    const prev = this.last;
    const { yaw, pitch } = this;
    this.last = f.playing ? f.now : -1;
    this.yaw = f.yaw;
    this.pitch = f.pitch;
    if (!f.playing || prev < 0 || f.reset || f.lockChanged) return null;
    const deg = viewDeltaDeg(yaw, pitch, f.yaw, f.pitch);
    if (deg <= TELEPORT_DEG) return null;
    if (f.now - this.lastAt < TELEPORT_GAP_MS || this.inWindow >= TELEPORT_PER_WINDOW) return null;
    this.lastAt = f.now;
    this.inWindow++;
    return { deg, dt: f.now - prev };
  }

  /** Starts a new window for TELEPORT_PER_WINDOW. */
  window(): void {
    this.inWindow = 0;
  }
}

/** The move log as `dx,dy,gap,verdict` items, oldest first, cut from the oldest end to MOVES_MAX. */
export function encodeMoves(moves: readonly LoggedMove[]): string {
  const items = moves.map((m) => {
    const gap = Number.isFinite(m.gap) ? round(Math.min(m.gap, 99_999)) : -1;
    const c = (x: number) => (Number.isFinite(x) ? Math.round(x) : 0);
    return `${c(m.dx)},${c(m.dy)},${gap},${m.v}`;
  });
  let s = items.join(' ');
  while (s.length > MOVES_MAX && items.length) {
    items.shift();
    s = items.join(' ');
  }
  return s;
}

/** A stack cut to STACK_MAX characters, with the page origin dropped from every frame. */
export function trimStack(stack: unknown, origin = ''): string | undefined {
  if (typeof stack !== 'string' || !stack) return undefined;
  const s = origin ? stack.split(origin).join('') : stack;
  return s.length > STACK_MAX ? s.slice(0, STACK_MAX) : s;
}

/**
 * The JSON body for `recs`, dropping records from the end until it fits in
 * CLIENT_BODY_MAX bytes (an oversized stack is the usual cause); null when not
 * even one fits.
 */
export function encodeBatch(cs: string, recs: TelemetryRecord[]): string | null {
  const list = recs.slice(0, RECORDS_MAX);
  while (list.length) {
    const body = JSON.stringify({ v: TELEMETRY_V, cs, recs: list } satisfies TelemetryBatch);
    if (new TextEncoder().encode(body).length <= CLIENT_BODY_MAX) return body;
    list.pop();
  }
  return null;
}
