// Integration tests of the bombs on slot 4: the throw, the fuse, the frag
// grenade's damage, self damage and line of sight, the smoke cloud's life in
// the snapshots, and the ammo refill on respawn.

import {
  BOMBS,
  Buttons,
  DEPLOY,
  roundState,
  type ArenaMap,
  type BombKind,
  type GameEvent,
  type SnapshotMsg,
} from '@portfolio/arena-core';
import { afterEach, describe, expect, it } from 'vitest';
import { Harness, OPEN_MAP, type Bot } from './bot.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

function player(bot: Bot) {
  return h.arena.room.players[bot.you]!;
}

function place(bot: Bot, x: number, z: number) {
  const p = player(bot);
  p.state = roundState({ ...p.state, x, y: 0, z, vx: 0, vy: 0, vz: 0, onGround: true });
  p.protectUntil = 0;
}

function events(bot: Bot): GameEvent[] {
  return bot.drain('snapshot').flatMap((s) => s.events);
}

/** A lob straight down at the thrower's feet: an Alt press with the view pitched to the floor. */
async function lobDown(a: Bot, bomb: BombKind) {
  a.input({ buttons: Buttons.Alt, weapon: 4, bomb, pitch: -Math.PI / 2 + 0.01 });
  await h.step(1);
  a.input({ buttons: 0, weapon: 4, bomb, pitch: -Math.PI / 2 + 0.01 });
  await h.step(1);
}

async function start(map: ArenaMap = OPEN_MAP): Promise<{ a: Bot; b: Bot }> {
  h = await Harness.start({ map });
  const a = await h.joined();
  const b = await h.joined();
  place(a, 0, 0);
  place(b, 50, 50);
  await h.step(1);
  events(a);
  events(b);
  return { a, b };
}

