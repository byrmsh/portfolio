// In-process test harness: the arena on port 0 with the manual clock and the
// memory Kv, and headless ws bots that speak arena.v1.

import { randomBytes } from 'node:crypto';
import {
  decodeServer,
  encodeClient,
  PROTOCOL,
  PROTOCOL_MINOR,
  sessionKey,
  type ArenaMap,
  type ClientMsg,
  type InputMsg,
  type ServerMsg,
  type SnapshotMsg,
} from '@portfolio/arena-core';
import WebSocket from 'ws';
import { createArena, TICK_MS, type Arena } from '../src/arena.ts';
import { ManualClock } from '../src/clock.ts';
import type { ArenaConfig } from '../src/config.ts';
import { MemoryKv } from '../src/kv.ts';
import { hashSid } from '../src/session.ts';
import type { TickLimits } from '../src/tick.ts';

export const ORIGIN = 'http://127.0.0.1:4321';
export const ADMIN = 48856944;
export const COOKIE = 'arena_sid';
const DAY_S = 86400;
/** Older snapshots are dropped from a bot's queue so long runs stay small. */
const MAX_QUEUED_SNAPSHOTS = 200;

type Msg<T extends ServerMsg['type']> = Extract<ServerMsg, { type: T }>;

export class HttpRefused extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export async function until(cond: () => boolean, what = 'condition', ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 1));
  }
}

export interface ConnectOpts {
  cookie?: string | null;
  origin?: string | null;
  ip?: string;
  protocols?: string[];
  path?: string;
}

export class Bot {
  readonly ws: WebSocket;
  private readonly inbox: ServerMsg[] = [];
  private queuedSnapshots = 0;
  closeCode: number | null = null;
  readonly closed: Promise<number>;
  opened: Promise<void>;
  sent = 0;
  seq = 0;
  you = -1;
  last: SnapshotMsg | null = null;
  /** Input sent on every harness step while set. */
  held: Partial<InputMsg> | null = null;
  /** When false, step() does not wait for this bot's snapshots. */
  reading = true;

  constructor(
    readonly harness: Harness,
    readonly gid: number,
    opts: ConnectOpts,
  ) {
    const headers: Record<string, string> = {
      'cf-connecting-ip': opts.ip ?? `10.0.0.${(gid % 250) + 1}`,
    };
    if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
    if (opts.cookie) headers.cookie = `${COOKIE}=${opts.cookie}`;
    this.ws = new WebSocket(
      `ws://127.0.0.1:${harness.port}${opts.path ?? '/arena/ws'}`,
      opts.protocols ?? [PROTOCOL],
      {
        headers,
      },
    );
    this.opened = new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('unexpected-response', (_req, res) =>
        reject(new HttpRefused(res.statusCode ?? 0)),
      );
      this.ws.once('error', reject);
    });
    this.opened.catch(() => {});
    this.closed = new Promise((resolve) => {
      this.ws.on('close', (code) => {
        this.closeCode = code;
        resolve(code);
      });
    });
    this.ws.on('error', () => {});
    this.ws.on('message', (data: Buffer) => {
      const msg = decodeServer(new Uint8Array(data));
      if (msg.type === 'snapshot') this.last = msg;
      if (msg.type === 'welcome') this.you = msg.you;
      this.inbox.push(msg);
      if (msg.type === 'snapshot' && ++this.queuedSnapshots > MAX_QUEUED_SNAPSHOTS) {
        this.inbox.splice(
          this.inbox.findIndex((m) => m.type === 'snapshot'),
          1,
        );
        this.queuedSnapshots--;
      }
    });
  }

  get open(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  send(msg: ClientMsg): void {
    this.raw(encodeClient(msg));
  }

  raw(bytes: Uint8Array | string): void {
    this.ws.send(bytes);
    this.sent++;
  }

  hello(o: Partial<{ minor: number; mapHash: number; flags: number }> = {}): void {
    this.send({
      type: 'hello',
      minor: PROTOCOL_MINOR,
      mapHash: this.harness.arena.room.hash,
      flags: 0,
      ...o,
    });
  }

  /** Sends one INPUT with the next seq. */
  input(o: Partial<InputMsg> = {}): void {
    this.seq = (this.seq + 1) & 0xffff;
    this.send({
      type: 'input',
      seq: this.seq,
      viewTick: this.harness.arena.room.tick,
      viewFrac: 0,
      buttons: 0,
      yaw: 0,
      pitch: 0,
      forward: 0,
      side: 0,
      weapon: 1,
      ...o,
    });
  }

  hold(o: Partial<InputMsg> | null): void {
    this.held = o;
  }

  /** The next message of this type (earlier messages of other types stay queued). */
  async next<T extends ServerMsg['type']>(type: T, ms = 3000): Promise<Msg<T>> {
    let found: Msg<T> | undefined;
    await until(
      () => {
        const i = this.inbox.findIndex((m) => m.type === type);
        if (i >= 0) found = this.take(i) as Msg<T>;
        return found !== undefined || this.closeCode !== null;
      },
      `${type} for bot ${this.gid}`,
      ms,
    );
    if (!found) throw new Error(`bot ${this.gid} closed (${this.closeCode}) before ${type}`);
    return found;
  }

  private take(i: number): ServerMsg {
    const m = this.inbox.splice(i, 1)[0];
    if (m.type === 'snapshot') this.queuedSnapshots--;
    return m;
  }

  /** Every queued message of this type, removed from the queue. */
  drain<T extends ServerMsg['type']>(type: T): Msg<T>[] {
    const out: Msg<T>[] = [];
    for (let i = 0; i < this.inbox.length; ) {
      if (this.inbox[i].type === type) out.push(this.take(i) as Msg<T>);
      else i++;
    }
    return out;
  }

  /** Waits for the close and returns its code. */
  async closedWith(ms = 3000): Promise<number> {
    await until(() => this.closeCode !== null, `close of bot ${this.gid}`, ms);
    return this.closeCode!;
  }

  /** Joins: HELLO, then waits for WELCOME and the full snapshot. */
  async join(): Promise<this> {
    await this.opened;
    this.hello();
    await this.next('welcome');
    await until(() => this.last !== null, 'join snapshot');
    return this;
  }

  step(n = 1): Promise<void> {
    return this.harness.step(n);
  }

  close(): void {
    this.ws.close();
  }
}

