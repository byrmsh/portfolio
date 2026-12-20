// The arena socket (plan sections 2.2 and 3.8 to 3.11): HELLO on open,
// WELCOME resolves, every server message goes to its handler, PING is
// answered at once, and the arrival times of snapshots give an estimate of
// the server's tick for interpolation and lag compensation.

import {
  Close,
  decodeServer,
  encodeClient,
  INTERP_DELAY_MS,
  LIMITS,
  PROTOCOL,
  PROTOCOL_MINOR,
  TICK_HZ,
  type InputMsg,
  type NoticeMsg,
  type PresenceMsg,
  type ScoreboardMsg,
  type SnapshotMsg,
  type WelcomeMsg,
} from '@portfolio/arena-core';

const TICK_MS = 1000 / TICK_HZ;
/** Snapshot arrivals kept for the clock estimate (about 2 s). */
const WINDOW = 60;
/** The clock offset moves at most this far (ms) per snapshot: 1 ms in 33, a 3 % time warp. */
const SLEW_MS = 1;
/** An offset error past this (ms) snaps instead of slewing. */
const SNAP_MS = 250;
/** Extra render delay ceiling when arrivals get jittery (ms). */
const MAX_EXTRA_MS = 100;
/** Retry delays: 0.5, 1, 2, 4, then 8 s until the 60 s budget is spent. */
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];

export interface NetHandlers {
  welcome(m: WelcomeMsg): void;
  snapshot(m: SnapshotMsg, arrivalMs: number): void;
  presence(m: PresenceMsg): void;
  scoreboard(m: ScoreboardMsg): void;
  notice(m: NoticeMsg): void;
  closed(code: number): void;
}

/** Codes a reconnect can fix: an abnormal drop, a restart, a server hiccup (1011, 1013), and 4003 when the page is newer than the server (it is rolling out). The caller passes 4003 only in that direction. */
const RETRYABLE = new Set([1006, 1011, 1012, 1013, Close.Mismatch]);
/** Status said offline, or the socket failed before opening. */
export const OFFLINE = 0;

/** Reconnect policy: the delay in ms before the next try, or null to give up and show the error card. elapsedMs runs from the first failure of this outage. */
export function shouldRetry(code: number, elapsedMs: number): number | null {
  if (code !== OFFLINE && !RETRYABLE.has(code)) return null;
  if (elapsedMs >= LIMITS.reconnectBudgetMs) return null;
  let at = 0;
  for (const step of BACKOFF_MS) {
    at += step;
    if (elapsedMs < at) return step;
  }
  return BACKOFF_MS[BACKOFF_MS.length - 1];
}

/**
 * Maps local time to server ticks from snapshot arrivals. The target offset
 * (server time of a tick minus its local arrival) is the least-delayed arrival
 * of the last WINDOW, a min-filter on delay. The applied offset slews toward
 * it by at most SLEW_MS per arrival instead of jumping, so the render tick
 * never steps when the best arrival leaves the window or a quick one comes in
 * (a jump of a few ms moved every remote player at once). Only an error past
 * SNAP_MS (a reconnect, a long stall) snaps.
 */
export class RenderClock {
  private readonly offsets: number[] = [];
  private offset = -Infinity;
  private extraMs = 0;
  private lastAt = -1;
  private gapMax = 0;
  /** The spread of the window's arrival offsets (ms): how much snapshot delay varies. */
  jitterMs = 0;

  /** The largest gap between two snapshot arrivals since the last call (ms); resets. */
  takeGapMax(): number {
    const g = this.gapMax;
    this.gapMax = 0;
    return g;
  }

  arrival(tick: number, at: number): void {
    if (this.lastAt >= 0) this.gapMax = Math.max(this.gapMax, at - this.lastAt);
    this.lastAt = at;
    this.offsets.push(tick * TICK_MS - at);
    if (this.offsets.length > WINDOW) this.offsets.shift();
    let max = -Infinity;
    let min = Infinity;
    for (const o of this.offsets) {
      if (o > max) max = o;
      if (o < min) min = o;
    }
    const err = max - this.offset;
    if (!Number.isFinite(err) || Math.abs(err) > SNAP_MS) this.offset = max;
    else this.offset += Math.max(-SLEW_MS, Math.min(SLEW_MS, err));
    // Delay to cover the spread of arrivals: the jitter beyond one tick, eased in and out.
    const jitter = (this.jitterMs = max - min);
    const want = Math.min(MAX_EXTRA_MS, Math.max(0, jitter - TICK_MS));
    this.extraMs += (want - this.extraMs) * 0.1;
  }

