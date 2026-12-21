// Integration tests of combat (plan section 5, L1 slice 4): the crowbar with
// lag compensation, armour, kills and frags, respawn, spawn protection, falls
// and pickups.

import {
  Buttons,
  CROWBAR,
  MATCH,
  PICKUPS,
  roundState,
  SHOTGUN,
  type ArenaMap,
  type GameEvent,
  type ScoreboardMsg,
} from '@portfolio/arena-core';
import { afterEach, describe, expect, it } from 'vitest';
import { Harness, OPEN_MAP, type Bot } from './bot.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const MAP: ArenaMap = {
  ...OPEN_MAP,
  pickups: [{ id: 0, kind: 'health', x: 50, y: 0.45, z: 50 }],
};

function player(bot: Bot) {
  return h.arena.room.players[bot.you]!;
}

/** Puts a bot's player at (x, z) on the floor, unprotected unless asked. */
function place(bot: Bot, x: number, z: number, o: { protect?: boolean } = {}) {
  const p = player(bot);
  p.state = roundState({ ...p.state, x, y: 0, z, vx: 0, vy: 0, vz: 0, onGround: true });
  if (!o.protect) p.protectUntil = 0;
}

/** Every event the bot's snapshots carried since the last call. */
function events(bot: Bot): GameEvent[] {
  return bot.drain('snapshot').flatMap((s) => s.events);
}

/** A on the origin facing -Z (yaw 0), B 0.8 m in front of it. */
async function duel(): Promise<{ a: Bot; b: Bot }> {
  h = await Harness.start({ map: MAP });
  const a = await h.joined();
  const b = await h.joined();
  place(a, 0, 0);
  place(b, 0, -0.8);
  await h.step(1);
  events(a);
  events(b);
  return { a, b };
}

/** One swing from A: Fire on a single input, seen at `viewTick` (default: the tick it runs in, no rewind). */
async function swing(a: Bot, viewTick = h.arena.room.tick + 1): Promise<GameEvent[]> {
  a.input({ buttons: Buttons.Fire, viewTick });
  await h.step(1);
  return events(a);
}

const kinds = (es: GameEvent[]) => es.map((e) => e.kind);

describe('crowbar', () => {
  it('takes 15 health, or 3 health and 6 armour at 50 armour, with swing and hit events', async () => {
    const { a, b } = await duel();
    const es = await swing(a);
    expect(es).toContainEqual(
      expect.objectContaining({ kind: 'swing', player: a.you, result: 'player' }),
    );
    expect(es).toContainEqual(
      expect.objectContaining({ kind: 'hit', attacker: a.you, victim: b.you, weapon: 'crowbar' }),
    );
    expect(player(b).health).toBe(100 - CROWBAR.damage);
    player(b).health = 100;
    player(b).armour = 50;
    await h.step(CROWBAR.hitCooldown);
    await swing(a);
    expect(player(b).health).toBe(97);
    expect(player(b).armour).toBe(44);
  });

  it('ignores a swing 4 ticks after a hit and lands one 8 ticks after', async () => {
    const { a, b } = await duel();
    await swing(a);
    await h.step(3);
    events(a);
    expect(kinds(await swing(a))).not.toContain('swing');
    expect(player(b).health).toBe(85);
    await h.step(CROWBAR.hitCooldown - 5);
    expect(kinds(await swing(a))).toContain('hit');
    expect(player(b).health).toBe(70);
  });

  it('hits B under a low ledge, which the swing passes under', async () => {
    h = await Harness.start({
      map: { ...MAP, statics: [{ minX: -3, minY: 1.85, minZ: -3, maxX: 3, maxY: 2.2, maxZ: 3 }] },
    });
    const a = await h.joined();
    const b = await h.joined();
    place(a, 0, 0);
    place(b, 0, -0.8);
    await h.step(1);
    events(a);
    const es = await swing(a);
    expect(es).toContainEqual(expect.objectContaining({ kind: 'swing', result: 'player' }));
    expect(player(b).health).toBe(100 - CROWBAR.damage);
  });

  it('misses into the air and waits the longer miss cooldown', async () => {
    const { a, b } = await duel();
    place(b, 0, 5);
    const es = await swing(a);
    expect(es).toContainEqual(expect.objectContaining({ kind: 'swing', result: 'miss' }));
    expect(player(a).attackReadyTick).toBe(h.arena.room.tick + CROWBAR.missCooldown);
  });
});

