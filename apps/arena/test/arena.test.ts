// Integration tests of the walking-boxes server (plan section 5, L1 slice 3).

import { ArenaKeys, Buttons, Close, LIMITS, MATCH, PROTOCOL_MINOR } from '@portfolio/arena-core';
import { afterEach, describe, expect, it } from 'vitest';
import { ADMIN, Harness, OPEN_MAP, until } from './bot.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) =>
  Math.hypot(a.x - b.x, a.z - b.z);

describe('joining', () => {
  it('sends WELCOME, own PRESENCE, SCOREBOARD and a full SNAPSHOT', async () => {
    h = await Harness.start();
    const bot = h.connect();
    await bot.opened;
    bot.hello();
    const welcome = await bot.next('welcome');
    expect(welcome).toMatchObject({ tickRate: 30, snapshotEvery: 1, maxPlayers: 16 });
    const presence = await bot.next('presence');
    expect(presence).toMatchObject({
      id: welcome.you,
      joined: true,
      githubId: bot.gid,
      login: `user-${bot.gid}`,
    });
    const board = await bot.next('scoreboard');
    expect(board.rows).toEqual([{ id: welcome.you, frags: 0, deaths: 0, ping: 0 }]);
    const snap = await bot.next('snapshot');
    expect(snap.full).toBe(true);
    expect(snap.self.alive).toBe(true);
    expect(snap.self.state.onGround).toBe(true);
    expect(snap.props.length).toBe(h.arena.room.map.props.length);
    expect(snap.players.map((p) => p.id)).toEqual([welcome.you]);
    const spawn = h.arena.room.map.spawns.find(
      (s) => Math.hypot(s.x - snap.self.state.x, s.z - snap.self.state.z) < 0.01,
    );
    const ev = snap.events.find((e) => e.kind === 'spawn' && e.player === welcome.you);
    expect(ev).toMatchObject({ kind: 'spawn', tick: snap.tick });
    // The wire yaw is wrapped to [0, 2π).
    const turn = 2 * Math.PI;
    const diff = ((((ev as { yaw: number }).yaw - spawn!.yaw) % turn) + turn) % turn;
    expect(Math.min(diff, turn - diff)).toBeLessThan(0.01);
  });

  it('closes 4001 without a cookie and with an unknown one', async () => {
    h = await Harness.start();
    const none = h.connect({ cookie: null });
    expect(await none.closedWith()).toBe(Close.NoSession);
    const unknown = h.connect({ cookie: 'not-a-session' });
    expect(await unknown.closedWith()).toBe(Close.NoSession);
  });

  it('closes 4007 for an account 29 days old', async () => {
    h = await Harness.start();
    const { sid } = h.session({ ageDays: 29 });
    expect(await h.connect({ cookie: sid }).closedWith()).toBe(Close.TooNew);
    const { sid: old } = h.session({ ageDays: 31 });
    await h.connect({ cookie: old }).join();
  });

  it('closes 4003 on a protocol minor or map hash mismatch', async () => {
    h = await Harness.start();
    const a = h.connect();
    await a.opened;
    a.hello({ minor: PROTOCOL_MINOR + 1 });
    expect(await a.closedWith()).toBe(Close.Mismatch);
    const b = h.connect();
    await b.opened;
    b.hello({ mapHash: 1 });
    expect(await b.closedWith()).toBe(Close.Mismatch);
  });

  it('shows two bots each other in PRESENCE and snapshots', async () => {
    h = await Harness.start();
    const a = await h.joined();
    const b = await h.joined();
    const seen = await a.next('presence');
    expect(seen.id).toBe(a.you);
    const other = await a.next('presence');
    expect(other).toMatchObject({ id: b.you, joined: true, githubId: b.gid });
    const firstB = await b.next('presence');
    expect(firstB.id).toBe(a.you);
    await h.step(1);
    expect(a.last!.players.map((p) => p.id).sort()).toEqual([a.you, b.you].sort());
    b.close();
    await until(() => h.arena.room.count === 1, 'leave');
    const left = await a.next('presence');
    expect(left).toMatchObject({ id: b.you, joined: false });
  });

  it('spawns at least 6 m from the other living players', async () => {
    h = await Harness.start();
    const a = await h.joined();
    const b = await h.joined();
    await h.step(1);
    const pa = a.last!.self.state;
    const pb = b.last!.self.state;
    expect(dist(pa, pb)).toBeGreaterThan(MATCH.spawnClear);
    expect(a.last!.self.protected).toBe(true);
  });

  it('closes the 17th player with 4008', async () => {
    h = await Harness.start();
    for (let i = 0; i < 16; i++) await h.joined();
    expect(h.arena.room.count).toBe(16);
    expect(await h.connect().closedWith()).toBe(Close.Full);
  });

  it('closes 4009 in mode 0 and for a non-admin in admin mode', async () => {
    h = await Harness.start({ config: { mode: '0' } });
    expect(await h.connect({ gid: ADMIN }).closedWith()).toBe(Close.AdminOnly);
    await h.close();
    h = await Harness.start({ config: { mode: 'admin' } });
    expect(await h.connect().closedWith()).toBe(Close.AdminOnly);
    await h.connect({ gid: ADMIN }).join();
  });
});

