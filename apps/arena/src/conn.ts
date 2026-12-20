// One accepted socket, from the upgrade to its close. Every close the server
// initiates goes through close(), which counts it and feeds the auto-ban.

import { LIMITS, type SessionRecord } from '@portfolio/arena-core';
import type { WebSocket } from 'ws';
import type { Player } from './player.ts';

export type ConnState = 'auth' | 'admitted' | 'joined' | 'closed';

export interface ConnHooks {
  onClose(conn: Conn, code: number, byServer: boolean): void;
  countOut(type: string, bytes: number): void;
}

export class Conn {
  state: ConnState = 'auth';
  session: SessionRecord | null = null;
  player: Player | null = null;
  touch = false;
  /** Messages received, valid or not (the test harness waits on it). */
  received = 0;
  /** Messages that arrived before the session read finished. */
  readonly early: Buffer[] = [];
  private finished = false;
  cancelHello: () => void = () => {};
  private tokens: number = LIMITS.msgBurst;
  private tokensAt = -1;
  private refusedAt = -Infinity;
  private refused = 0;

  constructor(
    readonly ws: WebSocket,
    readonly ip: string,
    private readonly hooks: ConnHooks,
  ) {
    ws.on('close', (code: number) => this.finish(code, false));
  }

  /** The per-connection message bucket: 'ok', 'drop' (over the rate), or 'close' (too many drops in a second). */
  take(now: number): 'ok' | 'drop' | 'close' {
    if (this.tokensAt >= 0)
      this.tokens = Math.min(
        LIMITS.msgBurst,
        this.tokens + ((now - this.tokensAt) / 1000) * LIMITS.msgRate,
      );
    this.tokensAt = now;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return 'ok';
    }
    if (now - this.refusedAt >= 1000) {
      this.refusedAt = now;
      this.refused = 0;
    }
    return ++this.refused >= LIMITS.msgRefusedPerS ? 'close' : 'drop';
  }

  get open(): boolean {
    return this.state !== 'closed';
  }

  /** Copies bytes: ws keeps a reference to the buffer until the socket has written it. */
  send(bytes: Uint8Array, type: string): void {
    if (!this.open || this.ws.readyState !== this.ws.OPEN) return;
    this.ws.send(Buffer.from(bytes), { binary: true });
    this.hooks.countOut(type, bytes.length);
  }

  close(code: number): void {
    if (!this.open) return;
    this.finish(code, true);
    try {
      this.ws.close(code);
    } catch {
      this.ws.terminate();
    }
  }

  /** Drops the socket without a close handshake (a reader too slow to take one). */
  terminate(code: number): void {
    if (!this.open) return;
    this.finish(code, true);
    this.ws.terminate();
  }

  private finish(code: number, byServer: boolean): void {
    if (this.finished) return;
    this.finished = true;
    this.state = 'closed';
    this.cancelHello();
    this.hooks.onClose(this, code, byServer);
  }
}