describe('shotgun', () => {
  /** One shotgun blast from A on a single input. */
  async function blast(a: Bot, buttons: number): Promise<GameEvent[]> {
    a.input({ buttons, weapon: 3, viewTick: h.arena.room.tick + 1 });
    await h.step(1);
    return events(a);
  }

  it('lands all 6 pellets point blank as one hit, with the shotgun event and its seed', async () => {
    const { a, b } = await duel();
    place(b, 0, -2);
    // 120 point blank would kill; full armour keeps B alive to check the push.
    player(b).armour = 100;
    const es = await blast(a, Buttons.Fire);
    const shot = es.find((e) => e.kind === 'shotgun');
    expect(shot).toMatchObject({ kind: 'shotgun', player: a.you, double: false });
    expect(shot && 'seed' in shot && shot.seed).toBe(a.seq & 0xff);
    const hits = es.filter((e) => e.kind === 'hit');
    expect(hits).toEqual([
      expect.objectContaining({ attacker: a.you, victim: b.you, weapon: 'shotgun', amount: 72 }),
    ]);
    // 120 after armour: a fifth (24) to health, the rest costs 48 armour.
    expect(player(b).health).toBe(100 - 0.2 * 6 * SHOTGUN.pelletDamage);
    // HL's knockback: pushed away from A, along -Z.
    expect(player(b).state.vz).toBeLessThan(0);
  });

  it('fires the double on Alt, then waits out its cycle before the next shot', async () => {
    const { a, b } = await duel();
    place(b, 0, -2);
    player(b).armour = 100;
    const es = await blast(a, Buttons.Alt);
    expect(es).toContainEqual(expect.objectContaining({ kind: 'shotgun', double: true }));
    expect(player(b).health).toBeLessThan(100);
    // The cycle counts consumed inputs, so A keeps sending idle ones.
    a.hold({ weapon: 3 });
    await h.step(SHOTGUN.doubleCycle - 5);
    a.hold(null);
    events(a);
    expect(kinds(await blast(a, Buttons.Fire))).not.toContain('shotgun');
    a.hold({ weapon: 3 });
    await h.step(4);
    a.hold(null);
    events(a);
    expect(kinds(await blast(a, Buttons.Fire))).toContain('shotgun');
  });

  it('kills with the shotgun as the kill weapon', async () => {
    const { a, b } = await duel();
    place(b, 0, -2);
    player(b).health = 10;
    const es = await blast(a, Buttons.Fire);
    expect(es).toContainEqual(
      expect.objectContaining({ kind: 'kill', killer: a.you, victim: b.you, weapon: 'shotgun' }),
    );
  });
});

describe('lag compensation', () => {
  /** B stands 0.8 m in front of A from t−12 through `nearUntil`, then 1.5 m further away; returns t. */
  async function track(a: Bot, b: Bot, nearUntil: number): Promise<number> {
    const t = h.arena.room.tick + 13;
    while (h.arena.room.tick + 1 < t) {
      const next = h.arena.room.tick + 1;
      place(b, 0, next <= nearUntil + t ? -0.8 : -2.3);
      await h.step(1);
    }
    events(a);
    return t;
  }

  it('hits B where A saw it 6 ticks ago', async () => {
    const { a, b } = await duel();
    const t = await track(a, b, -6);
    expect(kinds(await swing(a, t - 6))).toContain('hit');
  });

  it('clamps a view 10 ticks back to 8, where B was still in reach', async () => {
    const { a, b } = await duel();
    const t = await track(a, b, -6);
    expect(kinds(await swing(a, t - 10))).toContain('hit');
  });

  it('clamps a view 10 ticks back to 8 and misses B, who left after t−10', async () => {
    const { a, b } = await duel();
    const t = await track(a, b, -10);
    const es = await swing(a, t - 10);
    expect(kinds(es)).not.toContain('hit');
    expect(player(b).health).toBe(100);
  });
});

