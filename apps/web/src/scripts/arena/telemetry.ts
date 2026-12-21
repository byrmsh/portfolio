// The arena's client telemetry (lib/arena/telemetry.ts has the shapes): while
// the arena is open it records uncaught errors, WebGL context loss, socket
// closes and pointer-lock errors, and every FLUSH_MS while playing a stats
// sample; it sends them to POST /api/arena/telemetry, and once more on page
// hide. A failed send is dropped. After a 401, 403 or 404 (signed out, or the
// arena hidden) it stops sending for the rest of the session.

import { Frustum, Matrix4, Vector3, type Camera, type WebGLRenderer } from 'three';
import {
  encodeBatch,
  encodeMoves,
  FLUSH_MS,
  FrameSampler,
  RECORDS_MAX,
  round,
  TeleportCapture,
  trimStack,
  type TelemetryRecord,
} from '../../lib/arena/telemetry';
import type { LoggedMove, LookDrops } from '../../lib/arena/look';

const URL_PATH = '/api/arena/telemetry';
/** Distinct error messages kept per session; repeats only bump a count. */
const ERRORS_MAX = 20;

export interface TelemetrySource {
  renderer: WebGLRenderer;
  canvas: HTMLCanvasElement;
  camera: Camera;
  touch: boolean;
  quality: string;
  signal: AbortSignal;
  /** Cumulative counters; telemetry reports the change per window. */
  predict(): { corrections: number; snaps: number; errors: readonly number[] };
  interp(): { interp: number; extrap: number; hold: number };
  /** The LookFilter's counters; telemetry zeroes the `max*` fields after each window. */
  look(): LookDrops;
  /** The LookFilter's last raw moves, oldest first, and how many lock changes it has seen. */
  moves(): LoggedMove[];
  lockChanges(): number;
  /** How many times something other than the mouse (a respawn) has set the view. */
  viewResets(): number;
  /** The largest turn between a click and the input that carried it since the last call (degrees). */
  clickTurn(): number;
  /** Whether the last pointer lock was taken with unadjustedMovement, or null when unknown. */
  unadjusted(): boolean | null;
  /** Whether the last requestPointerLock returned a Promise, or null before one. */
  lockPromise(): boolean | null;
  /** The look sensitivity setting, so counts convert to degrees. */
  sensitivity(): number;
  /** The snapshot spread and the largest gap between snapshots since the last call (ms), or null with no socket. */
  net(): { jitterMs: number; gapMaxMs: number } | null;
  /** Remote players as drawn this frame. */
  players(): readonly { x: number; y: number; z: number }[];
}

type Counters = {
  corrections: number;
  snaps: number;
  interp: number;
  extrap: number;
  hold: number;
  settle: number;
  spikes: number;
  kept: number;
  opp: number;
};

export class Telemetry {
  private readonly cs = Math.random().toString(36).slice(2, 10);
  private readonly t0 = performance.now();
  private readonly sampler = new FrameSampler();
  private readonly capture = new TeleportCapture();
  /** Counters as of the last frame, and when they last changed, for the teleport capture. */
  private seen = { resets: 0, locks: 0, snaps: 0 };
  private resetAt = -1;
  private lockAt = -1;
  private frameAt = -1;
  private readonly queue: TelemetryRecord[] = [];
  private readonly errors = new Map<string, TelemetryRecord<'err'>>();
  private prev: Counters;
  private rttMs: number | null = null;
  private locks = 0;
  private unlocks = 0;
  private lockErrors = 0;
  private hiddenMs = 0;
  private hiddenAt: number | null = null;
  private off = false;
  private stopped = false;
  private readonly timer: number;

  constructor(private readonly s: TelemetrySource) {
    this.prev = this.counters();
    const { signal } = s;
    window.addEventListener(
      'error',
      (e) => this.error('error', e.error, e.message, e.filename, e.lineno, e.colno),
      { signal },
    );
    window.addEventListener('unhandledrejection', (e) => this.error('rejection', e.reason), {
      signal,
    });
    s.canvas.addEventListener(
      'webglcontextlost',
      () => this.push({ t: 'gl', at: this.at(), ev: 'lost' }),
      {
        signal,
      },
    );
    s.canvas.addEventListener(
      'webglcontextrestored',
      () => this.push({ t: 'gl', at: this.at(), ev: 'restored' }),
      { signal },
    );
    document.addEventListener(
      'pointerlockchange',
      () => (document.pointerLockElement === s.canvas ? this.locks++ : this.unlocks++),
      { signal },
    );
    document.addEventListener(
      'pointerlockerror',
      () => {
        this.lockErrors++;
        if (this.lockErrors <= 5) this.push({ t: 'lock', at: this.at(), ev: 'error' });
      },
      { signal },
    );
    document.addEventListener(
      'visibilitychange',
      () => {
        const now = performance.now();
        if (document.hidden) {
          this.hiddenAt = now;
          this.sample();
          this.flush(true);
        } else if (this.hiddenAt !== null) {
          this.hiddenMs += now - this.hiddenAt;
          this.hiddenAt = null;
          this.sampler.gap();
        }
      },
      { signal },
    );
    this.timer = window.setInterval(() => {
      this.sample();
      this.flush(false);
    }, FLUSH_MS);
    this.push(this.env());
  }