describe('movement', () => {
  it('moves 7.5 to 8.2 m holding forward for 30 ticks', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    await h.step(1);
    const start = { ...bot.last!.self.state };
    // The first spawn faces the middle of the town, so its heading is open ground.
    bot.hold({ forward: 127, yaw: h.arena.room.map.spawns[0].yaw });
    await h.step(30);
    const end = bot.last!.self.state;
    const d = dist(start, end);
    expect(d).toBeGreaterThan(7.5);
    expect(d).toBeLessThan(8.2);
    expect(bot.last!.ackSeq).toBe(bot.seq);
  });
});

describe('sessions and bans', () => {
  it('keeps frags across a rejoin within 120 s, not after', async () => {
    h = await Harness.start();
    const { sid, gid } = h.session();
    const a = await h.connect({ cookie: sid, gid }).join();
    h.serverConn(a)!.player!.frags = 4;
    a.close();
    await until(() => h.arena.room.count === 0, 'leave');
    await h.advance(60_000);
    const b = await h.connect({ cookie: sid, gid }).join();
    expect(h.serverConn(b)!.player!.frags).toBe(4);
    b.close();
    await until(() => h.arena.room.count === 0, 'leave');
    await h.advance(121_000);
    const c = await h.connect({ cookie: sid, gid }).join();
    expect(h.serverConn(c)!.player!.frags).toBe(0);
  });

  it('closes the first socket of a GitHub id with 4002 when a second joins', async () => {
    h = await Harness.start();
    const { sid, gid } = h.session();
    const first = await h.connect({ cookie: sid, gid }).join();
    const second = await h.connect({ cookie: sid, gid }).join();
    expect(await first.closedWith()).toBe(Close.Replaced);
    expect(second.open).toBe(true);
    expect(h.arena.room.count).toBe(1);
  });

  it('closes a player banned mid-game with 4006 within one re-check', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    await h.kv.set(ArenaKeys.ban(bot.gid), JSON.stringify({ reason: 'test', by: 'admin', at: 0 }));
    await h.advance(LIMITS.banRecheckMs);
    expect(await bot.closedWith()).toBe(Close.Banned);
    expect(await h.connect({ gid: bot.gid }).closedWith()).toBe(Close.Banned);
  });

  it('closes a kicked player with 4006 and lets it back after the 10 s kick', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    await h.kv.set(ArenaKeys.kick(bot.gid), '1', 10);
    await h.advance(LIMITS.banRecheckMs);
    expect(await bot.closedWith()).toBe(Close.Banned);
    await h.advance(10_000);
    await h.connect({ gid: bot.gid }).join();
  });

  it('bans after three 4000 closes, never an admin', async () => {
    h = await Harness.start();
    for (const gid of [77, ADMIN]) {
      const { sid } = h.session({ gid });
      for (let i = 0; i < 3; i++) {
        const bot = h.connect({ cookie: sid, gid });
        await bot.join();
        bot.raw(new Uint8Array([0x7f]));
        expect(await bot.closedWith()).toBe(Close.Protocol);
      }
      await until(() => gid === ADMIN || h.kv.ttl(ArenaKeys.ban(gid)) > 0, 'auto-ban');
      if (gid === ADMIN) {
        await new Promise((r) => setTimeout(r, 20));
        expect(h.kv.ttl(ArenaKeys.ban(gid))).toBe(-2);
        await h.connect({ cookie: sid, gid }).join();
      } else {
        expect(h.kv.ttl(ArenaKeys.ban(gid))).toBeCloseTo(LIMITS.autoBanS, -1);
        expect(await h.connect({ cookie: sid, gid }).closedWith()).toBe(Close.Banned);
      }
    }
  });

  it('closes 4004 after 120 s idle and never bans for idle or rate closes', async () => {
    h = await Harness.start();
    const { sid, gid } = h.session();
    for (let i = 0; i < 3; i++) {
      const bot = await h.connect({ cookie: sid, gid }).join();
      await h.advance(LIMITS.idleKickS * 1000 + 100);
      expect(await bot.closedWith()).toBe(Close.Idle);
    }
    for (let i = 0; i < 3; i++) {
      const bot = await h.connect({ cookie: sid, gid }).join();
      for (let k = 0; k < 120; k++) bot.input({ forward: 127 });
      expect(await bot.closedWith()).toBe(Close.Rate);
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(h.kv.ttl(ArenaKeys.ban(gid))).toBe(-2);
    await h.connect({ cookie: sid, gid }).join();
  });

  it('paused inputs do not reset the idle timer; other inputs do', async () => {
    h = await Harness.start();
    const paused = await h.joined();
    const active = await h.joined();
    for (let s = 0; s < 125; s++) {
      paused.input({ buttons: Buttons.Paused });
      active.input({ yaw: (s % 2) * 0.1 });
      await h.advance(1000);
    }
    expect(await paused.closedWith()).toBe(Close.Idle);
    expect(active.open).toBe(true);
  });
});