describe('kills and respawn', () => {
  async function killB(a: Bot, b: Bot): Promise<GameEvent[]> {
    const all: GameEvent[] = [];
    for (let i = 0; i < 7; i++) {
      place(b, 0, -0.8);
      all.push(...(await swing(a)));
      await h.step(CROWBAR.hitCooldown - 1);
      all.push(...events(a));
    }
    return all;
  }

  it('kills in seven hits: kill event with fragDelta +1 and the scoreboard A 1/0, B 0/1', async () => {
    const { a, b } = await duel();
    a.drain('scoreboard');
    const es = await killB(a, b);
    expect(es).toContainEqual(
      expect.objectContaining({
        kind: 'kill',
        killer: a.you,
        victim: b.you,
        weapon: 'crowbar',
        suicide: false,
        fragDelta: 1,
      }),
    );
    expect(player(b).alive).toBe(false);
    const board = a.drain('scoreboard').at(-1) as ScoreboardMsg;
    expect(board.rows).toContainEqual(expect.objectContaining({ id: a.you, frags: 1, deaths: 0 }));
    expect(board.rows).toContainEqual(expect.objectContaining({ id: b.you, frags: 0, deaths: 1 }));
  });

  it('ignores RESPAWN before 60 ticks, honours it after, and forces it at 150', async () => {
    const { a, b } = await duel();
    await killB(a, b);
    const diedAt = player(b).diedAt;
    b.send({ type: 'respawn' });
    await h.step(1);
    expect(player(b).alive).toBe(false);
    await h.step(diedAt + MATCH.respawnMin - h.arena.room.tick);
    b.send({ type: 'respawn' });
    await h.step(1);
    expect(player(b).alive).toBe(true);
    expect(player(b).health).toBe(100);

    // Dead again, with no RESPAWN: back at 150 ticks.
    await killB(a, b);
    const again = player(b).diedAt;
    await h.step(again + MATCH.respawnForce - 1 - h.arena.room.tick);
    expect(player(b).alive).toBe(false);
    await h.step(1);
    expect(player(b).alive).toBe(true);
  });

  it('protects a fresh spawn for 45 ticks, or until it fires', async () => {
    const { a, b } = await duel();
    player(b).protectUntil = h.arena.room.tick + MATCH.spawnProtect;
    await swing(a);
    expect(player(b).health).toBe(100);
    b.input({ buttons: Buttons.Fire, yaw: Math.PI });
    await h.step(CROWBAR.missCooldown);
    expect(player(b).protectUntil).toBe(0);
    await swing(a);
    expect(player(b).health).toBe(85);
  });

  it('a fall from 20 m takes the last 10 health and gives -1 frag', async () => {
    const { a, b } = await duel();
    place(b, 20, 20);
    player(b).health = 10;
    player(b).state = roundState({ ...player(b).state, y: 20, onGround: false });
    const es: GameEvent[] = [];
    for (let i = 0; i < 90 && player(b).alive; i++) {
      await h.step(1);
      es.push(...events(a));
    }
    expect(player(b).alive).toBe(false);
    expect(player(b).frags).toBe(-1);
    expect(es).toContainEqual(expect.objectContaining({ kind: 'land', player: b.you, damage: 10 }));
    expect(es).toContainEqual(
      expect.objectContaining({
        kind: 'kill',
        killer: null,
        victim: b.you,
        suicide: true,
        fragDelta: -1,
      }),
    );
  });

  it('credits a fall within 90 ticks of a hit to the attacker', async () => {
    const { a, b } = await duel();
    await swing(a);
    place(b, 20, 20);
    player(b).health = 10;
    player(b).state = roundState({ ...player(b).state, y: 20, onGround: false });
    for (let i = 0; i < 90 && player(b).alive; i++) await h.step(1);
    expect(player(b).alive).toBe(false);
    expect(player(a).frags).toBe(1);
    expect(player(b).frags).toBe(0);
  });
});

describe('pickups', () => {
  it('heals to full and is gone for 600 ticks; not taken at full health', async () => {
    const { a, b } = await duel();
    place(b, 50, 50);
    await h.step(2);
    expect(player(b).health).toBe(100);
    expect(h.arena.room.pickupMask & 1).toBe(1);

    player(b).health = 50;
    await h.step(1);
    expect(player(b).health).toBe(100);
    expect(events(a)).toContainEqual(
      expect.objectContaining({ kind: 'pickup', player: b.you, pickup: 0, amount: 50 }),
    );
    expect(h.arena.room.pickupMask & 1).toBe(0);
    expect(a.last!.pickups & 1).toBe(0);

    await h.step(PICKUPS.health.respawn - 2);
    expect(h.arena.room.pickupMask & 1).toBe(0);
    await h.step(2);
    expect(player(b).health).toBe(100);
  });

  it('takes armour to 200 from the power battery, gone for 1800 ticks; a battery never lowers it', async () => {
    const map: ArenaMap = {
      ...OPEN_MAP,
      pickups: [
        { id: 0, kind: 'power', x: 50, y: 0.3, z: 50 },
        { id: 1, kind: 'armour', x: -50, y: 0.45, z: -50 },
      ],
    };
    h = await Harness.start({ map });
    const a = await h.joined();
    const b = await h.joined();
    place(a, 0, 0);
    place(b, 50, 50);
    player(b).armour = 30;
    await h.step(1);
    expect(player(b).armour).toBe(200);
    expect(events(a)).toContainEqual(
      expect.objectContaining({ kind: 'pickup', player: b.you, pickup: 0, amount: 170 }),
    );
    expect(h.arena.room.pickupMask & 1).toBe(0);

    // A normal battery at 150 armour adds nothing and stays.
    player(b).armour = 150;
    place(b, -50, -50);
    await h.step(2);
    expect(player(b).armour).toBe(150);
    expect(h.arena.room.pickupMask & 2).toBe(2);

    place(b, 50, 50);
    await h.step(PICKUPS.power.respawn - 4);
    expect(h.arena.room.pickupMask & 1).toBe(0);
    await h.step(2);
    expect(player(b).armour).toBe(200);
  });
});
