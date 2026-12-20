// The automated abuse cases of plan section 8.2 that the walking-boxes server
// covers; the fire-rate and lag-compensation cases arrive with combat.

import { ArenaKeys, Close, LIMITS, MOVE, PROTOCOL, sessionKey } from '@portfolio/arena-core';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { ADMIN, Harness, HttpRefused, OPEN_MAP, ORIGIN, until, type Bot } from './bot.ts';
import { hashSid } from '../src/session.ts';
import { TICK_MS } from '../src/arena.ts';
import { ipKey } from '../src/upgrade.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const rejects = async (name: string) => {
  const m = await h.arena.metrics.rejects.get();
  return m.values.find((v) => v.labels.reason === name)?.value ?? 0;
};
const status = (bot: Bot) =>
  bot.opened.then(
    () => 101,
    (e: unknown) => (e instanceof HttpRefused ? e.status : -1),
  );
/** Heap in use after a full collection (gc exposed at runtime, so vitest needs no flag). */
function heapAfterGc(): number {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  gc();
  gc();
  return process.memoryUsage().heapUsed;
}
/** A hand-made upgrade request with some headers overridden; resolves the HTTP status. */
function rawUpgrade(port: number, ip: string, over: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({
      port,
      host: '127.0.0.1',
      path: '/arena/ws',
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        origin: ORIGIN,
        'cf-connecting-ip': ip,
        'sec-websocket-version': '13',
        'sec-websocket-key': randomBytes(16).toString('base64'),
        'sec-websocket-protocol': PROTOCOL,
        ...over,
      },
    });
    req.on('response', (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      resolve(101);
    });
    req.on('error', reject);
    req.end();
  });
}
const flat = (s: { x: number; z: number }, t: { x: number; z: number }) =>
  Math.hypot(s.x - t.x, s.z - t.z);

