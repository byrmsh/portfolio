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

export interface NetOptions {
  url: string;
  mapHash: number;
  touch: boolean;
  signal: AbortSignal;
}

export class Net {
  private readonly offsets: number[] = [];
  private maxOffset = -Infinity;
  private extraMs = 0;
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

  /** Records one snapshot arrival: offset = server time of its tick minus local arrival time. */
  private arrival(tick: number, at: number): void {
    this.offsets.push(tick * TICK_MS - at);
    if (this.offsets.length > WINDOW) this.offsets.shift();
    let max = -Infinity;
    let min = Infinity;
    for (const o of this.offsets) {
      if (o > max) max = o;
      if (o < min) min = o;
    }
    // The least-delayed arrival in the window is the best clock (a min-filter on delay).
    this.maxOffset = max;
    const jitter = max - min;
    const want = Math.min(MAX_EXTRA_MS, Math.max(0, jitter - TICK_MS));
    this.extraMs += (want - this.extraMs) * 0.1;
  }

  /** Estimated current server tick (fractional), from snapshot arrivals with a min-filter on jitter. */
  serverTick(nowMs: number): number {
    if (this.maxOffset === -Infinity) return 0;
    return (nowMs + this.maxOffset) / TICK_MS;
  }

  /** serverTick − INTERP_DELAY, plus an adaptive extra delay when jitter grows. */
  renderTick(nowMs: number): number {
    return this.serverTick(nowMs) - (INTERP_DELAY_MS + this.extraMs) / TICK_MS;
  }
}