describe('bombs', () => {
  it('pops a frag grenade 3 s after the throw, killing the players around it', async () => {
    const { a, b } = await start();
    const c = await h.joined();
    place(a, 0, 0);
    place(b, 1.5, 0);
    place(c, 4, 0);
    await h.step(1);
    events(a);
    const t0 = h.arena.room.tick + 1;
    await lobDown(a, 0);
    const thrown = events(a);
    expect(thrown).toContainEqual(
      expect.objectContaining({ kind: 'throw', player: a.you, bomb: 'grenade', lob: true }),
    );
    expect(player(a).bombs.ammo).toEqual([BOMBS.ammo[0] - 1, BOMBS.ammo[1], BOMBS.ammo[2]]);
    // Keep everyone still where they stand while the fuse burns.
    await h.step(BOMBS.fuse - 3);
    expect(events(a).some((e) => e.kind === 'detonate')).toBe(false);
    expect(h.arena.room.bombs).toHaveLength(1);
    expect(h.arena.room.bombs[0].body.resting).toBe(true);
    await h.step(2);
    const es = events(a);
    const pop = es.find((e) => e.kind === 'detonate');
    expect(pop).toMatchObject({
      kind: 'detonate',
      tick: t0 + BOMBS.fuse,
      bomb: 'grenade',
      player: a.you,
    });
    expect(h.arena.room.bombs).toHaveLength(0);
    const hurtB = 100 - player(b).health;
    const hurtC = 100 - player(c).health;
    const hurtA = 100 - player(a).health;
    // At ten times HL's damage both bystanders die.
    expect(hurtB).toBe(100);
    expect(hurtC).toBe(100);
    // The thrower stood on it: full damage would kill, the self share leaves them alive.
    expect(player(a).alive).toBe(true);
    expect(hurtA).toBeLessThanOrEqual(Math.ceil(BOMBS.grenade.damage * BOMBS.grenade.selfFactor));
    expect(hurtA).toBeGreaterThan(30);
    expect(es).toContainEqual(
      expect.objectContaining({ kind: 'hit', attacker: a.you, victim: b.you, weapon: 'grenade' }),
    );
    expect(player(b).alive).toBe(false);
    expect(player(c).alive).toBe(false);
  });

  it('does not reach a player behind a wall', async () => {
    const { a, b } = await start({
      ...OPEN_MAP,
      statics: [{ minX: 1, minY: 0, minZ: -3, maxX: 1.3, maxY: 4, maxZ: 3 }],
    });
    place(b, 2.5, 0);
    await lobDown(a, 0);
    await h.step(BOMBS.fuse);
    expect(events(a).some((e) => e.kind === 'detonate')).toBe(true);
    expect(player(b).health).toBe(100);
    expect(player(a).health).toBeLessThan(100);
  });

  it('keeps a smoke cloud in every snapshot for its life, then drops it', async () => {
    const { a } = await start();
    await lobDown(a, 1);
    await h.step(BOMBS.fuse);
    const pops = events(a).filter((e) => e.kind === 'detonate');
    expect(pops).toEqual([expect.objectContaining({ bomb: 'smoke' })]);
    expect(player(a).health).toBe(100);
    await h.step(30);
    const snaps: SnapshotMsg[] = a.drain('snapshot');
    const last = snaps[snaps.length - 1];
    expect(last.bombs).toEqual([
      expect.objectContaining({ kind: 1, smoking: true, age: expect.any(Number) }),
    ]);
    expect(last.bombs[0].age).toBeGreaterThanOrEqual(28);
    expect(last.bombs[0].age).toBeLessThanOrEqual(32);
    await h.step(BOMBS.smoke.life - 30);
    const after = a.drain('snapshot');
    expect(after[after.length - 1].bombs).toEqual([]);
  });

  it('spends ammo per kind, refuses an empty kind, and refills on respawn', async () => {
    const { a } = await start();
    for (let i = 0; i < BOMBS.ammo[2] + 1; i++) {
      await lobDown(a, 2);
      // The refire counts consumed inputs.
      for (let k = 0; k < BOMBS.refire; k++) {
        a.input({ weapon: 4, bomb: 2 });
        await h.step(1);
      }
    }
    expect(player(a).bombs.ammo).toEqual([BOMBS.ammo[0], BOMBS.ammo[1], 0]);
    const throws = events(a).filter((e) => e.kind === 'throw');
    expect(throws).toHaveLength(BOMBS.ammo[2]);
    h.arena.room.spawn(player(a));
    expect(player(a).bombs.ammo).toEqual([...BOMBS.ammo]);
  });

  it('throws on releasing a held Fire, and a switch away puts the pin back', async () => {
    const { a } = await start();
    for (let i = 0; i < 10; i++) {
      a.input({ buttons: Buttons.Fire, weapon: 4 });
      await h.step(1);
    }
    expect(player(a).bombs.hold).toBeGreaterThan(5);
    a.input({ buttons: Buttons.Fire, weapon: 1 });
    await h.step(1);
    a.input({ buttons: 0, weapon: 1 });
    await h.step(1);
    expect(player(a).bombs.hold).toBe(0);
    expect(h.arena.room.bombs).toHaveLength(0);
    // Back on slot 4, the draw holds the pin for DEPLOY.lockout inputs.
    for (let i = 0; i < DEPLOY.lockout; i++) {
      a.input({ buttons: Buttons.Fire, weapon: 4 });
      await h.step(1);
      expect(player(a).bombs.hold).toBe(0);
    }
    a.input({ buttons: 0, weapon: 4 });
    await h.step(1);
    for (let i = 0; i < 5; i++) {
      a.input({ buttons: Buttons.Fire, weapon: 4 });
      await h.step(1);
    }
    a.input({ buttons: 0, weapon: 4 });
    await h.step(1);
    expect(h.arena.room.bombs).toHaveLength(1);
    expect(events(a)).toContainEqual(expect.objectContaining({ kind: 'throw', lob: false }));
  });
});
