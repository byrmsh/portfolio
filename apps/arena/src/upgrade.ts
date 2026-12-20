// The upgrade path in the order of plan section 2.2. Before the upgrade only
// transport problems get plain HTTP (400, 403, 429, 503); every application
// refusal accepts the socket and closes it with a code the browser can read.

import type { IncomingMessage } from 'node:http';
import { STATUS_CODES } from 'node:http';
import { isIPv4, isIPv6 } from 'node:net';
import type { Duplex } from 'node:stream';
import { ArenaKeys, Close, LIMITS, PROTOCOL } from '@portfolio/arena-core';
import type { WebSocketServer } from 'ws';
import type { Bans } from './bans.ts';
import type { Clock } from './clock.ts';
import type { ArenaConfig } from './config.ts';
import { Conn, type ConnHooks } from './conn.ts';
import type { Kv } from './kv.ts';
import type { Metrics } from './metrics.ts';
import type { Room } from './room.ts';
import { lookupSession, readCookie } from './session.ts';

export const WS_PATH = '/arena/ws';
/** Messages a client may send before its session read finishes (HELLO, maybe a PONG); more is a protocol error. */
const EARLY_MAX = 4;
/** The close code of a handshake with no HELLO within LIMITS.helloTimeoutMs. */
export const HELLO_TIMEOUT = 1013;

export interface UpgradeCtx {
  config: ArenaConfig;
  kv: Kv;
  clock: Clock;
  metrics: Metrics;
  room: Room;
  bans: Bans;
  wss: WebSocketServer;
  conns: Set<Conn>;
  ipCount: Map<string, number>;
  hooks: ConnHooks;
  draining(): boolean;
  onMessage(conn: Conn, data: Buffer, isBinary: boolean, replayed?: boolean): void;
}