describe('input timing', () => {
  it('inserts no neutral tick for a 10-tick stall and 5 for a 20-tick stall, with synth set', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    const p = h.serverConn(bot)!.player!;
    bot.hold({ forward: 0 });
    await h.step(5);
    bot.hold(null);
    await h.step(10);
    expect(p.neutralTicks).toBe(0);
    bot.hold({});
    await h.step(3);
    bot.hold(null);
    await h.step(15);
    expect(p.neutralTicks).toBe(0);
    expect(bot.last!.self.synth).toBe(false);
    await h.step(1);
    expect(bot.last!.self.synth).toBe(true);
    await h.step(4);
    expect(p.neutralTicks).toBe(5);
    bot.hold({});
    await h.step(2);
    expect(bot.last!.self.synth).toBe(false);
  });

  it('keeps an airborne stalled player falling with neutral ticks', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    const p = h.serverConn(bot)!.player!;
    await h.step(1);
    p.state = { ...p.state, y: p.state.y + 5, onGround: false };
    await h.step(60);
    expect(bot.last!.self.state.onGround).toBe(true);
  });
});

describe('messages', () => {
  it('broadcasts two QUICK within 30 ticks once', async () => {
    h = await Harness.start();
    const a = await h.joined();
    const b = await h.joined();
    a.send({ type: 'quick', index: 4 });
    await h.step(1);
    a.send({ type: 'quick', index: 1 });
    await h.step(30);
    await h.step(1);
    const quick = b.drain('snapshot').flatMap((s) => s.events.filter((e) => e.kind === 'quick'));
    expect(quick).toEqual([{ kind: 'quick', tick: expect.any(Number), player: a.you, index: 4 }]);
  });

  it('pings every 2 s and reports the round trip on the scoreboard', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    await h.advance(2000);
    const ping = await bot.next('ping');
    bot.send({ type: 'pong', nonce: ping.nonce });
    await h.flush();
    expect(h.serverConn(bot)!.player!.rtts.length).toBe(1);
  });

  it('writes arena:load every 5 s', async () => {
    h = await Harness.start();
    await h.joined();
    await h.advance(5000);
    await until(() => h.kv.ttl(ArenaKeys.load) > 0, 'arena:load');
    const load = JSON.parse((await h.kv.get(ArenaKeys.load))!);
    expect(load).toMatchObject({
      players: 1,
      max: 16,
      minor: PROTOCOL_MINOR,
      mapHash: h.arena.room.hash,
    });
    expect(load.at).toBe(h.clock.now());
  });

  it('on SIGTERM sends NOTICE, refuses upgrades with 503, then closes 1012', async () => {
    h = await Harness.start();
    const bot = await h.joined();
    const drained = h.arena.drain();
    const notice = await bot.next('notice');
    expect(notice).toMatchObject({ code: 'restarting', seconds: 2 });
    await expect(h.connect().opened).rejects.toMatchObject({ status: 503 });
    const ready = await fetch(`http://127.0.0.1:${h.metricsPort}/ready`);
    expect(ready.status).toBe(503);
    await h.advance(2000);
    expect(await bot.closedWith()).toBe(Close.Restart);
    h.clock.advance(500);
    await drained;
  });

  it('serves /health, /ready and /metrics', async () => {
    h = await Harness.start();
    await h.joined();
    const base = `http://127.0.0.1:${h.metricsPort}`;
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect((await fetch(`${base}/ready`)).status).toBe(200);
    const body = await (await fetch(`${base}/metrics`)).text();
    for (const name of [
      'arena_connections',
      'arena_players 1',
      'arena_tick_duration_seconds',
      'arena_tick_overruns_total',
      'arena_messages_total',
      'arena_bytes_total',
      'arena_rtt_seconds',
      'arena_rejects_total',
      'arena_closes_total',
      'arena_upgrade_duration_seconds',
    ])
      expect(body).toContain(name);
    h.kv.up = false;
    expect((await fetch(`${base}/ready`)).status).toBe(503);
    h.kv.up = true;
  });

  it('adds test-mode bots and fast-forwards over HTTP', async () => {
    h = await Harness.start();
    const base = `http://127.0.0.1:${h.metricsPort}`;
    expect(await (await fetch(`${base}/test/bots?n=3`, { method: 'POST' })).text()).toBe('3\n');
    const before = h.arena.room.tick;
    await fetch(`${base}/test/ff?n=90`, { method: 'POST' });
    expect(h.arena.room.tick).toBe(before + 90);
    const moved = [...h.arena.room.each()].some((p) => Math.hypot(p.state.vx, p.state.vz) > 1);
    expect(moved).toBe(true);
  });

  it('places a player over HTTP in test mode', async () => {
    h = await Harness.start({
      map: {
        ...OPEN_MAP,
        statics: [{ minX: 20, minY: 0, minZ: 20, maxX: 30, maxY: 30, maxZ: 30 }],
      },
    });
    const bot = await h.joined();
    const base = `http://127.0.0.1:${h.metricsPort}`;
    const r = await fetch(`${base}/test/place?id=${bot.you}&x=12&z=-7`, { method: 'POST' });
    expect(r.status).toBe(200);
    const p = h.arena.room.players[bot.you]!;
    expect([p.state.x, p.state.z, p.protectUntil]).toEqual([12, -7, 0]);
    expect((await fetch(`${base}/test/place?id=9&x=0&z=0`, { method: 'POST' })).status).toBe(400);
    const inside = await fetch(`${base}/test/place?id=${bot.you}&x=25&z=25`, { method: 'POST' });
    expect(inside.status).toBe(400);
    expect([p.state.x, p.state.z]).toEqual([12, -7]);
  });
});