describe('abuse', () => {
  it('connection flood: 3 sockets per IP, then HTTP 429', async () => {
    h = await Harness.start();
    const bots = [];
    for (let i = 0; i < 3; i++) bots.push(await h.joined({ ip: '203.0.113.9' }));
    const extra = [h.connect({ ip: '203.0.113.9' }), h.connect({ ip: '203.0.113.9' })];
    expect(await Promise.all(extra.map(status))).toEqual([429, 429]);
    expect(await rejects('ip')).toBe(2);
    bots[0].close();
    await until(() => h.arena.room.count === 2, 'leave');
    await h.connect({ ip: '203.0.113.9' }).join();
  });

  it('IPv6 counts per /64: a fourth socket from the same prefix gets 429', async () => {
    h = await Harness.start();
    for (const ip of ['2001:db8:1:2::a', '2001:db8:1:2:0:0:0:b', '2001:DB8:1:2::c'])
      await h.joined({ ip });
    expect(await status(h.connect({ ip: '2001:db8:1:2:ffff::1' }))).toBe(429);
    await h.joined({ ip: '2001:db8:1:3::a' });
  });

  it('keys addresses: IPv6 by /64, IPv4-mapped as IPv4', () => {
    expect(ipKey('2001:db8:0:2::1')).toBe('2001:db8:0:2::/64');
    expect(ipKey('2001:0db8:0000:0002:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:0:2::/64');
    expect(ipKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(ipKey('::1')).toBe('0:0:0:0::/64');
    expect(ipKey('64:ff9b::192.0.2.1')).toBe('64:ff9b:0:0::/64');
    expect(ipKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(ipKey('203.0.113.9')).toBe('203.0.113.9');
  });

  it('upgrades ws refuses itself free their per-IP slot', async () => {
    h = await Harness.start();
    const bad: Record<string, string>[] = [
      { 'sec-websocket-version': '12' },
      { 'sec-websocket-key': 'short' },
      { 'sec-websocket-protocol': `${PROTOCOL}, ${PROTOCOL}` },
      { 'sec-websocket-version': '12' },
    ];
    for (const headers of bad) expect(await rawUpgrade(h.port, '203.0.113.7', headers)).toBe(400);
    await h.connect({ ip: '203.0.113.7' }).join();
  });

  it('handshake stall: closed 1013 after 5 s without HELLO; three stalls ban no one', async () => {
    h = await Harness.start();
    const gid = 777001;
    for (let i = 0; i < 3; i++) {
      const bot = h.connect({ gid });
      await bot.opened;
      await h.flush();
      await until(
        () => [...h.arena.conns].some((c) => c.state === 'admitted' && c.session?.gid === gid),
        'admission',
      );
      await h.advance(4900);
      expect(bot.open).toBe(true);
      await h.advance(1100);
      expect(await bot.closedWith()).toBe(1013);
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(h.kv.ttl(ArenaKeys.kicks(gid))).toBe(-2);
    await h.connect({ gid }).join();
  });

  it('oversize message: closed 1009 by ws', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    bot.raw(new Uint8Array(LIMITS.maxPayload + 1));
    expect(await bot.closedWith()).toBe(1009);
  });

  it('malformed messages close 4000; three ban a normal id, not an admin', async () => {
    h = await Harness.start();
    const input16 = new Uint8Array(16);
    input16[0] = 0x02;
    const weapon5 = new Uint8Array(17);
    weapon5[0] = 0x02;
    weapon5[16] = 5;
    const cases: (Uint8Array | string)[] = [input16, new Uint8Array([0x7f]), 'hello', weapon5];
    for (const bad of cases) {
      const bot = await h.joined({ gid: ADMIN });
      bot.raw(bad);
      expect(await bot.closedWith()).toBe(Close.Protocol);
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(h.kv.ttl(ArenaKeys.ban(ADMIN))).toBe(-2);
    const { sid, gid } = h.session();
    for (const bad of cases.slice(0, 3)) {
      const bot = await h.connect({ cookie: sid, gid }).join();
      bot.raw(bad);
      expect(await bot.closedWith()).toBe(Close.Protocol);
    }
    await until(() => h.kv.ttl(ArenaKeys.ban(gid)) > 0, 'ban');
    expect(await h.connect({ cookie: sid, gid }).closedWith()).toBe(Close.Banned);
  });

  it('a second HELLO and a message before HELLO close 4000', async () => {
    h = await Harness.start();
    const a = await h.joined();
    a.hello();
    expect(await a.closedWith()).toBe(Close.Protocol);
    const b = h.connect();
    await b.opened;
    b.send({ type: 'respawn' });
    expect(await b.closedWith()).toBe(Close.Protocol);
  });

  it('fast messages: 300 INPUT/s closes 4005 without a ban, never outrunning real time', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    await h.step(1);
    const start = { ...bot.last!.self.state };
    let ticks = 0;
    let maxRatio = 0;
    while (bot.open && ticks < 90) {
      for (let i = 0; i < 10; i++) bot.input({ forward: 127 });
      await h.step(1);
      ticks++;
      if (bot.last)
        maxRatio = Math.max(
          maxRatio,
          flat(start, bot.last.self.state) / (MOVE.maxSpeed * ticks * (TICK_MS / 1000)),
        );
    }
    expect(await bot.closedWith()).toBe(Close.Rate);
    expect(maxRatio).toBeLessThan(1.05);
    await new Promise((r) => setTimeout(r, 20));
    expect(h.kv.ttl(ArenaKeys.kicks(bot.gid))).toBe(-2);
  });

  it('message flood: PONG, QUICK and RESPAWN share one bucket and close 4005', async () => {
    for (const msg of [
      { type: 'pong', nonce: 1 },
      { type: 'quick', index: 0 },
      { type: 'respawn' },
    ] as const) {
      h = await Harness.start();
      const bot = await h.joined();
      const counted = async () => {
        const m = await h.arena.metrics.messages.get();
        return (
          m.values.find((v) => v.labels.dir === 'in' && v.labels.type === msg.type)?.value ?? 0
        );
      };
      for (let i = 0; i < 500; i++) bot.send(msg);
      expect(await bot.closedWith()).toBe(Close.Rate);
      expect(await counted()).toBeLessThanOrEqual(LIMITS.msgBurst);
      await h.close();
    }
  });

  it('speed hack, budget: 2 inputs per tick move as far as 1 per tick', async () => {
    h = await Harness.start({ map: OPEN_MAP });
    const honest = await h.joined();
    const cheat = await h.joined();
    const hp = h.serverConn(honest)!.player!;
    const cp = h.serverConn(cheat)!.player!;
    const h0 = { x: hp.state.x, z: hp.state.z };
    const k0 = { x: cp.state.x, z: cp.state.z };
    for (let t = 0; t < 300; t++) {
      honest.input({ forward: 127, yaw: 0.3 });
      cheat.input({ forward: 127, yaw: 0.3 });
      cheat.input({ forward: 127, yaw: 0.3 });
      await h.step(1);
    }
    expect(cheat.open).toBe(true);
    const dh = flat(h0, hp.state);
    const dc = flat(k0, cp.state);
    expect(dh).toBeGreaterThan(75);
    expect(Math.abs(dc - dh) / dh).toBeLessThan(0.02);
  });

  it('speed hack, burst: 30 inputs after 300 ms consume one per tick, the excess dropped', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    const p = h.serverConn(bot)!.player!;
    bot.hold({ forward: 127 });
    await h.step(5);
    bot.hold(null);
    await h.step(9);
    for (let i = 0; i < 30; i++) bot.input({ forward: 127 });
    await h.step(1);
    expect(p.consumedLastTick).toBe(1);
    expect(p.neutralTicks).toBe(0);
    await h.step(1);
    expect(p.consumedLastTick).toBe(1);
    expect(bot.last!.ackSeq).toBe(bot.seq);
    await h.step(1);
    expect(p.consumedLastTick).toBe(0);
  });

  it('forged session: 4001, and 20 failures from one IP get HTTP 429', async () => {
    h = await Harness.start();
    const { sid } = h.session();
    const asHash = hashSid(sid);
    expect(await h.connect({ cookie: asHash, ip: '198.51.100.7' }).closedWith()).toBe(
      Close.NoSession,
    );
    for (let i = 1; i < LIMITS.authFailPerIp; i++)
      expect(await h.connect({ cookie: `forged-${i}`, ip: '198.51.100.7' }).closedWith()).toBe(
        Close.NoSession,
      );
    await new Promise((r) => setTimeout(r, 20));
    expect(await status(h.connect({ cookie: sid, ip: '198.51.100.7' }))).toBe(429);
    expect(await rejects('authfail')).toBe(1);
    await h.advance(LIMITS.authFailWindowS * 1000);
    await h.connect({ cookie: sid, ip: '198.51.100.7' }).join();
  });

  it('expired session: 4001', async () => {
    h = await Harness.start();
    const { sid } = h.session();
    await h.kv.del(sessionKey(hashSid(sid)));
    expect(await h.connect({ cookie: sid }).closedWith()).toBe(Close.NoSession);
  });

  it('origin mismatch: HTTP 403 with no Dragonfly read', async () => {
    h = await Harness.start();
    const reads = h.kv.reads.length;
    for (const origin of ['https://evil.example', 'null', null, 'https://pr-1.bayram.sh'])
      expect(await status(h.connect({ origin }))).toBe(403);
    expect(h.kv.reads.length).toBe(reads);
    expect(await rejects('origin')).toBe(4);
  });

  it('subprotocol none or arena.v2, or a wrong path: HTTP 400', async () => {
    h = await Harness.start();
    expect(await status(h.connect({ protocols: [] }))).toBe(400);
    expect(await status(h.connect({ protocols: ['arena.v2'] }))).toBe(400);
    expect(await status(h.connect({ path: '/arena/other' }))).toBe(400);
    const res = await fetch(`http://127.0.0.1:${h.port}/arena/ws`);
    expect(res.status).toBe(400);
  });

  it('banned id: 4006 at once on connect', async () => {
    h = await Harness.start();
    const { sid, gid } = h.session();
    await h.kv.set(ArenaKeys.ban(gid), '{}');
    expect(await h.connect({ cookie: sid, gid }).closedWith()).toBe(Close.Banned);
  });

  it('slow reader: skipped past bufferSkip, caught up with a full snapshot, dropped past bufferKill', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    const conn = h.serverConn(bot)!;
    let buffered = 0;
    Object.defineProperty(conn.ws, 'bufferedAmount', { get: () => buffered, configurable: true });
    await h.step(2);
    const seen = bot.last!.tick;
    buffered = LIMITS.bufferSkip + 1;
    await h.step(10);
    expect(bot.last!.tick).toBe(seen);
    buffered = 0;
    await h.step(1);
    await until(() => bot.last!.tick > seen, 'catch-up');
    expect(bot.last!.full).toBe(true);
    await h.step(1);
    expect(bot.last!.full).toBe(false);
    buffered = LIMITS.bufferKill + 1;
    await h.step(1);
    expect(await bot.closedWith()).toBe(1006);
  });

  it('slow reader: a socket paused for 30 s leaves the heap under 20 MiB larger', async () => {
    h = await Harness.start();
    const reader = await h.joined();
    for (let i = 0; i < 15; i++) await h.joined();
    for (const b of h.bots) b.reading = b !== reader;
    reader.ws.pause();
    const conn = h.serverConn(reader)!;
    const before = heapAfterGc();
    const rssBefore = process.memoryUsage().rss;
    let maxBuffered = 0;
    for (let t = 0; t < 30 * 30; t++) {
      await h.step(1);
      maxBuffered = Math.max(maxBuffered, conn.ws.bufferedAmount);
    }
    const grew = heapAfterGc() - before;
    console.log(
      `slow reader: max bufferedAmount ${maxBuffered} B, heap +${(grew / 2 ** 20).toFixed(1)} MiB, rss +${((process.memoryUsage().rss - rssBefore) / 2 ** 20).toFixed(1)} MiB (rss includes the 16 client bots)`,
    );
    // Loopback socket buffers absorb 30 s of snapshots for one client, so bufferedAmount may stay
    // at 0 here; the stubbed test above drives the skip and kill thresholds themselves.
    expect(maxBuffered).toBeLessThan(LIMITS.bufferSkip + 4096);
    expect(grew).toBeLessThan(20 * 2 ** 20);
    reader.ws.resume();
    await until(() => reader.last!.tick >= h.arena.room.tick - 1, 'reader catches up');
  }, 60_000);

  it('quick spam: 10 QUICK in 1 s broadcast once, no close', async () => {
    h = await Harness.start();
    const a = await h.joined();
    for (let i = 0; i < 10; i++) {
      a.send({ type: 'quick', index: i % 5 });
      await h.step(3);
    }
    expect(a.open).toBe(true);
    const quick = a.drain('snapshot').flatMap((s) => s.events.filter((e) => e.kind === 'quick'));
    expect(quick.length).toBe(1);
  });
});