export interface HarnessOpts {
  config?: Partial<ArenaConfig>;
  limits?: Partial<TickLimits>;
  map?: ArenaMap;
}

/** A flat 600 m square with no statics: room to run in a straight line for 10 s. */
export const OPEN_MAP: ArenaMap = {
  format: 1,
  version: '0badc0de',
  plan: null,
  bounds: { minX: -300, minY: 0, minZ: -300, maxX: 300, maxY: 30, maxZ: 300 },
  statics: [],
  spawns: [
    { x: -100, z: 0, yaw: 0 },
    { x: 100, z: 0, yaw: 0 },
  ],
  pickups: [],
  props: [],
};

export class Harness {
  readonly clock = new ManualClock();
  readonly kv = new MemoryKv(this.clock);
  readonly arena: Arena;
  readonly bots: Bot[] = [];
  port = 0;
  metricsPort = 0;
  private nextGid = 1000;

  constructor(opts: HarnessOpts = {}) {
    const config: ArenaConfig = {
      host: '127.0.0.1',
      port: 0,
      metricsPort: 0,
      redisUrl: 'redis://unused',
      allowedOrigin: ORIGIN,
      sessionCookie: COOKIE,
      mode: '1',
      maxPlayers: 16,
      minAccountAgeDays: 30,
      admins: new Set([ADMIN]),
      testMode: true,
      ...opts.config,
    };
    this.arena = createArena({
      config,
      kv: this.kv,
      clock: this.clock,
      limits: opts.limits,
      map: opts.map,
    });
  }

  static async start(opts: HarnessOpts = {}): Promise<Harness> {
    const h = new Harness(opts);
    const ports = await h.arena.listen();
    h.port = ports.port;
    h.metricsPort = ports.metricsPort;
    h.arena.start();
    return h;
  }

  /** Writes a session as the web does and returns the raw cookie value. */
  session(o: { gid?: number; login?: string; ageDays?: number } = {}): {
    sid: string;
    gid: number;
  } {
    const gid = o.gid ?? this.nextGid++;
    const sid = randomBytes(32).toString('base64url');
    const now = this.clock.now() / 1000;
    this.kv.hset(
      sessionKey(hashSid(sid)),
      {
        gid: String(gid),
        login: o.login ?? `user-${gid}`,
        avatar: '',
        createdAt: String(Math.floor(now - (o.ageDays ?? 365) * DAY_S)),
        since: String(Math.floor(now)),
      },
      7 * DAY_S,
    );
    return { sid, gid };
  }

  /** Opens a socket; with no cookie given, a fresh session is made for it. */
  connect(opts: ConnectOpts & { gid?: number } = {}): Bot {
    let gid = opts.gid ?? -1;
    let cookie = opts.cookie;
    if (cookie === undefined) {
      const s = this.session({ gid: opts.gid });
      cookie = s.sid;
      gid = s.gid;
    }
    const bot = new Bot(this, gid, { ...opts, cookie });
    this.bots.push(bot);
    return bot;
  }

  /** A signed-in bot that has joined the room. */
  async joined(opts: ConnectOpts & { gid?: number } = {}): Promise<Bot> {
    return this.connect(opts).join();
  }

  serverConn(bot: Bot) {
    return this.arena.room.byGid.get(bot.gid);
  }

  /** Lets in-flight messages reach the server. */
  async flush(): Promise<void> {
    for (const bot of this.bots) {
      if (!bot.open) continue;
      const conn = this.serverConn(bot);
      if (conn)
        await until(
          () => !conn.open || conn.received >= bot.sent,
          `server receipt from bot ${bot.gid}`,
        );
    }
  }

  /** n ticks: each tick sends held inputs, waits for them to arrive, advances the clock one tick and waits for the snapshots. */
  async step(n = 1): Promise<void> {
    for (let i = 0; i < n; i++) {
      for (const bot of this.bots) if (bot.open && bot.held) bot.input(bot.held);
      await this.flush();
      this.clock.advance(TICK_MS);
      const tick = this.arena.room.tick;
      for (const bot of this.bots) {
        const p = this.serverConn(bot)?.player;
        if (!bot.reading || !p || !p.conn?.open || p.needFull) continue;
        await until(
          () => !bot.open || (bot.last?.tick ?? -1) >= tick,
          `snapshot ${tick} for bot ${bot.gid}`,
        );
      }
    }
  }

  /** Advances the clock by ms at once (every timer due on the way runs), without sending inputs. */
  async advance(ms: number): Promise<void> {
    await this.flush();
    this.clock.advance(ms);
    await new Promise((r) => setTimeout(r, 5));
  }

  async close(): Promise<void> {
    for (const bot of this.bots) bot.ws.terminate();
    await this.arena.close();
  }
}
