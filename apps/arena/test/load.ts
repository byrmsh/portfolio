// Load run, not part of pnpm test: 16 bots with random inputs against an
// in-process arena on the real clock, reporting tick time, bytes and RSS.
//   pnpm -C apps/arena load                 (120 s)
//   DURATION_S=20 pnpm -C apps/arena load

import { randomBytes } from 'node:crypto';
import {
  decodeServer,
  encodeClient,
  PROTOCOL,
  PROTOCOL_MINOR,
  sessionKey,
} from '@portfolio/arena-core';
import WebSocket from 'ws';
import { createArena } from '../src/arena.ts';
import { RealClock } from '../src/clock.ts';
import { MemoryKv } from '../src/kv.ts';
import { hashSid } from '../src/session.ts';

const DURATION_S = Number(process.env.DURATION_S ?? 120);
const BOTS = Number(process.env.BOTS ?? 16);
const ORIGIN = 'http://127.0.0.1:4321';

const clock = new RealClock();
const kv = new MemoryKv(clock);
const ticks: number[] = [];
const arena = createArena({
  config: {
    host: '127.0.0.1',
    port: 0,
    metricsPort: 0,
    redisUrl: '',
    allowedOrigin: ORIGIN,
    sessionCookie: 'arena_sid',
    mode: '1',
    maxPlayers: 16,
    minAccountAgeDays: 30,
    admins: new Set(),
    testMode: true,
  },
  kv,
  clock,
  onTick: (ms) => ticks.push(ms),
});
const { port } = await arena.listen();
arena.start();

let bytesIn = 0;
const sockets: WebSocket[] = [];
for (let i = 0; i < BOTS; i++) {
  const sid = randomBytes(32).toString('base64url');
  kv.hset(sessionKey(hashSid(sid)), {
    gid: String(1000 + i),
    login: `load-${i}`,
    avatar: '',
    createdAt: '1000000000',
    since: String(Math.floor(Date.now() / 1000)),
  });
  const ws = new WebSocket(`ws://127.0.0.1:${port}/arena/ws`, [PROTOCOL], {
    headers: { origin: ORIGIN, cookie: `arena_sid=${sid}`, 'cf-connecting-ip': `10.1.0.${i}` },
  });
  sockets.push(ws);
  let seq = 0;
  let yaw = Math.random() * 6.28;
  let buttons = 0;
  ws.on('message', (d: Buffer) => {
    bytesIn += d.length;
    const msg = decodeServer(new Uint8Array(d));
    if (msg.type === 'ping') ws.send(encodeClient({ type: 'pong', nonce: msg.nonce }));
  });
  ws.on('close', (code) => console.log(`bot ${i} closed ${code}`));
  ws.on('open', () => {
    ws.send(
      encodeClient({ type: 'hello', minor: PROTOCOL_MINOR, mapHash: arena.room.hash, flags: 0 }),
    );
    setInterval(() => {
      if (Math.random() < 0.03) yaw += (Math.random() - 0.5) * 3;
      buttons = Math.random() < 0.02 ? 4 : Math.random() < 0.01 ? 8 : 0;
      seq = (seq + 1) & 0xffff;
      ws.send(
        encodeClient({
          type: 'input',
          seq,
          viewTick: arena.room.tick,
          viewFrac: 0,
          buttons,
          yaw: ((yaw % 6.283) + 6.283) % 6.283,
          pitch: 0,
          forward: 127,
          side: Math.round((Math.random() - 0.5) * 100),
          weapon: 1,
        }),
      );
    }, 1000 / 30).unref();
  });
}

const rss0 = process.memoryUsage().rss;
await new Promise((r) => setTimeout(r, DURATION_S * 1000));
const sorted = [...ticks].sort((a, b) => a - b);
const q = (p: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))].toFixed(3);
console.log(
  JSON.stringify(
    {
      seconds: DURATION_S,
      players: arena.room.count,
      ticks: ticks.length,
      tickMs: { p50: q(0.5), p99: q(0.99), max: sorted[sorted.length - 1].toFixed(3) },
      bytesPerClientPerS: Math.round(bytesIn / BOTS / DURATION_S),
      rssMiB: {
        start: +(rss0 / 2 ** 20).toFixed(1),
        end: +(process.memoryUsage().rss / 2 ** 20).toFixed(1),
      },
    },
    null,
    2,
  ),
);
for (const ws of sockets) ws.terminate();
await arena.close();
process.exit(0);