function refuse(ctx: UpgradeCtx, socket: Duplex, status: number, reason: string): void {
  ctx.metrics.rejects.inc({ reason });
  if (socket.writable) {
    socket.end(
      `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
  }
  socket.destroy();
}

/**
 * Cf-Connecting-Ip (Cloudflare overwrites it at the edge), else the peer address, as the
 * key of the per-IP cap and the auth-failure count: an IPv6 address by its /64, since one
 * subscriber holds the whole prefix; an IPv4-mapped one as plain IPv4.
 */
export function clientIp(req: IncomingMessage): string {
  const h = req.headers['cf-connecting-ip'];
  const v = (Array.isArray(h) ? h[0] : h)?.trim();
  return ipKey(v && v.length <= 64 ? v : (req.socket.remoteAddress ?? 'unknown'));
}

export function ipKey(addr: string): string {
  const a = addr.replace(/%.*$/, '').toLowerCase();
  if (!isIPv6(a)) return a;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped && isIPv4(mapped[1])) return mapped[1];
  const [head, tail] = a.includes('::') ? a.split('::') : [a, null];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  // An embedded IPv4 tail sits past the /64, so only its count of groups matters.
  const groups = (g: string[]) => g.reduce((n, x) => n + (x.includes('.') ? 2 : 1), 0);
  const full =
    tail === null
      ? left
      : [...left, ...new Array(8 - groups(left) - groups(right)).fill('0'), ...right];
  return `${full
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(':')}::/64`;
}

export function releaseIp(ctx: UpgradeCtx, ip: string): void {
  const n = (ctx.ipCount.get(ip) ?? 1) - 1;
  if (n <= 0) ctx.ipCount.delete(ip);
  else ctx.ipCount.set(ip, n);
}

export async function handleUpgrade(
  ctx: UpgradeCtx,
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
): Promise<void> {
  const t0 = performance.now();
  socket.on('error', () => socket.destroy());
  let path: string;
  try {
    path = new URL(req.url ?? '/', 'http://arena').pathname;
  } catch {
    path = '';
  }
  if (path !== WS_PATH) return refuse(ctx, socket, 400, 'path');
  if (req.headers.origin !== ctx.config.allowedOrigin) return refuse(ctx, socket, 403, 'origin');
  const ip = clientIp(req);
  if ((ctx.ipCount.get(ip) ?? 0) >= LIMITS.perIp) return refuse(ctx, socket, 429, 'ip');
  ctx.ipCount.set(ip, (ctx.ipCount.get(ip) ?? 0) + 1);
  let released = false;
  const release = () => {
    if (!released) releaseIp(ctx, ip);
    released = true;
  };
  // ws answers some bad upgrades (a wrong Sec-WebSocket-Version or key, a repeated
  // subprotocol) with 400 itself and never calls back: the slot goes with the socket.
  socket.once('close', release);
  let fails = 0;
  try {
    fails = Number((await ctx.kv.get(ArenaKeys.authFail(ip))) ?? 0);
  } catch {
    // Dragonfly down: the session read below fails and closes the socket anyway.
  }
  if (socket.destroyed) return release();
  if (fails >= LIMITS.authFailPerIp) {
    release();
    return refuse(ctx, socket, 429, 'authfail');
  }
  const offered = (req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim());
  if (!offered.includes(PROTOCOL)) {
    release();
    return refuse(ctx, socket, 400, 'protocol');
  }
  if (ctx.draining()) {
    release();
    return refuse(ctx, socket, 503, 'draining');
  }
  ctx.wss.handleUpgrade(req, socket, head, (ws) => {
    const conn = new Conn(ws, ip, ctx.hooks);
    ws.on('error', () => {});
    ws.on('message', (data, isBinary) => ctx.onMessage(conn, data as Buffer, isBinary));
    released = true; // the Conn's close hook releases the slot from here on
    ctx.conns.add(conn);
    void admit(ctx, conn, req, t0);
  });
}

/** The post-accept checks of plan section 2.2, in order, each with its close code. */
async function admit(ctx: UpgradeCtx, conn: Conn, req: IncomingMessage, t0: number): Promise<void> {
  const { config, clock, kv, room } = ctx;
  conn.cancelHello = clock.after(LIMITS.helloTimeoutMs, () => {
    // Try Again Later, which the client retries: a stalled handshake is most often a
    // backgrounded tab, and a 4000 here would count towards the protocol-close ban.
    if (conn.state !== 'joined') conn.close(HELLO_TIMEOUT);
  });
  if (config.mode === '0') return conn.close(Close.AdminOnly);
  const authFail = () => {
    kv.incr(ArenaKeys.authFail(conn.ip), LIMITS.authFailWindowS).catch(() => {});
    conn.close(Close.NoSession);
  };
  const sid = readCookie(req.headers.cookie, config.sessionCookie);
  if (!sid) return authFail();
  let session;
  let blocked: boolean;
  try {
    session = await lookupSession(kv, sid);
    if (!conn.open) return;
    if (!session) return authFail();
    conn.session = session;
    const minAge = config.minAccountAgeDays * 86400 * 1000;
    if (session.createdAt * 1000 > clock.now() - minAge) return conn.close(Close.TooNew);
    blocked = await ctx.bans.blocked(session.gid);
  } catch {
    return conn.close(1013); // Try Again Later: Dragonfly unreachable
  }
  if (!conn.open) return;
  if (blocked) return conn.close(Close.Banned);
  if (config.mode === 'admin' && !config.admins.has(session.gid))
    return conn.close(Close.AdminOnly);
  if (!room.hasRoomFor(session.gid)) return conn.close(Close.Full);
  room.byGid.get(session.gid)?.close(Close.Replaced);
  room.byGid.set(session.gid, conn);
  conn.state = 'admitted';
  ctx.metrics.upgradeDuration.observe((performance.now() - t0) / 1000);
  for (const data of conn.early.splice(0)) {
    if (!conn.open) break;
    ctx.onMessage(conn, data, true, true);
  }
}

export { EARLY_MAX };