  /**
   * Once per animation frame, after the camera is set. `counted` frames go
   * into the stats (playing or dead); `live` ones (alive and playing) can be
   * captured as a teleport.
   */
  frame(now: number, yaw: number, pitch: number, counted: boolean, live: boolean): void {
    const resets = this.s.viewResets();
    const locks = this.s.lockChanges();
    const snaps = this.s.predict().snaps;
    const reset = resets !== this.seen.resets;
    const lockChanged = locks !== this.seen.locks;
    const snap = snaps !== this.seen.snaps;
    this.seen = { resets, locks, snaps };
    if (reset) this.resetAt = now;
    if (lockChanged) this.lockAt = now;
    this.sampler.frame(now, yaw, pitch, counted, reset);
    const prevFrame = this.frameAt;
    this.frameAt = now;
    const hit = this.capture.frame({ now, yaw, pitch, playing: live, reset, lockChanged });
    if (hit) this.turn(now, prevFrame, hit.deg, hit.dt, snap);
  }

  private turn(now: number, prevFrame: number, deg: number, dt: number, snap: boolean): void {
    const moves = this.s.moves();
    const newest = moves.length ? moves[moves.length - 1].at : NaN;
    // Mousemove timeStamps and animation frame times share the page's clock.
    const inFrame = moves.filter((m) => m.at > prevFrame && m.at <= now).length;
    this.push({
      t: 'turn',
      at: this.at(),
      deg: round(deg),
      dt: round(dt),
      moves: encodeMoves(moves),
      mvAge: Number.isFinite(newest) ? round(now - newest) : undefined,
      inFrame,
      snap,
      lockMs: this.lockAt >= 0 ? Math.round(now - this.lockAt) : -1,
      resetMs: this.resetAt >= 0 ? Math.round(now - this.resetAt) : -1,
      sens: round(this.s.sensitivity(), 2),
      dpr: window.devicePixelRatio,
      vw: window.innerWidth,
      vh: window.innerHeight,
      ow: window.outerWidth,
      oh: window.outerHeight,
    });
  }

  /** This player's ping from the scoreboard (ms). */
  rtt(ms: number): void {
    this.rttMs = ms;
  }

  wsClose(code: number, reason: string, clean: boolean): void {
    this.push({ t: 'ws', at: this.at(), code, reason, clean });
  }

