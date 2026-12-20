// Assembles one arena: the WebSocket server on PORT, /health, /ready and
// /metrics on METRICS_PORT, the 30 Hz tick, and the 2 s and 5 s timers.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  boxFree,
  Close,
  decodeClient,
  LIMITS,
  parseArenaMap,
  playerBox,
  PROTOCOL,
  PROTOCOL_MINOR,
  ProtocolError,
  roundState,
  TICK_HZ,
  type ArenaMap,
  type ClientMsg,
} from '@portfolio/arena-core';
import town from '@portfolio/arena-core/map/town.json' with { type: 'json' };
import { WebSocketServer } from 'ws';
import { Bans } from './bans.ts';
import type { Clock } from './clock.ts';
import type { ArenaConfig } from './config.ts';
import type { Conn, ConnHooks } from './conn.ts';
import { HEARTBEAT_MS, writeLoad } from './heartbeat.ts';
import { requestRespawn } from './combat.ts';
import type { Kv } from './kv.ts';
import { createMetrics, type Metrics } from './metrics.ts';
import { Room } from './room.ts';
import { runTick, type TickLimits } from './tick.ts';
import { EARLY_MAX, handleUpgrade, releaseIp, type UpgradeCtx } from './upgrade.ts';

export const TICK_MS = 1000 / TICK_HZ;
const PING_MS = 2000;
const NOTICE_S = 2;
/** /health fails when no tick ran for this long. */
const STALL_MS = 5000;

const TYPE_NAMES: Record<number, string> = {
  1: 'hello',
  2: 'input',
  3: 'respawn',
  4: 'quick',
  5: 'pong',
};

export interface ArenaDeps {
  config: ArenaConfig;
  kv: Kv;
  clock: Clock;
  map?: ArenaMap;
  metrics?: Metrics;
  limits?: Partial<TickLimits>;
  /** Called after every tick with its duration in ms (test/load.ts). */
  onTick?: (ms: number) => void;
}

export type Arena = ReturnType<typeof createArena>;