  serverTick(nowMs: number): number {
    if (this.offset === -Infinity) return 0;
    return (nowMs + this.offset) / TICK_MS;
  }

  renderTick(nowMs: number): number {
    return this.serverTick(nowMs) - (INTERP_DELAY_MS + this.extraMs) / TICK_MS;
  }
}

export interface NetOptions {
  url: string;
  mapHash: number;
  touch: boolean;
  signal: AbortSignal;
  /** Every close of this socket, before or after WELCOME, for telemetry. */
  onClose?: (code: number, reason: string, clean: boolean) => void;
}

export class Net {
  private readonly clock = new RenderClock();
  private closedCode: number | null = null;

  private constructor(private readonly ws: WebSocket) {}

  /** Opens the socket and resolves on WELCOME; rejects with { code } if it closes first. */
  static open(o: NetOptions, h: NetHandlers): Promise<Net> {
    return new Promise((resolve, reject) => {
      if (o.signal.aborted) return reject(new Error('aborted'));
      let ws: WebSocket;
      try {
        ws = new WebSocket(o.url, [PROTOCOL]);
      } catch {
        return reject(Object.assign(new Error('closed'), { code: OFFLINE }));
      }
      ws.binaryType = 'arraybuffer';
      const net = new Net(ws);
      let welcomed = false;
      o.signal.addEventListener('abort', () => net.close(), { once: true });
      ws.addEventListener('open', () => {
        ws.send(
          encodeClient({
            type: 'hello',
            minor: PROTOCOL_MINOR,
            mapHash: o.mapHash,
            flags: o.touch ? 1 : 0,
          }),
        );
      });
      ws.addEventListener('message', (e: MessageEvent) => {
        if (!(e.data instanceof ArrayBuffer)) return;
        const at = performance.now();
        let msg;
        try {
          msg = decodeServer(e.data);
        } catch {
          return; // a newer server's message this page cannot read; 4003 follows
        }
        switch (msg.type) {
          case 'welcome':
            welcomed = true;
            h.welcome(msg);
            resolve(net);
            return;
          case 'snapshot':
            net.arrival(msg.tick, at);
            h.snapshot(msg, at);
            return;
          case 'presence':
            return h.presence(msg);
          case 'scoreboard':
            return h.scoreboard(msg);
          case 'notice':
            return h.notice(msg);
          case 'ping':
            ws.send(encodeClient({ type: 'pong', nonce: msg.nonce }));
            return;
        }
      });
      ws.addEventListener('close', (e: CloseEvent) => {
        const code = e.code || 1006;
        net.closedCode = code;
        o.onClose?.(code, e.reason, e.wasClean);
        if (!welcomed) reject(Object.assign(new Error('closed'), { code }));
        else h.closed(code);
      });
    });
  }

  get isOpen(): boolean {
    return this.closedCode === null && this.ws.readyState === WebSocket.OPEN;
  }

  private sendBytes(b: Uint8Array): void {
    if (this.isOpen) this.ws.send(b);
  }

  send(m: InputMsg): void {
    this.sendBytes(encodeClient(m));
  }
  respawn(): void {
    this.sendBytes(encodeClient({ type: 'respawn' }));
  }
  quick(index: number): void {
    this.sendBytes(encodeClient({ type: 'quick', index }));
  }
  close(): void {
    if (this.closedCode === null) this.closedCode = 1000;
    try {
      this.ws.close(1000);
    } catch {
      // already closing
    }
  }

  private arrival(tick: number, at: number): void {
    this.clock.arrival(tick, at);
  }

  /** Snapshot jitter and the largest arrival gap since the last call (ms), for telemetry. */
  arrivalStats(): { jitterMs: number; gapMaxMs: number } {
    return { jitterMs: this.clock.jitterMs, gapMaxMs: this.clock.takeGapMax() };
  }

  /** Estimated current server tick (fractional); see RenderClock. */
  serverTick(nowMs: number): number {
    return this.clock.serverTick(nowMs);
  }

  /** serverTick minus INTERP_DELAY, plus an adaptive extra delay when jitter grows. */
  renderTick(nowMs: number): number {
    return this.clock.renderTick(nowMs);
  }
}