  /** The last sample and a final send; called once as the arena closes. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    window.clearInterval(this.timer);
    this.sample();
    this.flush(true);
  }

  private at(): number {
    return Math.round(performance.now() - this.t0);
  }

  private push(r: TelemetryRecord): void {
    if (this.off || this.queue.length >= RECORDS_MAX) return;
    this.queue.push(r);
  }

  private error(
    kind: string,
    err: unknown,
    message?: string,
    src?: string,
    line?: number,
    col?: number,
  ) {
    const e = err as { message?: unknown; stack?: unknown } | null;
    const msg = String(
      (e && typeof e === 'object' ? e.message : undefined) ?? message ?? err ?? '',
    ).slice(0, 500);
    const key = `${kind}:${msg}`;
    const seen = this.errors.get(key);
    if (seen) {
      // Still queued: count the repeat. Already sent: queue it again with a fresh count.
      if (seen.n === 0) {
        seen.at = this.at();
        this.push(seen);
      }
      seen.n = (seen.n ?? 0) + 1;
      return;
    }
    if (this.errors.size >= ERRORS_MAX) return;
    const rec: TelemetryRecord<'err'> = {
      t: 'err',
      at: this.at(),
      kind,
      msg,
      stack: trimStack(e && typeof e === 'object' ? e.stack : undefined, location.origin),
      src: src ? src.replace(location.origin, '').slice(0, 300) : undefined,
      line: line || undefined,
      col: col || undefined,
      n: 1,
    };
    this.errors.set(key, rec);
    // Queued now; a repeat before the send updates the queued record's count.
    this.push(rec);
  }

  private counters(): Counters {
    const p = this.s.predict();
    const i = this.s.interp();
    const l = this.s.look();
    return {
      corrections: p.corrections,
      snaps: p.snaps,
      interp: i.interp,
      extrap: i.extrap,
      hold: i.hold,
      settle: l.settle,
      spikes: l.spikes,
      kept: l.kept,
      opp: l.opp,
    };
  }

  private sample(): void {
    this.capture.window();
    const w = this.sampler.take();
    const now = this.counters();
    const prev = this.prev;
    this.prev = now;
    const look = this.s.look();
    const { max: lookMax, maxDx, maxDy, maxGap, maxLock } = look;
    look.max = look.maxDx = look.maxDy = look.maxGap = look.maxLock = 0;
    const clickTurn = this.s.clickTurn();
    if (!w) return;
    const d = (k: keyof Counters) => Math.max(0, now[k] - prev[k]);
    const corrections = d('corrections');
    const errs = this.s.predict().errors;
    let corrMax = 0;
    for (let i = Math.max(0, errs.length - corrections); i < errs.length; i++)
      corrMax = Math.max(corrMax, errs[i]);
    const net = this.s.net();
    const hidden = this.hiddenMs;
    this.hiddenMs = 0;
    this.push({
      t: 'stats',
      at: this.at(),
      win: FLUSH_MS,
      ...w,
      lookSettle: d('settle'),
      lookSpikes: d('spikes'),
      lookMax: Math.round(lookMax),
      lookKept: d('kept'),
      lookOpp: d('opp'),
      lookMaxDx: lookMax > 0 ? Math.round(maxDx) : undefined,
      lookMaxDy: lookMax > 0 ? Math.round(maxDy) : undefined,
      lookMaxGap: lookMax > 0 ? round(Math.min(maxGap, 600_000)) : undefined,
      lookMaxLock: lookMax > 0 ? Math.round(Math.min(maxLock, 3_600_000)) : undefined,
      sens: round(this.s.sensitivity(), 2),
      clickTurnDeg: round(clickTurn),
      corrections,
      corrMaxM: round(corrMax, 3),
      snaps: d('snaps'),
      rtt: this.rttMs ?? undefined,
      jitter: net ? round(net.jitterMs) : undefined,
      gapMax: net ? round(net.gapMaxMs) : undefined,
      interp: d('interp'),
      extrap: d('extrap'),
      hold: d('hold'),
      inView: this.inView(),
      locks: this.locks,
      unlocks: this.unlocks,
      lockErrors: this.lockErrors,
      unadj: this.s.unadjusted() ?? undefined,
      lockP: this.s.lockPromise() ?? undefined,
      hidden: Math.round(hidden),
    });
    this.locks = this.unlocks = this.lockErrors = 0;
  }

  private inView(): number {
    const cam = this.s.camera;
    const f = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
    );
    const v = new Vector3();
    let n = 0;
    for (const p of this.s.players()) if (f.containsPoint(v.set(p.x, p.y + 1, p.z))) n++;
    return n;
  }

  private env(): TelemetryRecord<'env'> {
    const gl = this.s.renderer.getContext();
    let gpu = '';
    let gpuVendor = '';
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
      gpuVendor = String(gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR) ?? '');
    } catch {
      // a lost context answers nothing
    }
    const nav = navigator as Navigator & {
      deviceMemory?: number;
      userAgentData?: { platform?: string };
    };
    return {
      t: 'env',
      at: this.at(),
      ua: navigator.userAgent.slice(0, 300),
      platform: (nav.userAgentData?.platform || navigator.platform || '').slice(0, 60),
      dpr: window.devicePixelRatio,
      vw: window.innerWidth,
      vh: window.innerHeight,
      ow: window.outerWidth,
      oh: window.outerHeight,
      sw: screen.width,
      sh: screen.height,
      gpu: gpu.slice(0, 200),
      gpuVendor: gpuVendor.slice(0, 120),
      webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
      cores: navigator.hardwareConcurrency || undefined,
      mem: nav.deviceMemory,
      touch: this.s.touch,
      quality: this.s.quality,
    };
  }

  /** Sends the queue; `last` uses sendBeacon, which outlives the page. */
  private flush(last: boolean): void {
    if (this.off || !this.queue.length) return;
    const body = encodeBatch(this.cs, this.queue);
    this.queue.length = 0;
    for (const [k, r] of this.errors) if (r.n) this.errors.set(k, { ...r, n: 0 });
    if (!body) return;
    if (last && navigator.sendBeacon?.(URL_PATH, new Blob([body], { type: 'application/json' })))
      return;
    try {
      void fetch(URL_PATH, {
        method: 'POST',
        body,
        keepalive: true,
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
      })
        .then((r) => {
          if (r.status === 401 || r.status === 403 || r.status === 404) this.off = true;
        })
        .catch(() => undefined);
    } catch {
      // dropped
    }
  }
}