export function createArena(deps: ArenaDeps) {
  const { config, kv, clock } = deps;
  const metrics = deps.metrics ?? createMetrics();
  const map = deps.map ?? parseArenaMap(town);
  const limits: TickLimits = {
    bufferSkip: LIMITS.bufferSkip,
    bufferKill: LIMITS.bufferKill,
    ...deps.limits,
  };
  const room = new Room(map, config.maxPlayers, clock, metrics);
  const bans = new Bans(kv, clock, config.admins);
  const conns = new Set<Conn>();
  const ipCount = new Map<string, number>();
  let draining = false;
  let lastTickAt = clock.now();
  let pingNonce = 0;
  const stops: (() => void)[] = [];

  const hooks: ConnHooks = {
    onClose(conn, code, byServer) {
      conns.delete(conn);
      releaseIp(ctx, conn.ip);
      metrics.closes.inc({ code: String(code) });
      const gid = conn.session?.gid;
      if (gid !== undefined && room.byGid.get(gid) === conn) room.byGid.delete(gid);
      if (conn.player) room.leave(conn.player);
      if (byServer && code === Close.Protocol && gid !== undefined) void bans.protocolClose(gid);
    },
    countOut(type, bytes) {
      metrics.messages.inc({ dir: 'out', type });
      metrics.bytes.inc({ dir: 'out', type }, bytes);
    },
  };

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: LIMITS.maxPayload,
    perMessageDeflate: false,
    clientTracking: false,
    handleProtocols: (offered) => (offered.has(PROTOCOL) ? PROTOCOL : false),
  });

  function handle(conn: Conn, msg: ClientMsg): void {
    const p = conn.player;
    if (!p) {
      if (msg.type !== 'hello') return conn.close(Close.Protocol);
      if (msg.minor !== PROTOCOL_MINOR || msg.mapHash !== room.hash)
        return conn.close(Close.Mismatch);
      conn.touch = (msg.flags & 1) !== 0;
      conn.cancelHello();
      const s = conn.session!;
      if (!room.join(conn, s.gid, s.login)) conn.close(Close.Full);
      return;
    }
    switch (msg.type) {
      case 'hello':
        return conn.close(Close.Protocol);
      case 'input': {
        const r = p.offer(msg, clock.now());
        if (r === 'rate') conn.close(Close.Rate);
        return;
      }
      case 'respawn':
        return requestRespawn(room, p);
      case 'quick':
        if (p.canQuick(room.tick))
          room.raise({ kind: 'quick', tick: room.tick, player: p.id, index: msg.index });
        return;
      case 'pong':
        if (msg.nonce === p.pingNonce) {
          const rtt = clock.now() - p.pingAt;
          p.rtts.push(rtt);
          if (p.rtts.length > 5) p.rtts.shift();
          p.pingNonce = -1;
          metrics.rtt.observe(rtt / 1000);
        }
        return;
    }
  }

  function onMessage(conn: Conn, data: Buffer, isBinary: boolean, replayed = false): void {
    if (!conn.open) return;
    if (!replayed) {
      conn.received++;
      // One bucket for every message type, ahead of the metrics and the decoder.
      const r = conn.take(clock.now());
      if (r === 'close') return conn.close(Close.Rate);
      if (r === 'drop') return;
      const type = isBinary && data.length ? (TYPE_NAMES[data[0]] ?? 'unknown') : 'text';
      metrics.messages.inc({ dir: 'in', type });
      metrics.bytes.inc({ dir: 'in', type }, data.length);
    }
    if (!isBinary) return conn.close(Close.Protocol);
    if (conn.state === 'auth') {
      if (conn.early.length >= EARLY_MAX) return conn.close(Close.Protocol);
      conn.early.push(data);
      return;
    }
    let msg: ClientMsg;
    try {
      msg = decodeClient(data);
    } catch (err) {
      if (err instanceof ProtocolError) return conn.close(Close.Protocol);
      throw err;
    }
    handle(conn, msg);
  }

  const ctx: UpgradeCtx = {
    config,
    kv,
    clock,
    metrics,
    room,
    bans,
    wss,
    conns,
    ipCount,
    hooks,
    draining: () => draining,
    onMessage,
  };

  const wsServer: Server = createServer((_req, res) => {
    res.writeHead(400, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    res.end('WebSocket only\n');
  });
  wsServer.on('upgrade', (req, socket, head) => {
    void handleUpgrade(ctx, req, socket, head).catch((err) => {
      console.error('upgrade failed', err);
      socket.destroy();
    });
  });

  const metricsServer: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    const send = (status: number, body: string, type = 'text/plain') => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(body);
    };
    if (path === '/health') {
      const stalled = clock.now() - lastTickAt > STALL_MS;
      return send(stalled ? 503 : 200, stalled ? 'tick stalled\n' : 'ok\n');
    }
    if (path === '/ready') {
      const ok = !draining && kv.ready();
      return send(
        ok ? 200 : 503,
        ok ? 'ready\n' : draining ? 'draining\n' : 'dragonfly unreachable\n',
      );
    }
    if (path === '/metrics') {
      metrics.registry
        .metrics()
        .then((body) => send(200, body, metrics.registry.contentType))
        .catch(() => send(500, 'metrics failed\n'));
      return;
    }
    if (config.testMode && req.method === 'POST' && path.startsWith('/test/')) {
      const q = new URL(req.url ?? '/', 'http://arena').searchParams;
      const n = Math.max(0, Math.min(1000000, Number(q.get('n') ?? 1) | 0));
      if (path === '/test/bots') {
        for (let i = 0; i < n; i++) room.addBot();
        return send(200, `${room.count}\n`);
      }
      if (path === '/test/place') {
        // Puts player `id` on the ground at (x, z), or at height y, unprotected: browser checks stage fights with it.
        const p = room.players[Number(q.get('id'))];
        const x = Number(q.get('x'));
        const z = Number(q.get('z'));
        if (!p || !Number.isFinite(x) || !Number.isFinite(z)) return send(400, 'bad place\n');
        const state = roundState({
          ...p.state,
          x,
          // An explicit y stands the player on something else, a prop say.
          y:
            q.has('y') && Number.isFinite(Number(q.get('y')))
              ? Number(q.get('y'))
              : room.groundAt(x, z),
          z,
          vx: 0,
          vy: 0,
          vz: 0,
          onGround: true,
        });
        // A spot inside a building would leave the player's eye in a wall.
        if (!boxFree(room.world, [], playerBox(state))) return send(400, 'inside a static\n');
        p.state = state;
        p.protectUntil = 0;
        return send(200, 'placed\n');
      }
      if (path === '/test/props') {
        // Props within n m of player `id`, and what each player holds: browser checks of the grabber.
        const p = room.players[Number(q.get('id'))];
        if (!p) return send(400, 'bad id\n');
        const near = room.props
          .filter((r) => Math.hypot(r.x - p.state.x, r.z - p.state.z) <= n)
          .map((r) => ({ id: r.id, kind: r.kind, x: r.x, y: r.y, z: r.z, heldBy: r.heldBy }));
        return send(200, `${JSON.stringify({ held: p.held, support: p.support, near })}\n`);
      }
      if (path === '/test/ff') {
        for (let i = 0; i < n; i++) tick();
        return send(200, `${room.tick}\n`);
      }
    }
    send(404, 'not found\n');
  });

  function updateGauges(): void {
    const by = { auth: 0, admitted: 0, joined: 0 };
    for (const c of conns) if (c.state !== 'closed') by[c.state]++;
    for (const [state, n] of Object.entries(by)) metrics.connections.set({ state }, n);
  }

  function tick(): void {
    const started = clock.now();
    if (started - lastTickAt > TICK_MS * 1.5) metrics.tickOverruns.inc();
    lastTickAt = started;
    const t0 = performance.now();
    runTick(room, limits);
    const ms = performance.now() - t0;
    metrics.tickDuration.observe(ms / 1000);
    deps.onTick?.(ms);
  }

  function ping(): void {
    pingNonce = (pingNonce + 1) & 0xffff;
    const now = clock.now();
    for (const p of room.each()) {
      if (!p.conn) continue;
      p.pingNonce = pingNonce;
      p.pingAt = now;
      room.send(p, { type: 'ping', nonce: pingNonce });
    }
    if (room.count) room.broadcast(room.scoreboard());
    updateGauges();
  }

  function slow(): void {
    void bans.recheck(conns);
    if (!draining) void writeLoad(kv, clock, room.count, config.maxPlayers, room.hash);
  }

  wsServer.on('connection', (s) => s.setNoDelay(true));

  return {
    config,
    room,
    conns,
    metrics,
    wsServer,
    metricsServer,
    tick,
    /** Starts the timers; listen() is separate so tests can use port 0. */
    start(): void {
      lastTickAt = clock.now();
      stops.push(
        clock.every(TICK_MS, tick),
        clock.every(PING_MS, ping),
        clock.every(HEARTBEAT_MS, slow),
      );
      slow();
    },
    async listen(): Promise<{ port: number; metricsPort: number }> {
      const on = (s: Server, port: number) =>
        new Promise<number>((resolve, reject) => {
          s.once('error', reject);
          s.listen(port, config.host, () => resolve((s.address() as AddressInfo).port));
        });
      return {
        port: await on(wsServer, config.port),
        metricsPort: await on(metricsServer, config.metricsPort),
      };
    },
    /** SIGTERM: readiness off, NOTICE, then 1012 for every socket after 2 s. */
    async drain(): Promise<void> {
      if (draining) return;
      draining = true;
      room.broadcast({ type: 'notice', code: 'restarting', seconds: NOTICE_S });
      await new Promise<void>((resolve) => clock.after(NOTICE_S * 1000, resolve));
      for (const c of [...conns]) c.close(Close.Restart);
      // Let the close frames reach the wire before close() tears the sockets down.
      await new Promise<void>((resolve) => clock.after(500, resolve));
    },
    async close(): Promise<void> {
      for (const stop of stops.splice(0)) stop();
      for (const c of [...conns]) c.terminate(1001);
      const shut = (s: Server) =>
        new Promise<void>((r) => (s.listening ? s.close(() => r()) : r()));
      wsServer.closeAllConnections?.();
      metricsServer.closeAllConnections?.();
      await Promise.all([shut(wsServer), shut(metricsServer)]);
    },
  };
}
