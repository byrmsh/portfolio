// Client telemetry for the arena: the record shapes the page sends to
// POST /api/arena/telemetry, their limits, and the per-frame sampler. Pure, so
// vitest runs it in node and the server validates against the same field lists.
// Nothing here carries a keystroke, a chat line or a position: only counts,
// timings and aggregate sizes.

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

  /** One animation frame at `now` (ms) with the view after it. */
  frame(now: number, yaw: number, pitch: number, playing: boolean): void {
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
      const d = viewDeltaDeg(this.yaw, this.pitch, yaw, pitch);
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
